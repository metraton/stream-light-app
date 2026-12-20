// Checks the Layout default: saving, loading, validation of stored data and the
// factory fallback, plus Reset to Defaults using it. No browser: storage is a Map.
// Run: node --test tests/test_layout_default.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG, DEFAULTS } from '../js/config.js';
import {
    LAYOUT_DEFAULT_KEY, factoryLayout, factoryDefault, validateLayout, clampLayoutFields, loadUserLayout,
    saveUserLayout, clearUserLayout, activeLayoutDefault, restoreFraming,
} from '../js/layout-default.js';
import { resetToDefaults, loadPreset } from '../js/panel/preset-manager.js';

function memoryStorage(initial = {}) {
    const items = new Map(Object.entries(initial));
    return {
        getItem: key => (items.has(key) ? items.get(key) : null),
        setItem: (key, value) => items.set(key, String(value)),
        removeItem: key => items.delete(key),
    };
}

const FACTORY = { gap: 20, margin: 20, cornerRadius: 15, spread: 1 };
const MINE = { gap: 8, margin: 34, cornerRadius: 22, spread: 0.8 };
const FACTORY_FRAMING = {
    landscape: { mode: 'repeat', zoom: 1, panX: 0, panY: 0, rotation: 0 },
    portrait: { zoom: 1, panX: 0, panY: 0, rotation: 0 },
};
const MY_FRAMING = {
    landscape: { mode: 'single', zoom: 1.6, panX: 0.2, panY: -0.4, rotation: 270 },
    portrait: { zoom: 1.4, panX: -0.3, panY: 0.1, rotation: 90 },
};
const FACTORY_DEFAULT = { layout: FACTORY, framing: FACTORY_FRAMING };

test('the factory layout is the config.js shape fields and nothing else, and the factory framing is config.js\'s', () => {
    assert.deepEqual(factoryLayout(), FACTORY);
    assert.deepEqual(factoryDefault(), FACTORY_DEFAULT);
    assert.deepEqual(DEFAULTS.framing, FACTORY_FRAMING);
});

test('without a saved default the active default is the factory one', () => {
    const storage = memoryStorage();
    assert.equal(loadUserLayout(storage), null);
    assert.deepEqual(activeLayoutDefault(storage), FACTORY_DEFAULT);
});

test('a saved default round-trips the shape and both views\' framing, and leaves rotation, count and other fields out', () => {
    const storage = memoryStorage();
    saveUserLayout({ ...MINE, rotationSteps: 1, count: 5 }, MY_FRAMING, storage);
    assert.deepEqual(JSON.parse(storage.getItem(LAYOUT_DEFAULT_KEY)), { ...MINE, framing: MY_FRAMING });
    assert.deepEqual(loadUserLayout(storage), { layout: MINE, framing: MY_FRAMING });
    assert.deepEqual(activeLayoutDefault(storage), { layout: MINE, framing: MY_FRAMING });
});

test('a default saved before Encuadre seeds the landscape zoom from its zoom and the rest from factory', () => {
    const storage = memoryStorage({ [LAYOUT_DEFAULT_KEY]: JSON.stringify({ ...MINE, zoom: 1.25 }) });
    assert.deepEqual(loadUserLayout(storage), {
        layout: MINE,
        framing: { ...FACTORY_FRAMING, landscape: { ...FACTORY_FRAMING.landscape, zoom: 1.25 } },
    });
});

test('a stored framing is clamped to its mode\'s ranges and a stray mode or angle takes the factory value', () => {
    assert.deepEqual(restoreFraming({ framing: {
        landscape: { mode: 'tiled', zoom: 1.8, panX: -3, panY: 'x', rotation: 45 },
        portrait: { zoom: 9, panX: 2, rotation: 180 },
    } }), {
        landscape: { mode: 'repeat', zoom: 1.3, panX: -1, panY: 0, rotation: 0 },
        portrait: { zoom: 2, panX: 1, panY: 0, rotation: 180 },
    });
    assert.equal(restoreFraming({ framing: { landscape: { mode: 'single', zoom: 0.9 } } }).landscape.zoom, 1, 'Una imagen never zooms under cover');
    assert.equal(restoreFraming({ framing: { landscape: { mode: 'single', zoom: 1.8 } } }).landscape.zoom, 1.8);
    assert.deepEqual(restoreFraming(undefined), FACTORY_FRAMING);
});

test('non-numeric stored fields fall back to factory values and out-of-range ones are clamped', () => {
    const stored = {
        gap: 'x', margin: -5, cornerRadius: 12, zoom: null, spread: 9,
        rotationSteps: 2, fps: 30, extra: 'y',
    };
    const storage = memoryStorage({ [LAYOUT_DEFAULT_KEY]: JSON.stringify(stored) });
    assert.deepEqual(loadUserLayout(storage), { layout: { ...FACTORY, margin: 0, cornerRadius: 12, spread: 1.3 }, framing: FACTORY_FRAMING });
    assert.deepEqual(validateLayout({}), FACTORY);
});

test('a preset saved under the wider ranges loads its layout clamped, its old zoom into the landscape framing', () => {
    const before = { ...CONFIG.columns };
    const storage = new Map([['streamlight-preset-wide', JSON.stringify({ columns: { margin: 60, zoom: 1.5, spread: 0.5, gap: 12 } })]]);
    globalThis.localStorage = { getItem: key => storage.get(key) ?? null };
    try {
        assert.ok(loadPreset('wide', { importTweaks() {}, importBase() {} }));
        assert.deepEqual(
            { gap: CONFIG.columns.gap, margin: CONFIG.columns.margin, spread: CONFIG.columns.spread },
            { gap: 12, margin: 40, spread: 0.7 },
        );
        assert.equal(CONFIG.framing.landscape.zoom, 1.3);
        assert.equal('zoom' in CONFIG.columns, false, 'the zoom is no longer a shape field');
        assert.deepEqual(clampLayoutFields({ margin: 'x', spread: 0.2 }), { spread: 0.7 });
    } finally {
        delete globalThis.localStorage;
        Object.assign(CONFIG.columns, before);
        Object.assign(CONFIG.framing.landscape, DEFAULTS.framing.landscape);
    }
});

test('stored text that is not a JSON object counts as no saved default', () => {
    for (const text of ['{not json', '[1,2]', '"gap"', '42', 'null']) {
        const storage = memoryStorage({ [LAYOUT_DEFAULT_KEY]: text });
        assert.equal(loadUserLayout(storage), null, text);
        assert.deepEqual(activeLayoutDefault(storage), FACTORY_DEFAULT, text);
    }
});

test('clearing the saved default returns to factory', () => {
    const storage = memoryStorage();
    saveUserLayout(MINE, MY_FRAMING, storage);
    clearUserLayout(storage);
    assert.equal(loadUserLayout(storage), null);
    assert.deepEqual(activeLayoutDefault(storage), FACTORY_DEFAULT);
});

test('Reset to Defaults restores the user layout and framing default and keeps the rotation', () => {
    const storage = memoryStorage();
    saveUserLayout(MINE, MY_FRAMING, storage);
    Object.assign(CONFIG.columns, { gap: 0, spread: 1.2, rotationSteps: 1 });
    Object.assign(CONFIG.framing.landscape, { zoom: 1.1, panX: 0.5 });
    const app = { resetTweaks() {}, importBase() {} };

    resetToDefaults(app, storage);
    assert.deepEqual(
        { gap: CONFIG.columns.gap, margin: CONFIG.columns.margin, cornerRadius: CONFIG.columns.cornerRadius, spread: CONFIG.columns.spread },
        MINE,
    );
    assert.deepEqual(CONFIG.framing, MY_FRAMING);
    assert.equal(CONFIG.columns.rotationSteps, 1);

    clearUserLayout(storage);
    resetToDefaults(app, storage);
    assert.equal(CONFIG.columns.gap, FACTORY.gap);
    assert.deepEqual(CONFIG.framing, FACTORY_FRAMING);
    assert.equal(CONFIG.columns.rotationSteps, 1);
});
