// --- Encuadre section: each view's camera framing (CONFIG.framing), one view edited at a time ---
import { CONFIG, DEFAULTS } from '../config.js';
import { FRAMING_ROTATIONS, LANDSCAPE_MODES, framingDefs, restoreViewFraming } from '../camera-framing.js';
import { createSlider } from './slider.js';
import { buttonRow } from './layer-controls.js';
import { markChoice } from './effect-controls.js';

export const FRAMING_VIEW_KEY = 'panel-framing-view';
const VIEW_LABELS = { landscape: 'Horizontal', portrait: 'Vertical' };
const MODE_LABELS = { repeat: 'Repetida', single: 'Una imagen' };
const PAN_AXES = { panX: 'x', panY: 'y' };

/** Builds the Encuadre controls of the camera `cameraName()` names (view toggle under ?dual, landscape mode, Zoom, pans greyed by `panRoom(view)`, Rotación); returns refresh(). */
export function createFramingControls(sectionEl, { hasPortraitView, panRoom, cameraName, onChange, storage = sessionStorage }) {
    const views = hasPortraitView ? ['landscape', 'portrait'] : ['landscape'];
    let view = views.includes(storage.getItem(FRAMING_VIEW_KEY)) ? storage.getItem(FRAMING_VIEW_KEY) : 'landscape';

    const camera = document.createElement('div');
    camera.className = 'status-line framing-camera';
    sectionEl.appendChild(camera);

    const viewButtons = views.length > 1
        ? buttonRow(sectionEl, views.map(v => VIEW_LABELS[v]), i => {
            view = views[i];
            storage.setItem(FRAMING_VIEW_KEY, view);
            refresh();
        })
        : [];
    const body = document.createElement('div');
    sectionEl.appendChild(body);

    function refresh() {
        const name = cameraName();
        camera.textContent = name === null ? 'Cámara: patrón de prueba (no se guarda)' : `Cámara: ${name}`;
        markChoice(viewButtons, i => views[i] === view);
        body.replaceChildren();
        const framing = CONFIG.framing[view];
        let showPans = () => {};
        const changed = () => {
            onChange();
            showPans();
        };

        if (view === 'landscape') {
            const modes = buttonRow(body, LANDSCAPE_MODES.map(mode => MODE_LABELS[mode]), i => {
                Object.assign(framing, restoreViewFraming('landscape', { ...framing, mode: LANDSCAPE_MODES[i] }));
                onChange();
                refresh();
            });
            markChoice(modes, i => LANDSCAPE_MODES[i] === framing.mode);
        }

        const sliders = framingDefs(view, framing).map(({ key, label, min, max, decimals }) => ({
            key,
            slider: createSlider(body, {
                label, min, max, decimals,
                defaultValue: DEFAULTS.framing[view][key], value: framing[key],
                onChange: v => {
                    framing[key] = v;
                    changed();
                },
            }),
        }));
        const hint = document.createElement('div');
        hint.className = 'status-line framing-pan-hint';
        body.appendChild(hint);
        showPans = () => {
            const room = panRoom(view);
            const held = [];
            for (const { key, slider } of sliders) {
                if (!PAN_AXES[key]) continue;
                slider.setDisabled(!room[PAN_AXES[key]]);
                if (!room[PAN_AXES[key]] && framing[key] !== 0) held.push(`${key === 'panX' ? 'Pan X' : 'Pan Y'} ${framing[key]}`);
            }
            hint.textContent = held.length > 0 ? `Sin margen ahora, se aplica al haberlo: ${held.join(', ')}` : '';
        };

        const title = document.createElement('div');
        title.className = 'status-line';
        title.textContent = 'Rotación';
        body.appendChild(title);
        const rotations = buttonRow(body, FRAMING_ROTATIONS.map(angle => `${angle}°`), i => {
            framing.rotation = FRAMING_ROTATIONS[i];
            changed();
            showRotation();
        });
        const showRotation = () => markChoice(rotations, i => FRAMING_ROTATIONS[i] === framing.rotation);
        showRotation();
        showPans();
    }

    refresh();
    return refresh;
}
