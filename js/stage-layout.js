// --- Stage layout: where the columns sit and how the camera frame is cropped into them ---

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const ROOM_EPSILON = 1e-9;

function totalQuarterTurns(rotationSteps, rotation = 0) {
    return (((rotationSteps + Math.round(rotation / 90)) % 4) + 4) % 4;
}

/**
 * Column positions and camera crops from the stage size, the shape fields, the landscape `framing` and the frame's
 * aspect ratio: 'repeat' fits the camera to each column's height, crops `spread` apart; 'single' lays one image
 * covering every column, like the stripes. `panRoom` says which pans can move the image.
 */
export function computeStageLayout({ stageWidth, stageHeight, layout, videoWidth, videoHeight, framing }) {
    const { count, gap, margin, rotationSteps, spread } = layout;
    const columnWidth = (stageWidth - 2 * margin - (count - 1) * gap) / count;
    const columnHeight = stageHeight - 2 * margin;
    const columnXs = Array.from({ length: count }, (_, i) => margin + i * (columnWidth + gap));
    const panX = clamp(framing?.panX ?? 0, -1, 1);
    const panY = clamp(framing?.panY ?? 0, -1, 1);

    const quarterTurns = totalQuarterTurns(rotationSteps, framing?.rotation);
    const swap = quarterTurns === 1 || quarterTurns === 3;
    const effectiveWidth = swap ? videoHeight : videoWidth;
    const effectiveHeight = swap ? videoWidth : videoHeight;

    if (framing?.mode === 'single') {
        const areaWidth = stageWidth - 2 * margin;
        const scale = Math.max(areaWidth / effectiveWidth, columnHeight / effectiveHeight) * Math.max(1, framing.zoom ?? 1);
        const slackX = (effectiveWidth * scale - areaWidth) / 2;
        const slackY = (effectiveHeight * scale - columnHeight) / 2;
        const imageX = margin + areaWidth / 2 - panX * slackX;
        const imageY = margin + columnHeight / 2 - panY * slackY;
        return {
            columnWidth, columnHeight, columnXs, scale, quarterTurns,
            panRoom: { x: slackX > ROOM_EPSILON, y: slackY > ROOM_EPSILON },
            stripes: columnXs.map(x => ({
                x, y: margin, width: columnWidth, height: columnHeight, spriteX: imageX - x, spriteY: imageY - margin,
            })),
        };
    }

    const scale = (columnHeight / effectiveHeight) * (framing?.zoom ?? 1);
    const scaledWidth = effectiveWidth * scale;
    const maxPan = scaledWidth - columnWidth;
    const cropStep = maxPan > 0 ? (maxPan * spread) / (count - 1) : 0;
    const slackX = maxPan - cropStep * (count - 1);
    const slackY = effectiveHeight * scale - columnHeight;
    const startOffset = slackX > 0 ? (slackX / 2) * (1 + panX) : slackX / 2;
    const spriteY = columnHeight / 2 - (slackY > 0 ? (panY * slackY) / 2 : 0);
    const panOffsets = Array.from({ length: count }, (_, i) => startOffset + cropStep * i);

    return {
        columnWidth, columnHeight, columnXs, scale, scaledWidth, panOffsets, quarterTurns,
        panRoom: { x: slackX > ROOM_EPSILON, y: slackY > ROOM_EPSILON },
        stripes: columnXs.map((x, i) => ({
            x, y: margin, width: columnWidth, height: columnHeight, spriteX: scaledWidth / 2 - panOffsets[i], spriteY,
        })),
    };
}

/** Stripes stacked from slot 0 at the bottom over one covering image; `framing` zoom >= 1, pans -1 (left/top edge) to 1, clamped, rotation in degrees clockwise added to the camera's turn (`quarterTurns` is the total). */
export function computeStripeLayout({ viewWidth, viewHeight, layout, videoWidth, videoHeight, framing }) {
    const { count, gap, margin, rotationSteps } = layout;
    const zoom = Math.max(1, framing?.zoom ?? 1);
    const panX = clamp(framing?.panX ?? 0, -1, 1);
    const panY = clamp(framing?.panY ?? 0, -1, 1);
    const stripeWidth = viewWidth - 2 * margin;
    const stripeHeight = (viewHeight - 2 * margin - (count - 1) * gap) / count;
    const areaHeight = viewHeight - 2 * margin;

    const quarterTurns = totalQuarterTurns(rotationSteps, framing?.rotation);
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
        panRoom: { x: slackX > ROOM_EPSILON, y: slackY > ROOM_EPSILON },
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
