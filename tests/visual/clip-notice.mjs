// The clip notice in headless Chrome against a stand-in /clip, on ?dual (outside both OBS crops) and the plain page.
// Run: node tests/visual/clip-notice.mjs <output-dir>. Needs Chrome and internet (pixi loads from a CDN).
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..').replaceAll('\\', '/');
const OUT = path.resolve(process.argv[2] ?? 'clip-notice-shots').replaceAll('\\', '/');
const CHROME = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe']
    .find(file => fs.existsSync(file));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
const PAGES = [
    { name: 'dual', query: '?dual', width: 3000, height: 1920 },
    { name: 'plain', query: '', width: 1920, height: 1080 },
];
// The README's crops of the ?dual Browser Source: Scene keeps 0,0 1920x1080, Vertical Scene keeps 1920,0 1080x1920.
const CROPS = [{ x: 0, y: 0, width: 1920, height: 1080 }, { x: 1920, y: 0, width: 1080, height: 1920 }];

const clip = { answer: { status: 'obs-closed', replay: false }, posts: [] };

function serve() {
    const server = http.createServer((req, res) => {
        if (req.method === 'POST' && req.url === '/clip') {
            let body = '';
            req.on('data', chunk => { body += chunk; });
            req.on('end', () => {
                clip.posts.push(JSON.parse(body));
                res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(clip.answer));
            });
            return;
        }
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

const inside = (rect, crop) => rect.x < crop.x + crop.width && rect.x + rect.width > crop.x
    && rect.y < crop.y + crop.height && rect.y + rect.height > crop.y;

const server = await serve();
const profile = fs.mkdtempSync(`${os.tmpdir().replaceAll('\\', '/')}/clipnotice-`);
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
    const notice = () => evaluate(`(() => {
        const element = document.getElementById('clip-notice');
        const r = element.getBoundingClientRect();
        return { text: element.textContent, hidden: element.hidden, error: element.classList.contains('error'),
            rect: { x: r.x, y: r.y, width: r.width, height: r.height } };
    })()`);
    const pressSlash = async () => {
        for (const type of ['keyDown', 'keyUp']) {
            await send('Input.dispatchKeyEvent', { type, key: '/', code: 'Slash', text: type === 'keyDown' ? '/' : undefined, windowsVirtualKeyCode: 0xBF });
        }
    };

    await send('Page.enable');
    const report = [];
    for (const page of PAGES) {
        await send('Emulation.setDeviceMetricsOverride', { width: page.width, height: page.height, deviceScaleFactor: 1, mobile: false });
        await send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/${page.query}` });
        await waitFor('Boolean(window._app?.columnManager)', `the ${page.name} page`);
        await evaluate('window._app.panel.element.style.display = "none"');
        const shoot = async name => {
            await new Promise(r => setTimeout(r, 400));
            const { data } = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: page.width, height: page.height, scale: 1 } });
            fs.writeFileSync(`${OUT}/${page.name}-${name}.png`, Buffer.from(data, 'base64'));
        };

        clip.answer = { status: 'obs-closed', replay: false };
        await pressSlash();
        await waitFor(`document.getElementById('clip-notice').textContent === 'OBS no conectado'`, 'the OBS no conectado notice');
        const failed = await notice();
        assert.equal(failed.error, true);
        await shoot('obs-no-conectado');

        clip.answer = { status: 'saving', replay: false };
        await pressSlash();
        await waitFor(`document.getElementById('clip-notice').textContent === 'Guardando clip…'`, 'the Guardando clip notice');
        const saving = await notice();
        assert.equal(saving.error, false);
        await shoot('guardando');

        await evaluate(`window._app.onClipEvent({ state: 'saved', file: 'Backtrack_2026-12-21_23-10-05.mp4' })`);
        const saved = await notice();
        assert.equal(saved.text, 'Clip guardado: Backtrack_2026-12-21_23-10-05.mp4');
        await shoot('clip-guardado');

        const outside = CROPS.every(crop => !inside(saved.rect, crop));
        if (page.name === 'dual') assert.ok(outside, `the ?dual notice ${JSON.stringify(saved.rect)} is outside both OBS crops`);
        report.push({ page: page.name, failed, saving, saved, outsideBothCrops: outside });
    }
    assert.deepEqual(clip.posts.map(post => post.key), Array(4).fill('"/" Slash vk=0xBF page'));
    console.log(JSON.stringify(report, null, 2));
} finally {
    chrome.kill();
    server.close();
}
