// Checks the clip key (/ on both layouts), its post to serve.py, the notices for every answer and clip event, and
// that live mode relays it. Run: node --test tests/test_clip_key.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveShortcut } from '../js/shortcuts.js';
import { StreamLightApp } from '../js/app.js';
import { clipEventNotice, clipSaveNotice, createClipNotice, postClipSave } from '../js/clip-control.js';
import { installFakeDom } from './helpers/fake-dom.mjs';

const keystroke = (key, code, shiftKey = false) => ({ id: `${code}/${shiftKey ? 'shift' : 'none'}`, key, code, shiftKey, ctrlKey: false, altKey: false });

function clipApp() {
    const saves = [];
    return { saves, saveClip: (key) => saves.push(key) };
}

async function withFetch(answer, run) {
    const posted = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = async (path, init) => {
        posted.push([path, init.headers['Content-Type'], JSON.parse(init.body)]);
        return answer();
    };
    try {
        return [await run(), posted];
    } finally {
        globalThis.fetch = realFetch;
    }
}

test('/ saves a clip on the Latin American layout (Shift+7) and on US (its own key), naming the keystroke', () => {
    const app = clipApp();
    resolveShortcut({ ...keystroke('/', 'Digit7', true), vk: 0x37, scan: 0x08 })(app);
    resolveShortcut({ ...keystroke('/', 'Slash'), keyCode: 0xBF })(app);
    assert.deepEqual(app.saves, ['"/" Digit7 vk=0x37 scan=0x08 hook', '"/" Slash vk=0xBF page']);
});

test('the hook relays Shift+7 as the clip key and leaves 7, Ctrl+/ and Alt+/ alone', () => {
    const candidates = [keystroke('7', 'Digit7'), keystroke('/', 'Digit7', true), keystroke('}', 'Backslash')];
    const bound = candidates.filter((k) => resolveShortcut(k) !== null).map((k) => k.id);
    assert.deepEqual(bound, ['Digit7/shift']);
    assert.equal(resolveShortcut({ ...keystroke('/', 'Slash'), ctrlKey: true }), null);
    assert.equal(resolveShortcut({ ...keystroke('/', 'Slash'), altKey: true }), null);
});

test('the app posts the clip key to serve.py as JSON and returns its answer', async () => {
    const [result, posted] = await withFetch(
        () => ({ ok: true, status: 200, json: async () => ({ status: 'saving', replay: false }) }),
        () => postClipSave('"/" Slash page'));
    assert.deepEqual(posted, [['/clip', 'application/json', { key: '"/" Slash page' }]]);
    assert.deepEqual(result, { status: 'saving', replay: false });
});

test('serve.py out of reach or without a saver reads as offline', async () => {
    const [refused] = await withFetch(() => ({ ok: false, status: 409 }), () => postClipSave());
    assert.equal(refused.status, 'offline');
    const [failed] = await withFetch(() => { throw new TypeError('Failed to fetch'); }, () => postClipSave());
    assert.equal(failed.status, 'offline');
});

test('every answer from serve.py has its own notice; only saving is a success', () => {
    assert.deepEqual(clipSaveNotice({ status: 'saving', replay: false }), { text: 'Guardando clip…', ok: true });
    assert.deepEqual(clipSaveNotice({ status: 'saving', replay: true }), { text: 'Guardando clip… + Replay Buffer', ok: true });
    assert.deepEqual(clipSaveNotice({ status: 'obs-closed', replay: false }), { text: 'OBS no conectado', ok: false });
    assert.deepEqual(clipSaveNotice({ status: 'backtrack-off', replay: false }),
        { text: 'Backtrack apagado: actívalo en el dock Vertical de OBS', ok: false });
    for (const status of ['no-aitum', 'websocket-off', 'no-config', 'auth-failed', 'busy', 'error', 'offline', 'new-thing']) {
        const notice = clipSaveNotice({ status, replay: false });
        assert.equal(notice.ok, false, status);
        assert.ok(notice.text.length > 0, status);
    }
});

test('clip events name the file OBS wrote and the name it got', () => {
    assert.deepEqual(clipEventNotice({ state: 'saved', file: 'Backtrack_2026-12-21_23-10-05.mp4' }),
        { text: 'Clip guardado: Backtrack_2026-12-21_23-10-05.mp4', ok: true });
    assert.deepEqual(clipEventNotice({ state: 'named', file: 'reel-21dic-23-10-A-B+C-D.mp4' }),
        { text: 'Clip nombrado: reel-21dic-23-10-A-B+C-D.mp4', ok: true });
    assert.deepEqual(clipEventNotice({ state: 'missing', file: null }), { text: 'OBS no escribió el clip', ok: false });
});

test('a notice shows, turns red on failure and hides after six seconds; a new one restarts the timer', () => {
    const document = installFakeDom();
    const element = document.createElement('div');
    element.hidden = true;
    const timers = { pending: [], setTimeout(run, ms) { this.pending.push([run, ms]); return this.pending.length; }, clearTimeout() {} };
    const show = createClipNotice(element, timers);

    show({ text: 'OBS no conectado', ok: false });
    assert.equal(element.textContent, 'OBS no conectado');
    assert.equal(element.hidden, false);
    assert.ok(element.classList.contains('error'));
    show({ text: 'Guardando clip…', ok: true });
    assert.ok(!element.classList.contains('error'));
    assert.deepEqual(timers.pending.map(([, ms]) => ms), [6000, 6000]);
    timers.pending.at(-1)[0]();
    assert.equal(element.hidden, true);
});

test('the app shows serve.py\'s answer and the namer\'s events in the clip notice', async () => {
    const app = new StreamLightApp();
    const shown = [];
    app.clipNotice = (notice) => shown.push(notice.text);
    await withFetch(() => ({ ok: true, status: 200, json: async () => ({ status: 'backtrack-off', replay: false }) }),
        () => app.saveClip('k'));
    app.onClipEvent({ state: 'saved', file: 'Backtrack_x.mp4' });
    assert.deepEqual(shown, ['Backtrack apagado: actívalo en el dock Vertical de OBS', 'Clip guardado: Backtrack_x.mp4']);
});
