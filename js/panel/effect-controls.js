// --- Movimiento section, and the intensity and Stop controls it shares with Glow ---
import { createSlider } from './slider.js';
import { activeLine } from './layer-controls.js';
import {
    MOVEMENTS, MOVEMENT_KEYS, MOVEMENT_WORDS, keyLabel, keyRow, pressMovement,
} from './sequencer-controls.js';

/** Bounds of the intensity slider; app.js importTweaks clamps a stored intensity to them. */
export const INTENSITY_MIN = 0.5;
export const INTENSITY_MAX = 1.5;

/** Mark the button isOn picks as active; an idle row is disabled and nothing is picked. */
export function markChoice(btns, isOn, idle = false) {
    btns.forEach((btn, i) => {
        btn.disabled = idle;
        btn.classList.toggle('is-active', !idle && isOn(i));
    });
}

/**
 * Intensity slider and Stop for what `layer` ('movement' or 'glow') plays now.
 * Returns refresh(), which follows app.nowPlaying().
 */
export function createLayerTweaks(parent, app, layer, onStop) {
    const intensity = createSlider(parent, {
        label: 'Intensidad', min: INTENSITY_MIN, max: INTENSITY_MAX, defaultValue: 1, decimals: 2,
        onChange: v => app.setLayerIntensity(layer, v),
    });

    const buttons = document.createElement('div');
    buttons.className = 'btn-grid';
    const stopBtn = document.createElement('button');
    stopBtn.textContent = 'Stop';
    stopBtn.addEventListener('click', onStop);
    buttons.appendChild(stopBtn);
    parent.appendChild(buttons);

    return function refresh() {
        const playing = app.nowPlaying()[layer];
        const idle = playing.rate === null;
        intensity.setDisabled(idle);
        intensity.show(playing.intensity ?? 1);
    };
}

/** Builds the Movimiento section (movement keys with tweak dots, intensity and Reset); returns its refresh callback. */
export function createEffectControls(sectionEl, app) {
    const setPlaying = activeLine(sectionEl, 'Movimiento');

    const row = keyRow(sectionEl, `Movement (${MOVEMENT_KEYS.join(' ')})`);
    const movementBtns = MOVEMENTS.map((movement, i) => {
        const btn = document.createElement('button');
        keyLabel(btn, MOVEMENT_KEYS[i], MOVEMENT_WORDS[i]);
        btn.addEventListener('click', () => {
            pressMovement(app, movement);
            app.refreshPanel();
        });
        row.appendChild(btn);
        return btn;
    });

    const setTweaked = activeLine(sectionEl, 'Ajustando');
    const intensity = createSlider(sectionEl, {
        label: 'Intensidad', min: INTENSITY_MIN, max: INTENSITY_MAX, defaultValue: 1, decimals: 2,
        onChange: v => {
            app.setLayerIntensity('movement', v);
            refreshDots();
        },
    });

    const buttons = document.createElement('div');
    buttons.className = 'btn-grid';
    const resetBtn = document.createElement('button');
    resetBtn.className = 'movement-reset';
    resetBtn.textContent = 'Reset';
    resetBtn.addEventListener('click', () => {
        app.resetMovementTweak();
        refresh();
    });
    const stopBtn = document.createElement('button');
    stopBtn.textContent = 'Stop';
    stopBtn.addEventListener('click', () => app.stopEffect());
    buttons.append(resetBtn, stopBtn);
    sectionEl.appendChild(buttons);

    function refreshDots() {
        movementBtns.forEach((btn, i) => btn.classList.toggle('has-tweak', app.hasMovementTweak(MOVEMENTS[i])));
        const tweaked = app.tweakedMovement();
        resetBtn.disabled = !app.hasMovementTweak(tweaked);
        resetBtn.title = `Vuelve ${MOVEMENT_WORDS[MOVEMENTS.indexOf(tweaked)]} a su velocidad, curva e intensidad originales`;
    }

    function refresh() {
        setPlaying(app.nowPlaying().movement.label);
        movementBtns.forEach((btn, i) => btn.classList.toggle('is-active', app.currentMovement === MOVEMENTS[i]));
        const tweaked = app.tweakedMovement();
        setTweaked(MOVEMENT_WORDS[MOVEMENTS.indexOf(tweaked)]);
        intensity.show(app.tweaks.movement[tweaked]?.intensity ?? 1);
        refreshDots();
    }

    refresh();
    return refresh;
}
