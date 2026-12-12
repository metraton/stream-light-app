// --- Effect choice: at most one Efectos effect on, in state.columnEffects or state.screenEffects ---
// Both lists (CONFIG's in the app) change only in place: the columns and the screen layer hold them.
import { EFFECTS } from './effects-registry.js';
import { SCREEN_EFFECTS } from './screen-effects.js';

/** The Efectos button order: column effects, run per column with its color, then screen effects. */
export const EFFECT_CHOICES = [...EFFECTS, ...SCREEN_EFFECTS];

const choiceById = id => EFFECT_CHOICES.find(def => def.id === id);
const choiceIndex = id => EFFECT_CHOICES.findIndex(def => def.id === id);
const isScreenEffect = id => SCREEN_EFFECTS.some(def => def.id === id);
const freshEntry = def => ({ id: def.id, params: { ...def.defaults } });

/** The entry of the effect that is on, null when none is. */
export function activeEffect(state) {
    return state.columnEffects[0] ?? state.screenEffects[0] ?? null;
}

export function clearEffect(state) {
    state.columnEffects.length = 0;
    state.screenEffects.length = 0;
}

/** Make `entry` the only effect on; null leaves none on. */
export function loadEffect(state, entry) {
    clearEffect(state);
    if (entry) (isScreenEffect(entry.id) ? state.screenEffects : state.columnEffects).push(entry);
}

/** A button: turn `id` on with its defaults in place of the effect that was on, or off when it is on; returns the entry pressed. */
export function selectEffect(state, id) {
    const on = activeEffect(state);
    if (on?.id === id) {
        clearEffect(state);
        return on;
    }
    const def = choiceById(id);
    if (!def) throw new Error(`Unknown effect: ${id}`);
    const entry = freshEntry(def);
    loadEffect(state, entry);
    return entry;
}

/** Key 8: turn off the effect that is on, else turn `last` back on with its params; returns the entry to remember as last. */
export function toggleLastEffect(state, last) {
    const on = activeEffect(state);
    if (on) {
        clearEffect(state);
        return on;
    }
    loadEffect(state, last);
    return last;
}

/** Shift+8: turn on with its defaults, and return, the effect after the one on (else after `last`,
 *  else the first) in EFFECT_CHOICES order, wrapping. */
export function nextEffect(state, last) {
    const current = activeEffect(state) ?? last;
    const def = EFFECT_CHOICES[(choiceIndex(current?.id) + 1) % EFFECT_CHOICES.length];
    const entry = freshEntry(def);
    loadEffect(state, entry);
    return entry;
}

export function setEffectParam(state, key, value) {
    const on = activeEffect(state);
    if (on) on.params[key] = value;
}

function restoreParams(def, data) {
    const params = { ...def.defaults };
    for (const param of def.params) {
        const value = data?.[param.key];
        if (param.options) {
            if (param.options.some(option => option.value === value)) params[param.key] = value;
        } else if (param.text) {
            if (typeof value === 'string') params[param.key] = param.normalize(value) ?? def.defaults[param.key];
        } else if (Number.isFinite(value)) {
            params[param.key] = Math.min(param.max, Math.max(param.min, value));
        }
    }
    return params;
}

/** A persisted entry rebuilt: null for an unknown effect; a param outside its schema falls back to the default or is clamped. */
export function restoreEffect(data) {
    const def = choiceById(data?.id);
    return def ? { id: def.id, params: restoreParams(def, data.params) } : null;
}

const fromEspejo = entry => (entry?.id === 'mirror' && entry.params?.mode === 'kaleido' ? { ...entry, id: 'kaleido' } : entry);

/** The known effect of `list` that comes first in EFFECT_CHOICES order, null when there is none. */
function firstInList(list) {
    if (!Array.isArray(list)) return null;
    const known = list.map(restoreEffect).filter(Boolean);
    known.sort((a, b) => choiceIndex(a.id) - choiceIndex(b.id));
    return known[0] ?? null;
}

/** The effect a preset turns on: its `effect`, else the first of an older preset's lists ("Todos",
 *  colors 1-5, then Pantalla with Espejo Caleido as Caleidoscopio), each in EFFECT_CHOICES order. */
export function presetEffect(data) {
    if (data && Object.hasOwn(data, 'effect')) return restoreEffect(data.effect);
    const stack = data?.effectStack;
    const slots = Array.isArray(stack?.slots) ? stack.slots : [];
    const screen = Array.isArray(data?.screenEffects) ? data.screenEffects.map(fromEspejo) : [];
    for (const list of [stack?.global, ...slots, screen]) {
        const found = firstInList(list);
        if (found) return found;
    }
    return null;
}
