// --- Tempo: the BPM and the Color, Movimiento and Glow golpes, at the top of the panel ---
import { BPM_MIN, BPM_MAX, GOLPES, GOLPE_LABELS, GOLPE_LAYERS } from '../tempo.js';
import { buttonRow } from './layer-controls.js';
import { markChoice } from './effect-controls.js';

/** Builds the BPM row and one golpe row per layer under it; returns their refresh callback. */
export function createTempoControls(sectionEl, app) {
    const seq = app.sequencer;

    const bpmRow = document.createElement('div');
    bpmRow.className = 'slider-row bpm-row';

    const bpmLabel = document.createElement('label');
    bpmLabel.textContent = 'BPM';

    const bpmSlider = document.createElement('input');
    const bpmBox = document.createElement('input');
    bpmSlider.type = 'range';
    bpmBox.type = 'number';
    bpmBox.className = 'slider-value bpm-input';
    for (const input of [bpmSlider, bpmBox]) {
        input.min = String(BPM_MIN);
        input.max = String(BPM_MAX);
        input.step = '1';
        input.value = seq.bpm;
    }

    bpmSlider.addEventListener('input', () => {
        seq.setBPM(Number(bpmSlider.value));
        bpmBox.value = seq.bpm;
    });
    bpmBox.addEventListener('change', () => {
        const typed = Number(bpmBox.value);
        if (bpmBox.value !== '' && Number.isFinite(typed)) seq.setBPM(typed);
        bpmBox.value = seq.bpm;
        bpmSlider.value = seq.bpm;
    });

    bpmRow.append(bpmLabel, bpmSlider, bpmBox);
    sectionEl.appendChild(bpmRow);

    const golpeRows = GOLPE_LAYERS.map(({ layer, label }) => {
        const row = document.createElement('div');
        row.className = 'golpe-row';
        const rowLabel = document.createElement('label');
        rowLabel.textContent = label;
        row.appendChild(rowLabel);
        const btns = buttonRow(row, GOLPES.map(g => GOLPE_LABELS.get(g)), i => app.setGolpe(layer, GOLPES[i]));
        for (const btn of btns) btn.title = `Golpe de ${label.toLowerCase()}: cada cuánto avanza`;
        sectionEl.appendChild(row);
        return { layer, btns };
    });

    function refresh() {
        if (document.activeElement !== bpmBox) bpmBox.value = seq.bpm;
        bpmSlider.value = seq.bpm;
        for (const { layer, btns } of golpeRows) markChoice(btns, i => GOLPES[i] === app.golpeOf(layer));
    }

    refresh();
    return refresh;
}
