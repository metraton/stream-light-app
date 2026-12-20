// Checks the stage layout: the stage is a fixed 1920x1080 that CSS scales to the window, so panel
// count, widths, gaps and proportions come from the layout fields alone, and the camera crop depends
// on the frame's aspect ratio, never on its resolution.
// Run: node --test tests/test_stage_layout.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS } from '../js/config.js';
import { computeStageLayout } from '../js/stage-layout.js';

const STAGE = { stageWidth: 1920, stageHeight: 1080 };
const layoutFor = (video, rotationSteps = 0, framing = DEFAULTS.framing.landscape) => computeStageLayout({
    ...STAGE, layout: { ...DEFAULTS.columns, rotationSteps }, videoWidth: video[0], videoHeight: video[1], framing,
});
const near = (a, b, label) => assert.ok(Math.abs(a - b) < 1e-9, `${label}: ${a} vs ${b}`);

function columnsBeforeFraming({ stageWidth, stageHeight, layout, videoWidth, videoHeight }) {
    const { count, gap, margin, rotationSteps, zoom, spread } = layout;
    const columnWidth = (stageWidth - 2 * margin - (count - 1) * gap) / count;
    const columnHeight = stageHeight - 2 * margin;
    const quarterTurns = ((rotationSteps % 4) + 4) % 4;
    const swap = quarterTurns === 1 || quarterTurns === 3;
    const scale = (columnHeight / (swap ? videoWidth : videoHeight)) * zoom;
    const scaledWidth = (swap ? videoHeight : videoWidth) * scale;
    const maxPan = scaledWidth - columnWidth;
    const cropStep = maxPan > 0 ? (maxPan * spread) / (count - 1) : 0;
    const startOffset = (maxPan - cropStep * (count - 1)) / 2;
    return {
        scale, quarterTurns,
        stripes: Array.from({ length: count }, (_, i) => ({
            x: margin + i * (columnWidth + gap), y: margin, width: columnWidth, height: columnHeight,
            spriteX: scaledWidth / 2 - (startOffset + cropStep * i), spriteY: columnHeight / 2,
        })),
    };
}

test('Repetida at the factory framing draws the columns exactly as before the views had their own framing', () => {
    for (const video of [[1280, 720], [1920, 1080], [640, 480], [720, 1280]]) {
        for (const rotationSteps of [0, 1, 2, 3]) {
            for (const shape of [{}, { spread: 0.7 }, { spread: 1.3, gap: 0, margin: 40 }]) {
                for (const zoom of [0.9, 1, 1.3]) {
                    const layout = { ...DEFAULTS.columns, ...shape, rotationSteps };
                    const now = computeStageLayout({
                        ...STAGE, layout, videoWidth: video[0], videoHeight: video[1],
                        framing: { ...DEFAULTS.framing.landscape, zoom },
                    });
                    const before = columnsBeforeFraming({ ...STAGE, layout: { ...layout, zoom }, videoWidth: video[0], videoHeight: video[1] });
                    const label = `${video} turn ${rotationSteps} ${JSON.stringify(shape)} zoom ${zoom}`;
                    assert.equal(now.quarterTurns, before.quarterTurns, label);
                    near(now.scale, before.scale, `${label} scale`);
                    now.stripes.forEach((stripe, i) => {
                        for (const key of ['x', 'y', 'width', 'height', 'spriteX', 'spriteY']) near(stripe[key], before.stripes[i][key], `${label} column ${i} ${key}`);
                    });
                }
            }
        }
    }
});

test('Repetida pans move the crop only where it has room, and -1 and 1 reach the frame edges', () => {
    assert.deepEqual(layoutFor([1280, 720]).panRoom, { x: false, y: false }, 'no room at the factory spread and zoom');
    const roomy = { ...DEFAULTS.framing.landscape, zoom: 1.3 };
    const narrowSpread = framing => computeStageLayout({
        ...STAGE, layout: { ...DEFAULTS.columns, rotationSteps: 0, spread: 0.7 }, videoWidth: 1280, videoHeight: 720, framing,
    });
    const centered = narrowSpread(roomy);
    assert.deepEqual(centered.panRoom, { x: true, y: true });
    const left = narrowSpread({ ...roomy, panX: -1 });
    near(left.panOffsets[0], 0, 'pan X -1 starts the first crop at the frame\'s left edge');
    const right = narrowSpread({ ...roomy, panX: 1 });
    near(right.panOffsets[4] + right.columnWidth, right.scaledWidth, 'pan X 1 ends the last crop at the right edge');
    const imageHeight = 720 * centered.scale;
    near(narrowSpread({ ...roomy, panY: -1 }).stripes[0].spriteY - imageHeight / 2, 0, 'pan Y -1 shows the top edge');
    near(narrowSpread({ ...roomy, panY: 1 }).stripes[0].spriteY + imageHeight / 2, centered.columnHeight, 'pan Y 1 shows the bottom edge');
    assert.deepEqual(narrowSpread({ ...roomy, panX: 5, panY: -5 }), narrowSpread({ ...roomy, panX: 1, panY: -1 }), 'pans past the ends hold');
});

test('Una imagen lays one continuous image behind all columns, covering them at any turn, zoom and pan', () => {
    const { margin, gap } = DEFAULTS.columns;
    for (const video of [[1280, 720], [640, 480], [720, 1280]]) {
        for (const rotationSteps of [0, 1, 2, 3]) {
            for (const rotation of [0, 90, 180, 270]) {
                for (const extra of [{}, { zoom: 1.6, panX: 1, panY: -1 }, { panX: -1, panY: 1 }]) {
                    const framing = { mode: 'single', zoom: 1, panX: 0, panY: 0, rotation, ...extra };
                    const layout = layoutFor(video, rotationSteps, framing);
                    const label = `${video} camera ${rotationSteps} view ${rotation} ${JSON.stringify(extra)}`;
                    assert.equal(layout.quarterTurns, (rotationSteps + rotation / 90) % 4, `${label} total turn`);
                    const { stripes, scale } = layout;
                    stripes.slice(1).forEach((stripe, i) => {
                        near(stripes[i].spriteX - stripe.spriteX, layout.columnWidth + gap, `${label} column ${i + 1} continues the image`);
                        near(stripe.spriteY, stripes[0].spriteY, `${label} column ${i + 1} same height`);
                    });
                    const swap = layout.quarterTurns % 2 === 1;
                    const width = (swap ? video[1] : video[0]) * scale;
                    const height = (swap ? video[0] : video[1]) * scale;
                    const centerX = stripes[0].x + stripes[0].spriteX;
                    const centerY = stripes[0].y + stripes[0].spriteY;
                    assert.ok(centerX - width / 2 <= margin + 1e-9 && centerX + width / 2 >= STAGE.stageWidth - margin - 1e-9, `${label} covers across`);
                    assert.ok(centerY - height / 2 <= margin + 1e-9 && centerY + height / 2 >= STAGE.stageHeight - margin - 1e-9, `${label} covers down`);
                }
            }
        }
    }
});

test('Una imagen never zooms under cover, and a landscape frame turned upright fills the stage with no pan room across', () => {
    const single = { mode: 'single', zoom: 1, panX: 0, panY: 0, rotation: 0 };
    assert.deepEqual(layoutFor([1280, 720], 0, { ...single, zoom: 0.9 }), layoutFor([1280, 720], 0, single));
    const upright = layoutFor([1280, 720], 1, { ...single, rotation: 270 });
    assert.equal(upright.quarterTurns, 0);
    assert.equal(upright.panRoom.x, false);
    const turned = layoutFor([1280, 720], 0, { ...single, rotation: 90 });
    assert.deepEqual(turned.panRoom, { x: false, y: true }, 'a portrait image across a wide stage pans only up and down');
});

test('five complete panels of equal width, evenly spaced, inside the stage', () => {
    const { columnWidth, columnHeight, columnXs } = layoutFor([1280, 720]);
    const { gap, margin, count } = DEFAULTS.columns;
    assert.equal(columnXs.length, count);
    assert.equal(columnXs.length, 5);
    columnXs.forEach((x, i) => {
        assert.ok(x >= margin && x + columnWidth <= STAGE.stageWidth - margin, `panel ${i} inside`);
        if (i > 0) assert.equal(x - columnXs[i - 1] - columnWidth, gap);
    });
    assert.equal(columnXs[0], margin);
    assert.equal(STAGE.stageWidth - (columnXs[4] + columnWidth), margin);
    assert.equal(columnHeight, STAGE.stageHeight - 2 * margin);
});

test('panel proportions of the stage are the same at 1920x1080 and 1280x720 (the window only scales them)', () => {
    const { columnWidth, columnXs } = layoutFor([1280, 720]);
    for (const [viewportWidth, viewportHeight] of [[1920, 1080], [1280, 720], [1290, 726]]) {
        const displayScale = Math.min(viewportWidth / STAGE.stageWidth, viewportHeight / STAGE.stageHeight);
        const shownWidth = STAGE.stageWidth * displayScale;
        const fractions = columnXs.map(x => (x * displayScale) / shownWidth);
        const expected = columnXs.map(x => x / STAGE.stageWidth);
        fractions.forEach((fraction, i) => assert.ok(Math.abs(fraction - expected[i]) < 1e-12, `${viewportWidth}x${viewportHeight} panel ${i}`));
        assert.ok(Math.abs((columnWidth * displayScale) / shownWidth - columnWidth / STAGE.stageWidth) < 1e-12);
    }
});

test('the camera crop is the same for any resolution of one aspect ratio', () => {
    const reference = layoutFor([1280, 720]);
    for (const video of [[640, 360], [1920, 1080], [1280, 720]]) {
        const layout = layoutFor(video);
        assert.deepEqual(layout.columnXs, reference.columnXs);
        assert.equal(layout.columnWidth, reference.columnWidth);
        layout.panOffsets.forEach((pan, i) => {
            assert.ok(Math.abs(pan / layout.scaledWidth - reference.panOffsets[i] / reference.scaledWidth) < 1e-12, `${video} pan ${i}`);
        });
    }
});

test('a different aspect ratio changes the crop but never the panels', () => {
    const wide = layoutFor([1280, 720]);
    const narrow = layoutFor([640, 480]);
    assert.deepEqual(narrow.columnXs, wide.columnXs);
    assert.equal(narrow.columnWidth, wide.columnWidth);
    assert.notDeepEqual(narrow.panOffsets.map(p => p / narrow.scaledWidth), wide.panOffsets.map(p => p / wide.scaledWidth));
});

test('quarter turns swap the frame axes: a 270 degree turn crops a landscape frame like a portrait one', () => {
    assert.deepEqual(layoutFor([1280, 720], 3).panOffsets, layoutFor([720, 1280], 0).panOffsets);
    assert.deepEqual(layoutFor([1280, 720], 3).panOffsets, layoutFor([1280, 720], 1).panOffsets);
});
