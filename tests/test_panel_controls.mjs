// Panel width, slider steps and narrowed ranges, without a browser. Run: node --test tests/test_panel_controls.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    PANEL_WIDTH, PANEL_WIDTH_KEY, clampPanelWidth, loadPanelWidth, savePanelWidth, clearPanelWidth,
} from '../js/panel/panel-width.js';
import { curvedScale, defaultStep, stepValue } from '../js/panel/slider.js';
import { INTENSITY_MIN, INTENSITY_MAX } from '../js/panel/effect-controls.js';
import { GLOW_LOOK_DEFS, GLOW_CHOICES, clampGlowLook, createGlowControls } from '../js/panel/glow-controls.js';
import { CONFIG, DEFAULTS } from '../js/config.js';
import { installFakeDom } from './helpers/fake-dom.mjs';
import { LAYOUT_DEFS } from '../js/layout-default.js';
import { FRAMING_DEFS } from '../js/camera-framing.js';
import { FRAMING_VIEW_KEY, createFramingControls } from '../js/panel/framing-controls.js';
import { FILTER_DEFS, restoreColorFilter } from '../js/color-filter.js';

function memoryStorage(initial = {}) {
    const items = new Map(Object.entries(initial));
    return {
        getItem: key => (items.has(key) ? items.get(key) : null),
        setItem: (key, value) => items.set(key, String(value)),
        removeItem: key => items.delete(key),
    };
}

test('the panel width defaults to 440 and stays between its bounds', () => {
    assert.equal(PANEL_WIDTH.default, 440);
    assert.equal(clampPanelWidth(100, 1920), PANEL_WIDTH.min);
    assert.equal(clampPanelWidth(5000, 1920), PANEL_WIDTH.max);
    assert.equal(clampPanelWidth(523.6, 1920), 524);
    assert.equal(clampPanelWidth(NaN, 1920), PANEL_WIDTH.default);
});

test('on a small window the panel never takes more than its share, nor less than its minimum', () => {
    assert.equal(clampPanelWidth(700, 1000), 600);
    assert.equal(clampPanelWidth(700, 500), PANEL_WIDTH.min);
});

test('a dragged width persists, loads clamped to the window, and double click forgets it', () => {
    const storage = memoryStorage();
    assert.equal(loadPanelWidth(1920, storage), PANEL_WIDTH.default);
    assert.equal(savePanelWidth(9999, storage), PANEL_WIDTH.max);
    assert.equal(storage.getItem(PANEL_WIDTH_KEY), String(PANEL_WIDTH.max));
    assert.equal(loadPanelWidth(1920, storage), PANEL_WIDTH.max);
    assert.equal(loadPanelWidth(1000, storage), 600);
    clearPanelWidth(storage);
    assert.equal(loadPanelWidth(1920, storage), PANEL_WIDTH.default);
    assert.equal(loadPanelWidth(1920, memoryStorage({ [PANEL_WIDTH_KEY]: 'wide' })), PANEL_WIDTH.default);
});

test('the curved track is fine next to the default and reaches both ends', () => {
    const scale = curvedScale({ low: 0.5, high: 1.5, defaultValue: 1 });
    assert.equal(scale.valueAt(0), 1);
    assert.equal(scale.valueAt(1), 1.5);
    assert.equal(scale.valueAt(-1), 0.5);
    assert.equal(scale.valueAt(0.5), 1.125);
    for (const v of [0.5, 0.8, 1, 1.3, 1.5]) assert.ok(Math.abs(scale.valueAt(scale.positionOf(v)) - v) < 1e-9);
});

test('a wheel notch or arrow key moves one rounded step, about 1/50 of the range', () => {
    assert.equal(defaultStep(0.5, 1.5, 2), 0.02);
    assert.equal(defaultStep(-45, 45, 0), 2);
    assert.equal(defaultStep(4, 16, 0), 1);
    assert.equal(defaultStep(80, 260, 0), 5);
    const range = { low: 0.5, high: 1.5, step: 0.02, decimals: 2 };
    assert.equal(stepValue(1, 1, range), 1.02);
    assert.equal(stepValue(1, -1, range), 0.98);
    assert.equal(stepValue(1.013, 1, range), 1.04, 'snaps to the step grid');
});

test('Shift steps a tenth as far, never finer than the shown decimals, and steps stop at the ends', () => {
    const range = { low: 0.5, high: 1.5, step: 0.02, decimals: 2 };
    assert.equal(stepValue(1, 1, range, true), 1.01);
    const whole = { low: -45, high: 45, step: 2, decimals: 0 };
    assert.equal(stepValue(10, 1, whole, true), 11);
    assert.equal(stepValue(1.5, 1, range), 1.5);
    assert.equal(stepValue(0.5, -1, range), 0.5);
});

test('the narrowed ranges are the ones agreed for the panel', () => {
    assert.deepEqual([INTENSITY_MIN, INTENSITY_MAX], [0.5, 1.5]);
    const span = defs => Object.fromEntries(defs.map(({ key, min, max }) => [key, [min, max]]));
    assert.deepEqual(span(GLOW_LOOK_DEFS), { outerStrength: [0, 4] });
    assert.deepEqual(span(LAYOUT_DEFS), { gap: [0, 40], margin: [0, 40], cornerRadius: [0, 30], spread: [0.7, 1.3] });
    assert.deepEqual(span(FRAMING_DEFS.repeat), { zoom: [0.9, 1.3], panX: [-1, 1], panY: [-1, 1] });
    assert.deepEqual(span(FRAMING_DEFS.single), { zoom: [1, 2], panX: [-1, 1], panY: [-1, 1] });
    assert.deepEqual(span(FRAMING_DEFS.portrait), { zoom: [1, 2], panX: [-1, 1], panY: [-1, 1] });
    assert.deepEqual(span(FILTER_DEFS), {
        brightness: [-30, 30], contrast: [0.5, 2], saturation: [0, 2], hue: [-45, 45], temperature: [-40, 40],
    });
});

test('Encuadre edits one view at a time: the toggle picks it, the mode switches the landscape image, pans grey without room', () => {
    installFakeDom();
    const saved = structuredClone(CONFIG.framing);
    const storage = memoryStorage();
    const calls = { change: 0, room: [] };
    const section = document.createElement('div');
    const refresh = createFramingControls(section, {
        hasPortraitView: true,
        panRoom: view => { calls.room.push(view); return view === 'portrait' ? { x: false, y: true } : { x: true, y: false }; },
        cameraName: () => 'Iriun Webcam',
        onChange: () => calls.change++,
        storage,
    });
    const line = className => section.findAll(className)[0].textContent;
    const buttons = () => section.findAll('btn-grid').flatMap(row => row.children);
    const button = text => buttons().find(b => b.textContent === text);
    const active = () => buttons().filter(b => b.classList.contains('is-active')).map(b => b.textContent);
    const labels = () => section.findAll('slider-row').map(row => row.children[0].textContent);
    const disabled = () => section.findAll('slider-row').map(row => row.children[1].disabled === true);

    try {
        assert.equal(line('framing-camera'), 'Cámara: Iriun Webcam', 'the section names the camera it frames');
        assert.deepEqual(active(), ['Horizontal', 'Repetida', '0°']);
        assert.deepEqual(labels(), ['Zoom', 'Pan X', 'Pan Y']);
        assert.deepEqual(disabled(), [false, false, true], 'Pan Y greys where the landscape image has no room');
        assert.equal(line('framing-pan-hint'), '', 'nothing held at a centered pan');
        CONFIG.framing.landscape.panY = -0.8;
        refresh();
        assert.equal(line('framing-pan-hint'), 'Sin margen ahora, se aplica al haberlo: Pan Y -0.8', 'a held pan says it waits for room');
        assert.equal(CONFIG.framing.landscape.panY, -0.8, 'and keeps its value');
        CONFIG.framing.landscape.panY = 0;

        button('270°').click();
        assert.equal(CONFIG.framing.landscape.rotation, 270);
        assert.equal(CONFIG.framing.portrait.rotation, saved.portrait.rotation, 'the other view keeps its angle');

        CONFIG.framing.landscape.zoom = 0.9;
        button('Una imagen').click();
        assert.deepEqual([CONFIG.framing.landscape.mode, CONFIG.framing.landscape.zoom], ['single', 1], 'Una imagen never zooms under cover');
        assert.deepEqual(active(), ['Horizontal', 'Una imagen', '270°']);

        button('Vertical').click();
        assert.equal(storage.getItem(FRAMING_VIEW_KEY), 'portrait');
        assert.deepEqual(active(), ['Vertical', `${saved.portrait.rotation}°`], 'no mode row for the portrait view');
        assert.deepEqual(disabled(), [false, true, false]);
        button('90°').click();
        assert.deepEqual([CONFIG.framing.portrait.rotation, CONFIG.framing.landscape.rotation], [90, 270]);
        assert.equal(calls.change, 3);

        refresh();
        assert.deepEqual(active(), ['Vertical', '90°'], 'a refresh keeps the edited view');
    } finally {
        Object.assign(CONFIG.framing.landscape, saved.landscape);
        Object.assign(CONFIG.framing.portrait, saved.portrait);
    }
});

test('without the portrait view Encuadre has no toggle and edits the landscape framing', () => {
    installFakeDom();
    const section = document.createElement('div');
    createFramingControls(section, {
        hasPortraitView: false, panRoom: () => ({ x: true, y: true }), cameraName: () => null, onChange() {},
        storage: memoryStorage({ [FRAMING_VIEW_KEY]: 'portrait' }),
    });
    const texts = section.findAll('btn-grid').flatMap(row => row.children).map(b => b.textContent);
    assert.deepEqual(texts, ['Repetida', 'Una imagen', '0°', '90°', '180°', '270°']);
    assert.equal(section.findAll('framing-camera')[0].textContent, 'Cámara: patrón de prueba (no se guarda)');
});

test('the asymmetric Contrast and Saturate tracks keep their center on the neutral value', () => {
    for (const key of ['contrast', 'saturation']) {
        const { min, max } = FILTER_DEFS.find(def => def.key === key);
        const scale = curvedScale({ low: min, high: max, defaultValue: 1 });
        assert.equal(scale.valueAt(0), 1, key);
        assert.equal(scale.positionOf(1), 0, key);
        assert.equal(scale.valueAt(1), max, key);
        assert.equal(scale.valueAt(-1), min, key);
    }
});

test('Glow Quality and Distance are three buttons each, Media and 10 by default', () => {
    const values = key => GLOW_CHOICES.find(choice => choice.key === key).options.map(o => [o.label, o.value]);
    assert.deepEqual(values('quality'), [['Baja', 0.1], ['Media', 0.2], ['Alta', 0.4]]);
    assert.deepEqual(values('distance'), [['6', 6], ['10', 10], ['14', 14]]);
    assert.deepEqual([DEFAULTS.glow.quality, DEFAULTS.glow.distance], [0.2, 10]);
});

test('a stored Quality or Distance snaps to the nearest button, a tie to the higher one', () => {
    const snapped = glow => { const { quality, distance } = clampGlowLook(glow); return [quality, distance]; };
    assert.deepEqual(snapped({ quality: 0.5, distance: 8 }), [0.4, 10], 'the old slider defaults');
    assert.deepEqual(snapped({ quality: 0.05, distance: 2 }), [0.1, 6]);
    assert.deepEqual(snapped({ quality: 0.15, distance: 12 }), [0.2, 14]);
    assert.deepEqual(snapped({ quality: 0.25, distance: 25 }), [0.2, 14]);
    assert.deepEqual(snapped({ quality: 0.3, distance: 11.9 }), [0.4, 10]);
});

test('each Quality or Distance click rebuilds the columns once, and the active button follows', () => {
    installFakeDom();
    const counts = { rebuild: 0, reapply: 0 };
    const app = {
        columnManager: { rebuild: () => counts.rebuild++, updateGlowColors() {}, updateGlowParams() {} },
        reapplyColors: () => counts.reapply++,
        nowPlaying: () => ({ glow: { label: 'None', easing: null, intensity: null } }),
        currentGlowMode: 'none', setGlowMode() {}, refreshPanel() {},
    };
    const section = document.createElement('div');
    createGlowControls(section, app);
    const button = label => section.findAll('glow-choice').find(b => b.textContent === label);
    const active = () => section.findAll('glow-choice').filter(b => b.classList.contains('is-active')).map(b => b.textContent);
    assert.deepEqual(active(), ['Media', '10']);
    button('Alta').click();
    assert.deepEqual([CONFIG.glow.quality, counts.rebuild, counts.reapply], [0.4, 1, 1]);
    button('14').click();
    assert.deepEqual([CONFIG.glow.distance, counts.rebuild], [14, 2]);
    assert.deepEqual(active(), ['Alta', '14']);
    Object.assign(CONFIG.glow, { quality: DEFAULTS.glow.quality, distance: DEFAULTS.glow.distance });
});

test('stored glow and color values from the wider ranges load clamped, not reset', () => {
    assert.deepEqual(clampGlowLook({ outerStrength: 6, distance: 10, quality: 0.2, colorMode: 'white' }),
        { outerStrength: 4, distance: 10, quality: 0.2, colorMode: 'white' });
    const restored = restoreColorFilter({ global: { hue: 90, temperature: -60, saturation: 3, contrast: 2.5 } });
    assert.deepEqual([restored.global.hue, restored.global.temperature, restored.global.saturation, restored.global.contrast],
        [45, -40, 2, 2]);
});
