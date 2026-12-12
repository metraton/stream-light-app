// Checks the key-9 text overlay's pure logic: saved phrases, settings restore
// for presets, fade timing, the seeded neon flicker and the key binding.
// No browser: storage is a Map. Run: node --test tests/test_text_overlay.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    MAX_PHRASE_LENGTH, PHRASES_KEY, PHRASES_VERSION_KEY, SEED_PHRASES, FADE_MS, TEXT_SIZE, TEXT_WORD_SPACING, TEXT_OPACITY,
    normalizePhrase, addPhrase, removePhrase, loadPhrases, savePhrases,
    defaultTextSettings, restoreTextSettings, fadeDuration, fadeAlpha,
    flickerEvents, flickerLevel, pulseGlow, wordSpacingPx, textColor, TEXT_COLOR_MODES,
} from '../js/overlay-text.js';
import { resolveShortcut } from '../js/shortcuts.js';
import { installFakeDom } from './helpers/fake-dom.mjs';
import { createTextControls, COLOR_MODES as TEXT_PANEL_COLOR_MODES } from '../js/panel/text-controls.js';
import { Overlay, drawDoubleOutline } from '../js/overlay.js';
import { CONFIG } from '../js/config.js';

function memoryStorage(initial = {}) {
    const items = new Map(Object.entries(initial));
    return {
        getItem: key => (items.has(key) ? items.get(key) : null),
        setItem: (key, value) => items.set(key, String(value)),
    };
}

// Runs `draw` against a canvas whose context records the strings stroked and
// measures 50 px per character plus its wordSpacing per space, as a browser does.
function withFakeCanvas(draw) {
    const ctx = {
        stroked: [],
        wordSpacing: '0px',
        measureText(text) {
            const spaces = text.split(' ').length - 1;
            return { width: text.length * 50 + spaces * parseFloat(this.wordSpacing) };
        },
        strokeText(text) { this.stroked.push(text); },
    };
    const previous = globalThis.document;
    globalThis.document = { createElement: () => (ctx.canvas = { width: 0, height: 0, getContext: () => ctx }) };
    try {
        draw();
    } finally {
        globalThis.document = previous;
    }
    return ctx;
}

const key = (k, code, mods = {}) => ({ key: k, code, shiftKey: false, ctrlKey: false, altKey: false, ...mods });

test('a phrase is trimmed, inner spaces kept as typed, and rejected when empty or too long', () => {
    assert.equal(normalizePhrase('  FLASH   LIGHT \n'), 'FLASH   LIGHT');
    assert.equal(normalizePhrase('STREAM  LIGHT'), 'STREAM  LIGHT');
    assert.equal(normalizePhrase('STREAM\t\nLIGHT'), 'STREAM  LIGHT');
    assert.equal(normalizePhrase('   '), null);
    assert.equal(normalizePhrase(42), null);
    assert.equal(normalizePhrase('x'.repeat(MAX_PHRASE_LENGTH)), 'x'.repeat(MAX_PHRASE_LENGTH));
    assert.equal(normalizePhrase('x'.repeat(MAX_PHRASE_LENGTH + 1)), null);
});

test('adding skips invalid phrases and duplicates regardless of case; removing ignores case', () => {
    let list = addPhrase([], ' NEON NIGHTS ');
    assert.deepEqual(list, ['NEON NIGHTS']);
    assert.deepEqual(addPhrase(list, 'NEON  NIGHTS'), ['NEON NIGHTS', 'NEON  NIGHTS'], 'a double space is a different phrase');
    assert.equal(addPhrase(list, 'neon nights'), list);
    assert.equal(addPhrase(list, ''), list);
    assert.equal(addPhrase(list, 'y'.repeat(MAX_PHRASE_LENGTH + 1)), list);
    list = addPhrase(list, 'DROP');
    assert.deepEqual(removePhrase(list, 'drop'), ['NEON NIGHTS']);
});

test('saved phrases start from the seeds, round-trip, and an emptied list stays empty', () => {
    const storage = memoryStorage();
    assert.deepEqual(loadPhrases(storage), SEED_PHRASES);
    savePhrases(addPhrase(loadPhrases(storage), 'ENCORE'), storage);
    assert.deepEqual(loadPhrases(storage), [...SEED_PHRASES, 'ENCORE']);
    savePhrases([], storage);
    assert.deepEqual(loadPhrases(storage), []);
});

test('corrupt stored phrases fall back to the seeds; invalid and duplicate entries are dropped', () => {
    for (const text of ['{not json', '"FLASH"', '42']) {
        assert.deepEqual(loadPhrases(memoryStorage({ [PHRASES_KEY]: text })), SEED_PHRASES, text);
    }
    const stored = JSON.stringify(['A', ' a ', '', 7, 'z'.repeat(MAX_PHRASE_LENGTH + 1), 'B']);
    assert.deepEqual(loadPhrases(memoryStorage({ [PHRASES_KEY]: stored })), ['STREAM LIGHT', 'ALTR.EG0', 'A', 'B']);
});

test('STREAM LIGHT is the default phrase on a fresh start: first seed and the phrase shown; ALTR.EG0 is second', () => {
    assert.deepEqual(SEED_PHRASES, ['STREAM LIGHT', 'ALTR.EG0', 'FLASH LIGHT', 'CANDLE LIGHT']);
    assert.equal(defaultTextSettings().phrase, 'STREAM LIGHT');
    assert.equal(restoreTextSettings(undefined).phrase, 'STREAM LIGHT');
    assert.deepEqual(loadPhrases(memoryStorage()).slice(0, 2), ['STREAM LIGHT', 'ALTR.EG0']);
});

test('a list from before any seed migration leads with STREAM LIGHT then ALTR.EG0, once, with no duplicate', () => {
    const lacking = memoryStorage({ [PHRASES_KEY]: JSON.stringify(['FLASH LIGHT', 'ENCORE']) });
    const migrated = ['STREAM LIGHT', 'ALTR.EG0', 'FLASH LIGHT', 'ENCORE'];
    assert.deepEqual(loadPhrases(lacking), migrated, 'both added to a list without them');
    assert.deepEqual(loadPhrases(lacking), migrated, 'not duplicated on reload');

    const holding = memoryStorage({
        [PHRASES_KEY]: JSON.stringify(['FLASH LIGHT', 'CANDLE LIGHT', 'STREAM LIGHT']),
        'streamlight-text-phrases-seeded': '3',
    });
    const holdingMigrated = ['STREAM LIGHT', 'ALTR.EG0', 'FLASH LIGHT', 'CANDLE LIGHT'];
    assert.deepEqual(loadPhrases(holding), holdingMigrated, 'moved to the front, one copy');
    assert.deepEqual(JSON.parse(holding.getItem(PHRASES_KEY)), holdingMigrated, 'saved migrated');

    const otherCase = memoryStorage({ [PHRASES_KEY]: JSON.stringify(['B', 'altr.eg0', 'stream light']) });
    assert.deepEqual(loadPhrases(otherCase), ['STREAM LIGHT', 'ALTR.EG0', 'B'], 'a copy in another case is not kept twice');

    savePhrases(removePhrase(loadPhrases(lacking), 'STREAM LIGHT'), lacking);
    assert.deepEqual(loadPhrases(lacking), ['ALTR.EG0', 'FLASH LIGHT', 'ENCORE'], 'a deletion after the move holds');
    assert.equal(lacking.getItem(PHRASES_VERSION_KEY), '2');

    const fresh = memoryStorage();
    savePhrases(removePhrase(loadPhrases(fresh), 'STREAM LIGHT'), fresh);
    assert.deepEqual(loadPhrases(fresh), ['ALTR.EG0', 'FLASH LIGHT', 'CANDLE LIGHT'], 'a new user deleting it keeps it deleted');
});

test('ALTR.EG0 joins a list already migrated for STREAM LIGHT once, second, and a later delete sticks', () => {
    const v1 = (phrases) => memoryStorage({ [PHRASES_KEY]: JSON.stringify(phrases), [PHRASES_VERSION_KEY]: '1' });

    const withoutStream = v1(['FLASH LIGHT', 'ENCORE']);
    assert.deepEqual(loadPhrases(withoutStream), ['FLASH LIGHT', 'ALTR.EG0', 'ENCORE'],
        'a STREAM LIGHT deleted after version 1 is not brought back');

    const holding = v1(['STREAM LIGHT', 'ENCORE', 'ALTR.EG0']);
    assert.deepEqual(loadPhrases(holding), ['STREAM LIGHT', 'ALTR.EG0', 'ENCORE'], 'moved to second, one copy');

    const empty = v1([]);
    assert.deepEqual(loadPhrases(empty), ['ALTR.EG0'], 'an emptied list gains it once');

    const kept = v1(['STREAM LIGHT', 'FLASH LIGHT']);
    savePhrases(removePhrase(loadPhrases(kept), 'ALTR.EG0'), kept);
    assert.deepEqual(loadPhrases(kept), ['STREAM LIGHT', 'FLASH LIGHT'], 'deleting it after the migration holds');
    assert.deepEqual(loadPhrases(kept), ['STREAM LIGHT', 'FLASH LIGHT']);
});

test('a double space survives from the typed phrase to the saved list and the drawn canvas', () => {
    const typed = 'STREAM  LIGHT';
    const storage = memoryStorage();
    savePhrases(addPhrase(loadPhrases(storage), typed), storage);
    assert.ok(loadPhrases(storage).includes(typed), 'saved and reloaded as typed');
    assert.equal(restoreTextSettings({ phrase: typed }).phrase, typed, 'a preset keeps it');

    const ctx = withFakeCanvas(() => drawDoubleOutline(typed, 160, 0));
    assert.deepEqual(ctx.stroked, [typed, typed], 'both outline strokes draw the two spaces');
});

test('the Texto factory defaults: size 260 of 80-360, spacing 52, opacity 28, Amarillo, Neón off, Centro, Fijo', () => {
    const defaults = defaultTextSettings();
    assert.deepEqual(
        [defaults.size, defaults.wordSpacing, defaults.opacity, defaults.colorMode, defaults.neon, defaults.position, defaults.beat],
        [260, 52, 28, 'yellow', false, 'center', 'fixed']);
    assert.deepEqual([TEXT_SIZE.min, TEXT_SIZE.max], [80, 360]);
    assert.ok(defaults.size < TEXT_SIZE.max, 'the default size is not pinned at the slider end');
});

test('word spacing adds a share of the size to each space and reaches the canvas', () => {
    assert.equal(wordSpacingPx(160, 0), 0);
    assert.equal(wordSpacingPx(160, 50), 80);
    assert.equal(withFakeCanvas(() => drawDoubleOutline('A B', 160, 0)).wordSpacing, '0px');
    const wide = withFakeCanvas(() => drawDoubleOutline('A B', 200, 50));
    assert.equal(wide.wordSpacing, '100px');
    assert.ok(wide.canvas.width > withFakeCanvas(() => drawDoubleOutline('A B', 200, 0)).canvas.width, 'the canvas widens');
});

function tickedOverlay(settings) {
    const saved = { ...CONFIG.text };
    try {
        const overlay = new Overlay({ screen: { width: 1920, height: 1080 } });
        overlay.container = { visible: false, alpha: 0 };
        overlay.sprite = {};
        overlay.halo = {};
        overlay.glow = {};
        overlay.neonGlow = {};
        overlay.setVisible(true, 0);
        Object.assign(CONFIG.text, { beat: 'fixed' }, settings);
        overlay.tick(FADE_MS, 0);
        return overlay;
    } finally {
        Object.assign(CONFIG.text, saved);
    }
}

test('the text opacity scales the faded-in text and its glow; 100% is fully lit', () => {
    assert.equal(tickedOverlay({ opacity: 50 }).container.alpha, 0.5);
    assert.equal(tickedOverlay({ opacity: 100 }).container.alpha, 1);
});

test('the text is Amarillo, Blanco or Personalizado, Amarillo by default, with no column color', () => {
    assert.equal(defaultTextSettings().colorMode, 'yellow');
    assert.equal(textColor({ colorMode: 'yellow' }), 0xE4FFA0);
    assert.equal(textColor({ colorMode: 'white' }), 0xFFFFFF);
    assert.equal(textColor({ colorMode: 'custom', customColor: 0x123456 }), 0x123456);
    assert.deepEqual(TEXT_COLOR_MODES, ['yellow', 'white', 'custom']);
    assert.deepEqual(TEXT_PANEL_COLOR_MODES.map(m => m.label), ['Amarillo', 'Blanco', 'Personalizado']);
});

test('Neón is an on/off halo in the text color, off by default, and combines with Parpadeo neón', () => {
    assert.equal(defaultTextSettings().neon, false);
    const plain = tickedOverlay({ colorMode: 'yellow', neon: false });
    assert.equal(plain.halo.visible, false);
    assert.equal(plain.glow.outerStrength, 2.5, 'the letters keep their soft glow');
    const neon = tickedOverlay({ colorMode: 'custom', customColor: 0xFF00AA, neon: true });
    assert.equal(neon.halo.visible, true);
    assert.equal(neon.neonGlow.color, 0xFF00AA, 'the halo takes the text color');
    assert.equal(neon.sprite.tint, 0xFF00AA);
    assert.equal(neon.glow.outerStrength, 2.5);
    const flicker = tickedOverlay({ colorMode: 'white', neon: true, beat: 'flicker' });
    assert.equal(flicker.halo.visible, true);
    assert.ok(flicker.neonGlow.outerStrength <= 4 && flicker.neonGlow.outerStrength >= 0);
});

test('old presets: Color de columna loads as Amarillo, Neón loads as Amarillo with the halo on', () => {
    assert.deepEqual(
        [restoreTextSettings({ colorMode: 'column' }).colorMode, restoreTextSettings({ colorMode: 'column' }).neon],
        ['yellow', false]);
    assert.deepEqual(
        [restoreTextSettings({ colorMode: 'neon' }).colorMode, restoreTextSettings({ colorMode: 'neon' }).neon],
        ['yellow', true]);
    assert.equal(restoreTextSettings({ colorMode: 'white', neon: true }).neon, true);
    assert.equal(restoreTextSettings({ colorMode: 'custom', neon: 'yes' }).neon, false);
});

test('word spacing and opacity load from presets; old presets without them load the defaults', () => {
    const old = restoreTextSettings({ phrase: 'FLASH LIGHT', size: 200 });
    assert.equal(old.wordSpacing, TEXT_WORD_SPACING.default);
    assert.equal(old.opacity, TEXT_OPACITY.default);
    const saved = restoreTextSettings({ wordSpacing: 40, opacity: 35 });
    assert.equal(saved.wordSpacing, 40);
    assert.equal(saved.opacity, 35);
    assert.equal(restoreTextSettings({ wordSpacing: 500, opacity: -3 }).wordSpacing, TEXT_WORD_SPACING.max);
    assert.equal(restoreTextSettings({ opacity: -3 }).opacity, TEXT_OPACITY.min);
    assert.equal(restoreTextSettings({ wordSpacing: 'wide', opacity: null }).opacity, TEXT_OPACITY.default);
});

test('a preset without text settings loads the defaults; invalid fields fall back one by one', () => {
    assert.deepEqual(restoreTextSettings(undefined), defaultTextSettings());
    const restored = restoreTextSettings({
        phrase: '  CANDLE LIGHT ', colorMode: 'rainbow', customColor: 0x123456,
        size: 'big', position: 'top', beat: 'flicker',
    });
    assert.deepEqual(restored, {
        ...defaultTextSettings(),
        phrase: 'CANDLE LIGHT', customColor: 0x123456, position: 'top', beat: 'flicker',
    });
});

test('the text has no band: settings carry none, and stored band fields load and are dropped', () => {
    assert.deepEqual(Object.keys(defaultTextSettings()).sort(),
        ['beat', 'colorMode', 'customColor', 'neon', 'opacity', 'phrase', 'position', 'size', 'wordSpacing']);
    assert.deepEqual(restoreTextSettings({ band: true, bandOpacity: 0.8, size: 200 }), { ...defaultTextSettings(), size: 200 });
});

test('a stored size outside the slider range loads clamped, not reset; a preset keeps its own look', () => {
    assert.equal(restoreTextSettings({ size: 420 }).size, TEXT_SIZE.max);
    assert.equal(restoreTextSettings({ size: 320 }).size, 320);
    assert.deepEqual(restoreTextSettings({ size: 160, wordSpacing: 0, opacity: 100 }),
        { ...defaultTextSettings(), size: 160, wordSpacing: 0, opacity: 100 }, 'a preset saved with the old defaults keeps them');
    assert.equal(restoreTextSettings({ size: 60 }).size, TEXT_SIZE.min);
});

test('the Texto section has no Banda button, a Neón toggle, text-only spacing and opacity sliders, and lists STREAM LIGHT first', () => {
    const document = installFakeDom();
    globalThis.localStorage = memoryStorage();
    try {
        const app = { overlay: { visible: false, refresh() {}, setVisible() {} }, toggleOverlay() {}, refreshPanel() {} };
        const section = document.createElement('div');
        createTextControls(section, app);
        const words = section.findAll('btn-grid').flatMap(row => row.children.map(b => b.textContent));
        assert.equal(words.includes('Banda'), false);
        assert.equal(words.includes('Neón'), true);
        assert.equal(words.includes('Color de columna'), false);
        const sliderLabels = section.querySelectorAll('.slider-row').map(row => row.children[0].textContent);
        assert.deepEqual(sliderLabels, ['Tamaño', 'Espacios', 'Opacidad']);
        const chips = section.querySelectorAll('.phrase-chip').map(chip => chip.children[0].textContent);
        assert.deepEqual(chips, ['STREAM LIGHT', 'ALTR.EG0', 'FLASH LIGHT', 'CANDLE LIGHT']);
    } finally {
        delete globalThis.localStorage;
    }
});

test('a full fade lasts FADE_MS and a reversed one only the distance already covered', () => {
    assert.equal(FADE_MS, 250);
    assert.equal(fadeDuration(0, 1), 250);
    assert.equal(fadeDuration(1, 0), 250);
    assert.equal(fadeDuration(0.4, 0), 100);
    assert.equal(fadeAlpha(0, 1, 0, 250), 0);
    assert.equal(fadeAlpha(0, 1, 125, 250), 0.5);
    assert.equal(fadeAlpha(0, 1, 250, 250), 1);
    assert.equal(fadeAlpha(1, 0, 400, 250), 0);
    assert.equal(fadeAlpha(0.4, 0, 50, fadeDuration(0.4, 0)), 0.2);
    assert.equal(fadeAlpha(1, 1, 0, fadeDuration(1, 1)), 1);
});

test('the flicker schedule is deterministic per seed, occasional, and dims within range', () => {
    const sample = seed => Array.from({ length: 6000 }, (_, i) => flickerLevel(seed, i * 10));
    assert.deepEqual(sample(7), sample(7));
    assert.notDeepEqual(sample(7), sample(8));
    for (let w = 0; w < 200; w++) assert.deepEqual(flickerEvents(7, w), flickerEvents(7, w));

    const levels = sample(7);
    const dimmed = levels.filter(level => level < 1);
    assert.ok(dimmed.length > 0, 'a minute of flicker dims at least once');
    assert.ok(dimmed.length / levels.length < 0.15, 'the text is lit most of the time');
    assert.ok(levels.every(level => level >= 0 && level <= 1));
    for (let w = 0; w < 200; w++) {
        for (const { start, end } of flickerEvents(7, w)) assert.ok(start >= 0 && end <= 1500);
    }
});

test('Pulso al golpe peaks on the beat and settles to 1 before the next', () => {
    assert.equal(pulseGlow(4), 3);
    assert.ok(pulseGlow(4.5) < pulseGlow(4.1));
    assert.ok(Math.abs(pulseGlow(4.999) - 1) < 1e-3);
});

test('key 9 toggles the overlay; Shift, Ctrl and Alt+9 stay unbound', () => {
    let toggles = 0;
    const app = { toggleOverlay: () => { toggles++; } };
    resolveShortcut(key('9', 'Digit9'))(app);
    assert.equal(toggles, 1);
    assert.equal(resolveShortcut(key(')', 'Digit9', { shiftKey: true })), null);
    assert.equal(resolveShortcut(key('9', 'Digit9', { ctrlKey: true })), null);
    assert.equal(resolveShortcut(key('9', 'Digit9', { altKey: true })), null);
});
