from app.domain.models import House
import secrets
from pathlib import Path
from uuid import UUID
from fastapi import Request, APIRouter, Depends, Query, Response
from fastapi.responses import FileResponse
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from app.domain.models import ChatMessage, ParticipantUpdate, ChallengeOneUpdate
from app.domain.responses import AudioChatReply, ParticipantView
from app.core.exceptions import DomainError
from app.api.device import create_device_router


def create_router(ai,settings,device):
    bearer=HTTPBearer(auto_error=False)
    async def auth(credentials: HTTPAuthorizationCredentials | None = Depends(bearer)):
        if credentials is None or not secrets.compare_digest(credentials.credentials.encode(),settings.admin_token.encode()):
            raise DomainError('Administrator token is required',401)
    router=APIRouter(prefix='/api/v1',dependencies=[Depends(auth)])

    @router.get('/chat/session')
    def chat_session(): return {'authenticated':True}

    @router.post('/chat/transcribe')
    async def transcribe(request: Request):
        from starlette.concurrency import run_in_threadpool
        from app.infrastructure.speech import transcribe_pcm

        if request.headers.get('content-type') != 'application/octet-stream':
            raise DomainError('Expected mono 16 kHz PCM audio.', 415)
        data = bytearray()
        async for chunk in request.stream():
            if len(data) + len(chunk) > 30 * 32000:
                raise DomainError('Please speak for less than 30 seconds.', 413)
            data.extend(chunk)
        if len(data) < 6400 or len(data) % 2:
            raise DomainError('Invalid or incomplete audio.', 422)
        return {'text': await run_in_threadpool(transcribe_pcm, data)}

    @router.post('/chat/audio',response_model=AudioChatReply)
    async def chat_audio(body:ChatMessage):
        reply = await ai.chat_audio(body.text,[entry.model_dump() for entry in body.history],body.mode,body.request_id,audio_enabled=body.audio_enabled,session_id=body.session_id)
        team = reply.get('treasure_hunt') or reply.get('participant') or {}
        ai.display.publish('reply', key=(body.mode, body.session_id, body.request_id),
                           text=reply['response'], house=team.get('house'))
        return reply

    @router.get('/display/events')
    async def display_events(response: Response, after: int | None = Query(None, ge=0)):
        response.headers['Cache-Control'] = 'no-store'
        return {**ai.display.read(after), 'nearby': device.nearby}

    @router.get('/chat/treasure-hunt/progress')
    def treasure_hunt_progress(): return ai.treasure_hunt.progress()

    @router.patch('/chat/treasure-hunt/progress')
    async def edit_challenge_one(body: ChallengeOneUpdate):
        async with ai.agents['treasure_hunt'].lock:
            before = ai.treasure_hunt.progress()
            progress = ai.treasure_hunt.edit_challenge_one(body.house, body.status)
            if body.status == 'restart':
                ai.display.publish('clear')
            elif body.status == 'completed' and any(
                row['house'] == body.house and row['challenge_1']['status'] != 'completed' for row in before
            ):
                ai.display.publish('completion', house=body.house, challenge=1)
            return progress

    @router.post('/chat/treasure-hunt/release/{house}')
    def release(house: House):
        return ai.treasure_hunt.release(house)

    @router.get('/chat/participants',response_model=list[ParticipantView])
    def participants(): return ai.participants.list()

    @router.patch('/chat/participants/{person_id}',response_model=ParticipantView)
    def update_participant(person_id:UUID,body:ParticipantUpdate):
        return ai.participants.update(person_id,body.name,body.house)

    @router.delete('/chat/participants/{person_id}')
    async def delete_participant(person_id:UUID):
        async with ai.sorting_lock:
            ai.participants.delete(person_id)
        return {'ok':True}

    @router.get('/audio/files/{audio_id}')
    def audio_file(audio_id:str):
        if Path(audio_id).name!=audio_id or not audio_id.endswith('.mp3'):
            raise DomainError('Invalid audio ID',422)
        directory=ai.audio_dir.resolve()
        path=(directory/audio_id).resolve()
        if path.parent!=directory or not path.is_file():
            raise DomainError('Audio file not found',404)
        return FileResponse(path,media_type='audio/mpeg',filename=audio_id)

    # Keep the device token separate from administrator access.
    device_router=create_device_router(device,settings,auth)
    root=APIRouter()
    root.include_router(router)
    root.include_router(device_router)
    return root
