// Checks the GPU-free parts of the Pantalla effects: every default against its
// own controls, every custom fragment's precision line, the pure helpers the
// shaders and ticks rely on, one effect at a time with key 8, and presets saving it.
// Run: node --test tests/test_screen_effects.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
    SCREEN_EFFECTS, screenEffectById, flashEnvelope, foldAngle, kaleidoRotation,
} from '../js/screen-effects.js';
import { toggleScreenEffect, restoreScreenStack, resetScreenStack } from '../js/screen-stack.js';
import { runsOnBeat } from '../js/effects-registry.js';
import { CONFIG } from '../js/config.js';
import { savePreset, loadPreset } from '../js/panel/preset-manager.js';
import { resolveShortcut } from '../js/shortcuts.js';
import { StreamLightApp } from '../js/app.js';

const KEY_8 = { key: '8', code: 'Digit8', shiftKey: false, ctrlKey: false, altKey: false };

const SOURCE = readFileSync(new URL('../js/screen-effects.js', import.meta.url), 'utf8');
const TAU = 2 * Math.PI;
const close = (actual, expected) => Math.abs(actual - expected) < 1e-9;

const storage = new Map();
Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
        getItem: key => storage.get(key) ?? null,
        setItem: (key, value) => storage.set(key, String(value)),
        removeItem: key => storage.delete(key),
    },
});
const app = { exportTweaks: () => ({}), importTweaks() {}, importBase() {} };

test('every screen effect default lies within its slider range or among its options', () => {
    for (const effect of SCREEN_EFFECTS) {
        for (const param of effect.params) {
            const value = effect.defaults[param.key];
            if (param.options) {
                assert.ok(param.options.some(option => option.value === value), `${effect.id}.${param.key}`);
                assert.equal(new Set(param.options.map(o => o.value)).size, param.options.length, `${effect.id}.${param.key} repeats a value`);
            } else {
                assert.ok(value >= param.min && value <= param.max, `${effect.id}.${param.key}=${value}`);
            }
        }
        assert.deepEqual(Object.keys(effect.defaults).sort(), effect.params.map(p => p.key).sort());
    }
    assert.equal(new Set(SCREEN_EFFECTS.map(e => e.id)).size, SCREEN_EFFECTS.length, 'repeated id');
});

test('every custom screen fragment shader opens with precision highp float;', () => {
    const fragments = [...SOURCE.matchAll(/const (\w+_FRAGMENT) = `([^`]*)`/g)];
    assert.deepEqual(fragments.map(([, name]) => name).sort(), ['FLASH_FRAGMENT', 'KALEIDO_FRAGMENT']);
    for (const [, name, source] of fragments) {
        assert.ok(source.startsWith('precision highp float;'), `${name} does not open with precision highp float;`);
    }
});

test('the flash is full on the beat, gone after its duration and decays in between', () => {
    assert.equal(flashEnvelope(0, 1, 0.25), 1);
    assert.equal(flashEnvelope(7, 1, 0.25), 1);
    assert.equal(flashEnvelope(0.25, 1, 0.25), 0);
    assert.equal(flashEnvelope(0.6, 1, 0.25), 0);
    let previous = 2;
    for (let beat = 0; beat < 0.25; beat += 0.01) {
        const value = flashEnvelope(beat, 1, 0.25);
        assert.ok(value < previous && value > 0);
        previous = value;
    }
});

test('Ritmo 1/2 and 1/4 flash two and four times per beat, and a long duration is cut to the gap', () => {
    for (const beat of [0, 0.5, 1, 1.5]) assert.equal(flashEnvelope(beat, 2, 0.1), 1);
    assert.equal(flashEnvelope(0.25, 2, 0.1), 0);
    for (const beat of [0, 0.25, 0.5, 0.75]) assert.equal(flashEnvelope(beat, 4, 1), 1);
    assert.ok(flashEnvelope(0.24, 4, 1) < 0.01, 'a flash must have faded before the next one');
    assert.equal(flashEnvelope(-1, 1, 0.25), 1);
});

test('the flash ticks every frame; Caleidoscopio costs nothing per frame at its defaults', () => {
    const tickers = SCREEN_EFFECTS.filter(effect => runsOnBeat(effect, effect.defaults)).map(e => e.id);
    assert.ok(tickers.includes('flash'));
    assert.ok(!tickers.includes('kaleido'));
});

test('folding puts every angle in half a wedge, mirrors neighbours and repeats every wedge', () => {
    for (let segments = 3; segments <= 12; segments++) {
        const segment = TAU / segments;
        for (let angle = -10; angle <= 10; angle += 0.37) {
            const folded = foldAngle(angle, segments);
            assert.ok(folded >= 0 && folded <= segment / 2 + 1e-12, `${segments}: ${angle} -> ${folded}`);
            assert.ok(close(folded, foldAngle(-angle, segments)), 'neighbouring wedges are reflections');
            assert.ok(close(folded, foldAngle(angle + segment, segments)), 'every wedge repeats');
        }
        assert.equal(foldAngle(0, segments), 0);
        assert.ok(close(foldAngle(segment / 2, segments), segment / 2));
    }
});

test('the kaleidoscope turns `spin` turns per bar, and al golpe meets each beat without a jump', () => {
    assert.ok(close(kaleidoRotation(0.5, 4, 0, 'smooth'), 0.5 * TAU));
    assert.ok(close(kaleidoRotation(0.5, 4, 0, 'beat'), 0.5 * TAU));
    for (let beat = 0; beat < 8; beat++) {
        assert.ok(Math.abs(kaleidoRotation(0.3, beat, 0.9999, 'beat') - kaleidoRotation(0.3, beat + 1, 0, 'beat')) < 1e-6);
    }
    assert.ok(kaleidoRotation(1, 0, 0.25, 'beat') > kaleidoRotation(1, 0, 0.25, 'smooth'), 'al golpe turns fast early in the beat');
});

test('Pantalla is Flash, Caleidoscopio and VHS / CRT; Espejo H / V is gone', () => {
    assert.deepEqual(SCREEN_EFFECTS.map(e => [e.id, e.label]), [['flash', 'Flash'], ['kaleido', 'Caleidoscopio'], ['crt', 'VHS / CRT']]);
    assert.equal(screenEffectById('mirror'), undefined);
});

test('Caleidoscopio has Segmentos 3-12, Vueltas/compás and Giro, and no Modo', () => {
    const { params } = screenEffectById('kaleido');
    assert.deepEqual(params.map(p => p.label), ['Segmentos', 'Vueltas/compás', 'Giro']);
    const segments = params.find(p => p.key === 'segments');
    assert.deepEqual([segments.min, segments.max, segments.decimals], [3, 12, 0]);
    const fragment = SOURCE.match(/const KALEIDO_FRAGMENT = `([^`]*)`/)[1];
    assert.ok(!/uMode|uScreen\.[xy] - pixel\.[xy]/.test(fragment), 'the Espejo H / V shader branches are gone');
});

test('selecting a screen effect turns off the one that was on; selecting it again turns it off', () => {
    const list = [];
    toggleScreenEffect(list, 'flash');
    toggleScreenEffect(list, 'kaleido');
    assert.deepEqual(list.map(e => e.id), ['kaleido']);
    toggleScreenEffect(list, 'crt');
    assert.deepEqual(list.map(e => e.id), ['crt']);
    toggleScreenEffect(list, 'crt');
    assert.deepEqual(list, []);
    assert.throws(() => toggleScreenEffect(list, 'nope'));
});

function screenApp() {
    const app = new StreamLightApp();
    app.applied = 0;
    app.columnManager = { screenLayer: { apply: () => { app.applied++; } } };
    resetScreenStack(CONFIG.screenEffects);
    return app;
}

test('key 8 does nothing before any screen effect was selected', () => {
    const app = screenApp();
    resolveShortcut(KEY_8)(app);
    assert.deepEqual(CONFIG.screenEffects, []);
});

test('key 8 turns the last selected screen effect off and back on with its params', () => {
    const app = screenApp();
    app.toggleScreenEffect('flash');
    app.toggleScreenEffect('kaleido');
    CONFIG.screenEffects[0].params.segments = 9;
    resolveShortcut(KEY_8)(app);
    assert.deepEqual(CONFIG.screenEffects, []);
    resolveShortcut(KEY_8)(app);
    assert.deepEqual(CONFIG.screenEffects.map(e => [e.id, e.params.segments]), [['kaleido', 9]]);
    app.toggleScreenEffect('kaleido');
    resolveShortcut(KEY_8)(app);
    assert.deepEqual(CONFIG.screenEffects.map(e => e.id), ['kaleido'], 'a button that turned it off still names it');
});

test('key 8 turns off an effect a preset loaded, and Shift, Ctrl or Alt+8 stay unbound', () => {
    const app = screenApp();
    toggleScreenEffect(CONFIG.screenEffects, 'crt');
    resolveShortcut(KEY_8)(app);
    assert.deepEqual(CONFIG.screenEffects, []);
    resolveShortcut(KEY_8)(app);
    assert.deepEqual(CONFIG.screenEffects.map(e => e.id), ['crt']);
    for (const modifier of [{ shiftKey: true, key: '(' }, { ctrlKey: true }, { altKey: true }]) {
        assert.equal(resolveShortcut({ ...KEY_8, ...modifier }), null);
    }
});

test('restoring drops unknown and repeated effects, checks params and treats non-lists as none', () => {
    const restored = restoreScreenStack([
        { id: 'nope', params: {} },
        { id: 'flash', params: { mode: 'negative', rate: 3, duration: 9 } },
        { id: 'flash', params: { mode: 'black' } },
    ]);
    const { defaults, params } = screenEffectById('flash');
    const maxDuration = params.find(p => p.key === 'duration').max;
    assert.deepEqual(restored, [{ id: 'flash', params: { mode: 'negative', rate: defaults.rate, duration: maxDuration } }]);
    assert.deepEqual(restoreScreenStack(undefined), []);
    assert.deepEqual(restoreScreenStack({ flash: true }), []);
});

test('a preset saves the Pantalla effect and loads it back into the same list', () => {
    const list = CONFIG.screenEffects;
    resetScreenStack(list);
    toggleScreenEffect(list, 'flash');
    list[0].params = { ...list[0].params, ...{ mode: 'negative', rate: 4, duration: 0.5 } };
    const saved = structuredClone(list);
    savePreset('round-trip', app);
    resetScreenStack(list);
    assert.equal(loadPreset('round-trip', app), true);
    assert.equal(CONFIG.screenEffects, list, 'the screen layer holds this array; it must not be replaced');
    assert.deepEqual(list, saved);
});

test('a preset saved with the removed Estelas loads without it', () => {
    resetScreenStack(CONFIG.screenEffects);
    const screenEffects = [
        { id: 'trails', params: { persistence: 0.8, sync: 'fixed' } },
        { id: 'kaleido', params: { ...screenEffectById('kaleido').defaults } },
    ];
    storage.set('streamlight-preset-with-trails', JSON.stringify({ colors: { ...CONFIG.colors }, screenEffects }));
    assert.equal(loadPreset('with-trails', app), true);
    assert.deepEqual(CONFIG.screenEffects.map(e => e.id), ['kaleido']);
});

test('a preset saved with several screen effects loads only the first in button order', () => {
    resetScreenStack(CONFIG.screenEffects);
    const screenEffects = ['crt', 'kaleido', 'flash'].map(id => ({ id, params: { ...screenEffectById(id).defaults } }));
    storage.set('streamlight-preset-several', JSON.stringify({ colors: { ...CONFIG.colors }, screenEffects }));
    assert.equal(loadPreset('several', app), true);
    assert.deepEqual(CONFIG.screenEffects.map(e => e.id), ['flash']);
});

test('a preset with Espejo in Caleido mode loads Caleidoscopio with its params; Espejo H or V loads none', () => {
    const espejo = mode => [{ id: 'mirror', params: { mode, segments: 8, spin: 0.4, sync: 'beat' } }];
    for (const [mode, expected] of [['kaleido', [{ id: 'kaleido', params: { segments: 8, spin: 0.4, sync: 'beat' } }]],
        ['horizontal', []], ['vertical', []]]) {
        toggleScreenEffect(CONFIG.screenEffects, 'flash');
        storage.set('streamlight-preset-espejo', JSON.stringify({ colors: { ...CONFIG.colors }, screenEffects: espejo(mode) }));
        assert.equal(loadPreset('espejo', app), true, mode);
        assert.deepEqual(CONFIG.screenEffects, expected, mode);
        resetScreenStack(CONFIG.screenEffects);
    }
});

test('a preset from before Pantalla loads with no screen effect on', () => {
    resetScreenStack(CONFIG.screenEffects);
    toggleScreenEffect(CONFIG.screenEffects, 'flash');
    storage.set('streamlight-preset-old', JSON.stringify({ colors: { ...CONFIG.colors } }));
    assert.equal(loadPreset('old', app), true);
    assert.deepEqual(CONFIG.screenEffects, []);
});
