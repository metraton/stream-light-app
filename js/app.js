// --- StreamLightApp (slim orchestrator) ---
import { CONFIG } from './config.js';
import { EFFECTS } from './effects.js';
import { EffectEngine } from './effect-engine.js';
import { GlowEngine } from './glow-engine.js';
import { GLOW_SEQUENCES } from './glow-sequences.js';
import { GLOW_MODE_SEQUENCE, canonicalGlowMode } from './glow-map.js';
import { BASE_STATE } from './mood-map.js';
import { EASING_MAP } from './easing.js';
import { GOLPES, GOLPE_LAYERS, DEFAULT_GOLPE } from './tempo.js';
import { ColorSequencer } from './color-sequencer.js';
import { BASE_CAMERA, frameLooks, nextBase, restoreBase } from './base-color.js';
import { ColumnManager, StripeManager, ViewGroup } from './columns.js';
import { selectEffect, toggleLastEffect, nextEffect, clearEffect } from './effect-choice.js';
import { Overlay, OverlayGroup, loadOverlayFont } from './overlay.js';
import { dualPortraitWidth, stageViews } from './stage-views.js';
import { setupShortcuts } from './shortcuts.js';
import { connectLiveBridge } from './live-bridge.js';
import { postMicCeiling, postMicStep } from './mic-control.js';
import { clipEventNotice, clipSaveNotice, createClipNotice, postClipSave } from './clip-control.js';
import {
    setupWebcam, probeCamera, watchLiveness, createTestPattern, defaultRotationSteps, enumerateCameras, noCamerasMessage,
    watchCameraDevices,
} from './camera.js';
import {
    describeCameras, reconcileOrder, rotationKeys, nextCameraKey, cameraToShow, rotationFrom, startupKeys,
    camerasToProbe, setCameraEnabled, moveCamera, loadCameraOrder, saveCameraOrder,
} from './camera-rotation.js';
import {
    assignFraming, framingFor, loadCameraFramings, restoreFraming, rotationStepsFor, storeCameraFraming,
} from './camera-framing.js';
import { ControlPanel } from './panel/panel.js';
import { INTENSITY_MIN, INTENSITY_MAX } from './panel/effect-controls.js';

// The stage renders at a fixed size (1920x1080, or the ?dual page) and CSS scales the canvas to the window,
// so the layout and its pixel-sized margins, gaps and glow never depend on the window.
const STAGE = stageViews(dualPortraitWidth(globalThis.location?.search ?? ''));
const CAMERA_SIZE = STAGE.portrait ? { width: 1920, height: 1080 } : { width: 1280, height: 720 };

// Frame-rate caps the panel cycles through; 0 is Pixi's "no cap" (the monitor's refresh rate).
const MAX_FPS_OPTIONS = [30, 60, 0];
const REPROBE_MS = 20000;
const DEFAULT_MAX_FPS = 30;
const FIRST_MOVEMENT = 'expand';

function factoryScene() {
    const golpes = Object.fromEntries(GOLPE_LAYERS.map(({ layer }) => [layer, DEFAULT_GOLPE]));
    return {
        colors: [...BASE_STATE.colors],
        pattern: BASE_STATE.pattern,
        variant: false,
        golpes,
        movement: { name: BASE_STATE.movement, easing: null },
        glow: { mode: BASE_STATE.glow, easing: null },
    };
}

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
        this.lastEffect = null;
        // Panel tweaks per effect ({ easing, intensity }) over the frozen definitions.
        this.tweaks = { movement: {}, glow: {} };
        this._layerGolpes = { movement: DEFAULT_GOLPE, glow: DEFAULT_GOLPE };
        this.sceneDefault = factoryScene();
        this._clearCue();
        // The rotation order (camera-rotation.js) and the cameras the browser lists now;
        // activeCameraKey is null while the test pattern stands in for a camera.
        this.cameraOrder = [];
        this.cameras = [];
        this.cameraError = null;
        this.activeCameraKey = null;
        this.cameraLiveness = new Map();
        this.cameraFramings = {};
        this.framingStorage = null;
        this._cameraWork = Promise.resolve();
        this._probeWork = Promise.resolve();
        this._deviceWork = new Map();
        this._stopWatchingStage = () => {};
        this.micState = null;
        this.clipNotice = null;
    }

    /**
     * Builds the stage around the first live camera in startup preference, or the test pattern with a
     * notice when none is live, and follows camera changes for the whole session. Needs no user gesture.
     */
    async start() {
        this.cameraOrder = loadCameraOrder();
        this.framingStorage = localStorage;
        this.cameraFramings = loadCameraFramings(this.framingStorage);
        await this._listCameras();
        const [, shown] = await Promise.all([
            this.createPixiApp(),
            this._openFeed(startupKeys(this.cameraOrder, this.cameras, this.cameraLiveness)),
        ]);
        this._useFeed(shown);
        this.setup();
        watchCameraDevices(() => this.refreshCameras());
        this._queueProbes();
        setInterval(() => this._queueProbes(), REPROBE_MS);
    }

    /** True when the page draws the portrait view beside the landscape one (`?dual`). */
    get hasPortraitView() {
        return STAGE.portrait !== null;
    }

    setup() {
        const landscape = this._mountView(STAGE.landscape);
        const portrait = STAGE.portrait && this._mountView(STAGE.portrait);
        this.columnManager = portrait
            ? new ViewGroup([new ColumnManager(landscape), new StripeManager(portrait)])
            : new ColumnManager(landscape);
        this.columnManager.setVideo(this.videoElement, this.videoTexture);
        this.columnManager.create();

        this.overlay = portrait ? new OverlayGroup([new Overlay(landscape), new Overlay(portrait)]) : new Overlay(landscape);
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

    /** The stage itself for the landscape view alone, else a container placed and scaled to `rect`. */
    _mountView(rect) {
        let parent = this.pixiApp.stage;
        if (this.hasPortraitView) {
            parent = new PIXI.Container();
            parent.position.set(rect.x, rect.y);
            parent.scale.set(rect.scale);
            this.pixiApp.stage.addChild(parent);
        }
        return { parent, width: rect.width, height: rect.height, scale: rect.scale };
    }

    async createPixiApp() {
        this.pixiApp = new PIXI.Application();
        await this.pixiApp.init({
            width: STAGE.width,
            height: STAGE.height,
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

    /** What `name` plays with: its layer's golpe, and the panel's tweak over the definition's easing. */
    _settingsFor(layer, name, def) {
        const tweak = this.tweaks[layer][name] ?? {};
        return {
            golpe: this.golpeOf(layer),
            easing: tweak.easing ?? def.easing,
            intensity: tweak.intensity ?? 1,
        };
    }

    _setTweak(layer, name, field, value) {
        (this.tweaks[layer][name] ??= {})[field] = value;
    }

    /** The golpe (tempo.js GOLPES) of 'color', 'movement' or 'glow'. */
    golpeOf(layer) {
        return layer === 'color' ? this.sequencer.golpe : this._layerGolpes[layer];
    }

    /** The three golpes as { color, movement, glow }. */
    get golpes() {
        return Object.fromEntries(GOLPE_LAYERS.map(({ layer }) => [layer, this.golpeOf(layer)]));
    }

    /** Step one layer at `golpe` from now, keeping its current step on the grid. */
    setGolpe(layer, golpe) {
        this._setGolpes({ [layer]: golpe });
        if (this.sequencer.staging) this._cueGolpes[layer] = golpe;
        this._manualChange();
        this.refreshPanel();
    }

    _setGolpes(golpes) {
        const beat = this._beatNow();
        for (const { layer } of GOLPE_LAYERS) {
            const golpe = golpes[layer];
            if (!GOLPES.includes(golpe)) continue;
            if (layer === 'color') {
                this.sequencer.setGolpe(golpe);
            } else {
                this._layerGolpes[layer] = golpe;
                this._engineFor(layer).setGolpe(golpe, beat);
            }
        }
    }

    /** Set the easing curve of the movement or glow playing now. */
    setLayerEasing(layer, easing) {
        const engine = this._engineFor(layer);
        if (!engine.active) return;
        engine.setEasing(easing);
        this._setTweak(layer, engine.active.name, 'easing', easing);
        this._manualChange();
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

    /** True when movement `name` plays with an easing or intensity other than its definition's. */
    hasMovementTweak(name) {
        const def = EFFECTS[name];
        if (!def) return false;
        const settings = this._settingsFor('movement', name, def);
        return settings.intensity !== 1 || JSON.stringify(settings.easing) !== JSON.stringify(def.easing);
    }

    /** Forget the edited movement's tweaks; on stage it plays as defined from now on. */
    resetMovementTweak() {
        delete this.tweaks.movement[this.tweakedMovement()];
        this._retunePlaying('movement');
        if (this.effectEngine.active) this._manualChange();
        this.refreshPanel();
    }

    _retunePlaying(layer) {
        const engine = this._engineFor(layer);
        if (!engine.active) return;
        const { easing, intensity } = this._settingsFor(layer, engine.active.name, engine.active.def);
        engine.setEasing(easing);
        engine.setIntensity(intensity);
    }

    /** Per layer, the label of what actually plays and its easing and
     *  intensity; null where the layer has nothing that moves. */
    nowPlaying() {
        const fromEngine = (engine, label) => ({
            label,
            easing: engine.active?.easing ?? null,
            intensity: engine.active?.intensity ?? null,
        });
        const { pattern, variant } = this.sequencer;
        const patternLabel = pattern[0].toUpperCase() + pattern.slice(1) + (variant ? ' ⇄' : '');
        const staticGlow = this.currentGlowMode === 'static' ? 'Static' : 'None';
        return {
            color: { label: patternLabel, easing: null, intensity: null },
            movement: fromEngine(this.effectEngine, EFFECTS[this.currentMovement]?.label ?? 'None'),
            glow: fromEngine(this.glowEngine, this.glowEngine.active?.def.label ?? staticGlow),
        };
    }

    /** Tweaks as plain data, for presets. */
    exportTweaks() {
        return structuredClone(this.tweaks);
    }

    /** Replace the tweaks with stored ones, keeping only easings and intensities of effects
     *  that still exist (a removed one such as freeze and every old rate are dropped, an intensity
     *  out of range is clamped); the movement and glow playing now take them at once. */
    importTweaks(saved) {
        this.resetTweaks();
        const defined = { movement: EFFECTS, glow: GLOW_SEQUENCES };
        for (const layer of ['movement', 'glow']) {
            for (const [name, tweak] of Object.entries(saved?.[layer] ?? {})) {
                if (!Object.hasOwn(defined[layer], name)) continue;
                if (!tweak || typeof tweak !== 'object') continue;
                if (isEasing(tweak.easing)) this._setTweak(layer, name, 'easing', tweak.easing);
                if (Number.isFinite(tweak.intensity)) {
                    this._setTweak(layer, name, 'intensity', Math.min(INTENSITY_MAX, Math.max(INTENSITY_MIN, tweak.intensity)));
                }
            }
        }
        this._retunePlaying('movement');
        this._retunePlaying('glow');
    }

    resetTweaks() {
        this.tweaks = { movement: {}, glow: {} };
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

    /** A manual change (never a mood) makes the live scene the session default; on a cue, its commit does. */
    _manualChange() {
        if (this.sequencer.staging) {
            this._cueHasManualChange = true;
        } else {
            this._captureSceneDefault();
        }
    }

    _captureSceneDefault() {
        const seq = this.sequencer;
        this.sceneDefault = {
            colors: [...seq.selectedColors],
            pattern: seq.pattern,
            variant: seq.variant,
            golpes: this.golpes,
            movement: { name: this.currentMovement, easing: structuredClone(this.effectEngine.active?.easing ?? null) },
            glow: { mode: this.currentGlowMode, easing: structuredClone(this.glowEngine.active?.easing ?? null) },
        };
    }

    _changeColors(change) {
        if (this.sequencer.staging) this._cueTouchedColors = true;
        change();
        if (!this.sequencer.staging) this.downbeat();
        this._manualChange();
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
        this._manualChange();
    }

    /** Play a movement effect (independent from color) at the movement golpe; easing overrides its own. */
    playMovement(effectName, easing = null) {
        this._dispatch(() => this._playMovement(effectName, easing));
        this._manualChange();
    }

    stopEffect() {
        this._dispatch(() => this._stopMovement());
        this._manualChange();
    }

    /** Set the glow layer to a quick mode (glow-map.js) at the glow golpe; removed mode
     *  names are translated. easing overrides the sequence's own. */
    setGlowMode(requestedMode, easing = null) {
        this._dispatch(() => this._setGlowMode(requestedMode, easing));
        this._manualChange();
    }

    _playMovement(effectName, easing) {
        const def = EFFECTS[effectName];
        if (!def) return;
        const settings = this._settingsFor('movement', effectName, def);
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

    _setGlowMode(requestedMode, easing) {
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
            this.playGlowEffect(GLOW_MODE_SEQUENCE[mode] ?? mode, easing);
        }
    }

    playGlowEffect(name, easing = null) {
        const def = GLOW_SEQUENCES[name];
        if (!def) return;
        const settings = this._settingsFor('glow', name, def);
        if (easing) settings.easing = easing;
        this.glowEngine.play(name, def, settings);
    }

    stopGlowEffect() {
        this.glowEngine.stop();
        this.columnManager.setAllGlow(0);
        this.currentGlowMode = 'none';
        this.currentMood = null;
    }

    /** Apply a mood (mood-map.js): colors, pattern, movement, glow, the three
     *  golpes and the movement and glow easings it names; the BPM stays, an old
     *  `rates` is ignored. Live, the press is a downbeat and every layer starts on it, the
     *  color rotation from frame 0 even when it was paused. While a cue is armed
     *  the colors and pattern go to the pending combo and the rest waits for the commit.
     *  @param {object} mood - mood definition
     *  @param {string|null} moodKey - mood name, for the active-state highlight */
    applyMood(mood, moodKey = null) {
        if (this.sequencer.staging) this._cueTouchedColors = true;
        this.sequencer.setColors(mood.colors);
        this.sequencer.setPattern(mood.pattern);
        if (!this.sequencer.staging) this.downbeat();
        this._dispatch(() => {
            this._setGolpes(mood.golpes ?? {});
            this.sequencer.play(true);

            if (mood.movement && mood.movement !== 'none') {
                this._playMovement(mood.movement, mood.easings?.movement);
            } else {
                this._stopMovement();
            }

            if (mood.glow && mood.glow !== 'none') {
                this._setGlowMode(mood.glow, mood.easings?.glow);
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
     *  wait for the commit, which starts from the session default (its colors only
     *  when none were pressed) and replays them in press order; BPM stays live.
     *  Cueing again starts the combo over. */
    cue() {
        this.sequencer.startStaging(this.sceneDefault.pattern, true);
        this.sequencer.pendingVariant = this.sceneDefault.variant;
        this._clearCue();
        this.refreshPanel();
    }

    /** Commit a cue (Space / panel Play while staging): pending -> live, play
     *  from 0, the other layers from the session default when the cue asked, then the
     *  staged changes in press order; a commit that changes the colors is the downbeat. */
    commitCue() {
        const scene = this.sceneDefault;
        const liveColors = this.sequencer.selectedColors.join();
        if (this.sequencer.staging && !this._cueTouchedColors) this.sequencer.pendingColors = [...scene.colors];
        const res = this.sequencer.commitStaged();
        if (res && res.fullReset) this._playSceneLayers(scene, { ...scene.golpes, ...this._cueGolpes });
        const changes = this.stagedChanges;
        const captures = this._cueHasManualChange;
        this._clearCue();
        for (const change of changes) change();
        if (res && this.sequencer.selectedColors.join() !== liveColors) this.downbeat();
        if (captures) this._captureSceneDefault();
        this.refreshPanel();
    }

    _clearCue() {
        this.stagedChanges = [];
        this._cueHasManualChange = false;
        this._cueTouchedColors = false;
        this._cueGolpes = {};
    }

    /** Escape: every performance layer to BASE_STATE, playing with no colors and
     *  every golpe at 1; the BPM stays, and so does the session default, which the next
     *  cue commit starts from. Layout, filters, the base, rotation and the FPS cap are
     *  not performance layers and stay as they are. */
    resetToBase() {
        const factory = factoryScene();
        this.sequencer.resetToBase();
        this._clearCue();
        this._playSceneLayers(factory, factory.golpes);
        this.refreshPanel();
    }

    /** Reset to Defaults: BASE_STATE on stage and as the session default. */
    resetToFactory() {
        this.sceneDefault = factoryScene();
        this.resetToBase();
    }

    /** The golpes, movement and glow of `scene` on stage, and no mood; colors and pattern are the sequencer's. */
    _playSceneLayers(scene, golpes) {
        this._setGolpes(golpes);
        if (scene.movement.name === 'none') {
            this._stopMovement();
        } else {
            this._playMovement(scene.movement.name, scene.movement.easing);
        }
        this._setGlowMode(scene.glow.mode, scene.glow.easing);
        this.currentMood = null;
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

    /** Efectos button: turn effect `id` on in place of the one that was on, or off when it is on. */
    selectEffect(id) {
        this.lastEffect = selectEffect(CONFIG, id);
        this.applyEffects();
    }

    /** Key 8: turn the last chosen effect off or back on; nothing before one was chosen. */
    toggleLastEffect() {
        this.lastEffect = toggleLastEffect(CONFIG, this.lastEffect);
        this.applyEffects();
    }

    /** Shift+8: turn on the effect after the current or last one in the Efectos list. */
    nextEffect() {
        this.lastEffect = nextEffect(CONFIG, this.lastEffect);
        this.applyEffects();
    }

    /** Reset efectos: no effect on and none remembered, so key 8 waits for a new choice. */
    resetEffects() {
        clearEffect(CONFIG);
        this.lastEffect = null;
        this.applyEffects();
    }

    /** Redraw the columns and the screen layer after the effect or its params changed. */
    applyEffects() {
        this.columnManager.applyFilters();
        this.applyScreenEffects();
        this.refreshPanel();
    }

    /** Bring every view's screen layer in line with CONFIG.screenEffects. */
    applyScreenEffects() {
        this.columnManager.applyScreenEffects();
    }

    /** Cycle orientation 0°→90°→180°→270°→0°. Returns the new step (0-3). */
    cycleRotation() {
        CONFIG.columns.rotationSteps = (((CONFIG.columns.rotationSteps || 0) + 1) % 4);
        this.storeFraming();
        this.columnManager.rebuild();
        this.reapplyColors();
        if (this.overlay) this.overlay.moveToTop();
        return CONFIG.columns.rotationSteps;
    }

    togglePanel() {
        if (this.panel) this.panel.toggle();
    }

    // --- Cameras ---
    // Stage changes run through _queueCameraWork one at a time, probes through _queueProbes beside them so 0
    // never waits on one; _onDevice keeps the two from opening the same camera at once.

    _activeCameraTrack() {
        return this.videoElement?.srcObject?.getVideoTracks()[0];
    }

    /** The orientation the live camera keeps (Cámara ⟳), else its built-in default. */
    _applyCameraRotation() {
        CONFIG.columns.rotationSteps = rotationStepsFor(
            this.cameraFramings, this.activeCameraKey, defaultRotationSteps(this._activeCameraTrack()?.label),
        );
    }

    /** Keep CONFIG.framing and the base turn as the on-stage camera's own; the test pattern's are never kept. */
    storeFraming() {
        if (this.activeCameraKey === null) return;
        this.cameraFramings = storeCameraFraming(this.cameraFramings, this.activeCameraKey, {
            framing: CONFIG.framing, rotationSteps: CONFIG.columns.rotationSteps,
        }, this.framingStorage);
    }

    /** Return the on-stage camera's Encuadre to factory and its base turn to its built-in default, and keep them. */
    resetCameraFraming() {
        assignFraming(CONFIG.framing, restoreFraming());
        CONFIG.columns.rotationSteps = defaultRotationSteps(this._activeCameraTrack()?.label);
        this.storeFraming();
    }

    _queueCameraWork(work) {
        this._cameraWork = this._cameraWork.then(work).catch(e => console.error('Camera update failed:', e));
        return this._cameraWork;
    }

    _queueProbes() {
        this._probeWork = this._probeWork.then(() => this._probeIdleCameras()).catch(e => console.error('Camera probe failed:', e));
        return this._probeWork;
    }

    /** Runs `open` once no other open of `deviceId` is in flight. */
    _onDevice(deviceId, open) {
        const run = (this._deviceWork.get(deviceId) ?? Promise.resolve()).then(open);
        this._deviceWork.set(deviceId, run.catch(() => {}));
        return run;
    }

    /** Keys ' and ¿: fade every OBS mic one step down (-1) or up (+1). */
    stepMics(direction, key) {
        return postMicStep(direction, key);
    }

    setMicCeiling(name, db) {
        return postMicCeiling(name, db);
    }

    setMicState(state) {
        this.micState = state;
        this.panel?.refreshMics?.();
    }

    /** Key /: ask OBS for a clip of the Aitum backtrack and show how that went. */
    async saveClip(key) {
        this.showClipNotice(clipSaveNotice(await postClipSave(key)));
    }

    /** A clip event from serve.py's clip namer (saved, named, missing). */
    onClipEvent(event) {
        this.showClipNotice(clipEventNotice(event));
    }

    showClipNotice(notice) {
        if (!this.clipNotice) {
            const element = globalThis.document?.getElementById?.('clip-notice') ?? null;
            element?.classList.toggle('off-stage', this.hasPortraitView);
            this.clipNotice = createClipNotice(element);
        }
        this.clipNotice(notice);
    }

    /** Key 0: show the next live enabled camera in the panel's order. */
    nextCamera() {
        return this._queueCameraWork(() =>
            this._show(nextCameraKey(this.cameraOrder, this.cameras, this.activeCameraKey, this.cameraLiveness)));
    }

    /** Re-read the cameras after one was plugged in, removed or stopped, keeping the one on stage while it can stay. */
    async refreshCameras() {
        await this._queueCameraWork(async () => {
            await this._listCameras();
            this.panel?.refreshCameras?.();
            await this._showBest();
        });
        return this._queueProbes();
    }

    async rescanCameras() {
        await this._queueCameraWork(async () => {
            for (const key of [...this.cameraLiveness.keys()]) {
                if (key !== this.activeCameraKey) this.cameraLiveness.delete(key);
            }
            await this._listCameras();
            this.panel?.refreshCameras?.();
        });
        return this._queueProbes();
    }

    _showBest() {
        return this._show(cameraToShow(this.cameraOrder, this.cameras, this.activeCameraKey, this.cameraLiveness));
    }

    /** One found live takes the stage only from the test pattern. */
    async _probeIdleCameras() {
        const stillToProbe = key =>
            camerasToProbe(this.cameraOrder, this.cameras, this.activeCameraKey, this.cameraLiveness).includes(key);
        for (const key of camerasToProbe(this.cameraOrder, this.cameras, this.activeCameraKey, this.cameraLiveness)) {
            const camera = this.cameras.find(cam => cam.key === key);
            if (!camera) continue;
            const verdict = await this._onDevice(camera.deviceId, () => (stillToProbe(key) ? probeCamera(camera.deviceId) : null));
            if (!verdict) continue;
            this.cameraLiveness.set(key, verdict);
            this.panel?.refreshCameras?.();
        }
        if (this.activeCameraKey === null) await this._queueCameraWork(() => this._showBest());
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
            await this._showBest();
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

    /** Put camera `key` on stage (the test pattern when null); the stage camera plays on until the next is live, and is never reopened. */
    async _show(key) {
        if (key !== null && key === this.activeCameraKey) return;
        if (key === null && this.activeCameraKey === null) {
            this._setCameraNotice(this._cameraNotice(this.cameraError));
            return;
        }
        const keys = rotationFrom(this.cameraOrder, this.cameras, key, this.cameraLiveness);
        const stageAt = keys.indexOf(this.activeCameraKey);
        const opened = await this._openFirstLive(stageAt === -1 ? keys : keys.slice(0, stageAt));
        if (!opened.feed && stageAt !== -1) {
            this.panel?.refreshCameras?.();
            return;
        }
        const leaving = this._activeCameraTrack();
        this._stopWatchingStage();
        this._useFeed(this._feedOrPattern(opened));
        leaving?.stop();
    }

    /** Opens the first of `keys` that is live, recording each verdict; the test pattern and a notice when none is. */
    async _openFeed(keys) {
        return this._feedOrPattern(await this._openFirstLive(keys));
    }

    _feedOrPattern({ feed, key, error }) {
        return feed ? { feed, key, notice: null } : { feed: createTestPattern(), key: null, notice: this._cameraNotice(error) };
    }

    /** Opens the first of `keys` that is live, recording each verdict; { feed: null, key: null, error } when none is. */
    async _openFirstLive(keys) {
        let error = this.cameraError;
        for (const key of keys) {
            const camera = this.cameras.find(cam => cam.key === key);
            const knownLive = this.cameraLiveness.get(key)?.live === true;
            try {
                // Recorded live while the device is still held, so a probe waiting on it sees it needs none.
                const feed = await this._onDevice(camera.deviceId, async () => {
                    const opened = await setupWebcam(camera.deviceId, CAMERA_SIZE, { knownLive });
                    this.cameraLiveness.set(key, { live: true, reason: 'live' });
                    return opened;
                });
                return { feed, key, error: null };
            } catch (e) {
                console.error(`Camera "${key}" failed to open (${e.name}):`, e);
                error = e;
                this.cameraLiveness.set(key, { live: false, reason: e.reason ?? 'busy' });
            }
        }
        return { feed: null, key: null, error };
    }

    _cameraNotice(error) {
        if (this.cameras.length === 0) return noCamerasMessage(error);
        if (rotationKeys(this.cameraOrder, this.cameras).length === 0) {
            return "All cameras are disabled — enable one in the panel's Cámaras section (P)";
        }
        if (error && error.name !== 'NoVideoError') return `Cameras found but none could be opened (${error.name})`;
        return "Cameras found but none is live — Re-scan in the panel's Cámaras section (P)";
    }

    _setCameraNotice(text) {
        const notice = document.getElementById('camera-notice');
        notice.textContent = text ?? '';
        notice.hidden = !text;
    }

    _stageLost(key, verdict) {
        return this._queueCameraWork(async () => {
            if (key !== this.activeCameraKey) return;
            console.warn(`Camera "${key}" stopped being live (${verdict.reason})`);
            this.cameraLiveness.set(key, verdict);
            this.panel?.refreshCameras?.();
            await this._showBest();
        });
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
            assignFraming(CONFIG.framing, framingFor(this.cameraFramings, key));
            // A camera that disconnects or fails ends its track, which devicechange may never report.
            this._activeCameraTrack().addEventListener('ended', () => this.refreshCameras(), { once: true });
            this._stopWatchingStage = watchLiveness(feed.videoElement, verdict => this._stageLost(key, verdict));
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

    /** Refresh the panel's live views (Now Playing, sequencer, Movimiento, Glow, Texto, Efectos) from the app's state. */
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

        const scaleFactor = STAGE.landscape.height / 1080;
        const offsets = this.effectEngine.compute(CONFIG.columns.count, scaleFactor, beat);
        if (offsets) {
            this.columnManager.applyOffsets(offsets);
        }

        const glowData = this.glowEngine.compute(CONFIG.columns.count, beat);
        if (glowData) {
            this.columnManager.applyGlowIntensities(glowData.intensity);
        }

        this.overlay.tick(now, beat);
    }
}
