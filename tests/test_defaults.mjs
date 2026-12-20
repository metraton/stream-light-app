// Checks that the tuned values in code are the one base: DEFAULTS is CONFIG as
// loaded, Reset to Defaults returns to it, the Original color set is it, and a
// preset from before freeze/timeDelay were removed still loads.
// Run: node --test tests/test_defaults.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG, DEFAULTS } from '../js/config.js';
import { BUILTIN_SETS, hexFromInt } from '../js/color-sets.js';
import { BASE_STATE, MOODS, MOOD_QUICK } from '../js/mood-map.js';
import { StreamLightApp } from '../js/app.js';
import { resetToDefaults, loadPreset } from '../js/panel/preset-manager.js';

const BASE_FIELDS = ['colors', 'columns', 'framing', 'colorFilter', 'glow', 'text'];

function baseOf(config) {
    return structuredClone(Object.fromEntries(BASE_FIELDS.map(key => [key, config[key]])));
}

function memoryStorage(initial = {}) {
    const items = new Map(Object.entries(initial));
    return {
        getItem: key => (items.has(key) ? items.get(key) : null),
        setItem: (key, value) => items.set(key, String(value)),
        removeItem: key => items.delete(key),
    };
}

const LOADED = baseOf(CONFIG);

test('DEFAULTS holds exactly the base fields of CONFIG as loaded', () => {
    assert.deepEqual(Object.keys(DEFAULTS).sort(), [...BASE_FIELDS].sort());
    assert.deepEqual(baseOf(DEFAULTS), LOADED);
    assert.deepEqual([CONFIG.columnEffects, CONFIG.screenEffects], [[], []]);
});

test('the tuned base values', () => {
    assert.deepEqual(LOADED.columns, {
        count: 5, gap: 20, margin: 20, cornerRadius: 15, rotationSteps: 3, spread: 1,
    });
    assert.deepEqual(LOADED.framing, {
        landscape: { mode: 'repeat', zoom: 1, panX: 0, panY: 0, rotation: 0 },
        portrait: { zoom: 1, panX: 0, panY: 0, rotation: 0 },
    });
    assert.deepEqual(LOADED.glow, {
        distance: 10, outerStrength: 2, innerStrength: 0, quality: 0.2,
        colorMode: 'column', customColor: 0xffffff, intensity: 0,
    });
    assert.equal(BASE_STATE.bpm, 120);
    assert.deepEqual(MOOD_QUICK.map(({ mood }) => mood), Object.keys(MOODS));
    assert.deepEqual(MOODS.calm, {
        colors: [1], pattern: 'none', movement: 'wave', glow: 'sweep', golpes: { color: 0.25, movement: 0.5, glow: 1 },
    });
    assert.deepEqual(MOODS.groove, {
        colors: [1, 3, 4], pattern: 'carousel', movement: 'equalizer', glow: 'pulse', golpes: { color: 0.5, movement: 4, glow: 0.5 },
        easings: { movement: 'linear', glow: ['expDecay', 'step'] },
    });
});

test('the tuned Texto base: size 260, spacing 52, opacity 28, Amarillo, Neón off, Centro, Fijo', () => {
    assert.deepEqual(LOADED.text, {
        phrase: 'STREAM LIGHT', colorMode: 'yellow', customColor: 0xffffff, neon: false,
        size: 260, wordSpacing: 52, opacity: 28, position: 'center', beat: 'fixed',
    });
});

test('a preset keeps its saved text look and ASCII params; an ASCII saved before Caracteres loads Clásico and Quieto', () => {
    const preset = {
        glow: { ...DEFAULTS.glow },
        text: { ...DEFAULTS.text, size: 160, wordSpacing: 0, opacity: 100 },
        effect: { id: 'ascii', params: { size: 12, gain: 2.5, dim: 0, color: 'white' } },
    };
    const storage = memoryStorage({ 'streamlight-preset-ascii-old': JSON.stringify(preset) });
    globalThis.localStorage = storage;
    try {
        assert.equal(loadPreset('ascii-old', new StreamLightApp()), true);
        assert.deepEqual([CONFIG.text.size, CONFIG.text.wordSpacing, CONFIG.text.opacity], [160, 0, 100]);
        assert.deepEqual(CONFIG.columnEffects, [{
            id: 'ascii',
            params: { size: 12, gain: 2.5, dim: 0, color: 'white', ramp: 'classic', customRamp: '', motion: 'still' },
        }]);
    } finally {
        delete globalThis.localStorage;
        CONFIG.columnEffects.length = 0;
        Object.assign(CONFIG.text, DEFAULTS.text);
    }
});

test('the render cap starts at the 30 fps of the stream and still cycles 60, Monitor, 30', () => {
    const app = new StreamLightApp();
    assert.equal(app.maxFPS, 30);
    app.pixiApp = { ticker: {} };
    assert.deepEqual([app.cycleMaxFPS(), app.cycleMaxFPS(), app.cycleMaxFPS()], [60, 0, 30]);
    assert.equal(app.pixiApp.ticker.maxFPS, 30);
});

test('the Original color set is the default colors', () => {
    const original = BUILTIN_SETS.find(set => set.name === 'Original');
    assert.deepEqual(original.colors, CONFIG.colorOrder.map(name => hexFromInt(DEFAULTS.colors[name])));
});

test('Reset to Defaults with no saved layout returns every base field to the loaded values, keeping the camera\'s turn and Encuadre', () => {
    const rotationSteps = CONFIG.columns.rotationSteps;
    Object.assign(CONFIG.colors, { YELLOW: 0x123456 });
    Object.assign(CONFIG.columns, { gap: 3, margin: 50, spread: 0.8 });
    Object.assign(CONFIG.framing.landscape, { mode: 'single', zoom: 1.4 });
    CONFIG.framing.portrait.panX = 0.5;
    const cameraFraming = structuredClone(CONFIG.framing);
    Object.assign(CONFIG.glow, { distance: 19, outerStrength: 6, quality: 0.1 });
    CONFIG.text.size = DEFAULTS.text.size + 10;
    const app = new StreamLightApp();
    app._setTweak('movement', 'wave', 'easing', 'step');
    app.setGolpe('movement', 2);

    try {
        resetToDefaults(app, memoryStorage());
        assert.deepEqual(baseOf(CONFIG), { ...LOADED, columns: { ...LOADED.columns, rotationSteps }, framing: cameraFraming });
        assert.deepEqual(app.tweaks, { movement: {}, glow: {} });
        assert.equal(app.golpeOf('movement'), 2, 'the golpes are not preset values, like the BPM');
    } finally {
        Object.assign(CONFIG.framing.landscape, DEFAULTS.framing.landscape);
        Object.assign(CONFIG.framing.portrait, DEFAULTS.framing.portrait);
    }
});

test('a preset with tweaks for removed movements and old rates loads and keeps only what the panel still sets', () => {
    const preset = {
        glow: { ...DEFAULTS.glow },
        text: { ...DEFAULTS.text, band: false, bandOpacity: 0.7 },
        tweaks: {
            movement: { freeze: { rate: 2 }, timeDelay: { rate: 1, easing: 'linear' }, wave: { rate: 2, easing: 'step' } },
            glow: { gone: { rate: 2 }, pulse: { rate: 4 } },
            color: { chase: 4, fill: 1 },
        },
    };
    const storage = memoryStorage({ 'streamlight-preset-old': JSON.stringify(preset) });
    globalThis.localStorage = storage;
    try {
        const app = new StreamLightApp();
        assert.equal(loadPreset('old', app), true);
        assert.deepEqual(app.tweaks, { movement: { wave: { easing: 'step' } }, glow: {} });
        assert.deepEqual(app.golpes, { color: 1, movement: 1, glow: 1 });
        assert.deepEqual(CONFIG.text, DEFAULTS.text, 'band fields are dropped');
    } finally {
        delete globalThis.localStorage;
    }
});
