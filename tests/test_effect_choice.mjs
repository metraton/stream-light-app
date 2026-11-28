// The single Efectos list: one effect on across column and screen effects, 8 / Shift+8, the panel
// section and old presets. Run: node --test tests/test_effect_choice.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    EFFECT_CHOICES, activeEffect, selectEffect, clearEffect, toggleLastEffect, nextEffect, setEffectParam,
    restoreEffect, presetEffect,
} from '../js/effect-choice.js';
import { effectById } from '../js/effects-registry.js';
import { screenEffectById } from '../js/screen-effects.js';
import { CONFIG } from '../js/config.js';
import { savePreset, loadPreset, resetToDefaults } from '../js/panel/preset-manager.js';
import { resolveShortcut } from '../js/shortcuts.js';
import { StreamLightApp } from '../js/app.js';
import { createEffectChoiceControls } from '../js/panel/effect-choice-controls.js';
import { installFakeDom } from './helpers/fake-dom.mjs';

const KEY_8 = { key: '8', code: 'Digit8', shiftKey: false, ctrlKey: false, altKey: false };
const SHIFT_8 = { ...KEY_8, key: '(', shiftKey: true };
const LABELS = [
    'ASCII', 'Rayos X', 'RGB split', 'Semitono', 'Térmica', 'Posterizado', 'Contorno neón',
    'Flash', 'Caleidoscopio', 'VHS / CRT',
];

const storage = new Map();
Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
        getItem: key => storage.get(key) ?? null,
        setItem: (key, value) => storage.set(key, String(value)),
        removeItem: key => storage.delete(key),
    },
});
const presetApp = { exportTweaks: () => ({}), importTweaks() {}, importBase() {}, resetTweaks() {} };

const emptyState = () => ({ columnEffects: [], screenEffects: [] });
const onIds = state => [...state.columnEffects, ...state.screenEffects].map(entry => entry.id);

function effectApp() {
    const app = new StreamLightApp();
    app.calls = { filters: 0, screen: 0 };
    app.columnManager = {
        applyFilters: () => { app.calls.filters++; },
        screenLayer: { apply: () => { app.calls.screen++; } },
    };
    clearEffect(CONFIG);
    return app;
}

test('the Efectos list is the column effects, then Flash, Caleidoscopio and VHS / CRT', () => {
    assert.deepEqual(EFFECT_CHOICES.map(def => def.label), LABELS);
});

test('selecting ASCII then VHS / CRT leaves only VHS / CRT; selecting it again turns it off', () => {
    const state = emptyState();
    selectEffect(state, 'ascii');
    assert.deepEqual(state.columnEffects, [{ id: 'ascii', params: { ...effectById('ascii').defaults } }]);
    selectEffect(state, 'crt');
    assert.deepEqual(state.columnEffects, []);
    assert.deepEqual(onIds(state), ['crt']);
    selectEffect(state, 'thermal');
    assert.deepEqual(onIds(state), ['thermal']);
    selectEffect(state, 'thermal');
    assert.equal(activeEffect(state), null);
    assert.throws(() => selectEffect(state, 'nope'), /Unknown effect/);
});

test('a column effect keeps its column-tint defaults', () => {
    const state = emptyState();
    selectEffect(state, 'xray');
    assert.equal(activeEffect(state).params.tint, 'column');
    selectEffect(state, 'neon');
    assert.equal(activeEffect(state).params.color, 'column');
});

test('a param edit goes to the effect that is on', () => {
    const state = emptyState();
    selectEffect(state, 'kaleido');
    setEffectParam(state, 'segments', 9);
    assert.equal(state.screenEffects[0].params.segments, 9);
});

test('8 turns the last effect off and back on with its params, column effects included', () => {
    const state = emptyState();
    let last = toggleLastEffect(state, null);
    assert.equal(last, null, 'nothing before an effect was chosen');
    assert.equal(activeEffect(state), null);

    last = selectEffect(state, 'ascii');
    setEffectParam(state, 'size', 20);
    last = toggleLastEffect(state, last);
    assert.equal(activeEffect(state), null);
    last = toggleLastEffect(state, last);
    assert.deepEqual([activeEffect(state).id, activeEffect(state).params.size], ['ascii', 20]);
});

test('Shift+8 turns on the next effect in list order, from the last one when off, wrapping past None', () => {
    const state = emptyState();
    let last = nextEffect(state, null);
    assert.deepEqual(onIds(state), ['ascii'], 'with no effect yet it starts at the first');
    last = nextEffect(state, last);
    assert.deepEqual(onIds(state), ['xray']);

    last = selectEffect(state, 'neon');
    last = nextEffect(state, last);
    assert.deepEqual(onIds(state), ['flash'], 'from the column effects to the screen effects');

    last = selectEffect(state, 'crt');
    last = toggleLastEffect(state, last);
    last = nextEffect(state, last);
    assert.deepEqual(onIds(state), ['ascii'], 'after VHS / CRT it wraps to ASCII, even from off');
});

test('key 8 and Shift+8 reach the app for any effect and redraw both layers', () => {
    const app = effectApp();
    app.selectEffect('rgbsplit');
    assert.deepEqual(onIds(CONFIG), ['rgbsplit']);
    resolveShortcut(KEY_8)(app);
    assert.equal(activeEffect(CONFIG), null, '8 removes a column effect too');
    resolveShortcut(KEY_8)(app);
    assert.deepEqual(onIds(CONFIG), ['rgbsplit']);
    resolveShortcut(SHIFT_8)(app);
    assert.deepEqual(onIds(CONFIG), ['halftone']);
    assert.ok(app.calls.filters >= 4 && app.calls.screen >= 4);
    for (const modifier of [{ ctrlKey: true }, { altKey: true }]) assert.equal(resolveShortcut({ ...KEY_8, ...modifier }), null);
    clearEffect(CONFIG);
});

test('Reset efectos turns the effect off and forgets it, so 8 waits for a new choice', () => {
    const app = effectApp();
    app.selectEffect('flash');
    app.resetEffects();
    assert.equal(activeEffect(CONFIG), null);
    resolveShortcut(KEY_8)(app);
    assert.equal(activeEffect(CONFIG), null);
});

test('the Efectos section has None and the ten effects, one lit at a time, and one Reset efectos', () => {
    installFakeDom();
    const app = effectApp();
    app.refreshPanel = () => refresh();
    const section = document.createElement('div');
    const refresh = createEffectChoiceControls(section, app);
    const buttons = section.findAll('effect-choice');
    assert.deepEqual(buttons.map(b => b.textContent), ['None', ...LABELS]);
    const lit = () => buttons.filter(b => b.classList.contains('is-active')).map(b => b.textContent);
    assert.deepEqual(lit(), ['None']);
    buttons.find(b => b.textContent === 'ASCII').click();
    buttons.find(b => b.textContent === 'VHS / CRT').click();
    assert.deepEqual(lit(), ['VHS / CRT']);
    assert.equal(section.findAll('subhead').map(h => h.textContent).join(), 'VHS / CRT', 'only its params show');
    buttons.find(b => b.textContent === 'None').click();
    assert.deepEqual(lit(), ['None']);
    const resets = section.findAll('effects-reset');
    assert.deepEqual(resets.map(b => b.textContent), ['Reset efectos']);
    assert.ok(/Shift\+8/.test(section.findAll('status-line')[0].textContent));
});

test('restoring an entry checks its id and params', () => {
    const { defaults, params } = screenEffectById('flash');
    const maxDuration = params.find(p => p.key === 'duration').max;
    assert.deepEqual(restoreEffect({ id: 'flash', params: { mode: 'negative', rate: 3, duration: 9 } }),
        { id: 'flash', params: { mode: 'negative', rate: defaults.rate, duration: maxDuration } });
    assert.equal(restoreEffect({ id: 'pixelate' }), null);
    assert.equal(restoreEffect(null), null);
    const xray = effectById('xray').defaults;
    assert.deepEqual(restoreEffect({ id: 'xray', params: { edge: 1.2, tint: 'cyan' } }).params,
        { exposure: xray.exposure, contrast: xray.contrast, edge: 1.2, tint: 'cyan' });
});

test('an old preset loads the first effect of Todos, then colors 1-5, then Pantalla, each in list order', () => {
    const entry = (id, params = {}) => ({ id, params: { ...(effectById(id) ?? screenEffectById(id)).defaults, ...params } });
    const old = {
        effectStack: {
            global: [{ id: 'glitch' }, entry('neon'), entry('thermal')],
            slots: [[entry('ascii')], [], [], [], []],
        },
        screenEffects: [entry('flash')],
    };
    assert.equal(presetEffect(old).id, 'thermal', 'Todos wins, and in it Térmica comes before Contorno neón');
    assert.equal(presetEffect({ ...old, effectStack: { global: [], slots: [[], [entry('halftone', { scale: 2 })]] } }).params.scale, 2);
    assert.equal(presetEffect({ effectStack: { global: [], slots: [] }, screenEffects: ['crt', 'kaleido'].map(id => entry(id)) }).id, 'kaleido');
    const espejo = mode => ({ screenEffects: [{ id: 'mirror', params: { mode, segments: 8, spin: 0.4, sync: 'beat' } }] });
    assert.deepEqual(presetEffect(espejo('kaleido')), { id: 'kaleido', params: { segments: 8, spin: 0.4, sync: 'beat' } });
    assert.equal(presetEffect(espejo('horizontal')), null);
    assert.equal(presetEffect({ colors: {} }), null);
    assert.equal(presetEffect({ effectStack: 'junk', screenEffects: { flash: true } }), null);
});

test('a preset saves the one effect and loads it back into the lists the stage holds', () => {
    const { columnEffects, screenEffects } = CONFIG;
    clearEffect(CONFIG);
    selectEffect(CONFIG, 'posterize');
    setEffectParam(CONFIG, 'levels', 6);
    savePreset('one-effect', presetApp);
    assert.deepEqual(JSON.parse(storage.get('streamlight-preset-one-effect')).effect, { id: 'posterize', params: { levels: 6 } });
    selectEffect(CONFIG, 'flash');
    assert.equal(loadPreset('one-effect', presetApp), true);
    assert.equal(CONFIG.columnEffects, columnEffects, 'the columns hold this array; it must not be replaced');
    assert.equal(CONFIG.screenEffects, screenEffects, 'the screen layer holds this array; it must not be replaced');
    assert.deepEqual(onIds(CONFIG), ['posterize']);
    assert.equal(activeEffect(CONFIG).params.levels, 6);
});

test('an old preset with per-color and screen effects loads one effect without error', () => {
    clearEffect(CONFIG);
    storage.set('streamlight-preset-legacy', JSON.stringify({
        colors: { ...CONFIG.colors },
        effectStack: { global: [], slots: [[{ id: 'rgbsplit', params: { amount: 12 } }], [{ id: 'ascii', params: {} }]] },
        screenEffects: [{ id: 'crt', params: {} }],
    }));
    assert.equal(loadPreset('legacy', presetApp), true);
    assert.deepEqual(onIds(CONFIG), ['rgbsplit']);
    assert.equal(activeEffect(CONFIG).params.amount, 12);

    storage.set('streamlight-preset-none', JSON.stringify({ colors: { ...CONFIG.colors } }));
    assert.equal(loadPreset('none', presetApp), true);
    assert.equal(activeEffect(CONFIG), null);
});

test('Reset to Defaults turns the effect off', () => {
    selectEffect(CONFIG, 'kaleido');
    resetToDefaults(presetApp, { getItem: () => null });
    assert.equal(activeEffect(CONFIG), null);
});
