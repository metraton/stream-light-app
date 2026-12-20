// One golpe per layer beside the BPM: color, movement and glow each step at
// their own, moods set all three, Escape returns them to 1 golpe.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDom } from './helpers/fake-dom.mjs';
import { StreamLightApp } from '../js/app.js';
import { GOLPES, GOLPE_LABELS, DEFAULT_GOLPE } from '../js/tempo.js';
import { MOODS, MOOD_QUICK } from '../js/mood-map.js';
import { EFFECTS } from '../js/effects.js';
import { GLOW_SEQUENCES } from '../js/glow-sequences.js';
import * as sequencerModule from '../js/color-sequencer.js';
import { resolveShortcut } from '../js/shortcuts.js';
import { createNowPlaying } from '../js/panel/layer-controls.js';
import { createTempoControls } from '../js/panel/tempo-controls.js';

const EPS = 1e-9;
const realNow = performance.now;
let clockMs = 0;

beforeEach(() => {
    clockMs = 5000;
    performance.now = () => clockMs;
});

afterEach(() => {
    performance.now = realNow;
});

function stageApp() {
    const app = new StreamLightApp();
    app.columnManager = { resetOffsets() {}, setAllGlow() {} };
    return app;
}

function press(app, key, code, shiftKey = false) {
    resolveShortcut({ key, code, shiftKey, ctrlKey: false, altKey: false })(app);
}

const beatMs = app => 60000 / app.sequencer.bpm;
const near = (actual, expected, message) => assert.ok(Math.abs(actual - expected) < EPS, `${message}: ${actual} != ${expected}`);
const ALL_ONE = { color: 1, movement: 1, glow: 1 };

function golpesPerBeat(app) {
    const per = engine => engine.active.phase.rate / (engine.active.def.stepsPerGolpe ?? 1);
    return { color: app.sequencer.phase.rate, movement: per(app.effectEngine), glow: per(app.glowEngine) };
}

test('the golpe buttons run 4 golpes to 1/4 golpe and every layer starts on 1 golpe', () => {
    assert.deepEqual(GOLPES.map(g => GOLPE_LABELS.get(g)), ['4 golpes', '2 golpes', '1 golpe', '1/2 golpe', '1/4 golpe']);
    assert.equal(DEFAULT_GOLPE, 1);
    assert.deepEqual(stageApp().golpes, ALL_ONE);
});

test('each layer steps at its own golpe: Color 2 golpes and Movimiento 1/2 golpe give 0.5, 2 and 1 per beat', () => {
    const app = stageApp();
    press(app, 'w', 'KeyW');
    press(app, 's', 'KeyS');
    press(app, 'v', 'KeyV');
    app.setGolpe('color', 0.5);
    app.setGolpe('movement', 2);
    press(app, '1', 'Digit1');
    assert.deepEqual(app.golpes, { color: 0.5, movement: 2, glow: 1 });
    assert.deepEqual(golpesPerBeat(app), { color: 0.5, movement: 2, glow: 1 });
    const pressMs = clockMs;
    for (const beats of [0, 0.25, 1, 3.5]) {
        clockMs = pressMs + beats * beatMs(app);
        const beat = app.sequencer.beatAt(clockMs);
        near(app.sequencer.phase.stepAt(beat), beats * 0.5, `color ${beats} beats in`);
        near(app.effectEngine.active.phase.stepAt(beat), beats * 2, `movement ${beats} beats in`);
        near(app.glowEngine.active.phase.stepAt(beat), beats * 1, `glow ${beats} beats in`);
    }
    clockMs = pressMs + 2.01 * beatMs(app);
    app.sequencer.update(clockMs);
    assert.equal(app.sequencer.currentStep, 1, 'one chase frame after two beats at 2 golpes');
});

test('a golpe change moves only its layer, keeping every step and the beat grid', () => {
    for (const layer of ['color', 'movement', 'glow']) {
        clockMs = 5000;
        const app = stageApp();
        press(app, 'e', 'KeyE');
        press(app, 'd', 'KeyD');
        press(app, 'x', 'KeyX');
        press(app, '2', 'Digit2');
        clockMs += 2.3 * beatMs(app);
        const beat = app.sequencer.beatAt(clockMs);
        const phases = () => [app.sequencer.phase, app.effectEngine.active.phase, app.glowEngine.active.phase];
        const before = phases().map(p => Math.floor(p.stepAt(beat)));
        const rates = phases().map(p => p.rate);
        app.setGolpe(layer, 4);
        assert.deepEqual(phases().map(p => Math.floor(p.stepAt(beat))), before, layer);
        for (const p of phases()) assert.ok(Number.isInteger(p.offset), `${layer}: steps start on grid lines`);
        const changed = phases().map((p, i) => p.rate !== rates[i]);
        assert.deepEqual(changed, ['color', 'movement', 'glow'].map(l => l === layer), `${layer} alone changes`);
    }
});

test('a movement or glow pressed after a golpe change plays at its layer golpe', () => {
    const app = stageApp();
    app.setGolpe('movement', 0.5);
    app.setGolpe('glow', 4);
    press(app, 'h', 'KeyH');
    press(app, 'b', 'KeyB');
    assert.equal(app.effectEngine.active.phase.rate, 0.5, 'shake');
    assert.equal(app.glowEngine.active.phase.rate, 4 * GLOW_SEQUENCES.pulse.stepsPerGolpe, 'pulse');
    assert.equal(app.sequencer.phase.rate, 1, 'color untouched');
});

test('every mood sets the three golpes and never the BPM; a cue waits for the commit', () => {
    const expected = {
        calm: { color: 0.25, movement: 0.5, glow: 1 },
        groove: { color: 0.5, movement: 4, glow: 0.5 },
        build: { color: 1, movement: 1, glow: 2 },
        tension: { color: 1, movement: 1, glow: 4 },
        peak: { color: 1, movement: 1, glow: 1 },
        mystic: { color: 0.25, movement: 1, glow: 1 },
    };
    for (const { key, mood } of MOOD_QUICK) {
        assert.deepEqual(MOODS[mood].golpes, expected[mood], mood);
        const app = stageApp();
        app.sequencer.setBPM(97);
        app.setGolpe('glow', 0.25);
        press(app, key.toUpperCase(), `Key${key.toUpperCase()}`, true);
        assert.deepEqual(app.golpes, expected[mood], `Shift+${key}`);
        assert.deepEqual(golpesPerBeat(app), expected[mood], `Shift+${key} plays it`);
        assert.equal(app.sequencer.bpm, 97, `Shift+${key} keeps the BPM`);
    }
    const app = stageApp();
    press(app, 'Backspace', 'Backspace');
    press(app, 'B', 'KeyB', true);
    assert.deepEqual(app.golpes, ALL_ONE, 'staged');
    press(app, ' ', 'Space');
    assert.deepEqual(app.golpes, expected.peak, 'committed');
});

test('a manual golpe holds through patterns, movements, glows and cues until a mood; a cue brings it back, Escape sets 1', () => {
    const app = stageApp();
    press(app, 'X', 'KeyX', true);
    app.setGolpe('color', 0.25);
    press(app, 't', 'KeyT');
    press(app, 'd', 'KeyD');
    press(app, 'c', 'KeyC');
    press(app, 'Backspace', 'Backspace');
    press(app, '3', 'Digit3');
    press(app, ' ', 'Space');
    assert.deepEqual(app.golpes, { color: 0.25, movement: 4, glow: 0.5 }, 'held');
    press(app, 'Z', 'KeyZ', true);
    assert.deepEqual(app.golpes, MOODS.calm.golpes, 'another mood replaces it');
    app.setGolpe('movement', 4);
    app.sequencer.setBPM(140);
    press(app, 'Escape', 'Escape');
    assert.deepEqual(app.golpes, ALL_ONE, 'Escape returns all three to 1 golpe');
    assert.equal(app.sequencer.bpm, 140, 'Escape keeps the BPM');
    press(app, 'Backspace', 'Backspace');
    press(app, ' ', 'Space');
    const lastManual = { ...MOODS.calm.golpes, movement: 4 };
    assert.deepEqual(app.golpes, lastManual, 'a cue returns to the golpes of the last manual change');
    assert.deepEqual(golpesPerBeat(app), lastManual);
    app.resetToFactory();
    press(app, 'Backspace', 'Backspace');
    press(app, ' ', 'Space');
    assert.deepEqual(app.golpes, ALL_ONE, 'after Reset to Defaults a cue starts from 1 golpe');
});

test('no pattern or effect carries a rate of its own, and moods carry golpes, not rates', () => {
    assert.equal(sequencerModule.PATTERN_RATES, undefined);
    for (const [name, def] of [...Object.entries(EFFECTS), ...Object.entries(GLOW_SEQUENCES)]) {
        assert.equal('rate' in def, false, `${name}`);
    }
    for (const [name, mood] of Object.entries(MOODS)) {
        assert.equal('rates' in mood, false, name);
        for (const golpe of Object.values(mood.golpes)) assert.ok(GOLPES.includes(golpe), `${name}: ${golpe} is a button`);
    }
});

test('1 golpe is one flash for pulse and strobe, one breath for breathe, one punch for zoom, one step for the rest', () => {
    const app = stageApp();
    for (const golpe of [1, 4]) {
        app.setGolpe('movement', golpe);
        app.setGolpe('glow', golpe);
        for (const mode of ['pulse', 'strobe']) {
            app.setGlowMode(mode);
            for (const n of [3, 4, 9]) {
                assert.deepEqual(app.glowEngine.compute(5, n / golpe).intensity, [1, 1, 1, 1, 1], `${mode} flashes on golpe ${n}`);
            }
            assert.deepEqual(app.glowEngine.compute(5, 3.5 / golpe).intensity, [0, 0, 0, 0, 0], `${mode} dark mid-golpe`);
        }
        app.setGlowMode('breathe');
        const low = app.glowEngine.compute(5, 2 / golpe).intensity;
        near(low[0], 0.15, 'breathe low on the golpe');
        near(app.glowEngine.compute(5, 2.5 / golpe).intensity[0], 1, 'breathe peaks mid-golpe');
        for (const name of ['expand', 'broken', 'equalizer', 'shake', 'wave']) {
            app.playMovement(name);
            assert.equal(app.effectEngine.active.phase.rate, golpe, `${name} one step per golpe`);
        }
        app.playMovement('zoomPulse');
        assert.equal(app.effectEngine.active.phase.rate, 2 * golpe, 'zoom: a punch and a rest per golpe');
        for (const name of ['sweep', 'alternate']) {
            app.setGlowMode(name);
            assert.equal(app.glowEngine.active.phase.rate, golpe, `${name} one step per golpe`);
        }
    }
});

test('presets and moods with stored rates load without error and play at the layer golpes', () => {
    const app = stageApp();
    app.setGolpe('movement', 2);
    app.playMovement('expand');
    app.importTweaks({
        movement: { expand: { rate: 4, easing: 'step', intensity: 1.2 } },
        glow: { pulse: { rate: 0.25 } },
        color: { chase: 4 },
    });
    assert.deepEqual(app.tweaks, { movement: { expand: { easing: 'step', intensity: 1.2 } }, glow: {} });
    assert.equal(app.effectEngine.active.phase.rate, 2);
    assert.equal('color' in app.exportTweaks(), false);
    app.applyMood({ ...MOODS.tension, rates: { color: 4, movement: 0.25, glow: 4 } }, 'tension');
    assert.deepEqual(app.golpes, MOODS.tension.golpes);
});

test('three golpe rows, Color, Movimiento and Glow, sit right under the BPM with 1 golpe lit; a click retimes only its layer', () => {
    const document = installFakeDom();
    const app = stageApp();
    const section = document.createElement('div');
    const refresh = createTempoControls(section, app);
    app.refreshPanel = refresh;
    assert.ok(section.children[0].classList.contains('bpm-row'), 'BPM first');
    const rows = section.children.slice(1);
    assert.equal(rows.length, 3, 'one row per layer and no global golpe row');
    assert.ok(rows.every(row => row.classList.contains('golpe-row')));
    assert.deepEqual(rows.map(row => row.children[0].textContent), ['Color', 'Movimiento', 'Glow']);
    const buttons = row => row.querySelector('.btn-grid').children;
    for (const row of rows) {
        assert.deepEqual(buttons(row).map(btn => btn.textContent), ['4 golpes', '2 golpes', '1 golpe', '1/2 golpe', '1/4 golpe']);
    }
    const active = () => rows.map(row => buttons(row).filter(btn => btn.classList.contains('is-active')).map(btn => btn.textContent)[0]);
    assert.deepEqual(active(), ['1 golpe', '1 golpe', '1 golpe']);
    press(app, 's', 'KeyS');
    buttons(rows[1])[4].click();
    assert.equal(app.effectEngine.active.phase.rate, 4);
    assert.deepEqual(app.golpes, { color: 1, movement: 4, glow: 1 });
    assert.deepEqual(active(), ['1 golpe', '1/4 golpe', '1 golpe']);
    press(app, 'C', 'KeyC', true);
    refresh();
    assert.deepEqual(active(), ['1 golpe', '1 golpe', '1/2 golpe'], 'Build lights its golpes');
});

test('Sonando ahora names each layer with no rate row; movement and glow keep their easing row', () => {
    const document = installFakeDom();
    const app = stageApp();
    const section = document.createElement('div');
    createNowPlaying(section, app);
    const groups = section.querySelectorAll('.layer-group');
    assert.equal(groups.length, 3);
    const rowLabels = groups.map(g => g.querySelectorAll('.btn-grid').map(row => row.children.map(b => b.textContent)));
    assert.deepEqual(rowLabels[0], [], 'color has no buttons');
    for (const rows of rowLabels.slice(1)) {
        assert.equal(rows.length, 1);
        assert.deepEqual(rows[0], ['Suave', 'Pulsada', 'Pulsada fuerte', 'Corte', 'Destello']);
    }
    assert.equal(section.textContent.includes('golpe'), false);
});
