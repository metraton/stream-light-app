# Las cinco energías de las teclas de color

Cada tecla `1`-`5` significa la misma energía en todos los sets de color. Este documento fija esa energía, explica por qué y da la regla para ubicar los colores de un set nuevo en `BUILTIN_SETS` (`js/color-sets.js`).

## Por qué cada tecla tiene una energía fija

- Los moods eligen colores por posición, no por nombre: `js/mood-map.js` lista índices de slot (`calm: [1]`, `build: [2, 0]`, `tension: [2, 4]`, `mystic: [4]`, `groove: [1, 3, 4]`; el índice 0 es la tecla `1`).
- Un mood funciona igual con cualquier set solo si la tecla 2 es siempre la calma, la 3 siempre el fuego, y así con las demás.
- Si un set pone su color más oscuro en la tecla 1, el mood Calm lo pinta con la luz equivocada y el set se siente distinto de los demás sin que nadie lo haya decidido.

## Las cinco energías

| Tecla | Energía | Se siente como | Va con |
|-------|---------|----------------|--------|
| 1 | Chispa | destello, euforia, golpe de luz | hits, vocales |
| 2 | Calma | profundidad, espacio, respirar | intros, breaks |
| 3 | Fuego | intensidad, tensión, peso | builds, drops |
| 4 | Trance | hipnótico, eléctrico, tóxico, tribal | grooves repetitivos, acid, percusión |
| 5 | Deseo | sensual, romántico, nocturno | el mood Mystic (`mystic: [4]`) |

## Regla de orden: la luminancia

La app multiplica la imagen de la cámara por el color de la columna (`sprite.tint` de PIXI). Por eso la luminancia relativa de un color (Rec. 709 sobre valores lineales, `0.2126 R + 0.7152 G + 0.0722 B`, de 0 a 100) es el porcentaje de la luz de la cámara que ese color deja pasar: un color de 90 casi no oscurece la imagen, uno de 10 la apaga.

El set Original define el perfil de luz de las teclas (92.8 / 37.9 / 21.3 / 71.5 / 28.5), y cada set lo sigue:

1. El color más luminoso va a la tecla 1 (Chispa).
2. El segundo, a la 4 (Trance).
3. El del medio, a la 2 (Calma).
4. El cuarto, a la 5 (Deseo).
5. El más oscuro, a la 3 (Fuego).

- Si dos colores están a menos de unos 3 puntos de luminancia, decide la energía: el que mejor encaja con la energía de la tecla queda en ella (Océano 2/5: 25.9 y 25.2; Rayos X 2/5: 79.3 y 78.7).
- Hay dos excepciones deliberadas, Cálido y Pastel, donde las teclas 3 y 5 se cambiaron por ajuste de energía aunque la luminancia pida lo contrario: en Cálido el rosa intenso `#ff006e` (22.4) es el más oscuro y por perfil iría en la 3, pero es Deseo, y el naranja rojizo `#ff5400` (27.6) es Fuego; en Pastel `#ffadad` (54.2, empatado con `#a0c4ff`) es el cálido que carga el Fuego y el rosa `#f49ac1` (46.2) es el Deseo.

## Los sets, con su luminancia

Cada celda es el color de esa tecla y su luminancia.

| Set | 1 Chispa | 2 Calma | 3 Fuego | 4 Trance | 5 Deseo |
|-----|----------|---------|---------|----------|---------|
| Original | `#ffff00` 92.8 | `#55aaff` 37.9 | `#ff0000` 21.3 | `#00ff00` 71.5 | `#ff00ff` 28.5 |
| Atardecer | `#ffc93c` 63.4 | `#ff3c38` 24.8 | `#7b2cbf` 9.8 | `#ff8c42` 40.4 | `#c9184a` 13.6 |
| Océano | `#00f5d4` 70.1 | `#0096c7` 25.9 | `#4361ee` 15.9 | `#48cae4` 49.2 | `#3a86ff` 25.2 |
| Púrpura místico | `#e0aaff` 51.8 | `#c77dff` 34.0 | `#9d4edd` 17.8 | `#ff77e9` 40.3 | `#ff4fa3` 29.5 |
| Cálido | `#ffd60a` 69.4 | `#ff9e00` 45.7 | `#ff5400` 27.6 | `#ffb4a2` 56.5 | `#ff006e` 22.4 |
| Frío | `#caf0f8` 81.7 | `#2ec4b6` 43.4 | `#7209b7` 7.2 | `#4cc9f0` 49.6 | `#4361ee` 15.9 |
| Pastel | `#fdffb6` 95.8 | `#a0c4ff` 54.2 | `#ffadad` 54.2 | `#caffbf` 87.8 | `#f49ac1` 46.2 |
| Rayos X | `#ffffff` 100.0 | `#7df9ff` 79.3 | `#4d9fff` 33.6 | `#e0ffff` 94.6 | `#00ffff` 78.7 |

`tests/test_color_sets.mjs` y `tests/test_color_panel_refresh.mjs` fijan estas posiciones: mover un color de tecla rompe un test, y hay que cambiar el test a propósito.

## Cómo agregar un set nuevo

1. Elige cinco colores y calcula la luminancia de cada uno con la fórmula de arriba.
2. Ordénalos de mayor a menor y colócalos: el 1.º en la tecla 1, el 2.º en la 4, el 3.º en la 2, el 4.º en la 5, el 5.º en la 3.
3. Si dos colores quedan a menos de unos 3 puntos, deja en cada tecla el que mejor encaje con su energía.
4. Si un color pide otra tecla por energía contra el orden de luminancia, es una excepción: anótala en la sección de excepciones de este documento con su motivo.
5. Agrega el set a `BUILTIN_SETS` en `js/color-sets.js`, su fila a la tabla de arriba y sus posiciones a los tests de `tests/test_color_sets.mjs`, `tests/test_color_panel_refresh.mjs` y `tests/test_color_words.mjs`.
