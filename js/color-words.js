// --- Color words: the panel's Spanish name for each slot, taken from its hex, never from the slot id ---
const ACHROMATIC_MAX_CHROMA = 24;
const SALMON_MIN_LIGHTNESS = 0.75;

// Exclusive upper hue bound in degrees of each bucket; red wraps past 340.
const HUE_BUCKETS = [
    [12, 'Rojo'], [40, 'Naranja'], [68, 'Amarillo'], [160, 'Verde'], [178, 'Turquesa'],
    [188, 'Cian'], [208, 'Celeste'], [250, 'Azul'], [285, 'Púrpura'], [320, 'Magenta'],
    [340, 'Rosa'], [360, 'Rojo'],
];

const LIGHTER = ['claro', 'muy claro'];
const DARKER = ['oscuro', 'muy oscuro'];

function channels(color) {
    const value = typeof color === 'string' ? parseInt(color.replace('#', ''), 16) : color;
    return [(value >> 16) & 0xFF, (value >> 8) & 0xFF, value & 0xFF];
}

function hueOf(r, g, b, max, chroma) {
    if (max === r) return (60 * ((g - b) / chroma) + 360) % 360;
    if (max === g) return 60 * ((b - r) / chroma) + 120;
    return 60 * ((r - g) / chroma) + 240;
}

function luminance(color) {
    const linear = channels(color).map(c => {
        const s = c / 255;
        return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function chromaOf(color) {
    const rgb = channels(color);
    return Math.max(...rgb) - Math.min(...rgb);
}

/** The Spanish word for one color (0xRRGGBB integer or '#rrggbb'), with no qualifier. */
export function colorWord(color) {
    const [r, g, b] = channels(color);
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const chroma = max - min;
    const lightness = (max + min) / 510;
    if (chroma < ACHROMATIC_MAX_CHROMA) {
        if (lightness >= 0.8) return 'Blanco';
        return lightness <= 0.2 ? 'Negro' : 'Gris';
    }
    const hue = hueOf(r, g, b, max, chroma);
    if ((hue < 20 || hue >= 340) && lightness >= SALMON_MIN_LIGHTNESS) return 'Salmón';
    return HUE_BUCKETS.find(([bound]) => hue < bound)[1];
}

/** Distinct words for the slot colors: a shared word stays plain on the most saturated slot, the rest add claro / oscuro by luminance. */
export function slotWords(colors) {
    const words = colors.map(colorWord);
    for (const word of new Set(words)) {
        const slots = words.flatMap((w, slot) => (w === word ? [slot] : []));
        if (slots.length < 2) continue;
        const plain = slots.reduce((best, slot) => {
            const gain = chromaOf(colors[slot]) - chromaOf(colors[best]);
            return gain > 0 || (gain === 0 && luminance(colors[slot]) < luminance(colors[best])) ? slot : best;
        });
        const plainLuminance = luminance(colors[plain]);
        const byDistance = (a, b) => Math.abs(luminance(colors[a]) - plainLuminance) - Math.abs(luminance(colors[b]) - plainLuminance);
        const others = slots.filter(slot => slot !== plain);
        const lighter = others.filter(slot => luminance(colors[slot]) > plainLuminance).sort(byDistance);
        const darker = others.filter(slot => luminance(colors[slot]) <= plainLuminance).sort(byDistance);
        lighter.forEach((slot, i) => { if (LIGHTER[i]) words[slot] = `${word} ${LIGHTER[i]}`; });
        darker.forEach((slot, i) => { if (DARKER[i]) words[slot] = `${word} ${DARKER[i]}`; });
    }
    return words.map((word, slot) => (words.indexOf(word) === words.lastIndexOf(word) ? word : `${word} ${slot + 1}`));
}
