// --- Color Controls (Colores): the color sets, then the five slot colors, then save and share ---
import { CONFIG } from '../config.js';
import {
    BUILTIN_SETS, NAME_MAX_LENGTH, hexFromInt,
    encodeShareCode, decodeShareCode, loadUserSets, saveUserSet, deleteUserSet,
} from '../color-sets.js';
import { slotWords } from '../color-words.js';

/** The CSS hex of color `name` (a CONFIG.colorOrder entry) as it is now. */
export function colorHex(name) {
    return hexFromInt(CONFIG.colors[name]);
}

function intFromHex(hex) {
    return parseInt(hex.slice(1), 16);
}

/** The five current colors as '#rrggbb', in slot order. */
function currentColors() {
    return CONFIG.colorOrder.map(colorHex);
}

/** The Spanish word of each slot's current color, in slot order. */
export function currentSlotWords() {
    return slotWords(currentColors());
}

/** Write five '#rrggbb' colors into CONFIG.colors, slot by slot. */
function writeColors(colors) {
    CONFIG.colorOrder.forEach((name, slot) => { CONFIG.colors[name] = intFromHex(colors[slot]); });
}

function subhead(text) {
    const el = document.createElement('div');
    el.className = 'subhead';
    el.textContent = text;
    return el;
}

/** One tile per slot, laid out like keys 1-5: key, word and hex over the swatch, with the native picker over the whole tile. */
function createSlotTile(name, slot, onPick) {
    const tile = document.createElement('label');
    tile.className = 'slot-tile';
    const key = document.createElement('span');
    key.className = 'btn-key';
    key.textContent = String(slot + 1);
    const word = document.createElement('span');
    word.className = 'btn-word';
    const hex = document.createElement('span');
    hex.className = 'slot-hex';
    const picker = document.createElement('input');
    picker.type = 'color';
    picker.className = 'slot-picker';
    picker.addEventListener('input', () => onPick(picker.value));
    tile.append(key, word, hex, picker);
    return { name, tile, word, hex, picker };
}

/**
 * Builds the Colores section: the color sets, the five slot tiles, then save and share.
 * @param {Function} onColorsChange called after the colors change, so every panel swatch redraws.
 * @returns {Function} refresh: shows CONFIG.colors in the tiles and marks the matching set.
 */
export function createColorControls(sectionEl, app, onColorsChange) {
    const tiles = CONFIG.colorOrder.map((name, slot) => createSlotTile(name, slot, value => {
        CONFIG.colors[name] = intFromHex(value);
        app.reapplyColors();
        onColorsChange();
    }));
    const tileRow = document.createElement('div');
    tileRow.className = 'btn-grid slot-tiles';
    tileRow.append(...tiles.map(({ tile }) => tile));

    const refreshSets = createSetControls(sectionEl, colors => {
        writeColors(colors);
        app.reapplyColors();
        onColorsChange();
    }, tileRow);

    function refresh() {
        const words = currentSlotWords();
        tiles.forEach(({ name, tile, word, hex, picker }, slot) => {
            const value = colorHex(name);
            tile.style.setProperty('--swatch', value);
            tile.title = `${slot + 1} ${words[slot]} ${value} — clic para elegir otro color`;
            word.textContent = words[slot];
            hex.textContent = value;
            picker.value = value;
        });
        refreshSets();
    }

    refresh();
    return refresh;
}

/**
 * Builds the set cards, then `slotEditor`, then the save and share fields.
 * @param {Function} applyColors takes five '#rrggbb' and makes them live.
 * @returns {Function} refresh: marks the set equal to the current colors.
 */
function createSetControls(sectionEl, applyColors, slotEditor) {
    const list = document.createElement('div');
    list.className = 'color-sets';

    const nameInput = document.createElement('input');
    nameInput.type = 'text';
    nameInput.placeholder = 'Nombre del set...';
    nameInput.maxLength = NAME_MAX_LENGTH;
    const saveBtn = document.createElement('button');
    saveBtn.className = 'set-save';
    saveBtn.textContent = 'Guardar';

    const codeInput = document.createElement('input');
    codeInput.type = 'text';
    codeInput.placeholder = 'Código SLA1...';
    const copyBtn = document.createElement('button');
    copyBtn.textContent = 'Copiar';
    const loadBtn = document.createElement('button');
    loadBtn.textContent = 'Cargar';

    const fields = document.createElement('div');
    fields.className = 'set-fields';
    fields.append(nameInput, saveBtn, codeInput, copyBtn, loadBtn);

    const message = document.createElement('div');
    message.className = 'color-set-message';

    sectionEl.append(
        subhead('Sets de colores'), list,
        subhead('Colores del set'), slotEditor,
        subhead('Guardar y compartir'), fields, message,
    );

    let entries = [];

    function say(text, isError = false) {
        message.textContent = text;
        message.classList.toggle('error', isError);
    }

    function matchingSet() {
        const now = currentColors().join();
        return entries.find(({ set }) => set.colors.join() === now)?.set ?? null;
    }

    function setButton(set, removable) {
        const btn = document.createElement('button');
        btn.className = 'color-set';
        btn.title = set.name;
        const strip = document.createElement('span');
        strip.className = 'color-set-strip';
        for (const hex of set.colors) {
            const swatch = document.createElement('span');
            swatch.style.setProperty('--swatch', hex);
            strip.appendChild(swatch);
        }
        const label = document.createElement('span');
        label.className = 'color-set-name';
        label.textContent = set.name;
        btn.append(strip, label);
        btn.addEventListener('click', () => {
            applyColors(set.colors);
            say(`Set "${set.name}" aplicado.`);
        });
        if (removable) {
            const del = document.createElement('span');
            del.className = 'color-set-delete';
            del.textContent = '×';
            del.title = 'Borrar set';
            del.addEventListener('click', e => {
                e.stopPropagation();
                deleteUserSet(set.name);
                renderList();
                say(`Set "${set.name}" borrado.`);
            });
            btn.appendChild(del);
        }
        return { set, btn };
    }

    function renderList() {
        entries = [
            ...BUILTIN_SETS.map(set => setButton(set, false)),
            ...loadUserSets().map(set => setButton(set, true)),
        ];
        list.replaceChildren(...entries.map(({ btn }) => btn));
        refresh();
    }

    function refresh() {
        const active = matchingSet();
        for (const { set, btn } of entries) btn.classList.toggle('is-active', set === active);
    }

    saveBtn.addEventListener('click', () => {
        try {
            const set = saveUserSet(nameInput.value, currentColors());
            nameInput.value = '';
            renderList();
            say(`Set "${set.name}" guardado.`);
        } catch (err) {
            say(err.message, true);
        }
    });

    copyBtn.addEventListener('click', () => {
        const name = matchingSet()?.name || nameInput.value.trim() || 'Mi set';
        try {
            codeInput.value = encodeShareCode({ name, colors: currentColors() });
        } catch (err) {
            say(err.message, true);
            return;
        }
        codeInput.select();
        navigator.clipboard.writeText(codeInput.value).then(
            () => say(`Código de "${name}" copiado.`),
            () => say('No se pudo copiar: copia el código del campo.', true),
        );
    });

    loadBtn.addEventListener('click', () => {
        try {
            const set = decodeShareCode(codeInput.value);
            applyColors(set.colors);
            nameInput.value = set.name;
            say(`Set "${set.name}" cargado. Guárdalo para conservarlo.`);
        } catch (err) {
            say(err.message, true);
        }
    });

    renderList();
    return refresh;
}
