# Stream Light

A webcam light show for streaming: colored columns, movements and glows driven from the keyboard, captured by OBS.

## What it is and why it exists

Stream Light is a browser page (PixiJS) that slices the webcam image into colored columns and animates them. Every control is a keyboard shortcut, so the streamer plays it like an instrument. The page runs either as an OBS Browser Source or in a dedicated Chrome app window that OBS captures as a source.

Because OBS captures that window, it is usually not the focused one while streaming. Live mode solves that: `serve.py` installs a Windows keyboard hook, and live mode is on exactly while Caps Lock is on, so the keyboard's Caps light shows it on any keyboard. While live, every key the app binds is swallowed for every other program (it does not type into chat or OBS) and delivered to the page instead. Keys the app does not bind pass through normally, Caps Lock itself is never intercepted, and with Caps Lock off nothing is intercepted at all.

## Flow

```
Caps Lock pressed (any window, passes through to Windows)
  -> serve.py keyboard hook flips live mode on each press (seeded from the Caps state at startup)
  -> "live" event -> page sets the window title
  (python serve.py --debug prints one line per hook, Caps, live key and /events or /bound event;
   the page logs its side to the browser console with a [live-bridge] prefix)
key pressed in any window
  -> serve.py keyboard hook (WH_KEYBOARD_LL)
       live and bound   -> swallowed -> "key" event on /events -> resolveShortcut -> app action
       anything else    -> passes through to the focused window
page connects to /events
  -> receives every keystroke the hook could relay ("candidates")
  -> resolveShortcut (js/shortcuts.js) keeps the bound ones -> POST /bound -> hook swallows only those
```

`resolveShortcut` in `js/shortcuts.js` is the only key map: the page's own keydown listener and the relayed keys both run it, so a new shortcut works in live mode with no other change, and a key it stops binding (Shift+Backspace, M, comma) passes through again. While live, the hook swallows a bound key before Chrome sees it even when the app window is focused, so each press acts once. Relayed keys are described without Caps Lock, so Caps never acts as Shift: moods (Shift+Z X C V B N) still need Shift.

## Requirements

- Windows 10 (1607 or later) or 11, with Windows Python 3.8+ on `PATH` (not WSL Python: the hook is a Windows API). No packages to install: the hook uses `ctypes` from the standard library.
- Only for naming OBS clips after the track playing (see "Clip names" below): Python 3.11+ and `pyrekordbox` with its SQLCipher reader, installed once with `python -m pip install -r <repo>\requirements.txt`. Without them `serve.py` prints `Clip naming off: pyrekordbox is not installed (...)` and everything else works.
- No admin rights. One Windows limit applies: a low-level hook does not receive keys typed into a window running as administrator. If OBS runs elevated, keys typed while OBS is focused are not intercepted; run OBS unelevated or keep another window focused.
- OBS Studio 33 (in use: 33.0.3) with the Aitum Vertical plugin 1.6.9 or later installed. Aitum 1.6.9 keeps its "Save Backtrack" hotkey in `save_backtrack_hotkey`, and on this PC it wrote the older `backtrack_hotkeys` binding back as null, so an install made before the installer wrote the new key has no save hotkey: run the installer again with OBS closed. The `/` key ("Saving a clip" below) does not depend on that hotkey. The Browser Source needs OBS launched with `--enable-media-stream`, as the shortcut in "Start" does.
- Internet only to stream (YouTube, Instagram and their docks in OBS). The camera, effects, text, clips and recording work without it: PixiJS and the Fredoka font are files in `vendor/`, and `tests/test_offline.mjs` fails when a page loads anything from another host.
- Google Chrome, only for the `--chrome` option (the Chrome window route).
- Node.js 22 or later, only to run the tests; `tests/test_obs_merge.mjs` also needs Windows PowerShell (it finds it through WSL interop too).

## Start

Two desktop shortcuts, one per situation. Create them once per PC, and again if the repo folder moves:

```
powershell.exe -NoProfile -ExecutionPolicy Bypass -File <repo>\start-stream-light.ps1 -CreateShortcuts
```

| Shortcut | What it opens |
|----------|---------------|
| `OBS con Stream Light` | Stream Light when it is not running yet, then OBS once the app answers |
| `Stream Light (solo la app)` | Stream Light when it is not running yet, then the page in the default browser; never OBS |

Both run `start-stream-light.ps1`, the second with `-AppOnly`. The app runs in a minimized Python window; close that window to stop it. The stock `OBS Studio` shortcut is left as it was, and it opens OBS without the app or the camera.

- Neither shortcut starts a second copy of the app or of OBS, or starts a stream, a recording or the Replay Buffer.
- One page at a time should hold the camera. The OBS shortcut asks you to close the page when a browser has it open; the app shortcut does not open the page while OBS shows it, since the newest page takes the live keys.
- A dialog says what failed: Python or OBS missing, port 8080 taken by another program (named in the message), the app closing at startup, or OBS already open without camera access.

By hand, from PowerShell, it is these two commands in this order. Without `--enable-media-stream` the camera request in the Browser Source fails with "Permission denied":

```
python <repo>\serve.py
Start-Process "C:\Program Files\obs-studio\bin\64bit\obs64.exe" -ArgumentList "--enable-media-stream" -WorkingDirectory "C:\Program Files\obs-studio\bin\64bit"
```

`serve.py` serves its own folder whatever the current directory is.

## How it is used

```
python serve.py --chrome
```

This serves the app at `http://localhost:8080` (bound to `127.0.0.1` only), installs the hook, and opens the Chrome app window with the profile and background-throttling flags OBS capture needs. Drop `--chrome` when OBS hosts the page in its Browser Source (the setup below); `--port` changes the port; `--debug` logs every bridge event. Ctrl+C stops it. Expected first line (live mode starts already on if Caps Lock is on):

```
Serving C:\...\stream-light-app at http://localhost:8080 (bound to 127.0.0.1). Caps Lock toggles live mode (now OFF); Ctrl+C stops.
```

The page starts on its own, with no click and no start screen, so it also runs unattended as an OBS Browser Source: it opens the first live enabled camera (Iriun first, then the Logitech StreamCam), or shows the test pattern with a notice at the bottom (no camera, access denied, all disabled, none could be opened, none is live) when none can be shown. It renders at most 30 fps, the rate of the stream; the panel's Layout section cycles the cap 30 / 60 / Monitor. It reports its bound keys once the stage is up, and until then live mode swallows nothing.

Every row of the key grid has six keys and starts with None:

| Keys | Row | Key 1 to 6 |
|------|-----|------------|
| `\|` | Base | what unlit columns show; each press steps Cámara (untinted camera) → Tenue (the lit color at 25%) → Negro → each palette color not selected now → Cámara; `Shift+\|` returns to Cámara |
| `1`-`5` `6` | Colors (Shift selects only that one; `6` and `Shift+6` are the same) | the five palette colors, each button named after the color its slot holds now (Amarillo, Azul, Rojo, Verde, Magenta in the Original set), then Todos al azar (all 5 in a new random order each press; pattern and other layers untouched) |
| `Q W E R T Y` | Pattern (Shift plays its variant, shown as ⇄) | None, Chase, Carousel, Mirror, Fill, Sparkle |
| `A S D F G H J` | Movement | None, Expand, Equalizer, Wave, Broken, Shake, Zoom (Golpe de zoom: every panel swells 4% on each golpe and settles) |
| `Z X C V B N` | Glow | None, Sweep, Breathe, Alternate, Pulse, Strobe |
| `Shift+Z X C V B N` | Mood | Calm, Groove, Build, Tension, Peak, Mystic, each with its own Color, Movimiento and Glow golpes (`<` is Mood None) |
| `Backspace` / `Space` | Cue | stage a new combo (colors, pattern, movement, glow, mood; BPM stays live) while the live one plays / commit it: the session default first (below; its colors only when none were pressed), then the presses in order; with no cue staged, Space does nothing |
| `Shift+Space` | Pause | pause / resume the color rotation; the app starts playing and only this key pauses it |
| `Escape` | Base state | no colors, every layer None, the Color, Movimiento and Glow golpes back to `1 golpe`, playing even after a pause (the first color pressed moves at once); the BPM, base, layout, filters, rotation, FPS cap and session default stay |
| `+` / `´`, `0`, `P` | Other | BPM up/down by 1 (Shift: by 5; 60 to 200), next enabled camera (Shift+0 too), panel |
| `8` / `Shift+8` | Efectos | turn the last chosen effect (any of the Efectos list) off or back on, with its params; nothing until one was chosen / turn on the next effect in list order (after VHS / CRT comes ASCII; from nothing, ASCII) with its defaults |
| `9` | Text | fade the text overlay in or out (250 ms); Shift+9 stays unbound |
| `'` / `¿` | Micrófonos | fade every OBS microphone down / up one step of ten between mute and Máximo (the two keys right of `0` on the Latin American layout; see "OBS microphones" below); Shift (`?`, `¡`) stays unbound |
| `/` | Clip | save the last 90 s of the Aitum backtrack (and the main Replay Buffer while it runs) and show how it went; `Shift+7` on the Latin American layout, its own key on US (see "Saving a clip" below) |

Tempo follows the song: set the BPM to the track's (60 to 200 in whole beats, with `+` / `´` or the panel's BPM slider and number box), then press a color on a kick. A color press, live or as part of a cue commit that changes the colors, is the downbeat: the beat clock restarts so that press is beat 0 at the current BPM, and pattern, movement and glow all start their first step on it. Every layer counts its steps from that downbeat, so they stay aligned: a pattern, movement, glow or golpe change takes effect at once but its next step still lands on the beat grid, and only the next color press moves the downbeat.

Each layer has its own golpe, set in three rows under the BPM at the top of the Sequencer section: Color, Movimiento and Glow, each with `4 golpes` (a step every 4 beats), `2 golpes`, `1 golpe` (the default, a step per beat), `1/2 golpe` (two per beat) and `1/4 golpe` (four per beat). The color pattern steps at the Color golpe, the movement at the Movimiento golpe and the glow at the Glow golpe; no pattern or effect has a speed of its own. What one golpe plays depends on the effect:

| Effect | One golpe is |
|--------|--------------|
| Color patterns (None, Chase, Carousel, Mirror, Fill, Sparkle) | one frame |
| Expand, Equalizer, Broken, Shake, Wave | one keyframe step (a whole Wave or Equalizer is 8 golpes, Expand and Broken 4) |
| Golpe de zoom | one punch and its rest |
| Sweep, Alternate | one step (Sweep: one column) |
| Pulse, Strobe | one flash (ON then OFF) |
| Breathe | one whole breath (low to high and back) |

A mood sets the three golpes and never the BPM:

| Mood | Color | Movimiento | Glow |
|------|-------|------------|------|
| Calm | 4 golpes | 2 golpes | 1 golpe |
| Groove | 2 golpes | 1/4 golpe | 2 golpes |
| Build | 1 golpe | 1 golpe | 1/2 golpe |
| Tension | 1 golpe | 1 golpe | 1/4 golpe |
| Peak | 1 golpe | 1 golpe | 1 golpe |
| Mystic | 4 golpes | 1 golpe | 1 golpe |

- A golpe button changes only its layer, at once, keeping that layer's step on the beat grid. It holds through patterns, movements, glows and cues until another mood is chosen or Escape, which returns all three rows to `1 golpe`; a cue commit returns them to the session default's, except a row pressed during the cue.
- The session default is what a cue commit starts from: colors, pattern, movement, glow, their easings and the three golpes. Any manual change (a color, pattern, movement, glow, easing or golpe, by key or panel) makes the whole scene on stage the new default, mood layers included, so a mood with one tweak becomes the default; a mood alone never does, so mood then Backspace and Space returns to the scene before it. Changes pressed on a cue count when Space commits them; a cue dropped by Backspace or Escape leaves the default as it was. The default lasts for the page load only: a reload and the panel's Reset to Defaults go back to the base state (every golpe `1 golpe`); Escape plays the base state but keeps the default.
- A mood (Shift+Z X C V B N) never changes the BPM; live, it sets colors, so it is a downbeat too. On a cue it waits for the commit like everything else, its golpes included.
- Shift+Space (pause / resume), Escape and `<` never move the downbeat. Escape and the panel's Reset to Defaults keep the BPM and put the three golpes on `1 golpe`; 120 BPM is only what the page starts at. Like the BPM, the golpes are not saved in presets; a preset or mood saved with old per-layer rates loads and ignores them.
- The Sequencer section's "Sonando ahora" names what each layer plays (Color, Movimiento, Glow) and keeps the easing row for Movimiento and Glow, acting on what plays now; the Glow section keeps the intensity and Stop.
- The Movimiento section repeats the movement keys (A S D F G H J) and edits one movement, named on its "Ajustando" line: the one playing, else the last one played (Expand before any). Its Intensidad slider works with nothing playing, and the value is used the next time that movement plays. Each movement keeps its own easing and intensity (in presets too), a dot marks a movement key whose values differ from its defaults, and Reset returns only the edited movement to its defaults. Loading a preset retunes the movement and glow playing now.

The panel (`P`) opens on the left at 440 px. Drag its right edge to resize it between 400 and 720 px (never more than 60% of the window); the width is saved in localStorage (`streamlight-panel-width`) and a double click on the edge returns to 440. Every key row is one row of equal buttons. Every slider shares one control (`js/panel/slider.js`): the track is fine near the default and coarse at the ends, the mouse wheel over the track or the number and the arrow keys move one step (about 1/50 of the range), Shift makes a drag, a notch or an arrow ten times finer, a double click returns to the default and the number can be typed. The ranges are kept to the values that read well on stage; a preset or saved layout with a value outside a range loads clamped to it. The panel's sizes and colors are CSS custom properties at the top of `panel.css`.

The clock, the golpes and the grid rules are in `js/tempo.js`, tested by `tests/test_tempo.mjs` and `tests/test_golpe.mjs`.

One camera is on the stage at a time, and only a live one. `0` steps through the enabled cameras that are live in the order of the panel's Cámaras section, where each plugged-in camera has a checkbox (in or out of the rotation), a live indicator (en vivo, sin señal with the reason on hover, or … while not checked yet) and ↑ ↓ to reorder it; ● marks the one on stage, and Re-scan checks every enabled camera again. The list follows cameras being plugged in and removed for the whole session: a new camera joins the end of the rotation enabled, except one whose label matches `obs virtual`, `logi capture` or `virtual`, which is listed disabled until you tick it (a list saved before that rule gets those cameras disabled once, on the first load that finds no `streamlight-camera-order-version` marker; later choices stick); and when the camera on stage is unplugged or disabled the stage moves to the next enabled one. The order and the on/off state are saved in localStorage (`streamlight-camera-order`), keyed by camera label (device id when there is none), so a camera that comes back keeps its place and its state; on a first start an Iriun camera goes first. The rotation rules are in `js/camera-rotation.js`, tested by `tests/test_camera_rotation.mjs`.

A camera counts as live only when its picture moves. Iriun's driver keeps sending frames while the phone is not transmitting: a still black card with small white "Please start Iriun Webcam" text, which is neither black nor frameless. So `classifyLiveness` in `js/camera-liveness.js` judges 10 samples taken 250 ms apart, each the full frame read at 128x72 without smoothing so every sampled pixel keeps its own sensor noise, and calls a camera not live when it:

- sends fewer than 3 frames, or only black ones (every channel at or under 16, the limited-range black level);
- is frozen: over the last 9 samples (2 s) no pair changes more than 0.1% of its pixels, a change being any channel moving more than 2 levels. A still image repeats bit for bit, and 2 levels absorb its rounding through colour conversion;
- looks like a placeholder: over those 2 s under 0.5% of the pixels change on average, while in every sample at least 90% of the pixels are dark (every channel at or under 40) and at least 80% share one brightness, as a flat card does.

A DJ room at night passes all three: the camera raises its gain, and the noise moves far more than 0.5% of the pixels between samples, and the room is never flat the way a card is. The tests hold this down to noise of half a level, which is heavier denoising than webcams apply.

At startup the enabled cameras are tried in preference order, an Iriun camera first, then the Logitech StreamCam, then the rest in panel order. Each is opened, sampled for 2.5 s and kept only when live, so the stage never lands on a dead camera while a live one exists. A camera a probe already found live is not sampled again when `0` (or a camera change) puts it on stage: it takes the stage on its first frame that is not black, checked every 50 ms, so the switch costs only the time the camera takes to open; one that shows no such frame within 2.5 s counts as not live. A camera no probe has checked yet is still sampled for 2.5 s first. The camera on stage keeps playing until the next one is ready and is released only then; when every camera before it in the rotation fails, it stays on stage and is never opened a second time. Once on stage a camera keeps being sampled, and when it reads not live for about 2 s more it is dropped from the rotation and the next live camera takes the stage, as when Iriun is stopped on the phone (an Iriun stopped since its last probe shows its card for those seconds before the stage moves on). Cameras not on stage are probed one at a time right after startup, after a camera is plugged in, on Re-scan, and every 20 s for those not found live, so an Iriun started mid-session rejoins the rotation; a camera that rejoins takes the stage only from the test pattern. Probes run beside the stage changes, so `0` never waits behind a probe of another camera; a switch to the very camera being probed waits for that probe, since one camera is never opened twice at once. A probe opens the camera at 640x360, samples it and always releases it. A camera another program holds (OBS) fails to open and is marked busy, so a probe never takes a camera from OBS and never leaves a stream open; the `?dual` page still runs one camera stream for both views. When no enabled camera is live, the test pattern and the "none is live" notice stand in. Liveness is not saved: only the order and the on/off state are.

`tests/test_camera_liveness.mjs` checks the verdict on synthetic frames (black, the frozen card, the card with jitter, dark rooms at several noise levels, lit scenes); `tests/test_camera_fallback.mjs` checks startup, release, rejoin, the stage hand-off and how long a switch waits (first frame for a camera found live, never behind a probe of another camera, the old camera kept until then) with fake devices and streams, and the Cámaras list. `tests/visual/camera-liveness.mjs` runs the same in headless Chrome with its fake camera and a simulated Iriun.

The text overlay (`9`, or the panel's Texto section) draws the current phrase as hollow Fredoka letters outlined by a thin double line, with a soft glow and no band behind it. It sits above the screen layer, so effects never distort it. The panel sets the phrase (spaces kept as typed, so two spaces open a wider gap), saved phrases, color (Amarillo, the default; Blanco; Personalizado), Neón (off by default: adds a wide, bright halo in the text color around the letters, outside them, so they stay hollow), size (Tamaño, 80-360 px, 260 by default), Espacios (word spacing: 0-100% of the size added to each space, 52 by default), Opacidad (of the letters and their glow, 28% by default), position (Centro / Arriba / Abajo) and beat behavior (Fijo, Pulso al golpe, Parpadeo neón, which flickers the halo too). Presets save that look as `text` but never whether it shows; a preset from before carries none and loads the defaults, a missing word spacing, opacity or Neón loads its default, the retired color modes load as Amarillo (Color de columna plain, Neón with the halo on), and the band fields of older presets load and are ignored.

The page can also draw the vertical view beside the landscape one, for OBS to crop each out of the same Browser Source. `http://localhost:8080/?dual` is a 3000x1920 page: the landscape view, unchanged, at 0,0 1920x1080, and the vertical view at 1920,0 1080x1920. `?dual=720` draws the vertical view at 720x1280 instead (a 2640x1280 page, 1.6 times today's pixels instead of 2.8) for when OBS cannot keep up; it is the same picture at a lower resolution. Without the flag the page is the 1920x1080 landscape view as before. The vertical view stacks the five columns as stripes, key 1 at the bottom and key 5 at the top, with one camera image behind all five; patterns, glow and effects play as in the landscape view and movements play turned a quarter (a push along the row goes up the stack). The panel's Encuadre section frames it: its Horizontal | Vertical toggle (shown only under `?dual`) picks the view being edited, and the Vertical side sets Zoom, Pan X and Pan Y and Rotación (0°, 90°, 180°, 270°). Rotación is clockwise and adds to the camera's own rotation (the Layout `Cámara ⟳` button, which Iriun starts at 90°), so 0° always means the same upright image as before; the cover scale is recomputed for the turned image, and the pans stay in screen axes.

The landscape view has its own Encuadre, the Horizontal side, with two modes. Repetida (the default) is the original look: every column shows the camera fit to its height, the crops Spread apart, so the moving columns build one bigger picture out of repeats; Zoom (0.9-1.3) scales that crop and Pan X and Pan Y move it where it has room (none at Spread 1 and Zoom 1, so they are greyed). Una imagen lays one continuous image behind all five columns, seen through the gaps like the vertical view, with Zoom 1-2 over cover; with Rotación a landscape shot from a turned camera stands upright across the stage. Each view's Rotación turns only that view. A greyed pan keeps its value and the section lists it as waiting for room, so the frame comes back when a zoom or turn gives it room. The Layout section keeps the shape both views share: Gap, Margin, Radius and Spread (Spread only plays in Repetida).

Each camera keeps its own Encuadre (both views: mode, Zoom, pans, Rotación) and its own `Cámara ⟳` turn, since cameras sit at different angles and distances. The section names the camera on stage (`Cámara: <name>`); every edit and every `Cámara ⟳` press is kept for that camera at once, with no save button, in localStorage `streamlight-camera-framing` keyed like the camera order (the label, else the device id), and key 0, startup and a fallback load the next camera's. A camera never framed starts at factory and at its built-in turn (Iriun 90°); the test pattern's framing is never kept. Layout's Reset and Fábrica also return the on-stage camera's Encuadre and turn to those, and leave the other cameras alone. Presets are a look: they neither save nor load the framing (an older preset's `framing`, `vertical` or `columns.zoom` is ignored), and Reset to Defaults keeps the camera's framing and turn. The model is `js/camera-framing.js`. The text overlay is drawn on both views with the Texto settings, fitted and placed within each. Under `?dual` the page asks the camera for 1920x1080 instead of 1280x720, since the vertical view shows a narrow slice of the frame. The view rects are `stageViews` in `js/stage-views.js`, tested by `tests/test_vertical_view.mjs`.

The saved phrases are kept in localStorage (`streamlight-text-phrases`) apart from presets and start as STREAM LIGHT, ALTR.EG0, FLASH LIGHT and CANDLE LIGHT; STREAM LIGHT is also the phrase shown when none was picked. A saved list goes once through each seed added since it was saved, as recorded by the `streamlight-text-phrases-version` marker (`SEED_MIGRATIONS` in `js/overlay-text.js`): version 1 puts STREAM LIGHT first, version 2 puts ALTR.EG0 second, each added when missing, moved when present and never twice, keeping the other phrases; after that a phrase you delete stays deleted.

The base (`|`, `js/base-color.js`) is what a column the pattern leaves unlit shows. Cámara is the untinted camera; Tenue is the frame's lit color at 25% brightness (the first selected one when several are lit); Negro is near-black; a palette color tints the column like that color, with its filters. The cycle skips the colors selected now, since a base in a lit color would erase the pattern, and a base color that gets selected later shows as Cámara until it is free again. With no color selected the stage stays on the camera whatever the base. In the glow's Color de columna mode (the default) the glow takes the column's tint, so there is no visible glow behind Negro and a dim one behind Tenue; the Blanco and Personalizado modes keep their color. The `|` button in the panel reads `Base: <name>` with a swatch of what unlit columns show, and the mini stage and preview draw unlit cells in it. The base is not a performance layer: Escape, moods and cues leave it alone. Presets save it as `base` and a preset without it loads Cámara; Reset to Defaults returns it to Cámara.

Pattern variants (`js/color-sequencer.js` `PATTERN_VARIANTS`): Carousel reversed runs the same frames backwards. Chase, Mirror, Fill and Sparkle negative swap lit and unlit columns: each selected color in turn fills the row and the columns the normal pattern lights for that color alone become gaps, so Chase is a full row with a travelling gap and Fill empties the row column by column. None has no variant, so Shift+Q is Q. A plain key always picks the normal pattern; pressing Shift again keeps the variant; moods play the normal pattern.

The tuned values in code are the app's base, and presets sit on top of it. The base state and the six moods (Calm, Groove, Build, Tension, Peak, Mystic: colors, pattern, movement, glow and the three golpes, plus easings where set; the base state also holds the 120 BPM the page starts at) are defined once, in `js/mood-map.js`; layout, colors, glow look, filters, effects and text look in `CONFIG` in `js/config.js`; each effect's easing, and the `stepsPerGolpe` of the few that play more than one step per golpe, in `js/effects.js` and `js/glow-sequences.js`. `DEFAULTS` is a copy of `CONFIG` taken at load, so startup, Reset to Defaults and the Original color set all give the same values; the exceptions are the layout, where a default saved with "Guardar como default" in the Layout section (Gap, Margin, Radius and Spread; an older default's zoom or framing is dropped) wins until it is cleared, and each camera's Encuadre and turn, which the camera keeps. A preset's tweaks for an effect that no longer exists (the removed congelado and desfase) are dropped on load, and so are the per-effect and per-pattern rates presets saved before the golpes. `tests/test_defaults.mjs` pins these values.

### Saving a clip

`/` saves a clip from any window while live, or from the page. `serve.py` asks OBS over obs-websocket, with the password it reads like the mic keys, on a connection opened for that one save, so a link OBS dropped since the last clip (OBS restarted, the network blinked) never leaves the key dead.

```
/ pressed (Shift+7 on the Latin American layout) -> resolveShortcut -> POST /clip {"key": ...} -> serve.py
  -> CallVendorRequest aitum-vertical-canvas "status": backtrack running?
       no  -> "backtrack-off", nothing saved (Aitum's save answers success even with the backtrack off)
       yes -> CallVendorRequest aitum-vertical-canvas "save_backtrack" -> "saving"
  -> GetReplayBufferStatus: running -> SaveReplayBuffer too
  -> the page shows the answer: Guardando clip… / Backtrack apagado / OBS no conectado / ...
the clip namer looks every second for 30 s after a "saving":
  Backtrack_<date>_<time>.mp4 appears -> "Clip guardado: <file>"; renamed later -> "Clip nombrado: <reel name>"
  nothing within 30 s -> "OBS no escribió el clip"
```

- The notice shows for 6 s at the top right of the page; under `?dual` it sits in the strip below the landscape view and left of the portrait one, which neither OBS crop captures, so it never shows on stream. Without `?dual` the page is captured whole, notice included. In OBS itself, the Aitum Vertical dock shows its own saving status.
- A second `/` while a save is still talking to OBS answers "Ya se está guardando un clip" instead of asking for a second clip.
- `serve.py` prints one `clip key [...]: <status>` line per press. Without `pyrekordbox` the clip is still saved, but nothing reports the file.
- The OBS hotkey the installer binds (`OBS_KEY_SLASH`, the `}` key on the Latin American layout) saves the backtrack without `serve.py`. On a US layout `/` is that same key, so a press outside live mode can reach both the page and OBS and ask for two saves; in live mode the hook swallows `/` (whether OBS's own hotkey still sees a swallowed key is not tested).

### Clip names

While `serve.py` runs, a background thread names every new OBS clip after the two rekordbox tracks heard in it, artist first, so a reel's artists are ready to look up and mention. It watches two folders, set in `CLIP_SOURCES` in `clip_naming.py`: the Aitum backtrack (`%USERPROFILE%\Videos\reel-raw\Backtrack_<date>_<time>.mp4`, the 90 s before the save) and the main Replay Buffer (`%USERPROFILE%\Videos\Replay_<date>_<time>.mp4`, the 20 s before). Clips already there when it starts are left alone.

```
clip saved, its name = local save time T, it holds [T - 90 s, T]
  -> poll every 15 s until the file size holds still and T + 60 s has passed
  -> read rekordbox's play history (djmdSongHistory in master.db) through a read-only connection
  -> each track plays from its history time - 60 s until the next track starts or its length ends
  -> pick two tracks, in play order:
       two heard          -> both
       one heard          -> the track played before it, then that one (just that one if it opened the set)
       more than two      -> the two heard longest
  -> rename to reel-<DDmmm>-<HH-MM>-<Artist>-<Title>+<Artist>-<Title>.mp4
  no track after 5 minutes (rekordbox closed, no history) -> the name stays, and the log says so
```

- Example: `Backtrack_2026-12-07_23-37-45.mp4` becomes `reel-07dic-23-37-Oruam-Zior-Confuso+Remco-Beekwilder-Konsequent.mp4`.
- The date is the day and the Spanish short month (`ene` to `dic`), the time is the clip's save time. The title drops only a trailing `(Original Mix)`; other mix names stay.
- A name has no spaces: spaces, `+` and characters Windows forbids in file names (`< > : " / \ | ? *`) inside an artist or title become one `-`, repeated hyphens collapse and none is left at either end; accents and other Unicode stay. `+` only ever separates the two tracks. A name already taken gets `-2`, `-3`.
- When the full path would pass 240 characters (`PATH_LIMIT`), titles are shortened, longest first; artists are never cut.
- No `.txt` beside the clip any more; the ones earlier versions wrote are left where they are.
- rekordbox logs a track about a minute after it starts playing, which is why a clip waits 60 s; `PLAY_LAG_SECONDS` at the top of `clip_naming.py` is the one place to change it. Each attempt opens `%APPDATA%\Pioneer\rekordbox\master.db` read-only for one query and closes it, at most every 15 s and only while a clip is waiting; nothing is ever written to the library.
- Renames and give-ups are printed by `serve.py` as `[clip-namer]` log lines.

### OBS microphones

A set starts with the DJ talking on the mic and ends with only the music (the rekordbox Application Audio Capture). `'` fades the microphones down and `¿` fades them up, one step per press over 0.5 s, from the page or, in live mode, from any window. `serve.py` does the fading over obs-websocket (`obs_mics.py`); the page only posts the press to `/mic`.

```
' or ¿ pressed -> resolveShortcut -> POST /mic {"step": -1 | 1, "key": ...} -> serve.py (409 and nothing happens while OBS is out of reach)
  -> every mic input fades together from where it is now (a press mid-fade reverses from the current level)
       10 positions, equally spaced along OBS's own mixer slider (its log fader curve), so each press moves the slider the same distance:
       position 10 = each mic at its own Máximo ... position 1 = -60 dB
       e.g. Máximo -3.7 dB: -60.0, -47.3, -37.1, -28.8, -22.1, -16.7, -12.4, -8.9, -6.0, -3.7
       position 0  = faded to the slider's far left, then volume 0 (-inf dB) and muted; the next ¿ unmutes and fades in from silence to -60 dB
  -> SetInputVolume every 25 ms of the fade, SetInputVolume 0 + SetInputMute at the bottom
  -> serve.py prints one line per press, with the key as read: mic key down ["'" Minus vk=0xDB scan=0x0C hook]: 3/10 -> Mic/Aux -37.1 dB (or "muted")
every 2 s while idle: GetInputList, GetInputVolume, GetInputMute -> the shared position and the panel's Micrófonos section
  a mic found at -99.5 dB or below but not muted is set to 0 and muted
```

- Which inputs: every input whose kind is a microphone capture (`wasapi_input_capture` on Windows, `MIC_KINDS` in `obs_mics.py`), so Mic/Aux, an Iriun or webcam mic and any mic added later are all faded, each below its own Máximo. Application audio (`wasapi_process_output_capture`, the rekordbox music), desktop audio and browser or media sources are never touched. The input list is read again every 2 s.
- Máximo is each mic's ceiling, shown and editable in the panel's Micrófonos section (dB), and kept by input name in `%USERPROFILE%\.stream-light-mics.json`, so a restart in the middle of a fade does not take the faded level as the new top. A mic first seen at a level above silence takes that level as its Máximo; one first seen at 0 or muted (the installer creates Mic/Aux muted at 0) starts at 0 dB. Moving a mic's fader in OBS while the keys are at the top, or above its Máximo at any position, makes that level the new Máximo. A Máximo is never below -60 dB, the first step.
- The keys are `'` on the key right of `0` and `¿` on the next one, matched by the character typed and that physical key together. The hook reads characters with the focused window's keyboard layout only when it is one set up in Windows (`HKCU\Keyboard Layout\Preload`, through `Substitutes`); otherwise with the first set-up layout loaded. Programs can load a layout of their own (US English is loaded on the streaming PC though only Latin American is set up), and under US the key right of `Ñ` types `'`. `´` and `+` stay BPM.
- A muted mic stays muted until `¿`: pressing down never unmutes anything. Muting, unmuting or moving a mic in OBS by hand moves the shared position with it (the loudest mic decides), so the next press steps from what OBS shows.
- The password is read from OBS's own `%APPDATA%\obs-studio\plugin_config\obs-websocket\config.json` each time `serve.py` connects. It goes only into obs-websocket's login message: it is never printed, logged, sent to the page or written anywhere. `tests/test_obs_mics.py` checks that against a mock obs-websocket server.
- When OBS is closed, its WebSocket server is off or the password is refused, the keys do nothing, the panel's Micrófonos section says which, and `serve.py` keeps retrying every 2 s; nothing else is affected. Connection changes and failed requests print as `[mic-fader]` log lines.

In OBS, once: Tools > WebSocket Server Settings > Enable WebSocket server, with authentication on (any password; nothing has to be copied anywhere for the mic keys). Port 4455 is the default; another port is read from the same file.

Live state is shown only in the window title, never inside the page, because OBS Window Capture records the page content and not the title bar: `Stream Light — EN VIVO` while live, `Stream Light` when not, and `Stream Light — sin conexión` while the page has lost its connection to `serve.py`. The title is visible on the taskbar and in Alt+Tab.

Ctrl and Alt combinations are never relayed, so Ctrl+Backspace and similar keep working in other programs while live.

The panel's Color section adjusts the image like a color-grading panel: the "Todos" chip sets one global brightness, contrast, saturation, hue and temperature for every column, uncolored ones included, and each color chip adds an offset for the columns showing that color (effective value = global + offset, clamped to the slider range). A dot marks a color with an offset; Shift+click edits several colors at once; double click clears a color's offset (on "Todos", resets the global value). Offsets belong to the color slot, not the hex value. Presets saved before this model stored absolute per-color values; on load, `migrateLegacyFilters` in `js/color-filter.js` makes the global value neutral and each color's offset its old value minus neutral, so a loaded preset looks the same as before. Contrast runs 0.5 to 2 and Saturate 0 to 2, both with 1 (unchanged) at the center of the track.

The Efectos section (`js/panel/effect-choice-controls.js`, model in `js/effect-choice.js`) runs one effect at a time on the whole stage, picked from one list: None, ASCII, Rayos X, RGB split, Semitono, Térmica, Posterizado, Contorno neón, Flash, Caleidoscopio (Segmentos, Vueltas/compás, Giro), VHS / CRT. Pressing one turns off the one that was on, pressing it again (or None) turns it off, and the one that is on shows its params. The first seven run in every column, each column with its own color where the effect takes it: every tone, color or tint choice that can take the column's color starts on it (ASCII Color, Contorno neón Color, Rayos X Tinte and Semitono Tono all start on the one choice labeled Color de columna, as do Glow and Texto; `tests/test_effects_registry.mjs` fails when a new choice starts elsewhere and `tests/test_color_mode_labels.mjs` when a label drifts). The last three run once over every column and glow. `8` turns the last chosen effect off and back on with the params it had, and `Shift+8` turns on the next one in list order with its defaults. Reset efectos turns the effect off and forgets the last one, so `8` waits for a new choice.

ASCII picks each cell's glyph from the cell's brightness, its strongest color channel: the column's color multiplies the camera before the effect, and a weighted luma of a red or blue column never passes that color's own luma, which left only the first two or three glyphs. Caracteres picks the ramp, ordered from dark to light: Clásico (` .:-=+*#%@`, the default), Bloques (` ░▒▓█`), Binario (` 01`), Puntos (` ·•●`) or Propios, a field for your own ramp of 2 to 16 distinct characters (a shorter one draws Clásico). Movimiento Quieto keeps the glyphs still; Lluvia drops a falling trail down every cell column, each at its own speed in rows per beat, so it follows the BPM, with a bright head and a fading tail, while the brightness still picks the glyph and lights the image. Defaults: Celda 10, Contraste 1.8, Fondo 1, Color de columna, Clásico, Quieto.

Presets save the effect as `effect`. A preset from before the single list (per-color effects, a Pantalla section) loads one effect: the first found in "Todos", then colors 1 to 5, then Pantalla, taking within each the one that comes first in the list. Espejo H / V is gone: a preset with the old Espejo in its Caleido mode loads Caleidoscopio with the same params, and one in Espejo H or V mode loads with no effect.

The Glow Params section's Avanzado fold has Strength as a slider and Quality (Baja 0.1, Media 0.2, Alta 0.4) and Distance (6, 10, 14 px) as buttons, Media and 10 by default. pixi-filters' GlowFilter compiles both into its shader, so each pick rebuilds the five columns once; a preset with a value from the old sliders loads snapped to the nearest button, a tie going to the higher one.

The panel names a color by its hex, never by its slot: `slotWords` in `js/color-words.js` turns the five current colors into Spanish words from hue and lightness buckets (Blanco, Gris, Negro, Rojo, Salmón, Naranja, Amarillo, Verde, Turquesa, Cian, Celeste, Azul, Púrpura, Magenta, Rosa), adding claro / oscuro (then muy claro / muy oscuro) only when two slots would share a word. The color buttons `1`-`5`, a palette base on `|`, the Colors tag and the Colores section's slot tiles all read these words, so applying a color set or editing a hex renames and recolors them at once. The slot ids in `CONFIG.colorOrder` (YELLOW, BLUE, ...) stay internal.

The panel's Colores section (`js/panel/color-controls.js`) puts the color sets first, as a two-column grid of cards with each set's five colors and its name (the active one outlined in the accent). Under them, "Colores del set" shows the five slot colors as one row of tiles laid out like keys `1`-`5`, each with its key, word and hex; clicking a tile opens the color picker for that slot. Last come the fields to save the current colors as a set and to copy or load a share code. Each key carries the same energy in every built-in set, which is what lets the moods pick keys by position; the energies and the rule for placing a set's colors are in [docs/energias.md](docs/energias.md).

Tests: `node --test tests/*.mjs` (patterns, key grid, syntax, panel math, Movimiento section, camera rotation, liveness and fallback, OBS installer and secrets) and `python -m unittest discover -s tests -v` (the file server, the bridge and the Caps Lock logic, without installing the hook; clip windows, track spans, names, collisions and the clip namer with a fake history, without rekordbox; the mic fader and the clip saver against a mock obs-websocket, without OBS).

### Set up OBS on a new machine

1. Install OBS 33 and the Aitum Vertical plugin (1.6.9 or later, which installs to `C:\ProgramData\obs-studio\plugins\vertical-canvas`), start OBS once, then close it.
2. Clone the repo in the Windows filesystem: `git clone https://github.com/metraton/stream-light-app.git`. A plain copy of the folder works too: nothing at runtime needs Git, Node or a GitHub login.
3. With OBS closed, from PowerShell:

   ```
   powershell.exe -NoProfile -ExecutionPolicy Bypass -File <repo>\obs\install.ps1 [-Variant nvidia|intel] [-ReelDir <folder>]
   ```

   It refuses while OBS runs and first copies `%APPDATA%\obs-studio` to `%APPDATA%\obs-studio.backup-<yyyyMMdd-HHmmss>`. What it then sets is listed under "What the installer sets".
4. Connect the YouTube account in OBS (Settings > Stream > Connect Account). The YouTube chat and YouTube Live Control Panel docks come from that sign-in, not from the installer; the installer only carries their layout.
5. In the Aitum Vertical dock, set the Instagram output's server and key. On a reinstall the existing output keeps them.
6. Turn Desktop Audio off (Settings > Audio > Desktop Audio: Disabled) if OBS created it: the set is captured from rekordbox, and Desktop Audio would add it a second time.
7. Enable the WebSocket server with a password (Tools > WebSocket Server Settings) and enter it in the Stream Health dock's Connection settings (see `monitor/README.md`). The mic keys need the server on but read the password themselves ("OBS microphones" above).

Then create the desktop shortcuts and launch from them, as in "Start" above.

The Browser Source is the `?dual` page (`http://localhost:8080/?dual`, 3000x1920), one browser shared by both canvases: the main "Scene" crops it to the landscape view (crop right 1080, bottom 840, leaving 1920x1080 at 0,0) and the Aitum "Vertical Scene" to the portrait view (crop left 1920, no rotation, scale 1, at 0,0, leaving 1080x1920). It keeps "Shutdown source when not visible" unchecked, so the page never stops. `serve.py` sends `Cache-Control: no-cache` on every file, so after a `git pull` refreshing the source loads the new files. A camera can be held by one consumer at a time, so the Chrome window (`--chrome`) and the Browser Source cannot run together.

### What the installer sets

`obs/install.ps1` merges with `obs/ObsMerge.psm1`: it sets only the keys and objects it owns and leaves the rest as OBS or the user wrote it. Profiles and the collection are found by the name inside them (`[General] Name`, the collection's `name`), because OBS 32 chooses the folder and file names itself (the `stream-light` profile can live in `streamlight\`).

- Two profiles, which differ only in the YouTube video bitrate (`$Profiles` in the script):

  | Profile | Video | Use it when |
  |---------|-------|-------------|
  | `stream-light` | CBR 4500 kbps | the standard; any link |
  | `stream-light-hq` | CBR 8000 kbps | the upload is solid (wired, well above 10 Mbps) |

  Both are 1080p30 with a 2 s keyframe, reconnect every 2 s up to 25 times, dynamic bitrate on, audio at 48 kHz and AAC 320 kbps. `user.ini` keeps the active profile when it is already one of these, otherwise it selects `stream-light`.
- The encoder per graphics card: `nvidia` when `Win32_VideoController` lists an NVIDIA GPU, `intel` otherwise (`-Variant` overrides). The per-GPU files are in `obs/profile/encoders/<variant>/` and `obs/vertical/encoders/<variant>.json`.

  | Variant | Stream | Recording | Vertical stream | Backtrack and vertical recording |
  |---------|--------|-----------|-----------------|----------------------------------|
  | `nvidia` | NVENC H.264 CBR, P5, tune hq, two-pass quarter res | NVENC HEVC, CQP 20 | NVENC H.264 CBR 4500 kbps, no B-frames, lookahead and adaptive quantization off | NVENC HEVC CQVBR, CQ 19, max 40000 kbps, P5, tune hq, two-pass quarter res, lookahead and adaptive quantization on, 2 B-frames |
  | `intel` | QuickSync H.264 CBR | QuickSync, ICQ 20 | QuickSync H.264 CBR 3000 kbps | QuickSync H.264 ICQ 20 |
- Sign-ins are never touched in an existing profile: `service.json`, `[YouTube]`, `[Auth]` and `[Panels] CookieId`. A profile the script creates takes them from an installed signed-in `stream-light` profile, with a copy of that profile's browser cookie folder under a new `CookieId`, so its YouTube docks stay signed in. They are copied between installed profiles only, never into the repo.
- The dock layout in `obs/profile/stream-light/basic.ini` `[YouTube - RTMP] DockState` (YouTube chat and Live Control Panel on the left, Stream Health below them) is applied when the repo layout changed since the last install (`[StreamLight] DockStateHash` in the profile), so a layout you arrange in OBS survives a reinstall.
- The scene collection `stream-light-scenes` (`obs/scenes/stream-light-scenes.json`): repo sources are updated by uuid or name; sources, scene items, hotkeys and transitions you added are kept.
- The Stream Health dock and `RecordWhenStreaming=true` in `user.ini`, and `BrowserHWAccel=false` in `global.ini`: with Browser Source hardware acceleration on (OBS 32.2.2) the stage rendered shifted on the Intel laptop and garbled on the NVIDIA PC.
- Aitum Vertical (`plugin_config\vertical-canvas\config.json`): canvas 1080x1920, the backtrack save hotkey, backtrack 90 s to `-ReelDir` (default `%USERPROFILE%\Videos\reel-raw`) as `Backtrack_<date>_<time>.mp4`, the variant's canvas-level stream encoder, and its own record encoder (`record_advanced_settings`). The vertical recording folder (`record_path`) is yours and is kept. The Instagram output is the one whose server is Instagram's, else the only output; it is never edited, and one named `Instagram` is added only when none exists.

`tests/test_obs_merge.mjs` runs the installer twice on a copy of a laptop-shaped settings folder with fake secrets and checks that keys, sign-ins and the active profile and collection survive with no duplicates, that an existing install and a new one both end with the `?dual` browser and its two crops and the vertical encoders, and that a second run changes nothing in the collection or the Aitum config.

### Audio, vertical and outputs

The set's audio is "Application Audio Capture (BETA)" on rekordbox, matched by executable (`"priority": 2`, "Match title, otherwise find window of same executable"), so it survives rekordbox updates that change the window title or class. It is on track 1 only, at volume 0.86 (about -1.3 dB); Mic/Aux stays in the collection, muted and at 0. The installer rewrites the rekordbox source from the repo, so a fader change made in OBS returns to 0.86 on the next install; Mic/Aux is only created, never rewritten.

The Aitum Vertical canvas is 1080x1920 so reels are recorded at full 1080p, and its "Vertical Scene" shows the same Browser source as the main scene (a reference, not a second browser), cropped to the `?dual` page's portrait view at scale 1 so it fills the canvas exactly. The backtrack keeps the last 90 s; its save hotkey is stored in `save_backtrack_hotkey` as `OBS_KEY_SLASH`, the `/` key on a US layout and `}` on a Latin American one. The older output hotkey `backtrack_hotkeys` is written as null: Aitum 1.6.9 was seen clearing a binding there after a session, and a binding in both keys would save twice per press.

The vertical outputs use two encoders:

- Instagram streams the canvas itself at 1080x1920 with the canvas stream encoder (`stream_encoder_settings`, CBR 4500 kbps on `nvidia`). The Instagram output's own scale and encoder settings are ignored unless the Aitum Multistream plugin is loaded, which this setup does not use; the installer never edits that output.
- The backtrack and the vertical recording share their own encoder (`record_advanced_settings`, `record_encoder`, `record_encoder_settings`), tuned for clips rather than for a live link. On `nvidia` it is HEVC CQVBR at CQ 19 with a 40000 kbps ceiling: one step finer than the main recording's CQP 20, which measured 13 to 37 Mbps on the stage, so most clips stay under the ceiling instead of being shaped by it, at roughly 150 to 450 MB per 90 s clip. With its own encoder Aitum no longer starts and stops the main Replay Buffer to borrow one, writes `file_format` (`mp4`) instead of falling back to mkv, and names files after `filename_formatting`, which the installer sets to `Backtrack_%CCYY-%MM-%DD_%hh-%mm-%ss` so the clip namer still finds the backtrack clips. Vertical recordings take the same name pattern in their own folder.

The main OBS Replay Buffer stays on, 20 s and 512 MB (`RecRB`, `RecRBTime`, `RecRBSize` in the common `basic.ini`, asserted by `tests/test_obs_secrets.mjs`), for the main `Replay_` clips. The installer only turns `RecRB` on; the length and size you set are kept.

Recording starts with the stream ("Automatically record when streaming" is on), and that is safe on OBS 32.2.2: 9 stream starts with recording alongside ran without a crash. The one crash, on 2026-10-14, was on the video thread (exception `c0000005` in `default_raw_video_callback`, `obs.dll`) and came while the Replay Buffer was starting and stopping in the same moment as the stream and the recording. So start the Instagram output and the backtrack first, wait a few seconds until the Replay Buffer has settled, then Start Streaming.

No secret lives in the repo: `obs/profile/stream-light/service.example.json` has an empty `key`, `.gitignore` excludes `obs/profile/*/service.json`, and `tests/test_obs_secrets.mjs` fails when any file under `obs/` holds a stream key or server field, or a YouTube section with anything but `DockState`.

### Stream health monitor dock

`monitor/` is a separate page that runs as an OBS custom dock (the installer adds it as `Stream Health`), reading obs-websocket on port 4455 with a password. `monitor/README.md` gives the current `<BUILD>` value, the steps and what the dock shows.

## Structure

```
index.html          page shell, the no-camera notice and the clip notice
panel.css           control panel styles: spacing, type, color and size tokens, then the button, slider and field components
start-stream-light.ps1 what the two desktop shortcuts run, and the script that creates them; UTF-8 with BOM, or Windows PowerShell garbles its accents
vendor/             PixiJS 8.24.0, pixi-filters 6.1.5 and Fredoka 600 with their licenses, so the page needs no internet; the version is in each library's file name
serve.py            file server + keyboard hook (Caps Lock live mode) + /events and /bound bridge + /mic and /clip endpoints, one process
clip_naming.py      the clip namer serve.py starts: clip folders, play-history read, track spans, which two tracks, names, clip events for the page
obs_mics.py         the mic fader serve.py starts: obs-websocket client, which inputs are mics, fade steps, Máximo, mute at the bottom
obs_clips.py        the clip saver behind /clip: Aitum backtrack status and save, the main Replay Buffer, one connection per save
requirements.txt    pyrekordbox, needed only for clip naming
js/main.js          entry point: one page at a time (Web Lock), then starts the app with no click
js/camera-rotation.js camera rotation rules for key 0 and the Cámaras section: order, on/off, liveness, startup preference, unplugged cameras, saved order
js/camera-framing.js each camera's kept Encuadre and Cámara ⟳ turn: slider ranges, validation, storage, factory fallback
js/camera-liveness.js the live / not-live verdict on camera samples: black, frozen, placeholder card
js/app.js           StreamLightApp: wires engines, panel, shortcuts and the live bridge
js/shortcuts.js     resolveShortcut, the single key map, and the keydown listener
js/live-bridge.js   page side of live mode: reports bound keys, runs relayed keys, sets the window title, receives the mic state
js/mic-control.js   page side of the mic keys: posts steps and Máximo to serve.py, status and level texts
js/clip-control.js  page side of the clip key: posts /clip, the notice texts for each answer and clip event, the notice timer
js/panel/mic-controls.js the Micrófonos section: link status, one row per mic with meter, level and editable Máximo
js/glow-map.js      glow quick keys shared by shortcuts and the panel
js/mood-map.js      the base state and the moods, shared by the app, shortcuts and the panel
js/base-color.js    the | base of unlit columns: cycle, preset restore and the look of every column of a frame
js/color-filter.js  Color panel model: global filter + per-color offsets, effective values, old-preset migration
js/overlay-text.js  text overlay model: settings and their preset restore, saved phrases, fade, beat pulse, seeded flicker
js/overlay.js       text overlay rendering: double-outline phrase and glow above the screen layer, one per view
js/stage-views.js   the stage size and view rects for the plain and ?dual pages, the rects OBS crops
js/panel/           control panel sections, the shared slider (slider.js) and the saved panel width (panel-width.js)
monitor/            OBS custom dock: stream health of the main and Aitum outputs, with its own README
obs/                OBS profiles (common + per-GPU encoder variants), scene collection, Aitum Vertical template, install.ps1 and its merge rules ObsMerge.psm1, with keys and tokens removed
js/*.js             rendering engines: columns, effects, glow, color sequencer, camera
tests/test_serve.py    tests for the file server, the bridge and the Caps Lock live-mode logic
tests/test_obs_mics.py tests for the fade steps and timing, Máximo capture, mute at the bottom, reversal, the hook's ' and ¿ on the Latin American layout (skipped without it), and a mock obs-websocket: login, only mic inputs faded, password never logged or served
tests/test_mic_keys.mjs tests for the ' and ¿ keys, + and ´ still BPM, the /mic posts and the Micrófonos section
tests/test_clip_naming.py tests for clip windows, track spans, the reel name, collisions, the namer on a fake history and its clip events
tests/test_obs_clips.py tests for the clip saver and /clip: the Aitum vendor requests, every failure status, busy, reconnect after a lost link, a mock obs-websocket
tests/test_clip_key.mjs tests for the / key on both layouts, the /clip post and the clip notices
tests/visual/clip-notice.mjs headless Chrome check of the clip notice on `?dual` (outside both OBS crops) and the plain page, against a stand-in /clip, run by hand: `node tests/visual/clip-notice.mjs <folder>`
tests/test_patterns.mjs tests for the color patterns, the key grid and JS syntax
tests/test_tempo.mjs tests for the downbeat on a color press, the shared beat grid, mood BPM and the BPM keys and bounds
tests/test_golpe.mjs tests for the per-layer golpes: each layer at its own, moods and Escape, what one golpe plays per effect, old rates ignored, the panel rows
tests/test_color_filter.mjs tests for the Color panel math and the old-preset migration
tests/test_panel_controls.mjs tests for the panel width (clamp, saved width, reset), slider steps, the narrowed ranges and the Encuadre toggle, modes and greyed pans
tests/test_text_overlay.mjs tests for the text overlay's phrases, preset restore, fade, flicker and key 9
tests/test_moods.mjs tests that each mood leaves its full scene: colors, pattern, movement, glow, the three golpes and the movement and glow easings
tests/test_vertical_view.mjs tests for the ?dual page: view rects, stripe order, the image covering the stripes, framing limits, Rotación (cover, pans, presets, each view turned alone), turned movements
tests/visual/vertical-rotation.mjs headless Chrome check of `?dual`: landscape Repetida at factory, the vertical view at each Rotación angle, landscape Una imagen at 90° and 270°, each view turned alone (own server, screenshots in the folder given), run by hand: `node tests/visual/vertical-rotation.mjs <folder>`
tests/visual/camera-framing.mjs headless Chrome check of `?dual` with two fake cameras: each keeps its own Rotación and mode across key 0 and a reload, run by hand: `node tests/visual/camera-framing.mjs <folder>`
tests/test_camera_framing.mjs tests for each camera's kept framing and turn: clamps, storage, unreadable data, factory fallback
tests/test_defaults.mjs tests that startup, Reset to Defaults, Original and old presets share the tuned base
tests/test_base_color.mjs tests for the | base: cycle order and skipped colors, Shift+|, Escape, moods, presets, the -1 look
tests/test_camera_rotation.mjs tests for the camera rotation: order, disabled cameras, liveness, startup preference, rejoin, unplug and plug, saved order, key 0
tests/test_camera_liveness.mjs tests for the liveness verdict on synthetic frames: black, frozen card, jittered card, dark rooms, lit scenes
tests/test_camera_fallback.mjs tests that virtual cameras join disabled, that only a live camera takes the stage, that a frozen stage camera hands off and a revived one rejoins, and the Cámaras list
tests/visual/camera-liveness.mjs headless Chrome check of liveness with the fake camera and a simulated Iriun card (own server, screenshots in the folder given): `node tests/visual/camera-liveness.mjs <folder>`
tests/helpers/frames.mjs synthetic 128x72 camera samples for the liveness tests
tests/test_movement_panel.mjs tests for the Movimiento section: its keys, intensity with nothing playing, the tweak dot, Reset, presets retuning the movement on stage
tests/test_offline.mjs fails if a page, a stylesheet or a module loads anything that is not a file of the repo
tests/visual/offline.mjs headless Chrome check with every other host blocked: `?dual`, the plain page and the dock load, render and request nothing remote, run by hand: `node tests/visual/offline.mjs <folder>`
tests/visual/launcher.mjs the shortcuts' script against the real serve.py and a stand-in OBS: nothing running, app or OBS already open, port taken, two double clicks, run by hand with both closed: `node tests/visual/launcher.mjs`
tests/test_obs_secrets.mjs fails if a file under obs/ carries a stream key, server or YouTube token, or turns the Replay Buffer off
tests/test_obs_merge.mjs runs the merge rules and the real installer on tests/fixtures/obs/ (fake secrets) and checks what it keeps and updates
```

## Ownership

Personal project of Jorge Aguilar. No license granted.
