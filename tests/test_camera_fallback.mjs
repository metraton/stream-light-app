import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDom } from './helpers/fake-dom.mjs';
import { describeCameras, reconcileOrder } from '../js/camera-rotation.js';
import { isBlackFrame, showsLiveVideo } from '../js/camera.js';
import { StreamLightApp } from '../js/app.js';

const LOGI = { deviceId: 'id-logi', label: 'Logitech StreamCam' };
const IRIUN = { deviceId: 'id-iriun', label: 'Iriun Webcam' };
const OBS = { deviceId: 'id-obs', label: 'OBS Virtual Camera' };
const LOGI_CAPTURE = { deviceId: 'id-capture', label: 'Logi Capture' };
const OTHER_VIRTUAL = { deviceId: 'id-virt', label: 'Some Virtual Cam' };

const BLACK = new Uint8ClampedArray([0, 0, 0, 255, 12, 9, 14, 255]);
const IMAGE = new Uint8ClampedArray([0, 0, 0, 255, 120, 80, 60, 255]);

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

test('a frame is black when every pixel sits at or under the video black level', () => {
    assert.equal(isBlackFrame(BLACK), true);
    assert.equal(isBlackFrame(IMAGE), false);
});

test('the probe passes on the first frame with an image and fails on no frame or only black', async () => {
    const frames = [null, BLACK, IMAGE];
    assert.equal(await showsLiveVideo({}, { timeoutMs: 500, intervalMs: 5, readFrame: () => frames.shift() ?? IMAGE }), true);
    assert.equal(await showsLiveVideo({}, { timeoutMs: 60, intervalMs: 5, readFrame: () => null }), false);
    assert.equal(await showsLiveVideo({}, { timeoutMs: 60, intervalMs: 5, readFrame: () => BLACK }), false);
});

function fakeBrowser(pixelsByDeviceId) {
    const pixels = pixelsByDeviceId;
    const document = installFakeDom();
    const create = document.createElement;
    document.createElement = tag => {
        if (tag === 'video') {
            const video = create(tag);
            video.play = async () => {};
            Object.defineProperty(video, 'videoWidth', { get: () => (video.srcObject?.pixels ? 16 : 0) });
            Object.defineProperty(video, 'videoHeight', { get: () => (video.srcObject?.pixels ? 9 : 0) });
            return video;
        }
        if (tag === 'canvas') {
            let drawn = null;
            const context = {
                drawImage: source => { drawn = source; },
                getImageData: () => ({ data: drawn.srcObject.pixels }),
            };
            const anyCall = new Proxy(context, { get: (target, name) => target[name] ?? (() => ({ addColorStop() {} })) });
            return { getContext: () => anyCall };
        }
        return create(tag);
    };
    const stopped = [];
    const mediaDevices = {
        getUserMedia: async ({ video }) => {
            const id = video.deviceId.exact;
            const track = { label: id, stop: () => stopped.push(id), addEventListener() {} };
            return { pixels: pixels[id], getTracks: () => [track], getVideoTracks: () => [track] };
        },
    };
    Object.defineProperty(globalThis, 'navigator', { value: { mediaDevices }, configurable: true, writable: true });
    globalThis.PIXI = { Texture: { from: source => ({ source }) } };
    return { stopped };
}

function appWith(devices) {
    const app = new StreamLightApp();
    app.cameras = describeCameras(devices);
    app.cameraOrder = reconcileOrder([], app.cameras);
    return app;
}

test('Iriun listed but sending nothing, or only black, falls to the next enabled camera', async () => {
    for (const iriunPixels of [null, BLACK]) {
        const { stopped } = fakeBrowser({ 'id-iriun': iriunPixels, 'id-logi': IMAGE });
        const app = appWith([LOGI, IRIUN]);
        const { key, notice } = await app._openFeed('Iriun Webcam');
        assert.equal(key, 'Logitech StreamCam');
        assert.equal(notice, null);
        assert.deepEqual(stopped, ['id-iriun'], 'the silent camera is released');
    }
});

test('when no enabled camera shows an image the test pattern stands in with the notice', async () => {
    fakeBrowser({ 'id-iriun': BLACK, 'id-logi': null });
    const app = appWith([LOGI, IRIUN]);
    const { key, notice } = await app._openFeed('Iriun Webcam');
    assert.equal(key, null);
    assert.equal(notice, 'Cameras found but none could be opened (NoVideoError)');
});
