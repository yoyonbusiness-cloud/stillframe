# Stillframe

Stillframe is a Chrome extension for screenshots of video players and webpages. It can hide subtitles, player controls, and the cursor before capture. Screenshots, clips, and text recognition stay on your device.

## Clean, high-quality screenshots from shows, movies, and anime

Hide subtitles, player controls, cursors, and watermarks before capturing a frame. Screenshots, short clips, and text recognition stay on your device.

[![Stillframe preview in dark and light themes](assets/stillframe-showcase-preview.gif)](assets/stillframe-showcase-preview.gif)

## What it does

### Capture a frame

Take a screenshot of the current tab, drag over an area, capture a full page, or choose a browser window. For video, Stillframe tries to capture the video directly; if the site blocks that, it falls back to the visible player.

### Remove overlays

Hide subtitles, player controls, and the cursor for a capture. Use **Pick an overlay** to hide a watermark, logo, or subtitle area on a site. You can also keep both a clean and subtitled copy.

### Review and edit

Preview a screenshot before saving it. The editor can recognize English text locally, add arrows, shapes, labels, and highlights, or blur and redact areas. Redaction is manual; check the result before sharing.

### Save a short clip

Save the last five seconds of an HTML5 video, or record the next five seconds. Clips include available video and audio, not the player controls or webpage. Protected streams and browser restrictions can prevent capture.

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
