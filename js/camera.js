// --- Camera Management ---
import { classifyLiveness, isBlackFrame, PROBE_SAMPLES, SAMPLE_INTERVAL_MS } from './camera-liveness.js';

// Quarter turns clockwise, counted like CONFIG.columns.rotationSteps.
const CAMERA_ROTATION_STEPS = { iriun: 1 };

/** Default rotationSteps for a camera label: its CAMERA_ROTATION_STEPS entry, else 0. */
export function defaultRotationSteps(label = '') {
    const name = Object.keys(CAMERA_ROTATION_STEPS).find(n => label.toLowerCase().includes(n));
    return name ? CAMERA_ROTATION_STEPS[name] : 0;
}

async function listCameras() {
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices.filter(d => d.kind === 'videoinput');
}

async function openAndRelease(constraints) {
    const stream = await navigator.mediaDevices.getUserMedia(constraints);
    stream.getTracks().forEach(t => t.stop());
}

// Labels stay empty until camera permission is granted, hence the throwaway
// stream. It opens the system default camera, which can be listed yet
// unopenable (a disconnected Iriun phone, a camera held by another app), so
// its failure must not hide the other cameras. Once labels are available the
// stream is skipped: this runs on every devicechange, and reopening a camera
// each time lights it up and can fight a stream already in use.
/**
 * Video inputs, labelled once any camera has opened. `error` is the last open
 * failure when no camera could be listed or opened, otherwise null.
 */
export async function enumerateCameras() {
    const listed = await listCameras();
    if (listed.some(cam => cam.label)) return { cameras: listed, error: null };

    try {
        await openAndRelease({ video: true });
        return { cameras: await listCameras(), error: null };
    } catch (e) {
        console.error(`Default camera failed to open (${e.name}):`, e);
        let error = e;
        const cameras = await listCameras();
        if (cameras.length === 0) {
            return { cameras, error };
        }
        for (const cam of cameras) {
            if (!cam.deviceId) continue;
            try {
                await openAndRelease({ video: { deviceId: { exact: cam.deviceId } } });
                return { cameras: await listCameras(), error: null };
            } catch (camError) {
                console.error(`Camera ${cam.deviceId} failed to open (${camError.name}):`, camError);
                error = camError;
            }
        }
        return { cameras, error };
    }
}

/** Why no camera is listed, from the last open failure: no permission, no hardware, or another error. */
export function noCamerasMessage(error) {
    if (!error) return 'No cameras found';
    if (error.name === 'NotAllowedError' || error.name === 'PermissionDeniedError') {
        return 'Camera access denied — check browser permissions';
    }
    if (error.name === 'NotFoundError' || error.name === 'DevicesNotFoundError') {
        return 'No camera detected';
    }
    return `Camera error: ${error.message || error.name}`;
}

/** Calls `onChange` whenever a camera is plugged in or removed, for the whole session. */
export function watchCameraDevices(onChange) {
    navigator.mediaDevices.addEventListener('devicechange', onChange);
}

const SAMPLE_WIDTH = 128;
const SAMPLE_HEIGHT = 72;
const PROBE_SIZE = { width: 640, height: 360 };
const WATCH_CONFIRM_TICKS = 8;
const FIRST_FRAME_INTERVAL_MS = 50;

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

function sampleFrame(videoElement) {
    if (!(videoElement.videoWidth > 0)) return null;
    const canvas = document.createElement('canvas');
    canvas.width = SAMPLE_WIDTH;
    canvas.height = SAMPLE_HEIGHT;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    // A smoothed downscale would average away the sensor noise that tells a live camera from a still card.
    context.imageSmoothingEnabled = false;
    context.drawImage(videoElement, 0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT);
    return context.getImageData(0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT).data;
}

/** Samples `videoElement` PROBE_SAMPLES times, SAMPLE_INTERVAL_MS apart, and gives classifyLiveness's verdict. */
export async function probeVideo(videoElement, {
    samples = PROBE_SAMPLES, intervalMs = SAMPLE_INTERVAL_MS, readFrame = sampleFrame,
} = {}) {
    const frames = [];
    for (let i = 0; i < samples; i++) {
        await wait(intervalMs);
        frames.push(readFrame(videoElement));
    }
    return classifyLiveness(frames);
}

/** { live, reason } as soon as `videoElement` shows a frame that is not black, polled every FIRST_FRAME_INTERVAL_MS; not live after `timeoutMs`. */
export async function awaitFirstFrame(videoElement, {
    timeoutMs = PROBE_SAMPLES * SAMPLE_INTERVAL_MS, intervalMs = FIRST_FRAME_INTERVAL_MS, readFrame = sampleFrame,
} = {}) {
    let sawFrame = false;
    for (let waited = 0; waited < timeoutMs; waited += intervalMs) {
        await wait(intervalMs);
        const frame = readFrame(videoElement);
        if (frame && !isBlackFrame(frame)) return { live: true, reason: 'live' };
        sawFrame ||= Boolean(frame);
    }
    return { live: false, reason: sawFrame ? 'black' : 'no-frames' };
}

function cameraConstraints(deviceId, size) {
    // Only deviceId and the 30 fps ceiling are hard; size and rate stay `ideal` so
    // cameras without an exact mode at that size (Iriun, StreamCam) still open.
    return {
        video: {
            deviceId: { exact: deviceId },
            width: { ideal: size.width },
            height: { ideal: size.height },
            aspectRatio: { ideal: 16 / 9 },
            frameRate: { ideal: 30, max: 30 },
        },
    };
}

async function openVideo(deviceId, size) {
    const videoElement = document.createElement('video');
    videoElement.autoplay = true;
    videoElement.playsInline = true;
    videoElement.muted = true;
    const stream = await navigator.mediaDevices.getUserMedia(cameraConstraints(deviceId, size));
    videoElement.srcObject = stream;
    // Not awaited: a camera that sends nothing can leave play() pending, and the probe already times out.
    videoElement.play().catch(() => {});
    return { videoElement, stream };
}

const release = stream => stream.getTracks().forEach(track => track.stop());

/** Opens camera `deviceId` as a stage feed near `size`; rejects with NoVideoError (`reason` set), stream released, when not live (`knownLive`: a first non-black frame suffices). */
export async function setupWebcam(deviceId, size = { width: 1280, height: 720 }, { knownLive = false } = {}) {
    const { videoElement, stream } = await openVideo(deviceId, size);
    const verdict = await (knownLive ? awaitFirstFrame(videoElement) : probeVideo(videoElement));
    if (!verdict.live) {
        release(stream);
        const error = new Error(`not live (${verdict.reason})`);
        error.name = 'NoVideoError';
        error.reason = verdict.reason;
        throw error;
    }
    return { videoElement, videoTexture: PIXI.Texture.from(videoElement) };
}

/** Opens camera `deviceId` small, probes it and always releases it; reason 'busy' when another program holds it. */
export async function probeCamera(deviceId) {
    let opened;
    try {
        opened = await openVideo(deviceId, PROBE_SIZE);
    } catch (e) {
        console.error(`Camera ${deviceId} failed to open for a probe (${e.name}):`, e);
        return { live: false, reason: 'busy' };
    }
    try {
        return await probeVideo(opened.videoElement);
    } finally {
        release(opened.stream);
        opened.videoElement.srcObject = null;
    }
}

/** Calls `onLost(verdict)` once the stage camera reads not live for WATCH_CONFIRM_TICKS samples in a row; returns the stop function. */
export function watchLiveness(videoElement, onLost, {
    intervalMs = SAMPLE_INTERVAL_MS, readFrame = sampleFrame, isHidden = () => document.hidden,
} = {}) {
    const frames = [];
    let notLiveTicks = 0;
    const timer = setInterval(() => {
        // A hidden page gets no new frames, which would read as frozen.
        if (isHidden()) {
            frames.length = 0;
            notLiveTicks = 0;
            return;
        }
        frames.push(readFrame(videoElement));
        if (frames.length > PROBE_SAMPLES) frames.shift();
        if (frames.length < PROBE_SAMPLES) return;
        const verdict = classifyLiveness(frames);
        notLiveTicks = verdict.live ? 0 : notLiveTicks + 1;
        if (notLiveTicks >= WATCH_CONFIRM_TICKS) {
            clearInterval(timer);
            onLost(verdict);
        }
    }, intervalMs);
    return () => clearInterval(timer);
}

export function createTestPattern() {
    const w = 1080, h = 1920;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');

    // Dark background with gradient
    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, '#1a0a2e');
    grad.addColorStop(0.3, '#16213e');
    grad.addColorStop(0.5, '#0f3460');
    grad.addColorStop(0.7, '#1a1a2e');
    grad.addColorStop(1, '#0a0a1a');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Ceiling light
    ctx.fillStyle = '#FFD70066';
    ctx.beginPath();
    ctx.arc(w * 0.3, h * 0.1, 60, 0, Math.PI * 2);
    ctx.fill();

    // LED strip
    const ledGrad = ctx.createLinearGradient(0, h * 0.05, w, h * 0.05);
    ledGrad.addColorStop(0, '#ff000088');
    ledGrad.addColorStop(0.5, '#ff00ff88');
    ledGrad.addColorStop(1, '#0000ff88');
    ctx.fillStyle = ledGrad;
    ctx.fillRect(0, h * 0.02, w, 8);

    // DJ controller
    ctx.fillStyle = '#111';
    ctx.fillRect(w * 0.05, h * 0.55, w * 0.9, h * 0.35);
    ctx.strokeStyle = '#444';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(w * 0.25, h * 0.72, 80, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(w * 0.75, h * 0.72, 80, 0, Math.PI * 2);
    ctx.stroke();

    // Pads
    for (let row = 0; row < 2; row++) {
        for (let col = 0; col < 4; col++) {
            ctx.fillStyle = ['#ff6600', '#00ff66', '#6600ff', '#ff0066'][col];
            ctx.globalAlpha = 0.6;
            ctx.fillRect(w * 0.1 + col * 55, h * 0.6 + row * 45, 40, 35);
        }
    }
    ctx.globalAlpha = 1.0;

    // Person silhouette
    ctx.fillStyle = '#0a0a0a';
    ctx.beginPath();
    ctx.arc(w * 0.35, h * 0.32, 45, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(w * 0.2, h * 0.55);
    ctx.lineTo(w * 0.5, h * 0.55);
    ctx.lineTo(w * 0.45, h * 0.38);
    ctx.lineTo(w * 0.25, h * 0.38);
    ctx.closePath();
    ctx.fill();

    // Screen glow
    ctx.fillStyle = '#22ff4433';
    ctx.fillRect(w * 0.5, h * 0.2, w * 0.35, h * 0.25);

    // Column markers
    ctx.strokeStyle = 'rgba(255,255,255,0.1)';
    ctx.lineWidth = 1;
    for (let i = 1; i < 5; i++) {
        const x = (w / 5) * i;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
        ctx.stroke();
    }

    const videoElement = { videoWidth: w, videoHeight: h };
    const videoTexture = PIXI.Texture.from(canvas);
    return { videoElement, videoTexture };
}
