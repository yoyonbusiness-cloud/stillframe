<p align="left">
  <img src="icons/icon48.png" width="36" height="36" align="left" alt="Stillframe icon" />
  <strong>Stillframe</strong><br />
  Chrome extension for saving clean screenshots of video players without subtitles, controls, or the mouse cursor.
</p>

<br />

<p align="center">
  <img src="assets/demo-compare.png" alt="Stillframe raw player vs clean capture comparison" width="76%" />
  &nbsp;&nbsp;
  <img src="assets/popup.png" alt="Stillframe popup UI" width="21%" />
</p>

---

Most screenshot extensions either leave HTML subtitles in the frame or break when the player lives inside a cross-origin iframe. Stillframe tries a direct `<video>` canvas capture first (at native video resolution), and when CORS or DRM blocks readback, it hides captions, player bars, and the cursor across every frame on the page before cropping the tab.

## Features

- **Clean capture (`Alt+Shift+S`)**: Grabs the `<video>` frame directly as a lossless PNG (or adjustable JPG) when allowed, or falls back to `captureVisibleTab` cropped to the video bounds.
- **Cross-origin & Shadow DOM iframes**: Prepares overlay hiding across all frames (`allFrames: true`) and passes frame offsets up to the top window via `postMessage` so embedded players line up properly.
- **Quick subtitle toggle (`Alt+Shift+H`)**: Hides or brings back subtitles on demand without breaking restoration after a capture.
- **Per-site overlay picker (`+ Pick overlay`)**: Click any watermark, logo, or custom subtitle element on the page to hide it automatically on that hostname.
- **Trim black bars**: Optional edge scan that crops uniform letterbox or pillarbox bars before saving.
- **3-shot burst picker**: Captures 3 frames 240 ms apart and opens a bottom strip so you can pick one frame (or save all 3) instead of filling Downloads.
- **Save subtitled pair**: Optional mode that saves a subtitled copy (`-subs`) right alongside the clean shot.
- **Filename tokens**: Build templates with `{title}`, `{pos}`, `{date}`, `{time}`, `{ts}`, and `{n}`.

## Shortcuts & Tokens

| Shortcut / Token | What it does | Example |
| :--- | :--- | :--- |
| `Alt+Shift+S` | Capture clean frame | `stillframe-20261201-194820.png` |
| `Alt+Shift+H` | Toggle subtitles | `none` |
| `{title}` | Cleaned tab title | `Frieren-Ep-08` |
| `{pos}` | Video playback time | `14m22s` or `1h04m12s` |
| `{date}` / `{time}` | Local date / time | `20261201` / `194820` |
| `{ts}` / `{n}` | Unix ms / counter | `1796143700000` / `1` |

You can change the keyboard shortcuts at `chrome://extensions/shortcuts`.

## Install

### Release ZIP
1. Download `stillframe-v1.0.1.zip` from [Releases](https://github.com/yoyonbusiness-cloud/stillframe/releases) and unzip it.
2. Open `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and select the unzipped folder.

### From source
```sh
git clone https://github.com/yoyonbusiness-cloud/stillframe.git
```
Load the cloned folder via **Load unpacked** in `chrome://extensions` (Chrome 119+, Edge, Brave, or Arc).

## Supported Players

Includes selectors for Netflix, YouTube, Crunchyroll, Disney+, Prime Video, Max, Apple TV+, Hulu, JW Player / Megacloud, Plyr, Video.js, ArtPlayer, DPlayer, and standard HTML5 `<video>` / `::cue` captions.

**Note on DRM and fallback resolution:** Everything runs locally in the browser; captures only go to Downloads (and optionally your clipboard). On setups where hardware DRM (such as Widevine L1) is active, Chrome's compositor may still output black frames. On sites that block direct `<video>` canvas reads, the `captureVisibleTab` fallback captures at on-screen player size, so fullscreen gives the sharpest result there.

## Development

Run tests (Node 20+):

```sh
node --test tests/stillframe.test.mjs
```

Build a release ZIP in `dist/`:

```sh
node scripts/package.mjs
```

## Files

```text
manifest.json         MV3 extension manifest
shared.js             Filename, timestamp, and black-bar crop helpers
background.js         Service worker for frame coordination and downloads
content.js            Video lookup, iframe bridge, picker, and burst strip
popup.html/.css/.js   Extension popup UI
icons/                Extension icons (16, 32, 48, 128)
tests/                Node unit and manifest tests
scripts/package.mjs   Release ZIP packager
docs/                 Static demo page (optional GitHub Pages /docs)
```

## License

[MIT](LICENSE)
