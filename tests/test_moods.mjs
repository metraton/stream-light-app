// Pressing a mood leaves its whole scene, read back as the panel reads it. Run: node --test tests/test_moods.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { StreamLightApp } from '../js/app.js';
import { MOOD_QUICK } from '../js/mood-map.js';
import { EASING_MODES, sameCurve } from '../js/panel/layer-controls.js';
import { resolveShortcut } from '../js/shortcuts.js';

function stageApp() {
    const app = new StreamLightApp();
    app.columnManager = { resetOffsets() {}, setAllGlow() {} };
    return app;
}

function press(app, key, code, shiftKey = false) {
    resolveShortcut({ key, code, shiftKey, ctrlKey: false, altKey: false })(app);
}

const easingLabel = easing => EASING_MODES.find(mode => sameCurve(mode.curve, easing))?.label;

function sceneOf(app) {
    const { movement, glow } = app.nowPlaying();
    return {
        colors: [...app.sequencer.selectedColors],
        pattern: app.sequencer.pattern,
        movement: app.currentMovement,
        glow: app.currentGlowMode,
        golpes: app.golpes,
        easings: { movement: easingLabel(movement.easing), glow: easingLabel(glow.easing) },
        mood: app.currentMood,
    };
}

const EXPECTED = {
    calm: {
        colors: [1], pattern: 'none', movement: 'wave', glow: 'sweep',
        golpes: { color: 0.25, movement: 0.5, glow: 1 },
        easings: { movement: 'Suave', glow: 'Suave' },
    },
    groove: {
        colors: [1, 3, 4], pattern: 'carousel', movement: 'equalizer', glow: 'pulse',
        golpes: { color: 0.5, movement: 4, glow: 0.5 },
        easings: { movement: 'Suave', glow: 'Destello' },
    },
    build: {
        colors: [2, 0], pattern: 'fill', movement: 'expand', glow: 'sweep',
        golpes: { color: 1, movement: 1, glow: 2 },
        easings: { movement: 'Suave', glow: 'Suave' },
    },
    tension: {
        colors: [2, 4], pattern: 'mirror', movement: 'shake', glow: 'pulse',
        golpes: { color: 1, movement: 1, glow: 4 },
        easings: { movement: 'Suave', glow: 'Pulsada fuerte' },
    },
    peak: {
        colors: [0, 1, 2, 3, 4], pattern: 'carousel', movement: 'zoomPulse', glow: 'alternate',
        golpes: { color: 1, movement: 1, glow: 1 },
        easings: { movement: 'Suave', glow: 'Corte' },
    },
    mystic: {
        colors: [4], pattern: 'none', movement: 'equalizer', glow: 'sweep',
        golpes: { color: 0.25, movement: 1, glow: 1 },
        easings: { movement: 'Suave', glow: 'Suave' },
    },
};

test('the moods are the six of the panel', () => {
    assert.deepEqual(MOOD_QUICK.map(({ mood }) => mood), Object.keys(EXPECTED));
});

for (const { key, mood } of MOOD_QUICK) {
    test(`Shift+${key.toUpperCase()} leaves the ${mood} scene`, () => {
        const app = stageApp();
        press(app, key.toUpperCase(), `Key${key.toUpperCase()}`, true);
        assert.deepEqual(sceneOf(app), { ...EXPECTED[mood], mood });
    });
}

test('a mood that names no easing plays each effect with its own, even after another mood set one', () => {
    const app = stageApp();
    press(app, 'X', 'KeyX', true);
    assert.deepEqual(sceneOf(app).easings, { movement: 'Suave', glow: 'Destello' });
    press(app, 'Z', 'KeyZ', true);
    assert.deepEqual(sceneOf(app).easings, EXPECTED.calm.easings);
});
