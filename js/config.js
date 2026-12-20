// --- Configuration (single source of truth, mutable for live updates) ---
import { createColorFilter } from './color-filter.js';
import { defaultTextSettings } from './overlay-text.js';

// Deep clone helper
function deepClone(obj) {
    return JSON.parse(JSON.stringify(obj));
}

export const CONFIG = {
    columns: {
        count: 5,
        gap: 20,
        margin: 20,  // matches default gap; movement clamps keep Wave/Broken/Equalizer inside the edge at any margin
        cornerRadius: 15,
        // Single orientation control: 0=0°, 1=90°, 2=180°, 3=270° (clockwise).
        // Default 3 (270°) = old default rotate90(90°) + 180° flip → upright out of the box.
        rotationSteps: 3,
        spread: 1.0,
    },
    // Each view's camera framing (stage-layout.js): pans -1..1, rotation in degrees clockwise over rotationSteps, landscape mode 'repeat' or 'single'.
    framing: {
        landscape: { mode: 'repeat', zoom: 1.0, panX: 0, panY: 0, rotation: 0 },
        portrait: { zoom: 1.0, panX: 0, panY: 0, rotation: 0 },
    },
    colors: {
        YELLOW: 0xFFFF00,
        BLUE:   0x55AAFF,
        RED:    0xFF0000,
        GREEN:  0x00FF00,
        PURPLE: 0xFF00FF,
    },
    colorOrder: ['YELLOW', 'BLUE', 'RED', 'GREEN', 'PURPLE'],
    colorFilter: createColorFilter(),
    // The one Efectos effect that is on sits in one of these (effect-choice.js); the columns and the
    // screen layer hold the arrays, so they change only in place.
    columnEffects: [],
    screenEffects: [],
    glow: {
        distance: 10,          // UI "Distance" — how far glow extends (px); buttons 6 / 10 / 14 (glow-controls.js GLOW_CHOICES)
        outerStrength: 2,      // UI "Strength" — outer glow intensity; slider 0-4
        innerStrength: 0,      // inner glow intensity (0-10)
        quality: 0.2,          // UI "Quality" — render quality; buttons Baja 0.1 / Media 0.2 / Alta 0.4
        colorMode: 'column',   // UI "Color" — 'column' = match tint, 'white', 'custom'
        customColor: 0xffffff,
        intensity: 0,          // master alpha (0-1)
    },
    // The key-9 text overlay's look (overlay-text.js); whether it shows lives on the overlay, not here.
    text: defaultTextSettings(),
};

// Store defaults for reset
export const DEFAULTS = {
    colors: deepClone(CONFIG.colors),
    columns: deepClone(CONFIG.columns),
    framing: deepClone(CONFIG.framing),
    colorFilter: deepClone(CONFIG.colorFilter),
    glow: deepClone(CONFIG.glow),
    text: deepClone(CONFIG.text),
};
