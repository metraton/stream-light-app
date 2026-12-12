// --- Stage layout: where the columns sit and how the camera frame is cropped into them ---

/**
 * Column positions on the stage and the camera crop of each, from the stage size, the layout fields
 * (count, gap, margin, rotationSteps, zoom, spread) and the frame's native size. The window and the
 * camera's resolution play no part: a frame's size only matters through its aspect ratio.
 */
export function computeStageLayout({ stageWidth, stageHeight, layout, videoWidth, videoHeight }) {
    const { count, gap, margin, rotationSteps, zoom, spread } = layout;
    const columnWidth = (stageWidth - 2 * margin - (count - 1) * gap) / count;
    const columnHeight = stageHeight - 2 * margin;

    // Odd quarter turns (90, 270 degrees) swap the feed's effective width and height.
    const quarterTurns = ((rotationSteps % 4) + 4) % 4;
    const swap = quarterTurns === 1 || quarterTurns === 3;
    const effectiveWidth = swap ? videoHeight : videoWidth;
    const effectiveHeight = swap ? videoWidth : videoHeight;

    const scale = (columnHeight / effectiveHeight) * zoom;
    const scaledWidth = effectiveWidth * scale;
    const maxPan = scaledWidth - columnWidth;
    const cropStep = maxPan > 0 ? (maxPan * spread) / (count - 1) : 0;
    const startOffset = (maxPan - cropStep * (count - 1)) / 2;

    return {
        columnWidth,
        columnHeight,
        scale,
        scaledWidth,
        columnXs: Array.from({ length: count }, (_, i) => margin + i * (columnWidth + gap)),
        panOffsets: Array.from({ length: count }, (_, i) => startOffset + cropStep * i),
    };
}

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

/** Stripes stacked from slot 0 at the bottom over one covering image; `framing` zoom >= 1, pans -1 (left/top edge) to 1, clamped, rotation in degrees clockwise added to the camera's turn (`quarterTurns` is the total). */
export function computeStripeLayout({ viewWidth, viewHeight, layout, videoWidth, videoHeight, framing }) {
    const { count, gap, margin, rotationSteps } = layout;
    const zoom = Math.max(1, framing?.zoom ?? 1);
    const panX = clamp(framing?.panX ?? 0, -1, 1);
    const panY = clamp(framing?.panY ?? 0, -1, 1);
    const stripeWidth = viewWidth - 2 * margin;
    const stripeHeight = (viewHeight - 2 * margin - (count - 1) * gap) / count;
    const areaHeight = viewHeight - 2 * margin;

    const viewTurns = Math.round((framing?.rotation ?? 0) / 90);
    const quarterTurns = (((rotationSteps + viewTurns) % 4) + 4) % 4;
    const swap = quarterTurns === 1 || quarterTurns === 3;
    const effectiveWidth = swap ? videoHeight : videoWidth;
    const effectiveHeight = swap ? videoWidth : videoHeight;

    const scale = Math.max(stripeWidth / effectiveWidth, areaHeight / effectiveHeight) * zoom;
    const slackX = (effectiveWidth * scale - stripeWidth) / 2;
    const slackY = (effectiveHeight * scale - areaHeight) / 2;
    const imageX = margin + stripeWidth / 2 - panX * slackX;
    const imageY = margin + areaHeight / 2 - panY * slackY;

    return {
        scale,
        quarterTurns,
        stripes: Array.from({ length: count }, (_, i) => {
            const y = viewHeight - margin - stripeHeight - i * (stripeHeight + gap);
            return { x: margin, y, width: stripeWidth, height: stripeHeight, spriteX: imageX - margin, spriteY: imageY - y };
        }),
    };
}

/** Row movements turned a quarter counter-clockwise for the stripes: +x goes up (-y), +y goes right (+x), scaleY widens (scaleX). */
export function quarterTurnOffsets({ offsetX, offsetY, scaleY, scale }) {
    return {
        offsetX: offsetY,
        offsetY: offsetX.map(x => -x),
        scaleX: scaleY,
        scaleY: offsetX.map(() => 0),
        scale,
    };
}
