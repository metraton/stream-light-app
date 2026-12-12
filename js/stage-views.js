// --- Stage views: { x, y, width, height, scale }, the place on the stage, the size in 1080p layout units
// (what margins, glow and movements are tuned in) and stage pixels per unit; OBS crops must match them ---

export const LANDSCAPE = { width: 1920, height: 1080 };
export const PORTRAIT = { width: 1080, height: 1920 };
/** Portrait widths in stage pixels the dual flag accepts; 1080 is the default, 720 the lighter page. */
export const PORTRAIT_WIDTHS = [1080, 720];

/** The portrait width a page URL's query asks for: null without `dual`, 720 for `dual=720`, else 1080. */
export function dualPortraitWidth(search) {
    const params = new URLSearchParams(search);
    if (!params.has('dual')) return null;
    return params.get('dual') === '720' ? 720 : PORTRAIT_WIDTHS[0];
}

/** The stage size and its views; `portrait` is null unless `portraitWidth` (stage pixels) is given. */
export function stageViews(portraitWidth = null) {
    const landscape = { x: 0, y: 0, ...LANDSCAPE, scale: 1 };
    if (portraitWidth === null) return { ...LANDSCAPE, landscape, portrait: null };
    const scale = portraitWidth / PORTRAIT.width;
    const portrait = { x: LANDSCAPE.width, y: 0, ...PORTRAIT, scale };
    return {
        width: LANDSCAPE.width + portraitWidth,
        height: Math.max(LANDSCAPE.height, PORTRAIT.height * scale),
        landscape,
        portrait,
    };
}

/** The stage pixels `view` covers, the rect an OBS crop keeps. */
export function viewRect(view) {
    return { x: view.x, y: view.y, width: view.width * view.scale, height: view.height * view.scale };
}

/** `filter` rendering at layout units, so glow distance, ASCII cells and the kaleido center look the same in a smaller view. */
export function fitFilter(filter, scale) {
    if (scale !== 1) filter.resolution = 1 / scale;
    return filter;
}
