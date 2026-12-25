from app.domain.models import House
import base64
import secrets
from pathlib import Path
from uuid import UUID
from fastapi import Request, APIRouter, Depends, Query, Response
from fastapi.responses import FileResponse
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from app.domain.models import ChatMessage, ParticipantUpdate, ChallengeOneUpdate, SocksNumber, HorcruxStrike, QrItem, ChallengeRestart
from app.domain.responses import AudioChatReply, ParticipantView
from app.core.exceptions import DomainError
from app.api.device import create_device_router
from app.infrastructure.qr import clean_origin, qr_png, qr_zip, scan_origin
from app.infrastructure.participants import HOUSES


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
        return {**ai.display.read(after), 'nearby': device.nearby,
                'joining': bool(ai.treasure_hunt.open_joins())}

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

    @router.post('/chat/treasure-hunt/restart')
    async def restart(body: ChallengeRestart):
        async with ai.agents['treasure_hunt'].lock:
            progress, houses = ai.treasure_hunt.restart_challenge(body.house, body.challenge)
            if len(houses) == len(HOUSES):
                ai.display.publish('clear')
            else:
                ai.display.publish('clear', houses=houses)
            return progress

    @router.post('/chat/treasure-hunt/release/{house}')
    async def release(house: House):
        return await free_dobby(house)

    @router.post('/chat/treasure-hunt/socks/{house}')
    async def socks(house: House, body: SocksNumber):
        return await free_dobby(house, body.number)

    async def free_dobby(house, number=None):
        async with ai.agents['treasure_hunt'].lock:
            team, fresh = ai.treasure_hunt.release(house, number)
            if fresh:
                ai.display.publish('release', house=house)
            return team

    @router.get('/chat/treasure-hunt/horcruxes')
    def horcrux_catalogue(): return ai.treasure_hunt.horcrux_catalogue()

    @router.post('/chat/treasure-hunt/horcruxes/{house}')
    async def strike(house: House, body: HorcruxStrike):
        async with ai.agents['treasure_hunt'].lock:
            team, correct, won = ai.treasure_hunt.strike(house, body.horcrux, body.weapon)
            if won:
                ai.display.publish('completion', house=house, challenge=3)
            return {'team': team, 'correct': correct}

    @router.get('/chat/treasure-hunt/join')
    def open_joins(request: Request, response: Response):
        response.headers['Cache-Control'] = 'no-store'
        origin = ai.treasure_hunt.qr_origin() or scan_origin(request.url)
        joins = ai.treasure_hunt.open_joins()
        for item in joins:
            png = qr_png(origin, item['house'], item.pop('token'), 'join')
            item.update(origin=origin, image='data:image/png;base64,' + base64.b64encode(png).decode())
        return joins

    @router.delete('/chat/treasure-hunt/join/{house}', status_code=204)
    def close_join(house: House): ai.treasure_hunt.close_join(house)

    @router.post('/chat/treasure-hunt/phones/{house}/reset', status_code=204)
    def reset_phones(house: House): ai.treasure_hunt.reset_phones(house)

    @router.get('/chat/treasure-hunt/qr')
    def qr_setup(request: Request):
        return {'origin': scan_origin(request.url), 'houses': ai.treasure_hunt.qr_places()}

    @router.get('/chat/treasure-hunt/qr/{house}')
    def qr_code(house: House, origin: str = Query(max_length=200), item: QrItem = 'dobby'):
        ai.treasure_hunt.qr_origin(save=clean_origin(origin))
        return Response(qr_png(origin, house, ai.treasure_hunt.house_token(house, item), item),
                        media_type='image/png', headers={'Cache-Control': 'no-store'})

    @router.get('/chat/treasure-hunt/qr-zip')
    def qr_codes(origin: str = Query(max_length=200), house: House | None = None):
        ai.treasure_hunt.qr_origin(save=clean_origin(origin))
        return Response(qr_zip(origin, ai.treasure_hunt, [house] if house else HOUSES),
                        media_type='application/zip', headers={'Cache-Control': 'no-store'})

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
