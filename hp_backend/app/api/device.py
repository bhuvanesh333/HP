import asyncio
import secrets
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Query, Body, Depends, Header, WebSocket, WebSocketDisconnect
from fastapi.responses import PlainTextResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, Field, ValidationError

from app.core.exceptions import DomainError
from app.infrastructure.device import PresenceSettings
from app.infrastructure.lips import Calibration


class AudioSample(BaseModel):
    # Optional 50 ms samples for brief gaps in browser scheduling.
    future: list[Annotated[int, Field(strict=True, ge=0, le=100)]] = Field(default_factory=list, max_length=40)
    pitches: list[Annotated[int, Field(strict=True, ge=0, le=800)]] = Field(default_factory=list, max_length=40)
    level: int = Field(ge=0, le=100, strict=True)
    pitch: int = Field(ge=0, le=800, strict=True)


class PlaybackState(BaseModel):
    client_id: UUID
    sequence: int = Field(ge=0)
    talking: Literal[0, 1]


def create_device_router(bridge, settings, admin_auth):
    router = APIRouter(prefix='/api/v1/device')
    bearer = HTTPBearer(auto_error=False)

    async def device_auth(credentials: HTTPAuthorizationCredentials | None = Depends(bearer)):
        if not settings.device_token:
            raise DomainError('Configure DEVICE_TOKEN to enable the NodeMCU connection', 503)
        if credentials is None or not secrets.compare_digest(credentials.credentials.encode(), settings.device_token.encode()):
            raise DomainError('Device token is required', 401)

    @router.websocket('/levels')
    async def levels(socket: WebSocket, monitor: bool = False, speech: bool = False):
        await socket.accept()
        lips = bridge.lips
        try:
            token = await asyncio.wait_for(socket.receive_text(), 5)
            if not settings.admin_token or not secrets.compare_digest(token.encode(), settings.admin_token.encode()):
                await socket.close(code=1008)
                return
            if monitor:
                previous = None
                while True:
                    meter = bridge.talking if speech else (lips.level, round(lips.opening) if bridge.talking else 0)
                    if meter != previous:
                        await socket.send_json(meter)
                        previous = meter
                    try:
                        await asyncio.wait_for(socket.receive_text(), 0.1)
                    except asyncio.TimeoutError:
                        continue
            loop = asyncio.get_running_loop()
            future = []
            while True:
                # Prefer a live sample. Only advance through the preview if one is late.
                try:
                    delay = max(0.001, deadline - loop.time()) if future else 2.0
                    raw = await asyncio.wait_for(socket.receive_text(), delay)
                except asyncio.TimeoutError:
                    if not future:
                        raise
                    if lips.owner is not socket or not bridge.talking:
                        future = []
                        if lips.owner is socket:
                            lips.sample(None, 0, 0)
                        continue
                    index = max(0, int((loop.time() - deadline) / 0.05))
                    if index >= len(future):
                        future = []
                        lips.sample(None, 0, 0)
                        continue
                    lips.sample(socket, *future[index])
                    future = future[index+1:]
                    deadline += (index+1)*0.05
                    continue
                if len(raw) > 448:
                    await socket.close(code=1008)
                    return
                sample = AudioSample.model_validate_json(raw)
                lips.sample(socket, sample.level, sample.pitch)
                pitches = sample.pitches or [0] * len(sample.future)
                if len(pitches) != len(sample.future):
                    await socket.close(code=1008)
                    return
                future = [*zip(sample.future, pitches), (0, 0)] if sample.future else []
                deadline = loop.time() + 0.05
        except (asyncio.TimeoutError, ValidationError):
            await socket.close(code=1008)
        except (WebSocketDisconnect, OSError):
            pass
        finally:
            if lips.owner is socket:
                lips.sample(None, 0, 0)

    @router.websocket('/ws')
    async def device_ws(socket: WebSocket):
        expected = 'Bearer ' + settings.device_token
        supplied = socket.headers.get('authorization', '')
        if not settings.device_token or not secrets.compare_digest(supplied.encode(), expected.encode()):
            await socket.close(code=1008)
            return
        await socket.accept()
        changed = asyncio.Event()
        bridge.listeners.add(changed)

        async def receive():
            while True:
                frame = await asyncio.wait_for(socket.receive_text(), timeout=35)
                if frame == 'lips:ready':
                    continue
                if frame in ('lips:ready4', 'lips:ready5', 'lips:ready6'):
                    if frame in ('lips:ready5', 'lips:ready6'):
                        bridge.lips.capable.add(changed)
                    bridge.lips.boards[changed] = None
                    changed.set()
                elif (changed in bridge.lips.boards and frame.startswith('lips:ack:')
                      and frame[9:].isascii() and frame[9:].isdigit() and len(frame) <= 19):
                    # A newer command may have superseded this one while the ACK was in flight.
                    if frame[9:] == str(bridge.lips.command_id):
                        bridge.lips.boards[changed] = bridge.lips.command_id
                elif frame == 'lips:error' and changed in bridge.lips.boards:
                    bridge.lips.boards[changed] = None
                elif frame.startswith('distance:') and frame[9:].isascii() and frame[9:].isdigit() and len(frame)<=12:
                    bridge.distance(int(frame[9:]))
                elif frame in ('nearby:0', 'nearby:1'):
                    bridge.nearby_at = bridge.clock() if frame.endswith('1') else None
                elif frame.startswith('message:') and 0 < len(frame[8:].strip()) <= 512:
                    bridge.receive(frame[8:].strip())
                elif frame != 'heartbeat':
                    await socket.close(code=1008)
                    return

        async def publish():
            previous = None
            sent_revision = None
            sent_sample = None
            next_refresh = 0
            loop = asyncio.get_running_loop()
            while True:
                changed.clear()
                if changed in bridge.lips.boards and sent_revision != bridge.lips.command_id:
                    sent_revision = bridge.lips.command_id
                    await socket.send_text(bridge.lips.frame(changed))
                state = bridge.talking
                if state != previous or loop.time() >= next_refresh:
                    await socket.send_json({'talking': state})
                    previous = state
                    # Renew the output watchdog only while speech is active.
                    next_refresh = loop.time() + (1 if state else 15)
                if state and bridge.lips.follows_audio(changed) and sent_sample != bridge.lips.sample_id:
                    sent_sample = bridge.lips.sample_id
                    await socket.send_text(f'mouth:{round(bridge.lips.opening)}')
                try:
                    await asyncio.wait_for(changed.wait(), max(0, next_refresh - loop.time()))
                except asyncio.TimeoutError:
                    pass

        tasks = [asyncio.create_task(receive()), asyncio.create_task(publish())]
        try:
            done, _ = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
            for task in done:
                task.result()
        except (WebSocketDisconnect, asyncio.TimeoutError, OSError):
            pass
        finally:
            bridge.lips.capable.discard(changed)
            bridge.lips.boards.pop(changed, None)
            bridge.lips.preview.pop(changed, None)
            bridge.listeners.discard(changed)
            if not bridge.listeners:
                bridge.sample_at = None
                bridge.nearby_at = None
                bridge.notify()
            for task in tasks:
                task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)

    @router.get('/lips', dependencies=[Depends(admin_auth)])
    async def lip_settings():
        return bridge.lips.status()

    @router.post('/lips', dependencies=[Depends(admin_auth)])
    async def command_lips(action: Literal['test', 'stop'], channel: int = Query(-1, ge=-1, le=3),
                           body: Calibration | None = None):
        if action == 'stop':
            bridge.lips.stop()
        elif body is not None:
            bridge.lips.test(body, channel)
        else:
            raise DomainError('Provide test angles.', 422)
        for changed in bridge.listeners:
            changed.set()
        return bridge.lips.status()

    @router.patch('/lips', dependencies=[Depends(admin_auth)])
    async def save_lips(body: Calibration):
        bridge.lips.save(body)
        for changed in bridge.listeners:
            changed.set()
        return bridge.lips.status()

    @router.post('/playback', dependencies=[Depends(admin_auth)])
    async def playback(body: PlaybackState):
        # Display music follows playback even without a physical board.
        bridge.playback(str(body.client_id), body.sequence, body.talking)
        return {'talking': bridge.talking}

    @router.get('/status', dependencies=[Depends(admin_auth)])
    async def status(after: int | None = None):
        if after == bridge.revision:
            try:
                await asyncio.wait_for(bridge.changed.wait(), timeout=2)
            except asyncio.TimeoutError:
                pass
        return bridge.status(bool(settings.device_token))

    @router.patch('/status', dependencies=[Depends(admin_auth)])
    async def configure_presence(body: PresenceSettings):
        bridge.configure(body)
        return bridge.status(bool(settings.device_token))

    @router.get('/talking', response_class=PlainTextResponse, dependencies=[Depends(device_auth)])
    async def talking(x_nearby: Literal['0', '1'] | None = Header(None)):
        bridge.seen()
        bridge.nearby_at = bridge.clock() if x_nearby == '1' else None
        return PlainTextResponse(f'talking={bridge.talking}', headers={'Cache-Control': 'no-store'})

    @router.post('/messages', dependencies=[Depends(device_auth)])
    async def message(body: str = Body(media_type='text/plain', min_length=1, max_length=512)):
        if not body.strip():
            raise DomainError('Message cannot be blank', 422)
        bridge.receive(body.strip())
        return {'ok': True, 'message_id': bridge.message_id}

    return router
