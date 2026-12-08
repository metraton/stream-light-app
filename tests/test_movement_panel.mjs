// The Movimiento section: keys, intensity, tweak dots, Reset, presets. Run: node --test tests/test_movement_panel.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDom } from './helpers/fake-dom.mjs';
import { StreamLightApp } from '../js/app.js';
import { createEffectControls } from '../js/panel/effect-controls.js';

function buildMovementSection() {
    const document = installFakeDom();
    const app = new StreamLightApp();
    app.columnManager = { resetOffsets() {}, setAllGlow() {} };
    const sectionEl = document.createElement('div');
    const refresh = createEffectControls(sectionEl, app);
    app.refreshPanel = refresh;
    return { app, sectionEl, refresh };
}

const movementButtons = sectionEl => sectionEl.querySelectorAll('.key-btn');
const buttonFor = (sectionEl, word) => movementButtons(sectionEl).find(btn => btn.querySelector('.btn-word').textContent === word);
const dotted = sectionEl => movementButtons(sectionEl)
    .filter(btn => btn.classList.contains('has-tweak'))
    .map(btn => btn.querySelector('.btn-word').textContent);
const resetButton = sectionEl => sectionEl.querySelectorAll('.movement-reset')[0];
const intensityInputs = sectionEl => sectionEl.querySelectorAll('.slider-row').flatMap(row => row.children.filter(el => el.tagName === 'INPUT'));

test('the Movimiento section holds the movement keys in key-grid order, and a click plays that movement', () => {
    const { app, sectionEl } = buildMovementSection();
    const buttons = movementButtons(sectionEl);
    assert.deepEqual(buttons.map(btn => btn.querySelector('.btn-key').textContent), ['A', 'S', 'D', 'F', 'G', 'H', 'J']);
    assert.deepEqual(buttons.map(btn => btn.querySelector('.btn-word').textContent),
        ['None', 'Expand', 'Equalizer', 'Wave', 'Broken', 'Shake', 'Zoom']);
    buttonFor(sectionEl, 'Wave').click();
    assert.equal(app.effectEngine.active.name, 'wave');
    assert.ok(buttonFor(sectionEl, 'Wave').classList.contains('is-active'));
    buttonFor(sectionEl, 'None').click();
    assert.equal(app.effectEngine.active, null);
});

test('with nothing playing the Intensidad slider stays enabled and edits the last movement used', () => {
    const { app, sectionEl } = buildMovementSection();
    assert.ok(intensityInputs(sectionEl).length > 0);
    assert.ok(intensityInputs(sectionEl).every(input => !input.disabled), 'enabled before any movement plays');
    app.setLayerIntensity('movement', 1.3);
    assert.equal(app.tweaks.movement.expand?.intensity, 1.3, 'before any movement, Expand (S) is the one edited');

    app.playMovement('wave');
    app.stopEffect();
    assert.ok(intensityInputs(sectionEl).every(input => !input.disabled), 'enabled after Stop');
    app.setLayerIntensity('movement', 0.7);
    assert.equal(app.tweaks.movement.wave?.intensity, 0.7);
    app.playMovement('wave');
    assert.equal(app.effectEngine.active.intensity, 0.7, 'the next play uses it');
});

test('a dot marks each movement whose easing or intensity differs from its default, never the golpe', () => {
    const { app, sectionEl, refresh } = buildMovementSection();
    assert.deepEqual(dotted(sectionEl), []);
    app.playMovement('wave');
    app.setLayerIntensity('movement', 1.2);
    app.playMovement('shake');
    app.setLayerEasing('movement', 'step');
    app.setGolpe('movement', 4);
    refresh();
    assert.deepEqual(dotted(sectionEl), ['Wave', 'Shake']);
    app.setLayerEasing('movement', 'linear');
    app.playMovement('wave');
    app.setLayerIntensity('movement', 1);
    refresh();
    assert.deepEqual(dotted(sectionEl), [], 'a tweak set back to the default is no tweak');
});

test('Reset clears only the current movement and puts the one on stage back to its defaults', () => {
    const { app, sectionEl, refresh } = buildMovementSection();
    app.playMovement('wave');
    app.setLayerIntensity('movement', 1.4);
    app.setLayerEasing('movement', 'step');
    app.playMovement('expand');
    app.setLayerIntensity('movement', 0.6);
    refresh();
    assert.equal(resetButton(sectionEl).disabled, false);
    resetButton(sectionEl).click();
    assert.equal(app.tweaks.movement.expand, undefined);
    assert.deepEqual(app.tweaks.movement.wave, { intensity: 1.4, easing: 'step' });
    assert.equal(app.effectEngine.active.intensity, 1);
    assert.equal(resetButton(sectionEl).disabled, true, 'nothing left to reset');
    assert.deepEqual(dotted(sectionEl), ['Wave']);
});

test('loading a preset retunes the movement playing now and leaves its speed to the golpe', () => {
    const app = new StreamLightApp();
    app.columnManager = { resetOffsets() {}, setAllGlow() {} };
    app.playMovement('expand');
    app.importTweaks({ movement: { expand: { rate: 2, easing: 'step', intensity: 1.4 } } });
    const { phase, easing, intensity } = app.effectEngine.active;
    assert.deepEqual([phase.rate, easing, intensity], [1, 'step', 1.4]);
    app.importTweaks({});
    assert.deepEqual([app.effectEngine.active.phase.rate, app.effectEngine.active.easing, app.effectEngine.active.intensity],
        [1, 'linear', 1], 'a preset without tweaks plays it as defined');
});
