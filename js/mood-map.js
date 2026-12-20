// --- Scene states: the base state and the moods (single source of truth) ---
// A scene state sets every performance layer at once: colors, pattern,
// movement and glow; BASE_STATE.bpm is only the startup BPM. Startup, the cue baseline and Reset to
// Defaults return to BASE_STATE, and so does Escape until a manual change (app.js sceneDefault); the keyboard (shortcuts.js) and the panel
// (sequencer-controls.js) both read the mood list from here.
//
// Colors are sequencer indices: -1=Empty, 0=Yellow, 1=Blue, 2=Red, 3=Green,
// 4=Purple. Pattern, movement and glow names must match the button modes
// (color-sequencer.js PATTERNS, effects.js, glow-map.js), or the button that a
// mood turns on never highlights.

export const BASE_STATE = Object.freeze({
    colors: Object.freeze([]),
    pattern: 'none',
    movement: 'none',
    glow: 'none',
    mood: null,
    bpm: 120,
    playing: true,
});

// `golpes` are golpes per beat (tempo.js GOLPES: 0.25 is '4 golpes'); a mood never sets the BPM.
// `easings` must name panel easings (layer-controls.js EASING_MODES) or their buttons never highlight.
export const MOODS = {
    calm:    { colors: [1],             pattern: 'none',     movement: 'wave',      glow: 'sweep',
               golpes: { color: 0.25, movement: 0.5, glow: 1 } },
    groove:  { colors: [1, 3, 4],       pattern: 'carousel', movement: 'equalizer', glow: 'pulse',
               golpes: { color: 0.5, movement: 4, glow: 0.5 },
               easings: { movement: 'linear', glow: ['expDecay', 'step'] } },
    build:   { colors: [2, 0],          pattern: 'fill',     movement: 'expand',    glow: 'sweep',
               golpes: { color: 1, movement: 1, glow: 2 } },
    tension: { colors: [2, 4],          pattern: 'mirror',   movement: 'shake',     glow: 'pulse',
               golpes: { color: 1, movement: 1, glow: 4 },
               easings: { glow: 'easeInOutCubic' } },
    peak:    { colors: [0, 1, 2, 3, 4], pattern: 'carousel', movement: 'zoomPulse', glow: 'alternate',
               golpes: { color: 1, movement: 1, glow: 1 },
               easings: { movement: 'linear', glow: 'step' } },
    mystic:  { colors: [4],             pattern: 'none',     movement: 'equalizer', glow: 'sweep',
               golpes: { color: 0.25, movement: 1, glow: 1 },
               easings: { movement: 'linear', glow: 'linear' } },
};

/** Mood keys in panel order; each is pressed with Shift. Mood None is the `<` key, not a Shift key. */
export const MOOD_QUICK = [
    { key: 'z', mood: 'calm',    label: 'Calm' },
    { key: 'x', mood: 'groove',  label: 'Groove' },
    { key: 'c', mood: 'build',   label: 'Build' },
    { key: 'v', mood: 'tension', label: 'Tension' },
    { key: 'b', mood: 'peak',    label: 'Peak' },
    { key: 'n', mood: 'mystic',  label: 'Mystic' },
];

/** key (lowercase letter) -> mood name. */
export const MOOD_KEY_TO_NAME = Object.fromEntries(
    MOOD_QUICK.map(({ key, mood }) => [key, mood])
);
