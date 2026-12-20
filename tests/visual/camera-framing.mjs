// Per-camera Encuadre in headless Chrome with two fake cameras on ?dual: each keeps its own Rotación and mode across key 0 and a reload.
// Run: node tests/visual/camera-framing.mjs <output-dir>. Needs Chrome and internet (pixi loads from a CDN).
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..').replaceAll('\\', '/');
const OUT = path.resolve(process.argv[2] ?? 'camera-framing-shots').replaceAll('\\', '/');
const CHROME = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe']
    .find(file => fs.existsSync(file));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
const PAGE = { width: 3000, height: 1920 };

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
        '--use-fake-device-for-media-stream=device-count=2', '--use-fake-ui-for-media-stream',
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
const profile = fs.mkdtempSync(`${os.tmpdir().replaceAll('\\', '/')}/camframe-`);
const { chrome, port } = await launchChrome(profile);
try {
    fs.mkdirSync(OUT, { recursive: true });
    const send = await connect(port);
    const evaluate = async expression => {
        const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
        if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
        return result.value;
    };
    const waitFor = async (expression, label) => {
        for (let i = 0; i < 300; i++) {
            if (await evaluate(expression)) return;
            await new Promise(r => setTimeout(r, 100));
        }
        throw new Error(`timed out waiting for ${label}`);
    };
    const ready = () => waitFor('Boolean(window._app?.columnManager?.managers && window._app.videoElement?.videoWidth > 0)', 'the dual page and a camera frame');
    const click = label => evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent === ${JSON.stringify(label)}).click()`);
    const stage = async () => JSON.parse(await evaluate(`import("/js/config.js").then(m => JSON.stringify({
        key: window._app.activeCameraKey,
        line: document.querySelector('.framing-camera')?.textContent,
        landscapeMode: m.CONFIG.framing.landscape.mode,
        portraitRotation: m.CONFIG.framing.portrait.rotation,
        portraitTurns: window._app.columnManager.managers[1].columns[0].sprite.rotation / (Math.PI / 2),
        cameraTurns: m.CONFIG.columns.rotationSteps,
    }))`));
    const nextCamera = async () => {
        const before = await evaluate('window._app.activeCameraKey');
        await evaluate('window._app.nextCamera()');
        await waitFor(`window._app.activeCameraKey !== ${JSON.stringify(before)} && window._app.videoElement?.videoWidth > 0`, 'key 0 to the other camera');
        await new Promise(r => setTimeout(r, 400));
    };
    const shoot = async name => {
        await evaluate('window._app.panel.element.style.display = "none"');
        await new Promise(r => setTimeout(r, 600));
        const { data } = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, ...PAGE, scale: 1 } });
        fs.writeFileSync(`${OUT}/${name}.png`, Buffer.from(data, 'base64'));
        await evaluate('window._app.panel.element.style.display = ""');
    };

    await send('Page.enable');
    await send('Emulation.setDeviceMetricsOverride', { ...PAGE, deviceScaleFactor: 1, mobile: false });
    await send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/?dual` });
    await ready();

    const a = await stage();
    await click('Vertical');
    await click('270°');
    await nextCamera();
    const b = await stage();
    assert.notEqual(b.key, a.key, 'key 0 reached the second camera');
    assert.equal(b.portraitRotation, 0, 'a camera never framed starts at 0');
    await click('0°');
    await click('Horizontal');
    await click('Una imagen');

    const report = { cameras: [a.key, b.key], checks: [] };
    for (let round = 0; round < 2; round++) {
        await nextCamera();
        const first = await stage();
        assert.deepEqual([first.key, first.portraitRotation, first.landscapeMode], [a.key, 270, 'repeat'], `round ${round}: ${a.key} keeps its 270`);
        assert.equal(first.portraitTurns, (first.cameraTurns + 3) % 4, 'and the vertical view draws it');
        assert.equal(first.line, `Cámara: ${a.key}`);
        await shoot(`round${round}-${a.key}`);
        await nextCamera();
        const second = await stage();
        assert.deepEqual([second.key, second.portraitRotation, second.landscapeMode], [b.key, 0, 'single'], `round ${round}: ${b.key} keeps its 0 and Una imagen`);
        await shoot(`round${round}-${b.key}`);
        report.checks.push({ round, [a.key]: first, [b.key]: second });
    }

    await send('Page.reload');
    await ready();
    const expected = { [a.key]: [270, 'repeat'], [b.key]: [0, 'single'] };
    for (let i = 0; i < 2; i++) {
        const now = await stage();
        assert.deepEqual([now.portraitRotation, now.landscapeMode], expected[now.key], `after reload ${now.key} keeps its framing`);
        await shoot(`reload-${now.key}`);
        report.checks.push({ reload: now });
        if (i === 0) await nextCamera();
    }
    console.log(JSON.stringify(report, null, 2));
} finally {
    chrome.kill();
    server.close();
}
