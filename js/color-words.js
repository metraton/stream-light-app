// --- Color words: the Spanish name the panel shows for each color slot ---
// Names come from the hex itself (hue and lightness buckets), never from the
// slot id, so a color set that turns slot YELLOW orange reads "Naranja".

// Below this chroma (0-255) a color reads as white, gray or black whatever its hue.
const ACHROMATIC_CHROMA = 24;
const SALMON_MIN_LIGHTNESS = 0.75;

// Upper hue bound (degrees, exclusive) of each bucket, in hue order; red wraps past 340.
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

/** Relative luminance (WCAG) of a 0xRRGGBB integer or '#rrggbb', 0 for black to 1 for white. */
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
    if (chroma < ACHROMATIC_CHROMA) {
        if (lightness >= 0.8) return 'Blanco';
        return lightness <= 0.2 ? 'Negro' : 'Gris';
    }
    const hue = hueOf(r, g, b, max, chroma);
    if ((hue < 20 || hue >= 340) && lightness >= SALMON_MIN_LIGHTNESS) return 'Salmón';
    return HUE_BUCKETS.find(([bound]) => hue < bound)[1];
}

/**
 * The word of each slot color, distinct within the list: slots that share a word keep
 * it plain on the most saturated one and add claro / oscuro (then muy claro / muy
 * oscuro) by luminance; anything still repeated gets its slot number.
 */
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
