"""Optional phone listener. Only the two scan operations reach the local server."""
import httpx
from fastapi import FastAPI, Request, Response

app = FastAPI(openapi_url=None)
SCAN = '/api/v1/dobby'


@app.api_route(SCAN, methods=['GET', 'POST'])
async def scan(request: Request):
    payload = bytearray()
    async for chunk in request.stream():
        if len(payload) + len(chunk) > 1024:
            return Response(status_code=413)
        payload.extend(chunk)
    async with httpx.AsyncClient(trust_env=False) as client:
        result = await client.request(request.method, 'http://127.0.0.1:8027' + SCAN,
                                      content=bytes(payload), headers={'Content-Type': 'application/json'})
    return Response(result.content, result.status_code, media_type=result.headers.get('content-type'),
                    headers={'Cache-Control': 'no-store'})
