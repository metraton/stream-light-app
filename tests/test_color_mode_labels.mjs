// Every color-mode option list names its column-color choice "Color de columna"
// and starts on it, and shares one label per meaning across Glow, Texto and effects.
// Run: node --test tests/test_color_mode_labels.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EFFECTS } from '../js/effects-registry.js';
import { SCREEN_EFFECTS } from '../js/screen-effects.js';
import { COLOR_MODES as GLOW_COLOR_MODES } from '../js/panel/glow-controls.js';
import { COLOR_MODES as TEXT_COLOR_MODES } from '../js/panel/text-controls.js';
import { CONFIG, DEFAULTS } from '../js/config.js';
import { defaultTextSettings, restoreTextSettings } from '../js/overlay-text.js';

const COLUMN = 'Color de columna';
const COLUMN_VALUES = ['column', 'color'];
const LABEL_BY_VALUE = { white: 'Blanco', custom: 'Personalizado', gray: 'Gris' };

const effectLists = [...EFFECTS, ...SCREEN_EFFECTS].flatMap(effect => effect.params
    .filter(param => param.options?.some(option => COLUMN_VALUES.includes(option.value)))
    .map(param => ({
        name: `${effect.id}.${param.key}`,
        options: param.options,
        defaultValue: effect.defaults[param.key],
    })));

const lists = [
    ...effectLists,
    { name: 'glow', options: GLOW_COLOR_MODES, defaultValue: CONFIG.glow.colorMode },
    { name: 'text', options: TEXT_COLOR_MODES, defaultValue: defaultTextSettings().colorMode },
];

test('the color-mode lists cover Glow, Texto and the four effects with a column choice', () => {
    assert.deepEqual(lists.map(list => list.name).sort(),
        ['ascii.color', 'glow', 'halftone.tone', 'neon.color', 'text', 'xray.tint']);
});

test('every color-mode list labels its column option "Color de columna" and defaults to it', () => {
    for (const { name, options, defaultValue } of lists) {
        const columnOption = options.find(option => COLUMN_VALUES.includes(option.value));
        assert.equal(columnOption.label, COLUMN, `${name} column label`);
        assert.equal(defaultValue, columnOption.value, `${name} default`);
    }
});

test('the same meaning carries the same label in every list', () => {
    for (const { name, options } of lists) {
        for (const option of options) {
            const expected = LABEL_BY_VALUE[option.value];
            if (expected) assert.equal(option.label, expected, `${name} ${option.value}`);
        }
    }
});

test('the factory defaults start on the column color and old text modes still load', () => {
    assert.equal(DEFAULTS.glow.colorMode, 'column');
    assert.equal(restoreTextSettings({ colorMode: 'neon' }).colorMode, 'neon');
    assert.equal(restoreTextSettings({}).colorMode, 'column');
});
