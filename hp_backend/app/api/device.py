import secrets
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Body, Depends
from fastapi.responses import PlainTextResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, Field

from app.core.exceptions import DomainError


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

    @router.post('/playback', dependencies=[Depends(admin_auth)])
    async def playback(body: PlaybackState):
        if settings.device_token:
            bridge.playback(str(body.client_id), body.sequence, body.talking)
        return {'talking': bridge.talking}

    @router.get('/status', dependencies=[Depends(admin_auth)])
    async def status():
        return bridge.status(bool(settings.device_token))

    @router.get('/talking', response_class=PlainTextResponse, dependencies=[Depends(device_auth)])
    async def talking():
        bridge.seen()
        return PlainTextResponse(f'talking={bridge.talking}', headers={'Cache-Control': 'no-store'})

    @router.post('/messages', dependencies=[Depends(device_auth)])
    async def message(body: str = Body(media_type='text/plain', min_length=1, max_length=512)):
        if not body.strip():
            raise DomainError('Message cannot be blank', 422)
        bridge.receive(body.strip())
        return {'ok': True, 'message_id': bridge.message_id}

    return router
