// --- Layout default: the user's saved layout and framing, otherwise the factory ones ---
// It holds the shape the Layout sliders edit and both views' Encuadre. Rotation follows
// the camera and the FPS cap is an app setting, so neither is ever stored or restored here.
import { DEFAULTS } from './config.js';

/** The Layout sliders, the shape both views share; their ranges also bound what a stored default may hold. */
export const LAYOUT_DEFS = [
    { key: 'gap', label: 'Gap', min: 0, max: 40, decimals: 0 },
    { key: 'margin', label: 'Margin', min: 0, max: 40, decimals: 0 },
    { key: 'cornerRadius', label: 'Radius', min: 0, max: 30, decimals: 0 },
    { key: 'spread', label: 'Spread', min: 0.7, max: 1.3, decimals: 2 },
];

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

/** Both views' framing from stored data, validated; older data seeds the landscape from its `zoom` (or `columns.zoom`) and the portrait from `vertical`. */
export function restoreFraming(data) {
    return {
        landscape: restoreViewFraming('landscape', data?.framing?.landscape ?? { zoom: data?.zoom ?? data?.columns?.zoom }),
        portrait: restoreViewFraming('portrait', data?.framing?.portrait ?? data?.vertical),
    };
}

/** Copy `framing` into `target` (such as CONFIG.framing) view by view, so the view objects stay the same. */
export function assignFraming(target, framing) {
    Object.assign(target.landscape, framing.landscape);
    Object.assign(target.portrait, framing.portrait);
}

export const LAYOUT_DEFAULT_KEY = 'streamlight-layout-default';

/** The layout fields of a columns object such as CONFIG.columns. */
export function pickLayout(columns) {
    return Object.fromEntries(LAYOUT_DEFS.map(({ key }) => [key, columns[key]]));
}

/** The factory layout from config.js. */
export function factoryLayout() {
    return pickLayout(DEFAULTS.columns);
}

/** The numeric layout fields of `data`, each clamped to its slider range; other fields are left out. */
export function clampLayoutFields(data) {
    return Object.fromEntries(LAYOUT_DEFS
        .filter(({ key }) => Number.isFinite(data?.[key]))
        .map(({ key, min, max }) => [key, Math.min(max, Math.max(min, data[key]))]));
}

/** `data` reduced to the layout fields; an out-of-range field is clamped, a missing or non-numeric one takes the factory value. */
export function validateLayout(data) {
    return { ...factoryLayout(), ...clampLayoutFields(data) };
}

/** The saved user default as { layout, framing }, validated; null when none is saved or the stored text is not a JSON object. */
export function loadUserLayout(storage = localStorage) {
    let data;
    try {
        data = JSON.parse(storage.getItem(LAYOUT_DEFAULT_KEY));
    } catch {
        return null;
    }
    if (data === null || typeof data !== 'object' || Array.isArray(data)) return null;
    return { layout: validateLayout(data), framing: restoreFraming(data) };
}

/** Store the layout fields of `columns` and both views' `framing` as the user's default. */
export function saveUserLayout(columns, framing, storage = localStorage) {
    storage.setItem(LAYOUT_DEFAULT_KEY, JSON.stringify({ ...validateLayout(pickLayout(columns)), framing: restoreFraming({ framing }) }));
}

export function clearUserLayout(storage = localStorage) {
    storage.removeItem(LAYOUT_DEFAULT_KEY);
}

/** The factory layout and framing. */
export function factoryDefault() {
    return { layout: factoryLayout(), framing: restoreFraming({ framing: DEFAULTS.framing }) };
}

/** The layout and framing Reset restores: the user's saved default, otherwise the factory one. */
export function activeLayoutDefault(storage = localStorage) {
    return loadUserLayout(storage) ?? factoryDefault();
}
