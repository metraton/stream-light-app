import { test } from 'node:test';
import assert from 'node:assert/strict';
import { colorWord, slotWords } from '../js/color-words.js';
import { BUILTIN_SETS } from '../js/color-sets.js';

test('a color is named by its hue, and white, gray and black by their lightness', () => {
    const cases = {
        '#ffffff': 'Blanco', '#808080': 'Gris', '#0a0a0a': 'Negro',
        '#ff0000': 'Rojo', '#ff8c42': 'Naranja', '#ffff00': 'Amarillo', '#00ff00': 'Verde',
        '#00f5d4': 'Turquesa', '#00ffff': 'Cian', '#48cae4': 'Celeste', '#55aaff': 'Azul',
        '#7b2cbf': 'Púrpura', '#ff00ff': 'Magenta', '#ff4fa3': 'Rosa', '#ffadad': 'Salmón',
    };
    for (const [hex, word] of Object.entries(cases)) assert.equal(colorWord(hex), word, hex);
});

test('an integer color and its hex string get the same word', () => {
    assert.equal(colorWord(0xFF9E00), colorWord('#ff9e00'));
});

test('every built-in set yields five distinct words', () => {
    for (const { name, colors } of BUILTIN_SETS) {
        const words = slotWords(colors);
        assert.equal(new Set(words).size, 5, `${name}: ${words.join(', ')}`);
    }
});

test('the built-in sets read as the colors they show', () => {
    const named = Object.fromEntries(BUILTIN_SETS.map(({ name, colors }) => [name, slotWords(colors)]));
    assert.deepEqual(named, {
        'Original': ['Amarillo', 'Azul', 'Rojo', 'Verde', 'Magenta'],
        'Atardecer': ['Amarillo', 'Rojo', 'Púrpura', 'Naranja', 'Rojo oscuro'],
        'Océano': ['Turquesa', 'Celeste', 'Azul oscuro', 'Celeste claro', 'Azul'],
        'Púrpura místico': ['Púrpura muy claro', 'Púrpura claro', 'Púrpura', 'Magenta', 'Rosa'],
        'Cálido': ['Amarillo', 'Naranja claro', 'Naranja', 'Salmón', 'Rosa'],
        'Frío': ['Celeste claro', 'Turquesa', 'Púrpura', 'Celeste', 'Azul'],
        'Pastel': ['Amarillo', 'Azul', 'Salmón', 'Verde', 'Rosa'],
        'Rayos X': ['Blanco', 'Cian claro', 'Azul', 'Cian muy claro', 'Cian'],
    });
});

test('slots sharing a word keep it plain on the most saturated one and qualify the rest by lightness', () => {
    assert.deepEqual(slotWords(['#ff3c38', '#c9184a', '#ff6060', '#ffff00', '#00ff00']),
        ['Rojo', 'Rojo oscuro', 'Rojo claro', 'Amarillo', 'Verde']);
});

test('identical colors still get distinct words, by slot number', () => {
    const words = slotWords(['#ff0000', '#ff0000', '#00ff00', '#0000ff', '#ffff00']);
    assert.equal(new Set(words).size, 5, words.join(', '));
});
