import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyLiveness, PROBE_SAMPLES, STILL_SAMPLES } from '../js/camera-liveness.js';
import { frame, frames, placeholderCard, darkRoom, litScene, WIDTH } from './helpers/frames.mjs';

const verdict = samples => classifyLiveness(samples).reason;

test('no frame, or too few, is not live', () => {
    assert.equal(verdict(Array(PROBE_SAMPLES).fill(null)), 'no-frames');
    assert.equal(verdict([null, null, ...frames(2, litScene, { sigma: 2 })]), 'no-frames');
});

test('black frames are not live, even with noise under the black level', () => {
    assert.equal(verdict(frames(PROBE_SAMPLES, () => 0)), 'black');
    assert.equal(verdict(frames(PROBE_SAMPLES, () => 8, { sigma: 2 })), 'black');
});

test('the Iriun card, black with small white text, repeated unchanged is frozen', () => {
    assert.equal(verdict(frames(PROBE_SAMPLES, placeholderCard)), 'frozen');
});

test('the Iriun card with re-encoding jitter around its text is a placeholder', () => {
    const card = frame(placeholderCard);
    const jittered = Array.from({ length: PROBE_SAMPLES }, (_, n) => {
        const copy = new Uint8ClampedArray(card);
        for (let k = 0; k < 20; k++) {
            const i = ((36 * WIDTH) + 24 + k * 4) * 4;
            copy[i] += n % 2 ? 6 : 0;
        }
        return copy;
    });
    assert.equal(verdict(jittered), 'placeholder');
});

test('a still lit picture, a stopped camera showing its last frame, is frozen', () => {
    assert.equal(verdict(frames(PROBE_SAMPLES, litScene)), 'frozen');
});

test('a DJ room at night is live at every noise level a camera leaves, down to heavy denoising', () => {
    for (const sigma of [4, 2, 1, 0.5]) {
        assert.equal(verdict(frames(PROBE_SAMPLES, darkRoom, { sigma, seed: 7 })), 'live', `sigma ${sigma}`);
    }
});

test('a lit scene with ordinary sensor noise is live', () => {
    assert.equal(verdict(frames(PROBE_SAMPLES, litScene, { sigma: 1.5, seed: 3 })), 'live');
});

test('a camera that starts on a black frame and then shows the room is live', () => {
    const samples = [frame(() => 0), null, ...frames(PROBE_SAMPLES - 2, darkRoom, { sigma: 1, seed: 5 })];
    assert.equal(verdict(samples), 'live');
});

test('a live camera that switches to the card is judged on its last 2 s and is not live', () => {
    const live = frames(PROBE_SAMPLES - STILL_SAMPLES, litScene, { sigma: 2, seed: 9 });
    assert.equal(verdict([...live, ...frames(STILL_SAMPLES, placeholderCard)]), 'frozen');
});
