// --- One effect's param controls, for the Efectos section ---
import { createSlider } from './slider.js';

const isShown = (param, params) => Object.entries(param.shownWhen ?? {}).every(([key, value]) => params[key] === value);

/** A group titled with the effect: a slider, button row or text field per param (one with `shownWhen` only while it holds);
 *  an edit calls write(key, value), and a choice then rebuild() so the pick lights up. */
export function createParamControls(parent, effect, params, write, rebuild) {
    const group = document.createElement('div');
    group.className = 'param-group';
    const title = document.createElement('div');
    title.className = 'subhead';
    title.textContent = effect.label;
    group.appendChild(title);
    parent.appendChild(group);

    for (const param of effect.params) {
        if (!isShown(param, params)) continue;
        if (param.text) {
            const row = document.createElement('div');
            row.className = 'field-row';
            const input = document.createElement('input');
            input.type = 'text';
            input.maxLength = param.maxLength;
            input.placeholder = param.label;
            input.title = `${effect.label} · ${param.label}`;
            input.value = params[param.key];
            input.addEventListener('input', () => write(param.key, param.normalize(input.value) ?? ''));
            row.appendChild(input);
            group.appendChild(row);
        } else if (param.options) {
            const row = document.createElement('div');
            row.className = 'btn-grid';
            row.title = `${effect.label} · ${param.label}`;
            for (const option of param.options) {
                const btn = document.createElement('button');
                btn.textContent = `${param.label}: ${option.label}`;
                btn.classList.toggle('is-active', params[param.key] === option.value);
                btn.addEventListener('click', () => {
                    write(param.key, option.value);
                    rebuild();
                });
                row.appendChild(btn);
            }
            group.appendChild(row);
        } else {
            createSlider(group, {
                label: param.label, min: param.min, max: param.max, decimals: param.decimals,
                defaultValue: effect.defaults[param.key],
                value: params[param.key],
                onChange: v => write(param.key, v),
            });
        }
    }
}
