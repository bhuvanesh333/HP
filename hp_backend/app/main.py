from fastapi import FastAPI
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from app.core.config import Settings
from app.core.exceptions import DomainError
from app.infrastructure.ai.providers import AI
from app.infrastructure.participants import Participants
from app.api.router import create_router
from app.infrastructure.device import DeviceBridge


def create_app(settings=None):
    settings=settings or Settings()
    settings.validate()
    settings.audio_dir.mkdir(parents=True,exist_ok=True)
    participants=Participants(settings.participants_db)
    ai=AI(settings,settings.audio_dir,participants)
    app=FastAPI(title='Audio Chat',version='1.0.0',description='Groq chat replies converted to downloadable audio by ElevenLabs.')
    app.state.ai=ai
    app.state.device=DeviceBridge()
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

    @app.get('/api/v1/health')
    def health(): return {'status':'ok'}

    app.include_router(create_router(ai,settings,app.state.device))
    return app

app=create_app()
