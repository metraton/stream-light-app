"""Fades every OBS microphone together over obs-websocket v5, from silent up to each mic's own ceiling."""

import base64
import hashlib
import json
import logging
import math
import os
import socket
import struct
import threading
import time
from dataclasses import dataclass
from pathlib import Path

log = logging.getLogger('mics')

WEBSOCKET_CONFIG = Path(os.environ.get('APPDATA', '')) / 'obs-studio' / 'plugin_config' / 'obs-websocket' / 'config.json'
CEILINGS_FILE = Path.home() / '.stream-light-mics.json'
DEFAULT_PORT = 4455

# Mic capture kinds only: application audio (the rekordbox music), desktop and browser audio are never faded.
MIC_KINDS = frozenset({
    'wasapi_input_capture', 'coreaudio_input_capture', 'pulse_input_capture', 'alsa_input_capture',
})

STEPS = 10
SILENT = 0
FIRST_STEP_DB = -60.0
SILENT_DB = -100.0
MAX_DB = 26.0
DEFAULT_CEILING_DB = 0.0
FADE_SECONDS = 0.5
TICK_SECONDS = 0.025
REFRESH_SECONDS = 2.0
SOCKET_TIMEOUT = 3.0

# OBS's mixer slider (libobs obs-audio-controls.c, OBS_FADER_LOG): deflection 0..1 <-> dB, 1 = 0 dB, 0 = -inf.
FADER_OFFSET_DB = 6.0
FADER_RANGE_DB = 96.0
FADER_OFFSET_VAL = -math.log10(FADER_OFFSET_DB)
FADER_RANGE_VAL = -math.log10(FADER_RANGE_DB + FADER_OFFSET_DB)


def fader_deflection(db):
    """Where OBS's mixer slider sits for a volume in dB (0 = far left, 1 = 0 dB)."""
    if db >= 0:
        return 1.0
    if db <= -FADER_RANGE_DB:
        return 0.0
    return (-math.log10(-db + FADER_OFFSET_DB) - FADER_RANGE_VAL) / (FADER_OFFSET_VAL - FADER_RANGE_VAL)


def fader_db(deflection):
    """The volume in dB at a slider deflection; -inf at 0."""
    if deflection >= 1:
        return 0.0
    if deflection <= 0:
        return -math.inf
    span = FADER_RANGE_DB + FADER_OFFSET_DB
    return -span * (span / FADER_OFFSET_DB) ** -deflection + FADER_OFFSET_DB


def _deflections(ceiling):
    """The slider deflections of the first step and of a mic's ceiling (above 0 dB the slider is full)."""
    return fader_deflection(FIRST_STEP_DB), fader_deflection(min(max(ceiling, FIRST_STEP_DB), 0.0))


def mic_level_db(ceiling, position):
    """A mic's volume at a fader position (float): 0 silent, 1 at -60 dB, STEPS its ceiling, equal slider steps between."""
    if position <= SILENT:
        return -math.inf
    first, top = _deflections(ceiling)
    if position < 1:
        deflection = first * position
    else:
        deflection = first + (top - first) * (position - 1) / (STEPS - 1)
    return min(MAX_DB, fader_db(deflection) + max(ceiling, 0.0))


def mic_position(ceiling, volume_db):
    """The fader position (a float) at which a mic with that ceiling plays at volume_db; inverse of mic_level_db."""
    first, top = _deflections(ceiling)
    deflection = fader_deflection(volume_db - max(ceiling, 0.0))
    if deflection < first:
        return deflection / first
    return 1 + (deflection - first) / (top - first) * (STEPS - 1) if top > first else STEPS


def step_position(position, direction):
    """The position one press away, held inside SILENT..STEPS."""
    return max(SILENT, min(STEPS, position + direction))


def fade_position(start, end, elapsed, duration=FADE_SECONDS):
    """The position a fade from start to end has reached after elapsed seconds, linear along the slider."""
    progress = 1.0 if duration <= 0 else max(0.0, min(1.0, elapsed / duration))
    return start + (end - start) * progress


def volume_request(name, ceiling, position):
    """The SetInputVolume for a mic at a fader position, clamped to the -100 dB that obs-websocket accepts."""
    return ('SetInputVolume', {'inputName': name,
                               'inputVolumeDb': round(max(SILENT_DB, mic_level_db(ceiling, position)), 2)})


def mul_to_db(mul):
    """OBS's linear volume as dB, or None for 0 (OBS's -inf)."""
    return 20 * math.log10(mul) if mul and mul > 0 else None


def is_audible(volume_db, muted):
    return not muted and volume_db is not None and volume_db > SILENT_DB + 0.5


def silence_commands(name):
    """The bottom of the range: true zero (OBS's -inf dB, not its -100 dB slider end), then muted."""
    return [('SetInputVolume', {'inputName': name, 'inputVolumeMul': 0.0}),
            ('SetInputMute', {'inputName': name, 'inputMuted': True})]


def capture_ceiling(volume_db, muted, stored, at_top):
    """The ceiling to keep: the stored one unless OBS shows the mic louder or, at the top, at another level."""
    audible = is_audible(volume_db, muted)
    if stored is None:
        return max(volume_db, FIRST_STEP_DB) if audible else DEFAULT_CEILING_DB
    if audible and (volume_db > stored or at_top):
        return max(volume_db, FIRST_STEP_DB)
    return stored


def observed_position(volume_db, muted, ceiling):
    """Where a mic sits on the fader as OBS reports it; SILENT when muted or at silence."""
    return mic_position(ceiling, volume_db) if is_audible(volume_db, muted) else SILENT


def nearest_position(position):
    """The press position closest to an observed one; SILENT only for silence."""
    if position <= SILENT:
        return SILENT
    return max(1, min(STEPS, round(position)))


def authentication(password, salt, challenge):
    """The obs-websocket v5 `authentication` string for the salt and challenge of a Hello message."""
    def sha256_b64(text):
        return base64.b64encode(hashlib.sha256(text.encode()).digest()).decode()
    return sha256_b64(sha256_b64(password + salt) + challenge)


@dataclass(frozen=True)
class WebsocketSettings:
    """What OBS's obs-websocket config says: whether it is on, its port and password (None without auth)."""

    enabled: bool
    port: int
    password: object = None

    def __repr__(self):
        return f'WebsocketSettings(enabled={self.enabled}, port={self.port}, password=<hidden>)'


def read_websocket_settings(path=WEBSOCKET_CONFIG):
    """Reads OBS's obs-websocket config.json; None when the file is missing or unreadable."""
    try:
        config = json.loads(Path(path).read_text(encoding='utf-8'))
    except (OSError, ValueError):
        return None
    password = config.get('server_password') if config.get('auth_required', True) else None
    return WebsocketSettings(bool(config.get('server_enabled')), int(config.get('server_port') or DEFAULT_PORT),
                             password or None)


class ObsError(Exception):
    """OBS could not be reached, refused the login or answered a request with an error; `status` names which."""

    def __init__(self, status, detail=''):
        super().__init__(f'{status}: {detail}' if detail else status)
        self.status = status


class ObsClient:
    """One obs-websocket v5 connection over a minimal RFC 6455 client: Identify, then one request at a time."""

    def __init__(self, port, password, host='127.0.0.1', timeout=SOCKET_TIMEOUT):
        self._next_id = 0
        try:
            self._sock = socket.create_connection((host, port), timeout=timeout)
        except OSError as error:
            raise ObsError('obs-closed', type(error).__name__) from None
        self._buffer = b''
        try:
            self._handshake(host, port)
            self._identify(password)
        except (OSError, ValueError) as error:
            self.close()
            raise ObsError('error', type(error).__name__) from None
        except ObsError:
            self.close()
            raise

    def close(self):
        try:
            self._sock.close()
        except OSError:
            pass

    def request(self, request_type, data=None):
        """Sends one request and returns its responseData; raises ObsError on a failed status or a lost link."""
        self._next_id += 1
        request_id = str(self._next_id)
        payload = {'requestType': request_type, 'requestId': request_id}
        if data is not None:
            payload['requestData'] = data
        try:
            self._send({'op': 6, 'd': payload})
            while True:
                message = self._receive()
                if message.get('op') == 7 and message['d'].get('requestId') == request_id:
                    break
        except (OSError, ValueError) as error:
            raise ObsError('error', type(error).__name__) from None
        status = message['d'].get('requestStatus', {})
        if not status.get('result'):
            raise ObsError('request-failed', f'{request_type} code {status.get("code")}')
        return message['d'].get('responseData') or {}

    def _handshake(self, host, port):
        key = base64.b64encode(os.urandom(16)).decode()
        self._sock.sendall((
            f'GET / HTTP/1.1\r\nHost: {host}:{port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n'
            f'Sec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n'
            f'Sec-WebSocket-Protocol: obswebsocket.json\r\n\r\n').encode())
        while b'\r\n\r\n' not in self._buffer:
            self._fill()
        head, self._buffer = self._buffer.split(b'\r\n\r\n', 1)
        if b' 101 ' not in head.split(b'\r\n', 1)[0] + b' ':
            raise ValueError('websocket upgrade refused')

    def _identify(self, password):
        hello = self._receive()
        if hello.get('op') != 0:
            raise ValueError('expected Hello')
        identify = {'rpcVersion': 1, 'eventSubscriptions': 0}
        challenge = hello['d'].get('authentication')
        if challenge:
            if not password:
                raise ObsError('auth-failed', 'OBS asks for a password and none is configured')
            identify['authentication'] = authentication(password, challenge['salt'], challenge['challenge'])
        self._send({'op': 1, 'd': identify})
        try:
            identified = self._receive()
        except ConnectionError:
            raise ObsError('auth-failed') from None
        if identified.get('op') != 2:
            raise ObsError('auth-failed')

    def _fill(self):
        chunk = self._sock.recv(65536)
        if not chunk:
            raise ConnectionError('closed by OBS')
        self._buffer += chunk

    def _read(self, count):
        while len(self._buffer) < count:
            self._fill()
        data, self._buffer = self._buffer[:count], self._buffer[count:]
        return data

    def _send(self, message):
        payload = json.dumps(message).encode()
        header = bytearray([0x81])
        if len(payload) < 126:
            header.append(0x80 | len(payload))
        elif len(payload) < 1 << 16:
            header.append(0x80 | 126)
            header += struct.pack('!H', len(payload))
        else:
            header.append(0x80 | 127)
            header += struct.pack('!Q', len(payload))
        mask = os.urandom(4)
        self._sock.sendall(bytes(header) + mask + bytes(b ^ mask[i % 4] for i, b in enumerate(payload)))

    def _receive(self):
        message = b''
        while True:
            first, second = self._read(2)
            opcode, length = first & 0x0F, second & 0x7F
            if length == 126:
                length = struct.unpack('!H', self._read(2))[0]
            elif length == 127:
                length = struct.unpack('!Q', self._read(8))[0]
            mask = self._read(4) if second & 0x80 else None
            payload = self._read(length)
            if mask:
                payload = bytes(b ^ mask[i % 4] for i, b in enumerate(payload))
            if opcode == 0x8:
                raise ConnectionError('closed by OBS')
            if opcode == 0x9:
                self._sock.sendall(bytes([0x8A, 0x80 | len(payload)]) + b'\0\0\0\0' + payload)
                continue
            if opcode in (0x1, 0x0):
                message += payload
                if first & 0x80:
                    return json.loads(message)


@dataclass
class Mic:
    """One OBS mic input: its ceiling, its fader position now (a float) and where its current fade started."""

    name: str
    ceiling: float
    position: float
    muted: bool
    fade_from: float = 0.0


class MicFader:
    """Moves every mic input together along one shared fader position, each up to its own ceiling; only its worker talks to OBS."""

    def __init__(self, on_state, settings_path=WEBSOCKET_CONFIG, ceilings_path=CEILINGS_FILE,
                 connect=ObsClient, clock=time.monotonic):
        self._on_state = on_state
        self._settings_path = settings_path
        self._ceilings_path = Path(ceilings_path)
        self._connect = connect
        self._clock = clock
        self._lock = threading.Lock()
        self._wake = threading.Event()
        self._stop = threading.Event()
        self._client = None
        self._status = 'connecting'
        self._mics = {}
        self._position = None
        self._fade_started = None
        self._raising = False
        self._stored = self._load_ceilings()

    def start(self):
        threading.Thread(target=self.run, name='mic-fader', daemon=True).start()
        return self

    def stop(self):
        """Stops the worker and closes the OBS connection."""
        self._stop.set()
        self._wake.set()
        with self._lock:
            client, self._client = self._client, None
        if client is not None:
            client.close()

    def press(self, direction, key='?'):
        """Steps every mic one position (+1 louder, -1 quieter) from wherever its fade is now; False while OBS is out of reach.

        `key` describes the keystroke that asked for it, for the log line only.
        """
        with self._lock:
            if self._client is None or self._position is None:
                self._wake.set()
                log.info('mic key %s [%s]: ignored, OBS is out of reach', 'up' if direction > 0 else 'down', key)
                return False
            now = self._clock()
            self._restart_fade(now)
            self._position = step_position(self._position, direction)
            self._raising = direction > 0
            position = self._position
            levels = ', '.join(
                f'{mic.name} muted' if position <= SILENT or (mic.muted and direction < 0)
                else f'{mic.name} {mic_level_db(mic.ceiling, position):.1f} dB'
                for mic in self._mics.values())
        log.info('mic key %s [%s]: %d/%d -> %s', 'up' if direction > 0 else 'down', key, position, STEPS,
                 levels or 'no mics')
        self._wake.set()
        return True

    def set_ceiling(self, name, ceiling_db):
        """Sets one mic's ceiling ("Máximo") and fades it to the shared position under the new ceiling."""
        ceiling = max(FIRST_STEP_DB, min(MAX_DB, float(ceiling_db)))
        with self._lock:
            mic = self._mics.get(name)
            if mic is None:
                return False
            now = self._clock()
            self._restart_fade(now)
            self._raising = False
            level = mic_level_db(mic.ceiling, mic.position)
            mic.ceiling = ceiling
            if mic.position > SILENT:
                mic.position = mic.fade_from = mic_position(ceiling, level)
            self._stored[name] = ceiling
            self._save_ceilings()
        self._wake.set()
        return True

    def state(self):
        """What the panel shows: connection status, the shared position and each mic's level and ceiling."""
        with self._lock:
            return {
                'status': self._status,
                'position': self._position,
                'steps': STEPS,
                'mics': [{
                    'name': mic.name,
                    'levelDb': None if mic.muted or mic.position <= SILENT
                    else round(max(SILENT_DB, mic_level_db(mic.ceiling, mic.position)), 1),
                    'ceilingDb': round(mic.ceiling, 1),
                    'fill': 0.0 if mic.muted else round(max(0.0, mic.position) / STEPS, 3),
                    'muted': mic.muted,
                } for mic in self._mics.values()],
            }

    def run(self):
        while not self._stop.is_set():
            if self._client is None:
                self._try_connect()
            if self._client is not None:
                try:
                    if self._fading():
                        self.tick()
                    else:
                        self.refresh()
                except ObsError as error:
                    log.warning('OBS request failed (%s); reconnecting', error)
                    self._disconnect(error.status)
            self._wake.wait(TICK_SECONDS if self._fading() else REFRESH_SECONDS)
            self._wake.clear()

    def connect_once(self):
        """Connects and reads the mics once, for callers that drive the fader by hand (tests)."""
        self._try_connect()
        if self._client is not None:
            self.refresh()

    def tick(self):
        """Sends every mic its level for this instant of the fade; mutes them once a fade reaches the bottom."""
        with self._lock:
            if not self._fading():
                return
            now = self._clock()
            target = self._position
            elapsed = now - self._fade_started
            done = elapsed >= FADE_SECONDS
            commands = []
            for mic in self._mics.values():
                if mic.muted and self._raising and target > SILENT:
                    commands.append(('SetInputMute', {'inputName': mic.name, 'inputMuted': False}))
                    mic.muted = False
                if mic.muted:
                    continue
                previous, mic.position = mic.position, fade_position(mic.fade_from, target, elapsed)
                if done and target <= SILENT:
                    commands += silence_commands(mic.name)
                    mic.muted = True
                elif mic.position != previous:
                    commands.append(volume_request(mic.name, mic.ceiling, mic.position))
            if done:
                self._fade_started = None
        for request_type, data in commands:
            self._client.request(request_type, data)
        self._publish()

    def refresh(self):
        """Reads the mic inputs OBS has now, picking up added and removed mics and levels moved in OBS."""
        inputs = self._client.request('GetInputList')['inputs']
        observed = {}
        for entry in inputs:
            if entry.get('inputKind') not in MIC_KINDS:
                continue
            name = entry['inputName']
            volume = self._client.request('GetInputVolume', {'inputName': name})
            muted = self._client.request('GetInputMute', {'inputName': name})['inputMuted']
            observed[name] = (mul_to_db(volume.get('inputVolumeMul')), muted)
        with self._lock:
            if self._fading():
                return
            at_top = self._position == STEPS
            mics = {}
            for name, (volume_db, muted) in observed.items():
                known = self._mics.get(name)
                ceiling = capture_ceiling(volume_db, muted, self._stored.get(name), at_top and known is not None)
                if self._stored.get(name) != ceiling:
                    self._stored[name] = ceiling
                    self._save_ceilings()
                position = observed_position(volume_db, muted, ceiling)
                mics[name] = Mic(name, ceiling, position, muted, position)
            added = sorted(set(mics) - set(self._mics))
            self._mics = mics
            # Re-read every time: a mic muted, unmuted or moved in OBS by hand moves the shared position too.
            self._position = max((nearest_position(mic.position) for mic in mics.values()), default=SILENT)
            unmuted_silent = [mic for mic in mics.values() if not mic.muted and mic.position <= SILENT]
            for mic in unmuted_silent:
                mic.muted = True
        if added:
            log.info('OBS mics controlled: %s', ', '.join(sorted(mics)))
        for mic in unmuted_silent:
            log.info('%s is silent but not muted in OBS; muting it', mic.name)
            for request_type, data in silence_commands(mic.name):
                self._client.request(request_type, data)
        self._publish()

    def _fading(self):
        return self._fade_started is not None

    def _restart_fade(self, now):
        """Starts a new fade from where every mic is at `now`, so a press mid-fade reverses from the current level."""
        if self._fading():
            elapsed = now - self._fade_started
            for mic in self._mics.values():
                if not mic.muted:
                    mic.position = fade_position(mic.fade_from, self._position, elapsed)
        for mic in self._mics.values():
            mic.fade_from = mic.position
        self._fade_started = now

    def _try_connect(self):
        settings = read_websocket_settings(self._settings_path)
        if settings is None:
            self._set_status('no-config')
            return
        if not settings.enabled:
            self._set_status('websocket-off')
            return
        try:
            client = self._connect(settings.port, settings.password)
        except ObsError as error:
            self._set_status(error.status)
            return
        with self._lock:
            self._client = client
            self._position = None
            self._mics = {}
        self._set_status('connected')

    def _disconnect(self, status):
        with self._lock:
            client, self._client = self._client, None
            self._mics = {}
            self._position = None
            self._fade_started = None
        if client is not None:
            client.close()
        self._set_status(status)

    def _set_status(self, status):
        if status != self._status:
            log.info('OBS websocket: %s', status)
        self._status = status
        self._publish()

    def _publish(self):
        self._on_state(self.state())

    def _load_ceilings(self):
        try:
            ceilings = json.loads(self._ceilings_path.read_text(encoding='utf-8')).get('ceilings', {})
        except (OSError, ValueError, AttributeError):
            return {}
        return {name: float(db) for name, db in ceilings.items() if isinstance(db, (int, float))}

    def _save_ceilings(self):
        try:
            self._ceilings_path.write_text(json.dumps({'ceilings': self._stored}, indent=2), encoding='utf-8')
        except OSError as error:
            log.warning('could not save mic ceilings to %s (%s)', self._ceilings_path, error)
