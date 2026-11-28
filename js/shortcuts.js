// --- Keyboard Shortcuts ---
// |: next base for unlit columns (js/base-color.js); Shift+|: base back to Cámara
// 1-5: toggle a color; Shift+1-5: select only that color; 6 / Shift+6: all 5 colors in a random order
// 8: last selected Pantalla effect off / back on; 9: show / hide the text overlay (fades in and out)
// 0 / Shift+0: next enabled camera, in the panel's Cámaras order
// Q W E R T Y: pattern (none/chase/carousel/mirror/fill/sparkle)
// Shift+W E R T Y: that pattern's variant (color-sequencer.js PATTERN_VARIANTS); Shift+Q is Q
// A S D F G H J: movement (none/expand/equalizer/wave/broken/shake/zoom pulse)
// Z X C V B N: glow (none/sweep/breathe/alternate/pulse/strobe), from js/glow-map.js
// Shift+Z X C V B N: mood (calm/groove/build/tension/peak/mystic), from js/mood-map.js
// <: mood None (the only key for it)
// Backspace: cue a new combo while the live one keeps playing; colors, pattern,
//   movement, glow and mood pressed meanwhile wait for Space (BPM stays live)
// Space: commit the cue (unpressed movement/glow/mood go to the base state), else nothing; Shift+Space: pause/resume
// + / ´: BPM up / down by 1, by 5 with Shift
// Escape: back to the base state; P: panel
//
// resolveShortcut is the only key map: the keydown listener and the live
// bridge (js/live-bridge.js) both run it, and serve.py suppresses a key
// globally only when resolveShortcut binds it.

import { GLOW_KEY_TO_MODE } from './glow-map.js';
import { MOODS, MOOD_KEY_TO_NAME } from './mood-map.js';

const PATTERN_KEYS = { q: 'none', w: 'chase', e: 'carousel', r: 'mirror', t: 'fill', y: 'sparkle' };
const MOVEMENT_KEYS = { a: 'none', s: 'expand', d: 'equalizer', f: 'wave', g: 'broken', h: 'shake', j: 'zoomPulse' };
const BPM_STEP = 1;
const BPM_SHIFT_STEP = 5;

/**
 * Returns the action bound to a keystroke as `(app) => void`, or null when the
 * keystroke is unbound. `e` needs only key, code, shiftKey, ctrlKey and altKey,
 * so a KeyboardEvent and a relayed keystroke descriptor resolve identically.
 */
export function resolveShortcut(e) {
    const shift = e.shiftKey;
    const ctrl = e.ctrlKey;
    const alt = e.altKey;
    const key = e.key;
    const keyLower = key.toLowerCase();

    // On ES layout "<" is e.key '<' / e.code 'IntlBackslash'; match both.
    if ((key === '<' || e.code === 'IntlBackslash') && !ctrl && !alt) {
        return (app) => app.clearMood();
    }

    if (key === '|' && !ctrl && !alt) {
        return (app) => {
            if (shift) {
                app.resetBase();
            } else {
                app.cycleBase();
            }
            app.refreshPanel();
        };
    }

    const digitMatch = e.code.match(/^Digit(\d)$/);
    if (digitMatch && !ctrl && !alt) {
        const num = parseInt(digitMatch[1]);

        if (num === 0) {
            return (app) => app.nextCamera();
        }

        if (num >= 1 && num <= 5) {
            const colorIdx = num - 1;
            return (app) => {
                if (shift) {
                    app.selectOnlyColor(colorIdx);
                } else {
                    app.toggleColor(colorIdx);
                }
                app.refreshPanel();
            };
        }

        if (num === 6) {
            return (app) => {
                app.shuffleColors();
                app.refreshPanel();
            };
        }

        // Shift+8 and Shift+9 stay unbound, so live mode never swallows them from other programs.
        if (num === 8 && !shift) {
            return (app) => app.toggleLastScreenEffect();
        }

        if (num === 9 && !shift) {
            return (app) => app.toggleOverlay();
        }
    }

    // Shift picks the variant and plain the normal pattern, so a repeated press never toggles.
    if (PATTERN_KEYS[keyLower] && !ctrl && !alt) {
        return (app) => {
            app.setPattern(PATTERN_KEYS[keyLower], shift);
            app.refreshPanel();
        };
    }

    if (MOVEMENT_KEYS[keyLower] && !ctrl && !alt && !shift) {
        const movement = MOVEMENT_KEYS[keyLower];
        return (app) => {
            if (movement === 'none') {
                app.stopEffect();
            } else {
                app.playMovement(movement);
            }
            app.refreshPanel();
        };
    }

    // Glow and moods share keys: without Shift a key is a glow, with Shift a mood.
    if (shift && Object.hasOwn(MOOD_KEY_TO_NAME, keyLower) && !ctrl && !alt) {
        const moodName = MOOD_KEY_TO_NAME[keyLower];
        return (app) => {
            app.applyMood(MOODS[moodName], moodName);
            app.refreshPanel();
        };
    }
    if (!shift && Object.hasOwn(GLOW_KEY_TO_MODE, keyLower) && !ctrl && !alt) {
        const glowMode = GLOW_KEY_TO_MODE[keyLower];
        return (app) => {
            app.setGlowMode(glowMode);
            app.refreshPanel();
        };
    }

    // The cue never pauses: the live rotation keeps playing while a new combo is staged.
    if (key === 'Backspace' && !shift) {
        return (app) => app.cue();
    }

    if (key === ' ' && !ctrl && !alt) {
        if (shift) {
            return (app) => {
                app.sequencer.togglePlay();
                app.refreshPanel();
            };
        }
        return (app) => {
            if (app.sequencer.staging) app.commitCue();
        };
    }

    if (key === 'Escape') {
        return (app) => app.resetToBase();
    }

    // On Spanish and Latin American layouts Shift+'+' is '*' on code BracketRight,
    // and '´' / Shift+'´' ('¨') are dead keys that keydown may report as 'Dead'.
    const bpmStep = shift ? BPM_SHIFT_STEP : BPM_STEP;
    if ((key === '+' || (key === '*' && e.code === 'BracketRight')) && !ctrl && !alt) {
        return (app) => {
            app.sequencer.setBPM(app.sequencer.bpm + bpmStep);
            app.refreshPanel();
        };
    }
    if ((key === '´' || key === '¨' || key === 'Dead') && !ctrl && !alt) {
        return (app) => {
            app.sequencer.setBPM(app.sequencer.bpm - bpmStep);
            app.refreshPanel();
        };
    }

    // F11 (fullscreen) and F12 (DevTools) stay unbound on purpose.
    if (keyLower === 'p') return (app) => app.togglePanel();

    return null;
}

export function setupShortcuts(app) {
    document.addEventListener('keydown', (e) => {
        if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
        const action = resolveShortcut(e);
        if (!action) return;
        e.preventDefault();
        action(app);
    });
}
