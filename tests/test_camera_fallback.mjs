// Only a live camera takes the stage: fake devices and streams, the sample clock driven by mock timers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDom } from './helpers/fake-dom.mjs';
import { frame, placeholderCard, litScene } from './helpers/frames.mjs';
import { describeCameras, reconcileOrder, startupKeys } from '../js/camera-rotation.js';
import { probeCamera } from '../js/camera.js';
import { PROBE_SAMPLES, SAMPLE_INTERVAL_MS } from '../js/camera-liveness.js';
import { StreamLightApp } from '../js/app.js';
import { createCameraControls } from '../js/panel/camera-controls.js';
import { CONFIG, DEFAULTS } from '../js/config.js';
import { CAMERA_FRAMING_KEY, loadCameraFramings } from '../js/camera-framing.js';

const LOGI = { deviceId: 'id-logi', label: 'Logitech StreamCam' };
const IRIUN = { deviceId: 'id-iriun', label: 'Iriun Webcam' };
const OBS = { deviceId: 'id-obs', label: 'OBS Virtual Camera' };
const LOGI_CAPTURE = { deviceId: 'id-capture', label: 'Logi Capture' };
const OTHER_VIRTUAL = { deviceId: 'id-virt', label: 'Some Virtual Cam' };

const CARD = frame(placeholderCard);
const BLACK = frame(() => 0);
const FEEDS = {
    live: () => frame(litScene, { sigma: 2 }),
    card: () => CARD,
    black: () => BLACK,
    none: null,
};

test('a newly seen virtual camera is listed disabled; real cameras join enabled with Iriun first', () => {
    const order = reconcileOrder([], describeCameras([LOGI, OBS, IRIUN, LOGI_CAPTURE, OTHER_VIRTUAL]));
    assert.deepEqual(order, [
        { key: 'Iriun Webcam', enabled: true },
        { key: 'Logitech StreamCam', enabled: true },
        { key: 'OBS Virtual Camera', enabled: false },
        { key: 'Logi Capture', enabled: false },
        { key: 'Some Virtual Cam', enabled: false },
    ]);
});

test('a saved order keeps its virtual camera enabled; only new ones start disabled', () => {
    const saved = [{ key: 'OBS Virtual Camera', enabled: true }, { key: 'Logitech StreamCam', enabled: false }];
    const order = reconcileOrder(saved, describeCameras([LOGI, OBS, LOGI_CAPTURE]));
    assert.deepEqual(order, [...saved, { key: 'Logi Capture', enabled: false }]);
});

/** Fake browser whose camera `id` sends what `feeds[id]` names (a FEEDS key, or 'busy' to refuse opening). */
function fakeBrowser(feeds) {
    const document = installFakeDom();
    document.getElementById = () => ({});
    const create = document.createElement;
    document.createElement = tag => {
        if (tag === 'video') {
            const video = create(tag);
            video.play = async () => {};
            Object.defineProperty(video, 'videoWidth', { get: () => (FEEDS[video.srcObject?.feed] ? 128 : 0) });
            return video;
        }
        if (tag === 'canvas') {
            let drawn = null;
            const context = {
                drawImage: source => { drawn = source; },
                getImageData: () => ({ data: FEEDS[drawn.srcObject.feed]() }),
            };
            const anyCall = new Proxy(context, { get: (target, name) => target[name] ?? (() => ({ addColorStop() {} })) });
            return { getContext: () => anyCall };
        }
        return create(tag);
    };
    const opened = [];
    const stopped = [];
    const mediaDevices = {
        getUserMedia: async ({ video }) => {
            const id = video.deviceId.exact;
            if (feeds[id] === 'busy') throw Object.assign(new Error('in use'), { name: 'NotReadableError' });
            opened.push(id);
            const track = { label: id, stop: () => stopped.push(id), addEventListener() {} };
            return { get feed() { return feeds[id]; }, getTracks: () => [track], getVideoTracks: () => [track] };
        },
    };
    Object.defineProperty(globalThis, 'navigator', { value: { mediaDevices }, configurable: true, writable: true });
    globalThis.PIXI = { Texture: { from: source => ({ source, destroy() {} }) } };
    return { opened, stopped };
}

function appWith(devices) {
    const app = new StreamLightApp();
    app.cameras = describeCameras(devices);
    app.cameraOrder = reconcileOrder([], app.cameras);
    return app;
}

/** Resolves `promise` while advancing test `t`'s mocked clock one sample at a time. */
async function underClock(t, promise) {
    let done = false;
    const result = promise.finally(() => { done = true; });
    while (!done) {
        t.mock.timers.tick(SAMPLE_INTERVAL_MS);
        await new Promise(resolve => setImmediate(resolve));
    }
    return result;
}

/** Milliseconds of test `t`'s mocked clock that pass before `promise` settles, advanced `step` at a time. */
async function elapsedUnderClock(t, promise, step = 50) {
    let done = false;
    promise.then(() => { done = true; }, () => { done = true; });
    let elapsed = 0;
    while (!done) {
        t.mock.timers.tick(step);
        elapsed += step;
        await new Promise(resolve => setImmediate(resolve));
    }
    await promise;
    return elapsed;
}

async function advance(t, ms) {
    for (let elapsed = 0; elapsed < ms; elapsed += SAMPLE_INTERVAL_MS) {
        t.mock.timers.tick(SAMPLE_INTERVAL_MS);
        await new Promise(resolve => setImmediate(resolve));
    }
}

test('Iriun showing its still card, sending nothing or only black is released and the StreamCam takes the stage', async t => {
    t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
    for (const iriun of ['card', 'none', 'black']) {
        const { stopped } = fakeBrowser({ 'id-iriun': iriun, 'id-logi': 'live' });
        const app = appWith([LOGI, IRIUN]);
        const { key, notice } = await underClock(t,app._openFeed(startupKeys(app.cameraOrder, app.cameras, app.cameraLiveness)));
        assert.equal(key, 'Logitech StreamCam', iriun);
        assert.equal(notice, null);
        assert.deepEqual(stopped, ['id-iriun'], 'the dead camera is released');
        assert.equal(app.cameraLiveness.get('Iriun Webcam').live, false);
        assert.equal(app.cameraLiveness.get('Logitech StreamCam').live, true);
    }
});

test('a live Iriun wins startup even when the panel lists the StreamCam first', async t => {
    t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
    const { opened } = fakeBrowser({ 'id-iriun': 'live', 'id-logi': 'live' });
    const app = appWith([LOGI, IRIUN]);
    app.cameraOrder = [{ key: 'Logitech StreamCam', enabled: true }, { key: 'Iriun Webcam', enabled: true }];
    const { key } = await underClock(t,app._openFeed(startupKeys(app.cameraOrder, app.cameras, app.cameraLiveness)));
    assert.equal(key, 'Iriun Webcam');
    assert.deepEqual(opened, ['id-iriun'], 'the StreamCam is not opened at all');
});

test('with no live camera the test pattern stands in with the none-is-live notice', async t => {
    t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
    fakeBrowser({ 'id-iriun': 'card', 'id-logi': 'black' });
    const app = appWith([LOGI, IRIUN]);
    const { key, notice } = await underClock(t,app._openFeed(startupKeys(app.cameraOrder, app.cameras, app.cameraLiveness)));
    assert.equal(key, null);
    assert.match(notice, /none is live/);
});

test('a probe always releases the camera, and a camera another program holds reads busy', async t => {
    t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
    const { stopped } = fakeBrowser({ 'id-iriun': 'card', 'id-logi': 'live', 'id-obs': 'busy' });
    assert.deepEqual(await underClock(t,probeCamera('id-logi')), { live: true, reason: 'live' });
    assert.deepEqual(await underClock(t,probeCamera('id-iriun')), { live: false, reason: 'frozen' });
    assert.deepEqual(await underClock(t,probeCamera('id-obs')), { live: false, reason: 'busy' });
    assert.deepEqual(stopped, ['id-logi', 'id-iriun']);
});

test('Iriun started mid-session rejoins: the idle probe finds it live, the stage stays, and 0 reaches it', async t => {
    t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
    const feeds = { 'id-iriun': 'card', 'id-logi': 'live' };
    fakeBrowser(feeds);
    const app = appWith([LOGI, IRIUN]);
    app._useFeed(await underClock(t,app._openFeed(startupKeys(app.cameraOrder, app.cameras, app.cameraLiveness))));
    assert.equal(app.activeCameraKey, 'Logitech StreamCam');

    feeds['id-iriun'] = 'live';
    await underClock(t,app._probeIdleCameras());
    assert.equal(app.cameraLiveness.get('Iriun Webcam').live, true);
    assert.equal(app.activeCameraKey, 'Logitech StreamCam');

    await underClock(t,app.nextCamera());
    assert.equal(app.activeCameraKey, 'Iriun Webcam');
    app._stopWatchingStage();
});

const ELGATO = { deviceId: 'id-elgato', label: 'Elgato Facecam' };
const FULL_PROBE_MS = PROBE_SAMPLES * SAMPLE_INTERVAL_MS;

async function appOnStage(t, devices, stageKey, knownLive = []) {
    const app = appWith(devices);
    app._useFeed(await underClock(t, app._openFeed([stageKey])));
    for (const key of knownLive) app.cameraLiveness.set(key, { live: true, reason: 'live' });
    return app;
}

test('0 to a camera a probe found live puts it on stage on its first frame, without the full sampling', async t => {
    t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
    const { stopped } = fakeBrowser({ 'id-iriun': 'live', 'id-logi': 'live' });
    const app = await appOnStage(t, [LOGI, IRIUN], 'Logitech StreamCam', ['Iriun Webcam']);
    const ms = await elapsedUnderClock(t, app.nextCamera());
    assert.equal(app.activeCameraKey, 'Iriun Webcam');
    assert.ok(ms <= 100, `the switch took ${ms} ms of the clock`);
    assert.deepEqual(stopped, ['id-logi']);
    app._stopWatchingStage();
});

test('the stage camera keeps playing until the next one is live, and is released only then', async t => {
    t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
    const { stopped } = fakeBrowser({ 'id-iriun': 'live', 'id-logi': 'live' });
    const app = await appOnStage(t, [LOGI, IRIUN], 'Logitech StreamCam');
    const logiVideo = app.videoElement;
    const switching = app.nextCamera();
    await advance(t, FULL_PROBE_MS / 2);
    assert.equal(app.activeCameraKey, 'Logitech StreamCam');
    assert.equal(app.videoElement, logiVideo, 'the old feed is still on stage while Iriun is sampled');
    assert.deepEqual(stopped, []);
    const ms = FULL_PROBE_MS / 2 + await elapsedUnderClock(t, switching);
    assert.ok(ms >= FULL_PROBE_MS, 'a camera no probe has checked yet is sampled in full');
    assert.equal(app.activeCameraKey, 'Iriun Webcam');
    assert.deepEqual(stopped, ['id-logi']);
    app._stopWatchingStage();
});

test('a switch whose camera fails leaves the stage camera playing, never reopened', async t => {
    t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
    const { opened, stopped } = fakeBrowser({ 'id-iriun': 'none', 'id-logi': 'live' });
    const app = await appOnStage(t, [LOGI, IRIUN], 'Logitech StreamCam', ['Iriun Webcam']);
    const logiVideo = app.videoElement;
    await underClock(t, app.nextCamera());
    assert.equal(app.activeCameraKey, 'Logitech StreamCam');
    assert.equal(app.videoElement, logiVideo);
    assert.deepEqual(stopped, ['id-iriun'], 'only the failed camera is released');
    assert.deepEqual(opened, ['id-logi', 'id-iriun']);
    assert.deepEqual(app.cameraLiveness.get('Iriun Webcam'), { live: false, reason: 'no-frames' });
    app._stopWatchingStage();
});

test('0 pressed while an idle camera is being probed does not wait for the probe', async t => {
    t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
    const { opened } = fakeBrowser({ 'id-iriun': 'live', 'id-logi': 'live', 'id-elgato': 'live' });
    const app = await appOnStage(t, [LOGI, IRIUN, ELGATO], 'Elgato Facecam', ['Iriun Webcam']);
    const probing = app._queueProbes();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(opened.at(-1), 'id-logi', 'the StreamCam probe is under way');

    const ms = await elapsedUnderClock(t, app.nextCamera());
    assert.equal(app.activeCameraKey, 'Iriun Webcam');
    assert.ok(ms <= 100, `the switch took ${ms} ms of the clock`);
    assert.equal(app.cameraLiveness.get('Logitech StreamCam'), undefined, 'the probe is still sampling');

    await underClock(t, probing);
    assert.equal(app.cameraLiveness.get('Logitech StreamCam').live, true);
    app._stopWatchingStage();
});

test('a switch to the camera a probe holds waits for that probe instead of opening it twice', async t => {
    t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
    const { opened, stopped } = fakeBrowser({ 'id-iriun': 'live', 'id-logi': 'live' });
    const app = await appOnStage(t, [LOGI, IRIUN], 'Logitech StreamCam');
    const probing = app._queueProbes();
    await new Promise(resolve => setImmediate(resolve));
    const switching = app.nextCamera();
    await underClock(t, Promise.all([probing, switching]));
    assert.equal(app.activeCameraKey, 'Iriun Webcam');
    assert.deepEqual(opened, ['id-logi', 'id-iriun', 'id-iriun']);
    assert.deepEqual(stopped, ['id-iriun', 'id-logi'], 'the probe released Iriun before the switch opened it');
    app._stopWatchingStage();
});

test('the Cámaras section lists each camera live or not, marks the stage camera, and Re-scan asks the app', () => {
    const document = installFakeDom();
    const section = document.createElement('div');
    const app = appWith([LOGI, IRIUN, OBS]);
    app.activeCameraKey = 'Logitech StreamCam';
    app.cameraLiveness = new Map([['Iriun Webcam', { live: false, reason: 'frozen' }], ['Logitech StreamCam', { live: true, reason: 'live' }]]);
    let rescans = 0;
    app.rescanCameras = () => rescans++;
    createCameraControls(section, app);

    const rows = section.findAll('camera-row').map(row => [
        row.querySelector('.camera-name').textContent, row.querySelector('.camera-live').textContent,
    ]);
    assert.deepEqual(rows, [['Iriun Webcam', 'sin señal'], ['● Logitech StreamCam', 'en vivo'], ['OBS Virtual Camera', '…']]);
    section.querySelector('.camera-rescan').click();
    assert.equal(rescans, 1);
});

function memoryStorage() {
    const items = new Map();
    return { getItem: key => items.get(key) ?? null, setItem: (key, value) => items.set(key, String(value)) };
}

const onStage = () => ({ framing: structuredClone(CONFIG.framing), rotationSteps: CONFIG.columns.rotationSteps });

function restoreStage() {
    Object.assign(CONFIG.framing.landscape, DEFAULTS.framing.landscape);
    Object.assign(CONFIG.framing.portrait, DEFAULTS.framing.portrait);
    CONFIG.columns.rotationSteps = DEFAULTS.columns.rotationSteps;
}

test('each camera keeps its own Encuadre and turn in both views: key 0 swaps them back and forth, and a reload brings them back', async t => {
    t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
    fakeBrowser({ 'id-iriun': 'live', 'id-logi': 'live' });
    const storage = memoryStorage();
    const app = appWith([LOGI, IRIUN]);
    app.framingStorage = storage;
    try {
        app._useFeed(await underClock(t, app._openFeed(['Logitech StreamCam'])));
        app.cameraLiveness.set('Iriun Webcam', { live: true, reason: 'live' });
        assert.deepEqual(onStage(), { framing: DEFAULTS.framing, rotationSteps: 0 }, 'a camera never framed starts at factory and its built-in turn');

        CONFIG.framing.portrait.rotation = 270;
        Object.assign(CONFIG.framing.landscape, { mode: 'single', zoom: 1.5, panY: -0.6, rotation: 90 });
        CONFIG.columns.rotationSteps = 2;
        app.storeFraming();
        const logi = onStage();

        await underClock(t, app.nextCamera());
        assert.equal(app.activeCameraKey, 'Iriun Webcam');
        assert.deepEqual(onStage(), { framing: DEFAULTS.framing, rotationSteps: 1 }, 'Iriun starts at factory and its built-in quarter turn');
        Object.assign(CONFIG.framing.portrait, { rotation: 0, zoom: 1.3, panX: 0.4 });
        app.storeFraming();
        const iriun = onStage();

        for (let round = 0; round < 2; round++) {
            await underClock(t, app.nextCamera());
            assert.deepEqual(onStage(), logi, `round ${round}: the StreamCam comes back with its portrait 270 and its landscape`);
            await underClock(t, app.nextCamera());
            assert.deepEqual(onStage(), iriun, `round ${round}: Iriun keeps its own portrait 0`);
        }
        app._stopWatchingStage();

        const reloaded = appWith([LOGI, IRIUN]);
        reloaded.framingStorage = storage;
        reloaded.cameraFramings = loadCameraFramings(storage);
        restoreStage();
        reloaded._useFeed(await underClock(t, reloaded._openFeed(['Logitech StreamCam'])));
        assert.deepEqual(onStage(), logi, 'after a reload the StreamCam comes back as it was framed');
        reloaded._stopWatchingStage();
    } finally {
        restoreStage();
    }
});

test('Reset of the on-stage camera returns only its Encuadre and turn to factory; the test pattern\'s framing is never kept', async t => {
    t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
    fakeBrowser({ 'id-iriun': 'live', 'id-logi': 'live' });
    const storage = memoryStorage();
    const app = appWith([LOGI, IRIUN]);
    app.framingStorage = storage;
    try {
        app.storeFraming();
        assert.equal(storage.getItem(CAMERA_FRAMING_KEY), null, 'nothing is kept while the test pattern stands in');

        app._useFeed(await underClock(t, app._openFeed(['Iriun Webcam'])));
        CONFIG.framing.portrait.rotation = 90;
        CONFIG.columns.rotationSteps = 3;
        app.storeFraming();
        app._stopWatchingStage();
        app._useFeed(await underClock(t, app._openFeed(['Logitech StreamCam'])));
        CONFIG.framing.landscape.zoom = 1.2;
        CONFIG.columns.rotationSteps = 2;
        app.storeFraming();

        app.resetCameraFraming();
        assert.deepEqual(onStage(), { framing: DEFAULTS.framing, rotationSteps: 0 }, 'the StreamCam is back at factory and its built-in turn');
        const kept = loadCameraFramings(storage);
        assert.deepEqual({ ...kept['Logitech StreamCam'] }, { ...DEFAULTS.framing, rotationSteps: 0 }, 'and kept so');
        assert.equal(kept['Iriun Webcam'].portrait.rotation, 90, 'Iriun is untouched');
        assert.equal(kept['Iriun Webcam'].rotationSteps, 3);
        app._stopWatchingStage();
    } finally {
        restoreStage();
    }
});

test('Cámara ⟳ keeps the new turn for the on-stage camera', () => {
    const storage = memoryStorage();
    const app = new StreamLightApp();
    app.framingStorage = storage;
    app.activeCameraKey = 'Iriun Webcam';
    app.columnManager = { rebuild() {} };
    app.reapplyColors = () => {};
    try {
        CONFIG.columns.rotationSteps = 1;
        assert.equal(app.cycleRotation(), 2);
        assert.equal(loadCameraFramings(storage)['Iriun Webcam'].rotationSteps, 2);
    } finally {
        restoreStage();
    }
});

test('a stage camera that freezes is dropped from the rotation and the next live camera takes the stage', async t => {
    t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
    const feeds = { 'id-iriun': 'live', 'id-logi': 'live' };
    fakeBrowser(feeds);
    const app = appWith([LOGI, IRIUN]);
    app._useFeed(await underClock(t,app._openFeed(startupKeys(app.cameraOrder, app.cameras, app.cameraLiveness))));
    assert.equal(app.activeCameraKey, 'Iriun Webcam');

    await advance(t,3000);
    assert.equal(app.activeCameraKey, 'Iriun Webcam', 'a live stage camera is kept');

    feeds['id-iriun'] = 'card';
    await advance(t,10000);
    await underClock(t,app._cameraWork);
    assert.equal(app.activeCameraKey, 'Logitech StreamCam');
    assert.deepEqual(app.cameraLiveness.get('Iriun Webcam'), { live: false, reason: 'frozen' });
    app._stopWatchingStage();
});
