// --- Micrófonos section: every OBS mic the ' and ¿ keys fade, its level and its editable Máximo ---
import { micLevel, micStatusText } from '../mic-control.js';

/** Builds the Micrófonos section and returns the refresh function the app calls on every mic state. */
export function createMicControls(sectionEl, app) {
    const status = document.createElement('div');
    status.className = 'status-line';
    const list = document.createElement('div');
    sectionEl.append(status, list);
    const rows = new Map();
    const heading = document.createElement('div');
    heading.className = 'status-line';
    heading.textContent = "Micrófono · nivel · Máximo (dB) — teclas ' baja, ¿ sube";

    const createRow = (name) => {
        const row = document.createElement('div');
        row.className = 'field-row mic-row';
        const label = document.createElement('span');
        label.className = 'mic-name';
        label.textContent = name;
        label.title = name;
        const meter = document.createElement('div');
        meter.className = 'mic-meter';
        const fill = document.createElement('span');
        meter.appendChild(fill);
        const level = document.createElement('span');
        level.className = 'mic-level';
        const ceiling = document.createElement('input');
        ceiling.type = 'number';
        ceiling.step = '0.5';
        ceiling.min = '-60';
        ceiling.max = '26';
        ceiling.title = 'Máximo (dB): el nivel con el mic arriba del todo';
        ceiling.addEventListener('change', () => {
            const db = parseFloat(ceiling.value);
            if (Number.isFinite(db)) app.setMicCeiling(name, db);
        });
        row.append(label, meter, level, ceiling);
        return { row, fill, level, ceiling };
    };

    const refresh = () => {
        const state = app.micState;
        status.textContent = micStatusText(state);
        const mics = state?.status === 'connected' ? state.mics : [];
        for (const name of [...rows.keys()]) {
            if (!mics.some((mic) => mic.name === name)) rows.delete(name);
        }
        const shown = mics.map((mic) => {
            if (!rows.has(mic.name)) rows.set(mic.name, createRow(mic.name));
            const view = rows.get(mic.name);
            const { label, fill } = micLevel(mic);
            view.fill.style.width = `${Math.round(fill * 100)}%`;
            view.level.textContent = label;
            if (document.activeElement !== view.ceiling) view.ceiling.value = mic.ceilingDb.toFixed(1);
            return view.row;
        });
        // Re-inserting a row would blur a Máximo being typed, so the list is rebuilt only when mics come or go.
        const wanted = shown.length > 0 ? [heading, ...shown] : [];
        const current = [...list.children];
        if (current.length !== wanted.length || current.some((row, i) => row !== wanted[i])) {
            list.replaceChildren(...wanted);
        }
    };

    refresh();
    return refresh;
}
