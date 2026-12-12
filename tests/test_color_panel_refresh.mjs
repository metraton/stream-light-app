import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDom } from './helpers/fake-dom.mjs';
import { CONFIG, DEFAULTS } from '../js/config.js';
import { BUILTIN_SETS } from '../js/color-sets.js';
import { slotWords } from '../js/color-words.js';
import { StreamLightApp } from '../js/app.js';
import { createSequencerControls } from '../js/panel/sequencer-controls.js';
import { createColorControls } from '../js/panel/color-controls.js';

function buildSequencerAndColorHexLikePanelJs() {
    const document = installFakeDom();
    const app = new StreamLightApp();
    app.columnManager = { resetOffsets() {}, setAllGlow() {} };
    app.reapplyColors = () => {};
    app.refreshPanel = () => {};
    const sequencerEl = document.createElement('div');
    const colorHexEl = document.createElement('div');
    const refreshSequencer = createSequencerControls(sequencerEl, app);
    let refreshColorHex = () => {};
    refreshColorHex = createColorControls(colorHexEl, app, () => { refreshSequencer(); refreshColorHex(); });
    return { app, sequencerEl, colorHexEl, refreshSequencer };
}

function applySet({ colorHexEl }, name) {
    const button = colorHexEl.querySelectorAll('.color-set').find(btn => btn.title === name);
    button.click();
}

test('the Colores section reads sets first, then the five slot tiles in key order, then save and share', () => {
    const { colorHexEl } = buildSequencerAndColorHexLikePanelJs();
    const order = colorHexEl.children.map(el => (el.classList.contains('subhead') ? el.textContent : el.className));
    assert.deepEqual(order, [
        'Sets de colores', 'color-sets', 'Colores del set', 'btn-grid slot-tiles', 'Guardar y compartir', 'set-fields', 'color-set-message',
    ]);
    assert.deepEqual(colorHexEl.querySelectorAll('.slot-tile').map(t => t.querySelector('.btn-key').textContent), ['1', '2', '3', '4', '5']);
});

const colorButtons =({ sequencerEl }) => sequencerEl.querySelectorAll('.swatch-btn').slice(0, 5);
const buttonWords = panel => colorButtons(panel).map(btn => btn.querySelector('.btn-word').textContent);
const buttonSwatches = panel => colorButtons(panel).map(btn => btn.style.getPropertyValue('--swatch'));
const slotTiles = ({ colorHexEl }) => colorHexEl.querySelectorAll('.slot-tile').map(tile => ({
    key: tile.querySelector('.btn-key').textContent,
    word: tile.querySelector('.btn-word').textContent,
    hex: tile.querySelector('.slot-hex').textContent,
    swatch: tile.style.getPropertyValue('--swatch'),
    picker: tile.querySelector('.slot-picker').value,
}));
const tilesFor = colors => slotWords(colors).map((word, i) => ({ key: String(i + 1), word, hex: colors[i], swatch: colors[i], picker: colors[i] }));
const baseWord = ({ sequencerEl }) => sequencerEl.querySelector('.base-btn').querySelector('.btn-word').textContent;

beforeEach(() => Object.assign(CONFIG.colors, DEFAULTS.colors));

test('applying each built-in set gives every color button its slot hex and the word of that hex', () => {
    const panel = buildSequencerAndColorHexLikePanelJs();
    for (const set of BUILTIN_SETS) {
        applySet(panel, set.name);
        assert.deepEqual(buttonSwatches(panel), [...set.colors], `${set.name} swatches`);
        assert.deepEqual(buttonWords(panel), slotWords(set.colors), `${set.name} words`);
        assert.deepEqual(slotTiles(panel), tilesFor(set.colors), `${set.name} slot tiles`);
        const active = panel.colorHexEl.querySelectorAll('.color-set').filter(btn => btn.classList.contains('is-active'));
        assert.deepEqual(active.map(btn => btn.title), [set.name], `${set.name} active card`);
    }
});

test('selecting each built-in set paints keys 1 to 5 with the approved hexes, read back from CONFIG and the panel', () => {
    const approved = {
        'Original': ['#ffff00', '#55aaff', '#ff0000', '#00ff00', '#ff00ff'],
        'Atardecer': ['#ffc93c', '#ff3c38', '#7b2cbf', '#ff8c42', '#c9184a'],
        'Océano': ['#00f5d4', '#0096c7', '#4361ee', '#48cae4', '#3a86ff'],
        'Púrpura místico': ['#e0aaff', '#c77dff', '#9d4edd', '#ff77e9', '#ff4fa3'],
        'Cálido': ['#ffd60a', '#ff9e00', '#ff5400', '#ffb4a2', '#ff006e'],
        'Frío': ['#caf0f8', '#2ec4b6', '#7209b7', '#4cc9f0', '#4361ee'],
        'Pastel': ['#fdffb6', '#a0c4ff', '#ffadad', '#caffbf', '#f49ac1'],
        'Rayos X': ['#ffffff', '#7df9ff', '#4d9fff', '#e0ffff', '#00ffff'],
    };
    assert.deepEqual(BUILTIN_SETS.map(s => s.name), Object.keys(approved));
    const panel = buildSequencerAndColorHexLikePanelJs();
    for (const [name, hexes] of Object.entries(approved)) {
        applySet(panel, name);
        const inConfig = CONFIG.colorOrder.map(slot => '#' + CONFIG.colors[slot].toString(16).padStart(6, '0'));
        assert.deepEqual(inConfig, hexes, `${name} in CONFIG`);
        assert.deepEqual(slotTiles(panel).map(t => t.hex), hexes, `${name} slot tiles`);
        assert.deepEqual(buttonSwatches(panel), hexes, `${name} key buttons`);
    }
});

test('a palette base and the Colors chip name the color the set put in that slot', () => {
    const panel = buildSequencerAndColorHexLikePanelJs();
    panel.app.baseColor = 4;
    panel.app.toggleColor(1);
    applySet(panel, 'Atardecer');
    assert.equal(baseWord(panel), 'Base: Rojo oscuro');
    assert.equal(panel.sequencerEl.querySelector('.layer-tag').textContent, 'Colors: Rojo');
});

test('editing one hex renames and recolors its button at once', () => {
    const panel = buildSequencerAndColorHexLikePanelJs();
    const firstPicker = panel.colorHexEl.querySelector('.slot-picker');
    firstPicker.value = '#ff8c42';
    firstPicker.fire('input');
    assert.equal(buttonSwatches(panel)[0], '#ff8c42');
    assert.equal(buttonWords(panel)[0], 'Naranja');
    assert.deepEqual(slotTiles(panel)[0], { key: '1', word: 'Naranja', hex: '#ff8c42', swatch: '#ff8c42', picker: '#ff8c42' });
});
