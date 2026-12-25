import asyncio
import json
import re
from html import unescape
import httpx
from httpx import AsyncClient
import pytest
from fastapi.testclient import TestClient
from app.core.config import Settings
from app.main import create_app

@pytest.fixture
def chat(tmp_path,monkeypatch):
    calls=[]
    def handler(request):
        calls.append(request)
        if request.url.host=='api.groq.com':
            if 'response_format' in json.loads(request.content):
                return httpx.Response(200,json={'choices':[{'message':{'content':json.dumps({'name':'Bhuvanesh','clarification':''})}}]})
            body=json.loads(request.content)
            if 'assigned_house' in body['messages'][-1]['content']:
                person=json.loads(body['messages'][-1]['content'])
                return httpx.Response(200,json={'choices':[{'message':{'content':f"Hmmmm... {person['name']}! A thought just tickled my stitches! I imagine you could solve a ghost's riddle. Your house is..... {person['assigned_house']}!"}}]})
            return httpx.Response(200,json={'choices':[{'message':{'content':'Hello from Groq.'}}]})
        return httpx.Response(200,content=b'test-mp3',headers={'content-type':'audio/mpeg'})
    original=httpx.AsyncClient
    monkeypatch.setattr(httpx,'AsyncClient',lambda **kwargs:original(transport=httpx.MockTransport(handler),**kwargs))
    app=create_app(Settings(audio_dir=tmp_path/'audio',participants_db=tmp_path/'people.db',admin_token='test-token',groq_key='test-groq',eleven_key='test-eleven',eleven_voice='test-voice'))
    with TestClient(app) as client:
        client.headers['Authorization']='Bearer test-token'
        yield client,app,calls

def test_chat_generates_and_serves_audio_without_virtual_device(chat):
    client,app,calls=chat
    app.state.ai.settings.groq_model='test-groq-model'
    history=[{'participant':'Earlier message','response':'Earlier answer'}]
    result=client.post('/api/v1/chat/audio',json={'text':' Hello ','history':history})
    assert result.status_code==200
    reply=result.json()
    assert reply['response']=='Hello from Groq.'
    assert reply['audio_id'].endswith('.mp3')
    assert len(calls)==2
    groq=json.loads(calls[0].content)
    assert str(calls[0].url)=='https://api.groq.com/openai/v1/chat/completions'
    assert calls[0].headers['authorization']=='Bearer test-groq'
    assert groq['model']=='test-groq-model'
    from app.prompts.hat_personality import prompt_for_mode
    assert groq['messages'][0]=={'role':'system','content':prompt_for_mode('free_talk')}
    assert groq['messages'][1:]==[{'role':'user','content':'Earlier message'},{'role':'assistant','content':'Earlier answer'},{'role':'user','content':'Hello'}]
    assert calls[1].url.host=='api.elevenlabs.io'
    assert json.loads(calls[1].content)['text']==reply['response']
    assert calls[1].url.params['output_format']=='mp3_44100_128'
    audio=client.get('/api/v1/audio/files/'+reply['audio_id'])
    assert audio.status_code==200
    assert audio.content==b'test-mp3'
    assert audio.headers['content-type'].startswith('audio/mpeg')
    assert client.get('/api/v1/audio/files/'+reply['audio_id'],headers={'Authorization':''}).status_code==401

def test_chat_rejects_invalid_input_and_missing_credentials(chat):
    client,app,calls=chat
    assert client.get('/api/v1/chat/session').json()=={'authenticated':True}
    assert client.get('/api/v1/chat/session',headers={'Authorization':''}).status_code==401
    assert client.post('/api/v1/chat/audio',json={'text':'hello'},headers={'Authorization':''}).status_code==401
    assert client.post('/api/v1/chat/audio',json={'text':'   '}).status_code==422
    assert client.post('/api/v1/chat/audio',json={'text':'x'*4001}).status_code==422
    app.state.ai.settings.eleven_key=''
    assert client.post('/api/v1/chat/audio',json={'text':'Hello'}).status_code==503
    assert calls==[]

@pytest.mark.parametrize('mode',['group_selection','free_talk'])
def test_mode_changes_groq_instructions_and_still_generates_audio(chat,mode):
    client,app,calls=chat
    from app.prompts.hat_personality import PERSONALITIES, MODE_INSTRUCTIONS
    result=client.post('/api/v1/chat/audio',json={'text':'Bhuvanesh','mode':mode})
    assert result.status_code==200
    system=json.loads(calls[0].content)['messages'][0]['content']
    assert system.startswith(PERSONALITIES[mode])
    assert MODE_INSTRUCTIONS[mode] in system
    spoken=json.loads(calls[-1].content)['text']
    assert unescape(re.sub(r'<break time="[0-9.]+s" />|\[[^\]]+\]','',spoken))==result.json()['response']

def test_unknown_mode_is_rejected_before_provider_calls(chat):
    client,app,calls=chat
    assert client.post('/api/v1/chat/audio',json={'text':'Hello','mode':'invalid'}).status_code==422
    assert calls==[]


@pytest.mark.parametrize('mode',['group_selection','free_talk'])
def test_chat_dispatches_to_selected_hat_agent(chat,monkeypatch,mode):
    client,app,calls=chat
    from uuid import uuid4
    from app.agents.hat import GroupSelectionHatAgent, FreeTalkHatAgent
    from app.agents.treasure_hunt import TreasureHuntHatAgent
    from app.prompts.hat_personality import PERSONALITIES, MODE_INSTRUCTIONS
    expected={'group_selection':GroupSelectionHatAgent,'free_talk':FreeTalkHatAgent,'treasure_hunt':TreasureHuntHatAgent}
    for key,agent in app.state.ai.agents.items():
        assert isinstance(agent,expected[key])
        assert agent.personality==PERSONALITIES[key]
        assert agent.system_prompt.startswith(PERSONALITIES[key]+'\n\n')
        assert MODE_INSTRUCTIONS[key] in agent.system_prompt
    ident=uuid4()
    history=[{'participant':'hello','response':'Welcome!'}]
    observed=[]
    async def selected(text,context,request_id,*,audio_enabled=True):
        assert audio_enabled is True
        observed.append((text,context,request_id))
        return {'response':'Selected agent replied','audio_id':'existing.mp3'}
    monkeypatch.setattr(app.state.ai.agents[mode],'reply',selected)
    response=client.post('/api/v1/chat/audio',json={'text':'Ananya','history':history,'mode':mode,'request_id':str(ident)})
    assert response.status_code==200
    assert response.json()['response']=='Selected agent replied'
    assert observed==[('Ananya',history,ident)]
    assert calls==[]


def test_free_talk_does_not_assign_houses(chat):
    client,app,calls=chat
    response=client.post('/api/v1/chat/audio',json={'text':'Ananya','mode':'free_talk'})
    assert response.status_code==200
    assert app.state.ai.participants.list()==[]
    assert len(calls)==2
    assert 'response_format' not in json.loads(calls[0].content)

def test_only_chat_and_device_routes_are_registered(chat):
    client,app,calls=chat
    assert client.get('/api/v1/health').json()=={'status':'ok'}
    paths=set(app.openapi()['paths'])
    assert paths=={'/api/v1/device/lips','/api/v1/chat/transcribe','/api/v1/dobby','/api/v1/dobby/horcrux','/api/v1/chat/treasure-hunt/restart','/api/v1/dobby/join','/api/v1/chat/treasure-hunt/join','/api/v1/chat/treasure-hunt/join/{house}','/api/v1/chat/treasure-hunt/phones/{house}/reset','/api/v1/chat/treasure-hunt/horcruxes','/api/v1/chat/treasure-hunt/horcruxes/{house}','/api/v1/chat/treasure-hunt/qr-zip','/api/v1/chat/treasure-hunt/release/{house}','/api/v1/chat/treasure-hunt/socks/{house}','/api/v1/chat/treasure-hunt/qr','/api/v1/chat/treasure-hunt/qr/{house}','/api/v1/health','/api/v1/chat/session','/api/v1/chat/audio','/api/v1/audio/files/{audio_id}','/api/v1/chat/participants','/api/v1/chat/participants/{person_id}','/api/v1/chat/treasure-hunt/progress',
                   '/api/v1/display/events','/api/v1/device/playback','/api/v1/device/status','/api/v1/device/talking','/api/v1/device/messages'}
    assert not any(getattr(route,'path','').startswith('/ws') for route in app.routes)
    for path in ['/api/v1/hat/status','/api/v1/groups','/api/v1/participants','/api/v1/audio/library']:
        assert client.get(path).status_code==404
    for path in ['/api/v1/game/reset','/api/v1/conversations/message','/api/v1/audio/transcribe']:
        assert client.post(path,json={}).status_code==404
    assert calls==[]

def test_audio_download_rejects_missing_and_outside_files(chat,tmp_path):
    client,app,calls=chat
    assert client.get('/api/v1/audio/files/missing.mp3').status_code==404
    assert client.get('/api/v1/audio/files/hat.db').status_code==422
    outside=tmp_path/'outside.mp3'
    outside.write_bytes(b'private')
    (app.state.ai.audio_dir/'outside.mp3').symlink_to(outside)
    assert client.get('/api/v1/audio/files/outside.mp3').status_code==404

@pytest.mark.parametrize('failed_host',['api.groq.com','api.elevenlabs.io'])
def test_chat_provider_failure_leaves_no_audio(chat,monkeypatch,failed_host):
    client,app,calls=chat
    # Replace the fixture's transport factory with a failing provider transport.
    def handler(request):
        calls.append(request)
        if request.url.host==failed_host:return httpx.Response(429,json={'error':'rate limited'})
        return httpx.Response(200,json={'choices':[{'message':{'content':'Hello.'}}]})
    monkeypatch.setattr(httpx,'AsyncClient',lambda **kwargs:AsyncClient(transport=httpx.MockTransport(handler),**kwargs))
    if failed_host=='api.groq.com':
        from app.core.exceptions import DomainError
        with pytest.raises(DomainError) as error:
            asyncio.run(app.state.ai.completion('Test prompt','Hello'))
        assert error.value.status==502
    else:
        assert client.post('/api/v1/chat/audio',json={'text':'Hello','mode':'free_talk'}).status_code==502
    assert not list(app.state.ai.audio_dir.glob('*.mp3'))

@pytest.mark.parametrize('status,code,expected',[
    (400,'api_key_id_used_as_api_key','secret key'),
    (401,'missing_permissions','Text to Speech permission'),
    (401,'quota_exceeded','Insufficient credits'),
    (404,'voice_not_found','ELEVENLABS_VOICE_ID'),
    (429,'unknown','Rate limit'),
    (503,None,'Service unavailable'),
    (200,None,'non-audio'),
])
def test_speech_errors_reach_chat_without_provider_secrets(chat,monkeypatch,status,code,expected):
    client,app,calls=chat
    def handler(request):
        if request.url.host=='api.groq.com':
            return httpx.Response(200,json={'choices':[{'message':{'content':'Hello.'}}]})
        if code is None:
            return httpx.Response(status,text='private data test-eleven')
        return httpx.Response(status,json={'detail':{'status':code,'message':'private data test-eleven'}})
    monkeypatch.setattr(httpx,'AsyncClient',lambda **kw:AsyncClient(transport=httpx.MockTransport(handler),**kw))
    reply=client.post('/api/v1/chat/audio',json={'text':'Hello'})
    assert reply.status_code==502
    message=reply.json()['error']['message']
    assert 'ElevenLabs' in message and expected in message
    assert 'private data' not in message and 'test-eleven' not in message
    assert not list(app.state.ai.audio_dir.glob('*.mp3'))


@pytest.mark.parametrize('status,body,expected',[
    (429,{'error':{'type':'tokens','code':'rate_limit_exceeded','message':'Daily token limit reached.'}},
     'Groq error (HTTP 429): tokens; rate_limit_exceeded; Daily token limit reached.'),
    (401,{'error':{'message':'Invalid key test-groq and gsk_exampleSecret123'}},
     'Groq error (HTTP 401): Invalid key [redacted] and [redacted]'),
    (200,{'choices':[]},'Groq response is missing choices[0].message.content.'),
    (200,{'choices':[{'message':{'content':''}}]},'Groq returned empty or non-text message content.'),
])
def test_groq_error_details_are_sanitized(chat,monkeypatch,status,body,expected):
    client,app,calls=chat
    def handler(request):return httpx.Response(status,json=body)
    monkeypatch.setattr(httpx,'AsyncClient',lambda **kwargs:AsyncClient(transport=httpx.MockTransport(handler),**kwargs))
    from app.core.exceptions import DomainError
    with pytest.raises(DomainError) as error:
        asyncio.run(app.state.ai.completion('Test prompt','Hello'))
    assert error.value.status==502
    assert error.value.message==expected
    assert not list(app.state.ai.audio_dir.glob('*.mp3'))

@pytest.mark.parametrize('failure,expected',[
    ('timeout','Groq request timed out (ReadTimeout, timeout 30 seconds).'),
    ('connection','Groq connection error (ConnectError): DNS lookup failed'),
    ('json','Groq returned invalid JSON (HTTP 200).'),
    ('text','Groq error (HTTP 503): Service temporarily unavailable'),
])
def test_groq_transport_and_non_json_errors(chat,monkeypatch,failure,expected):
    client,app,calls=chat
    def handler(request):
        if failure=='timeout':raise httpx.ReadTimeout('',request=request)
        if failure=='connection':raise httpx.ConnectError('DNS lookup failed',request=request)
        if failure=='json':return httpx.Response(200,text='invalid json')
        return httpx.Response(503,text='Service temporarily unavailable')
    monkeypatch.setattr(httpx,'AsyncClient',lambda **kwargs:AsyncClient(transport=httpx.MockTransport(handler),**kwargs))
    from app.core.exceptions import DomainError
    with pytest.raises(DomainError) as error:
        asyncio.run(app.state.ai.completion('Test prompt','Hello'))
    assert error.value.status==502
    assert error.value.message==expected


def test_free_talk_only_sends_two_latest_exchanges_to_groq(chat):
    client,app,calls=chat
    history=[{'participant':f'Visitor turn {n}','response':f'Hat reply {n}'} for n in range(7)]
    response=client.post('/api/v1/chat/audio',json={'text':'What is your best spell?','mode':'free_talk','history':history})
    assert response.status_code==200
    body=json.loads(calls[0].content)
    assert body['messages'][1:]==[
        {'role':'user','content':'Visitor turn 5'}, {'role':'assistant','content':'Hat reply 5'},
        {'role':'user','content':'Visitor turn 6'}, {'role':'assistant','content':'Hat reply 6'},
        {'role':'user','content':'What is your best spell?'},
    ]
    assert body['temperature']==.85
    assert app.state.ai.participants.list()==[]


def test_free_talk_does_not_keep_a_previous_visitors_profile(chat):
    client,app,calls=chat
    assert client.post('/api/v1/chat/audio',json={'text':'My name is UniqueVisitor','mode':'free_talk'}).status_code==200
    assert client.post('/api/v1/chat/audio',json={'text':'Hello','mode':'free_talk','history':[]}).status_code==200
    second=json.loads(calls[2].content)
    assert second['messages'][1:]==[{'role':'user','content':'Hello'}]
    assert 'UniqueVisitor' not in json.dumps(second)
    assert app.state.ai.participants.list()==[]


@pytest.mark.parametrize('failure,status',[('rate_limit',502),('timeout',502),('missing_key',503)])
def test_free_talk_has_no_canned_fallback_when_provider_fails(chat,monkeypatch,failure,status):
    client,app,calls=chat
    def handler(request):
        calls.append(request)
        if request.url.host=='api.groq.com':
            if failure=='timeout':raise httpx.ReadTimeout('timed out',request=request)
            return httpx.Response(429,json={'error':{'message':'Try later'}})
        return httpx.Response(200,content=b'mp3',headers={'content-type':'audio/mpeg'})
    monkeypatch.setattr(httpx,'AsyncClient',lambda **kwargs:AsyncClient(transport=httpx.MockTransport(handler),**kwargs))
    if failure=='missing_key':app.state.ai.settings.groq_key=''
    result=client.post('/api/v1/chat/audio',json={'text':'Hello','mode':'free_talk'})
    assert result.status_code==status
    if failure=='missing_key':
        assert result.json()['error']['message']=='GROQ_API_KEY is missing'
    assert all(call.url.host!='api.elevenlabs.io' for call in calls)
    assert app.state.ai.participants.list()==[]


def test_free_talk_retries_once_when_the_model_repeats_itself(chat,monkeypatch):
    client,app,calls=chat
    replies=iter(['Same old joke.','A brand new roast!'])
    def handler(request):
        calls.append(request)
        if request.url.host=='api.groq.com':
            return httpx.Response(200,json={'choices':[{'message':{'content':next(replies)}}]})
        return httpx.Response(200,content=b'mp3',headers={'content-type':'audio/mpeg'})
    monkeypatch.setattr(httpx,'AsyncClient',lambda **kwargs:AsyncClient(transport=httpx.MockTransport(handler),**kwargs))
    history=[{'participant':'Hi','response':'Same old joke.'}]
    result=client.post('/api/v1/chat/audio',json={'text':'Hi','history':history,'mode':'free_talk'})
    assert result.json()['response']=='A brand new roast!'


def test_removed_treasure_hunt_is_unavailable(chat):
    client,app,calls=chat
    assert client.get('/api/v1/chat/treasure').status_code==404
    assert client.patch('/api/v1/chat/treasure',json={}).status_code==404
    assert client.post('/api/v1/chat/audio',json={'text':'Hello','mode':'treasure_hunt'}).status_code==422
    assert client.post('/api/v1/chat/audio',json={'text':'Hello','treasure':{}}).status_code==422
    assert calls==[]


@pytest.mark.parametrize('question,answer',[
    ('தமிழில் பேசுங்கள். நிலா ஏன் ஒளிர்கிறது?','The moon reflects sunlight.'),
    ('हिंदी में बताओ, पानी क्यों उबलता है?','Heat turns water into steam.'),
    ('తెలుగులో మాట్లాడండి. మొక్కలకు నీరు ఎందుకు అవసరం?','Plants need water to grow.'),
    ('ಕನ್ನಡದಲ್ಲಿ ಮಾತನಾಡಿ. ಸೂರ್ಯ ಎಂದರೇನು?','The sun is a star.'),
    ('മലയാളത്തിൽ പറയൂ. മഴ എങ്ങനെ ഉണ്ടാകുന്നു?','Rain falls when droplets in clouds grow heavy.'),
    ('Explain gravity in French.','Gravity attracts objects toward each other.'),
    ('Answer in Spanish: what is a star?','A star is a huge ball of hot gas.'),
    ('Explain what a Python list is.','A Python list holds items in order. Even an old hat can keep that straight!'),
])
def test_free_talk_passes_any_topic_and_multilingual_reply_to_speech(chat,monkeypatch,question,answer):
    client,app,calls=chat
    def handler(request):
        calls.append(request)
        if request.url.host=='api.groq.com':
            body=json.loads(request.content)
            assert body['messages'][-1]=={'role':'user','content':question}
            prompt=body['messages'][0]['content']
            # Free talk must answer any topic and use the configured reply languages.
            assert 'Answer questions directly' in prompt
            assert "Reply only in English or conversational Tanglish" in prompt
            assert 'Never use Tamil script' in prompt
            return httpx.Response(200,json={'choices':[{'message':{'content':answer}}]})
        return httpx.Response(200,content=b'mp3',headers={'content-type':'audio/mpeg'})
    monkeypatch.setattr(httpx,'AsyncClient',lambda **kwargs:AsyncClient(transport=httpx.MockTransport(handler),**kwargs))
    result=client.post('/api/v1/chat/audio',json={'text':question,'mode':'free_talk'})
    assert result.status_code==200
    assert result.json()['response']==answer
    assert json.loads(calls[-1].content)['text']==answer
    assert app.state.ai.participants.list()==[]


@pytest.mark.parametrize('mode',['free_talk','group_selection'])
def test_text_only_skips_elevenlabs_even_without_credentials(chat,mode):
    client,app,calls=chat
    app.state.ai.settings.eleven_key=''
    app.state.ai.settings.eleven_voice=''
    result=client.post('/api/v1/chat/audio',json={'text':'Bhuvanesh','mode':mode,'audio_enabled':False})
    assert result.status_code==200
    assert result.json()['response']
    assert result.json()['audio_id'] is None
    assert calls and all(call.url.host=='api.groq.com' for call in calls)
    assert list(app.state.ai.audio_dir.iterdir())==[]
    if mode=='group_selection':
        assert result.json()['participant']['name']=='Bhuvanesh'
        assert app.state.ai.participants.list()[0]['audio_id'] is None


def test_text_only_sorting_can_later_generate_and_reuse_audio(chat):
    from uuid import uuid4
    client,app,calls=chat
    body={'text':'Bhuvanesh','mode':'group_selection','request_id':str(uuid4()),'audio_enabled':False}
    text_reply=client.post('/api/v1/chat/audio',json=body).json()
    calls.clear()
    voiced=client.post('/api/v1/chat/audio',json={**body,'audio_enabled':True}).json()
    assert voiced['response']==text_reply['response']
    assert voiced['participant']==text_reply['participant']
    assert voiced['audio_id'].endswith('.mp3')
    assert len(calls)==1 and calls[0].url.host=='api.elevenlabs.io'
    calls.clear()
    muted=client.post('/api/v1/chat/audio',json=body).json()
    assert muted['audio_id'] is None
    assert calls==[]
    assert len(app.state.ai.participants.list())==1
    replay=client.post('/api/v1/chat/audio',json={**body,'audio_enabled':True}).json()
    assert replay['audio_id']==voiced['audio_id']
    assert calls==[]


def test_retry_tamil_script_before_speaking(chat, monkeypatch):
    client, _, calls = chat
    replies = iter(['\u0bb5\u0ba3\u0b95\u0bcd\u0b95\u0bae\u0bcd', 'Hello, friend!'])
    def handler(request):
        calls.append(request)
        if request.url.host == 'api.groq.com':
            return httpx.Response(200,json={'choices':[{'message':{'content':next(replies)}}]})
        return httpx.Response(200,content=b'mp3',headers={'content-type':'audio/mpeg'})
    monkeypatch.setattr(httpx,'AsyncClient',lambda **kwargs:AsyncClient(transport=httpx.MockTransport(handler),**kwargs))
    result = client.post('/api/v1/chat/audio',json={'text':'Vanakkam','mode':'free_talk'})
    assert result.json()['response'] == 'Hello, friend!'
    assert json.loads(calls[-1].content)['text'] == 'Hello, friend!'


def test_voice_requests_english_translation(monkeypatch):
    pytest.importorskip('numpy')
    from app.infrastructure import speech

    class Model:
        def transcribe(self, audio, batch_size, task):
            assert task == 'translate'
            return {'segments': [{'text': 'Where is the hidden key?'}]}

    monkeypatch.setattr(speech, 'load_model', Model)
    assert speech._decode(bytes([0, 64]) * 16000) == 'Where is the hidden key?'
