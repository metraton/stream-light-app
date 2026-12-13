// Synthetic 128x72 RGBA camera samples, the size camera.js samples at, from a seeded generator.

export const WIDTH = 128;
export const HEIGHT = 72;

function seeded(seed) {
    let state = seed >>> 0;
    return () => {
        state = (state * 1664525 + 1013904223) >>> 0;
        return state / 2 ** 32;
    };
}

function gaussian(random, sigma) {
    const u = Math.max(random(), 1e-12);
    return sigma * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * random());
}

/** A frame whose pixel (x, y) has grey level `level(x, y)` plus noise of `sigma` drawn from `random`. */
export function frame(level, { sigma = 0, random = Math.random } = {}) {
    const data = new Uint8ClampedArray(WIDTH * HEIGHT * 4);
    for (let y = 0; y < HEIGHT; y++) {
        for (let x = 0; x < WIDTH; x++) {
            const i = (y * WIDTH + x) * 4;
            const base = level(x, y);
            data[i] = base + gaussian(random, sigma);
            data[i + 1] = base + gaussian(random, sigma);
            data[i + 2] = base + gaussian(random, sigma);
            data[i + 3] = 255;
        }
    }
    return data;
}

/** `count` frames of one scene, each with fresh noise of `sigma`. */
export function frames(count, level, { sigma = 0, seed = 1 } = {}) {
    const random = seeded(seed);
    return Array.from({ length: count }, () => frame(level, { sigma, random }));
}

/** Iriun's still card: black with a line of small white text in the middle, about 3% of the pixels. */
export const placeholderCard = (x, y) => {
    const inLine = y >= 34 && y < 38 && x >= 24 && x < 104;
    const letterInk = (x % 4 !== 3) && ((x * 7 + y * 3) % 5 < 3);
    return inLine && letterInk ? 235 : 0;
};

/** A DJ room at night: near-black walls a little above the black level, a dim figure, and a few LED dots. */
export const darkRoom = (x, y) => {
    if (y === 5 && x % 16 === 0) return 250;
    if (x > 50 && x < 78 && y > 20) return 34;
    return 20;
};

/** A lit scene: a smooth gradient across the frame. */
export const litScene = (x, y) => 60 + x + y;
