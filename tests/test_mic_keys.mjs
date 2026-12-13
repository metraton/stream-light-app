// Checks the OBS mic keys (' down, ¿ up: right of 0 on the Latin American layout), + and ´ still BPM,
// the posts to serve.py and the Micrófonos section. Run: node --test tests/test_mic_keys.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveShortcut } from '../js/shortcuts.js';
import { StreamLightApp } from '../js/app.js';
import { micLevel, micStatusText } from '../js/mic-control.js';
import { createMicControls } from '../js/panel/mic-controls.js';
import { installFakeDom } from './helpers/fake-dom.mjs';

const keystroke = (key, code, shiftKey = false) => ({ id: `${code}/${shiftKey ? 'shift' : 'none'}`, key, code, shiftKey, ctrlKey: false, altKey: false });

function micApp() {
    const steps = [];
    return { steps, stepMics: (direction, key) => steps.push([direction, key]) };
}

test("' fades the mics down and ¿ fades them up, naming the keystroke for serve.py's log", () => {
    const app = micApp();
    resolveShortcut({ ...keystroke("'", 'Minus'), vk: 0xDB, scan: 0x0C })(app);
    resolveShortcut({ ...keystroke('¿', 'Equal'), keyCode: 0xDD })(app);
    assert.deepEqual(app.steps, [[-1, `"'" Minus vk=0xDB scan=0x0C hook`], [1, '"¿" Equal vk=0xDD page']]);
});

test('´ and every other key that is not the plain \' or ¿ leaves the mics alone', () => {
    for (const k of [keystroke('Dead', 'BracketLeft'), keystroke('´', 'BracketLeft'), keystroke('¨', 'BracketLeft', true),
        keystroke('+', 'BracketRight'), keystroke('{', 'Quote'), keystroke('-', 'Minus'), keystroke('=', 'Equal'),
        keystroke("'", 'Quote')]) {
        const action = resolveShortcut(k);
        if (action) action({ sequencer: { bpm: 120, setBPM() {} }, refreshPanel() {}, stepMics() { throw new Error(`${k.key} hit the mics`); } });
    }
});

test('Shift on those keys (? and ¡) and Ctrl or Alt stay unbound', () => {
    assert.equal(resolveShortcut(keystroke('?', 'Minus', true)), null);
    assert.equal(resolveShortcut(keystroke('¡', 'Equal', true)), null);
    assert.equal(resolveShortcut({ ...keystroke("'", 'Minus'), ctrlKey: true }), null);
    assert.equal(resolveShortcut({ ...keystroke('¿', 'Equal'), altKey: true }), null);
});

test('the hook relays exactly the two plain mic keys among those keystrokes', () => {
    const candidates = [
        keystroke("'", 'Minus'), keystroke('?', 'Minus', true),
        keystroke('¿', 'Equal'), keystroke('¡', 'Equal', true),
    ];
    const bound = candidates.filter((k) => resolveShortcut(k) !== null).map((k) => k.id);
    assert.deepEqual(bound, ['Minus/none', 'Equal/none']);
});

test('+ and ´ stay BPM up and down', () => {
    const app = { sequencer: { bpm: 120, setBPM(v) { this.bpm = v; } }, refreshPanel() {}, stepMics() { throw new Error('mic'); } };
    resolveShortcut(keystroke('+', 'BracketRight'))(app);
    resolveShortcut(keystroke('Dead', 'BracketLeft'))(app);
    resolveShortcut(keystroke('´', 'BracketLeft'))(app);
    assert.equal(app.sequencer.bpm, 119);
});

test('the app posts each step to serve.py as JSON', async () => {
    const posted = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = async (path, init) => {
        posted.push([path, init.headers['Content-Type'], JSON.parse(init.body)]);
        return { status: 204 };
    };
    try {
        const app = new StreamLightApp();
        await app.stepMics(-1);
        await app.setMicCeiling('Mic/Aux', -4);
    } finally {
        globalThis.fetch = realFetch;
    }
    assert.deepEqual(posted, [
        ['/mic', 'application/json', { step: -1, key: '?' }],
        ['/mic/ceiling', 'application/json', { input: 'Mic/Aux', db: -4 }],
    ]);
});

const STATE = {
    status: 'connected', position: 9, steps: 10,
    mics: [
        { name: 'Mic/Aux', levelDb: -3, ceilingDb: 0, fill: 0.9, muted: false },
        { name: 'Iriun mic', levelDb: null, ceilingDb: -6, fill: 0, muted: true },
    ],
};

test('status and level texts', () => {
    assert.equal(micStatusText(null), 'sin conexión con serve.py');
    assert.equal(micStatusText({ status: 'obs-closed', mics: [] }), 'OBS no está abierto: las teclas del mic no hacen nada');
    assert.equal(micStatusText(STATE), 'OBS conectado · nivel 9/10');
    assert.deepEqual(micLevel(STATE.mics[0]), { label: '-3.0 dB', fill: 0.9 });
    assert.deepEqual(micLevel(STATE.mics[1]), { label: 'silencio', fill: 0 });
});

test('the Micrófonos section lists each controlled mic and sends an edited Máximo', () => {
    const document = installFakeDom();
    const ceilings = [];
    const app = { micState: STATE, setMicCeiling: (name, db) => ceilings.push([name, db]) };
    const section = document.createElement('div');
    const refresh = createMicControls(section, app);

    const rows = section.findAll('mic-row');
    assert.deepEqual(rows.map((row) => row.findAll('mic-name')[0].textContent), ['Mic/Aux', 'Iriun mic']);
    assert.deepEqual(rows.map((row) => row.findAll('mic-level')[0].textContent), ['-3.0 dB', 'silencio']);

    const ceiling = rows[0].children[3];
    assert.equal(ceiling.value, '0.0');
    ceiling.value = '-4.5';
    ceiling.fire('change');
    assert.deepEqual(ceilings, [['Mic/Aux', -4.5]]);

    app.micState = { status: 'obs-closed', position: null, steps: 10, mics: [] };
    refresh();
    assert.equal(section.findAll('mic-row').length, 0);
    assert.equal(section.children[0].textContent, 'OBS no está abierto: las teclas del mic no hacen nada');
});
