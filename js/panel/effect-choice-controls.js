// --- Efectos section: the one effect on the whole stage, column and screen effects in one list ---
// Pressing an effect turns off the one that was on; the effect that is on shows its params.
import { CONFIG } from '../config.js';
import { EFFECT_CHOICES, activeEffect, setEffectParam } from '../effect-choice.js';
import { createParamControls } from './effect-params.js';

/** Builds the Efectos section; returns its refresh callback. */
export function createEffectChoiceControls(sectionEl, app) {
    const hint = document.createElement('div');
    hint.className = 'status-line';
    hint.textContent = '8: quita o vuelve a poner el efecto elegido · Shift+8: el siguiente de la lista';
    sectionEl.appendChild(hint);

    const buttonRow = document.createElement('div');
    buttonRow.className = 'btn-flow';
    sectionEl.appendChild(buttonRow);
    const addButton = (label, title, onClick) => {
        const btn = document.createElement('button');
        btn.className = 'effect-choice';
        btn.textContent = label;
        btn.title = title;
        btn.addEventListener('click', onClick);
        buttonRow.appendChild(btn);
        return btn;
    };
    const noneBtn = addButton('None', 'Quita el efecto (8 lo vuelve a poner)', () => {
        const on = activeEffect(CONFIG);
        if (on) app.selectEffect(on.id);
    });
    const toggles = EFFECT_CHOICES.map(({ id, label }) => ({
        id,
        btn: addButton(label, 'Pone este efecto en todo el escenario en lugar del que había, o lo quita',
            () => app.selectEffect(id)),
    }));

    const paramBox = document.createElement('div');
    sectionEl.appendChild(paramBox);

    const resetRow = document.createElement('div');
    resetRow.className = 'field-row';
    const resetBtn = document.createElement('button');
    resetBtn.className = 'effects-reset';
    resetBtn.textContent = 'Reset efectos';
    resetBtn.title = 'Quita el efecto y olvida el último elegido';
    resetBtn.addEventListener('click', () => app.resetEffects());
    resetRow.appendChild(resetBtn);
    sectionEl.appendChild(resetRow);

    // refreshPanel runs every color frame: rebuild params only when the effect changes, never mid-drag.
    let shown;
    function refresh() {
        const on = activeEffect(CONFIG);
        noneBtn.classList.toggle('is-active', on === null);
        for (const { btn, id } of toggles) btn.classList.toggle('is-active', on?.id === id);
        if (on !== shown) buildParams();
    }

    function buildParams() {
        shown = activeEffect(CONFIG);
        paramBox.innerHTML = '';
        if (!shown) return;
        const def = EFFECT_CHOICES.find(({ id }) => id === shown.id);
        createParamControls(paramBox, def, shown.params, (key, value) => {
            setEffectParam(CONFIG, key, value);
            app.columnManager.applyFilters();
            app.columnManager.screenLayer.apply();
        }, () => {
            buildParams();
            refresh();
        });
    }

    refresh();
    return refresh;
}
