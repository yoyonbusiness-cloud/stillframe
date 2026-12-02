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

Stillframe takes screenshots of videos without subtitles, player controls, or the cursor. It first tries to capture the video directly. If that is blocked, it hides overlays and captures the player area instead. Everything runs in your browser.

## Features

- **Take a screenshot (`Alt+Shift+S`)**: Save as PNG or JPG. When direct capture is blocked, Stillframe captures the player area instead.
- **Embedded players**: Stillframe can hide overlays inside many embedded players too.
- **Show or hide subtitles (`Alt+Shift+H`)**: Toggle subtitles without changing your setting when you take a screenshot.
- **Hide overlays on a site**: Choose **Pick an overlay**, then click a watermark, logo, or subtitle to hide it on that site.
- **Trim black bars**: Optional edge scan that crops uniform letterbox or pillarbox bars before saving.
- **Take 3 screenshots**: Choose the one you want to keep, or save all three.
- **Review before saving**: Preview a single screenshot and save it or take another.
- **Light and dark themes**: Pick the look that suits you.
- **Save a copy with subtitles**: Keep a clean screenshot and a subtitled version together.
- **Filename tokens**: Build templates with `{title}`, `{pos}`, `{date}`, `{time}`, `{ts}`, and `{n}`.

## Shortcuts & Tokens

| Shortcut / Token | What it does | Example |
| :--- | :--- | :--- |
| `Alt+Shift+S` | Take a screenshot | `stillframe-20261201-194820.png` |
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
