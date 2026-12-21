"""Tests obs_clips.py and serve.py's /clip: the Aitum vendor requests, every failure the page names, and a mock OBS."""

import json
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import obs_clips  # noqa: E402
import serve  # noqa: E402
from obs_clips import ClipSaver  # noqa: E402
from obs_mics import ObsError  # noqa: E402
from test_obs_mics import PASSWORD, MockObs, latam_layout  # noqa: E402


class FakeObs:
    """Answers the requests ClipSaver sends like OBS with Aitum 1.6.9, recording each one."""

    def __init__(self, backtrack=True, replay_buffer=False, vendor=True, canvas=True):
        self.backtrack = backtrack
        self.replay_buffer = replay_buffer
        self.vendor = vendor
        self.canvas = canvas
        self.requests = []
        self.closed = 0

    def request(self, request_type, data=None):
        self.requests.append((request_type, data))
        if request_type == 'CallVendorRequest':
            if not self.vendor:
                raise ObsError('request-failed', 'CallVendorRequest code 600')
            inner = {'success': self.canvas}
            if data['requestType'] == 'status' and self.canvas:
                inner.update(streaming=True, recording=False, backtrack=self.backtrack, virtual_camera=False)
            return {'vendorName': data['vendorName'], 'requestType': data['requestType'], 'responseData': inner}
        if request_type == 'GetReplayBufferStatus':
            return {'outputActive': self.replay_buffer}
        return {}

    def close(self):
        self.closed += 1

    def vendor_calls(self):
        return [(data['vendorName'], data['requestType']) for kind, data in self.requests if kind == 'CallVendorRequest']


class ConfigMixin:
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.config = Path(folder.name) / 'config.json'
        self.write_config(4455)

    def write_config(self, port, enabled=True):
        self.config.write_text(json.dumps({
            'auth_required': True, 'server_enabled': enabled, 'server_password': PASSWORD, 'server_port': port,
        }))


class ClipSaverTest(ConfigMixin, unittest.TestCase):
    def setUp(self):
        super().setUp()
        self.connections = []

    def saver(self, obs, **kwargs):
        def connect(port, password):
            self.connections.append((port, password))
            if isinstance(obs, Exception):
                raise obs
            return obs
        return ClipSaver(self.config, connect=connect, **kwargs)

    def test_a_running_backtrack_is_saved_through_the_aitum_vendor(self):
        obs = FakeObs()
        saving = []
        result = self.saver(obs, on_saving=lambda: saving.append(True)).save()
        self.assertEqual(result, {'status': 'saving', 'replay': False})
        self.assertEqual(obs.vendor_calls(), [('aitum-vertical-canvas', 'status'), ('aitum-vertical-canvas', 'save_backtrack')])
        self.assertEqual(saving, [True])
        self.assertEqual(obs.closed, 1, 'each save closes its own connection')

    def test_the_main_replay_buffer_is_saved_too_while_it_runs(self):
        obs = FakeObs(replay_buffer=True)
        self.assertEqual(self.saver(obs).save(), {'status': 'saving', 'replay': True})
        self.assertIn(('SaveReplayBuffer', None), obs.requests)
        self.assertNotIn(('SaveReplayBuffer', None), FakeObs().requests)

    def test_a_stopped_backtrack_is_reported_and_never_asked_to_save(self):
        obs = FakeObs(backtrack=False)
        saving = []
        self.assertEqual(self.saver(obs, on_saving=lambda: saving.append(True)).save(),
                         {'status': 'backtrack-off', 'replay': False})
        self.assertEqual(obs.vendor_calls(), [('aitum-vertical-canvas', 'status')])
        self.assertEqual(saving, [])

    def test_obs_without_aitum_or_without_a_vertical_canvas_is_no_aitum(self):
        self.assertEqual(self.saver(FakeObs(vendor=False)).save()['status'], 'no-aitum')
        self.assertEqual(self.saver(FakeObs(canvas=False)).save()['status'], 'no-aitum')

    def test_unreachable_obs_and_missing_or_off_websocket_are_named(self):
        self.assertEqual(self.saver(ObsError('obs-closed', 'ConnectionRefusedError')).save()['status'], 'obs-closed')
        self.assertEqual(self.saver(ObsError('auth-failed')).save()['status'], 'auth-failed')
        self.write_config(4455, enabled=False)
        self.assertEqual(self.saver(FakeObs()).save()['status'], 'websocket-off')
        self.config.unlink()
        self.assertEqual(self.saver(FakeObs()).save()['status'], 'no-config')
        self.assertEqual(self.connections, [(4455, PASSWORD), (4455, PASSWORD)])

    def test_a_link_lost_mid_save_fails_that_save_and_the_next_one_reconnects(self):
        class Dropping(FakeObs):
            def request(self, request_type, data=None):
                raise ObsError('error', 'ConnectionResetError')

        clients = [Dropping(), FakeObs()]
        saver = ClipSaver(self.config, connect=lambda port, password: clients.pop(0))
        self.assertEqual(saver.save()['status'], 'error')
        self.assertEqual(saver.save()['status'], 'saving')
        self.assertEqual(clients, [])

    def test_a_save_during_another_save_is_busy_instead_of_a_second_clip(self):
        entered, release = threading.Event(), threading.Event()

        class Slow(FakeObs):
            def request(self, request_type, data=None):
                entered.set()
                release.wait(5)
                return super().request(request_type, data)

        saver = ClipSaver(self.config, connect=lambda port, password: Slow())
        first = []
        worker = threading.Thread(target=lambda: first.append(saver.save()))
        worker.start()
        entered.wait(5)
        self.assertEqual(saver.save(), {'status': 'busy', 'replay': False})
        release.set()
        worker.join(5)
        self.assertEqual(first[0]['status'], 'saving')


class MockObsClipTest(ConfigMixin, unittest.TestCase):
    """The real obs-websocket client against a mock OBS that authenticates and answers the Aitum vendor."""

    def setUp(self):
        super().setUp()
        self.obs = MockObs(PASSWORD)
        self.obs.client = FakeObs()
        self.obs.start()
        self.addCleanup(self.obs.close)
        self.write_config(self.obs.port)

    def test_the_real_client_authenticates_and_saves_the_backtrack(self):
        result = ClipSaver(self.config).save()
        print(f'\n  mock OBS received {[kind for kind, _ in self.obs.client.requests]}', end='')
        self.assertEqual(result, {'status': 'saving', 'replay': False})
        self.assertTrue(self.obs.authenticated)
        self.assertEqual(self.obs.client.vendor_calls(),
                         [('aitum-vertical-canvas', 'status'), ('aitum-vertical-canvas', 'save_backtrack')])
        self.assertEqual([data['requestData'] for kind, data in self.obs.client.requests if kind == 'CallVendorRequest'],
                         [{}, {}])

    def test_closed_obs_is_obs_closed(self):
        self.obs.close()
        self.assertEqual(ClipSaver(self.config).save()['status'], 'obs-closed')


def post(url, body, content_type='application/json'):
    request = urllib.request.Request(url, data=body if isinstance(body, bytes) else json.dumps(body).encode(),
                                     headers={'Content-Type': content_type}, method='POST')
    try:
        with urllib.request.urlopen(request, timeout=5) as response:
            return response.status, response.headers.get('Content-Type'), response.read()
    except urllib.error.HTTPError as error:
        return error.code, None, b''


class ClipEndpointTest(unittest.TestCase):
    def serve(self, clips):
        server = serve.make_server(serve.Bridge(lambda: []), 0, clips=clips)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        return f'http://127.0.0.1:{server.server_address[1]}/clip'

    def test_post_clip_answers_the_saver_result_as_json(self):
        class Saver:
            calls = 0

            def save(self):
                Saver.calls += 1
                return {'status': 'backtrack-off', 'replay': True}

        url = self.serve(Saver())
        with self.assertLogs('clips', level='INFO') as logs:
            status, content_type, body = post(url, {'key': '"/" Slash page'})
        self.assertEqual((status, content_type), (200, 'application/json'))
        self.assertEqual(json.loads(body), {'status': 'backtrack-off', 'replay': True})
        self.assertIn('clip key ["/" Slash page]: backtrack-off, Replay Buffer saved too', logs.output[0])
        self.assertEqual(Saver.calls, 1)

    def test_post_clip_is_validated_and_refused_without_a_saver(self):
        url = self.serve(None)
        self.assertEqual(post(url, {'key': '/'})[0], 409)
        self.assertEqual(post(url, ['not', 'an', 'object'])[0], 400)
        self.assertEqual(post(url, b'{"key": "/"}', 'text/plain')[0], 415)

    def test_the_vendor_name_is_the_one_aitum_registers(self):
        self.assertEqual(obs_clips.VENDOR, 'aitum-vertical-canvas')


class ClipKeyHookTest(unittest.TestCase):
    def test_shift_7_relays_as_slash_on_the_latin_american_layout(self):
        layout = latam_layout()
        if layout is None:
            self.skipTest('no Latin American layout installed for this user')
        described = serve.describe_keystroke(0x08, 'shift', layout)
        self.assertEqual((described['id'], described['key'], described['shiftKey']), ('Digit7/shift', '/', True))


if __name__ == '__main__':
    unittest.main()
