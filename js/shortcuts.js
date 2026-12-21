// --- Keyboard shortcuts: the README key table as code; resolveShortcut is the only key map ---
// The keydown listener and the live bridge (js/live-bridge.js) both run it; serve.py suppresses only keys it binds.

import { GLOW_KEY_TO_MODE } from './glow-map.js';
import { MOODS, MOOD_KEY_TO_NAME } from './mood-map.js';
import { keyLabel } from './mic-control.js';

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

        if (num === 8) {
            return shift ? (app) => app.nextEffect() : (app) => app.toggleLastEffect();
        }

        // Shift+9 stays unbound, so live mode never swallows it from other programs.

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

    // The two keys right of 0 typing ' and ¿; under a stray US layout the key right of Ñ types ' and must not count.
    if (key === "'" && e.code === 'Minus' && !shift && !ctrl && !alt) return (app) => app.stepMics(-1, keyLabel(e));
    if (key === '¿' && e.code === 'Equal' && !shift && !ctrl && !alt) return (app) => app.stepMics(1, keyLabel(e));

    // '/' is Shift+7 on the Latin American layout and its own key on US, so the character decides.
    if (key === '/' && !ctrl && !alt) return (app) => app.saveClip(keyLabel(e));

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
