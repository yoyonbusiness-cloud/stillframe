<p align="left">
  <img src="icons/icon48.png" width="36" height="36" align="left" alt="Stillframe icon" />
  <strong>Stillframe</strong><br />
  One shortcut to save a clean frame from what you're watching — no subtitles, no player controls, no cursor.
</p>

<br />

<p align="center">
  <img src="assets/demo-compare.png" alt="Stillframe raw player vs clean capture comparison" width="76%" />
  &nbsp;&nbsp;
  <img src="assets/popup.png" alt="Stillframe popup UI" width="21%" />
</p>

---

Most video screenshot extensions break as soon as subtitles live in a separate DOM layer or the player is nested inside a cross-origin `iframe` embed. Stillframe handles both, and adds quality-of-life tools so captures are ready to use without manual editing.

## Features

- **Clean frame capture (`Alt+Shift+S`)**: Grabs the `<video>` element directly to a canvas at native stream resolution (`videoWidth × videoHeight`, lossless PNG by default). When CORS or DRM taints the canvas, it falls back to `captureVisibleTab` cropped to the exact video bounds.
- **Cross-origin & Shadow DOM iframe bridge**: Prepares overlay hiding across every frame (`allFrames: true`), finds the active video frame, and computes viewport coordinates up the parent frame chain via `postMessage`.
- **Quick subtitle toggle (`Alt+Shift+H`)**: Hides and restores subtitles independently without interfering with capture-time restoration.
- **Per-site overlay picker (`+ Pick overlay`)**: Click any stubborn channel watermark, corner badge, or non-standard caption element on a page to hide it automatically on that hostname.
- **Auto-trim black bars**: Scans captured frames for uniform letterbox/pillarbox edges and crops them before saving.
- **3-shot burst picker**: Takes 3 frames `240 ms` apart and opens a compact bottom strip to pick the sharpest shot (or save all 3) instead of dumping extra files into Downloads.
- **Clean + subtitled pair**: Optionally saves both the clean capture and a subtitled reference frame (`-subs`).
- **Smart filename tokens**: Format filenames with `{title}` (cleaned tab title), `{pos}` (video timestamp like `14m22s`), `{date}`, `{time}`, `{ts}`, and `{n}`.

## Shortcuts & Tokens

| Shortcut / Token | Action / Output | Example |
| :--- | :--- | :--- |
| `Alt+Shift+S` | Capture clean frame | `stillframe-20261201-194820.png` |
| `Alt+Shift+H` | Toggle subtitles on/off | — |
| `{title}` | Sanitized page title | `Frieren-Ep-08` |
| `{pos}` | Current playback position | `14m22s` or `1h04m12s` |
| `{date}` / `{time}` | Local date / time | `20261201` / `194820` |
| `{ts}` / `{n}` | Unix ms / running counter | `1796143700000` / `1` |

Shortcuts can be changed anytime at `chrome://extensions/shortcuts`.

## Install

### Option A — Release ZIP (recommended)
1. Download `stillframe-v1.0.1.zip` from [Releases](https://github.com/yoyonbusiness-cloud/stillframe/releases) and unzip it.
2. Open `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and select the unzipped folder.

### Option B — From source
```sh
git clone https://github.com/yoyonbusiness-cloud/stillframe.git
```
Then load the repository folder via **Load unpacked** in `chrome://extensions` (Chrome 119+, Edge, Brave, or Arc).

## Supported Players

Tested selectors for **Netflix**, **YouTube**, **Crunchyroll**, **Disney+**, **Prime Video**, **Max**, **Apple TV+**, **Hulu**, **JW Player / Megacloud**, **Plyr**, **Video.js**, **ArtPlayer**, **DPlayer**, and generic HTML5 `<video>` players (including `<video::cue>` tracks).

> **Note on DRM & fallback resolution:** Everything runs locally in your browser (captures only go to Downloads and optionally your clipboard). On browser/OS setups that enforce hardware DRM protection (such as Widevine L1), protected video surfaces may still capture black due to browser restrictions. On sites that block direct canvas readback, Stillframe falls back to visible-tab cropping—for maximum resolution on those sites, view the video in fullscreen.

## Development

Run the dependency-free test suite (requires Node.js 20+):

```sh
node --test tests/stillframe.test.mjs
```

Build a clean extension ZIP into `dist/`:

```sh
node scripts/package.mjs
```

## Project Structure

```text
├── manifest.json         # Manifest V3 extension config
├── shared.js             # Filename token, timestamp, and black-bar crop helpers
├── background.js         # Service worker: frame coordination & downloads
├── content.js            # Video lookup, iframe offset bridge, picker & burst UI
├── popup.html / .css / .js
├── icons/                # Extension icons (16, 32, 48, 128)
├── tests/                # Node unit & manifest contract tests
├── scripts/package.mjs   # Release ZIP packager
└── docs/                 # Optional static demo page (GitHub Pages /docs)
```

## License

[MIT](LICENSE)
