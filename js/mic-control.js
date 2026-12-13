// --- OBS microphones: serve.py owns the obs-websocket link and its password; the page only asks it ---

const STATUS_TEXT = {
    connected: 'OBS conectado',
    connecting: 'conectando con OBS…',
    'obs-closed': 'OBS no está abierto: las teclas del mic no hacen nada',
    'websocket-off': 'WebSocket de OBS apagado (Herramientas > Ajustes del servidor WebSocket)',
    'no-config': 'OBS sin configuración de WebSocket en este PC',
    'auth-failed': 'OBS rechazó la contraseña del WebSocket',
    'request-failed': 'OBS rechazó un pedido; reintentando',
    error: 'conexión con OBS perdida; reintentando',
};

/** The panel's one-line status for a mic state from serve.py, or for none yet (page not served by serve.py). */
export function micStatusText(state) {
    if (!state) return 'sin conexión con serve.py';
    const text = STATUS_TEXT[state.status] ?? state.status;
    if (state.status !== 'connected') return text;
    if (state.mics.length === 0) return `${text}, sin micrófonos`;
    return `${text} · nivel ${state.position}/${state.steps}`;
}

/** A mic's level as the panel shows it: its label and how full its meter is (0 silent, 1 at its ceiling, as OBS's slider). */
export function micLevel(mic) {
    if (mic.levelDb === null || mic.muted) return { label: 'silencio', fill: 0 };
    return { label: `${mic.levelDb.toFixed(1)} dB`, fill: mic.fill };
}

function post(path, body) {
    return fetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
    }).catch((error) => console.warn(`[mics] POST ${path} failed`, error));
}

/** The keystroke as serve.py logs it: the character, the physical key and, when known, VK and scan code. */
export function keyLabel(e) {
    const hex = (n) => `0x${n.toString(16).toUpperCase().padStart(2, '0')}`;
    if (e.scan !== undefined) return `${JSON.stringify(e.key)} ${e.code} vk=${hex(e.vk)} scan=${hex(e.scan)} hook`;
    return `${JSON.stringify(e.key)} ${e.code}${e.keyCode ? ` vk=${hex(e.keyCode)}` : ''} page`;
}

/** One fade step for every OBS mic: +1 louder, -1 quieter. serve.py ignores it while OBS is out of reach. */
export function postMicStep(direction, key = '?') {
    return post('/mic', { step: direction, key });
}

/** Sets one mic's Máximo (its ceiling, in dB). */
export function postMicCeiling(name, db) {
    return post('/mic/ceiling', { input: name, db });
}
