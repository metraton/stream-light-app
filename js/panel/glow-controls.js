// --- Glow section: the glow playing now, its controls, and the GlowFilter look ---
// Built like Movimiento: the active glow, its triggers, the shared intensity
// and Stop controls, then the look (color, and an Avanzado fold).
import { CONFIG, DEFAULTS } from '../config.js';
import { COLUMN_COLOR_LABEL, WHITE_LABEL, CUSTOM_LABEL } from '../color-labels.js';
import { GLOW_QUICK } from '../glow-map.js';
import { createSlider } from './slider.js';
import { activeLine, buttonRow } from './layer-controls.js';
import { createLayerTweaks, markChoice } from './effect-controls.js';

export const COLOR_MODES = [
    { value: 'column', label: COLUMN_COLOR_LABEL },
    { value: 'white',  label: WHITE_LABEL },
    { value: 'custom', label: CUSTOM_LABEL },
];

/** The Avanzado sliders over CONFIG.glow; their ranges also bound what a preset may load. */
export const GLOW_LOOK_DEFS = [
    { key: 'outerStrength', label: 'Strength', min: 0, max: 4, decimals: 1 },
];

/** The Avanzado button rows; GlowFilter compiles these into its shader, so a pick rebuilds the columns. */
export const GLOW_CHOICES = [
    { key: 'quality', label: 'Quality', options: [
        { value: 0.1, label: 'Baja' }, { value: 0.2, label: 'Media' }, { value: 0.4, label: 'Alta' },
    ] },
    { key: 'distance', label: 'Distance', options: [
        { value: 6, label: '6' }, { value: 10, label: '10' }, { value: 14, label: '14' },
    ] },
];

const TIE = 1e-9;

function nearestOption(options, value) {
    return options.reduce((best, { value: candidate }) => {
        const gap = Math.abs(candidate - value) - Math.abs(best - value);
        return gap < -TIE || (Math.abs(gap) <= TIE && candidate > best) ? candidate : best;
    }, options[0].value);
}

/** Stored glow fields with sliders clamped and Quality and Distance snapped to the nearest button, a tie to the higher. */
export function clampGlowLook(glow) {
    const clamped = { ...glow };
    for (const { key, min, max } of GLOW_LOOK_DEFS) {
        if (Number.isFinite(clamped[key])) clamped[key] = Math.min(max, Math.max(min, clamped[key]));
    }
    for (const { key, options } of GLOW_CHOICES) {
        if (Number.isFinite(clamped[key])) clamped[key] = nearestOption(options, clamped[key]);
    }
    return clamped;
}

/** Builds the Glow section; returns its refresh callback. */
export function createGlowControls(sectionEl, app) {
    const g = CONFIG.glow;
    const cm = app.columnManager;

    const setName = activeLine(sectionEl, 'Glow');
    const triggerBtns = buttonRow(sectionEl, GLOW_QUICK.map(() => ''), i => {
        app.setGlowMode(GLOW_QUICK[i].mode);
        app.refreshPanel();
    });
    triggerBtns.forEach((btn, i) => {
        const key = document.createElement('span');
        key.className = 'btn-key';
        key.textContent = GLOW_QUICK[i].key.toUpperCase();
        const word = document.createElement('span');
        word.className = 'btn-word';
        word.textContent = GLOW_QUICK[i].label;
        btn.classList.add('key-btn');
        btn.title = GLOW_QUICK[i].label;
        btn.append(key, word);
    });
    const refreshTweaks = createLayerTweaks(sectionEl, app, 'glow', () => {
        app.setGlowMode('none');
        app.refreshPanel();
    });

    const colorBtns = buttonRow(sectionEl, COLOR_MODES.map(m => m.label), i => {
        g.colorMode = COLOR_MODES[i].value;
        cm.updateGlowColors();
        refreshColor();
    });
    const customColor = document.createElement('input');
    customColor.type = 'color';
    customColor.className = 'color-input';
    customColor.title = CUSTOM_LABEL;
    customColor.value = '#' + g.customColor.toString(16).padStart(6, '0');
    customColor.addEventListener('input', () => {
        g.customColor = parseInt(customColor.value.slice(1), 16);
        cm.updateGlowColors();
    });
    colorBtns[0].parentElement.appendChild(customColor);

    const advanced = document.createElement('details');
    const summary = document.createElement('summary');
    summary.className = 'subhead';
    summary.textContent = 'Avanzado';
    advanced.appendChild(summary);
    sectionEl.appendChild(advanced);

    for (const { key, label, min, max, decimals } of GLOW_LOOK_DEFS) {
        createSlider(advanced, {
            label, min, max, decimals,
            defaultValue: DEFAULTS.glow[key], value: g[key],
            onChange: v => {
                g[key] = v;
                cm.updateGlowParams();
            },
        });
    }

    const choiceRows = GLOW_CHOICES.map(({ key, label, options }) => {
        const title = document.createElement('div');
        title.className = 'status-line';
        title.textContent = label;
        advanced.appendChild(title);
        const btns = buttonRow(advanced, options.map(o => o.label), i => {
            if (g[key] === options[i].value) return;
            g[key] = options[i].value;
            cm.rebuild();
            app.reapplyColors();
            refreshChoices();
        });
        btns.forEach(btn => btn.classList.add('glow-choice'));
        return { key, options, btns };
    });

    function refreshChoices() {
        for (const { key, options, btns } of choiceRows) markChoice(btns, i => options[i].value === g[key]);
    }

    function refreshColor() {
        markChoice(colorBtns, i => COLOR_MODES[i].value === g.colorMode);
        customColor.hidden = g.colorMode !== 'custom';
    }

    function refresh() {
        setName(app.nowPlaying().glow.label);
        markChoice(triggerBtns, i => app.currentGlowMode === GLOW_QUICK[i].mode);
        refreshTweaks();
        refreshColor();
        refreshChoices();
    }

    refresh();
    return refresh;
}
