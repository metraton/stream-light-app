// start-stream-light.ps1 against the real serve.py and a stand-in obs64.exe, so OBS and its settings are never touched.
// Run: node tests/visual/launcher.mjs, with Stream Light and OBS closed. It takes port 8080 and closes only what it started.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const LAUNCHER = path.join(ROOT, 'start-stream-light.ps1');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'launcher-'));
const OBS = path.join(scratch, 'obs64.exe');

// Like OBS's Browser Source, the stand-in keeps /events open for as long as the app runs.
const OBS_SOURCE = `
using System.IO; using System.Net; using System.Threading;
static class Obs { static void Main() { while (true) {
    try { using (var page = WebRequest.Create("http://127.0.0.1:8080/events").GetResponse().GetResponseStream()) while (page.ReadByte() >= 0) {} }
    catch (WebException) {} catch (IOException) {}
    Thread.Sleep(300);
} } }`;

// This module shadows pyrekordbox, so every case runs as on a PC where it is not installed.
fs.mkdirSync(path.join(scratch, 'no-packages'));
fs.writeFileSync(path.join(scratch, 'no-packages', 'pyrekordbox.py'), `raise ImportError('not installed', name='pyrekordbox')\n`);
const env = { ...process.env, PYTHONPATH: path.join(scratch, 'no-packages') };

function powershell(args) {
    const run = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', ...args], { encoding: 'utf8', env, timeout: 90_000 });
    return { code: run.status, out: `${run.stdout}${run.stderr}`.trim() };
}
const query = command => powershell(['-Command', command]).out.split(/\r?\n/).filter(Boolean).map(Number);
const serverPids = () => query('Get-NetTCPConnection -LocalPort 8080 -State Listen -ErrorAction SilentlyContinue | ForEach-Object OwningProcess');
const obsPids = () => query('Get-Process obs64 -ErrorAction SilentlyContinue | ForEach-Object Id');
const launch = (...args) => powershell(['-File', LAUNCHER, '-Console', '-ObsPath', OBS, ...args]);
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

async function closeAll() {
    for (const pid of [...obsPids(), ...serverPids()]) process.kill(pid);
    await pause(500);
}

const report = (name, result) => console.log(`${name}\n    exit ${result.code}; app ${JSON.stringify(serverPids())}; obs ${JSON.stringify(obsPids())}; ${result.out || '(no message)'}`);

assert.deepEqual([...serverPids(), ...obsPids()], [], 'close Stream Light and OBS first');
fs.writeFileSync(path.join(scratch, 'obs.cs'), OBS_SOURCE);
const built = powershell(['-Command', `Add-Type -Path '${path.join(scratch, 'obs.cs')}' -OutputAssembly '${OBS}' -OutputType WindowsApplication`]);
assert.ok(fs.existsSync(OBS), built.out);

try {
    const other = http.createServer((_, res) => res.end('another program'));
    other.listen(8080, '127.0.0.1');
    await once(other, 'listening');
    const holder = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', LAUNCHER, '-Console', '-ObsPath', OBS], { env });
    let heldOut = '';
    holder.stdout.on('data', data => { heldOut += data; });
    const [heldCode] = await once(holder, 'close');
    report('port 8080 held by another program', { code: heldCode, out: heldOut.trim() });
    assert.equal(heldCode, 1);
    assert.match(heldOut, /8080.*\(node, PID \d+\)/);
    assert.deepEqual(obsPids(), []);
    other.closeAllConnections();
    other.close();
    await once(other, 'close');

    let result = powershell(['-File', LAUNCHER, '-Console', '-ObsPath', path.join(scratch, 'missing.exe')]);
    report('OBS not installed', result);
    assert.equal(result.code, 1);
    assert.match(result.out, /missing\.exe/);
    assert.deepEqual(serverPids(), []);

    result = launch('-AppOnly');
    report('app alone, nothing running', result);
    assert.equal(result.code, 0);
    assert.match(result.out, /\[Open\] http:\/\/localhost:8080\//);
    const app = serverPids();
    assert.equal(app.length, 1);
    assert.deepEqual(obsPids(), []);

    const tab = http.get('http://127.0.0.1:8080/events');
    await once(tab, 'response');
    result = launch();
    report('then OBS, with the page still open in a browser', result);
    assert.equal(result.code, 0);
    assert.match(result.out, /navegador \(node\)/);
    assert.deepEqual(serverPids(), app);
    const obs = obsPids();
    assert.equal(obs.length, 1);
    tab.on('error', () => {});
    tab.destroy();
    await pause(1000);

    result = launch();
    report('OBS shortcut again', result);
    assert.deepEqual([result.code, result.out], [0, '']);
    assert.deepEqual([serverPids(), obsPids()], [app, obs]);

    result = launch('-AppOnly');
    report('app alone while OBS shows the page', result);
    assert.equal(result.code, 0);
    assert.match(result.out, /dentro de OBS/);
    assert.doesNotMatch(result.out, /\[Open\]/);

    process.kill(app[0]);
    await pause(500);
    result = launch();
    report('OBS already open, app not running', result);
    assert.equal(result.code, 0);
    assert.match(result.out, /ya estaba abierto antes/);
    assert.equal(serverPids().length, 1);
    assert.deepEqual(obsPids(), obs);
    await closeAll();

    spawn(OBS, [], { stdio: 'ignore' });
    await pause(500);
    result = launch();
    report('OBS already open without the camera flag', result);
    assert.equal(result.code, 1);
    assert.match(result.out, /sin permiso/);
    await closeAll();

    const twice = [1, 2].map(() => spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', LAUNCHER, '-Console', '-ObsPath', OBS], { env, stdio: 'ignore' }));
    const codes = (await Promise.all(twice.map(child => once(child, 'exit')))).map(([code]) => code);
    report('OBS shortcut twice at the same moment', { code: codes.join(' and '), out: '' });
    assert.deepEqual(codes, [0, 0]);
    assert.equal(serverPids().length, 1);
    assert.equal(obsPids().length, 1);
    console.log('all launcher cases passed');
} finally {
    await closeAll();
}
