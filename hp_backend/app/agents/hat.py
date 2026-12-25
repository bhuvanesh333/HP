"""Task-specific hat agents sharing one personality and provider service."""
import asyncio
import json
import logging
import re
import unicodedata
from uuid import uuid4

from anyascii import anyascii
from app.core.language import latin_text
from pydantic import ValidationError
from app.core.exceptions import DomainError
from app.domain.models import NameDecision, is_non_name_message
from app.infrastructure.participants import HOUSES
from app.prompts.personality import PROMPT, FREE_TALK_PROMPT
from app.prompts.hat_personality import prompt_for_mode
from app.prompts.group_selection import (
    SORTING_ANNOUNCEMENT, NAME_IDENTIFICATION,
    NAME_CHAT_REPLY, GROUPS_FULL,
)
from app.prompts.sorting_fallbacks import fallback_announcement, fallback_name, fallback_clarification

logger=logging.getLogger(__name__)


class HatAgent:
    """Shared character, with instructions selected by the agent's task."""
    mode: str
    personality=PROMPT

    def __init__(self,ai):
        self.ai=ai

    @property
    def system_prompt(self):
        return prompt_for_mode(self.mode)

    async def reply(self,text,history,request_id=None,*,audio_enabled=True):
        response=await self.ai.completion(self.system_prompt,text,history)
        audio=await self.ai.speech_file(response) if audio_enabled else None
        return {'response':response,'audio_id':audio['audio_id'] if audio else None}


class FreeTalkHatAgent(HatAgent):
    mode='free_talk'
    personality=FREE_TALK_PROMPT
    memory_exchanges=2

    async def reply(self,text,history,request_id=None,*,audio_enabled=True):
        # No canned fallback: provider failures surface as errors to the visitor.
        recent=(history or [])[-self.memory_exchanges:]
        previous={entry['response'] for entry in recent}
        for temperature in (.85,1.0):
            response=(await self.ai.completion(self.system_prompt,text,recent,temperature=temperature)).strip()
            if not response.startswith(('{','[')) and response not in previous:break
        else:
            raise DomainError('The hat could not come up with a fresh reply. Please try again.',502)
        audio=await self.ai.speech_file(response) if audio_enabled else None
        return {'response':response,'audio_id':audio['audio_id'] if audio else None}


class GroupSelectionHatAgent(HatAgent):
    mode='group_selection'

    def __init__(self,ai):
        super().__init__(ai)
        self.sorting_lock=asyncio.Lock()

    async def reply(self,text,history,request_id=None,*,audio_enabled=True):
        async with self.sorting_lock:
            return await self.sort_person(text,history,request_id or uuid4(),audio_enabled=audio_enabled)

    async def sort_person(self,text,history,request_id,*,audio_enabled=True):
        person=self.ai.participants.by_request(request_id)
        needs_clarification=False
        groq_failed=False
        if person:
            response=person['response']
        elif len(self.ai.participants.list())>=4:
            response=GROUPS_FULL
        elif is_non_name_message(text):
            needs_clarification=True
            response=await self.reply_before_sorting(text,history)
        else:
            try:
                result=await self.ai.completion(self.system_prompt+'\n\n'+NAME_IDENTIFICATION,text,history,structured=True)
                try: decision=NameDecision.model_validate_json(result)
                except (ValidationError,ValueError): decision=NameDecision(name=None)
                if decision.name:
                    # A model must not borrow a name from an earlier conversation turn.
                    normal=lambda value:unicodedata.normalize('NFC',' '.join(value.split())).casefold()
                    if not re.search(r'(?<!\w)'+re.escape(normal(decision.name))+r'(?!\w)',normal(text)):
                        decision=NameDecision(name=None)
            except DomainError as exc:
                logger.warning('Using local sorting name recognition: %s',self.ai.groq_error_detail(exc.message))
                groq_failed=True
                decision=fallback_name(text)
            if decision.name is None:
                needs_clarification=True
                response=decision.clarification.strip()
                if not response or not latin_text(response) or any(re.search(r'\b'+house+r'\b',response,re.I) for house in HOUSES) or response in {entry['response'] for entry in history or []}:
                    response=await self.reply_before_sorting(text,history) if not groq_failed else fallback_clarification(text,history)
            else:
                person=self.ai.participants.assign(decision.name,request_id)
                response=person['response'] if person else GROUPS_FULL
        if person:
            name = person['name']
            spoken_name = name if latin_text(name) else anyascii(name).title() or 'Young Wizard'
            speaker = {**person, 'name': spoken_name}
        if person and not response:
            previous=[row['response'] for row in self.ai.participants.list() if row['id']!=person['id'] and row['response']]
            if groq_failed:
                response=fallback_announcement(speaker,previous)
            else:
                try:
                    response=await self.ai.generate_announcement(speaker)
                except DomainError as exc:
                    logger.warning('Using fallback sorting announcement: %s',self.ai.groq_error_detail(exc.message))
                    response=fallback_announcement(speaker,previous)
            saved=self.ai.participants.save_response(person,response)
            if saved['name']!=person['name'] or saved['house']!=person['house'] or not saved['response']:
                raise DomainError('This person was edited during generation. Please retry.',409)
            person=saved
            response=person['response']
        legacy = not latin_text(response)
        if legacy:
            response = fallback_announcement(speaker) if person else NAME_CLARIFICATION
        if not audio_enabled:
            audio_id=None
        elif person and not legacy and person['audio_id']:
            audio_id=person['audio_id']
        else:
            audio=await self.ai.speech_file(response,participant_name=spoken_name) if person else await self.ai.speech_file(response)
            audio_id=audio['audio_id']
            if person and not legacy:self.ai.participants.save_audio(person['id'],audio_id,response)
        return {'response':response,'audio_id':audio_id,'participant':person,'needs_clarification':needs_clarification}

    async def reply_before_sorting(self,text,history):
        try:
            response=(await self.ai.completion(self.personality+'\n\n'+NAME_CHAT_REPLY,text,history,temperature=.8)).strip()
            if response.startswith(('{','[')):
                return fallback_clarification(text,history)
            if any(re.search(r'\b'+house+r'\b',response,re.I) for house in HOUSES):
                return fallback_clarification(text,history)
            if response in {entry['response'] for entry in history or []}:
                return fallback_clarification(text,history)
            return response
        except DomainError as exc:
            logger.warning('Using local conversational reply: %s',self.ai.groq_error_detail(exc.message))
            return fallback_clarification(text,history)

    async def generate_announcement(self,person):
        previous=[row['response'] for row in self.ai.participants.list() if row['id']!=person['id'] and row['response']]
        details=json.dumps({'name':person['name'],'assigned_house':person['house'].title(),'previous_announcements':previous},ensure_ascii=False)
        response=(await self.ai.completion(self.personality+'\n\n'+SORTING_ANNOUNCEMENT,details,temperature=.85)).strip()
        normal=lambda text:unicodedata.normalize('NFC',text).casefold()
        houses={house for house in HOUSES if re.search(r'\b'+house+r'\b',response,re.I)}
        reveal=re.search(r'\byour house is\s*(?:\.{3,}|…+)\s*'+person['house']+r'[!.]?\s*$',response,re.I)
        early_reveal=reveal and re.search(r'\b'+person['house']+r'\b',response[:reveal.start()],re.I)
        if normal(person['name']) not in normal(response) or houses!={person['house']} or response in previous or not reveal or early_reveal:
            raise DomainError('The hat announcement did not match the assigned person and group. Please retry.',502)
        opening=r'^(?:ha+|ah+|hm+)[\s.,!…:—-]+'+re.escape(normal(person['name']))+r'(?=$|[\s.,!…:—-])'
        if not re.match(opening,normal(response)) or len(response.split())>32+max(0,len(person['name'].split())-1):
            raise DomainError('The hat announcement must start with a vocal opening and name and stay brief. Please retry.',502)
        return response

