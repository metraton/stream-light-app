// --- Screen effect model: the Pantalla effect that is on, with its params ---
// A list of { id, params } holding at most one effect, since Pantalla effects
// are exclusive. Every function changes the list in place, because the screen
// layer holds CONFIG.screenEffects itself.
import { SCREEN_EFFECTS } from './screen-effects.js';
import { restoreEffectStack } from './effect-stack.js';

const registryIndex = id => SCREEN_EFFECTS.findIndex(def => def.id === id);
const byRegistryOrder = (a, b) => registryIndex(a.id) - registryIndex(b.id);

export function hasScreenEffect(list, id) {
    return list.some(entry => entry.id === id);
}

/** Turn `id` on in place of the effect that was on, or off when it is on; returns the entry pressed. */
export function toggleScreenEffect(list, id) {
    const on = list.find(entry => entry.id === id);
    if (on) {
        list.length = 0;
        return on;
    }
    const def = SCREEN_EFFECTS.find(d => d.id === id);
    if (!def) throw new Error(`Unknown screen effect: ${id}`);
    const entry = { id, params: { ...def.defaults } };
    list.splice(0, list.length, entry);
    return entry;
}

/** Key 8: turn off the effect that is on, else turn `last` back on; returns the entry to remember as last. */
export function toggleLastScreenEffect(list, last) {
    if (list.length > 0) return list.splice(0)[0];
    if (last) list.push(last);
    return last;
}

export function setScreenParam(list, id, key, value) {
    const entry = list.find(e => e.id === id);
    if (entry) entry.params[key] = value;
}

export function resetScreenStack(list) {
    list.length = 0;
}

const fromEspejo = entry => (entry?.id === 'mirror' && entry.params?.mode === 'kaleido' ? { ...entry, id: 'kaleido' } : entry);

/**
 * The first effect in button order of persisted data, by the per-color stack's rules; Espejo's Caleido
 * mode loads as Caleidoscopio and its H / V modes, like any unknown effect, as none.
 * Data that is not a list, as in presets from before Pantalla, gives none.
 */
export function restoreScreenStack(data) {
    const entries = Array.isArray(data) ? data.map(fromEspejo) : data;
    return restoreEffectStack({ global: entries }, SCREEN_EFFECTS).global.sort(byRegistryOrder).slice(0, 1);
}

/** Replace the contents of `list` with the list restored from `data`. */
export function loadScreenStack(list, data) {
    list.splice(0, list.length, ...restoreScreenStack(data));
}
