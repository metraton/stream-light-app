// --- StreamLightApp (slim orchestrator) ---
import { CONFIG } from './config.js';
import { EFFECTS } from './effects.js';
import { EffectEngine } from './effect-engine.js';
import { GlowEngine } from './glow-engine.js';
import { GLOW_SEQUENCES } from './glow-sequences.js';
import { GLOW_MODE_SEQUENCE, canonicalGlowMode } from './glow-map.js';
import { BASE_STATE } from './mood-map.js';
import { EASING_MAP } from './easing.js';
import { RATES } from './tempo.js';
import { ColorSequencer, PATTERN_RATES } from './color-sequencer.js';
import { BASE_CAMERA, frameLooks, nextBase, restoreBase } from './base-color.js';
import { ColumnManager } from './columns.js';
import { toggleScreenEffect, toggleLastScreenEffect } from './screen-stack.js';
import { Overlay, loadOverlayFont } from './overlay.js';
import { setupShortcuts } from './shortcuts.js';
import { connectLiveBridge } from './live-bridge.js';
import {
    setupWebcam, createTestPattern, defaultRotationSteps, enumerateCameras, noCamerasMessage, watchCameraDevices,
} from './camera.js';
import {
    describeCameras, reconcileOrder, rotationKeys, nextCameraKey, cameraToShow, setCameraEnabled, moveCamera,
    loadCameraOrder, saveCameraOrder,
} from './camera-rotation.js';
import { ControlPanel } from './panel/panel.js';
import { INTENSITY_MIN, INTENSITY_MAX } from './panel/effect-controls.js';

// The stage always renders at 1080p and CSS scales the canvas to the window,
// so the layout and its pixel-sized margins, gaps and glow never depend on the window.
const RENDER_WIDTH = 1920;
const RENDER_HEIGHT = 1080;

// Frame-rate caps the panel cycles through; 0 is Pixi's "no cap" (the monitor's refresh rate).
const MAX_FPS_OPTIONS = [30, 60, 0];
const DEFAULT_MAX_FPS = 30;
const FIRST_MOVEMENT = 'expand';

/** A stored easing is one curve name or an array of them, each known to EASING_MAP. */
function isEasing(value) {
    const curves = Array.isArray(value) ? value : [value];
    return curves.length > 0 && curves.every(c => typeof c === 'string' && Object.hasOwn(EASING_MAP, c));
}

export class StreamLightApp {
    constructor() {
        this.pixiApp = null;
        this.videoElement = null;
        this.videoTexture = null;
        this.columnManager = null;
        this.effectEngine = new EffectEngine();
        this.glowEngine = new GlowEngine();
        this.sequencer = new ColorSequencer();
        this.overlay = null;
        this.panel = null;
        this.maxFPS = DEFAULT_MAX_FPS;
        // Active layer names, the single source of truth for the panel's highlights.
        this.currentGlowMode = BASE_STATE.glow;
        this.currentMovement = BASE_STATE.movement;
        this.lastMovement = FIRST_MOVEMENT;
        this.currentMood = BASE_STATE.mood;
        this.baseColor = BASE_CAMERA;
        this.lastScreenEffect = null;
        // Panel tweaks per effect ({ rate, easing, intensity }) over the frozen
        // definitions; the color layer keeps its own in sequencer.patternRates.
        this.tweaks = { movement: {}, glow: {} };
        this.stagedChanges = [];
        // The rotation order (camera-rotation.js) and the cameras the browser lists now;
        // activeCameraKey is null while the test pattern stands in for a camera.
        this.cameraOrder = [];
        this.cameras = [];
        this.cameraError = null;
        this.activeCameraKey = null;
        this._cameraWork = Promise.resolve();
    }

    /**
     * Builds the stage around the first enabled camera, or the test pattern with a notice when
     * none opens, and follows camera changes for the whole session. Needs no user gesture.
     */
    async start() {
        this.cameraOrder = loadCameraOrder();
        await this._listCameras();
        const [, shown] = await Promise.all([
            this.createPixiApp(),
            this._openFeed(cameraToShow(this.cameraOrder, this.cameras, null)),
        ]);
        this._useFeed(shown);
        this.setup();
        watchCameraDevices(() => this.refreshCameras());
    }

    setup() {
        this.columnManager = new ColumnManager(this.pixiApp);
        this.columnManager.setVideo(this.videoElement, this.videoTexture);
        this.columnManager.create();

        this.overlay = new Overlay(this.pixiApp);
        this.overlay.create();
        // The overlay first draws in the fallback face; startup never waits on the font,
        // since a stalled font request never settles.
        loadOverlayFont().then(faces => {
            if (faces.length > 0) this.overlay.refresh();
        });

        this.panel = new ControlPanel(this);
        this.panel.create();

        // Wire sequencer to apply color frames to columns
        this.sequencer.onFrameChange((frame, stepIndex) => {
            this._applyColorFrame(frame);
        });

        // Paint the sequencer's current frame: neutral at startup, since the
        // base state selects no colors.
        this.reapplyColors();

        setupShortcuts(this);
        connectLiveBridge(this);

        this.pixiApp.ticker.add(() => this.update());
    }

    async createPixiApp() {
        this.pixiApp = new PIXI.Application();
        await this.pixiApp.init({
            width: RENDER_WIDTH,
            height: RENDER_HEIGHT,
            backgroundColor: 0x000000,
            antialias: true,
            resolution: 1,
        });
        this.setMaxFPS(this.maxFPS);
        document.getElementById('app').appendChild(this.pixiApp.canvas);
    }

    /** Cap rendering at `fps` frames per second; 0 renders at the monitor's refresh rate. */
    setMaxFPS(fps) {
        this.maxFPS = fps;
        this.pixiApp.ticker.maxFPS = fps;
    }

    /** Step the frame-rate cap 30 -> 60 -> Monitor -> 30. Returns the new cap. */
    cycleMaxFPS() {
        const next = MAX_FPS_OPTIONS[(MAX_FPS_OPTIONS.indexOf(this.maxFPS) + 1) % MAX_FPS_OPTIONS.length];
        this.setMaxFPS(next);
        return next;
    }

    // --- Color Frame Application ---
    _applyColorFrame(frame) {
        if (!this.columnManager) return;
        this.columnManager.paint(frameLooks(frame, this.sequencer.selectedColors, this.baseColor));
        this.refreshPanel();
    }

    /** `|`: the next base for unlit columns, skipping the colors selected now. */
    cycleBase() {
        this.baseColor = nextBase(this.baseColor, this.sequencer.selectedColors);
        this.reapplyColors();
    }

    /** Shift+`|`: unlit columns back to the untinted camera. */
    resetBase() {
        this.baseColor = BASE_CAMERA;
        this.reapplyColors();
    }

    /** Take a preset's base; a missing or unknown one is Cámara. */
    importBase(saved) {
        this.baseColor = restoreBase(saved);
    }

    // --- Tempo and per-effect tweaks ---

    _beatNow() {
        return this.sequencer.beatAt(performance.now());
    }

    _engineFor(layer) {
        return layer === 'movement' ? this.effectEngine : this.glowEngine;
    }

    /** What `name` plays with: the panel's tweak over the definition's defaults. */
    _settingsFor(layer, name, def) {
        const tweak = this.tweaks[layer][name] ?? {};
        return {
            rate: tweak.rate ?? def.rate,
            easing: tweak.easing ?? def.easing,
            intensity: tweak.intensity ?? 1,
        };
    }

    _setTweak(layer, name, field, value) {
        (this.tweaks[layer][name] ??= {})[field] = value;
    }

    /** Set the rate (steps per beat) of what a layer plays now, keeping its
     *  current step on the grid; the effect keeps that rate the next time it is triggered. */
    setLayerRate(layer, rate) {
        if (layer === 'color') {
            this.sequencer.setRate(rate);
        } else {
            const engine = this._engineFor(layer);
            if (!engine.active) return;
            engine.setRate(rate, this._beatNow());
            this._setTweak(layer, engine.active.name, 'rate', rate);
        }
        this.refreshPanel();
    }

    /** Set the easing curve of the movement or glow playing now. */
    setLayerEasing(layer, easing) {
        const engine = this._engineFor(layer);
        if (!engine.active) return;
        engine.setEasing(easing);
        this._setTweak(layer, engine.active.name, 'easing', easing);
        this.refreshPanel();
    }

    /** Scale the glow playing now, or the movement tweakedMovement() names, playing or not (1 = as defined). */
    setLayerIntensity(layer, intensity) {
        const engine = this._engineFor(layer);
        const name = layer === 'movement' ? this.tweakedMovement() : engine.active?.name;
        if (!name) return;
        if (engine.active?.name === name) engine.setIntensity(intensity);
        this._setTweak(layer, name, 'intensity', intensity);
    }

    /** The movement the Movimiento section edits: the one playing, else the last one played. */
    tweakedMovement() {
        return this.currentMovement !== 'none' ? this.currentMovement : this.lastMovement;
    }

    /** True when movement `name` plays with a rate, easing or intensity other than its definition's. */
    hasMovementTweak(name) {
        const def = EFFECTS[name];
        if (!def) return false;
        const settings = this._settingsFor('movement', name, def);
        return settings.rate !== def.rate || settings.intensity !== 1
            || JSON.stringify(settings.easing) !== JSON.stringify(def.easing);
    }

    /** Forget the edited movement's tweaks; on stage it plays as defined from now on. */
    resetMovementTweak() {
        delete this.tweaks.movement[this.tweakedMovement()];
        this._retunePlaying('movement');
        this.refreshPanel();
    }

    _retunePlaying(layer) {
        const engine = this._engineFor(layer);
        if (!engine.active) return;
        const { rate, easing, intensity } = this._settingsFor(layer, engine.active.name, engine.active.def);
        engine.setRate(rate, this._beatNow());
        engine.setEasing(easing);
        engine.setIntensity(intensity);
    }

    /** Per layer, the label of what actually plays and its rate, easing and
     *  intensity; null where the layer has nothing that moves. */
    nowPlaying() {
        const fromEngine = (engine, label) => ({
            label,
            rate: engine.active?.phase.rate ?? null,
            easing: engine.active?.easing ?? null,
            intensity: engine.active?.intensity ?? null,
        });
        const { pattern, variant } = this.sequencer;
        const patternLabel = pattern[0].toUpperCase() + pattern.slice(1) + (variant ? ' ⇄' : '');
        const staticGlow = this.currentGlowMode === 'static' ? 'Static' : 'None';
        return {
            color: { label: patternLabel, rate: this.sequencer.rate, easing: null, intensity: null },
            movement: fromEngine(this.effectEngine, EFFECTS[this.currentMovement]?.label ?? 'None'),
            glow: fromEngine(this.glowEngine, this.glowEngine.active?.def.label ?? staticGlow),
        };
    }

    /** Tweaks as plain data, for presets. */
    exportTweaks() {
        return structuredClone({ ...this.tweaks, color: this.sequencer.patternRates });
    }

    /** Replace the tweaks with stored ones, keeping only values the panel could have set
     *  on an effect that still exists (a removed one such as freeze is dropped, an intensity
     *  out of range is clamped); the movement and glow playing now take them at once. */
    importTweaks(saved) {
        this.resetTweaks();
        const defined = { movement: EFFECTS, glow: GLOW_SEQUENCES };
        for (const layer of ['movement', 'glow']) {
            for (const [name, tweak] of Object.entries(saved?.[layer] ?? {})) {
                if (!Object.hasOwn(defined[layer], name)) continue;
                if (!tweak || typeof tweak !== 'object') continue;
                if (RATES.includes(tweak.rate)) this._setTweak(layer, name, 'rate', tweak.rate);
                if (isEasing(tweak.easing)) this._setTweak(layer, name, 'easing', tweak.easing);
                if (Number.isFinite(tweak.intensity)) {
                    this._setTweak(layer, name, 'intensity', Math.min(INTENSITY_MAX, Math.max(INTENSITY_MIN, tweak.intensity)));
                }
            }
        }
        for (const [pattern, rate] of Object.entries(saved?.color ?? {})) {
            if (Object.hasOwn(PATTERN_RATES, pattern) && RATES.includes(rate)) this.sequencer.patternRates[pattern] = rate;
        }
        this._retunePlaying('movement');
        this._retunePlaying('glow');
    }

    resetTweaks() {
        this.tweaks = { movement: {}, glow: {} };
        this.sequencer.patternRates = {};
    }

    // --- Public API (called by shortcuts) ---

    /** The one entry point for scene changes: run `change` now, or hold it for
     *  the next commit while a cue is armed. Colors and the pattern stage in the
     *  sequencer itself; only the pattern's mood highlight drop goes through here. */
    _dispatch(change) {
        if (this.sequencer.staging) {
            this.stagedChanges.push(change);
        } else {
            change();
        }
    }

    /** Make now beat 0 at the current BPM; pattern, movement and glow start their step 0 on it. */
    downbeat() {
        this.sequencer.downbeat(performance.now());
        this.effectEngine.restartAt(0);
        this.glowEngine.restartAt(0);
    }

    _changeColors(change) {
        change();
        if (!this.sequencer.staging) this.downbeat();
    }

    toggleColor(colorIdx) {
        this._changeColors(() => this.sequencer.toggleColor(colorIdx));
    }

    selectOnlyColor(colorIdx) {
        this._changeColors(() => this.sequencer.selectOnly(colorIdx));
    }

    shuffleColors() {
        this._changeColors(() => this.sequencer.selectAllShuffled());
    }

    /** A manual pattern leaves the mood, as a manual movement or glow does. */
    setPattern(pattern, variant = false) {
        this.sequencer.setPattern(pattern, variant);
        this.clearMood();
    }

    /** Play a movement effect (independent from color); rate and easing override its own. */
    playMovement(effectName, rate = null, easing = null) {
        this._dispatch(() => this._playMovement(effectName, rate, easing));
    }

    stopEffect() {
        this._dispatch(() => this._stopMovement());
    }

    /** Set the glow layer to a quick mode (glow-map.js); removed mode names are
     *  translated. rate and easing override the sequence's own. */
    setGlowMode(requestedMode, rate = null, easing = null) {
        this._dispatch(() => this._setGlowMode(requestedMode, rate, easing));
    }

    _playMovement(effectName, rate, easing) {
        const def = EFFECTS[effectName];
        if (!def) return;
        const settings = this._settingsFor('movement', effectName, def);
        if (rate) settings.rate = rate;
        if (easing) settings.easing = easing;
        this.effectEngine.play(effectName, def, settings);
        this.currentMovement = effectName;
        this.lastMovement = effectName;
        this.currentMood = null;           // manual change drops the mood highlight
        this.refreshPanel();
    }

    _stopMovement() {
        this.effectEngine.stop();
        this.columnManager.resetOffsets();
        this.currentMovement = 'none';
        this.currentMood = null;
        this.refreshPanel();
    }

    _setGlowMode(requestedMode, rate, easing) {
        const mode = canonicalGlowMode(requestedMode);
        this.currentGlowMode = mode;
        this.currentMood = null; // manual change drops the mood highlight
        if (mode === 'none') {
            this.stopGlowEffect();
        } else if (mode === 'static') {
            // Static: constant glow, no animation
            this.glowEngine.stop();
            this.columnManager.setAllGlow(CONFIG.glow.outerStrength > 0 ? 1 : 0.8);
        } else {
            this.playGlowEffect(GLOW_MODE_SEQUENCE[mode] ?? mode, rate, easing);
        }
    }

    playGlowEffect(name, rate = null, easing = null) {
        const def = GLOW_SEQUENCES[name];
        if (!def) return;
        const settings = this._settingsFor('glow', name, def);
        if (rate) settings.rate = rate;
        if (easing) settings.easing = easing;
        this.glowEngine.play(name, def, settings);
    }

    stopGlowEffect() {
        this.glowEngine.stop();
        this.columnManager.setAllGlow(0);
        this.currentGlowMode = 'none';
        this.currentMood = null;
    }

    /** Apply a mood (mood-map.js): colors, pattern, movement, glow and a rate
     *  per layer, plus the movement and glow easings it names; the BPM stays the
     *  song's. Live, the press is a downbeat and every layer starts on it, the
     *  color rotation from frame 0 even when it was paused. While a cue is armed
     *  the colors and pattern go to the pending combo and the rest waits for the commit.
     *  @param {object} mood - mood definition
     *  @param {string|null} moodKey - mood name, for the active-state highlight */
    applyMood(mood, moodKey = null) {
        this.sequencer.setColors(mood.colors);
        this.sequencer.setPattern(mood.pattern);
        if (!this.sequencer.staging) this.downbeat();
        this._dispatch(() => {
            // A pattern pressed after the mood on the cue keeps its own rate.
            if (this.sequencer.pattern === mood.pattern) this.sequencer.setRate(mood.rates.color, false);
            this.sequencer.play(true);

            if (mood.movement && mood.movement !== 'none') {
                this._playMovement(mood.movement, mood.rates.movement, mood.easings?.movement);
            } else {
                this._stopMovement();
            }

            if (mood.glow && mood.glow !== 'none') {
                this._setGlowMode(mood.glow, mood.rates.glow, mood.easings?.glow);
            } else {
                this.stopGlowEffect();
            }

            // Set after the layer calls, which clear currentMood, so the mood button highlights.
            this.currentMood = moodKey;
            this.refreshPanel();
        });
    }

    /** Mood None: clear only the active-mood highlight. The live layers stay as
     *  they are; each has its own None button. */
    clearMood() {
        this._dispatch(() => {
            this.currentMood = null;
            this.refreshPanel();
        });
    }

    /** CUE (Backspace / panel Cue): stage a new combo while the live rotation
     *  keeps playing. Colors, pattern, movement, glow and mood pressed meanwhile
     *  wait for the commit, which starts from the base movement, glow and mood
     *  and replays them in press order; BPM stays live. Cueing again starts the
     *  combo over. */
    cue() {
        this.sequencer.startStaging(BASE_STATE.pattern, true);
        this.stagedChanges = [];
        this.refreshPanel();
    }

    /** Commit a cue (Space / panel Play while staging): pending -> live, play
     *  from 0, reset layers when the cue asked, run the staged changes in press
     *  order; a commit that changes the colors is the downbeat. */
    commitCue() {
        const liveColors = this.sequencer.selectedColors.join();
        const res = this.sequencer.commitStaged();
        if (res && res.fullReset) this._resetLayersToBase();
        const changes = this.stagedChanges;
        this.stagedChanges = [];
        for (const change of changes) change();
        if (res && this.sequencer.selectedColors.join() !== liveColors) this.downbeat();
        this.refreshPanel();
    }

    /** Return every performance layer to BASE_STATE, playing with no colors
     *  (Escape, Reset to Defaults); the BPM stays the song's. Layout, filters, the base, rotation and
     *  the FPS cap are not performance layers and stay as they are. */
    resetToBase() {
        this.sequencer.resetToBase();
        this.stagedChanges = [];
        this._resetLayersToBase();
        this.refreshPanel();
    }

    /** Movement, glow and mood to BASE_STATE; the sequencer resets itself. */
    _resetLayersToBase() {
        if (BASE_STATE.movement === 'none') {
            this._stopMovement();
        } else {
            this._playMovement(BASE_STATE.movement, null, null);
        }
        this._setGlowMode(BASE_STATE.glow, null, null);
        this.currentMood = BASE_STATE.mood;
    }

    /** Re-render columns from the ColorSequencer's current frame, the single
     *  source of truth for column colors: at startup, after a rebuild (resize /
     *  layout change), and after a color-value or preset change. */
    reapplyColors() {
        if (this.sequencer) this.sequencer._applyCurrentFrame();
    }

    toggleFullscreen() {
        if (!document.fullscreenElement) {
            document.documentElement.requestFullscreen().catch(() => {});
            document.body.classList.add('hide-cursor');
        } else {
            document.exitFullscreen().catch(() => {});
            document.body.classList.remove('hide-cursor');
        }
    }

    /** Fade the text overlay in or out (key 9 / panel); refreshPanel refreshes the panel's Texto button. */
    toggleOverlay() {
        if (!this.overlay) return;
        this.overlay.toggle();
        this.refreshPanel();
    }

    /** Pantalla button: turn effect `id` on in place of the one that was on, or off when it is on. */
    toggleScreenEffect(id) {
        this.lastScreenEffect = toggleScreenEffect(CONFIG.screenEffects, id);
        this._screenChanged();
    }

    /** Key 8: turn the last selected Pantalla effect off or back on; nothing before one was selected. */
    toggleLastScreenEffect() {
        this.lastScreenEffect = toggleLastScreenEffect(CONFIG.screenEffects, this.lastScreenEffect);
        this._screenChanged();
    }

    _screenChanged() {
        this.columnManager.screenLayer.apply();
        this.refreshPanel();
    }

    /** Cycle orientation 0°→90°→180°→270°→0°. Returns the new step (0-3). */
    cycleRotation() {
        CONFIG.columns.rotationSteps = (((CONFIG.columns.rotationSteps || 0) + 1) % 4);
        this.columnManager.rebuild();
        this.reapplyColors();
        if (this.overlay) this.overlay.moveToTop();
        return CONFIG.columns.rotationSteps;
    }

    togglePanel() {
        if (this.panel) this.panel.toggle();
    }

    // --- Cameras ---
    // Every camera change runs through _queueCameraWork, one at a time: a burst of devicechange
    // events and key presses must never open two streams or interleave a list with a switch.

    _activeCameraTrack() {
        return this.videoElement?.srcObject?.getVideoTracks()[0];
    }

    /** Reset the orientation to the live camera's default, overriding any manual rotation. */
    _applyCameraRotation() {
        CONFIG.columns.rotationSteps = defaultRotationSteps(this._activeCameraTrack()?.label);
    }

    _queueCameraWork(work) {
        this._cameraWork = this._cameraWork.then(work).catch(e => console.error('Camera update failed:', e));
        return this._cameraWork;
    }

    /** Key 0: show the next enabled camera in the panel's order. */
    nextCamera() {
        return this._queueCameraWork(() =>
            this._show(nextCameraKey(this.cameraOrder, this.cameras, this.activeCameraKey)));
    }

    /** Re-read the cameras after one was plugged in, removed or stopped, keeping the one on stage while it can stay. */
    refreshCameras() {
        return this._queueCameraWork(async () => {
            await this._listCameras();
            this.panel?.refreshCameras?.();
            await this._show(cameraToShow(this.cameraOrder, this.cameras, this.activeCameraKey));
        });
    }

    /** Panel: take camera `key` in or out of the rotation; disabling the camera on stage moves to the next. */
    setCameraEnabled(key, enabled) {
        return this._changeCameraOrder(order => setCameraEnabled(order, key, enabled));
    }

    /** Panel: move camera `key` one place earlier (-1) or later (+1) in the rotation. */
    moveCamera(key, direction) {
        return this._changeCameraOrder(order => moveCamera(order, this.cameras, key, direction));
    }

    _changeCameraOrder(change) {
        return this._queueCameraWork(async () => {
            this.cameraOrder = change(this.cameraOrder);
            saveCameraOrder(this.cameraOrder);
            this.panel?.refreshCameras?.();
            await this._show(cameraToShow(this.cameraOrder, this.cameras, this.activeCameraKey));
        });
    }

    async _listCameras() {
        const { cameras, error } = await enumerateCameras();
        this.cameras = describeCameras(cameras);
        this.cameraError = error;
        const order = reconcileOrder(this.cameraOrder, this.cameras);
        if (order.length !== this.cameraOrder.length) saveCameraOrder(order);
        this.cameraOrder = order;
    }

    /** Put camera `key` on stage, or the test pattern when it is null; nothing reopens if it is already there. */
    async _show(key) {
        if (key !== null && key === this.activeCameraKey) return;
        if (key === null && this.activeCameraKey === null) {
            this._setCameraNotice(this._cameraNotice(this.cameraError));
            return;
        }
        // A camera may refuse a second open while its own stream is still live, so the old one stops first.
        this._activeCameraTrack()?.stop();
        this._useFeed(await this._openFeed(key));
    }

    /** Opens camera `key`, else each next one in the rotation in turn; the test pattern and a notice when none opens. */
    async _openFeed(key) {
        let error = this.cameraError;
        const tried = new Set();
        while (key !== null && !tried.has(key)) {
            tried.add(key);
            const camera = this.cameras.find(cam => cam.key === key);
            try {
                return { feed: await setupWebcam(camera.deviceId), key, notice: null };
            } catch (e) {
                console.error(`Camera "${key}" failed to open (${e.name}):`, e);
                error = e;
                key = nextCameraKey(this.cameraOrder, this.cameras, key);
            }
        }
        return { feed: createTestPattern(), key: null, notice: this._cameraNotice(error) };
    }

    _cameraNotice(error) {
        if (this.cameras.length === 0) return noCamerasMessage(error);
        if (rotationKeys(this.cameraOrder, this.cameras).length === 0) {
            return "All cameras are disabled — enable one in the panel's Cámaras section (P)";
        }
        return `Cameras found but none could be opened (${error?.name ?? 'unknown error'})`;
    }

    _setCameraNotice(text) {
        const notice = document.getElementById('camera-notice');
        notice.textContent = text ?? '';
        notice.hidden = !text;
    }

    /** Make `feed` the stage's video. Before setup() it only stores the feed, which setup() builds the stage around. */
    _useFeed({ feed, key, notice }) {
        const oldTexture = this.videoTexture;
        this.videoElement = feed.videoElement;
        this.videoTexture = feed.videoTexture;
        this.activeCameraKey = key;
        this._setCameraNotice(notice);
        if (key !== null) {
            this._applyCameraRotation();
            // A camera that disconnects or fails ends its track, which devicechange may never report.
            this._activeCameraTrack().addEventListener('ended', () => this.refreshCameras(), { once: true });
        }
        if (!this.columnManager) return;
        this.columnManager.setVideo(this.videoElement, this.videoTexture);
        this.panel?.refreshRotationLabel?.();
        this.columnManager.rebuild();
        this.reapplyColors();
        if (this.overlay) this.overlay.moveToTop();
        oldTexture?.destroy(true);
        this.refreshPanel();
        this.panel?.refreshCameras?.();
    }

    /** Refresh the panel's live views (Now Playing, sequencer, Movimiento, Glow, Texto, Pantalla) from the app's state. */
    refreshPanel() {
        if (this.panel) this.panel.refreshSequencerUI();
    }

    // --- Main Loop ---
    // The video texture is not uploaded here: Pixi 8's VideoSource auto-updates
    // itself from requestVideoFrameCallback, once per new camera frame.
    update() {
        const now = performance.now();
        this.sequencer.update(now);
        const beat = this.sequencer.beatAt(now);
        this.columnManager.tickEffects(beat);

        const scaleFactor = this.pixiApp.screen.height / 1080;
        const offsets = this.effectEngine.compute(CONFIG.columns.count, scaleFactor, beat);
        if (offsets) {
            this.columnManager.applyOffsets(offsets);
        }

        const glowData = this.glowEngine.compute(CONFIG.columns.count, beat);
        if (glowData) {
            this.columnManager.applyGlowIntensities(glowData.intensity);
        }

        this.overlay.tick(now, beat, this.sequencer.selectedColors);
    }
}
