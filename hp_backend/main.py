"""Serve the API and built Angular application on one configurable port."""
import errno
import os
import socket
import sys

import httpx
from dotenv import load_dotenv


def already_running(host, port):
    address = '127.0.0.1' if host == '0.0.0.0' else host
    with socket.socket() as probe:
        try:
            probe.bind((host, port))
            return False
        except OSError as exc:
            if exc.errno not in (errno.EADDRINUSE, errno.EACCES):
                raise

    url = f'http://{address}:{port}'
    try:
        with httpx.Client(base_url=url, timeout=3, trust_env=False) as client:
            if (client.get('/api/v1/health').json() == {'status': 'ok'}
                    and '/api/v1/chat/audio' in client.get('/openapi.json').json()['paths']):
                print(f'HP is already running. Open {url}/chat or {url}/display')
                return True
    except (httpx.HTTPError, ValueError, KeyError, TypeError):
        pass
    sys.exit(f'Port {port} is occupied. Could not verify the HP server. No processes were stopped.')


if __name__ == '__main__':
    import uvicorn

    load_dotenv()
    host = os.getenv('HOST', '0.0.0.0')
    port = int(os.getenv('PORT', '4020'))
    if already_running(host, port):
        sys.exit(0)
    if '--check' in sys.argv:
        sys.exit(2)  # Launcher should build and start the app.
    from app.main import app
    uvicorn.run(app, host=host, port=port)
else:
    from app.main import app
