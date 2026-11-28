// --- Pantalla section: whole-screen effects over every column and glow at once ---
// One effect is on at a time: pressing one turns off the one that was on. The
// effect that is on shows its params; key 8 turns the last one pressed off and on.
import { CONFIG } from '../config.js';
import { SCREEN_EFFECTS, screenEffectById } from '../screen-effects.js';
import { hasScreenEffect, setScreenParam, resetScreenStack } from '../screen-stack.js';
import { createParamControls } from './effect-params.js';

/** Builds the Pantalla section; returns its refresh callback. */
export function createScreenControls(sectionEl, app) {
    const list = CONFIG.screenEffects;
    const applyScreen = () => app.columnManager.screenLayer.apply();

    const hint = document.createElement('div');
    hint.className = 'status-line';
    hint.textContent = '8: quita o vuelve a poner el último efecto elegido';
    sectionEl.appendChild(hint);

    const toggleRow = document.createElement('div');
    toggleRow.className = 'btn-flow';
    sectionEl.appendChild(toggleRow);
    const toggles = SCREEN_EFFECTS.map(({ id, label }) => {
        const btn = document.createElement('button');
        btn.textContent = label;
        btn.title = 'Pone este efecto sobre toda la pantalla en lugar del que había, o lo quita';
        btn.addEventListener('click', () => app.toggleScreenEffect(id));
        toggleRow.appendChild(btn);
        return { btn, id };
    });

    const paramBox = document.createElement('div');
    sectionEl.appendChild(paramBox);

    const resetRow = document.createElement('div');
    resetRow.className = 'field-row';
    const resetBtn = document.createElement('button');
    resetBtn.textContent = 'Reset pantalla';
    resetBtn.title = 'Quita el efecto de pantalla';
    resetBtn.addEventListener('click', () => {
        resetScreenStack(list);
        applyScreen();
        refresh();
    });
    resetRow.appendChild(resetBtn);
    sectionEl.appendChild(resetRow);

    // refreshPanel runs every color frame: rebuild params only when the effect changes, never mid-drag.
    let shown;
    function refresh() {
        for (const { btn, id } of toggles) btn.classList.toggle('is-active', hasScreenEffect(list, id));
        if (list[0] !== shown) buildParams();
    }

    function buildParams() {
        shown = list[0];
        paramBox.innerHTML = '';
        for (const { id, params } of list) {
            createParamControls(paramBox, screenEffectById(id), params, (key, value) => {
                setScreenParam(list, id, key, value);
                applyScreen();
            }, buildParams);
        }
    }

    refresh();
    return refresh;
}
