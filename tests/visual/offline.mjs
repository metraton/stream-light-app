// Both pages and the Stream Health dock in headless Chrome with every other host blocked: they load, render and request nothing remote.
// Run: node tests/visual/offline.mjs <output-dir>. Needs Chrome and Python (it serves the pages with serve.py's file server).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.resolve(process.argv[2] ?? 'offline-shots');
const CHROME = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe']
    .find(file => fs.existsSync(file));
const SERVER = 'import serve; s = serve.make_server(serve.Bridge(lambda: []), 0); print(s.server_address[1], flush=True); s.serve_forever()';
const PAGES = [
    { name: 'dual', path: '/?dual', width: 3000, height: 1920, stage: true },
    { name: 'plain', path: '/', width: 1920, height: 1080, stage: true },
    { name: 'monitor', path: '/monitor/', width: 420, height: 800, stage: false },
];

const server = spawn('python', ['-c', SERVER], { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] });
const origin = `http://127.0.0.1:${String((await once(server.stdout, 'data'))[0]).trim()}`;
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'offline-'));
const chrome = spawn(CHROME, [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
    '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--hide-scrollbars', 'about:blank',
], { stdio: 'ignore' });

try {
    fs.mkdirSync(OUT, { recursive: true });
    const portFile = path.join(profile, 'DevToolsActivePort');
    for (let i = 0; i < 100 && !fs.existsSync(portFile); i++) await new Promise(r => setTimeout(r, 100));
    const port = fs.readFileSync(portFile, 'utf8').split('\n')[0];
    const target = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json();
    const socket = new WebSocket(target.webSocketDebuggerUrl);
    await once(socket, 'open');

    const pending = new Map();
    let requests = [];
    let failures = [];
    socket.addEventListener('message', ({ data }) => {
        const { id, method, params, result, error } = JSON.parse(data);
        if (method === 'Network.requestWillBeSent') requests.push(params.request.url);
        if (method === 'Network.loadingFailed' && !params.canceled) failures.push(params.errorText);
        if (method === 'Runtime.exceptionThrown') failures.push(params.exceptionDetails.exception?.description ?? params.exceptionDetails.text);
        if (error) pending.get(id)?.reject(new Error(error.message));
        else pending.get(id)?.resolve(result);
    });
    let lastId = 0;
    const send = (method, params = {}) => new Promise((resolve, reject) => {
        pending.set(++lastId, { resolve, reject });
        socket.send(JSON.stringify({ id: lastId, method, params }));
    });
    const evaluate = async expression => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result.value;
    const waitFor = async (expression, label) => {
        for (let i = 0; i < 300; i++) {
            if (await evaluate(expression)) return;
            await new Promise(r => setTimeout(r, 100));
        }
        throw new Error(`timed out waiting for ${label}`);
    };

    for (const domain of ['Page', 'Network', 'Runtime']) await send(`${domain}.enable`);
    assert.equal(await evaluate(`fetch('https://cdn.jsdelivr.net/', { mode: 'no-cors' }).then(() => 'reached', () => 'blocked')`), 'blocked');

    for (const page of PAGES) {
        requests = [];
        failures = [];
        await send('Emulation.setDeviceMetricsOverride', { width: page.width, height: page.height, deviceScaleFactor: 1, mobile: false });
        const started = Date.now();
        await send('Page.navigate', { url: origin + page.path });
        if (page.stage) {
            await waitFor('Boolean(window._app?.columnManager)', `the ${page.name} stage`);
            await waitFor(`[...document.fonts].some(face => face.family.includes('Fredoka') && face.status === 'loaded')`, 'the Fredoka face');
            for (const type of ['keyDown', 'keyUp']) {
                await send('Input.dispatchKeyEvent', { type, key: '9', code: 'Digit9', text: type === 'keyDown' ? '9' : undefined, windowsVirtualKeyCode: 0x39 });
            }
        }
        const readyMs = Date.now() - started;
        await new Promise(r => setTimeout(r, 2500));
        const { data } = await send('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync(path.join(OUT, `${page.name}.png`), Buffer.from(data, 'base64'));

        const remote = requests.filter(url => !url.startsWith(origin) && !/^(?:data|blob):/.test(url));
        console.log(JSON.stringify({ page: page.name, readyMs, requests: requests.length, remote, failures }));
        assert.deepEqual(remote, []);
        assert.deepEqual(failures, []);
    }
} finally {
    chrome.kill();
    server.kill();
}
