// --- Camera rotation: which cameras key 0 cycles through, and in what order ---
// Pure: it never touches the DOM or the media APIs. An order is a list of { key, enabled }
// that also keeps cameras not plugged in now, so a camera that comes back keeps its place.

export const CAMERA_ORDER_KEY = 'streamlight-camera-order';
/** Holds the saved order's version; '2' once its virtual cameras were disabled (loadCameraOrder). */
export const CAMERA_ORDER_VERSION_KEY = 'streamlight-camera-order-version';
const VIRTUAL_RULE_VERSION = '2';

const isVirtualLabel = label => /obs virtual|logi capture|virtual/i.test(label);
const isVirtual = cam => isVirtualLabel(cam.label);
const preferenceRank = label => (/iriun/i.test(label) ? 0 : /streamcam/i.test(label) ? 1 : 2);
const byPreference = (a, b) => preferenceRank(a) - preferenceRank(b);

/**
 * Browser video inputs as { key, deviceId, label }. The key is the label, so a camera keeps its
 * settings in any browser profile, else the device id; a repeated label gets " #2", " #3" in
 * browser order. An input listed with neither (no camera permission yet) is dropped.
 */
export function describeCameras(devices) {
    const seen = new Map();
    const cameras = [];
    for (const { deviceId, label } of devices) {
        const base = label || deviceId;
        if (!base) continue;
        const count = (seen.get(base) ?? 0) + 1;
        seen.set(base, count);
        cameras.push({ key: count === 1 ? base : `${base} #${count}`, deviceId, label });
    }
    return cameras;
}

/** `order` plus every present camera it does not know, appended enabled (a virtual one disabled) in startup preference. */
export function reconcileOrder(order, cameras) {
    const known = new Set(order.map(entry => entry.key));
    const added = cameras
        .filter(cam => !known.has(cam.key))
        .sort((a, b) => byPreference(a.label, b.label));
    return [...order, ...added.map(cam => ({ key: cam.key, enabled: !isVirtual(cam) }))];
}

/** False only when the last verdict in `liveness` (key to { live, reason }) was not live; a never-probed camera is probed on opening. */
export function mayBeLive(liveness, key) {
    return liveness.get(key)?.live !== false;
}

/** Keys of the cameras key 0 cycles through: present, enabled and not found dead, in order. */
export function rotationKeys(order, cameras, liveness = new Map()) {
    const present = new Set(cameras.map(cam => cam.key));
    return order
        .filter(entry => entry.enabled && present.has(entry.key) && mayBeLive(liveness, entry.key))
        .map(entry => entry.key);
}

/**
 * The camera after `currentKey` in the rotation, wrapping. A `currentKey` that was unplugged or
 * disabled still marks its place in the order, so the next one after that place is chosen; with no
 * `currentKey` it is the first in the rotation. null when the rotation is empty.
 */
export function nextCameraKey(order, cameras, currentKey, liveness = new Map()) {
    const rotation = rotationKeys(order, cameras, liveness);
    if (rotation.length === 0) return null;
    const place = order.findIndex(entry => entry.key === currentKey);
    if (place === -1) return rotation[0];
    const after = [...order.slice(place + 1), ...order.slice(0, place + 1)];
    return after.find(entry => rotation.includes(entry.key)).key;
}

/** The camera to show after the list, the order or a verdict changed: `currentKey` while it stays in the rotation, else the next. */
export function cameraToShow(order, cameras, currentKey, liveness = new Map()) {
    return rotationKeys(order, cameras, liveness).includes(currentKey)
        ? currentKey
        : nextCameraKey(order, cameras, currentKey, liveness);
}

/** The rotation starting at `key` (or after its place when it is out), wrapping: the cameras to try in turn. */
export function rotationFrom(order, cameras, key, liveness = new Map()) {
    const rotation = rotationKeys(order, cameras, liveness);
    const first = rotation.includes(key) ? key : nextCameraKey(order, cameras, key, liveness);
    const start = rotation.indexOf(first);
    return start === -1 ? [] : [...rotation.slice(start), ...rotation.slice(0, start)];
}

/** The rotation in startup preference (Iriun, then StreamCam, then the rest in panel order): the cameras startup tries in turn. */
export function startupKeys(order, cameras, liveness = new Map()) {
    const labels = new Map(cameras.map(cam => [cam.key, cam.label || cam.key]));
    return rotationKeys(order, cameras, liveness).sort((a, b) => byPreference(labels.get(a), labels.get(b)));
}

/** Enabled present cameras other than `activeKey` that a background probe should check: never probed, or last found not live. */
export function camerasToProbe(order, cameras, activeKey, liveness) {
    const present = new Set(cameras.map(cam => cam.key));
    return order
        .filter(entry => entry.enabled && present.has(entry.key) && entry.key !== activeKey)
        .filter(entry => liveness.get(entry.key)?.live !== true)
        .map(entry => entry.key);
}

/** The present cameras in order as the panel lists them: enabled flag, and `live` true, false or null (not probed). */
export function orderedCameras(order, cameras, liveness = new Map()) {
    const byKey = new Map(cameras.map(cam => [cam.key, cam]));
    return order.filter(entry => byKey.has(entry.key)).map(entry => ({
        ...byKey.get(entry.key),
        enabled: entry.enabled,
        live: liveness.get(entry.key)?.live ?? null,
        reason: liveness.get(entry.key)?.reason ?? null,
    }));
}

export function setCameraEnabled(order, key, enabled) {
    return order.map(entry => (entry.key === key ? { ...entry, enabled } : entry));
}

/**
 * `order` with camera `key` swapped with the nearest present camera before it (direction -1) or
 * after it (+1); unchanged at either end. Cameras not plugged in are stepped over, since the panel
 * does not list them.
 */
export function moveCamera(order, cameras, key, direction) {
    const present = new Set(cameras.map(cam => cam.key));
    const from = order.findIndex(entry => entry.key === key);
    if (from === -1) return order;
    let to = from + direction;
    while (to >= 0 && to < order.length && !present.has(order[to].key)) to += direction;
    if (to < 0 || to >= order.length) return order;
    const moved = [...order];
    [moved[from], moved[to]] = [moved[to], moved[from]];
    return moved;
}

/** The saved order, first well-formed entry per key ([] when absent or unreadable); one saved before the
 *  virtual-camera rule gets its virtual cameras disabled once and is saved back with the version marker. */
export function loadCameraOrder(storage = localStorage) {
    let data;
    try {
        data = JSON.parse(storage.getItem(CAMERA_ORDER_KEY));
    } catch {
        return [];
    }
    if (!Array.isArray(data)) return [];
    let order = [];
    const keys = new Set();
    for (const entry of data) {
        if (typeof entry?.key !== 'string' || !entry.key || typeof entry.enabled !== 'boolean') continue;
        if (keys.has(entry.key)) continue;
        keys.add(entry.key);
        order.push({ key: entry.key, enabled: entry.enabled });
    }
    if (storage.getItem(CAMERA_ORDER_VERSION_KEY) !== VIRTUAL_RULE_VERSION) {
        order = order.map(entry => (isVirtualLabel(entry.key) ? { ...entry, enabled: false } : entry));
        saveCameraOrder(order, storage);
    }
    return order;
}

export function saveCameraOrder(order, storage = localStorage) {
    storage.setItem(CAMERA_ORDER_KEY, JSON.stringify(order));
    storage.setItem(CAMERA_ORDER_VERSION_KEY, VIRTUAL_RULE_VERSION);
}
