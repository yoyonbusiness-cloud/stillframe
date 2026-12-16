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

Stillframe takes screenshots of webpages and video players, with options to hide subtitles, player controls, and the cursor. For video clips, it can also save the last five seconds of a playing HTML5 video. Screenshots of pages capture the visible tab area; video screenshots use direct capture when possible and hide overlays before falling back to the player area. Clips and image editing stay in your browser; Stillframe does not upload media.

## Features

- **Take a screenshot (`Alt+Shift+S`)**: Save the visible page or video player as PNG or JPG. Screenshot overlay settings still apply; for video, Stillframe captures the player area if direct capture is blocked.
- **Screenshot area**: Choose a custom area by dragging on the page, the visible tab, a stitched full webpage (including large in-page scroll panels), or the whole browser window. Press Esc to cancel area selection. Whole-window capture opens Chrome's screen-sharing picker; select the Chrome window showing your page, not Stillframe's helper window.
- **Save last 5 seconds (`Alt+Shift+C`)**: Stillframe buffers short, independently recorded video segments in memory, then decodes and re-encodes the recent five-second window as one playable clip. The rolling buffer is limited to 64 MiB and five seconds plus one short segment; recording or export errors are reported rather than saving incomplete footage.
- **Record next 5 seconds (`Alt+Shift+R`)**: Record and finalize the next five seconds. When **Hide subtitles** is enabled, native subtitle tracks are hidden during this short recording and restored afterward.
- **Embedded players**: Stillframe can hide overlays inside many embedded players too.
- **Show or hide subtitles (`Alt+Shift+H`)**: Toggle subtitles without changing your setting when you take a screenshot.
- **Hide overlays on a site**: Choose **Pick an overlay**, then click a watermark, logo, or subtitle to hide it on that site.
- **Trim black bars**: Optional edge scan that crops uniform letterbox or pillarbox bars before saving.
- **Take 3 screenshots**: Choose the one you want to keep, or save all three.
- **Review before saving**: Preview a single screenshot and save it or take another.
- **Recognize text, annotate, and redact**: In screenshot review, run bundled English OCR locally; text is arranged by paragraph and screen position for easier review and copying. Copy all recognized text or copy individual words. Review line-level suggestions or blur individual words; OCR never redacts automatically. Choose from clearly highlighted tools for arrows, boxes, ellipses, highlights, labels, numbered steps, adjustable blur, or solid redaction; drag tools preview their result before you release. Undo and redo edits with `Ctrl+Z` and `Ctrl+Y` (`Ctrl+Shift+Z` also redoes); press `B`, `R`, `A`, `O`, `E`, `H`, `T`, or `N` to select tools. Shortcuts are ignored while typing in text fields.
- **Choose a save location**: Enable **Ask where to save** to choose a folder for each screenshot or clip using Chrome's save dialog.
- **Light and dark themes**: Pick the look that suits you.
- **Save a copy with subtitles**: Keep a clean screenshot and a subtitled version together.
- **Filename tokens**: Build templates with `{title}`, `{pos}`, `{date}`, `{time}`, `{ts}`, and `{n}`.

Clip length is fixed at five seconds in this MVP; the stored `clipDuration` setting defaults to `5` for future options.

Clips contain the HTML5 video stream and available audio when browser support permits; player controls, webpage overlays, and surrounding page content are not recorded. Stillframe retains standalone encoded segments rather than concatenating fragments, and only reports a successful export after checking that the generated clip has a finite duration and can decode a video frame. Clipping requires `captureStream()` and `MediaRecorder`; protected/DRM or otherwise restricted streams, browser tab restrictions, and cross-origin policies may prevent capture. Stillframe does not bypass those restrictions. The rolling buffer stays on-device and is cleared when the page closes; clipping is not guaranteed for every player.

OCR uses a packaged Tesseract.js English model and runs entirely on-device. The OCR engine and model are included for offline operation, with their license notices in `THIRD_PARTY_NOTICES.txt`. Screenshots and recognized text are not sent to a server. OCR is not a reliable detector of names, addresses, or all other sensitive information; always inspect the image and apply redactions manually.

## Shortcuts & Tokens

| Shortcut / Token | What it does | Example |
| :--- | :--- | :--- |
| `Alt+Shift+S` | Take a screenshot | `stillframe-20261201-194820.png` |
| `Alt+Shift+H` | Toggle subtitles | `none` |
| `Alt+Shift+C` | Save the last five seconds of video | WebM or supported fallback |
| `Alt+Shift+R` | Record and save the next five seconds | Subtitles may be hidden during recording |
| `Ctrl+Z` / `Ctrl+Y` | Undo / redo an editor change | `Ctrl+Shift+Z` also redoes |
| `B` / `R` / `A` | Select Blur / Redact / Arrow in the editor | Only when not typing in a field |
| `O` / `E` / `H` / `T` / `N` | Select Box / Ellipse / Highlight / Text / Step | Only when not typing in a field |
| `{title}` | Cleaned tab title | `Frieren-Ep-08` |
| `{pos}` | Video playback time | `14m22s` or `1h04m12s` |
| `{date}` / `{time}` | Local date / time | `20261201` / `194820` |
| `{ts}` / `{n}` | Unix ms / counter | `1796143700000` / `1` |

You can change the keyboard shortcuts at `chrome://extensions/shortcuts`.

## Install

### Release ZIP
1. Download `stillframe-v1.1.0.zip` from [Releases](https://github.com/yoyonbusiness-cloud/stillframe/releases) and unzip it.
2. Open `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and select the unzipped folder.

### From source
```sh
git clone https://github.com/yoyonbusiness-cloud/stillframe.git
cd stillframe
npm ci
npm run prepare:assets
```
Load the cloned folder via **Load unpacked** in `chrome://extensions` (Chrome 119+, Edge, Brave, or Arc). `npm run package` prepares the offline OCR assets and builds the release ZIP.

## Supported Players

Includes selectors for Netflix, YouTube, Crunchyroll, Disney+, Prime Video, Max, Apple TV+, Hulu, JW Player / Megacloud, Plyr, Video.js, ArtPlayer, DPlayer, and standard HTML5 `<video>` / `::cue` captions.

**Note on DRM and capture resolution:** Everything runs locally in the browser; screenshots and clips are saved to Downloads (screenshots may optionally go to your clipboard). PNG screenshots are lossless, and JPG defaults to 100% quality. Page captures preserve Chrome's captured pixel dimensions without rescaling; their maximum resolution is therefore limited by Chrome's screen capture output and display scale. Full-page mode stitches those native-resolution captures while scrolling. On setups where hardware DRM (such as Widevine L1) is active, Chrome's compositor may output black frames, and protected streams may not be recordable at all. On sites that block direct `<video>` canvas reads, the screenshot `captureVisibleTab` fallback captures at on-screen player size, so fullscreen gives the sharpest result there. This fallback does not make protected video clipping reliable.

## Development

Run tests (Node 20+):

```sh
npm test
```

The browser test uses Chrome and verifies a synthetic recent-window recording, decodable frames, audio retention, and offline OCR. It skips if Chrome or prepared local assets are unavailable. To run it directly, use `npm run prepare:assets` first.

Build a release ZIP in `dist/` (includes the offline OCR engine and model):

```sh
npm run package
```

## Files

```text
manifest.json         MV3 extension manifest
shared.js             Settings, filename, recording, and black-bar crop helpers
rolling-clip.js       Bounded segment buffer and validated clip reconstruction
background.js         Service worker for frame coordination and downloads
content.js            Video lookup, rolling clip buffer, iframe bridge, and overlays
popup.html/.css/.js   Extension popup UI
image-editor.html/.css/.js Local OCR, selectable text, and manual image redaction
scripts/prepare-assets.mjs Stages offline OCR engine, English model, and notices
icons/                Extension icons (16, 32, 48, 128)
tests/                Node unit and manifest tests
scripts/package.mjs   Release ZIP packager
docs/                 Static demo page (optional GitHub Pages /docs)
```

## License

[MIT](LICENSE)
