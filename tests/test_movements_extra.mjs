// Checks Golpe de zoom (key J) and the removed movements without a browser.
// Run: node --test tests/test_movements_extra.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EffectEngine } from '../js/effect-engine.js';
import { EFFECTS } from '../js/effects.js';

const COLUMN_COUNT = 5;
const close = (a, b, eps = 1e-9) => Math.abs(a - b) < eps;

/** An engine playing `name` from beat 0 with its defaults, overridden by `settings`. */
function playing(name, settings = {}) {
    const def = EFFECTS[name];
    const engine = new EffectEngine();
    engine.play(name, def, { golpe: 1, easing: def.easing, intensity: 1, ...settings });
    return engine;
}

test('the movements are the six keyed ones and Golpe de zoom; Congelado and Desfase are gone', () => {
    assert.deepEqual(Object.keys(EFFECTS).sort(), ['broken', 'equalizer', 'expand', 'shake', 'wave', 'zoomPulse']);
    assert.equal(EFFECTS.freeze, undefined);
    assert.equal(EFFECTS.timeDelay, undefined);
    for (const def of Object.values(EFFECTS)) {
        assert.equal(def.extra, undefined, `${def.label} is keyed, not a panel-only extra`);
        assert.equal(def.options, undefined, `${def.label} has no option row`);
    }
    const result = playing('wave').compute(COLUMN_COUNT, 1, 0.5);
    assert.deepEqual(Object.keys(result).sort(), ['offsetX', 'offsetY', 'scale', 'scaleY']);
});

test('golpe de zoom punches to its full amount on every step and decays before the next', () => {
    const amount = EFFECTS.zoomPulse.phases.PUNCH;
    assert.ok(amount >= 0.035 && amount <= 0.04, 'a few percent, in the Equalizer family');
    const engine = playing('zoomPulse');
    const at = beat => engine.compute(COLUMN_COUNT, 1, beat).scale;
    for (const beat of [0, 1, 2, 7]) assert.ok(at(beat).every(v => close(v, amount)), `punch at beat ${beat}`);
    let previous = Infinity;
    for (let t = 0; t < 1; t += 1 / 32) {
        const [value] = at(3 + t);
        assert.ok(value <= previous + 1e-12, `still decaying ${t} into the step`);
        previous = value;
    }
    assert.ok(at(3 + 1 / 3)[0] < amount * 0.1, 'most of the punch is gone a third into the step');
    assert.ok(at(3.999)[0] < amount * 0.01, 'at rest before the next step');
    const { offsetX, offsetY, scaleY } = engine.compute(COLUMN_COUNT, 1, 0.1);
    assert.ok([...offsetX, ...offsetY, ...scaleY].every(v => v === 0), 'the zoom moves nothing else');
});

test('golpe de zoom follows intensity, the golpe and the easing buttons', async () => {
    const amount = EFFECTS.zoomPulse.phases.PUNCH;
    assert.ok(close(playing('zoomPulse', { intensity: 2 }).compute(COLUMN_COUNT, 1, 0).scale[0], 2 * amount));
    assert.ok(close(playing('zoomPulse', { golpe: 2 }).compute(COLUMN_COUNT, 1, 0.5).scale[0], amount), '1/2 golpe punches on the half beat');
    const linear = playing('zoomPulse', { easing: 'linear' });
    assert.ok(close(linear.compute(COLUMN_COUNT, 1, 0.25).scale[0], amount * 0.5), 'Suave: down to rest by mid-golpe');
    assert.ok(close(linear.compute(COLUMN_COUNT, 1, 0.75).scale[0], amount * 0.5), 'and back up to the next punch');

    const { EASING_MODES, sameCurve } = await import('../js/panel/layer-controls.js');
    const shown = EASING_MODES.find(mode => sameCurve(mode.curve, EFFECTS.zoomPulse.easing));
    assert.equal(shown?.label, 'Destello', 'the default easing lights a panel button');
});

const BPM = 120;
const beatAtMs = ms => ms * BPM / 60000;

test('at 120 BPM and 1 golpe Wave takes one keyframe every 500 ms and a whole wave in 4 s, like Equalizer', () => {
    for (const name of ['wave', 'equalizer', 'shake', 'expand', 'broken']) {
        const def = EFFECTS[name];
        for (const [golpe, stepMs] of [[1, 500], [0.5, 1000], [4, 125]]) {
            const engine = playing(name, { golpe });
            const at = ms => JSON.stringify(engine.compute(COLUMN_COUNT, 1, beatAtMs(ms)));
            for (let k = 0; k < def.sequence.length; k++) {
                assert.equal(at(k * stepMs), at((k + def.sequence.length) * stepMs), `${name} at ${golpe}: cycle is ${def.sequence.length} golpes`);
                assert.notEqual(at(k * stepMs), at((k + 0.5) * stepMs), `${name} at ${golpe}: moves inside golpe ${k}`);
            }
        }
    }
    const wave = playing('wave');
    const sampled = [0, 125, 250, 375].map(ms => JSON.stringify(wave.compute(COLUMN_COUNT, 1, beatAtMs(ms))));
    assert.equal(new Set(sampled).size, 4, 'wave glides through one golpe instead of jumping a keyframe per 62.5 ms');
    assert.deepEqual(wave.frameAt(beatAtMs(499)).from, EFFECTS.wave.phases.UP, 'still leaving UP just before the first golpe ends');
});

test('Golpe de zoom punches once per golpe at 120 BPM, at 1 and 2 golpes and with every panel easing', async () => {
    const { EASING_MODES } = await import('../js/panel/layer-controls.js');
    const amount = EFFECTS.zoomPulse.phases.PUNCH;
    for (const [golpe, golpeMs] of [[1, 500], [0.5, 1000]]) {
        for (const { label, curve } of EASING_MODES) {
            const engine = playing('zoomPulse', { golpe, easing: curve });
            const at = ms => engine.compute(COLUMN_COUNT, 1, beatAtMs(ms)).scale[0];
            const punches = [];
            let resting = true;
            for (let ms = 0; ms < 4 * golpeMs; ms += 1) {
                const value = at(ms);
                const full = close(value, amount);
                if (resting && full) punches.push(ms);
                if (full) resting = false;
                if (value < amount * 0.1) resting = true;
            }
            assert.deepEqual(punches, [0, 1, 2, 3].map(k => k * golpeMs), `${label} at ${golpe}: one punch per golpe`);
        }
    }
});
