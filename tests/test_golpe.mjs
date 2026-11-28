// The one global golpe beside the BPM: every layer steps at it, nothing else
// carries a rate. Run: node --test tests/test_golpe.mjs
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDom } from './helpers/fake-dom.mjs';
import { StreamLightApp } from '../js/app.js';
import { GOLPES, GOLPE_LABELS, DEFAULT_GOLPE } from '../js/tempo.js';
import { MOODS } from '../js/mood-map.js';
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

test('the golpe buttons run 4 golpes to 1/4 golpe and the app starts on 1 golpe', () => {
    assert.deepEqual(GOLPES.map(g => GOLPE_LABELS.get(g)), ['4 golpes', '2 golpes', '1 golpe', '1/2 golpe', '1/4 golpe']);
    assert.equal(DEFAULT_GOLPE, 1);
    assert.equal(stageApp().golpe, 1);
});

test('one golpe steps color, movement and glow together: at 1/4 golpe each takes 4 steps per beat', () => {
    for (const golpe of GOLPES) {
        clockMs = 5000;
        const app = stageApp();
        press(app, 'w', 'KeyW');
        press(app, 's', 'KeyS');
        press(app, 'v', 'KeyV');
        app.setGolpe(golpe);
        press(app, '1', 'Digit1');
        assert.deepEqual([app.sequencer.pattern, app.currentMovement, app.currentGlowMode], ['chase', 'expand', 'alternate']);
        const pressMs = clockMs;
        const steps = () => {
            const beat = app.sequencer.beatAt(clockMs);
            return [app.sequencer.phase, app.effectEngine.active.phase, app.glowEngine.active.phase].map(p => p.stepAt(beat));
        };
        for (const beats of [0, 0.25, 1, 3.5]) {
            clockMs = pressMs + beats * beatMs(app);
            for (const step of steps()) near(step, beats * golpe, `golpe ${golpe}, ${beats} beats in`);
        }
        clockMs = pressMs + (1 + 0.01) * beatMs(app);
        app.sequencer.update(clockMs);
        assert.equal(app.sequencer.currentStep, golpe >= 1 ? golpe % 5 : 0, `chase frames after one beat at golpe ${golpe}`);
    }
});

test('a golpe change keeps every layer on its current step and on the beat grid', () => {
    const app = stageApp();
    press(app, 'e', 'KeyE');
    press(app, 'd', 'KeyD');
    press(app, 'x', 'KeyX');
    press(app, '2', 'Digit2');
    clockMs += 2.3 * beatMs(app);
    const beat = app.sequencer.beatAt(clockMs);
    const phases = () => [app.sequencer.phase, app.effectEngine.active.phase, app.glowEngine.active.phase];
    const before = phases().map(p => Math.floor(p.stepAt(beat)));
    app.setGolpe(4);
    assert.deepEqual(phases().map(p => Math.floor(p.stepAt(beat))), before);
    for (const p of phases()) assert.ok(Number.isInteger(p.offset), 'steps start on grid lines');
});

test('patterns, movements and glows pressed after a golpe change play at it; moods, Escape and a cue keep it', () => {
    const app = stageApp();
    app.setGolpe(0.5);
    press(app, 't', 'KeyT');
    press(app, 'h', 'KeyH');
    press(app, 'b', 'KeyB');
    assert.equal(app.sequencer.phase.rate, 0.5, 'fill');
    assert.equal(app.effectEngine.active.phase.rate, 0.5, 'shake');
    assert.equal(app.glowEngine.active.phase.rate, 0.5 * GLOW_SEQUENCES.pulse.stepsPerGolpe, 'pulse');
    for (const letter of ['Z', 'X', 'C', 'V', 'B', 'N']) {
        press(app, letter, `Key${letter}`, true);
        assert.equal(app.golpe, 0.5, `Shift+${letter}`);
        assert.equal(app.sequencer.phase.rate, 0.5, `Shift+${letter} color`);
        assert.equal(app.effectEngine.active.phase.rate, 0.5 * (EFFECTS[app.currentMovement].stepsPerGolpe ?? 1));
    }
    press(app, 'Backspace', 'Backspace');
    press(app, '3', 'Digit3');
    press(app, ' ', 'Space');
    assert.equal(app.golpe, 0.5, 'cue commit');
    press(app, 'Escape', 'Escape');
    assert.equal(app.golpe, 0.5, 'Escape');
    assert.equal(app.sequencer.phase.rate, 0.5);
});

test('no pattern, effect or mood carries a rate of its own any more', () => {
    assert.equal(sequencerModule.PATTERN_RATES, undefined);
    for (const [name, def] of [...Object.entries(EFFECTS), ...Object.entries(GLOW_SEQUENCES)]) {
        assert.equal('rate' in def, false, `${name}`);
    }
    for (const [name, mood] of Object.entries(MOODS)) assert.equal('rates' in mood, false, name);
});

test('1 golpe is one flash for pulse and strobe, one full cycle for breathe and wave, one step for the rest', () => {
    const app = stageApp();
    for (const golpe of [1, 4]) {
        app.setGolpe(golpe);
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
        app.playMovement('wave');
        const sample = beat => app.effectEngine.compute(5, 1, beat).offsetY;
        assert.deepEqual(sample(2 / golpe), sample(3 / golpe), 'wave repeats every golpe');
        assert.notDeepEqual(sample(2 / golpe), sample(2.125 / golpe), 'and moves inside it');
        for (const name of ['expand', 'broken', 'equalizer', 'shake', 'zoomPulse']) {
            app.playMovement(name);
            assert.equal(app.effectEngine.active.phase.rate, golpe, `${name} one step per golpe`);
        }
        for (const name of ['sweep', 'alternate']) {
            app.setGlowMode(name);
            assert.equal(app.glowEngine.active.phase.rate, golpe, `${name} one step per golpe`);
        }
    }
});

test('presets and moods with stored rates load without error and play at the golpe', () => {
    const app = stageApp();
    app.setGolpe(2);
    app.playMovement('expand');
    app.importTweaks({
        movement: { expand: { rate: 4, easing: 'step', intensity: 1.2 } },
        glow: { pulse: { rate: 0.25 } },
        color: { chase: 4 },
    });
    assert.deepEqual(app.tweaks, { movement: { expand: { easing: 'step', intensity: 1.2 } }, glow: {} });
    assert.equal(app.effectEngine.active.phase.rate, 2);
    assert.equal('color' in app.exportTweaks(), false);
    app.applyMood({ ...MOODS.tension, rates: { color: 4, movement: 4, glow: 4 } }, 'tension');
    assert.equal(app.sequencer.phase.rate, 2);
    assert.equal(app.effectEngine.active.phase.rate, 2);
});

test('the golpe row sits right under the BPM at the top, 1 golpe lit, and a click retimes every layer', () => {
    const document = installFakeDom();
    const app = stageApp();
    const section = document.createElement('div');
    const refresh = createTempoControls(section, app);
    app.refreshPanel = refresh;
    assert.ok(section.children[0].classList.contains('bpm-row'), 'BPM first');
    const golpeRow = section.children[1];
    assert.ok(golpeRow.classList.contains('golpe-row'), 'golpe right after the BPM');
    const labels = golpeRow.children.map(btn => btn.textContent);
    assert.deepEqual(labels, ['4 golpes', '2 golpes', '1 golpe', '1/2 golpe', '1/4 golpe']);
    const active = () => golpeRow.children.filter(btn => btn.classList.contains('is-active')).map(btn => btn.textContent);
    assert.deepEqual(active(), ['1 golpe']);
    press(app, 's', 'KeyS');
    golpeRow.children[4].click();
    assert.equal(app.golpe, 4);
    assert.equal(app.effectEngine.active.phase.rate, 4);
    assert.deepEqual(active(), ['1/4 golpe']);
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
