// Checks each camera's kept Encuadre and turn: validation, storage and the factory fallback. No browser: storage is a Map.
// Run: node --test tests/test_camera_framing.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS } from '../js/config.js';
import {
    CAMERA_FRAMING_KEY, framingFor, loadCameraFramings, restoreFraming, rotationStepsFor, storeCameraFraming,
} from '../js/camera-framing.js';

function memoryStorage(initial = {}) {
    const items = new Map(Object.entries(initial));
    return { getItem: key => items.get(key) ?? null, setItem: (key, value) => items.set(key, String(value)) };
}

const FACTORY_FRAMING = {
    landscape: { mode: 'repeat', zoom: 1, panX: 0, panY: 0, rotation: 0 },
    portrait: { zoom: 1, panX: 0, panY: 0, rotation: 0 },
};
const CONSOLE = {
    landscape: { mode: 'single', zoom: 1.6, panX: 0.2, panY: -0.4, rotation: 270 },
    portrait: { zoom: 1.4, panX: -0.3, panY: 0.1, rotation: 90 },
};

test('the factory framing is config.js\'s, and a camera never framed gets it with its built-in turn', () => {
    assert.deepEqual(DEFAULTS.framing, FACTORY_FRAMING);
    assert.deepEqual(framingFor({}, 'Unknown cam'), FACTORY_FRAMING);
    assert.equal(rotationStepsFor({}, 'Unknown cam', 1), 1);
});

test('a stored framing is clamped to its mode\'s ranges and a stray mode or angle takes the factory value', () => {
    assert.deepEqual(restoreFraming({
        landscape: { mode: 'tiled', zoom: 1.8, panX: -3, panY: 'x', rotation: 45 },
        portrait: { zoom: 9, panX: 2, rotation: 180 },
    }), {
        landscape: { mode: 'repeat', zoom: 1.3, panX: -1, panY: 0, rotation: 0 },
        portrait: { zoom: 2, panX: 1, panY: 0, rotation: 180 },
    });
    assert.equal(restoreFraming({ landscape: { mode: 'single', zoom: 0.9 } }).landscape.zoom, 1, 'Una imagen never zooms under cover');
    assert.equal(restoreFraming({ landscape: { mode: 'single', zoom: 1.8 } }).landscape.zoom, 1.8);
    assert.deepEqual(restoreFraming(undefined), FACTORY_FRAMING);
});

test('each camera\'s framing and turn round-trip through storage under their own key, one camera never touching another', () => {
    const storage = memoryStorage();
    let framings = storeCameraFraming({}, 'Mixer cam', { framing: CONSOLE, rotationSteps: 3 }, storage);
    framings = storeCameraFraming(framings, 'City cam', { framing: FACTORY_FRAMING, rotationSteps: 0 }, storage);
    const loaded = loadCameraFramings(storage);
    assert.deepEqual(loaded, framings);
    assert.deepEqual(framingFor(loaded, 'Mixer cam'), CONSOLE);
    assert.equal(rotationStepsFor(loaded, 'Mixer cam', 1), 3);
    assert.equal(rotationStepsFor(loaded, 'City cam', 1), 0, 'a kept 0 is a turn, not a missing one');
    assert.deepEqual(framingFor(loaded, 'City cam'), FACTORY_FRAMING);
});

test('unreadable or stray stored data loads as nothing kept, and a stray turn falls back to the built-in one', () => {
    for (const text of ['{not json', '[1]', '"x"', 'null']) {
        assert.deepEqual(loadCameraFramings(memoryStorage({ [CAMERA_FRAMING_KEY]: text })), {}, text);
    }
    assert.deepEqual(loadCameraFramings(null), {}, 'no storage (tests, a locked-down browser) keeps nothing');
    const loaded = loadCameraFramings(memoryStorage({ [CAMERA_FRAMING_KEY]: JSON.stringify({ cam: { ...CONSOLE, rotationSteps: 7 } }) }));
    assert.equal(rotationStepsFor(loaded, 'cam', 1), 1);
    assert.deepEqual(framingFor(loaded, 'cam'), CONSOLE);
});
