// Checks the GPU-free parts of the effect registry: the curves the shaders
// mirror, the beat helpers, every custom fragment's precision line, and every
// effect's defaults against its own panel controls.
// Run: node --test tests/test_effects_registry.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
    EFFECTS, effectById, ASCII_RAMPS, CUSTOM_RAMP_LENGTH, normalizeCustomRamp, asciiGlyphs, cellBrightness,
    rainDrop, rainTrail, asciiLevel, glyphIndex, xrayNegative,
    beatEnvelope, runsOnBeat, THERMAL_STOPS, thermalColor, posterize,
} from '../js/effects-registry.js';
import { restoreEffect, presetEffect } from '../js/effect-choice.js';
import { SCREEN_EFFECTS } from '../js/screen-effects.js';

const REGISTRY_SOURCE = readFileSync(new URL('../js/effects-registry.js', import.meta.url), 'utf8');

test('every custom fragment shader declares highp float first, after an optional #version line', () => {
    const fragments = [...REGISTRY_SOURCE.matchAll(/const (\w+_FRAGMENT) = `([^`]*)`/g)];
    assert.deepEqual(fragments.map(([, name]) => name).sort(),
        ['ASCII_FRAGMENT', 'NEON_FRAGMENT', 'POSTERIZE_FRAGMENT', 'THERMAL_FRAGMENT', 'XRAY_FRAGMENT']);
    for (const [, name, source] of fragments) {
        const body = source.replace(/^#version[^\n]*\n/, '');
        assert.ok(body.startsWith('precision highp float;'), `${name} does not open with precision highp float;`);
    }
});

test('every tone, color or tint choice that offers the column color defaults to it', () => {
    const columnChoices = [...EFFECTS, ...SCREEN_EFFECTS].flatMap(effect => effect.params
        .filter(param => param.options?.some(option => option.value === 'column' || option.value === 'color'))
        .map(param => [`${effect.id}.${param.key}`, effect.defaults[param.key]]));
    assert.deepEqual(Object.fromEntries(columnChoices), {
        'ascii.color': 'column', 'xray.tint': 'column', 'halftone.tone': 'color', 'neon.color': 'column',
    });
});

test('the beat envelope spikes to 1 on the beat and decays monotonically to 0 by the next', () => {
    assert.equal(beatEnvelope(0), 1);
    assert.equal(beatEnvelope(1), 0);
    let previous = 2;
    for (let phase = 0; phase <= 1; phase += 0.05) {
        const value = beatEnvelope(phase);
        assert.ok(value <= previous && value >= 0);
        previous = value;
    }
    assert.ok(beatEnvelope(0.25) < 0.5, 'decay too slow to read as a hit');
    assert.equal(beatEnvelope(-0.1), 1);
    assert.equal(beatEnvelope(1.3), 0);
});

test('only an effect with tick() and a non-fixed sync, or its own animation on, runs on the beat', () => {
    const split = effectById('rgbsplit');
    assert.equal(runsOnBeat(split, split.defaults), false);
    assert.equal(runsOnBeat(split, { ...split.defaults, sync: 'beat' }), true);
    const ascii = effectById('ascii');
    assert.equal(runsOnBeat(ascii, { ...ascii.defaults, sync: 'beat' }), false);
    assert.equal(runsOnBeat(ascii, ascii.defaults), false, 'Quieto costs nothing per frame');
    assert.equal(runsOnBeat(ascii, { ...ascii.defaults, motion: 'rain' }), true);
    for (const effect of EFFECTS) {
        const sync = effect.params.find(p => p.key === 'sync');
        assert.equal(Boolean(effect.tick), Boolean(sync || effect.animates),
            `${effect.id}: tick() goes with a sync option or an animates() predicate`);
        if (sync) assert.equal(effect.defaults.sync, 'fixed', `${effect.id} must default to Fijo`);
    }
});

test('Pixelado and Glitch are removed, and an old stack still holding them loads without them', () => {
    assert.equal(effectById('pixelate'), undefined);
    assert.equal(effectById('glitch'), undefined);
    const effectStack = {
        global: [{ id: 'pixelate', params: { size: 10, sync: 'bar' } }],
        slots: [[{ id: 'glitch', params: { slices: 8 } }], [{ id: 'glitch', params: {} }, { id: 'thermal', params: { mix: 0.5 } }]],
    };
    assert.deepEqual(presetEffect({ effectStack }), { id: 'thermal', params: { mix: 0.5 } });
});

const near = (actual, expected) => actual.every((v, i) => Math.abs(v - expected[i]) < 1e-9);

test('the thermal ramp runs black, blue, magenta, red, yellow, white at evenly spaced luminance', () => {
    assert.deepEqual(THERMAL_STOPS, [[0, 0, 0], [0, 0, 1], [1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 1, 1]]);
    const segments = THERMAL_STOPS.length - 1;
    THERMAL_STOPS.forEach((stop, i) => assert.ok(near(thermalColor(i / segments), stop), `stop ${i}`));
});

test('the thermal ramp blends linearly between stops and clamps luminance outside 0-1', () => {
    assert.ok(near(thermalColor(0.3), [0.5, 0, 1]), 'halfway blue to magenta');
    assert.ok(near(thermalColor(0.7), [1, 0.5, 0]), 'halfway red to yellow');
    assert.ok(near(thermalColor(-0.5), [0, 0, 0]));
    assert.ok(near(thermalColor(1.5), [1, 1, 1]));
});

test('posterize snaps 0-1 onto exactly `levels` values and keeps black and white', () => {
    for (let levels = 2; levels <= 8; levels++) {
        const seen = new Set();
        for (let value = 0; value <= 1; value += 0.001) seen.add(posterize(value, levels));
        assert.equal(seen.size, levels, `levels ${levels}`);
        assert.equal(posterize(0, levels), 0);
        assert.equal(posterize(1, levels), 1);
    }
    assert.equal(posterize(0.49, 2), 0);
    assert.equal(posterize(0.51, 2), 1);
    assert.equal(posterize(-1, 4), 0);
    assert.equal(posterize(2, 4), 1);
});

test('Posterizado levels run 2-8 and Contorno neón offers Color de columna or Blanco', () => {
    const levels = effectById('posterize').params.find(p => p.key === 'levels');
    assert.deepEqual([levels.min, levels.max, levels.decimals], [2, 8, 0]);
    const color = effectById('neon').params.find(p => p.key === 'color');
    assert.deepEqual(color.options.map(o => o.value), ['column', 'white']);
});

const ASCII = effectById('ascii').defaults;
const GLYPHS = asciiGlyphs(ASCII).length;
const DEFAULT_GAIN = ASCII.gain;
const XRAY = effectById('xray').defaults;

test('at exposure and contrast 1 the X-ray negative is the plain inverse', () => {
    for (const value of [0, 0.2, 0.5, 0.9, 1]) assert.ok(Math.abs(xrayNegative(value, 1, 1) - (1 - value)) < 1e-12);
});

test('the X-ray negative falls monotonically and stays within 0-1', () => {
    let previous = 2;
    for (let value = -0.2; value <= 1.2; value += 0.01) {
        const tone = xrayNegative(value, XRAY.exposure, XRAY.contrast);
        assert.ok(tone <= previous && tone >= 0 && tone <= 1);
        previous = tone;
    }
});

test('at the defaults a dark room inverts across the full tonal range, not to a pale frame', () => {
    // Webcam luma in a dim room sits around 0.05-0.35; a plain inverse maps it to 0.65-0.95.
    assert.ok(xrayNegative(0.05, XRAY.exposure, XRAY.contrast) > 0.85);
    assert.ok(xrayNegative(0.35, XRAY.exposure, XRAY.contrast) < 0.1);
    assert.ok(xrayNegative(0.2, XRAY.exposure, XRAY.contrast) < 1 - 0.2);
});

test('Rayos X offers Ninguno, Cian and Color de columna tints and defaults to the column tint with no edge glow', () => {
    const tint = effectById('xray').params.find(p => p.key === 'tint');
    assert.deepEqual(tint.options.map(o => o.value), ['none', 'cyan', 'column']);
    assert.equal(XRAY.tint, 'column');
    assert.equal(XRAY.edge, 0);
});

test('a Rayos X entry saved before exposure and contrast existed restores with their defaults', () => {
    const entry = restoreEffect({ id: 'xray', params: { edge: 1.2, tint: 'cyan' } });
    assert.deepEqual(entry.params, { exposure: XRAY.exposure, contrast: XRAY.contrast, edge: 1.2, tint: 'cyan' });
});

test('every built-in ramp runs from an empty cell to distinct denser glyphs', () => {
    assert.deepEqual(ASCII_RAMPS.map(r => [r.label, r.glyphs]), [
        ['Clásico', ' .:-=+*#%@'], ['Bloques', ' ░▒▓█'], ['Binario', ' 01'], ['Puntos', ' ·•●'],
    ]);
    for (const { glyphs } of ASCII_RAMPS) {
        assert.equal(glyphs[0], ' ');
        assert.equal(new Set(glyphs).size, [...glyphs].length);
    }
});

const glyphUnderTint = (value, tint, glyphs, gain = DEFAULT_GAIN) =>
    glyphs[glyphIndex(asciiLevel(cellBrightness(tint.map(c => c * value)), gain), glyphs.length)];

test('every glyph of every ramp is reached across the brightness range, whatever the column color', () => {
    const tints = { white: [1, 1, 1], red: [1, 0, 0], blue: [0x55 / 255, 0xaa / 255, 1], purple: [1, 0, 1] };
    const custom = { ...ASCII, ramp: 'custom', customRamp: ' -+xX#' };
    for (const params of [...ASCII_RAMPS.map(r => ({ ...ASCII, ramp: r.value })), custom]) {
        const glyphs = asciiGlyphs(params);
        for (const [name, tint] of Object.entries(tints)) {
            const seen = new Set();
            for (let step = 0; step <= 1000; step++) seen.add(glyphUnderTint(step / 1000, tint, glyphs));
            assert.deepEqual([...seen], glyphs, `${params.ramp} under ${name}`);
        }
    }
});

test('a red column used to reach only the first glyphs: the regression the brightness fixes', () => {
    const glyphs = asciiGlyphs(ASCII);
    const lumaOfRed = value => 0.299 * value;
    const oldReach = new Set();
    for (let step = 0; step <= 100; step++) {
        oldReach.add(glyphIndex(asciiLevel(lumaOfRed(step / 100), DEFAULT_GAIN), glyphs.length));
    }
    assert.ok(oldReach.size <= glyphs.length / 2, `weighted luma reached ${oldReach.size} glyphs`);
    assert.equal(glyphUnderTint(1, [1, 0, 0], glyphs), glyphs.at(-1));
});

test('cell brightness is the strongest channel, clamped to 0-1', () => {
    assert.equal(cellBrightness([0.2, 0.7, 0.1]), 0.7);
    assert.equal(cellBrightness([0, 0, 0]), 0);
    assert.equal(cellBrightness([1.3, 0, 0]), 1);
});

test('a typed ramp keeps 2-16 distinct printable characters, dark to light, and a short one draws Clásico', () => {
    assert.deepEqual(CUSTOM_RAMP_LENGTH, { min: 2, max: 16 });
    assert.equal(normalizeCustomRamp(' .oO@'), ' .oO@');
    assert.equal(normalizeCustomRamp('aabbc'), 'abc', 'repeats dropped');
    assert.equal(normalizeCustomRamp('a\tb\nc'), 'abc', 'control characters dropped');
    assert.equal([...normalizeCustomRamp('abcdefghijklmnopqrstuvwxyz')].length, 16);
    assert.equal(normalizeCustomRamp('x'), null);
    assert.equal(normalizeCustomRamp('xxx'), null);
    assert.equal(normalizeCustomRamp(42), null);
    assert.deepEqual(asciiGlyphs({ ramp: 'custom', customRamp: 'x' }), [...ASCII_RAMPS[0].glyphs]);
    assert.deepEqual(asciiGlyphs({ ramp: 'custom', customRamp: ' ░█' }), [' ', '░', '█']);
});

test('Lluvia: each cell column falls at its own speed in rows per beat, brightest at the head', () => {
    const speeds = new Set();
    for (let column = 0; column < 20; column++) {
        const at0 = rainDrop(column, 0);
        const at1 = rainDrop(column, 1);
        const speed = at1.head - at0.head;
        assert.ok(speed >= 3 && speed <= 9, `column ${column} speed ${speed}`);
        speeds.add(speed.toFixed(3));
        const headRow = Math.floor(at0.head);
        assert.ok(rainTrail(headRow, at0) > 0.85, 'the head is lit');
        assert.ok(rainTrail(headRow - 3, at0) < rainTrail(headRow - 1, at0), 'the tail fades upward');
        assert.equal(rainTrail(headRow + 1, at0), 0, 'nothing below the head');
    }
    assert.ok(speeds.size >= 15, 'columns fall at varied speeds');
});

test('the gain curve keeps black and white fixed and is the identity at gain 1', () => {
    for (const gain of [1, DEFAULT_GAIN, 6]) {
        assert.equal(asciiLevel(0, gain), 0);
        assert.equal(asciiLevel(1, gain), 1);
    }
    for (const luma of [0.1, 0.37, 0.8]) assert.ok(Math.abs(asciiLevel(luma, 1) - luma) < 1e-12);
});

test('the gain curve is monotonic and clamps luminance outside 0-1', () => {
    let previous = -1;
    for (let luma = 0; luma <= 1; luma += 0.01) {
        const level = asciiLevel(luma, DEFAULT_GAIN);
        assert.ok(level >= previous);
        previous = level;
    }
    assert.equal(asciiLevel(-0.2, DEFAULT_GAIN), 0);
    assert.equal(asciiLevel(1.4, DEFAULT_GAIN), 1);
});

test('at the default gain a dark room spans the ramp instead of collapsing onto dots', () => {
    // Webcam luma in a dim room sits around 0.05-0.35.
    const used = new Set();
    for (let luma = 0.05; luma <= 0.35; luma += 0.01) used.add(glyphIndex(asciiLevel(luma, DEFAULT_GAIN), GLYPHS));
    assert.ok(used.size >= GLYPHS / 2, `only ${used.size} glyphs used`);
    assert.ok(glyphIndex(asciiLevel(0.35, DEFAULT_GAIN), GLYPHS) > glyphIndex(0.35, GLYPHS));
});

test('every glyph is reachable and full white picks the densest one', () => {
    for (let i = 0; i < GLYPHS; i++) assert.equal(glyphIndex((i + 0.5) / GLYPHS, GLYPHS), i);
    assert.equal(glyphIndex(0, GLYPHS), 0);
    assert.equal(glyphIndex(1, GLYPHS), GLYPHS - 1);
});

test('every effect default lies within its slider range or among its options', () => {
    for (const effect of EFFECTS) {
        for (const param of effect.params) {
            const value = effect.defaults[param.key];
            if (param.options) {
                assert.ok(param.options.some(option => option.value === value), `${effect.id}.${param.key}`);
            } else if (param.text) {
                assert.equal(typeof value, 'string', `${effect.id}.${param.key}`);
            } else {
                assert.ok(value >= param.min && value <= param.max, `${effect.id}.${param.key}=${value}`);
            }
        }
        assert.deepEqual(Object.keys(effect.defaults).sort(), effect.params.map(p => p.key).sort());
    }
});

test('ASCII offers Color de columna, Blanco and Original colors', () => {
    const color = effectById('ascii').params.find(p => p.key === 'color');
    assert.deepEqual(color.options.map(o => o.value), ['column', 'white', 'original']);
});

test('the ASCII factory defaults: Celda 10, Contraste 1.8, Fondo 1, Color de columna, Clásico, Quieto', () => {
    assert.deepEqual(ASCII, {
        size: 10, gain: 1.8, dim: 1, color: 'column', ramp: 'classic', customRamp: '', motion: 'still',
    });
    const options = key => effectById('ascii').params.find(p => p.key === key).options.map(o => o.label);
    assert.deepEqual(options('ramp'), ['Clásico', 'Bloques', 'Binario', 'Puntos', 'Propios']);
    assert.deepEqual(options('motion'), ['Quieto', 'Lluvia']);
});

test('an ASCII entry saved before gain, dim, Caracteres and Movimiento existed restores with their defaults', () => {
    const entry = restoreEffect({ id: 'ascii', params: { size: 14, gain: 3, color: 'white' } });
    assert.deepEqual(entry.params, { ...ASCII, size: 14, gain: 3, color: 'white' });
});

test('an ASCII entry keeps its saved ramp, typed glyphs and motion, and drops what no longer fits', () => {
    const saved = { size: 8, gain: 2, dim: 0.5, color: 'original', ramp: 'custom', customRamp: ' -+#', motion: 'rain' };
    assert.deepEqual(restoreEffect({ id: 'ascii', params: saved }).params, saved);
    const odd = restoreEffect({ id: 'ascii', params: { ramp: 'emoji', customRamp: 'x', motion: 'fly' } }).params;
    assert.deepEqual([odd.ramp, odd.customRamp, odd.motion], [ASCII.ramp, ASCII.customRamp, ASCII.motion]);
    assert.equal(restoreEffect({ id: 'ascii', params: { customRamp: 'aab\tc' } }).params.customRamp, 'abc');
});
