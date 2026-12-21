"""Serve stream-light-app on 127.0.0.1 and relay its shortcuts from any window.

Live mode follows the Caps Lock toggle, so the keyboard's Caps light shows it.
While live, a Windows low-level keyboard hook (WH_KEYBOARD_LL, no admin rights
needed) swallows every keystroke the page reports as bound and relays it to the
page as a Server-Sent Event on /events. Standard library only; Windows only.
Only one instance runs at a time: a second one finds the port taken and exits.
With requirements.txt installed it also names new OBS clips (clip_naming.py).
It fades the OBS microphones on the page's mic keys over obs-websocket (obs_mics.py)
and saves a clip on the page's clip key (obs_clips.py).
"""

import argparse
import ctypes
import errno
import functools
import json
import logging
import os
import queue
import shutil
import socket
import subprocess
import sys
import threading
import winreg
from ctypes import wintypes
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from clip_naming import start_clip_namer
from obs_clips import ClipSaver
from obs_mics import MicFader

ROOT = Path(__file__).resolve().parent
HOST = '127.0.0.1'
CHROME_PROFILE = Path.home() / '.stream-light-chrome'
CHROME_FLAGS = [
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    '--disable-background-timer-throttling',
]
KEEPALIVE_SECONDS = 15

log = logging.getLogger('serve')
clip_log = logging.getLogger('clips')

WH_KEYBOARD_LL = 13
HC_ACTION = 0
WM_KEYDOWN = 0x0100
WM_SYSKEYDOWN = 0x0104
LLKHF_EXTENDED = 0x01
LLKHF_INJECTED = 0x10
MAPVK_VSC_TO_VK_EX = 3
# ToUnicodeEx flag (Windows 10 1607+): translate without consuming a pending
# dead key, so probing a keystroke never alters what the user types next.
TOUNICODE_KEEP_STATE = 0x4

VK_CAPITAL = 0x14
VK_SHIFT, VK_CONTROL, VK_MENU = 0x10, 0x11, 0x12
VK_LSHIFT, VK_RSHIFT = 0xA0, 0xA1
VK_LCONTROL, VK_RCONTROL = 0xA2, 0xA3
VK_LMENU, VK_RMENU = 0xA4, 0xA5
MODIFIER_VKS = {VK_LSHIFT, VK_RSHIFT, VK_LCONTROL, VK_RCONTROL, VK_LMENU, VK_RMENU}

# Modifier combinations a relayable keystroke may carry, as the keyboard state
# ToUnicodeEx needs to produce the character. AltGr is Ctrl+Alt to Windows.
# VK_CAPITAL is never set: Caps Lock is always on while live, and it must not
# change which shortcut a key resolves to (moods stay Shift-driven).
KEYSTATE_BY_MODIFIERS = {
    'none': (),
    'shift': (VK_SHIFT,),
    'altgr': (VK_CONTROL, VK_MENU),
}

# KeyboardEvent.code (W3C UI Events) by set-1 scan code for the non-extended
# main-block and numpad keys; arrows, Insert/Delete and the like are extended
# and never relayed.
SCAN_TO_CODE = {
    0x01: 'Escape', 0x0C: 'Minus', 0x0D: 'Equal', 0x0E: 'Backspace',
    0x0F: 'Tab', 0x1A: 'BracketLeft', 0x1B: 'BracketRight', 0x1C: 'Enter',
    0x27: 'Semicolon', 0x28: 'Quote', 0x29: 'Backquote', 0x2B: 'Backslash',
    0x33: 'Comma', 0x34: 'Period', 0x35: 'Slash', 0x37: 'NumpadMultiply',
    0x39: 'Space', 0x4A: 'NumpadSubtract', 0x4E: 'NumpadAdd',
    0x56: 'IntlBackslash',
}
SCAN_TO_CODE.update({0x02 + i: f'Digit{(i + 1) % 10}' for i in range(10)})
for first_scan, letters in ((0x10, 'QWERTYUIOP'), (0x1E, 'ASDFGHJKL'), (0x2C, 'ZXCVBNM')):
    SCAN_TO_CODE.update({first_scan + i: f'Key{letter}' for i, letter in enumerate(letters)})

CONTROL_KEY_NAMES = {'\x1b': 'Escape', '\b': 'Backspace', '\t': 'Tab', '\r': 'Enter'}

user32 = ctypes.WinDLL('user32', use_last_error=True)
kernel32 = ctypes.WinDLL('kernel32', use_last_error=True)

LRESULT = ctypes.c_ssize_t
HOOKPROC = ctypes.WINFUNCTYPE(LRESULT, ctypes.c_int, wintypes.WPARAM, wintypes.LPARAM)


class KBDLLHOOKSTRUCT(ctypes.Structure):
    _fields_ = [
        ('vkCode', wintypes.DWORD),
        ('scanCode', wintypes.DWORD),
        ('flags', wintypes.DWORD),
        ('time', wintypes.DWORD),
        ('dwExtraInfo', ctypes.c_size_t),
    ]


user32.SetWindowsHookExW.argtypes = [ctypes.c_int, HOOKPROC, wintypes.HINSTANCE, wintypes.DWORD]
user32.SetWindowsHookExW.restype = ctypes.c_void_p
user32.CallNextHookEx.argtypes = [ctypes.c_void_p, ctypes.c_int, wintypes.WPARAM, wintypes.LPARAM]
user32.CallNextHookEx.restype = LRESULT
user32.GetMessageW.argtypes = [ctypes.POINTER(wintypes.MSG), wintypes.HWND, wintypes.UINT, wintypes.UINT]
user32.GetMessageW.restype = wintypes.BOOL
user32.GetForegroundWindow.restype = wintypes.HWND
user32.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
user32.GetWindowThreadProcessId.restype = wintypes.DWORD
user32.GetKeyboardLayout.argtypes = [wintypes.DWORD]
user32.GetKeyboardLayout.restype = ctypes.c_void_p
user32.GetKeyboardLayoutList.argtypes = [ctypes.c_int, ctypes.POINTER(ctypes.c_void_p)]
user32.GetKeyboardLayoutList.restype = ctypes.c_int
user32.GetKeyState.argtypes = [ctypes.c_int]
user32.GetKeyState.restype = ctypes.c_short
user32.MapVirtualKeyExW.argtypes = [wintypes.UINT, wintypes.UINT, ctypes.c_void_p]
user32.MapVirtualKeyExW.restype = wintypes.UINT
user32.ToUnicodeEx.argtypes = [
    wintypes.UINT, wintypes.UINT, ctypes.POINTER(ctypes.c_ubyte),
    wintypes.LPWSTR, ctypes.c_int, wintypes.UINT, ctypes.c_void_p,
]
user32.ToUnicodeEx.restype = ctypes.c_int
kernel32.GetModuleHandleW.argtypes = [wintypes.LPCWSTR]
kernel32.GetModuleHandleW.restype = wintypes.HMODULE
kernel32.GetCurrentThreadId.restype = wintypes.DWORD


def caps_lock_on():
    """Returns the Caps Lock toggle state as this thread's view of the keyboard reports it.

    Only trusted once, at startup, before any key arrives: a thread that is not
    reading keyboard messages keeps a stale copy of this state afterwards.
    """
    return bool(user32.GetKeyState(VK_CAPITAL) & 1)


@functools.lru_cache(maxsize=1)
def configured_layout_ids():
    """The keyboard layout ids the user set up in Windows (HKCU Keyboard Layout Preload, through Substitutes)."""
    def values(path):
        try:
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, path) as key:
                return dict(winreg.EnumValue(key, i)[:2] for i in range(winreg.QueryInfoKey(key)[1]))
        except OSError:
            return {}
    substitutes = values(r'Keyboard Layout\Substitutes')
    return frozenset(int(substitutes.get(klid, klid), 16) & 0xFFFF for klid in values(r'Keyboard Layout\Preload').values())


def typing_layout(foreground, loaded, configured):
    """The layout to read keys with: the focused window's when the user set it up, else the first loaded one that is."""
    def layout_id(hkl):
        return (hkl >> 16) & 0xFFFF
    if not configured or layout_id(foreground) in configured:
        return foreground
    return next((hkl for hkl in loaded if layout_id(hkl) in configured), foreground)


def loaded_layouts():
    count = user32.GetKeyboardLayoutList(0, None)
    layouts = (ctypes.c_void_p * count)()
    user32.GetKeyboardLayoutList(count, layouts)
    return [hkl for hkl in layouts if hkl]


def foreground_layout():
    """Returns the keyboard layout the user is typing with in the focused window."""
    thread_id = user32.GetWindowThreadProcessId(user32.GetForegroundWindow(), None)
    foreground = user32.GetKeyboardLayout(thread_id) or 0
    return typing_layout(foreground, loaded_layouts(), configured_layout_ids())


def describe_keystroke(scan, modifiers, layout):
    """Returns the keydown fields Chrome would report for a keystroke, or None if it yields no key."""
    code = SCAN_TO_CODE.get(scan)
    if code is None:
        return None
    keystate = (ctypes.c_ubyte * 256)()
    for vk in KEYSTATE_BY_MODIFIERS[modifiers]:
        keystate[vk] = 0x80
    vk = user32.MapVirtualKeyExW(scan, MAPVK_VSC_TO_VK_EX, layout)
    buffer = ctypes.create_unicode_buffer(8)
    length = user32.ToUnicodeEx(vk, scan, keystate, buffer, len(buffer), TOUNICODE_KEEP_STATE, layout)
    if length < 0:
        key = 'Dead'
    elif length == 0:
        return None
    else:
        text = buffer[:length]
        key = CONTROL_KEY_NAMES.get(text, text)
    return {
        'id': f'{code}/{modifiers}',
        'key': key,
        'code': code,
        'shiftKey': modifiers == 'shift',
        'ctrlKey': False,
        'altKey': False,
        'vk': vk,
        'scan': scan,
    }


def keystroke_candidates(layout):
    """Every keystroke the hook could relay, for the page to sort into bound and unbound."""
    candidates = (
        describe_keystroke(scan, modifiers, layout)
        for scan in SCAN_TO_CODE
        for modifiers in KEYSTATE_BY_MODIFIERS
    )
    return [keystroke for keystroke in candidates if keystroke is not None]


class Bridge:
    """Live-mode state shared by the keyboard hook thread and the HTTP handlers.

    It serves one page at a time, so a relayed keystroke runs exactly once: a
    page that connects to /events takes the bridge over, and the page it
    replaces receives a final 'replaced' event and stops reconnecting.
    """

    def __init__(self, list_candidates):
        self._list_candidates = list_candidates
        self._lock = threading.Lock()
        self._subscriber = None
        self._bound = frozenset()
        self.live = False
        self.mics = None

    def subscribe(self):
        """Makes a page the bridge's only subscriber; its queue starts with the live state, the candidate keystrokes and the mic state."""
        events = queue.Queue()
        events.put(('live', {'live': self.live}))
        events.put(('candidates', self._list_candidates()))
        if self.mics is not None:
            events.put(('mics', self.mics))
        with self._lock:
            replaced, self._subscriber = self._subscriber, events
        if replaced is not None:
            replaced.put(('replaced', {}))
        return events

    def unsubscribe(self, events):
        with self._lock:
            if self._subscriber is events:
                self._subscriber = None

    def publish(self, event, data):
        with self._lock:
            subscriber = self._subscriber
        if subscriber is not None:
            subscriber.put((event, data))

    def set_live(self, live):
        """Records the live state and tells the page, only when it actually changes."""
        if live == self.live:
            return
        self.live = live
        self.publish('live', {'live': live})

    def set_mics(self, state):
        """Records the OBS mic state (obs_mics.MicFader.state) and tells the page when it changes."""
        if state == self.mics:
            return
        self.mics = state
        self.publish('mics', state)

    def set_bound(self, keystroke_ids):
        self._bound = frozenset(keystroke_ids)

    def is_bound(self, keystroke_id):
        return keystroke_id in self._bound


class KeyboardHook(threading.Thread):
    """Owns the WH_KEYBOARD_LL hook; Windows calls it on the thread that installed it."""

    def __init__(self, bridge):
        super().__init__(name='keyboard-hook', daemon=True)
        self._bridge = bridge
        self._held_modifiers = set()
        self._swallowed_scans = set()
        self._caps_held = False
        self._proc = HOOKPROC(self._on_key)
        self._installed = threading.Event()
        self.error = None

    def install(self):
        """Starts the hook thread and raises if Windows refused the hook."""
        self.start()
        self._installed.wait()
        if self.error:
            raise self.error

    def run(self):
        hook = user32.SetWindowsHookExW(WH_KEYBOARD_LL, self._proc, kernel32.GetModuleHandleW(None), 0)
        if not hook:
            self.error = ctypes.WinError(ctypes.get_last_error())
        self._installed.set()
        if not hook:
            return
        log.debug('hook installed on thread %d', kernel32.GetCurrentThreadId())
        message = wintypes.MSG()
        while user32.GetMessageW(ctypes.byref(message), None, 0, 0) > 0:
            pass

    def _on_key(self, n_code, w_param, l_param):
        if n_code == HC_ACTION:
            event = ctypes.cast(l_param, ctypes.POINTER(KBDLLHOOKSTRUCT)).contents
            if self._swallow(event, w_param in (WM_KEYDOWN, WM_SYSKEYDOWN)):
                return 1
        return user32.CallNextHookEx(None, n_code, w_param, l_param)

    def _swallow(self, event, is_down):
        """Decides whether a key event stops here; flips live mode on Caps Lock and relays bound keydowns while live.

        Caps Lock always passes through so Windows toggles it and the keyboard
        light matches live mode. Injected Caps presses count too, since Windows
        toggles Caps for them as well; other injected keys are never relayed.
        """
        vk, scan = event.vkCode, event.scanCode
        if vk == VK_CAPITAL:
            if is_down and not self._caps_held:
                self._bridge.set_live(not self._bridge.live)
                log.debug('caps lock toggled: live=%s', self._bridge.live)
            self._caps_held = is_down
            return False
        if event.flags & LLKHF_INJECTED:
            return False
        if vk in MODIFIER_VKS:
            if is_down:
                self._held_modifiers.add(vk)
            else:
                self._held_modifiers.discard(vk)
            return False
        if not is_down:
            if scan in self._swallowed_scans:
                self._swallowed_scans.discard(scan)
                return True
            return False
        if not self._bridge.live:
            return False
        modifiers = self._modifiers()
        keystroke = None
        if modifiers is not None and not event.flags & LLKHF_EXTENDED:
            keystroke = describe_keystroke(scan, modifiers, foreground_layout())
        if keystroke is None or not self._bridge.is_bound(keystroke['id']):
            log.debug('live key vk=0x%02X scan=0x%02X %s: passed', vk, scan, keystroke and keystroke['id'])
            return False
        self._swallowed_scans.add(scan)
        self._bridge.publish('key', keystroke)
        log.debug('live key vk=0x%02X scan=0x%02X %s: swallowed and relayed', vk, scan, keystroke['id'])
        return True

    def _modifiers(self):
        """Names the held modifier combination, or None for one the hook never relays (Ctrl, Alt)."""
        held = self._held_modifiers
        altgr = VK_RMENU in held
        shift = bool(held & {VK_LSHIFT, VK_RSHIFT})
        if VK_LMENU in held or (held & {VK_LCONTROL, VK_RCONTROL} and not altgr):
            return None
        if altgr:
            return None if shift else 'altgr'
        return 'shift' if shift else 'none'


class Handler(SimpleHTTPRequestHandler):
    """Serves the app's files, the bridge endpoints /events and /bound, the mic endpoints and the clip endpoint /clip."""

    def __init__(self, *args, bridge, mics=None, clips=None, **kwargs):
        self.bridge = bridge
        self.mics = mics
        self.clips = clips
        super().__init__(*args, **kwargs)

    def end_headers(self):
        if self.path != '/events':
            # OBS's Browser Source otherwise reuses a cached module after a git pull and the page
            # fails on imports mixing old and new files; no-cache makes every load revalidate.
            self.send_header('Cache-Control', 'no-cache')
        super().end_headers()

    def do_GET(self):
        if self.path == '/events':
            self._stream_events()
        else:
            super().do_GET()

    def do_POST(self):
        routes = {'/bound': self._post_bound, '/mic': self._post_mic_step, '/mic/ceiling': self._post_mic_ceiling,
                  '/clip': self._post_clip}
        route = routes.get(self.path)
        if route is None:
            self.send_error(404)
            return
        # Requiring JSON forces a CORS preflight on any cross-origin page, which
        # this server never answers, so only the app itself can post here.
        if self.headers.get_content_type() != 'application/json':
            self.send_error(415)
            return
        body = self.rfile.read(int(self.headers.get('Content-Length', 0)))
        try:
            payload = json.loads(body)
        except ValueError:
            payload = None
        status, body = route(payload), None
        if isinstance(status, tuple):
            status, body = status
        if status >= 400:
            self.send_error(status)
            return
        self.send_response(status)
        if body is None:
            self.end_headers()
            return
        data = json.dumps(body).encode()
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _post_bound(self, keystroke_ids):
        if not isinstance(keystroke_ids, list) or not all(isinstance(i, str) for i in keystroke_ids):
            return 400
        self.bridge.set_bound(keystroke_ids)
        log.debug('POST /bound: %d bound keystrokes', len(keystroke_ids))
        return 204

    def _post_mic_step(self, payload):
        step = payload.get('step') if isinstance(payload, dict) else None
        if step not in (1, -1) or isinstance(step, bool):
            return 400
        key = payload.get('key')
        key = key[:80] if isinstance(key, str) else '?'
        if self.mics is None or not self.mics.press(step, key):
            return 409
        log.debug('POST /mic: step %+d', step)
        return 204

    def _post_mic_ceiling(self, payload):
        if not isinstance(payload, dict) or not isinstance(payload.get('input'), str) \
                or not isinstance(payload.get('db'), (int, float)) or isinstance(payload.get('db'), bool):
            return 400
        if self.mics is None or not self.mics.set_ceiling(payload['input'], payload['db']):
            return 409
        return 204

    def _post_clip(self, payload):
        """Asks OBS for a clip and answers obs_clips.ClipSaver's result as JSON."""
        if not isinstance(payload, dict):
            return 400
        key = payload.get('key')
        key = key[:80] if isinstance(key, str) else '?'
        if self.clips is None:
            return 409
        result = self.clips.save()
        clip_log.info('clip key [%s]: %s%s', key, result['status'], ', Replay Buffer saved too' if result['replay'] else '')
        return 200, result

    def _stream_events(self):
        self.send_response(200)
        self.send_header('Content-Type', 'text/event-stream')
        self.send_header('Cache-Control', 'no-cache')
        self.end_headers()
        events = self.bridge.subscribe()
        client = '%s:%d' % self.client_address
        log.debug('/events client connected: %s', client)
        try:
            while True:
                try:
                    event, data = events.get(timeout=KEEPALIVE_SECONDS)
                    frame = f'event: {event}\ndata: {json.dumps(data)}\n\n'
                except queue.Empty:
                    event, frame = None, ': keepalive\n\n'
                self.wfile.write(frame.encode())
                self.wfile.flush()
                if event == 'replaced':
                    log.debug('/events client replaced by a newer page: %s', client)
                    return
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass
        finally:
            self.bridge.unsubscribe(events)
            log.debug('/events client disconnected: %s', client)


class ExclusiveHTTPServer(ThreadingHTTPServer):
    """An HTTP server whose port no other socket can share while it is bound.

    HTTPServer sets allow_reuse_address, and on Windows SO_REUSEADDR lets a
    second process bind a port that is already listening, so a second instance
    would start silently. SO_EXCLUSIVEADDRUSE makes that second bind fail.
    """

    allow_reuse_address = False

    def server_bind(self):
        self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()


def make_server(bridge, port, mics=None, clips=None):
    """Builds the loopback-only HTTP server for the app files, the bridge, the mic fader and the clip saver; raises OSError if the port is taken."""
    handler = partial(Handler, bridge=bridge, mics=mics, clips=clips, directory=str(ROOT))
    return ExclusiveHTTPServer((HOST, port), handler)


def find_chrome():
    candidates = [
        shutil.which('chrome'),
        Path(os.environ.get('PROGRAMFILES', r'C:\Program Files')) / 'Google/Chrome/Application/chrome.exe',
        Path(os.environ.get('PROGRAMFILES(X86)', r'C:\Program Files (x86)')) / 'Google/Chrome/Application/chrome.exe',
        Path(os.environ.get('LOCALAPPDATA', '')) / 'Google/Chrome/Application/chrome.exe',
    ]
    return next((str(path) for path in candidates if path and Path(path).is_file()), None)


def launch_chrome(url):
    chrome = find_chrome()
    if chrome is None:
        sys.exit('chrome.exe not found; start the app window by hand or drop --chrome.')
    subprocess.Popen([chrome, f'--app={url}', f'--user-data-dir={CHROME_PROFILE}', *CHROME_FLAGS])


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('--port', type=int, default=8080)
    parser.add_argument('--chrome', action='store_true', help='open the Chrome app window OBS captures')
    parser.add_argument('--debug', action='store_true', help='print one line per hook, Caps, key and bridge event')
    args = parser.parse_args()
    logging.basicConfig(level=logging.DEBUG if args.debug else logging.WARNING,
                        format='%(asctime)s [%(threadName)s] %(message)s')
    logging.getLogger('clips').setLevel(logging.INFO)
    logging.getLogger('mics').setLevel(logging.INFO)

    # localhost, not 127.0.0.1: the Chrome profile keeps camera permission and
    # presets per origin, and the existing ones belong to http://localhost:8080.
    url = f'http://localhost:{args.port}'
    bridge = Bridge(lambda: keystroke_candidates(foreground_layout()))
    mics = MicFader(bridge.set_mics)
    clips = ClipSaver()
    # The port is the single-instance lock, so it is taken before anything with
    # a side effect: a second instance must exit without a hook or a window.
    try:
        server = make_server(bridge, args.port, mics, clips)
    except OSError as error:
        if error.errno != errno.EADDRINUSE:
            raise
        sys.exit(f'Stream Light is already running at {url}; not starting a second instance.')
    bridge.set_live(caps_lock_on())
    log.debug('caps lock at startup: live=%s', bridge.live)
    KeyboardHook(bridge).install()
    state = 'ON' if bridge.live else 'OFF'
    print(f'Serving {ROOT} at {url} (bound to {HOST}). Caps Lock toggles live mode (now {state}); Ctrl+C stops.',
          flush=True)
    namer = start_clip_namer(on_event=partial(bridge.publish, 'clip'))
    if namer is not None:
        clips.on_saving = namer.expect_clip
    mics.start()
    if args.chrome:
        launch_chrome(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == '__main__':
    main()
