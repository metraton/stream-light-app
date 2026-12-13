// --- Camera liveness: whether a camera's samples show a live picture; the thresholds are argued in the README ---

export const SAMPLE_INTERVAL_MS = 250;
export const PROBE_SAMPLES = 10;
export const STILL_SAMPLES = 9;
export const BLACK_LEVEL = 16;
export const CHANGE_LEVEL = 2;
export const FROZEN_CHANGE_SHARE = 0.001;
export const DARK_LEVEL = 40;
export const DARK_SHARE = 0.9;
export const FLAT_SHARE = 0.8;
export const PLACEHOLDER_CHANGE_SHARE = 0.005;
export const MIN_FRAMES = 3;

const maxChannel = (data, i) => Math.max(data[i], data[i + 1], data[i + 2]);

/** True when every pixel of RGBA `data` has red, green and blue at or under BLACK_LEVEL. */
export function isBlackFrame(data) {
    for (let i = 0; i < data.length; i += 4) {
        if (maxChannel(data, i) > BLACK_LEVEL) return false;
    }
    return true;
}

/** Share of the pixels of RGBA `data` whose every channel sits at or under DARK_LEVEL. */
export function darkShare(data) {
    let dark = 0;
    for (let i = 0; i < data.length; i += 4) {
        if (maxChannel(data, i) <= DARK_LEVEL) dark++;
    }
    return dark / (data.length / 4);
}

/** Share of the pixels of RGBA `data` whose brightest channel equals the frame's most common one: near 1 for a flat card. */
export function flatShare(data) {
    const counts = new Uint32Array(256);
    for (let i = 0; i < data.length; i += 4) counts[maxChannel(data, i)]++;
    return Math.max(...counts) / (data.length / 4);
}

/** Share of the pixels with any channel moved by more than CHANGE_LEVEL between same-sized frames `a` and `b`. */
export function changedShare(a, b) {
    let changed = 0;
    for (let i = 0; i < a.length; i += 4) {
        if (Math.abs(a[i] - b[i]) > CHANGE_LEVEL
            || Math.abs(a[i + 1] - b[i + 1]) > CHANGE_LEVEL
            || Math.abs(a[i + 2] - b[i + 2]) > CHANGE_LEVEL) changed++;
    }
    return changed / (a.length / 4);
}

/** { live, reason } for consecutive RGBA samples (null where no frame was ready); reason 'live', 'no-frames', 'black', 'frozen' or 'placeholder'. */
export function classifyLiveness(samples) {
    const frames = samples.filter(Boolean);
    if (frames.length < MIN_FRAMES) return { live: false, reason: 'no-frames' };
    if (frames.every(isBlackFrame)) return { live: false, reason: 'black' };

    const recent = frames.slice(-STILL_SAMPLES);
    const changes = recent.slice(1).map((frame, i) => changedShare(recent[i], frame));
    if (changes.every(share => share <= FROZEN_CHANGE_SHARE)) return { live: false, reason: 'frozen' };

    const meanChange = changes.reduce((sum, share) => sum + share, 0) / changes.length;
    const looksLikeCard = frame => darkShare(frame) >= DARK_SHARE && flatShare(frame) >= FLAT_SHARE;
    if (meanChange < PLACEHOLDER_CHANGE_SHARE && recent.every(looksLikeCard)) {
        return { live: false, reason: 'placeholder' };
    }
    return { live: true, reason: 'live' };
}
