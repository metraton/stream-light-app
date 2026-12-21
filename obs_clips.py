"""Saves the Aitum Vertical backtrack, and the main Replay Buffer while it runs, over obs-websocket v5."""

import threading

from obs_mics import WEBSOCKET_CONFIG, ObsClient, ObsError, read_websocket_settings

# The vendor name Aitum registers, in vertical-canvas.cpp at tag 1.6.9 of github.com/Aitum/obs-vertical-canvas.
VENDOR = 'aitum-vertical-canvas'


class ClipSaver:
    """Asks OBS for one clip per save() on a connection opened for that save, so no stale link can leave it dead."""

    def __init__(self, settings_path=WEBSOCKET_CONFIG, connect=ObsClient, on_saving=None):
        self._settings_path = settings_path
        self._connect = connect
        self._lock = threading.Lock()
        self.on_saving = on_saving

    def save(self):
        """Returns {'status', 'replay'}: 'saving' once OBS took the backtrack save, 'busy' during another save."""
        if not self._lock.acquire(blocking=False):
            return {'status': 'busy', 'replay': False}
        try:
            result = self._save()
        finally:
            self._lock.release()
        if result['status'] == 'saving' and self.on_saving is not None:
            self.on_saving()
        return result

    def _save(self):
        settings = read_websocket_settings(self._settings_path)
        if settings is None:
            return {'status': 'no-config', 'replay': False}
        if not settings.enabled:
            return {'status': 'websocket-off', 'replay': False}
        try:
            client = self._connect(settings.port, settings.password)
        except ObsError as error:
            return {'status': error.status, 'replay': False}
        try:
            status = save_backtrack(client)
            return {'status': status, 'replay': save_replay_buffer(client)}
        except ObsError as error:
            return {'status': error.status, 'replay': False}
        finally:
            client.close()


def vendor_request(client, request_type):
    """One Aitum vendor request; raises ObsError('no-aitum') when OBS has no such vendor or no vertical canvas."""
    try:
        answer = client.request('CallVendorRequest',
                                {'vendorName': VENDOR, 'requestType': request_type, 'requestData': {}})
    except ObsError as error:
        if error.status != 'request-failed':
            raise
        raise ObsError('no-aitum', str(error)) from None
    data = answer.get('responseData') or {}
    if not data.get('success'):
        raise ObsError('no-aitum', f'{request_type} found no vertical canvas')
    return data


def save_backtrack(client):
    """'saving' after Aitum took the save, 'backtrack-off' when it is not running (its save answers success anyway)."""
    if not vendor_request(client, 'status').get('backtrack'):
        return 'backtrack-off'
    vendor_request(client, 'save_backtrack')
    return 'saving'


def save_replay_buffer(client):
    """Saves the main Replay Buffer when it runs; False when it is stopped or not set up."""
    try:
        active = client.request('GetReplayBufferStatus').get('outputActive')
    except ObsError as error:
        if error.status != 'request-failed':
            raise
        return False
    if active:
        client.request('SaveReplayBuffer')
    return bool(active)
