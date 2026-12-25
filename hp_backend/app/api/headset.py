"""Local Windows play/pause button, held only while Chat has opted in."""
import asyncio
import ctypes
import secrets
import sys
from ctypes import wintypes

from fastapi import WebSocket, WebSocketDisconnect

HOTKEY_ID = 0x4012
WM_HOTKEY = 0x0312
MOD_NOREPEAT = 0x4000
VK_MEDIA_PLAY_PAUSE = 0xB3
_in_use = False


async def headset(socket: WebSocket, token: str):
    global _in_use
    if (sys.platform != 'win32' or not socket.client
            or socket.client.host not in ('127.0.0.1', '::1')
            or socket.headers.get('origin') not in {
                f'http://localhost:{socket.url.port}', f'http://127.0.0.1:{socket.url.port}'}):
        await socket.close()
        return
    await socket.accept()
    try:
        supplied = await asyncio.wait_for(socket.receive_text(), timeout=5)
        if not secrets.compare_digest(supplied.encode(), token.encode()):
            await socket.close(code=1008)
            return
        user = ctypes.windll.user32
        if _in_use or not user.RegisterHotKey(None, HOTKEY_ID, MOD_NOREPEAT, VK_MEDIA_PLAY_PAUSE):
            await socket.close(code=1013)
            return
        _in_use = True
        try:
            await socket.send_text('ready')
            message = wintypes.MSG()
            # Registration and message polling must run on the same Windows thread.
            while True:
                try:
                    if await asyncio.wait_for(socket.receive_text(), timeout=.06) == 'stop':
                        break
                except asyncio.TimeoutError:
                    pass
                while user.PeekMessageW(ctypes.byref(message), None, WM_HOTKEY, WM_HOTKEY, 1):
                    if message.wParam == HOTKEY_ID:
                        await socket.send_text('toggle')
        finally:
            user.UnregisterHotKey(None, HOTKEY_ID)
            _in_use = False
    except (WebSocketDisconnect, asyncio.TimeoutError, OSError):
        return
