// --- Camera framing: each camera's own Encuadre in both views, kept across sessions ---
// Keyed like the camera order (camera-rotation.js describeCameras): the label, else the device id.
import { DEFAULTS } from './config.js';

export const CAMERA_FRAMING_KEY = 'streamlight-camera-framing';

const PAN_DEFS = [
    { key: 'panX', label: 'Pan X', min: -1, max: 1, decimals: 2 },
    { key: 'panY', label: 'Pan Y', min: -1, max: 1, decimals: 2 },
];

const COVER_ZOOM = { key: 'zoom', label: 'Zoom', min: 1, max: 2, decimals: 2 };

/** The Encuadre sliders of the landscape modes and the portrait view; their ranges bound a stored framing too. */
export const FRAMING_DEFS = {
    repeat: [{ key: 'zoom', label: 'Zoom', min: 0.9, max: 1.3, decimals: 2 }, ...PAN_DEFS],
    single: [COVER_ZOOM, ...PAN_DEFS],
    portrait: [COVER_ZOOM, ...PAN_DEFS],
};

/** The sliders that edit `view`'s framing now: the portrait ones, or those of the landscape `framing.mode`. */
export function framingDefs(view, framing) {
    return view === 'portrait' ? FRAMING_DEFS.portrait : FRAMING_DEFS[framing.mode];
}

/** The Rotación buttons' angles in degrees, clockwise, on top of the camera's own rotation. */
export const FRAMING_ROTATIONS = [0, 90, 180, 270];

/** The landscape modes: the camera repeated in every column, or one image behind them all. */
export const LANDSCAPE_MODES = ['repeat', 'single'];

/** One view's framing with each slider field clamped to its range; a missing or stray field takes the factory value. */
export function restoreViewFraming(view, saved) {
    const factory = DEFAULTS.framing[view];
    const framing = { rotation: FRAMING_ROTATIONS.includes(saved?.rotation) ? saved.rotation : factory.rotation };
    if (view === 'landscape') framing.mode = LANDSCAPE_MODES.includes(saved?.mode) ? saved.mode : factory.mode;
    for (const { key, min, max } of framingDefs(view, framing)) {
        framing[key] = Number.isFinite(saved?.[key]) ? Math.min(max, Math.max(min, saved[key])) : factory[key];
    }
    return framing;
}

/** Both views' `framing`, validated; a missing view takes the factory framing. */
export function restoreFraming(framing) {
    return {
        landscape: restoreViewFraming('landscape', framing?.landscape),
        portrait: restoreViewFraming('portrait', framing?.portrait),
    };
}

/** Copy `framing` into `target` (such as CONFIG.framing) view by view, so the view objects stay the same. */
export function assignFraming(target, framing) {
    Object.assign(target.landscape, framing.landscape);
    Object.assign(target.portrait, framing.portrait);
}

const isQuarterTurns = value => [0, 1, 2, 3].includes(value);

function restoreEntry(entry) {
    const framing = restoreFraming(entry);
    return isQuarterTurns(entry?.rotationSteps) ? { ...framing, rotationSteps: entry.rotationSteps } : framing;
}

/** The saved entries as { cameraKey: { landscape, portrait, rotationSteps? } }, each validated; {} when absent or unreadable. */
export function loadCameraFramings(storage) {
    let data;
    try {
        data = JSON.parse(storage.getItem(CAMERA_FRAMING_KEY));
    } catch {
        return {};
    }
    if (data === null || typeof data !== 'object' || Array.isArray(data)) return {};
    return Object.fromEntries(Object.entries(data).map(([key, entry]) => [key, restoreEntry(entry)]));
}

/** Camera `key`'s framing in `framings`, or the factory framing for a camera never framed. */
export function framingFor(framings, key) {
    return restoreFraming(framings[key]);
}

/** Camera `key`'s kept base turn, or `fallback` (its built-in default) when none was kept. */
export function rotationStepsFor(framings, key, fallback) {
    return framings[key]?.rotationSteps ?? fallback;
}

/** `framings` with camera `key` set to `framing` and `rotationSteps`, validated and written to `storage` when given. */
export function storeCameraFraming(framings, key, { framing, rotationSteps }, storage) {
    const next = { ...framings, [key]: restoreEntry({ ...framing, rotationSteps }) };
    storage?.setItem(CAMERA_FRAMING_KEY, JSON.stringify(next));
    return next;
}
