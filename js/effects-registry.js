// --- Effect registry: the column effects every column runs after its color adjust ---
// Each effect is { id, label, defaults, params, create(params, context), update(filter, params, context) }.
// `params` describes the panel controls: a slider ({ key, label, min, max,
// decimals }) or a button choice ({ key, label, options: [{ value, label }] }).
// `context.color` is the hex of the color the column shows, null when uncolored.
// An effect that can follow the beat also has a `sync` option and
// tick(filter, params, { beatPhase, beatIndex }), called every frame only while
// `sync` is not 'fixed' (runsOnBeat); every other effect costs nothing per frame.
// create() and update() reach the PIXI global and the DOM only when called, so
// the definitions load in Node for the tests. An effect on is one more render
// pass per column.

import { COLUMN_COLOR_LABEL, WHITE_LABEL } from './color-labels.js';

const WHITE = 0xffffff;

// Pixi 8's standard filter vertex stage: maps the filter quad to the output
// frame and gives the fragment stage input-texture coordinates.
const FILTER_VERTEX = `
in vec2 aPosition;
out vec2 vTextureCoord;

uniform vec4 uInputSize;
uniform vec4 uOutputFrame;
uniform vec4 uOutputTexture;

void main(void)
{
    vec2 position = aPosition * uOutputFrame.zw + uOutputFrame.xy;
    position.x = position.x * (2.0 / uOutputTexture.x) - 1.0;
    position.y = position.y * (2.0 * uOutputTexture.z / uOutputTexture.y) - uOutputTexture.z;
    gl_Position = vec4(position, 0.0, 1.0);
    vTextureCoord = aPosition * (uOutputFrame.zw * uInputSize.zw);
}
`;

const reportedFailures = new Set();

function reportBuildFailure(name, detail) {
    if (reportedFailures.has(name)) return;
    reportedFailures.add(name);
    console.error(`[effects] The "${name}" filter failed to build; columns running it draw nothing for that pass.\n${detail}`);
}

let probeContext;

/**
 * The compile and link log of `glProgram`'s processed sources in a scratch
 * WebGL context: '' when the program links or no WebGL context is available.
 * Pixi links a filter only at its first render and then just logs "Could not
 * initialize shader", so this is where a broken filter becomes visible to us.
 */
function linkErrorOf(glProgram) {
    probeContext ??= document.createElement('canvas').getContext('webgl2')
        ?? document.createElement('canvas').getContext('webgl');
    const gl = probeContext;
    if (!gl) return '';
    const compile = (type, source) => {
        const shader = gl.createShader(type);
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        return shader;
    };
    const vertex = compile(gl.VERTEX_SHADER, glProgram.vertex);
    const fragment = compile(gl.FRAGMENT_SHADER, glProgram.fragment);
    const program = gl.createProgram();
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    const error = gl.getProgramParameter(program, gl.LINK_STATUS) ? '' : [
        gl.getShaderInfoLog(vertex), gl.getShaderInfoLog(fragment), gl.getProgramInfoLog(program),
    ].filter(Boolean).join('\n');
    gl.deleteProgram(program);
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    return error;
}

const checkedPrograms = new Set();

/**
 * A WebGL-only filter running `fragment` over FILTER_VERTEX. A build failure is
 * reported once per name with console.error; an exception is rethrown.
 *
 * WebGL only (glProgram, no gpuProgram): app.init() sets no renderer
 * preference and Pixi 8 tries WebGL first. Under WebGPU, Pixi skips the whole
 * filter chain of a column holding such a filter, so a WebGPU preference
 * requires a WGSL gpuProgram here.
 *
 * Every fragment must open with `precision highp float;`: Pixi gives fragment
 * stages mediump by default and vertex stages highp, and uInputSize is
 * declared in both, so a mediump fragment fails to link.
 */
export function glFilter(name, fragment, resources) {
    try {
        const glProgram = PIXI.GlProgram.from({ vertex: FILTER_VERTEX, fragment, name });
        if (!checkedPrograms.has(name)) {
            checkedPrograms.add(name);
            const error = linkErrorOf(glProgram);
            if (error) reportBuildFailure(name, error);
        }
        return new PIXI.Filter({ glProgram, resources });
    } catch (error) {
        reportBuildFailure(name, error?.stack ?? String(error));
        throw error;
    }
}

const hexToRgb = hex => [((hex >> 16) & 0xff) / 255, ((hex >> 8) & 0xff) / 255, (hex & 0xff) / 255];

// --- ASCII: a glyph atlas sampled per cell ---

/** The Caracteres choices: glyphs ordered from an empty (dark) cell to the densest (light) one. */
export const ASCII_RAMPS = [
    { value: 'classic', label: 'Clásico', glyphs: ' .:-=+*#%@' },
    { value: 'blocks', label: 'Bloques', glyphs: ' ░▒▓█' },
    { value: 'binary', label: 'Binario', glyphs: ' 01' },
    { value: 'dots', label: 'Puntos', glyphs: ' ·•●' },
];
export const CUSTOM_RAMP = 'custom';
/** Bounds of a typed ramp, in characters: fewer than 2 cannot draw a gradient, and past 16 the glyphs at a 10 px cell stop being told apart. */
export const CUSTOM_RAMP_LENGTH = { min: 2, max: 16 };

/** A typed ramp without control characters and repeats, cut to the max length; null when shorter than the min or not text. */
export function normalizeCustomRamp(text) {
    if (typeof text !== 'string') return null;
    const glyphs = [...new Set([...text].filter(ch => !/\p{Cc}/u.test(ch)))].slice(0, CUSTOM_RAMP_LENGTH.max);
    return glyphs.length >= CUSTOM_RAMP_LENGTH.min ? glyphs.join('') : null;
}

/** The glyphs `params` draws with; a custom ramp too short to draw falls back to the first ramp. */
export function asciiGlyphs(params) {
    if (params.ramp === CUSTOM_RAMP) {
        const custom = normalizeCustomRamp(params.customRamp);
        if (custom) return [...custom];
    }
    return [...(ASCII_RAMPS.find(r => r.value === params.ramp) ?? ASCII_RAMPS[0]).glyphs];
}

/** A cell's brightness, its strongest channel: unlike luma it spans 0-1 on a sprite tinted any column color. */
export function cellBrightness([r, g, b]) {
    return Math.min(1, Math.max(0, r, g, b));
}

/**
 * Brightness after the gain curve 1 - (1 - value)^gain: 0 and 1 stay fixed,
 * gain 1 is the identity, and a higher gain lifts dark cells so a dimly lit
 * scene still reaches the dense end of the ramp. ASCII_FRAGMENT's `level`
 * computes the same curve and must change with it.
 */
export function asciiLevel(value, gain) {
    const clamped = Math.min(1, Math.max(0, value));
    return 1 - (1 - clamped) ** gain;
}

/** The ramp position for a leveled brightness; ASCII_FRAGMENT's `glyph` mirrors it. */
export function glyphIndex(level, glyphCount) {
    return Math.min(Math.floor(level * glyphCount), glyphCount - 1);
}

/** Lluvia's drop in cell column `column` at `beat` (head row, trail and period in rows), as ASCII_FRAGMENT computes it. */
export function rainDrop(column, beat) {
    const speed = RAIN_MIN_SPEED + RAIN_SPEED_RANGE * rainHash(column, 1);
    const trail = RAIN_MIN_TRAIL + RAIN_TRAIL_RANGE * rainHash(column, 2);
    const period = trail + RAIN_GAP;
    const head = beat * speed + rainHash(column, 3) * period;
    return { head, trail, period };
}

/** Trail strength 0-1 of row `row` under `drop`: 1 at the head, fading to 0 at the trail's end, 0 between drops. */
export function rainTrail(row, { head, trail, period }) {
    const behind = (((head - row) % period) + period) % period;
    return behind < trail ? 1 - behind / trail : 0;
}

/** A deterministic 0-1 value per column and salt; RAIN_HASH in ASCII_FRAGMENT computes the same. */
export function rainHash(column, salt) {
    const x = Math.sin(column * 12.9898 + salt * 78.233) * 43758.5453;
    return x - Math.floor(x);
}

const RAIN_MIN_SPEED = 3;
const RAIN_SPEED_RANGE = 6;
const RAIN_MIN_TRAIL = 8;
const RAIN_TRAIL_RANGE = 14;
const RAIN_GAP = 10;
const RAIN_FLOOR = 0.18;

// Cells are taller than wide, like a monospace character box.
const CELL_ASPECT = 1.6;
const ATLAS_GLYPH_WIDTH = 48;
const ATLAS_GLYPH_HEIGHT = Math.round(ATLAS_GLYPH_WIDTH * CELL_ASPECT);
const COLOR_MODE = { column: 0, white: 0, original: 1 };

const atlases = new Map();

/** `glyphs` drawn once, white bold monospace on transparent, one glyph box each; shared by every column using that ramp. */
function asciiAtlasSource(glyphs) {
    const key = glyphs.join('');
    if (atlases.has(key)) return atlases.get(key);
    const canvas = document.createElement('canvas');
    canvas.width = ATLAS_GLYPH_WIDTH * glyphs.length;
    canvas.height = ATLAS_GLYPH_HEIGHT;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.font = `bold ${Math.round(ATLAS_GLYPH_HEIGHT * 0.78)}px ui-monospace, Menlo, Consolas, "Courier New", monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    glyphs.forEach((glyph, i) => {
        ctx.fillText(glyph, (i + 0.5) * ATLAS_GLYPH_WIDTH, ATLAS_GLYPH_HEIGHT / 2);
    });
    const source = new PIXI.CanvasSource({ resource: canvas, scaleMode: 'linear', autoGenerateMipmaps: true });
    atlases.set(key, source);
    return source;
}

// One pass: each cell samples the source at its center, levels its brightness,
// picks a ramp glyph and stamps it from the atlas over the dimmed source.
// textureGrad keeps the atlas mip level steady across cell edges, where the
// glyph column jumps; it needs GLSL ES 3.00, hence the #version line.
const ASCII_FRAGMENT = `#version 300 es
precision highp float;
in vec2 vTextureCoord;
out vec4 finalColor;

uniform sampler2D uTexture;
uniform sampler2D uAtlas;
uniform vec4 uInputSize;
uniform vec4 uInputClamp;
uniform vec2 uCell;
uniform float uGain;
uniform float uDim;
uniform float uGlyphCount;
uniform float uColorMode;
uniform vec3 uColor;
uniform float uRain;
uniform float uBeat;

float rainHash(float column, float salt)
{
    float x = sin(column * 12.9898 + salt * 78.233) * 43758.5453;
    return x - floor(x);
}

void main(void)
{
    vec4 source = texture(uTexture, vTextureCoord);
    vec2 pixel = vTextureCoord * uInputSize.xy;
    vec2 cellIndex = floor(pixel / uCell);
    vec2 cellOrigin = cellIndex * uCell;
    vec2 cellCenter = clamp((cellOrigin + 0.5 * uCell) * uInputSize.zw, uInputClamp.xy, uInputClamp.zw);
    vec4 cell = texture(uTexture, cellCenter);

    float brightness = clamp(max(cell.r, max(cell.g, cell.b)), 0.0, 1.0);
    float level = 1.0 - pow(1.0 - brightness, uGain);
    float glyph = min(floor(level * uGlyphCount), uGlyphCount - 1.0);

    float strength = 1.0;
    float head = 0.0;
    if (uRain > 0.5) {
        float speed = ${RAIN_MIN_SPEED.toFixed(1)} + ${RAIN_SPEED_RANGE.toFixed(1)} * rainHash(cellIndex.x, 1.0);
        float trail = ${RAIN_MIN_TRAIL.toFixed(1)} + ${RAIN_TRAIL_RANGE.toFixed(1)} * rainHash(cellIndex.x, 2.0);
        float period = trail + ${RAIN_GAP.toFixed(1)};
        float headRow = uBeat * speed + rainHash(cellIndex.x, 3.0) * period;
        float behind = mod(headRow - cellIndex.y, period);
        float fade = behind < trail ? 1.0 - behind / trail : 0.0;
        strength = ${RAIN_FLOOR.toFixed(2)} + ${(1 - RAIN_FLOOR).toFixed(2)} * fade;
        head = step(trail - 1.0, trail - behind) * step(0.02, level);
        if (head > 0.5) glyph = max(glyph, floor(mix(uGlyphCount * 0.5, uGlyphCount - 0.01, rainHash(cellIndex.y, mod(floor(headRow), 97.0)))));
    }

    vec2 inCell = (pixel - cellOrigin) / uCell;
    vec2 atlasUv = vec2((glyph + inCell.x) / uGlyphCount, inCell.y);
    float ink = textureGrad(uAtlas, atlasUv, vec2(1.0 / (uCell.x * uGlyphCount), 0.0), vec2(0.0, 1.0 / uCell.y)).a;

    vec3 original = clamp(cell.rgb * (level / max(brightness, 0.001)), 0.0, 1.0);
    vec3 inkColor = mix(uColorMode > 0.5 ? original : uColor, vec3(1.0), 0.7 * head);
    vec3 color = mix(source.rgb * uDim, inkColor, ink * strength);
    finalColor = vec4(color * source.a, source.a);
}
`;

// A 10px cell gives ~36 glyphs across a 1080p column, small enough to read as
// text and large enough to survive stream compression.
const ascii = {
    id: 'ascii',
    label: 'ASCII',
    defaults: { size: 10, gain: 1.8, dim: 1, color: 'column', ramp: 'classic', customRamp: '', motion: 'still' },
    params: [
        { key: 'size', label: 'Celda', min: 6, max: 24, decimals: 0 },
        { key: 'gain', label: 'Contraste', min: 1, max: 4, decimals: 1 },
        { key: 'dim', label: 'Fondo', min: 0, max: 1, decimals: 2 },
        {
            key: 'color',
            label: 'Color',
            options: [
                { value: 'column', label: COLUMN_COLOR_LABEL },
                { value: 'white', label: WHITE_LABEL },
                { value: 'original', label: 'Original' },
            ],
        },
        {
            key: 'ramp',
            label: 'Caracteres',
            options: [...ASCII_RAMPS.map(({ value, label }) => ({ value, label })), { value: CUSTOM_RAMP, label: 'Propios' }],
        },
        {
            key: 'customRamp',
            label: 'Propios (oscuro → claro)',
            text: true,
            maxLength: CUSTOM_RAMP_LENGTH.max,
            normalize: normalizeCustomRamp,
            shownWhen: { ramp: CUSTOM_RAMP },
        },
        {
            key: 'motion',
            label: 'Movimiento',
            options: [{ value: 'still', label: 'Quieto' }, { value: 'rain', label: 'Lluvia' }],
        },
    ],
    create(params, context) {
        const glyphs = asciiGlyphs(params);
        const filter = glFilter('ascii-atlas-filter', ASCII_FRAGMENT, {
            asciiUniforms: {
                uCell: { value: new Float32Array(2), type: 'vec2<f32>' },
                uGain: { value: params.gain, type: 'f32' },
                uDim: { value: params.dim, type: 'f32' },
                uGlyphCount: { value: glyphs.length, type: 'f32' },
                uColorMode: { value: 0, type: 'f32' },
                uColor: { value: new Float32Array(3), type: 'vec3<f32>' },
                uRain: { value: 0, type: 'f32' },
                uBeat: { value: 0, type: 'f32' },
            },
            uAtlas: asciiAtlasSource(glyphs),
        });
        ascii.update(filter, params, context);
        return filter;
    },
    update(filter, params, context) {
        const glyphs = asciiGlyphs(params);
        const uniforms = filter.resources.asciiUniforms.uniforms;
        uniforms.uCell.set([params.size, params.size * CELL_ASPECT]);
        uniforms.uGain = params.gain;
        uniforms.uDim = params.dim;
        uniforms.uGlyphCount = glyphs.length;
        uniforms.uColorMode = COLOR_MODE[params.color];
        uniforms.uRain = params.motion === 'rain' ? 1 : 0;
        const color = params.color === 'column' && context.color !== null ? context.color : WHITE;
        uniforms.uColor.set(hexToRgb(color));
        filter.resources.uAtlas = asciiAtlasSource(glyphs);
    },
    animates: params => params.motion === 'rain',
    tick(filter, params, { beatPhase, beatIndex }) {
        filter.resources.asciiUniforms.uniforms.uBeat = beatIndex + beatPhase;
    },
};

// --- Rayos X ---

const CLASSIC_CYAN = 0x59f2ff;

/**
 * The photographic negative of one channel or luma value, 0-1: the value
 * scaled by `exposure` and clamped, inverted, then stretched by `contrast`
 * around mid-grey and clamped. Exposure first lets a dim room fill the whole
 * tonal range instead of inverting to a flat pale frame. XRAY_FRAGMENT's
 * `negative` computes the same curve and must change with it.
 */
export function xrayNegative(value, exposure, contrast) {
    const exposed = Math.min(1, Math.max(0, value) * exposure);
    return Math.min(1, Math.max(0, (1 - exposed - 0.5) * contrast + 0.5));
}

// One pass: the exposed, inverted, contrast-stretched image, either in color
// or as its luminance on a black -> tint -> white ramp, plus an optional 3x3
// Sobel edge glow in the tint and static per-pixel grain.
const XRAY_FRAGMENT = `precision highp float;
in vec2 vTextureCoord;
out vec4 finalColor;

uniform sampler2D uTexture;
uniform vec4 uInputSize;
uniform vec4 uInputClamp;
uniform float uEdge;
uniform float uExposure;
uniform float uContrast;
uniform float uTinted;
uniform vec3 uTint;

const vec3 LUMA = vec3(0.299, 0.587, 0.114);
const float RAMP_MID = 0.6;
const float GRAIN = 0.03;

float lumaAt(vec2 offset)
{
    vec2 uv = clamp(vTextureCoord + offset * uInputSize.zw, uInputClamp.xy, uInputClamp.zw);
    return dot(texture(uTexture, uv).rgb, LUMA) * uExposure;
}

vec3 negative(vec3 value)
{
    vec3 exposed = min(value * uExposure, 1.0);
    return clamp((1.0 - exposed - 0.5) * uContrast + 0.5, 0.0, 1.0);
}

void main(void)
{
    vec4 source = texture(uTexture, vTextureCoord);

    float tl = lumaAt(vec2(-1.0, -1.0));
    float t  = lumaAt(vec2( 0.0, -1.0));
    float tr = lumaAt(vec2( 1.0, -1.0));
    float l  = lumaAt(vec2(-1.0,  0.0));
    float r  = lumaAt(vec2( 1.0,  0.0));
    float bl = lumaAt(vec2(-1.0,  1.0));
    float b  = lumaAt(vec2( 0.0,  1.0));
    float br = lumaAt(vec2( 1.0,  1.0));
    float gx = (tr + 2.0 * r + br) - (tl + 2.0 * l + bl);
    float gy = (bl + 2.0 * b + br) - (tl + 2.0 * t + tr);
    float edge = smoothstep(0.08, 0.6, length(vec2(gx, gy))) * uEdge;

    vec3 inverted = negative(source.rgb);
    float tone = dot(inverted, LUMA);
    vec3 ramp = tone < RAMP_MID
        ? mix(vec3(0.0), uTint, tone / RAMP_MID)
        : mix(uTint, vec3(1.0), (tone - RAMP_MID) / (1.0 - RAMP_MID));
    vec3 color = uTinted > 0.5 ? ramp : inverted;
    color += uTint * edge;

    float grain = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
    color += grain * GRAIN;

    finalColor = vec4(clamp(color, 0.0, 1.0) * source.a, source.a);
}
`;

const xray = {
    id: 'xray',
    label: 'Rayos X',
    defaults: { exposure: 2.5, contrast: 1.2, edge: 0, tint: 'column' },
    params: [
        { key: 'exposure', label: 'Exposición', min: 1, max: 4, decimals: 1 },
        { key: 'contrast', label: 'Contraste', min: 0.8, max: 2, decimals: 2 },
        { key: 'edge', label: 'Bordes', min: 0, max: 2, decimals: 2 },
        {
            key: 'tint',
            label: 'Tinte',
            options: [
                { value: 'none', label: 'Ninguno' },
                { value: 'cyan', label: 'Cian' },
                { value: 'column', label: COLUMN_COLOR_LABEL },
            ],
        },
    ],
    create(params, context) {
        const filter = glFilter('xray-filter', XRAY_FRAGMENT, {
            xrayUniforms: {
                uEdge: { value: params.edge, type: 'f32' },
                uExposure: { value: params.exposure, type: 'f32' },
                uContrast: { value: params.contrast, type: 'f32' },
                uTinted: { value: 0, type: 'f32' },
                uTint: { value: new Float32Array(3), type: 'vec3<f32>' },
            },
        });
        xray.update(filter, params, context);
        return filter;
    },
    update(filter, params, context) {
        const uniforms = filter.resources.xrayUniforms.uniforms;
        uniforms.uEdge = params.edge;
        uniforms.uExposure = params.exposure;
        uniforms.uContrast = params.contrast;
        uniforms.uTinted = params.tint === 'none' ? 0 : 1;
        const tint = params.tint === 'column' && context.color !== null ? context.color : CLASSIC_CYAN;
        uniforms.uTint.set(hexToRgb(tint));
    },
};

// --- Beat sync ---

const FIXED = 'fixed';

/**
 * The strength of a beat-struck value at `beatPhase` (0-1 within the beat): 1 on
 * the beat, falling along (1 - phase)^3 to 0 just before the next, so the hit
 * reads as a spike with a fast decay rather than a sawtooth.
 */
export function beatEnvelope(beatPhase) {
    const phase = Math.min(1, Math.max(0, beatPhase));
    return (1 - phase) ** 3;
}

/** Whether effect `effect` with `params` needs tick() every frame: its own `animates(params)`, else a `sync` other than Fijo. */
export function runsOnBeat(effect, params) {
    if (effect.tick === undefined) return false;
    return effect.animates ? effect.animates(params) : params.sync !== FIXED;
}

// --- RGB split ---

// Red moves left and blue right by `amount` px; green stays as the anchor.
function setSplit(filter, amount) {
    filter.redX = -amount;
    filter.blueX = amount;
}

const rgbSplit = {
    id: 'rgbsplit',
    label: 'RGB split',
    defaults: { amount: 8, sync: FIXED },
    params: [
        { key: 'amount', label: 'Desfase px', min: 0, max: 24, decimals: 0 },
        {
            key: 'sync',
            label: 'Ritmo',
            options: [{ value: FIXED, label: 'Fijo' }, { value: 'beat', label: 'Al golpe' }],
        },
    ],
    create(params) {
        const filter = new PIXI.filters.RGBSplitFilter({ red: [0, 0], green: [0, 0], blue: [0, 0] });
        rgbSplit.update(filter, params);
        return filter;
    },
    update(filter, params) {
        setSplit(filter, params.amount);
    },
    tick(filter, params, { beatPhase }) {
        setSplit(filter, params.amount * beatEnvelope(beatPhase));
    },
};

// --- Semitono ---

const halftone = {
    id: 'halftone',
    label: 'Semitono',
    defaults: { scale: 1, angle: 5, tone: 'color' },
    params: [
        { key: 'scale', label: 'Escala', min: 0.5, max: 2, decimals: 2 },
        { key: 'angle', label: 'Ángulo', min: 0, max: 6.28, decimals: 2 },
        {
            key: 'tone',
            label: 'Tono',
            options: [{ value: 'gray', label: 'Gris' }, { value: 'color', label: COLUMN_COLOR_LABEL }],
        },
    ],
    create(params) {
        const filter = new PIXI.filters.DotFilter();
        halftone.update(filter, params);
        return filter;
    },
    update(filter, params) {
        filter.scale = params.scale;
        filter.angle = params.angle;
        filter.grayscale = params.tone === 'gray';
    },
};

// --- Térmica ---
// A custom shader rather than ColorMapFilter: that filter remaps RGB through a
// 3D lookup texture, so a luminance ramp would need a full RGB cube built on a
// canvas, while the ramp itself is five mixes the tests can mirror in JS.

/** The heat-camera ramp, black -> blue -> magenta -> red -> yellow -> white, at evenly spaced luminance stops. */
export const THERMAL_STOPS = [[0, 0, 0], [0, 0, 1], [1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 1, 1]];

/** The ramp color for `luma` (clamped to 0-1), linear between stops; THERMAL_FRAGMENT's `thermal` mirrors it. */
export function thermalColor(luma) {
    const segments = THERMAL_STOPS.length - 1;
    const t = Math.min(1, Math.max(0, luma)) * segments;
    const index = Math.min(Math.floor(t), segments - 1);
    const weight = t - index;
    const [from, to] = [THERMAL_STOPS[index], THERMAL_STOPS[index + 1]];
    return from.map((channel, i) => channel + (to[i] - channel) * weight);
}

const THERMAL_FRAGMENT = `precision highp float;
in vec2 vTextureCoord;
out vec4 finalColor;

uniform sampler2D uTexture;
uniform float uMix;

const vec3 LUMA = vec3(0.299, 0.587, 0.114);

vec3 thermal(float luma)
{
    float t = clamp(luma, 0.0, 1.0) * 5.0;
    vec3 color = mix(vec3(0.0), vec3(0.0, 0.0, 1.0), clamp(t, 0.0, 1.0));
    color = mix(color, vec3(1.0, 0.0, 1.0), clamp(t - 1.0, 0.0, 1.0));
    color = mix(color, vec3(1.0, 0.0, 0.0), clamp(t - 2.0, 0.0, 1.0));
    color = mix(color, vec3(1.0, 1.0, 0.0), clamp(t - 3.0, 0.0, 1.0));
    return mix(color, vec3(1.0), clamp(t - 4.0, 0.0, 1.0));
}

void main(void)
{
    vec4 source = texture(uTexture, vTextureCoord);
    vec3 heat = thermal(dot(source.rgb, LUMA));
    finalColor = vec4(mix(source.rgb, heat * source.a, uMix), source.a);
}
`;

const thermalEffect = {
    id: 'thermal',
    label: 'Térmica',
    defaults: { mix: 1 },
    params: [{ key: 'mix', label: 'Mezcla', min: 0, max: 1, decimals: 2 }],
    create(params) {
        return glFilter('thermal-filter', THERMAL_FRAGMENT, {
            thermalUniforms: { uMix: { value: params.mix, type: 'f32' } },
        });
    },
    update(filter, params) {
        filter.resources.thermalUniforms.uniforms.uMix = params.mix;
    },
};

// --- Posterizado ---

/** `value` (clamped to 0-1) snapped to the nearest of `levels` evenly spaced steps; POSTERIZE_FRAGMENT mirrors it. */
export function posterize(value, levels) {
    const steps = levels - 1;
    return Math.round(Math.min(1, Math.max(0, value)) * steps) / steps;
}

const POSTERIZE_FRAGMENT = `precision highp float;
in vec2 vTextureCoord;
out vec4 finalColor;

uniform sampler2D uTexture;
uniform float uLevels;

void main(void)
{
    vec4 source = texture(uTexture, vTextureCoord);
    float steps = uLevels - 1.0;
    vec3 color = floor(clamp(source.rgb, 0.0, 1.0) * steps + 0.5) / steps;
    finalColor = vec4(color * source.a, source.a);
}
`;

const posterizeEffect = {
    id: 'posterize',
    label: 'Posterizado',
    defaults: { levels: 4 },
    params: [{ key: 'levels', label: 'Niveles', min: 2, max: 8, decimals: 0 }],
    create(params) {
        return glFilter('posterize-filter', POSTERIZE_FRAGMENT, {
            posterizeUniforms: { uLevels: { value: params.levels, type: 'f32' } },
        });
    },
    update(filter, params) {
        filter.resources.posterizeUniforms.uniforms.uLevels = params.levels;
    },
};

// --- Contorno neón ---

// Black everywhere but the luminance edges: a 3x3 Sobel at 1px draws the line
// and the same kernel at 3px adds a softer halo around it, both in the tint.
// `uGlow` scales the edge strength, so a higher glow lights fainter edges too.
const NEON_FRAGMENT = `precision highp float;
in vec2 vTextureCoord;
out vec4 finalColor;

uniform sampler2D uTexture;
uniform vec4 uInputSize;
uniform vec4 uInputClamp;
uniform float uGlow;
uniform vec3 uTint;

const vec3 LUMA = vec3(0.299, 0.587, 0.114);
const float HALO_RADIUS = 3.0;
const float HALO_WEIGHT = 0.45;

float lumaAt(vec2 offset)
{
    vec2 uv = clamp(vTextureCoord + offset * uInputSize.zw, uInputClamp.xy, uInputClamp.zw);
    return dot(texture(uTexture, uv).rgb, LUMA);
}

float sobel(float radius)
{
    float tl = lumaAt(vec2(-radius, -radius));
    float t  = lumaAt(vec2(    0.0, -radius));
    float tr = lumaAt(vec2( radius, -radius));
    float l  = lumaAt(vec2(-radius,     0.0));
    float r  = lumaAt(vec2( radius,     0.0));
    float bl = lumaAt(vec2(-radius,  radius));
    float b  = lumaAt(vec2(    0.0,  radius));
    float br = lumaAt(vec2( radius,  radius));
    float gx = (tr + 2.0 * r + br) - (tl + 2.0 * l + bl);
    float gy = (bl + 2.0 * b + br) - (tl + 2.0 * t + tr);
    return length(vec2(gx, gy));
}

void main(void)
{
    float alpha = texture(uTexture, vTextureCoord).a;
    float line = smoothstep(0.05, 0.5, sobel(1.0) * uGlow);
    float halo = smoothstep(0.05, 0.8, sobel(HALO_RADIUS) * uGlow) * HALO_WEIGHT;
    vec3 color = uTint * clamp(line + halo, 0.0, 1.0);
    finalColor = vec4(color * alpha, alpha);
}
`;

const neon = {
    id: 'neon',
    label: 'Contorno neón',
    defaults: { glow: 1.5, color: 'column' },
    params: [
        { key: 'glow', label: 'Brillo', min: 0.5, max: 3, decimals: 2 },
        {
            key: 'color',
            label: 'Color',
            options: [{ value: 'column', label: COLUMN_COLOR_LABEL }, { value: 'white', label: WHITE_LABEL }],
        },
    ],
    create(params, context) {
        const filter = glFilter('neon-edge-filter', NEON_FRAGMENT, {
            neonUniforms: {
                uGlow: { value: params.glow, type: 'f32' },
                uTint: { value: new Float32Array(3), type: 'vec3<f32>' },
            },
        });
        neon.update(filter, params, context);
        return filter;
    },
    update(filter, params, context) {
        const uniforms = filter.resources.neonUniforms.uniforms;
        uniforms.uGlow = params.glow;
        const tint = params.color === 'column' && context.color !== null ? context.color : WHITE;
        uniforms.uTint.set(hexToRgb(tint));
    },
};

export const EFFECTS = [ascii, xray, rgbSplit, halftone, thermalEffect, posterizeEffect, neon];

/** The definition registered under `id`, undefined when there is none. */
export function effectById(id) {
    return EFFECTS.find(effect => effect.id === id);
}

/** Identifies the filter chain of an effect list: equal keys need no new `filters` array. */
export function chainKey(effects) {
    return effects.map(({ id }) => id).join('+');
}
