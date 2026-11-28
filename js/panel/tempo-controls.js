// --- Tempo: the BPM and the golpe, the two global speeds, at the top of the panel ---
import { BPM_MIN, BPM_MAX, GOLPES, GOLPE_LABELS } from '../tempo.js';
import { buttonRow } from './layer-controls.js';
import { markChoice } from './effect-controls.js';

/** Builds the BPM row and the golpe row under it; returns their refresh callback. */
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

    const golpeBtns = buttonRow(sectionEl, GOLPES.map(g => GOLPE_LABELS.get(g)), i => app.setGolpe(GOLPES[i]));
    golpeBtns[0].parentElement.classList.add('golpe-row');
    for (const btn of golpeBtns) btn.title = 'Golpe: cada cuánto avanzan color, movimiento y glow';

    function refresh() {
        if (document.activeElement !== bpmBox) bpmBox.value = seq.bpm;
        bpmSlider.value = seq.bpm;
        markChoice(golpeBtns, i => GOLPES[i] === app.golpe);
    }

    refresh();
    return refresh;
}
