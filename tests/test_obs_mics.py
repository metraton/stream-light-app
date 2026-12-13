"""Tests obs_mics.py: the fade math, ceiling capture, mute at the bottom, and the obs-websocket traffic against a mock OBS."""

import base64
import ctypes
import hashlib
import json
import logging
import math
import socket
import struct
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import obs_mics  # noqa: E402
import serve  # noqa: E402
from obs_mics import MicFader, ObsError, SILENT, SILENT_DB, STEPS  # noqa: E402

PASSWORD = 'mock-Pa55word-7f3c'
SALT = 'lM1GncleQOaCu9lT1yeUZhFYnqhsLLP1G5lAGo3ixaI='
CHALLENGE = '+IxH4CnCiqpX1rM9scsNynZzbOe4KhDeYcTNS3PDaeY='
WEBSOCKET_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'


class FakeClock:
    def __init__(self):
        self.now = 100.0

    def __call__(self):
        return self.now


class RecordingClient:
    """Stands in for ObsClient: answers from a dict of inputs and records every request."""

    def __init__(self, inputs):
        self.inputs = inputs
        self.requests = []

    def request(self, request_type, data=None):
        self.requests.append((request_type, data))
        if request_type == 'GetInputList':
            return {'inputs': [{'inputName': name, 'inputKind': kind} for name, (kind, _, _) in self.inputs.items()]}
        kind, mul, muted = self.inputs[data['inputName']]
        if request_type == 'GetInputVolume':
            return {'inputVolumeMul': mul}
        if request_type == 'GetInputMute':
            return {'inputMuted': muted}
        if request_type == 'SetInputVolume':
            mul = data['inputVolumeMul'] if 'inputVolumeMul' in data else 10 ** (data['inputVolumeDb'] / 20)
            self.inputs[data['inputName']] = (kind, mul, muted)
        if request_type == 'SetInputMute':
            self.inputs[data['inputName']] = (kind, mul, data['inputMuted'])
        return {}

    def close(self):
        pass

    def sent(self, request_type):
        return [data for kind, data in self.requests if kind == request_type]


class TempFilesMixin:
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        self.config = self.folder / 'config.json'
        self.config.write_text(json.dumps({
            'auth_required': True, 'server_enabled': True, 'server_password': PASSWORD, 'server_port': 4455,
        }))
        self.ceilings = self.folder / 'ceilings.json'
        self.states = []


def db_to_mul(db):
    return 10 ** (db / 20)


def step_db(ceiling, position):
    return round(obs_mics.mic_level_db(ceiling, position), 2)


class FadeMathTest(unittest.TestCase):
    def test_the_slider_curve_matches_obs(self):
        """Points of libobs' OBS_FADER_LOG: 0 dB full, -96 dB empty, half the slider at about -18.7 dB."""
        self.assertEqual(obs_mics.fader_deflection(0.0), 1.0)
        self.assertEqual(obs_mics.fader_deflection(-96.0), 0.0)
        self.assertAlmostEqual(obs_mics.fader_db(0.5), -18.74, places=2)
        for db in (-60.0, -27.0, -3.7):
            self.assertAlmostEqual(obs_mics.fader_db(obs_mics.fader_deflection(db)), db, places=9)

    def test_ten_presses_from_mute_to_the_ceiling_move_the_slider_equal_distances(self):
        ceiling = -3.7
        levels = [obs_mics.mic_level_db(ceiling, position) for position in range(SILENT, STEPS + 1)]
        print('\n  levels mute->ceiling -3.7: ' + ', '.join(f'{level:.1f}' for level in levels), end='')
        self.assertEqual(levels[0], -math.inf)
        self.assertAlmostEqual(levels[1], -60.0, places=6)
        self.assertAlmostEqual(levels[STEPS], ceiling, places=6)
        steps = [obs_mics.fader_deflection(b) - obs_mics.fader_deflection(a) for a, b in zip(levels[1:], levels[2:])]
        self.assertTrue(all(abs(step - steps[0]) < 1e-9 for step in steps), steps)
        self.assertTrue(all(a < b for a, b in zip(levels, levels[1:])))

    def test_positions_and_levels_invert(self):
        for ceiling in (0.0, -3.7, -20.0):
            for position in (0.5, 1, 4.25, STEPS):
                level = obs_mics.mic_level_db(ceiling, position)
                self.assertAlmostEqual(obs_mics.mic_position(ceiling, level), position, places=6)

    def test_a_press_moves_one_position_and_stops_at_both_ends(self):
        self.assertEqual(obs_mics.step_position(5, -1), 4)
        self.assertEqual(obs_mics.step_position(SILENT, -1), SILENT)
        self.assertEqual(obs_mics.step_position(STEPS, 1), STEPS)

    def test_a_fade_is_linear_along_the_slider_over_half_a_second(self):
        self.assertEqual(obs_mics.FADE_SECONDS, 0.5)
        self.assertEqual(obs_mics.fade_position(10, 9, 0), 10)
        self.assertAlmostEqual(obs_mics.fade_position(10, 9, 0.25), 9.5)
        self.assertEqual(obs_mics.fade_position(10, 9, 0.5), 9)
        self.assertEqual(obs_mics.fade_position(10, 9, 9), 9)

    def test_volume_requests_stay_inside_the_range_obs_accepts(self):
        self.assertTrue(SILENT_DB <= obs_mics.volume_request('m', 0.0, 0.0001)[1]['inputVolumeDb'] <= -95.9)
        self.assertEqual(obs_mics.volume_request('m', 0.0, STEPS)[1]['inputVolumeDb'], 0.0)

    def test_the_authentication_string_matches_the_dock_vector(self):
        """Same inputs and expected value as tests/test_stream_health.mjs, so both clients agree."""
        self.assertEqual(obs_mics.authentication('supersecretpassword', SALT, CHALLENGE),
                         '1Ct943GAT+6YQUUX47Ia/ncufilbe6+oD6lY+5kaCu4=')


class CeilingCaptureTest(unittest.TestCase):
    capture = staticmethod(obs_mics.capture_ceiling)

    def test_first_sight_keeps_the_level_set_in_obs(self):
        self.assertEqual(self.capture(-6.0, False, None, False), -6.0)

    def test_a_mic_first_seen_at_0_and_muted_starts_at_0_db(self):
        self.assertEqual(self.capture(None, True, None, False), obs_mics.DEFAULT_CEILING_DB)
        self.assertEqual(self.capture(-12.0, True, None, False), obs_mics.DEFAULT_CEILING_DB)

    def test_a_stored_ceiling_survives_a_restart_mid_fade(self):
        self.assertEqual(self.capture(-9.0, False, 0.0, False), 0.0)

    def test_a_level_raised_in_obs_above_the_ceiling_becomes_the_ceiling(self):
        self.assertEqual(self.capture(3.0, False, 0.0, False), 3.0)

    def test_at_the_top_a_level_moved_in_obs_becomes_the_ceiling(self):
        self.assertEqual(self.capture(-4.0, False, 0.0, True), -4.0)

    def test_a_ceiling_is_never_below_the_first_step(self):
        self.assertEqual(self.capture(-80.0, False, None, False), obs_mics.FIRST_STEP_DB)

    def test_an_observed_position_rounds_to_the_nearest_press(self):
        self.assertEqual(obs_mics.nearest_position(float(STEPS)), STEPS)
        self.assertEqual(obs_mics.nearest_position(7.2), 7)
        self.assertEqual(obs_mics.nearest_position(0.3), 1)
        self.assertEqual(obs_mics.nearest_position(SILENT), SILENT)


class FaderTest(TempFilesMixin, unittest.TestCase):
    """Drives MicFader by hand with a recording client and a fake clock."""

    def fader(self, inputs):
        self.client = RecordingClient(inputs)
        self.clock = FakeClock()
        fader = MicFader(self.states.append, self.config, self.ceilings,
                         connect=lambda port, password: self.client, clock=self.clock)
        fader.connect_once()
        self.client.requests.clear()
        return fader

    def run_fade(self, fader, seconds=0.5, tick=0.0625):
        """Ticks the fade on an exact binary step, so the last tick lands on the fade's end."""
        for _ in range(round(seconds / tick)):
            self.clock.now += tick
            fader.tick()

    def level(self, name):
        _, mul, muted = self.client.inputs[name]
        return None if muted else round(20 * math.log10(mul), 2)

    def test_each_press_fades_one_step_over_half_a_second_without_jumps(self):
        fader = self.fader({'Mic/Aux': ('wasapi_input_capture', 1.0, False)})
        self.assertTrue(fader.press(-1))
        self.run_fade(fader)
        volumes = [d['inputVolumeDb'] for d in self.client.sent('SetInputVolume')]
        self.assertEqual(volumes[-1], step_db(0.0, STEPS - 1))
        self.assertEqual(len(volumes), 8)
        self.assertTrue(all(b < a for a, b in zip([0.0] + volumes, volumes)), volumes)

    def test_mics_fade_together_each_below_its_own_ceiling(self):
        fader = self.fader({
            'Mic/Aux': ('wasapi_input_capture', db_to_mul(-6), False),
            'Iriun mic': ('wasapi_input_capture', 1.0, False),
        })
        fader.press(-1)
        self.run_fade(fader)
        self.assertEqual((self.level('Mic/Aux'), self.level('Iriun mic')),
                         (step_db(-6.0, STEPS - 1), step_db(0.0, STEPS - 1)))

    def test_the_bottom_is_muted(self):
        self.ceilings.write_text(json.dumps({'ceilings': {'Mic/Aux': 0.0}}))
        fader = self.fader({'Mic/Aux': ('wasapi_input_capture', db_to_mul(-60), False)})
        fader.press(-1)
        self.run_fade(fader)
        self.assertEqual(self.client.requests[-2:], [
            ('SetInputVolume', {'inputName': 'Mic/Aux', 'inputVolumeMul': 0.0}),
            ('SetInputMute', {'inputName': 'Mic/Aux', 'inputMuted': True}),
        ])
        self.assertEqual(self.client.inputs['Mic/Aux'], ('wasapi_input_capture', 0.0, True))
        self.assertEqual(fader.state()['position'], SILENT)
        self.assertIsNone(fader.state()['mics'][0]['levelDb'])

    def test_a_mic_moved_in_obs_by_hand_moves_the_shared_position(self):
        self.ceilings.write_text(json.dumps({'ceilings': {'Mic/Aux': 0.0}}))
        fader = self.fader({'Mic/Aux': ('wasapi_input_capture', db_to_mul(-3), True)})
        self.assertEqual(fader.state()['position'], SILENT)
        self.client.inputs['Mic/Aux'] = ('wasapi_input_capture', db_to_mul(-3), False)
        fader.refresh()
        self.assertEqual(fader.state()['position'], 8)
        fader.press(-1)
        self.run_fade(fader)
        self.assertEqual(self.level('Mic/Aux'), step_db(0.0, 7))

    def test_a_mic_left_silent_but_unmuted_is_muted_at_true_zero(self):
        fader = self.fader({'Mic/Aux': ('wasapi_input_capture', db_to_mul(SILENT_DB), False)})
        self.assertEqual(self.client.inputs['Mic/Aux'], ('wasapi_input_capture', 0.0, True))
        self.assertEqual(fader.state()['position'], SILENT)

    def test_each_press_logs_its_direction_and_resulting_level(self):
        self.ceilings.write_text(json.dumps({'ceilings': {'Mic/Aux': 0.0}}))
        fader = self.fader({'Mic/Aux': ('wasapi_input_capture', db_to_mul(-60), False)})
        key = '"\'" Minus vk=0xDB scan=0x0C hook'
        with self.assertLogs('mics', logging.INFO) as logged:
            fader.press(1, '"¿" Equal vk=0xDD scan=0x0D hook')
            self.run_fade(fader)
            fader.press(-1, key)
            fader.press(-1, key)
        self.assertEqual(logged.output, [
            f'INFO:mics:mic key up ["¿" Equal vk=0xDD scan=0x0D hook]: 2/10 -> Mic/Aux {step_db(0.0, 2):.1f} dB',
            f'INFO:mics:mic key down [{key}]: 1/10 -> Mic/Aux -60.0 dB',
            f'INFO:mics:mic key down [{key}]: 0/10 -> Mic/Aux muted',
        ])

    def test_the_first_press_up_from_mute_is_near_silent(self):
        fader = self.fader({'Mic/Aux': ('wasapi_input_capture', 0.0, True)})
        self.assertEqual(fader.state()['mics'], [
            {'name': 'Mic/Aux', 'levelDb': None, 'ceilingDb': 0.0, 'fill': 0.0, 'muted': True}])
        fader.press(1)
        self.run_fade(fader)
        self.assertEqual(self.client.requests[0], ('SetInputMute', {'inputName': 'Mic/Aux', 'inputMuted': False}))
        self.assertEqual(self.level('Mic/Aux'), -60.0)
        self.assertEqual(fader.state()['mics'][0]['fill'], 0.1)

    def test_up_during_a_down_fade_reverses_from_the_current_level(self):
        fader = self.fader({'Mic/Aux': ('wasapi_input_capture', 1.0, False)})
        fader.press(-1)
        self.run_fade(fader, 0.25)
        midway = self.level('Mic/Aux')
        self.assertEqual(midway, step_db(0.0, STEPS - 0.5))
        self.client.requests.clear()
        fader.press(1)
        self.run_fade(fader)
        volumes = [d['inputVolumeDb'] for d in self.client.sent('SetInputVolume')]
        self.assertTrue(all(b > a for a, b in zip([midway] + volumes, volumes)), volumes)
        self.assertEqual(volumes[-1], 0.0)

    def test_a_ceiling_edited_in_the_panel_is_kept_for_the_next_session(self):
        fader = self.fader({'Mic/Aux': ('wasapi_input_capture', 1.0, False)})
        self.assertTrue(fader.set_ceiling('Mic/Aux', -4))
        self.run_fade(fader)
        self.assertEqual(self.level('Mic/Aux'), -4.0)
        self.assertEqual(json.loads(self.ceilings.read_text()), {'ceilings': {'Mic/Aux': -4.0}})
        self.assertEqual(self.fader({'Mic/Aux': ('wasapi_input_capture', db_to_mul(-10), False)})
                         .state()['mics'][0]['ceilingDb'], -4.0)

    def test_a_press_does_nothing_while_obs_is_out_of_reach(self):
        def refuse(port, password):
            raise ObsError('obs-closed')
        fader = MicFader(self.states.append, self.config, self.ceilings, connect=refuse)
        fader.connect_once()
        self.assertFalse(fader.press(-1))
        self.assertEqual(fader.state(), {'status': 'obs-closed', 'position': None, 'steps': STEPS, 'mics': []})

    def test_websocket_off_or_missing_config_is_reported(self):
        self.config.write_text(json.dumps({'server_enabled': False, 'server_password': PASSWORD}))
        fader = MicFader(self.states.append, self.config, self.ceilings)
        fader.connect_once()
        self.assertEqual(fader.state()['status'], 'websocket-off')
        fader = MicFader(self.states.append, self.folder / 'missing.json', self.ceilings)
        fader.connect_once()
        self.assertEqual(fader.state()['status'], 'no-config')

    def test_settings_never_show_the_password(self):
        settings = obs_mics.read_websocket_settings(self.config)
        self.assertEqual(settings.password, PASSWORD)
        self.assertNotIn(PASSWORD, repr(settings))


class MockObs(threading.Thread):
    """An obs-websocket v5 server on loopback: Hello with an auth challenge, checks Identify, answers input requests."""

    INPUTS = {
        'Mic/Aux': ('wasapi_input_capture', 0.0, True),
        'Iriun Webcam mic': ('wasapi_input_capture', db_to_mul(-6), False),
        'Application Audio Capture (BETA)': ('wasapi_process_output_capture', 0.86, False),
    }

    def __init__(self, password):
        super().__init__(daemon=True)
        self.password = password
        self.listener = socket.create_server(('127.0.0.1', 0))
        self.port = self.listener.getsockname()[1]
        self.client = RecordingClient(dict(self.INPUTS))
        self.identify = None
        self.authenticated = None

    def run(self):
        while True:
            try:
                connection, _ = self.listener.accept()
            except OSError:
                return
            with connection:
                try:
                    self.serve(connection)
                except (OSError, ValueError):
                    pass

    def serve(self, connection):
        reader = connection.makefile('rb')
        head = b''
        while not head.endswith(b'\r\n\r\n'):
            head += reader.readline()
        key = [line.split(b': ', 1)[1] for line in head.split(b'\r\n') if line.lower().startswith(b'sec-websocket-key')][0]
        accept = base64.b64encode(hashlib.sha1(key + WEBSOCKET_GUID.encode()).digest()).decode()
        connection.sendall(('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n'
                            f'Sec-WebSocket-Accept: {accept}\r\nSec-WebSocket-Protocol: obswebsocket.json\r\n\r\n').encode())
        send(connection, {'op': 0, 'd': {'obsWebSocketVersion': '5.5.6', 'rpcVersion': 1,
                                         'authentication': {'challenge': CHALLENGE, 'salt': SALT}}})
        self.identify = receive(reader)
        self.authenticated = self.identify['d'].get('authentication') == obs_mics.authentication(
            self.password, SALT, CHALLENGE)
        if not self.authenticated:
            connection.sendall(bytes([0x88, 2]) + struct.pack('!H', 4009))
            return
        send(connection, {'op': 2, 'd': {'negotiatedRpcVersion': 1}})
        while True:
            request = receive(reader)['d']
            data = self.client.request(request['requestType'], request.get('requestData'))
            send(connection, {'op': 7, 'd': {
                'requestType': request['requestType'], 'requestId': request['requestId'],
                'requestStatus': {'result': True, 'code': 100}, 'responseData': data}})

    def close(self):
        self.listener.close()


def send(connection, message):
    payload = json.dumps(message).encode()
    header = bytes([0x81, len(payload)]) if len(payload) < 126 else bytes([0x81, 126]) + struct.pack('!H', len(payload))
    connection.sendall(header + payload)


def receive(reader):
    first, second = reader.read(2)
    if first & 0x0F == 0x8:
        raise ValueError('closed')
    length = second & 0x7F
    if length == 126:
        length = struct.unpack('!H', reader.read(2))[0]
    mask = reader.read(4)
    return json.loads(bytes(b ^ mask[i % 4] for i, b in enumerate(reader.read(length))))


class MockObsWebsocketTest(TempFilesMixin, unittest.TestCase):
    """The real client against a mock obs-websocket: auth, which inputs get requests, and where the password goes."""

    def setUp(self):
        super().setUp()
        self.obs = MockObs(PASSWORD)
        self.obs.start()
        self.addCleanup(self.obs.close)
        self.config.write_text(json.dumps({
            'auth_required': True, 'server_enabled': True, 'server_password': PASSWORD, 'server_port': self.obs.port,
        }))
        self.logged = []
        handler = logging.Handler(logging.DEBUG)
        handler.emit = lambda record: self.logged.append(handler.format(record))
        handler.setFormatter(logging.Formatter('%(name)s %(levelname)s %(message)s'))
        root = logging.getLogger()
        root.addHandler(handler)
        previous = root.level
        root.setLevel(logging.DEBUG)
        self.addCleanup(root.removeHandler, handler)
        self.addCleanup(root.setLevel, previous)

    def test_only_the_two_mics_get_volume_requests_after_authenticating(self):
        clock = FakeClock()
        fader = MicFader(self.states.append, self.config, self.ceilings, clock=clock)
        self.addCleanup(fader.stop)
        fader.connect_once()
        self.assertTrue(self.obs.authenticated)
        self.assertIn('authentication', self.obs.identify['d'])
        self.assertEqual(fader.state()['position'], STEPS)
        for direction in (-1, 1):
            self.assertTrue(fader.press(direction))
            for _ in range(12):
                clock.now += 0.05
                fader.tick()

        volume_targets = {data['inputName'] for data in self.obs.client.sent('SetInputVolume')}
        mute_requests = self.obs.client.sent('SetInputMute')
        last = {d['inputName']: d['inputVolumeDb'] for d in self.obs.client.sent('SetInputVolume')}
        print(f'\n  SetInputVolume sent to {sorted(volume_targets)}, last {last}; SetInputMute {mute_requests}', end='')
        self.assertEqual(volume_targets, {'Mic/Aux', 'Iriun Webcam mic'})
        self.assertEqual(mute_requests, [{'inputName': 'Mic/Aux', 'inputMuted': False}])
        self.assertEqual(self.obs.client.inputs['Application Audio Capture (BETA)'],
                         MockObs.INPUTS['Application Audio Capture (BETA)'])
        self.assertEqual(last, {'Mic/Aux': 0.0, 'Iriun Webcam mic': -6.0})

    def test_the_running_fader_ends_the_bottom_step_at_true_zero_and_muted(self):
        fader = MicFader(self.states.append, self.config, self.ceilings).start()
        self.addCleanup(fader.stop)
        deadline = time.monotonic() + 5
        while fader.state()['position'] != STEPS and time.monotonic() < deadline:
            time.sleep(0.05)
        for _ in range(STEPS):
            self.assertTrue(fader.press(-1))
        while not all(mic['muted'] for mic in fader.state()['mics']) and time.monotonic() < deadline:
            time.sleep(0.05)
        time.sleep(0.2)

        iriun = [(kind, data) for kind, data in self.obs.client.requests
                 if kind.startswith('Set') and data['inputName'] == 'Iriun Webcam mic']
        print(f'\n  last requests for Iriun Webcam mic: {iriun[-2:]}', end='')
        self.assertEqual(iriun[-2:], [
            ('SetInputVolume', {'inputName': 'Iriun Webcam mic', 'inputVolumeMul': 0.0}),
            ('SetInputMute', {'inputName': 'Iriun Webcam mic', 'inputMuted': True}),
        ])
        self.assertEqual(self.obs.client.inputs['Iriun Webcam mic'], ('wasapi_input_capture', 0.0, True))
        self.assertEqual(self.obs.client.sent('SetInputMute'),
                         [{'inputName': 'Iriun Webcam mic', 'inputMuted': True}])

    def test_a_wrong_password_is_reported_and_keys_do_nothing(self):
        self.obs.password = 'another-password'
        fader = MicFader(self.states.append, self.config, self.ceilings)
        fader.connect_once()
        self.assertFalse(self.obs.authenticated)
        self.assertEqual(fader.state()['status'], 'auth-failed')
        self.assertFalse(fader.press(1))

    def test_the_password_reaches_neither_the_logs_nor_the_page(self):
        bridge = serve.Bridge(lambda: [])
        fader = MicFader(bridge.set_mics, self.config, self.ceilings)
        self.addCleanup(fader.stop)
        server = serve.make_server(bridge, 0, fader)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        base = f'http://127.0.0.1:{server.server_address[1]}'
        fader.connect_once()

        status = post(f'{base}/mic', {'step': -1})
        with urllib.request.urlopen(f'{base}/events', timeout=5) as stream:
            served = b''
            while b'event: mics' not in served or not served.endswith(b'\n\n'):
                served += stream.readline()
        for path in ('/', '/js/mic-control.js', '/js/panel/mic-controls.js'):
            with urllib.request.urlopen(f'{base}{path}', timeout=5) as response:
                served += response.read()

        print(f'\n  POST /mic -> {status}; {len(self.logged)} log records, {len(served)} bytes served', end='')
        self.assertEqual(status, 204)
        self.assertTrue(self.obs.authenticated)
        self.assertNotIn(PASSWORD.encode(), served)
        self.assertNotIn(PASSWORD, '\n'.join(self.logged))
        self.assertNotIn(PASSWORD, json.dumps(self.states + [fader.state()]))
        self.assertTrue(any('OBS mics controlled' in line for line in self.logged))


def post(url, body):
    request = urllib.request.Request(url, data=json.dumps(body).encode(),
                                     headers={'Content-Type': 'application/json'}, method='POST')
    try:
        with urllib.request.urlopen(request, timeout=5) as response:
            return response.status
    except urllib.error.HTTPError as error:
        return error.code


class MicEndpointTest(unittest.TestCase):
    def test_mic_posts_are_validated_and_refused_without_obs(self):
        server = serve.make_server(serve.Bridge(lambda: []), 0)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        base = f'http://127.0.0.1:{server.server_address[1]}'
        self.assertEqual(post(f'{base}/mic', {'step': 2}), 400)
        self.assertEqual(post(f'{base}/mic', {'step': True}), 400)
        self.assertEqual(post(f'{base}/mic', {'step': 1}), 409)
        self.assertEqual(post(f'{base}/mic/ceiling', {'input': 'Mic/Aux', 'db': 'loud'}), 400)


LATAM_LANGUAGE = 0x080A


def latam_layout():
    """A Latin American Spanish keyboard layout already loaded for this user, or None."""
    count = serve.user32.GetKeyboardLayoutList(0, None)
    layouts = (ctypes.c_void_p * count)()
    serve.user32.GetKeyboardLayoutList(count, layouts)
    return next((hkl for hkl in layouts if hkl and hkl & 0xFFFF == LATAM_LANGUAGE), None)


class HookKeyMappingTest(unittest.TestCase):
    """The hook describes the two keys right of 0 as the page's mic keys on the Latin American layout."""

    def test_keys_right_of_0_relay_as_apostrophe_and_inverted_question_mark(self):
        layout = latam_layout()
        if layout is None:
            self.skipTest('no Latin American layout installed for this user')
        described = {(scan, modifiers): serve.describe_keystroke(scan, modifiers, layout)
                     for scan in (0x0C, 0x0D) for modifiers in ('none', 'shift')}
        print('\n  ' + ', '.join(f'{k["id"]}={k["key"]!r}' for k in described.values()), end='')
        self.assertEqual(described[(0x0C, 'none')]['key'], "'")
        self.assertEqual(described[(0x0C, 'none')]['code'], 'Minus')
        self.assertEqual(described[(0x0D, 'none')]['key'], '¿')
        self.assertEqual(described[(0x0D, 'none')]['code'], 'Equal')
        self.assertEqual((described[(0x0C, 'shift')]['key'], described[(0x0D, 'shift')]['key']), ('?', '¡'))

    def test_a_layout_the_user_did_not_set_up_is_not_used_to_read_keys(self):
        latam_es, latam_en, us = 0x080A080A, 0x080A0409, 0x04090409
        loaded = [latam_es, latam_en, us]
        self.assertEqual(serve.typing_layout(us, loaded, frozenset({0x080A})), latam_es)
        self.assertEqual(serve.typing_layout(latam_en, loaded, frozenset({0x080A})), latam_en)
        self.assertEqual(serve.typing_layout(us, loaded, frozenset({0x0409})), us)
        self.assertEqual(serve.typing_layout(us, loaded, frozenset()), us)

    def test_whatever_layout_is_focused_the_mic_keys_are_the_two_right_of_0(self):
        """On this PC: Preload lists only Latin American (080a), yet US 0x04090409 is loaded too."""
        configured = serve.configured_layout_ids()
        if LATAM_LANGUAGE not in configured:
            self.skipTest('the Latin American layout is not configured for this user')
        loaded = serve.loaded_layouts()
        for focused in loaded:
            layout = serve.typing_layout(focused, loaded, configured)
            keys = {k['code']: k['key'] for k in (serve.describe_keystroke(scan, 'none', layout)
                                                    for scan in serve.SCAN_TO_CODE) if k}
            print(f'\n  focused {focused:#010x} -> read with {layout:#010x}: Minus={keys["Minus"]!r} '
                  f'Equal={keys["Equal"]!r} BracketLeft={keys["BracketLeft"]!r} Quote={keys["Quote"]!r}', end='')
            self.assertEqual((keys['Minus'], keys['Equal']), ("'", '¿'))
            self.assertEqual([code for code, key in keys.items() if key in ("'", '¿')], ['Minus', 'Equal'])
            self.assertEqual((keys['BracketLeft'], keys['BracketRight']), ('Dead', '+'))


if __name__ == '__main__':
    unittest.main()
