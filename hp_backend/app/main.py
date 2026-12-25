from pathlib import Path
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from app.domain.models import House


from fastapi import Cookie, FastAPI, HTTPException, Response, WebSocket
from app.api.headset import headset
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from app.core.config import Settings
from app.core.exceptions import DomainError
from app.infrastructure.ai.providers import AI
from app.infrastructure.participants import Participants
from app.api.router import create_router
from app.infrastructure.device import DeviceBridge


class Scan(BaseModel):
    house: House
    token: str = Field(pattern=r'^[a-zA-Z0-9_-]{32}$')


class FrontendFiles(StaticFiles):
    async def get_response(self, path, scope):
        if scope['path'].startswith('/api/'):
            raise HTTPException(404)
        return await super().get_response(path, scope)


def create_app(settings=None):
    settings=settings or Settings()
    settings.validate()
    settings.audio_dir.mkdir(parents=True,exist_ok=True)
    participants=Participants(settings.participants_db)
    ai=AI(settings,settings.audio_dir,participants)
    app=FastAPI(title='Audio Chat',version='1.0.0',description='Groq chat replies converted to downloadable audio by ElevenLabs.')
    app.state.ai=ai
    app.state.device=DeviceBridge(config_path=settings.participants_db.with_name('.env.presence.json'))
    app.add_middleware(CORSMiddleware,allow_origins=[origin.strip() for origin in settings.origins.split(',') if origin.strip()],allow_methods=['GET','POST','PATCH','DELETE'],allow_headers=['Authorization','Content-Type'])

    @app.exception_handler(DomainError)
    async def domain_error(request,exc):
        return JSONResponse(status_code=exc.status,content={'error':{'code':'domain_error','message':exc.message}})

    @app.exception_handler(RequestValidationError)
    async def invalid_request(request,exc):
        return JSONResponse(status_code=422,content={'error':{'code':'validation_error','message':'Invalid request fields','details':[{'field':'.'.join(str(p) for p in e['loc']),'message':e['msg']} for e in exc.errors()]}})

    @app.exception_handler(Exception)
    async def unexpected(request,exc):
        return JSONResponse(status_code=500,content={'error':{'code':'internal_error','message':'Unable to complete the request. Please retry.'}})

    @app.websocket('/api/v1/headset')
    async def local_headset(socket: WebSocket):
        await headset(socket, settings.admin_token)

    @app.get('/api/v1/health')
    def health(): return {'status':'ok'}

    @app.get('/api/v1/dobby')
    def mobile():
        return FileResponse(Path(__file__).with_name('dobby.html'))

    @app.post('/api/v1/dobby')
    async def verify(body: Scan, hunt_phone: str | None = Cookie(None)):
        async with ai.agents['treasure_hunt'].lock:
            clue, fresh = ai.treasure_hunt.scan(body.house, body.token, hunt_phone)
            if fresh:
                ai.display.publish('completion', house=body.house, challenge=2)
            return {'clue': clue, 'horcruxes': ai.treasure_hunt.phone_clues(body.house)}

    @app.post('/api/v1/dobby/join')
    def join(body: Scan, response: Response, hunt_phone: str | None = Cookie(None)):
        phone = ai.treasure_hunt.join_phone(body.house, body.token, hunt_phone)
        response.set_cookie('hunt_phone', phone, max_age=7 * 86400, path='/api/v1/dobby', httponly=True, samesite='lax')
        return {'house': body.house}

    @app.post('/api/v1/dobby/horcrux')
    async def horcrux(body: Scan, hunt_phone: str | None = Cookie(None)):
        async with ai.agents['treasure_hunt'].lock:
            name, found, fresh = ai.treasure_hunt.find_horcrux(body.house, body.token, hunt_phone)
            if fresh:
                ai.display.publish('horcrux', house=body.house, name=name, found=found)
            return {'name': name, 'horcruxes': ai.treasure_hunt.phone_clues(body.house)}

    app.include_router(create_router(ai,settings,app.state.device))
    web = Path(__file__).resolve().parents[2] / 'hp_frontend/dist/hp-frontend/browser'
    if (web / 'index.html').is_file():
        @app.get('/arduino', include_in_schema=False)
        @app.get('/qr-codes', include_in_schema=False)
        @app.get('/chat', include_in_schema=False)
        @app.get('/display', include_in_schema=False)
        def angular_page():
            return FileResponse(web / 'index.html', headers={'Cache-Control': 'no-cache'})

        app.mount('/', FrontendFiles(directory=web, html=True), name='frontend')
    return app

app=create_app()
