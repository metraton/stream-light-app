// --- Clips: serve.py asks OBS to save the Aitum backtrack; the page posts the key and shows what happened ---

const NOTICE_MS = 6000;

const SAVE_TEXT = {
    saving: 'Guardando clip…',
    'backtrack-off': 'Backtrack apagado: actívalo en el dock Vertical de OBS',
    'no-aitum': 'OBS sin Aitum Vertical: no hay backtrack',
    'obs-closed': 'OBS no conectado',
    'websocket-off': 'WebSocket de OBS apagado (Herramientas > Ajustes del servidor WebSocket)',
    'no-config': 'OBS sin configuración de WebSocket en este PC',
    'auth-failed': 'OBS rechazó la contraseña del WebSocket',
    busy: 'Ya se está guardando un clip',
    error: 'Conexión con OBS perdida: el clip no se guardó',
    offline: 'Sin conexión con serve.py: el clip no se guardó',
};

/** The notice for serve.py's answer to POST /clip: { text, ok }. */
export function clipSaveNotice(result) {
    const text = SAVE_TEXT[result.status] ?? `El clip no se guardó (${result.status})`;
    const replay = result.replay ? ' + Replay Buffer' : '';
    return { text: text + replay, ok: result.status === 'saving' };
}

/** The notice for a clip event from serve.py's clip namer: { text, ok }. */
export function clipEventNotice(event) {
    switch (event.state) {
    case 'saved': return { text: `Clip guardado: ${event.file}`, ok: true };
    case 'named': return { text: `Clip nombrado: ${event.file}`, ok: true };
    case 'unnamed': return { text: `Clip guardado sin tema de rekordbox: ${event.file}`, ok: true };
    case 'missing': return { text: 'OBS no escribió el clip', ok: false };
    default: return { text: `Clip: ${event.state}`, ok: true };
    }
}

/** Asks serve.py for a clip; resolves to its { status, replay }, or status 'offline' when serve.py cannot answer. */
export async function postClipSave(key = '?') {
    try {
        const response = await fetch('/clip', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ key }),
        });
        return response.ok ? await response.json() : { status: 'offline', replay: false };
    } catch (error) {
        console.warn('[clips] POST /clip failed', error);
        return { status: 'offline', replay: false };
    }
}

/** Shows notices in `element` for NOTICE_MS each; returns show({ text, ok }). */
export function createClipNotice(element, timers = globalThis) {
    let hideTimer = null;
    return ({ text, ok }) => {
        console.info(`[clips] ${text}`);
        if (!element) return;
        element.textContent = text;
        element.classList.toggle('error', !ok);
        element.hidden = false;
        timers.clearTimeout(hideTimer);
        hideTimer = timers.setTimeout(() => { element.hidden = true; }, NOTICE_MS);
    };
}
