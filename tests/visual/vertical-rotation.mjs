// ?dual screenshots of both views' Rotación and modes, asserting neither view's turn moves the other. Needs Chrome and internet (pixi loads from a CDN).
// Run: node tests/visual/vertical-rotation.mjs <output-dir>
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..').replaceAll('\\', '/');
const OUT = path.resolve(process.argv[2] ?? 'vertical-rotation-shots').replaceAll('\\', '/');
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
const profile = fs.mkdtempSync(`${os.tmpdir().replaceAll('\\', '/')}/vrot-`);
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

    await send('Page.enable');
    await send('Emulation.setDeviceMetricsOverride', { ...PAGE, deviceScaleFactor: 1, mobile: false });
    await send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/?dual` });
    await waitFor('Boolean(window._app?.columnManager?.managers && window._app.videoElement?.videoWidth > 0)', 'the dual page and a camera frame');

    const viewState = index => evaluate(`JSON.stringify(window._app.columnManager.managers[${index}].columns.map(
        c => [c.sprite.rotation, c.sprite.scale.x, c.sprite.scale.y, c.sprite.x, c.sprite.y, c.container.x, c.container.y]))`);
    const landscapeState = () => viewState(0);
    const viewTurn = index => evaluate(`window._app.columnManager.managers[${index}].columns[0].sprite.rotation / (Math.PI / 2)`);
    const portraitTurn = () => viewTurn(1);
    const click = label => evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent === ${JSON.stringify(label)}).click()`);
    const shoot = async (name, area = PAGE) => {
        await evaluate('window._app.panel.element.style.display = "none"');
        await new Promise(r => setTimeout(r, 600));
        const { data } = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, ...area, scale: 1 } });
        fs.writeFileSync(`${OUT}/${name}.png`, Buffer.from(data, 'base64'));
    };

    const cameraTurns = await evaluate('import("/js/config.js").then(m => ((m.CONFIG.columns.rotationSteps % 4) + 4) % 4)');
    const baseline = await landscapeState();
    const report = { cameraTurns, shots: [] };
    await shoot('dual-horizontal-repeat-factory', { width: 1920, height: 1080 });
    report.shots.push({ view: 'landscape', mode: 'repeat', angle: 0, file: `${OUT}/dual-horizontal-repeat-factory.png` });
    await click('Vertical');
    for (const angle of [0, 90, 180, 270]) {
        await click(`${angle}°`);
        await new Promise(r => setTimeout(r, 300));
        assert.equal(await portraitTurn(), (cameraTurns + angle / 90) % 4, `portrait turn at ${angle}`);
        assert.equal(await landscapeState(), baseline, `landscape unchanged at ${angle}`);
        await shoot(`dual-vertical-${angle}`);
        if (angle === 0 || angle === 270) await shoot(`dual-horizontal-only-vertical-${angle}`, { width: 1920, height: 1080 });
        report.shots.push({ angle, portraitQuarterTurns: await portraitTurn(), file: `${OUT}/dual-vertical-${angle}.png` });
    }
    report.landscapeUnchanged = true;

    await click('0°');
    const portraitBaseline = await viewState(1);
    await click('Horizontal');
    await click('Una imagen');
    for (const angle of [90, 270]) {
        await click(`${angle}°`);
        await new Promise(r => setTimeout(r, 300));
        assert.equal(await viewTurn(0), (cameraTurns + angle / 90) % 4, `landscape single turn at ${angle}`);
        assert.equal(await viewState(1), portraitBaseline, `portrait unchanged by the landscape ${angle}`);
        await shoot(`dual-horizontal-single-${angle}`, { width: 1920, height: 1080 });
        report.shots.push({ view: 'landscape', mode: 'single', angle, file: `${OUT}/dual-horizontal-single-${angle}.png` });
    }
    report.portraitUnchangedByLandscape = true;
    console.log(JSON.stringify(report, null, 2));
} finally {
    chrome.kill();
    server.close();
}
