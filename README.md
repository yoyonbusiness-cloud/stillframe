# Stillframe

Stillframe is a Chrome extension for taking clean screenshots of video players and webpages. It can hide subtitles, player controls, and the cursor. Screenshots, clips, and text recognition stay on your device.

## Features

- Capture a selected area, the visible tab, a full webpage, or a browser window.
- Hide subtitles, player controls, and the cursor before capture.
- Save PNG or JPG screenshots, take a three-shot burst, or keep a clean and subtitled copy.
- Preview a screenshot, recognize text, add annotations, and blur or redact details.
- Save the last five seconds of an HTML5 video or record the next five seconds.
- Choose where files are saved and customize filenames with `{title}`, `{pos}`, `{date}`, `{time}`, `{ts}`, and `{n}`.
- Use light or dark theme.

## Shortcuts

| Shortcut | Action |
| --- | --- |
| `Alt+Shift+S` | Take a screenshot |
| `Alt+Shift+H` | Toggle subtitles |
| `Alt+Shift+C` | Save the last five seconds of video |
| `Alt+Shift+R` | Record the next five seconds |
| `Ctrl+Z` / `Ctrl+Y` | Undo / redo in the image editor |

Change extension shortcuts at `chrome://extensions/shortcuts`.

## Install

Download the latest ZIP from [Releases](https://github.com/yoyonbusiness-cloud/stillframe/releases), unzip it, then load the folder from `chrome://extensions` with Developer mode enabled.

To run from source:

```sh
git clone https://github.com/yoyonbusiness-cloud/stillframe.git
cd stillframe
npm ci
npm run prepare:assets
```

Choose **Load unpacked** in `chrome://extensions` and select the project folder. Run `npm run package` to build a ZIP in `dist/`.

## Notes

Video clips include the HTML5 video stream and available audio, not page content or player controls. Capture depends on browser support; protected or restricted video may fail or appear black. Stillframe does not bypass DRM.

Full-page capture scrolls and stitches the page. Output size is limited by Chrome's capture resolution. On some sites, direct video capture is blocked and Stillframe falls back to capturing the visible player.

Text recognition uses a packaged English OCR model and runs locally. OCR can miss or misread information; check the image yourself before sharing it. Redactions are manual.

The extension supports Chrome 119+, Edge, Brave, and Arc. Player selectors include Netflix, YouTube, Crunchyroll, Disney+, Prime Video, Max, Apple TV+, Hulu, JW Player, Plyr, Video.js, ArtPlayer, DPlayer, and standard HTML5 video.

## License

[MIT](LICENSE)
