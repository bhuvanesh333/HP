from app.core.language import latin_text
from uuid import uuid4
from html import escape
import re
import httpx
from app.core.exceptions import DomainError
from app.agents.hat import GroupSelectionHatAgent, FreeTalkHatAgent
from app.agents.treasure_hunt import TreasureHuntHatAgent
from app.infrastructure.treasure_hunt import TreasureHunt
from app.infrastructure.display import DisplayFeed

GROQ_CHAT_URL = 'https://api.groq.com/openai/v1/chat/completions'


def speech_error(response):
    # Provider messages can contain keys or submitted text. Only show known causes.
    try:
        body = response.json()
    except ValueError:
        body = {}
    detail = body.get('detail') if isinstance(body, dict) else None
    code = detail.get('status') if isinstance(detail, dict) else None
    causes = {
        'api_key_id_used_as_api_key': 'Set ELEVENLABS_API_KEY to the secret key instead of the key ID.',
        'invalid_api_key': 'Check ELEVENLABS_API_KEY and restart the backend.',
        'missing_permissions': 'Check the API key’s Text to Speech permission.',
        'quota_exceeded': 'Insufficient credits. Check the account and API key limits.',
        'voice_not_found': 'Check ELEVENLABS_VOICE_ID and access to that voice.',
        'model_not_found': 'Check ELEVENLABS_MODEL_ID and access to that model.',
        'too_many_concurrent_requests': 'Too many simultaneous requests. Retry shortly.',
    }
    reason = causes.get(code) if isinstance(code, str) else None
    if not reason:
        reason = {401: 'Authentication failed.', 403: 'Access denied.',
                  429: 'Rate limit reached. Retry shortly.'}.get(response.status_code,
                  'Service unavailable. Retry shortly.' if response.is_server_error else 'Speech request rejected.')
    return DomainError(f'ElevenLabs (HTTP {response.status_code}). {reason}', 502)


class AI:
    def __init__(self, settings, audio_dir, participants):
        self.settings=settings
        self.audio_dir=audio_dir
        self.participants=participants
        self.display=DisplayFeed()
        self.treasure_hunt=TreasureHunt(
            settings.treasure_hunt_db or settings.participants_db.with_name('treasure_hunt.db'),
            settings.treasure_hunt_config,
        )
        self.agents={agent.mode:agent(self) for agent in (
            GroupSelectionHatAgent,FreeTalkHatAgent,TreasureHuntHatAgent,
        )}

    @property
    def sorting_lock(self):
        return self.agents['group_selection'].sorting_lock

    def groq_error_detail(self, detail):
        detail=str(detail)
        for secret in (self.settings.groq_key,self.settings.eleven_key,self.settings.admin_token):
            if secret: detail=detail.replace(secret,'[redacted]')
        detail=re.sub(r'\b(?:gsk_|sk[-_])[A-Za-z0-9_-]+','[redacted]',detail)
        return detail[:2000]

    async def completion(self, system, text, history=None, structured=False, temperature=.5, _retry=True):
        if not self.settings.groq_key:
            raise DomainError('GROQ_API_KEY is missing',503)
        messages = [{'role':'system','content':system}]
        for exchange in history or []:
            messages.extend([{'role':'user','content':exchange['participant']},{'role':'assistant','content':exchange['response']}])
        messages.append({'role':'user','content':text})
        payload = {'model':self.settings.groq_model,'messages':messages,'temperature':0 if structured else temperature,'max_tokens':350}
        if structured: payload['response_format']={'type':'json_object'}
        try:
            async with httpx.AsyncClient(timeout=30) as client:
                r = await client.post(GROQ_CHAT_URL,headers={'Authorization':f"Bearer {self.settings.groq_key}"},json=payload)
                r.raise_for_status()
                try:
                    data=r.json()
                except ValueError:
                    raise DomainError('Groq returned invalid JSON (HTTP 200).',502)
                try:
                    result=data['choices'][0]['message']['content']
                except (KeyError,IndexError,TypeError):
                    raise DomainError('Groq response is missing choices[0].message.content.',502)
                if not isinstance(result,str) or not result.strip():
                    raise DomainError('Groq returned empty or non-text message content.',502)
                if not structured and not latin_text(result):
                    if not _retry:
                        raise DomainError('The Hat could not produce an English reply. Please retry.', 502)
                    return await self.completion(system+'\nRewrite using English words only.', text,
                                                 history, temperature=0, _retry=False)
                return result
        except httpx.HTTPStatusError as exc:
            try:
                error=exc.response.json().get('error',{})
            except (ValueError,AttributeError):
                error={}
            if isinstance(error,dict):
                detail='; '.join(str(error[key]) for key in ('type','code','message') if error.get(key))
            else:
                detail=str(error)
            detail=self.groq_error_detail(detail or exc.response.text or exc.response.reason_phrase)
            raise DomainError(f'Groq error (HTTP {exc.response.status_code}): {detail}',502) from exc
        except httpx.TimeoutException as exc:
            raise DomainError(f'Groq request timed out ({type(exc).__name__}, timeout 30 seconds).',502) from exc
        except httpx.RequestError as exc:
            detail=self.groq_error_detail(str(exc) or 'Unable to reach Groq.')
            raise DomainError(f'Groq connection error ({type(exc).__name__}): {detail}',502) from exc

    async def chat_audio(self, text, history, mode='free_talk', request_id=None, *, audio_enabled=True, session_id=None):
        s=self.settings
        if audio_enabled and (not s.eleven_key or not s.eleven_voice):
            raise DomainError('Configure ELEVENLABS_API_KEY and ELEVENLABS_VOICE_ID for audio chat',503)
        if mode not in self.agents:
            raise DomainError('Unknown chat mode',422)
        if mode == 'treasure_hunt':
            return await self.agents[mode].reply(text,history,request_id,audio_enabled=audio_enabled,session_id=session_id)
        return await self.agents[mode].reply(text,history,request_id,audio_enabled=audio_enabled)

    async def sort_person(self,text,history,request_id):
        return await self.agents['group_selection'].sort_person(text,history,request_id)

    async def reply_before_sorting(self,text,history):
        return await self.agents['group_selection'].reply_before_sorting(text,history)

    async def generate_announcement(self,person):
        return await self.agents['group_selection'].generate_announcement(person)

    def sorting_speech_text(self,text,participant_name):
        match=re.search(re.escape(participant_name),text,re.I)
        if not match:return text
        before=text[:match.start()]
        after=text[match.end():]
        if self.settings.eleven_model in ('eleven_v3','eleven_v4','eleven_v4_turbo'):
            return ('[deep, authoritative, dramatic]'+before+
                    '[short pause][slow, clear, strongly emphasised]'+participant_name+
                    '[short pause][dramatic]'+after)
        if self.settings.eleven_model in ('eleven_multilingual_v2','eleven_flash_v2','eleven_flash_v2_5'):
            return escape(before,quote=False)+'<break time="0.45s" />'+escape(participant_name,quote=False)+'<break time="0.8s" />'+escape(after,quote=False)
        return before.rstrip()+' ... '+participant_name+' ... '+after.lstrip()

    async def speech_file(self, text, *, participant_name=None):
        s = self.settings
        if not s.eleven_key or not s.eleven_voice: raise DomainError('Configure ELEVENLABS_API_KEY and ELEVENLABS_VOICE_ID for live speech',503)
        payload={'text':text,'model_id':s.eleven_model}
        if participant_name:
            payload['text']=self.sorting_speech_text(text,participant_name)
            payload['voice_settings']={'stability':.65,'similarity_boost':.8}
            if s.eleven_model=='eleven_v3':payload['voice_settings']['stability']=.5
            if s.eleven_model not in ('eleven_v4','eleven_v4_turbo'):
                payload['voice_settings'].update(speed=.85,style=.45,use_speaker_boost=True)
        try:
            async with httpx.AsyncClient(timeout=45) as client:
                r = await client.post(f'https://api.elevenlabs.io/v1/text-to-speech/{s.eleven_voice}',params={'output_format':'mp3_44100_128'},headers={'xi-api-key':s.eleven_key,'Accept':'audio/mpeg'},json=payload)
                r.raise_for_status()
                if not r.content or not r.headers.get('content-type','').lower().startswith('audio/'):
                    raise DomainError('ElevenLabs returned an empty or non-audio response.',502)
                name = uuid4().hex+'.mp3'
                (self.audio_dir/name).write_bytes(r.content)
                return {'kind':'audio','audio_id':name,'text':text,'mock':False}
        except httpx.HTTPStatusError as exc:
            raise speech_error(exc.response) from exc
        except httpx.TimeoutException as exc:
            raise DomainError('ElevenLabs speech request timed out after 45 seconds.',502) from exc
        except httpx.RequestError as exc:
            raise DomainError(f'Could not reach ElevenLabs ({type(exc).__name__}).',502) from exc
        except ValueError as exc:
            raise DomainError('Check the ElevenLabs voice and API key configuration.',502) from exc

