// Checks the ?dual page: view rects, stripes with key 1 at the bottom over one covering image, framing
// limits, and movements turned a quarter. Run: node --test tests/test_vertical_view.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG, DEFAULTS } from '../js/config.js';
import { loadPreset, savePreset, resetToDefaults } from '../js/panel/preset-manager.js';
import { computeStripeLayout, quarterTurnOffsets } from '../js/stage-layout.js';
import { dualPortraitWidth, stageViews, viewRect, fitFilter } from '../js/stage-views.js';
import { restoreFraming } from '../js/layout-default.js';

const restorePortrait = vertical => restoreFraming({ vertical }).portrait;
import { ColumnManager, StripeManager } from '../js/columns.js';

const VIEW = { viewWidth: 1080, viewHeight: 1920 };
const stripesFor = ({ video = [1280, 720], rotationSteps = 0, framing } = {}) => computeStripeLayout({
    ...VIEW, layout: { ...DEFAULTS.columns, rotationSteps }, videoWidth: video[0], videoHeight: video[1], framing,
});

/** The camera image's rect in view coordinates, from any stripe (every stripe shows the same image). */
function imageRect({ scale, stripes }, [videoWidth, videoHeight], rotationSteps = 0) {
    const swap = rotationSteps % 2 === 1;
    const width = (swap ? videoHeight : videoWidth) * scale;
    const height = (swap ? videoWidth : videoHeight) * scale;
    const centerX = stripes[0].x + stripes[0].spriteX;
    const centerY = stripes[0].y + stripes[0].spriteY;
    return { left: centerX - width / 2, right: centerX + width / 2, top: centerY - height / 2, bottom: centerY + height / 2 };
}

const near = (a, b, label) => assert.ok(Math.abs(a - b) < 1e-9, `${label}: ${a} vs ${b}`);

test('without the flag the stage is today\'s 1920x1080 landscape view alone', () => {
    assert.equal(dualPortraitWidth(''), null);
    assert.equal(dualPortraitWidth('?mood=calm'), null);
    assert.deepEqual(stageViews(null), {
        width: 1920, height: 1080, landscape: { x: 0, y: 0, width: 1920, height: 1080, scale: 1 }, portrait: null,
    });
});

test('?dual is a 3000x1920 page: landscape at 0,0 1920x1080, portrait at 1920,0 1080x1920', () => {
    assert.equal(dualPortraitWidth('?dual'), 1080);
    assert.equal(dualPortraitWidth('?dual=1080'), 1080);
    const stage = stageViews(dualPortraitWidth('?dual'));
    assert.deepEqual([stage.width, stage.height], [3000, 1920]);
    assert.deepEqual(viewRect(stage.landscape), { x: 0, y: 0, width: 1920, height: 1080 });
    assert.deepEqual(viewRect(stage.portrait), { x: 1920, y: 0, width: 1080, height: 1920 });
});

test('?dual=720 is a 2640x1280 page with the portrait view drawn at 720x1280 from the same layout units', () => {
    const stage = stageViews(dualPortraitWidth('?dual=720'));
    assert.deepEqual([stage.width, stage.height], [2640, 1280]);
    assert.deepEqual(viewRect(stage.landscape), { x: 0, y: 0, width: 1920, height: 1080 });
    assert.deepEqual(viewRect(stage.portrait), { x: 1920, y: 0, width: 720, height: 1280 });
    assert.deepEqual([stage.portrait.width, stage.portrait.height], [1080, 1920]);
});

test('a filter in a view drawn smaller renders at layout units; at full size it is left as it was', () => {
    assert.equal(fitFilter({ resolution: 'inherit' }, 1).resolution, 'inherit');
    assert.equal(fitFilter({ resolution: 'inherit' }, 720 / 1080).resolution, 1.5);
});

test('five stripes stacked inside the view, key 1 at the bottom and key 5 at the top, gaps between them', () => {
    const { stripes } = stripesFor();
    const { count, gap, margin } = DEFAULTS.columns;
    assert.equal(stripes.length, count);
    near(stripes[0].y + stripes[0].height, VIEW.viewHeight - margin, 'key 1 sits on the bottom margin');
    near(stripes[count - 1].y, margin, 'key 5 touches the top margin');
    for (let i = 1; i < count; i++) {
        near(stripes[i - 1].y - (stripes[i].y + stripes[i].height), gap, `gap under stripe ${i}`);
        assert.ok(stripes[i].y < stripes[i - 1].y, `stripe ${i} above stripe ${i - 1}`);
    }
    for (const stripe of stripes) {
        assert.equal(stripe.x, margin);
        assert.equal(stripe.width, VIEW.viewWidth - 2 * margin);
        near(stripe.height, stripes[0].height, 'equal heights');
    }
});

test('one camera image sits behind all stripes and covers the whole stack for any frame, turn, zoom and pan', () => {
    const { margin } = DEFAULTS.columns;
    for (const video of [[1280, 720], [1920, 1080], [640, 480], [720, 1280]]) {
        for (const rotationSteps of [0, 1, 2, 3]) {
            for (const framing of [undefined, { zoom: 1, panX: -1, panY: 1 }, { zoom: 1.6, panX: 1, panY: -1 }, { zoom: 2, panX: 0.3, panY: 0.7 }]) {
                const layout = stripesFor({ video, rotationSteps, framing });
                const label = `${video} turn ${rotationSteps} ${JSON.stringify(framing)}`;
                const centers = layout.stripes.map(s => [s.x + s.spriteX, s.y + s.spriteY]);
                centers.forEach(([x, y]) => { near(x, centers[0][0], `${label} x`); near(y, centers[0][1], `${label} y`); });
                const image = imageRect(layout, video, rotationSteps);
                const eps = 1e-9;
                assert.ok(image.left <= margin + eps && image.right >= VIEW.viewWidth - margin - eps, `${label} covers across`);
                assert.ok(image.top <= margin + eps && image.bottom >= VIEW.viewHeight - margin - eps, `${label} covers down`);
            }
        }
    }
});

test('pan -1 and 1 put the window on the frame\'s edges; past them, and zoom under 1, are held at the limit', () => {
    const { margin } = DEFAULTS.columns;
    const video = [1280, 720];
    const left = imageRect(stripesFor({ video, framing: { panX: -1 } }), video);
    near(left.left, margin, 'pan X -1 shows the left edge');
    const right = imageRect(stripesFor({ video, framing: { panX: 1 } }), video);
    near(right.right, VIEW.viewWidth - margin, 'pan X 1 shows the right edge');
    const zoomed = [1280, 720];
    const top = imageRect(stripesFor({ video: zoomed, framing: { zoom: 1.5, panY: -1 } }), zoomed);
    near(top.top, margin, 'pan Y -1 shows the top edge');
    const bottom = imageRect(stripesFor({ video: zoomed, framing: { zoom: 1.5, panY: 1 } }), zoomed);
    near(bottom.bottom, VIEW.viewHeight - margin, 'pan Y 1 shows the bottom edge');

    assert.deepEqual(stripesFor({ framing: { panX: 3, panY: -7 } }), stripesFor({ framing: { panX: 1, panY: -1 } }));
    assert.deepEqual(stripesFor({ framing: { zoom: 0.5 } }), stripesFor({ framing: { zoom: 1 } }));
});

test('a stored vertical framing is clamped to the slider ranges and missing fields take the factory value', () => {
    assert.deepEqual(restorePortrait(undefined), DEFAULTS.framing.portrait);
    assert.deepEqual(restorePortrait({ zoom: 9, panX: -4, panY: 'x' }), { zoom: 2, panX: -1, panY: 0, rotation: 0 });
    assert.deepEqual(restorePortrait({ zoom: 1.25, panX: 0.5, panY: -0.5, rotation: 90 }), { zoom: 1.25, panX: 0.5, panY: -0.5, rotation: 90 });
});

const turnedFor = ({ video, rotation, cameraSteps, framing = {} }) => {
    const layout = computeStripeLayout({
        ...VIEW, layout: { ...DEFAULTS.columns, rotationSteps: cameraSteps }, videoWidth: video[0], videoHeight: video[1],
        framing: { zoom: 1, panX: 0, panY: 0, ...framing, rotation },
    });
    return { layout, image: imageRect(layout, video, layout.quarterTurns) };
};

test('each Rotación angle, on any camera turn, covers the whole stripe area', () => {
    const { margin } = DEFAULTS.columns;
    for (const video of [[1280, 720], [640, 480], [720, 1280]]) {
        for (const cameraSteps of [0, 1, 2, 3]) {
            for (const rotation of [0, 90, 180, 270]) {
                for (const framing of [{}, { zoom: 1.7, panX: 1, panY: -1 }, { panX: -1, panY: 1 }]) {
                    const { layout, image } = turnedFor({ video, rotation, cameraSteps, framing });
                    const label = `${video} camera ${cameraSteps} view ${rotation} ${JSON.stringify(framing)}`;
                    assert.equal(layout.quarterTurns, (cameraSteps + rotation / 90) % 4, `${label} total turn`);
                    assert.ok(image.left <= margin + 1e-9 && image.right >= VIEW.viewWidth - margin - 1e-9, `${label} covers across`);
                    assert.ok(image.top <= margin + 1e-9 && image.bottom >= VIEW.viewHeight - margin - 1e-9, `${label} covers down`);
                }
            }
        }
    }
});

test('a 90 or 270 turn recomputes the cover scale from the swapped aspect; 0 and 180 keep it', () => {
    const video = [1280, 720];
    const scaleAt = rotation => turnedFor({ video, rotation, cameraSteps: 0 }).layout.scale;
    const stripeWidth = VIEW.viewWidth - 2 * DEFAULTS.columns.margin;
    const areaHeight = VIEW.viewHeight - 2 * DEFAULTS.columns.margin;
    near(scaleAt(0), Math.max(stripeWidth / 1280, areaHeight / 720), 'landscape frame, no turn');
    near(scaleAt(180), scaleAt(0), '180 keeps the cover scale');
    near(scaleAt(90), Math.max(stripeWidth / 720, areaHeight / 1280), 'turned frame is portrait');
    near(scaleAt(270), scaleAt(90), '270 matches 90');
    assert.ok(scaleAt(90) < scaleAt(0), 'a turned landscape frame needs less scale to fill a portrait view');
});

test('pan limits hold in screen axes after a turn: -1 and 1 put the turned image on the view edges', () => {
    const { margin } = DEFAULTS.columns;
    for (const rotation of [90, 180, 270]) {
        const video = [1280, 720];
        const at = framing => turnedFor({ video, rotation, cameraSteps: 0, framing: { zoom: 1.5, ...framing } }).image;
        near(at({ panX: -1 }).left, margin, `${rotation}: pan X -1 shows the left edge`);
        near(at({ panX: 1 }).right, VIEW.viewWidth - margin, `${rotation}: pan X 1 shows the right edge`);
        near(at({ panY: -1 }).top, margin, `${rotation}: pan Y -1 shows the top edge`);
        near(at({ panY: 1 }).bottom, VIEW.viewHeight - margin, `${rotation}: pan Y 1 shows the bottom edge`);
        const centered = at({});
        near((centered.left + centered.right) / 2, VIEW.viewWidth / 2, `${rotation}: centered across`);
        near((centered.top + centered.bottom) / 2, VIEW.viewHeight / 2, `${rotation}: centered down`);
    }
});

test('each view adds only its own Rotación to the camera turn', () => {
    const video = { videoWidth: 1280, videoHeight: 720 };
    const saved = { framing: structuredClone(CONFIG.framing), steps: CONFIG.columns.rotationSteps };
    CONFIG.columns.rotationSteps = 3;
    const landscape = Object.create(ColumnManager.prototype);
    Object.assign(landscape, { view: { width: 1920, height: 1080, scale: 1 }, videoElement: video });
    const portrait = Object.create(StripeManager.prototype);
    Object.assign(portrait, { view: { width: 1080, height: 1920, scale: 1 }, videoElement: video });
    try {
        for (const rotation of [0, 90, 180, 270]) {
            CONFIG.framing.portrait.rotation = rotation;
            CONFIG.framing.landscape.rotation = 0;
            assert.equal(landscape._slots().quarterTurns, 3, `landscape stays at the camera turn with portrait ${rotation}`);
            assert.equal(portrait._slots().quarterTurns, (3 + rotation / 90) % 4, `portrait adds ${rotation}`);
            CONFIG.framing.portrait.rotation = 0;
            CONFIG.framing.landscape.rotation = rotation;
            assert.equal(landscape._slots().quarterTurns, (3 + rotation / 90) % 4, `landscape adds ${rotation}`);
            assert.equal(portrait._slots().quarterTurns, 3, `portrait stays at the camera turn with landscape ${rotation}`);
        }
        CONFIG.framing.portrait.zoom = 1.8;
        const before = landscape._slots();
        CONFIG.framing.portrait.panX = 1;
        assert.deepEqual(landscape._slots(), before, 'the portrait framing never moves the landscape columns');
    } finally {
        Object.assign(CONFIG.framing.landscape, saved.framing.landscape);
        Object.assign(CONFIG.framing.portrait, saved.framing.portrait);
        CONFIG.columns.rotationSteps = saved.steps;
    }
});

test('a preset saved before Rotación loads at 0, a saved angle loads, a stray one falls back, and Reset recenters', () => {
    assert.equal(restorePortrait({ zoom: 1.2, panX: 0.1, panY: 0.2 }).rotation, 0);
    for (const angle of [0, 90, 180, 270]) assert.equal(restorePortrait({ rotation: angle }).rotation, angle);
    for (const stray of [45, -90, 360, '90', null, NaN]) assert.equal(restorePortrait({ rotation: stray }).rotation, 0, `stray ${stray}`);

    const store = new Map();
    globalThis.localStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k), key: i => [...store.keys()][i], get length() { return store.size; } };
    const app = { exportTweaks: () => ({}), importTweaks() {}, importBase() {}, baseColor: 'camera', resetTweaks() {} };
    store.set('streamlight-preset-old', JSON.stringify({ vertical: { zoom: 1.4, panX: 0.2, panY: -0.2 } }));
    CONFIG.framing.portrait.rotation = 270;
    assert.ok(loadPreset('old', app));
    assert.deepEqual(CONFIG.framing.portrait, { zoom: 1.4, panX: 0.2, panY: -0.2, rotation: 0 }, 'an old preset\'s vertical loads as the portrait framing, at 0');

    CONFIG.framing.portrait.rotation = 180;
    Object.assign(CONFIG.framing.landscape, { mode: 'single', rotation: 90 });
    savePreset('turned', app);
    const saved = JSON.parse(store.get('streamlight-preset-turned'));
    assert.equal(saved.framing.portrait.rotation, 180, 'saved under framing.portrait');
    assert.deepEqual([saved.framing.landscape.mode, saved.framing.landscape.rotation], ['single', 90], 'and the landscape framing beside it');
    assert.equal('vertical' in saved, false);
    CONFIG.framing.portrait.rotation = 0;
    Object.assign(CONFIG.framing.landscape, DEFAULTS.framing.landscape);
    assert.ok(loadPreset('turned', app));
    assert.equal(CONFIG.framing.portrait.rotation, 180, 'saved angle loads');
    assert.deepEqual([CONFIG.framing.landscape.mode, CONFIG.framing.landscape.rotation], ['single', 90]);
    resetToDefaults(app, globalThis.localStorage);
    assert.deepEqual(CONFIG.framing, DEFAULTS.framing, 'Reset recenters both views');
    delete globalThis.localStorage;
});

test('movements turn a quarter counter-clockwise: along the row is up the stack, across it is to the right', () => {
    const turned = quarterTurnOffsets({
        offsetX: [10, 0, -5, 0, 0], offsetY: [0, 7, 0, -3, 0], scaleY: [0, 0, 0, 0, 0.4], scale: [0, 0, 0, 0, 0.1],
    });
    assert.deepEqual(turned.offsetY.map(v => v + 0), [-10, 0, 5, 0, 0], 'a push right along the row goes up');
    assert.deepEqual(turned.offsetX, [0, 7, 0, -3, 0], 'a push down across the row goes right');
    assert.deepEqual(turned.scaleX, [0, 0, 0, 0, 0.4], 'a taller column is a wider stripe');
    assert.deepEqual(turned.scaleY, [0, 0, 0, 0, 0]);
    assert.deepEqual(turned.scale, [0, 0, 0, 0, 0.1]);
});

/** A manager of `Kind` with plain columns at `rects` in a view, recording where each is placed; no Pixi. */
function placedManager(Kind, view, rects) {
    const manager = Object.create(Kind.prototype);
    manager.view = view;
    const target = () => ({ pivot: { set() {} }, position: { set(x, y) { this.x = x; this.y = y; } }, scale: { set(x, y) { this.x = x; this.y = y; } } });
    manager.columns = rects.map(({ x, y, width, height }) => ({
        baseX: x, baseY: y, width, height, container: target(), glowContainer: null,
    }));
    return manager;
}

test('the stripes play the row movement turned: Wave lifts a stripe, Equalizer widens it inside the view', () => {
    const { stripes } = stripesFor();
    const manager = placedManager(StripeManager, { width: 1080, height: 1920, scale: 1 }, stripes);
    const zeros = [0, 0, 0, 0, 0];
    manager.applyOffsets({ offsetX: [12, 0, 0, 0, 0], offsetY: zeros, scaleY: [0, 0, 1, 0, 0], scale: zeros });
    const [first, , middle] = manager.columns;
    assert.equal(first.container.position.y, stripes[0].y - 12, 'key 1 moves up by the row push');
    assert.equal(first.container.position.x, stripes[0].x);
    const { margin } = DEFAULTS.columns;
    const reserve = Math.max(2, margin * 0.25);
    const widened = middle.width * middle.container.scale.x;
    assert.ok(middle.container.scale.x > 1, 'key 3 widens');
    assert.ok(widened <= 1080 - 2 * reserve + 1e-9, 'and stops at the edge reserve');
    assert.equal(middle.container.scale.y, 1, 'its height stays');
});

test('the landscape columns keep their clamp: Equalizer with a zoom grows both sides by the whole growth, held by the tighter room', () => {
    const view = { width: 1920, height: 1080, scale: 1 };
    const reserve = Math.max(2, DEFAULTS.columns.margin * 0.25);
    const offsets = { offsetX: [0], offsetY: [0], scaleY: [0.5], scale: [0.2] };

    const free = placedManager(ColumnManager, view, [{ x: 500, y: 300, width: 360, height: 400 }]);
    free.applyOffsets(offsets);
    near(free.columns[0].container.scale.x, 1.7, 'room to spare: x takes Equalizer plus zoom');
    near(free.columns[0].container.scale.y, 1.7, 'y');

    const edge = placedManager(ColumnManager, view, [{ x: 20, y: 20, width: 360, height: 1040 }]);
    edge.applyOffsets(offsets);
    const expected = 1 + Math.min(0.7, (2 * (20 - reserve)) / 1040, (2 * (20 - reserve)) / 360);
    near(edge.columns[0].container.scale.x, expected, 'at the margins: x');
    near(edge.columns[0].container.scale.y, expected, 'y');
});
