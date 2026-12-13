// --- Cámaras section: which cameras key 0 rotates through, in what order, and which are live ---
import { orderedCameras } from '../camera-rotation.js';

const REASONS = {
    'no-frames': 'no envía imagen', black: 'imagen negra', frozen: 'imagen congelada',
    placeholder: 'pantalla de espera', busy: 'no se pudo abrir (¿la usa otro programa?)',
};

/** The live indicator for a camera: its text, its tooltip and its state class. */
export function liveBadge(cam) {
    if (cam.live === true) return { text: 'en vivo', title: 'Muestra imagen en vivo', state: 'live' };
    if (cam.live === false) return { text: 'sin señal', title: REASONS[cam.reason] ?? cam.reason, state: 'dead' };
    return { text: '…', title: 'Sin comprobar', state: 'unknown' };
}

/**
 * Lists the plugged-in cameras in rotation order with on/off, live indicator and up/down, ● on the stage
 * camera, and a Re-scan button. Returns the refresh function the app calls after any camera change.
 */
export function createCameraControls(sectionEl, app) {
    const list = document.createElement('div');
    sectionEl.appendChild(list);

    const button = (text, title, disabled, onClick) => {
        const btn = document.createElement('button');
        btn.textContent = text;
        btn.title = title;
        btn.disabled = disabled;
        btn.addEventListener('click', onClick);
        return btn;
    };

    const rescan = button('Re-scan', 'Volver a comprobar qué cámaras están en vivo', false, () => app.rescanCameras());
    rescan.className = 'camera-rescan';
    sectionEl.appendChild(rescan);

    const refresh = () => {
        const cameras = orderedCameras(app.cameraOrder, app.cameras, app.cameraLiveness);
        if (cameras.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'status-line';
            empty.textContent = 'No cameras';
            list.replaceChildren(empty);
            return;
        }
        list.replaceChildren(...cameras.map((cam, i) => {
            const onStage = cam.key === app.activeCameraKey;
            const row = document.createElement('div');
            row.className = `field-row camera-row${onStage ? ' on-stage' : ''}`;

            const enabled = document.createElement('input');
            enabled.type = 'checkbox';
            enabled.checked = cam.enabled;
            enabled.title = 'En la rotación de la tecla 0';
            enabled.addEventListener('change', () => app.setCameraEnabled(cam.key, enabled.checked));

            const name = document.createElement('span');
            name.className = 'camera-name';
            name.textContent = `${onStage ? '● ' : ''}${cam.key}`;
            name.title = onStage ? `${cam.key} (en escena)` : cam.key;

            const badge = liveBadge(cam);
            const live = document.createElement('span');
            live.className = `camera-live ${badge.state}`;
            live.textContent = badge.text;
            live.title = badge.title;

            row.append(
                enabled,
                name,
                live,
                button('↑', 'Antes en la rotación', i === 0, () => app.moveCamera(cam.key, -1)),
                button('↓', 'Después en la rotación', i === cameras.length - 1, () => app.moveCamera(cam.key, 1)),
            );
            return row;
        }));
    };

    refresh();
    return refresh;
}
