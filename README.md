# Stillframe

Stillframe is a Chrome extension for screenshots of video players and webpages. It can hide subtitles, player controls, and the cursor before capture. Screenshots, clips, and text recognition stay on your device.

## Clean, high-quality screenshots from shows, movies, and anime

Hide subtitles, player controls, cursors, and watermarks before capturing a frame. Screenshots, short clips, and text recognition stay on your device.

[![Stillframe preview in dark and light themes](assets/stillframe-showcase-preview.gif)](assets/stillframe-showcase-preview.gif)

## What it does

### Capture a frame

Take a screenshot of the current tab, drag over an area, capture a full page, or choose a browser window. Smart selection targets the largest visible HTML5 video, or the current tab if none is detected. Stillframe tries a visible-player screenshot and a video-frame fallback; site restrictions or DRM may still make the result black or unavailable.

### Remove overlays

Hide subtitles, player controls, and the cursor for a capture. Use **Pick an overlay**, hover to highlight a caption, logo, or watermark, then click it. Stillframe remembers the selection for that site and hides it on later captures; press Esc to cancel. You can also keep both a clean and subtitled copy.

### Review and edit

Preview a screenshot before saving it. The editor can recognize English text locally, add arrows, shapes, labels, and highlights, or blur and redact areas. After OCR, use **Blur this detected line** or **Blur word** on detections; **Copy** copies a word and **Copy all text** copies the full result. Nothing is redacted automatically. Redaction is manual; check the result before sharing.

### Save a short clip

Background clip buffering is off by default. Opt in from Clip mode to start recording the detected HTML5 video while it plays. Stillframe keeps recent video and available audio segments temporarily in this device's memory (up to 64 MB) for the selected clip length. Nothing is uploaded or written to disk unless you choose to save the clip; pausing the video, turning buffering off, or closing the tab clears the buffer.

With buffering enabled, save the previous clip. You can also record the next clip; that recording starts only when you request it. Protected streams and browser restrictions can prevent capture.

## Privacy and permissions

Stillframe requests access to all websites. Its content script runs in matching pages and frames to find HTML5 video and overlay elements, including when you are not capturing. These checks happen on-device. Stillframe does not send page contents, screenshots, clips, or OCR text to its servers.

Background clip buffering is off by default. When enabled, recent video and available audio stay temporarily in this device's memory. Screenshots, clips, and OCR results stay on-device; saving uses Chrome's Downloads permission, and copying uses clipboard access.

Stillframe stores preferences and per-site overlay selectors using Chrome Sync, so Chrome may sync them across signed-in devices. A small amount of temporary capture state and the filename counter use local extension storage.

| Permission | Why it is needed |
| --- | --- |
| Access to all websites | Find videos and overlays across pages and frames |
| `activeTab`, `scripting` | Inspect the active tab and carry out capture actions |
| `downloads` | Save screenshots and clips when requested |
| `clipboardWrite` | Copy an image or text when requested |
| `storage` | Save preferences, site rules, and temporary state |

## Shortcuts

| Shortcut | Action |
| --- | --- |
| `Alt+Shift+S` | Take a screenshot |
| `Alt+Shift+H` | Toggle subtitles |
| `Alt+Shift+C` | Save the buffered video clip |
| `Alt+Shift+R` | Record the next video clip |
| `Ctrl+Z` / `Ctrl+Y` | Undo / redo in the image editor |

Change extension shortcuts at `chrome://extensions/shortcuts`.

## Install

Download the latest ZIP from [Releases](https://github.com/yoyonbusiness-cloud/stillframe/releases), unzip it, then load the folder from `chrome://extensions` with Developer mode enabled.

To work from source, clone the repository and enter its folder:

```sh
git clone https://github.com/yoyonbusiness-cloud/stillframe.git
cd stillframe
```

The release ZIP includes the npm metadata and build scripts. To rebuild from either a source checkout or an extracted ZIP, run:

```sh
npm ci
npm run prepare:assets
npm run package
```

Choose **Load unpacked** in `chrome://extensions` and select the project folder.

## Notes

Full-page capture scrolls and stitches the page. Output size depends on Chrome's capture resolution. Whole-window capture opens a small Stillframe helper first; click **Open Chrome picker**, then select the browser window showing your page.

Text recognition currently includes an English OCR model. It can miss or misread text. Protected video may appear black or fail to capture; Stillframe does not bypass DRM.

Stillframe supports Chrome 119+, Edge, Brave, and Arc. Player selectors include Netflix, YouTube, Crunchyroll, Disney+, Prime Video, Max, Apple TV+, Hulu, JW Player, Plyr, Video.js, ArtPlayer, DPlayer, and standard HTML5 video.

## Support

If you found it helpful and feel like supporting it, you can [support development on PayPal](https://paypal.me/FlyingKeyboard).

## License

[MIT](LICENSE)
