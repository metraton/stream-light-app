// Liveness in headless Chrome: its fake camera beside a canvas "Iriun Webcam" showing the still card. Needs internet (pixi CDN).
// Run: node tests/visual/camera-liveness.mjs <output-dir>
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..').replaceAll('\\', '/');
const OUT = path.resolve(process.argv[2] ?? 'camera-liveness-shots').replaceAll('\\', '/');
const CHROME = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe']
    .find(file => fs.existsSync(file));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
const PAGE = { width: 1920, height: 1080 };
const IRIUN = 'Iriun Webcam';

const SIMULATED_IRIUN = `(() => {
    sessionStorage.setItem('panel-sequencer', 'closed');
    sessionStorage.setItem('panel-cameras', 'open');
    window.__iriun = { live: false };
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 360;
    const ctx = canvas.getContext('2d');
    let tick = 0;
    setInterval(() => {
        tick++;
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, 640, 360);
        if (window.__iriun.live) {
            for (let i = 0; i < 400; i++) {
                ctx.fillStyle = 'hsl(' + ((tick * 7 + i) % 360) + ',70%,' + (20 + Math.random() * 40) + '%)';
                ctx.fillRect(Math.random() * 640, Math.random() * 360, 24, 24);
            }
        } else {
            ctx.fillStyle = '#fff';
            ctx.font = '14px sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText('Please start Iriun Webcam', 320, 186);
        }
    }, 33);
    const media = navigator.mediaDevices;
    const enumerate = media.enumerateDevices.bind(media);
    const open = media.getUserMedia.bind(media);
    const tracks = [];
    window.__openCameraTracks = () => tracks.filter(t => t.readyState === 'live').length;
    media.enumerateDevices = async () => {
        const real = await enumerate();
        const labelled = real.some(d => d.kind === 'videoinput' && d.label);
        const iriun = { deviceId: 'iriun-sim', groupId: 'iriun-sim', kind: 'videoinput', label: labelled ? '${IRIUN}' : '' };
        return [iriun, ...real];
    };
    media.getUserMedia = async constraints => {
        const wanted = constraints?.video?.deviceId?.exact;
        const stream = wanted === 'iriun-sim' ? canvas.captureStream(30) : await open(constraints);
        tracks.push(...stream.getVideoTracks());
        return stream;
    };
})();`;

function serve() {
    const server = http.createServer((req, res) => {
        const requested = decodeURIComponent(new URL(req.url, 'http://x').pathname);
        const file = path.posix.join(ROOT, requested === '/' ? '/index.html' : requested);
        if (!file.startsWith(`${ROOT}/`) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
            res.writeHead(404).end();
            return;
        }
        res.writeHead(200, { 'Content-Type': TYPES[path.posix.extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-cache' });
        fs.createReadStream(file).pipe(res);
    });
    return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)));
}

async function launchChrome(profile) {
    const chrome = spawn(CHROME, [
        '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run',
        '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
        '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--hide-scrollbars', 'about:blank',
    ], { stdio: 'ignore' });
    const portFile = `${profile}/DevToolsActivePort`;
    for (let i = 0; i < 100 && !fs.existsSync(portFile); i++) await new Promise(r => setTimeout(r, 100));
    return { chrome, port: fs.readFileSync(portFile, 'utf8').split('\n')[0] };
}

async function connect(port) {
    const target = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json();
    const socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise(resolve => socket.addEventListener('open', resolve));
    const pending = new Map();
    let id = 0;
    socket.addEventListener('message', ({ data }) => {
        const message = JSON.parse(data);
        pending.get(message.id)?.(message);
    });
    return (method, params = {}) => new Promise((resolve, reject) => {
        const mine = ++id;
        pending.set(mine, message => (message.error ? reject(new Error(message.error.message)) : resolve(message.result)));
        socket.send(JSON.stringify({ id: mine, method, params }));
    });
}

const server = await serve();
const profile = fs.mkdtempSync(`${os.tmpdir().replaceAll('\\', '/')}/camlive-`);
const { chrome, port } = await launchChrome(profile);
try {
    fs.mkdirSync(OUT, { recursive: true });
    const send = await connect(port);
    const evaluate = async expression => {
        const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
        if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
        return result.value;
    };
    const waitFor = async (expression, label, tries = 300) => {
        for (let i = 0; i < tries; i++) {
            if (await evaluate(expression)) return;
            await new Promise(r => setTimeout(r, 100));
        }
        throw new Error(`timed out waiting for ${label}`);
    };
    const settle = () => evaluate('Promise.all([window._app._cameraWork, window._app._probeWork]).then(() => true)');
    const cameraState = () => evaluate(`({
        stage: window._app.activeCameraKey,
        liveness: Object.fromEntries([...window._app.cameraLiveness].map(([k, v]) => [k, v.reason])),
        panel: [...document.querySelectorAll('.camera-row')].map(r => r.querySelector('.camera-name').textContent + ' | ' + r.querySelector('.camera-live').textContent),
        openTracks: window.__openCameraTracks(),
    })`);
    const shoot = async name => {
        await new Promise(r => setTimeout(r, 600));
        const { data } = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, ...PAGE, scale: 1 } });
        const file = `${OUT}/${name}.png`;
        fs.writeFileSync(file, Buffer.from(data, 'base64'));
        return file;
    };
    const load = async query => {
        await send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/${query}` });
        await waitFor('Boolean(window._app?.panel && window._app.activeCameraKey !== undefined && window._app.videoElement)', 'the stage');
        await settle();
    };

    await send('Page.enable');
    await send('Page.addScriptToEvaluateOnNewDocument', { source: SIMULATED_IRIUN });
    await send('Emulation.setDeviceMetricsOverride', { ...PAGE, deviceScaleFactor: 1, mobile: false });
    const report = { shots: [] };

    await load('');
    await evaluate('window._app.panel.toggle()');
    const startup = await cameraState();
    report.startup = startup;
    assert.notEqual(startup.stage, null, 'the stage starts on a camera');
    assert.notEqual(startup.stage, IRIUN, 'the stage does not start on Iriun showing its card');
    assert.ok(['frozen', 'placeholder'].includes(startup.liveness[IRIUN]), `Iriun's card is not live: ${startup.liveness[IRIUN]}`);
    assert.equal(startup.liveness[startup.stage], 'live');
    assert.equal(startup.openTracks, 1, 'only the stage stream is open after the probes');
    report.shots.push(await shoot('camera-startup-iriun-card'));

    await evaluate('window.__iriun.live = true');
    await evaluate('window._app.rescanCameras()');
    await settle();
    const started = await cameraState();
    report.iriunStarted = started;
    assert.equal(started.liveness[IRIUN], 'live', 'a started Iriun rejoins as live');
    assert.equal(started.stage, startup.stage, 'a camera that rejoins does not take the stage');
    await evaluate('window._app.nextCamera()');
    await settle();
    const onIriun = await cameraState();
    report.afterKey0 = onIriun;
    assert.equal(onIriun.stage, IRIUN, '0 reaches the rejoined Iriun');
    assert.equal(onIriun.openTracks, 1);
    report.shots.push(await shoot('camera-key0-on-iriun'));

    await evaluate('window.__iriun.live = false');
    await waitFor(`window._app.activeCameraKey !== ${JSON.stringify(IRIUN)}`, 'the stage to leave a stopped Iriun', 150);
    await settle();
    const stopped = await cameraState();
    report.iriunStopped = stopped;
    assert.equal(stopped.stage, startup.stage, 'a stopped Iriun hands the stage back to the live camera');
    assert.notEqual(stopped.liveness[IRIUN], 'live');
    assert.equal(stopped.openTracks, 1);
    report.shots.push(await shoot('camera-iriun-stopped'));

    await load('?dual');
    const dual = await cameraState();
    report.dual = dual;
    assert.equal(dual.stage, startup.stage, '?dual starts on the live camera too');
    assert.equal(dual.openTracks, 1, '?dual keeps one camera stream');
    report.shots.push(await shoot('camera-dual-startup'));

    console.log(JSON.stringify(report, null, 2));
} finally {
    chrome.kill();
    server.close();
}
