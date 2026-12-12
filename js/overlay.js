// --- Text overlay: the on-demand phrase (key 9), drawn above each view's screen layer ---
// Added to the view after its screen layer, so effects never reach it; moveToTop() restores that order.
import { CONFIG } from './config.js';
import { fitFilter } from './stage-views.js';
import {
    TEXT_FONT_FAMILY, TEXT_FONT_WEIGHT, WHITE, fadeAlpha, fadeDuration, flickerLevel, pulseGlow, textColor, textCenterY,
    wordSpacingPx,
} from './overlay-text.js';

// Neón glows from the letters' solid silhouette with the silhouette knocked out, so
// the halo stays outside them; a stronger glow on the outline fills the hollow.
const GLOW = { distance: 18, outerStrength: 2.5, quality: 0.3 };
const NEON_GLOW = { distance: 30, outerStrength: 4, quality: 0.3, knockout: true };
// Line and gap of the double outline, as fractions of the font size.
const LINE_FACTOR = 0.022;
const GAP_FACTOR = 0.04;
const LETTER_SPACING_FACTOR = 0.08;
// The phrase is scaled down to fit this share of the stage width.
const MAX_WIDTH_SHARE = 0.94;

const fontSpec = size => `${TEXT_FONT_WEIGHT} ${size}px "${TEXT_FONT_FAMILY}", sans-serif`;

/** Resolves with the overlay font's loaded faces, or [] when loading fails.
 *  A stalled request never settles, so callers must not gate startup on it. */
export async function loadOverlayFont() {
    // index.html loads this stylesheet non-blocking, so its @font-face may not exist yet;
    // loading before it does would resolve [] at once.
    const link = document.querySelector('link[href*="family=Fredoka"]');
    if (link && !link.sheet) {
        await new Promise(resolve => {
            link.addEventListener('load', resolve, { once: true });
            link.addEventListener('error', resolve, { once: true });
        });
    }
    return document.fonts.load(fontSpec(100)).catch(() => []);
}

function phraseCanvas(phrase, size, wordSpacing) {
    const line = Math.max(2, Math.round(size * LINE_FACTOR));
    const gap = Math.max(3, Math.round(size * GAP_FACTOR));
    const outer = 2 * line + gap;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    const setFont = () => {
        ctx.font = fontSpec(size);
        ctx.letterSpacing = `${Math.round(size * LETTER_SPACING_FACTOR)}px`;
        ctx.wordSpacing = `${wordSpacingPx(size, wordSpacing)}px`;
    };
    setFont();
    const pad = Math.ceil(outer + size * 0.1);
    canvas.width = Math.ceil(ctx.measureText(phrase).width) + 2 * pad;
    canvas.height = Math.ceil(size * 1.3) + 2 * pad;
    // Resizing a canvas resets its context, so the font is set again.
    setFont();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#fff';
    ctx.fillStyle = '#fff';
    return { canvas, ctx, x: canvas.width / 2, y: canvas.height / 2, outer, gap };
}

/** A white canvas of `phrase` as hollow letters outlined by two thin lines: a wide
 *  stroke, then a narrower one erased from its middle; nothing is filled. */
export function drawDoubleOutline(phrase, size, wordSpacing) {
    const { canvas, ctx, x, y, outer, gap } = phraseCanvas(phrase, size, wordSpacing);
    ctx.lineWidth = outer;
    ctx.strokeText(phrase, x, y);
    ctx.globalCompositeOperation = 'destination-out';
    ctx.lineWidth = gap;
    ctx.strokeText(phrase, x, y);
    return canvas;
}

/** The solid shape the double outline covers, on a canvas of the same size. */
function drawSilhouette(phrase, size, wordSpacing) {
    const { canvas, ctx, x, y, outer } = phraseCanvas(phrase, size, wordSpacing);
    ctx.fillText(phrase, x, y);
    ctx.lineWidth = outer;
    ctx.strokeText(phrase, x, y);
    return canvas;
}

function replaceTexture(sprite, canvas) {
    const old = sprite.texture;
    sprite.texture = PIXI.Texture.from(canvas);
    if (old !== PIXI.Texture.EMPTY) old.destroy(true);
}

export class Overlay {
    /** The phrase over one view ({ parent, width, height, scale }, as columns.js ColumnManager takes it). */
    constructor(view) {
        this.view = view;
        this.container = null;
        this.sprite = null;
        this.halo = null;
        this.glow = null;
        this.neonGlow = null;
        this.visible = false;
        this.alpha = 0;
        this.fade = { from: 0, to: 0, start: 0 };
        this.flickerSeed = Math.floor(Math.random() * 2 ** 31);
    }

    create() {
        this.container = new PIXI.Container();
        this.halo = new PIXI.Sprite();
        this.halo.anchor.set(0.5);
        this.neonGlow = fitFilter(new PIXI.filters.GlowFilter({ ...NEON_GLOW, color: WHITE }), this.view.scale);
        this.halo.filters = [this.neonGlow];
        this.sprite = new PIXI.Sprite();
        this.sprite.anchor.set(0.5);
        this.glow = fitFilter(new PIXI.filters.GlowFilter({ ...GLOW, color: WHITE }), this.view.scale);
        this.sprite.filters = [this.glow];
        this.container.addChild(this.halo, this.sprite);
        this.container.visible = false;
        this.view.parent.addChild(this.container);
        this.refresh();
    }

    /** Redraw the phrase and its position from CONFIG.text, fitted to this view; color and beat behavior follow every frame. */
    refresh() {
        const { phrase, size, wordSpacing, position } = CONFIG.text;
        const { width, height } = this.view;
        const canvas = drawDoubleOutline(phrase, size, wordSpacing);
        replaceTexture(this.sprite, canvas);
        replaceTexture(this.halo, drawSilhouette(phrase, size, wordSpacing));
        const fit = Math.min(1, (width * MAX_WIDTH_SHARE) / canvas.width);
        for (const sprite of [this.halo, this.sprite]) {
            sprite.scale.set(fit);
            sprite.position.set(width / 2, textCenterY(position, height));
        }
    }

    /** Fade the text in or out from wherever the current fade has reached. */
    setVisible(visible, now = performance.now()) {
        this.visible = visible;
        this.fade = { from: this.alpha, to: visible ? 1 : 0, start: now };
    }

    toggle(now = performance.now()) {
        this.setVisible(!this.visible, now);
    }

    /** Advance the fade, color, halo and beat behavior; `beat` is the clock's continuous beat position. */
    tick(now, beat) {
        const { from, to, start } = this.fade;
        this.alpha = fadeAlpha(from, to, now - start, fadeDuration(from, to));
        this.container.visible = this.alpha > 0;
        if (!this.container.visible) return;
        const settings = CONFIG.text;
        const color = textColor(settings);
        const flicker = settings.beat === 'flicker' ? flickerLevel(this.flickerSeed, now) : 1;
        const pulse = settings.beat === 'pulse' ? pulseGlow(beat) : 1;
        this.sprite.tint = color;
        this.sprite.alpha = flicker;
        this.glow.color = color;
        this.glow.outerStrength = GLOW.outerStrength * pulse * flicker;
        this.halo.visible = settings.neon;
        this.neonGlow.color = color;
        this.neonGlow.outerStrength = NEON_GLOW.outerStrength * pulse * flicker;
        this.container.alpha = this.alpha * (settings.opacity / 100);
    }

    /** Put the overlay back above the screen layer (call after a column rebuild). */
    moveToTop() {
        if (this.container) {
            this.view.parent.removeChild(this.container);
            this.view.parent.addChild(this.container);
        }
    }
}

/** One phrase shown over several views at once: the overlays fade, redraw and tick together. */
export class OverlayGroup {
    constructor(overlays) {
        this.overlays = overlays;
    }

    get visible() {
        return this.overlays[0].visible;
    }

    create() { this.overlays.forEach(overlay => overlay.create()); }
    refresh() { this.overlays.forEach(overlay => overlay.refresh()); }
    setVisible(visible, now = performance.now()) { this.overlays.forEach(overlay => overlay.setVisible(visible, now)); }
    toggle(now = performance.now()) { this.setVisible(!this.visible, now); }
    tick(now, beat) { this.overlays.forEach(overlay => overlay.tick(now, beat)); }
    moveToTop() { this.overlays.forEach(overlay => overlay.moveToTop()); }
}
