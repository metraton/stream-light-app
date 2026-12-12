// --- Column Manager (layout, creation, color management) ---
import { CONFIG } from './config.js';
import { effectiveFilter, isNeutral } from './color-filter.js';
import { effectById, runsOnBeat, chainKey } from './effects-registry.js';
import { ScreenLayer } from './screen-layer.js';
import { computeStageLayout, computeStripeLayout, quarterTurnOffsets } from './stage-layout.js';
import { fitFilter } from './stage-views.js';

// ============================================================================
// UNIFIED MOVEMENT MARGIN RULE  (single source of truth — tune here)
// ----------------------------------------------------------------------------
// Every movement (Wave, Broken, Shake, Expand, Equalizer) is clamped so a
// column's visual edge never comes closer to the screen edge than a RESERVE,
// leaving consistent breathing room at top/bottom (and left/right) at ANY
// margin value and ANY screen size.
//
// The reserve is a PERCENTAGE OF THE LAYOUT MARGIN, not a fixed pixel count
// and not a percentage of the screen. Rationale:
//   * It respects the user's actual margin setting — a bigger margin yields a
//     proportionally bigger reserve, so the feel is consistent as the margin
//     changes (the explicit requirement).
//   * It is screen-size independent: the margin is the chosen reference, so a
//     larger viewport does not let movements creep toward the edge.
//   * It is derived from the well-behaved movements: at margin=20, Wave's
//     ±15px extreme leaves ~5px (25% of the margin) of breathing room and
//     "reaches almost the end" — exactly the reference feel the user named.
// A 2px absolute floor guards the hard screen edge when margin is near 0.
const EDGE_RESERVE_FRACTION = 0.25; // keep 25% of the margin as breathing room
const EDGE_RESERVE_FLOOR = 2;       // px hard floor at the screen edge (margin≈0)

/** The px gap to keep between any column edge and the screen edge, derived
 *  from the current layout margin. One rule, used by translation AND scale. */
function edgeReserve() {
    return Math.max(EDGE_RESERVE_FLOOR, CONFIG.columns.margin * EDGE_RESERVE_FRACTION);
}

/** Load `cm` with the color adjust `settings`, replacing what it held. */
function loadColorMatrix(cm, settings) {
    cm.reset();
    const { brightness: b, contrast: c, saturation: s, hue: h, temperature: t } = settings;
    let chained = false;
    if (b !== 0) { cm.brightness(1 + b / 100, chained); chained = true; }
    if (c !== 1) { cm.contrast(c - 1, chained); chained = true; }
    if (s !== 1) { cm.saturate(s - 1, chained); chained = true; }
    if (h !== 0) { cm.hue(h, chained); chained = true; }
    if (t !== 0) {
        const tn = t / 100;
        cm._loadMatrix([
            1 + tn * 0.15, 0, 0, 0, tn * 0.02,
            0, 1 + tn * 0.03, 0, 0, 0,
            0, 0, 1 - tn * 0.15, 0, -tn * 0.02,
            0, 0, 0, 1, 0,
        ], chained);
    }
}

export class ColumnManager {
    /** Columns drawn into `view` (app.js _mountView): laid out in its width x height units, drawn at `scale` pixels per unit. */
    constructor(view) {
        this.view = view;
        // Every column and glow is drawn into this layer, which runs the screen
        // effects; it outlives rebuild(), so the effects survive a layout change.
        this.screenLayer = new ScreenLayer(view, CONFIG.screenEffects);
        this.videoElement = null;
        this.videoTexture = null;
        this.columns = [];
        // Per-column logical color (name or 'NEUTRAL'), the source of truth for
        // glow color + neutral-filter selection. Colors are driven entirely by
        // the ColorSequencer (app._applyColorFrame writes here); there is no
        // separate "color mode" — that legacy concept caused rebuild() to snap
        // back to RAINBOW and is removed.
        this.columnColors = [...CONFIG.colorOrder];
        this.columnTints = CONFIG.colorOrder.map(name => CONFIG.colors[name]);
    }

    setVideo(videoElement, videoTexture) {
        this.videoElement = videoElement;
        this.videoTexture = videoTexture;
    }

    get count() {
        return this.columns.length;
    }

    _slots() {
        const { columnWidth, columnHeight, scale, scaledWidth, columnXs, panOffsets } = computeStageLayout({
            stageWidth: this.view.width,
            stageHeight: this.view.height,
            layout: CONFIG.columns,
            videoWidth: this.videoElement.videoWidth,
            videoHeight: this.videoElement.videoHeight,
        });
        const { margin } = CONFIG.columns;
        return {
            scale,
            stripes: columnXs.map((x, i) => ({
                x, y: margin, width: columnWidth, height: columnHeight,
                spriteX: scaledWidth / 2 - panOffsets[i], spriteY: columnHeight / 2,
            })),
        };
    }

    create() {
        const { cornerRadius } = CONFIG.columns;
        const { scale, stripes } = this._slots();
        // rotationSteps: 0=0°, 1=90°, 2=180°, 3=270° (clockwise).
        const rotationSteps = ((CONFIG.columns.rotationSteps % 4) + 4) % 4;

        for (let i = 0; i < stripes.length; i++) {
            const { width: columnWidth, height: columnHeight } = stripes[i];
            const screenX = stripes[i].x;
            const screenY = stripes[i].y;

            const container = new PIXI.Container();
            container.x = screenX;
            container.y = screenY;

            const maskGfx = new PIXI.Graphics();
            maskGfx.roundRect(0, 0, columnWidth, columnHeight, cornerRadius);
            maskGfx.fill({ color: 0xffffff });
            container.addChild(maskGfx);
            container.mask = maskGfx;

            const sprite = new PIXI.Sprite(this.videoTexture);
            sprite.anchor.set(0.5, 0.5);

            // Orientation: rotationSteps * 90° clockwise (0/90/180/270).
            sprite.rotation = rotationSteps * (Math.PI / 2);

            sprite.scale.set(scale);

            sprite.x = stripes[i].spriteX;
            sprite.y = stripes[i].spriteY;

            // Color filter (brightness, contrast, saturation); applyFilters() attaches it.
            const colorMatrix = this._fit(new PIXI.ColorMatrixFilter());

            container.addChild(sprite);

            // Glow: GlowFilter on a shape behind the column
            const g = CONFIG.glow;
            const glowContainer = new PIXI.Container();
            glowContainer.x = screenX;
            glowContainer.y = screenY;

            const glowGfx = new PIXI.Graphics();
            glowGfx.roundRect(0, 0, columnWidth, columnHeight, cornerRadius);
            glowGfx.fill({ color: 0xffffff });

            const colorName = CONFIG.colorOrder[i];
            const glowColor = g.colorMode === 'white' ? 0xffffff
                : g.colorMode === 'custom' ? g.customColor
                : (CONFIG.colors[colorName] || 0xffffff);

            const glowFilter = this._fit(new PIXI.filters.GlowFilter({
                distance: g.distance,
                outerStrength: g.outerStrength,
                innerStrength: g.innerStrength,
                quality: g.quality,
                color: glowColor,
                knockout: true,
            }));
            glowGfx.filters = [glowFilter];

            glowContainer.addChild(glowGfx);
            this._setGlowAlpha(glowContainer, g.intensity);

            // Glow goes behind column
            this.screenLayer.container.addChild(glowContainer);
            this.screenLayer.container.addChild(container);

            this.columns.push({
                container,
                sprite,
                maskGfx,
                colorMatrix,
                // Effect filters by id, created on first use and kept while the column lives.
                effectFilters: new Map(),
                // The entries of the current chain that tickEffects() drives, refreshed by applyFilters().
                beatEffects: [],
                filterKey: null,
                glowContainer,
                glowGfx,
                glowFilter,
                baseX: screenX,
                baseY: screenY,
                width: columnWidth,
                height: columnHeight,
                index: i,
                offsetX: 0,
                offsetY: 0,
            });
        }
        this.applyFilters();
    }

    /** Recreate every column for the current layout, releasing the old columns' GPU resources but not the shared video texture. */
    rebuild() {
        for (const col of this.columns) {
            this.screenLayer.container.removeChild(col.container, col.glowContainer);
            // destroy() keeps sprite textures unless asked ({ texture: true }), so the video survives.
            col.container.destroy({ children: true });
            col.glowContainer.destroy({ children: true });
            col.colorMatrix.destroy();
            for (const filter of col.effectFilters.values()) filter.destroy();
            col.glowFilter.destroy();
        }
        this.columns = [];
        this.create();
        this.applyFilters();
        // NOTE: rebuild() no longer re-applies colors itself. The caller must
        // re-apply the ColorSequencer's current frame (app.reapplyColors())
        // right after, so the live combo (e.g. calm = solid blue) is restored
        // with NO intermediate rainbow flash. create() leaves sprites at their
        // default white tint, which is overwritten synchronously by the frame.
    }

    // --- Filters: color adjust (global + per-color offset), then the column effect ---
    /** Give every column [color adjust of the color slot it shows, ...CONFIG.columnEffects with its color],
     *  replacing `filters` only when the chain changes; a neutral adjust and an empty chain cost no pass. */
    applyFilters() {
        for (let i = 0; i < this.columns.length; i++) {
            const col = this.columns[i];
            const colorName = this.columnColors[i];
            // An uncolored ('NEUTRAL') column has slot -1 and gets the global values alone.
            const slot = CONFIG.colorOrder.indexOf(colorName);
            const settings = effectiveFilter(CONFIG.colorFilter, slot);
            const adjust = !isNeutral(settings);
            if (adjust) loadColorMatrix(col.colorMatrix, settings);

            const effects = CONFIG.columnEffects;
            const context = { color: slot === -1 ? null : CONFIG.colors[colorName] };
            const effectFilters = effects.map(({ id, params }) => this._effectFilter(col, id, params, context));
            col.beatEffects = effects.flatMap(({ id, params }, index) => {
                const effect = effectById(id);
                return runsOnBeat(effect, params) ? [{ effect, filter: effectFilters[index], params }] : [];
            });

            const key = (adjust ? 'adjust+' : '') + chainKey(effects);
            if (key === col.filterKey) continue;
            col.filterKey = key;
            const chain = adjust ? [col.colorMatrix, ...effectFilters] : effectFilters;
            col.sprite.filters = chain.length > 0 ? chain : null;
        }
    }

    /**
     * Advance the beat-driven effects, per column and on the screen layer, to
     * `beat` (the master clock's continuous beat position); each part returns
     * at once when it runs none.
     */
    tickEffects(beat) {
        this.screenLayer.tick(beat);
        if (!this.columns.some(col => col.beatEffects.length > 0)) return;
        const beatIndex = Math.floor(beat);
        const timing = { beatPhase: beat - beatIndex, beatIndex };
        for (const col of this.columns) {
            for (const { effect, filter, params } of col.beatEffects) effect.tick(filter, params, timing);
        }
    }

    /** The column's filter for effect `id`, created on first use, with `params` applied. */
    _effectFilter(col, id, params, context) {
        const effect = effectById(id);
        let filter = col.effectFilters.get(id);
        if (filter) {
            effect.update(filter, params, context);
        } else {
            filter = this._fit(effect.create(params, context));
            col.effectFilters.set(id, filter);
        }
        return filter;
    }

    _fit(filter) {
        return fitFilter(filter, this.view.scale);
    }

    /** Bring the screen effects in line with CONFIG.screenEffects. */
    applyScreenEffects() {
        this.screenLayer.apply();
    }

    // --- Glow ---
    /** Set a glow layer's opacity, clamped to 0-1, and skip drawing it entirely while it is 0. */
    _setGlowAlpha(glowContainer, intensity) {
        glowContainer.alpha = Math.max(0, Math.min(1, intensity));
        glowContainer.visible = glowContainer.alpha > 0;
    }

    setGlow(index, intensity) {
        const col = this.columns[index];
        if (!col || !col.glowContainer) return;
        this._setGlowAlpha(col.glowContainer, intensity);
    }

    setAllGlow(intensity) {
        for (let i = 0; i < this.columns.length; i++) {
            this.setGlow(i, intensity);
        }
    }

    applyGlowIntensities(intensities) {
        for (let i = 0; i < this.columns.length; i++) {
            const col = this.columns[i];
            if (!col.glowContainer) continue;
            this._setGlowAlpha(col.glowContainer, intensities[i] || 0);
        }
    }

    /** 'column' glow is the column's tint, so a Negro base glows invisibly on the black stage and Tenue dimly. */
    updateGlowColors() {
        const g = CONFIG.glow;
        for (let i = 0; i < this.columns.length; i++) {
            const col = this.columns[i];
            if (!col.glowFilter) continue;
            if (g.colorMode === 'white') {
                col.glowFilter.color = 0xffffff;
            } else if (g.colorMode === 'custom') {
                col.glowFilter.color = g.customColor;
            } else {
                col.glowFilter.color = this.columnTints[i];
            }
        }
    }

    /** Show `looks` ({ colorName, tint } per column, base-color.js frameLooks) and refit glow colors and filters to them. */
    paint(looks) {
        for (let i = 0; i < looks.length && i < this.columns.length; i++) {
            const col = this.columns[i];
            col.sprite.tint = looks[i].tint;
            col.container.alpha = 1;
            this.columnColors[i] = looks[i].colorName;
            this.columnTints[i] = looks[i].tint;
        }
        this.updateGlowColors();
        this.applyFilters();
    }

    updateGlowParams() {
        const g = CONFIG.glow;
        for (const col of this.columns) {
            if (!col.glowFilter) continue;
            col.glowFilter.outerStrength = g.outerStrength;
            col.glowFilter.innerStrength = g.innerStrength;
            this._setGlowAlpha(col.glowContainer, g.intensity);
        }
        this.updateGlowColors();
    }

    // --- Offsets (from effect engine) ---
    // Edge-clamping: every movement is bounded by ONE shared rule (edgeReserve)
    // so a column's edge never comes closer to the screen edge than a reserve
    // proportional to the layout margin. The column rect is
    // [baseX..baseX+width] × [baseY..baseY+height]; the screen is
    // [0..screenW] × [0..screenH]. The same reserve governs translation (x/y,
    // used by Wave/Broken/Shake/Expand) AND vertical scaling (scaleY, used by
    // Equalizer — which grows from center), so every movement leaves the same
    // consistent breathing room.
    applyOffsets(offsets) {
        if (!offsets) return;
        const reserve = edgeReserve(); // ONE rule for all movements (px from edge)
        const right = this.view.width - reserve;
        const bottom = this.view.height - reserve;

        for (let i = 0; i < this.columns.length; i++) {
            const col = this.columns[i];

            let ox = offsets.offsetX[i] || 0;
            ox = Math.max(reserve - col.baseX, Math.min(right - (col.baseX + col.width), ox));
            let oy = offsets.offsetY[i] || 0;
            oy = Math.max(reserve - col.baseY, Math.min(bottom - (col.baseY + col.height), oy));

            // Scale from the center: scaleY (Equalizer) grows the height alone,
            // scale (Golpe de zoom) both sides. Growing from the center adds
            // size*(scale-1)/2 beyond each edge, and the grown edge stops at the
            // same edge reserve as translation, at any margin value.
            const zoom = offsets.scale?.[i] || 0;
            const growY = offsets.scaleY?.[i] || 0;
            const growX = offsets.scaleX?.[i] || 0;
            const roomY = Math.max(0, Math.min(col.baseY + oy - reserve, bottom - (col.baseY + oy + col.height)));
            const roomX = Math.max(0, Math.min(col.baseX + ox - reserve, right - (col.baseX + ox + col.width)));
            const maxY = col.height > 0 ? (2 * roomY) / col.height : 0;
            const maxX = col.width > 0 ? (2 * roomX) / col.width : 0;
            let sy = Math.min(growY + zoom, maxY);
            let sx = Math.min(growX + zoom, maxX);
            // The zoom keeps the column's proportions, so the tighter clamp sets both axes.
            if (zoom !== 0) sx = sy = Math.min(growX + growY + zoom, maxX, maxY);
            this._place(col.container, col, ox, oy, sx, sy);
            if (col.glowContainer) this._place(col.glowContainer, col, ox, oy, sx, sy);
        }
    }

    /** Put `target` (a column or its glow) at offset (ox, oy), scaled by (1 + sx, 1 + sy) about the column's center. */
    _place(target, col, ox, oy, sx, sy) {
        const pivotX = sx !== 0 ? col.width / 2 : 0;
        const pivotY = sy !== 0 ? col.height / 2 : 0;
        target.pivot.set(pivotX, pivotY);
        target.position.set(col.baseX + ox + pivotX, col.baseY + oy + pivotY);
        target.scale.set(1 + sx, 1 + sy);
    }

    resetOffsets() {
        for (const col of this.columns) {
            col.offsetX = 0;
            col.offsetY = 0;
            this._place(col.container, col, 0, 0, 0, 0);
            // The glow resets with its column, or it stays at its last moved spot.
            if (col.glowContainer) this._place(col.glowContainer, col, 0, 0, 0, 0);
        }
    }
}

/** The columns as stripes stacked from slot 0 at the bottom, windows onto one camera image framed by CONFIG.vertical. */
export class StripeManager extends ColumnManager {
    _slots() {
        return computeStripeLayout({
            viewWidth: this.view.width,
            viewHeight: this.view.height,
            layout: CONFIG.columns,
            videoWidth: this.videoElement.videoWidth,
            videoHeight: this.videoElement.videoHeight,
            framing: CONFIG.vertical,
        });
    }

    /** Movements are defined for a row and play here turned with it (stage-layout.js quarterTurnOffsets). */
    applyOffsets(offsets) {
        if (!offsets) return;
        super.applyOffsets(quarterTurnOffsets(offsets));
    }
}

/** The column managers of every view driven as one, so the app and the panel keep a single manager. */
export class ViewGroup {
    constructor(managers) {
        this.managers = managers;
    }

    _each(method, args) {
        for (const manager of this.managers) manager[method](...args);
    }

    setVideo(...args) { this._each('setVideo', args); }
    create(...args) { this._each('create', args); }
    rebuild(...args) { this._each('rebuild', args); }
    applyFilters(...args) { this._each('applyFilters', args); }
    applyScreenEffects(...args) { this._each('applyScreenEffects', args); }
    tickEffects(...args) { this._each('tickEffects', args); }
    setGlow(...args) { this._each('setGlow', args); }
    setAllGlow(...args) { this._each('setAllGlow', args); }
    applyGlowIntensities(...args) { this._each('applyGlowIntensities', args); }
    updateGlowColors(...args) { this._each('updateGlowColors', args); }
    paint(...args) { this._each('paint', args); }
    updateGlowParams(...args) { this._each('updateGlowParams', args); }
    applyOffsets(...args) { this._each('applyOffsets', args); }
    resetOffsets(...args) { this._each('resetOffsets', args); }
}
