from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.infrastructure.device import DeviceBridge
from app.main import create_app


@pytest.fixture
def device(tmp_path):
    app = create_app(Settings(audio_dir=tmp_path/'audio', participants_db=tmp_path/'people.db',
                              admin_token='admin-test', device_token='device-test'))
    now = [100.0]
    bridge = app.state.device
    bridge.clock = lambda: now[0]
    with TestClient(app) as client:
        yield client, bridge, now


ADMIN = {'Authorization': 'Bearer admin-test'}
DEVICE = {'Authorization': 'Bearer device-test'}


def test_two_way_messages_and_playback(device):
    client, bridge, now = device
    client_id = str(uuid4())
    body = {'client_id': client_id, 'sequence': 1, 'talking': 1}
    assert client.post('/api/v1/device/playback', json=body, headers=ADMIN).status_code == 200
    state = client.get('/api/v1/device/talking', headers=DEVICE)
    assert state.text == 'talking=1'
    assert state.headers['cache-control'] == 'no-store'
    assert client.post('/api/v1/device/messages', content='Board ready',
                       headers={**DEVICE, 'Content-Type': 'text/plain'}).json()['ok']
    status = client.get('/api/v1/device/status', headers=ADMIN).json()
    assert status == {'enabled': True, 'connected': True, 'talking': 1,
                      'last_message': 'Board ready', 'message_id': 1}
    assert client.post('/api/v1/device/playback', json={**body, 'sequence': 2, 'talking': 0}, headers=ADMIN).json()['talking'] == 0
    assert client.get('/api/v1/device/talking', headers=DEVICE).text == 'talking=0'


def test_tokens_have_separate_permissions(device):
    client, _, _ = device
    for headers in ({}, ADMIN):
        assert client.get('/api/v1/device/talking', headers=headers).status_code == 401
        assert client.post('/api/v1/device/messages', content='hello', headers={**headers, 'Content-Type': 'text/plain'}).status_code == 401
    for headers in ({}, DEVICE):
        assert client.get('/api/v1/device/status', headers=headers).status_code == 401
        assert client.post('/api/v1/device/playback', headers=headers, json={
            'client_id': str(uuid4()), 'sequence': 1, 'talking': 1}).status_code == 401
    assert client.get('/api/v1/chat/session', headers=DEVICE).status_code == 401


def test_heartbeat_expiry_and_out_of_order_updates(device):
    client, bridge, now = device
    body = {'client_id': str(uuid4()), 'sequence': 1, 'talking': 1}
    client.post('/api/v1/device/playback', json=body, headers=ADMIN)
    client.get('/api/v1/device/talking', headers=DEVICE)
    now[0] += 4
    assert bridge.talking == 1
    client.post('/api/v1/device/playback', json={**body, 'sequence': 2}, headers=ADMIN)
    now[0] += 4
    assert bridge.talking == 1
    assert bridge.status(True)['connected'] is False
    client.post('/api/v1/device/playback', json={**body, 'sequence': 3, 'talking': 0}, headers=ADMIN)
    client.post('/api/v1/device/playback', json=body, headers=ADMIN)
    assert bridge.talking == 0
    client.post('/api/v1/device/playback', json={**body, 'sequence': 4}, headers=ADMIN)
    now[0] += 5
    assert bridge.talking == 0


def test_multiple_browser_playback_leases():
    now = [10.0]
    bridge = DeviceBridge(lambda: now[0])
    bridge.playback('first', 1, 1)
    bridge.playback('second', 1, 0)
    assert bridge.talking == 1
    now[0] += 3
    bridge.playback('second', 2, 1)
    bridge.playback('first', 2, 0)
    assert bridge.talking == 1
    now[0] += 5
    assert bridge.talking == 0


def test_disabled_bridge(tmp_path):
    app = create_app(Settings(audio_dir=tmp_path/'audio', participants_db=tmp_path/'people.db',
                              admin_token='admin-test', device_token=''))
    with TestClient(app) as client:
        assert client.get('/api/v1/device/status', headers=ADMIN).json()['enabled'] is False
        assert client.get('/api/v1/device/talking', headers=DEVICE).status_code == 503


def test_message_and_playback_validation(device):
    client, _, _ = device
    for text in ('', ' ', 'x' * 513):
        assert client.post('/api/v1/device/messages', content=text,
                           headers={**DEVICE, 'Content-Type': 'text/plain'}).status_code == 422
    assert client.post('/api/v1/device/playback', json={
        'client_id': str(uuid4()), 'sequence': 0, 'talking': 2}, headers=ADMIN).status_code == 422
