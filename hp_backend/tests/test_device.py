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


def test_proximity_on_display(device):
    client, _, now = device
    def nearby():
        return client.get('/api/v1/display/events', headers=ADMIN).json()['nearby']
    assert not nearby()
    for value in ('1', '0', '1'):
        response = client.get('/api/v1/device/talking', headers={**DEVICE, 'X-Nearby': value})
        assert response.text == 'talking=0'
        assert nearby() == (value == '1')
        assert client.get('/api/v1/device/status', headers=ADMIN).json()['nearby'] == (value == '1')
    now[0] += 3
    assert not nearby()
    assert not client.get('/api/v1/device/status', headers=ADMIN).json()['nearby']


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
    assert status.pop('presence') == {'detection': True, 'distance': 100, 'arrival': 2, 'departure': 5}
    assert status.pop('sensor_live') is False
    assert status.pop('revision') == 0
    assert status == {'enabled': True, 'connected': True, 'talking': 1, 'nearby': False,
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


def test_socket_push_reconnect_and_lease_expiry(device):
    from starlette.websockets import WebSocketDisconnect
    client, bridge, now = device
    url = '/api/v1/device/ws'
    for headers in ({}, ADMIN):
        with pytest.raises(WebSocketDisconnect):
            with client.websocket_connect(url, headers=headers):
                pytest.fail('unauthorized socket')
    body = {'client_id': str(uuid4()), 'sequence': 1, 'talking': 1}
    with client.websocket_connect(url, headers=DEVICE) as board:
        assert board.receive_text() == '{"talking":0}'
        board.send_text('heartbeat')
        board.send_text('nearby:1')
        board.send_text('message:Board ready')
        client.post('/api/v1/device/playback', json=body, headers=ADMIN)
        assert board.receive_text() == '{"talking":1}'
        assert bridge.nearby and bridge.last_message == 'Board ready'
        assert bridge.status(True)['connected']
    assert not bridge.listeners
    with client.websocket_connect(url, headers=DEVICE) as board:
        assert board.receive_json() == {'talking': 1}
        now[0] += 5
        assert board.receive_json() == {'talking': 0}
        client.post('/api/v1/device/playback', json={**body,'sequence':2}, headers=ADMIN)
        assert board.receive_json() == {'talking': 1}
        client.post('/api/v1/device/playback', json={**body,'sequence':3,'talking':0}, headers=ADMIN)
        assert board.receive_json() == {'talking': 0}


def test_presence_threshold_delays_and_settings(device):
    client, bridge, now = device
    url = '/api/v1/device/status'
    config = dict(detection=True, distance=100, arrival=2, departure=5)
    assert client.patch(url, json=config, headers=DEVICE).status_code == 401
    assert client.patch(url, json={**config,'distance':251}, headers=ADMIN).status_code == 422
    bridge.distance(100)
    now[0] += 1
    bridge.distance(101)
    bridge.distance(99)
    assert not bridge.nearby
    now[0] += 2
    bridge.distance(99)
    assert bridge.nearby
    for i in range(6):
        bridge.distance(0)
        assert bridge.nearby == (i<5)
        now[0] += 1
    config.update(distance=150,arrival=0)
    assert client.patch(url, json=config, headers=ADMIN).status_code == 200
    assert DeviceBridge(config_path=bridge.config_path).config.distance == 150
    bridge.distance(125)
    assert bridge.nearby
    client.patch(url, json={**config,'detection':False}, headers=ADMIN)
    bridge.distance(75)
    assert not bridge.nearby
    now[0] += 4
    assert not bridge.sensor_live


def test_lip_calibration_and_reconnect(device):
    from app.infrastructure.lips import Lips
    client, bridge, _ = device
    url = '/api/v1/device/lips'
    assert client.get(url, headers=DEVICE).status_code == 401
    initial = client.get(url, headers=ADMIN).json()
    assert not initial['locked'] and not initial['online']
    with client.websocket_connect('/api/v1/device/ws', headers=DEVICE) as ws:
        assert ws.receive_json() == {'talking':0}
        ws.send_text('lips:ready4')
        assert ws.receive_text().startswith('lips:0,0,700,')
        initial['motors'][0]['opened'] = 181
        assert client.patch(url,json=initial,headers=ADMIN).status_code == 422
        initial['motors'][0]['opened'] = 80
        initial['motors'][1]['opened'] = 100
        initial['locked'] = True
        saved = client.patch(url,json=initial,headers=ADMIN).json()
        assert saved['locked']
        assert ws.receive_text().startswith('lips:1,1,700,90,80,90,100')
        ws.send_text('lips:ack:0')  # delayed ACK must not close the connection
        ws.send_text('lips:ack:1')
        assert client.patch(url,json=initial,headers=ADMIN).status_code == 409
        assert client.get(url,headers=ADMIN).json()['applied']
        assert client.patch(url,json={**saved,'cycle_ms':400},headers=ADMIN).status_code == 409
        assert Lips(bridge.lips.path).settings.locked
    assert not bridge.lips.boards
    with client.websocket_connect('/api/v1/device/ws', headers=DEVICE) as ws:
        ws.receive_json()
        ws.send_text('lips:ready4')
        assert ws.receive_text().startswith('lips:1,1,700,90,80,90,100')
        unlocked = client.patch(url,json={**saved,'locked':False},headers=ADMIN).json()
        assert not unlocked['locked']
        assert ws.receive_text().startswith('lips:2,0,700,')


@pytest.mark.parametrize('locked', [False, True])
def test_zero_hold_preserves_angles(device, locked):
    client, bridge, _ = device
    url = '/api/v1/device/lips'
    state = client.get(url, headers=ADMIN).json()
    state['motors'][0]['opened'] = 80
    state['locked'] = locked
    state = client.patch(url, headers=ADMIN, json=state).json()
    state['zeroed'] = True
    assert client.patch(url, headers=ADMIN, json=state).status_code == 409
    with client.websocket_connect('/api/v1/device/ws', headers=DEVICE) as ws:
        ws.receive_json()
        ws.send_text('lips:ready4')
        ws.receive_text()
        saved = client.patch(url, headers=ADMIN, json=state).json()
        assert saved['locked'] and saved['zeroed']
        assert ws.receive_text() == 'lips:2,1,700,0,0,0,0,0,0,0,0'
        assert saved['motors'][0]['opened'] == 80
        saved.update(locked=False,zeroed=False)
        assert client.patch(url, headers=ADMIN, json=saved).status_code == 200
        assert ws.receive_text() == 'lips:3,0,700,90,80,90,100,90,90,90,90'


def test_mirror_preview_stop_and_center(device):
    client, bridge, _ = device
    url = '/api/v1/device/lips'
    state = client.get(url, headers=ADMIN).json()
    state['motors'][0].update(opened=70, offset=2)
    state['motors'][1].update(offset=-3)
    with client.websocket_connect('/api/v1/device/ws', headers=DEVICE) as ws:
        ws.receive_json()
        ws.send_text('lips:ready4')
        ws.receive_text()
        assert client.post(url+'?action=test&channel=1', headers=ADMIN, json=state).is_success
        assert ws.receive_text() == 'lips:1,4,700,92,72,85,105,90,90,90,90'
        assert bridge.lips.settings.motors[0].opened == 90
        state['centered'] = True
        assert client.patch(url, headers=ADMIN, json=state).is_success
        assert ws.receive_text() == 'lips:2,1,700,90,90,90,90,90,90,90,90'
        assert not client.post(url+'?action=stop', headers=ADMIN).json()['locked']
        assert ws.receive_text().startswith('lips:3,0,')
        state['motors'][0]['opened'] = 180
        assert client.patch(url, headers=ADMIN, json=state).status_code == 422


def test_legacy_lips_start_released(tmp_path):
    import json
    from app.infrastructure.lips import Lips
    path = tmp_path / 'old.json'
    path.write_text(json.dumps(dict(locked=True, zeroed=True,
                                  motors=[dict(closed=x, opened=90) for x in (70, 80, 100)])))
    cfg = Lips(path).settings
    assert not cfg.locked and not cfg.zeroed
    assert [pair[0] for pair in cfg.endpoints()] == [70, 110, 100, 80]


def test_reactive_mouth(device):
    client, bridge, _ = device
    url = '/api/v1/device'
    state = client.get(url+'/lips', headers=ADMIN).json()
    state['locked'] = True
    state['response'].update(smoothing=0, maximum=65)
    assert client.patch(url+'/lips', headers=ADMIN, json=state).is_success
    bridge.playback('voice', 1, 1)
    with client.websocket_connect(url+'/ws', headers=DEVICE) as ws:
        assert ws.receive_json()['talking'] == 1
        ws.send_text('lips:ready5')
        assert ws.receive_text().startswith('lips:1,7,')
        assert ws.receive_text() == 'mouth:0'
        with client.websocket_connect(url+'/levels') as levels:
            levels.send_text('admin-test')
            def sample(level, pitch):
                levels.send_json(dict(level=level, pitch=pitch))
                return int(ws.receive_text().split(':')[1])
            assert 0 < sample(50, 100) < sample(50, 300) < 65
            assert sample(100, 400) == 65
            assert sample(15, 200) == 0
            assert sample(60, 200) > 0
        assert ws.receive_text() == 'mouth:0'
    assert not bridge.lips.capable


@pytest.mark.parametrize('hello', ['lips:ready5', 'lips:ready6'])
def test_fixed_swing_on_reactive_board(device, hello):
    client, bridge, _ = device
    state = bridge.lips.settings
    state.response.reactive = False
    state.locked = True
    with client.websocket_connect('/api/v1/device/ws', headers=DEVICE) as ws:
        ws.receive_json()
        ws.send_text(hello)
        assert ws.receive_text().startswith('lips:0,1,')


def test_display_follows_playback_across_clients(device):
    client, bridge, _ = device
    with client.websocket_connect('/api/v1/device/levels?monitor=true&speech=true') as ws:
        ws.send_text('admin-test')
        assert ws.receive_json() == 0
        bridge.playback('reply', 1, 1)
        assert ws.receive_json() == 1
        bridge.playback('recording', 1, 1)
        bridge.playback('reply', 2, 0)
        bridge.playback('recording', 2, 0)
        assert ws.receive_json() == 0


def test_lower_right_zero_preview(device):
    client, bridge, _ = device
    url = '/api/v1/device/lips'
    state = client.get(url, headers=ADMIN).json()
    state['motors'][3].update(closed=0, opened=0, mirror=False, offset=0)
    state['cycle_ms'] = 600
    with client.websocket_connect('/api/v1/device/ws', headers=DEVICE) as ws:
        ws.receive_json()
        ws.send_text('lips:ready5')
        ws.receive_text()
        assert client.post(url+'?action=test&channel=3', headers=ADMIN, json=state).is_success
        assert ws.receive_text() == 'lips:1,6,600,90,90,90,90,90,90,0,0'
        assert bridge.lips.settings.motors[3].closed == 90
        assert not bridge.lips.settings.locked


def test_audio_gap_uses_preview_and_respects_pause(device):
    client, bridge, _ = device
    bridge.lips.settings.locked = True
    bridge.playback('chat', 1, 1)
    with client.websocket_connect('/api/v1/device/ws', headers=DEVICE) as board:
        assert board.receive_json()['talking'] == 1
        board.send_text('lips:ready5')
        assert board.receive_text().startswith('lips:0,7,')
        assert board.receive_text() == 'mouth:0'
        with client.websocket_connect('/api/v1/device/levels') as levels:
            levels.send_text('admin-test')
            levels.send_json(dict(level=50, pitch=160, future=[60]*10+[0, 70], pitches=[200]*12))
            # 500 ms without a browser update exceeds both previous timeouts.
            for _ in range(11):
                assert int(board.receive_text().split(':')[1]) > 0
            assert board.receive_text() == 'mouth:0'
            assert int(board.receive_text().split(':')[1]) > 0
            assert board.receive_text() == 'mouth:0'
            levels.send_json(dict(level=80, pitch=200, future=[60]*20))
            assert int(board.receive_text().split(':')[1]) > 0
        assert board.receive_text() == 'mouth:0'
