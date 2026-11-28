// Applying a color set or editing a hex redraws every color word and swatch the
// panel shows, on a fake DOM. Run: node --test tests/test_color_panel_refresh.mjs
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDom } from './helpers/fake-dom.mjs';
import { CONFIG, DEFAULTS } from '../js/config.js';
import { BUILTIN_SETS } from '../js/color-sets.js';
import { slotWords } from '../js/color-words.js';
import { StreamLightApp } from '../js/app.js';
import { createSequencerControls } from '../js/panel/sequencer-controls.js';
import { createColorControls } from '../js/panel/color-controls.js';

/** The Sequencer and Color Hex sections wired as panel.js wires them: a color change redraws both. */
function buildPanel() {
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

const colorButtons = ({ sequencerEl }) => sequencerEl.querySelectorAll('.swatch-btn').slice(0, 5);
const buttonWords = panel => colorButtons(panel).map(btn => btn.querySelector('.btn-word').textContent);
const buttonSwatches = panel => colorButtons(panel).map(btn => btn.style.getPropertyValue('--swatch'));
const hexLabels = ({ colorHexEl }) => colorHexEl.children
    .filter(row => row.classList.contains('color-row'))
    .map(row => row.children[0].textContent);
const baseWord = ({ sequencerEl }) => sequencerEl.querySelector('.base-btn').querySelector('.btn-word').textContent;

beforeEach(() => Object.assign(CONFIG.colors, DEFAULTS.colors));

test('applying each built-in set gives every color button its slot hex and the word of that hex', () => {
    const panel = buildPanel();
    for (const set of BUILTIN_SETS) {
        applySet(panel, set.name);
        assert.deepEqual(buttonSwatches(panel), [...set.colors], `${set.name} swatches`);
        assert.deepEqual(buttonWords(panel), slotWords(set.colors), `${set.name} words`);
        assert.deepEqual(hexLabels(panel), slotWords(set.colors).map((w, i) => `${i + 1} ${w}`), `${set.name} Color Hex labels`);
    }
});

test('a palette base and the Colors chip name the color the set put in that slot', () => {
    const panel = buildPanel();
    panel.app.baseColor = 4;
    panel.app.toggleColor(1);
    applySet(panel, 'Atardecer');
    assert.equal(baseWord(panel), 'Base: Púrpura');
    assert.equal(panel.sequencerEl.querySelector('.layer-tag').textContent, 'Colors: Naranja');
});

test('editing one hex renames and recolors its button at once', () => {
    const panel = buildPanel();
    const firstPicker = panel.colorHexEl.children.find(row => row.classList.contains('color-row')).children[1];
    firstPicker.value = '#ff8c42';
    firstPicker.fire('input');
    assert.equal(buttonSwatches(panel)[0], '#ff8c42');
    assert.equal(buttonWords(panel)[0], 'Naranja');
});
