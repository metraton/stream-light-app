// Checks the GPU-free parts of the screen effects: every default against its
// own controls, every custom fragment's precision line, and the pure helpers the
// shaders and ticks rely on. Choosing one is test_effect_choice.mjs.
// Run: node --test tests/test_screen_effects.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
    SCREEN_EFFECTS, screenEffectById, flashEnvelope, foldAngle, kaleidoRotation,
} from '../js/screen-effects.js';
import { runsOnBeat } from '../js/effects-registry.js';

const SOURCE = readFileSync(new URL('../js/screen-effects.js', import.meta.url), 'utf8');
const TAU = 2 * Math.PI;
const close = (actual, expected) => Math.abs(actual - expected) < 1e-9;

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

test('the screen effects are Flash, Caleidoscopio and VHS / CRT; Espejo H / V is gone', () => {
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
