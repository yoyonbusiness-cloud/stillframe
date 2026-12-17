((root, factory) => {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  root.StillframeShared = api;
})(typeof globalThis !== "undefined" ? globalThis : this, () => {
  "use strict";

  const DEFAULTS = {
    hideSubs: true,
    hideUI: true,
    hideCursor: true,
    flash: true,
    clipboard: false,
    chooseLocation: false,
    burst: false,
    trimBars: false,
    dualShot: false,
    reviewCapture: false,
    theme: "dark",
    format: "png",
    quality: 1,
    filename: "stillframe-{date}-{time}",
    clipDuration: 5,
    clipBufferEnabled: false,
    captureScope: "auto",
    siteRules: {},
  };

  const MIN_CLIP_DURATION = 1;
  const MAX_CLIP_DURATION = 60;
  const CAPTURE_SCOPES = ["auto", "area", "tab", "full-page", "window"];
  const RECORDING_MIME_TYPES = [
    "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
    "video/mp4",
    "video/webm;codecs=vp8,opus",
    "video/webm;codecs=vp9,opus",
    "video/webm",
  ];

  function isValidClipDuration(value) {
    return Number.isInteger(value) && value >= MIN_CLIP_DURATION && value <= MAX_CLIP_DURATION;
  }

  function normalizeClipDuration(value) {
    return isValidClipDuration(value) ? value : DEFAULTS.clipDuration;
  }

  function shouldBufferVideo(enabled, video) {
    return Boolean(enabled && video && !video.paused && !video.ended && video.readyState >= 2);
  }

  function isValidCaptureScope(value) {
    return CAPTURE_SCOPES.includes(value);
  }

  function mapCaptureRectToImage(rect, viewportWidth, viewportHeight, imageWidth, imageHeight) {
    if (
      !rect ||
      ![rect.x, rect.y, rect.width, rect.height, viewportWidth, viewportHeight, imageWidth, imageHeight]
        .every(Number.isFinite) ||
      viewportWidth <= 0 ||
      viewportHeight <= 0 ||
      imageWidth <= 0 ||
      imageHeight <= 0
    ) {
      return null;
    }

    const left = Math.max(0, Math.min(viewportWidth, Math.min(rect.x, rect.x + rect.width)));
    const top = Math.max(0, Math.min(viewportHeight, Math.min(rect.y, rect.y + rect.height)));
    const right = Math.max(0, Math.min(viewportWidth, Math.max(rect.x, rect.x + rect.width)));
    const bottom = Math.max(0, Math.min(viewportHeight, Math.max(rect.y, rect.y + rect.height)));
    const x = Math.floor((left / viewportWidth) * imageWidth);
    const y = Math.floor((top / viewportHeight) * imageHeight);
    const rightPixel = Math.ceil((right / viewportWidth) * imageWidth);
    const bottomPixel = Math.ceil((bottom / viewportHeight) * imageHeight);
    if (rightPixel - x < 8 || bottomPixel - y < 8) return null;
    return { x, y, width: rightPixel - x, height: bottomPixel - y };
  }

  function organizeOcrBlocks(blocks, fallbackLines = [], fallbackWords = []) {
    const paragraphs = [];
    const validBox = (box) =>
      box && [box.x0, box.y0, box.x1, box.y1].every(Number.isFinite) && box.x1 > box.x0 && box.y1 > box.y0;
    const normalizeWords = (words) =>
      (words || [])
        .map((word) => ({
          text: String(word.text || "").replace(/\s+/g, " ").trim(),
          confidence: Number(word.confidence) || 0,
          bbox: word.bbox,
        }))
        .filter((word) => word.text && validBox(word.bbox))
        .sort((a, b) => a.bbox.x0 - b.bbox.x0);

    function addParagraph(rawLines, box) {
      const lines = (rawLines || [])
        .map((line) => ({
          text: String(line.text || "").replace(/\s+/g, " ").trim(),
          confidence: Number(line.confidence) || 0,
          bbox: line.bbox,
          words: normalizeWords(line.words),
        }))
        .filter((line) => line.text && validBox(line.bbox))
        .sort((a, b) => a.bbox.y0 - b.bbox.y0 || a.bbox.x0 - b.bbox.x0);
      if (!lines.length) return;
      const paragraphBox = validBox(box)
        ? box
        : {
            x0: Math.min(...lines.map((line) => line.bbox.x0)),
            y0: Math.min(...lines.map((line) => line.bbox.y0)),
            x1: Math.max(...lines.map((line) => line.bbox.x1)),
            y1: Math.max(...lines.map((line) => line.bbox.y1)),
          };
      paragraphs.push({ box: paragraphBox, lines });
    }

    for (const block of blocks || []) {
      for (const paragraph of block.paragraphs || []) {
        addParagraph(paragraph.lines, paragraph.bbox);
      }
    }
    if (!paragraphs.length && fallbackLines.length) addParagraph(fallbackLines);

    paragraphs.sort((a, b) => a.box.y0 - b.box.y0 || a.box.x0 - b.box.x0);
    const lines = paragraphs.flatMap((paragraph) => paragraph.lines);
    const representedWords = new Set(
      lines.flatMap((line) => line.words).map((word) => `${word.text}:${word.bbox.x0}:${word.bbox.y0}`),
    );
    for (const word of normalizeWords(fallbackWords)) {
      const key = `${word.text}:${word.bbox.x0}:${word.bbox.y0}`;
      if (representedWords.has(key)) continue;
      let closestLine = null;
      let closestDistance = Infinity;
      for (const line of lines) {
        const distance = Math.abs(
          (line.bbox.y0 + line.bbox.y1) / 2 - (word.bbox.y0 + word.bbox.y1) / 2,
        );
        if (distance < closestDistance) {
          closestLine = line;
          closestDistance = distance;
        }
      }
      if (closestLine) closestLine.words.push(word);
    }
    for (const line of lines) line.words.sort((a, b) => a.bbox.x0 - b.bbox.x0);
    return {
      text: paragraphs.map((paragraph) => paragraph.lines.map((line) => line.text).join("\n")).join("\n\n"),
      lines,
    };
  }

  function isMediaRecorderAvailable(scope = globalThis) {
    return Boolean(scope && typeof scope.MediaRecorder === "function");
  }

  function selectRecordingMimeType(mediaRecorder = globalThis.MediaRecorder) {
    if (!mediaRecorder || typeof mediaRecorder.isTypeSupported !== "function") return "";
    return RECORDING_MIME_TYPES.find((type) => mediaRecorder.isTypeSupported(type)) || "";
  }

  function pad2(value) {
    return String(value).padStart(2, "0");
  }

  function formatVideoPos(seconds) {
    if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 0) {
      return "0m00s";
    }
    const total = Math.floor(seconds);
    const hrs = Math.floor(total / 3600);
    const mins = Math.floor((total % 3600) / 60);
    const secs = total % 60;
    if (hrs > 0) return `${hrs}h${pad2(mins)}m${pad2(secs)}s`;
    return `${mins}m${pad2(secs)}s`;
  }

  function sanitizeTitle(rawTitle) {
    let text = String(rawTitle || "").trim();
    text = text.replace(/\s+[-|•]\s+(YouTube|Netflix|Crunchyroll|Disney\+|Prime Video|Hulu|Max|Apple TV\+|Twitch)$/i, "");
    text = text
      .replace(/[\\/:*?"<>|]+/g, "-")
      .replace(/\s+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "");
    if (text.length > 60) text = text.slice(0, 60).replace(/-$/g, "");
    return text || "video";
  }

  function buildCaptureFilename(template, opts = {}) {
    const now = opts.now instanceof Date ? opts.now : new Date();
    const ext = opts.extension
      ? String(opts.extension).replace(/[^a-z0-9]/gi, "").toLowerCase()
      : opts.format === "jpg"
        ? "jpg"
        : "png";
    const suffix = opts.suffix ? String(opts.suffix) : "";
    const tokens = {
      "{date}": now.getFullYear() + pad2(now.getMonth() + 1) + pad2(now.getDate()),
      "{time}": pad2(now.getHours()) + pad2(now.getMinutes()) + pad2(now.getSeconds()),
      "{ts}": String(now.getTime()),
      "{n}": String(opts.counter || 1),
      "{title}": sanitizeTitle(opts.title),
      "{pos}": formatVideoPos(opts.videoTime),
    };

    let name = String(template || DEFAULTS.filename);
    for (const token of Object.keys(tokens)) {
      name = name.split(token).join(tokens[token]);
    }
    name = name
      .replace(/[\\/:*?"<>|]+/g, "-")
      .replace(/\s+/g, " ")
      .trim();
    if (!name) name = "stillframe";
    return `${name}${suffix}.${ext}`;
  }

  function detectBlackBars(rgba, width, height, opts = {}) {
    if (!rgba || width < 64 || height < 64) return null;
    const maxLuma = opts.maxLuma ?? 16;
    const maxSpread = opts.maxSpread ?? 10;
    const maxCropRatio = opts.maxCropRatio ?? 0.35;
    const stepX = Math.max(1, Math.floor(width / 80));
    const stepY = Math.max(1, Math.floor(height / 80));

    function isRowDark(y) {
      let minL = 255;
      let maxL = 0;
      const rowOffset = y * width * 4;
      for (let x = 0; x < width; x += stepX) {
        const i = rowOffset + x * 4;
        const luma = (rgba[i] * 77 + rgba[i + 1] * 150 + rgba[i + 2] * 29) >> 8;
        if (luma > maxLuma) return false;
        if (luma < minL) minL = luma;
        if (luma > maxL) maxL = luma;
        if (maxL - minL > maxSpread) return false;
      }
      return true;
    }

    function isColDark(x, yStart, yEnd) {
      let minL = 255;
      let maxL = 0;
      for (let y = yStart; y < yEnd; y += stepY) {
        const i = (y * width + x) * 4;
        const luma = (rgba[i] * 77 + rgba[i + 1] * 150 + rgba[i + 2] * 29) >> 8;
        if (luma > maxLuma) return false;
        if (luma < minL) minL = luma;
        if (luma > maxL) maxL = luma;
        if (maxL - minL > maxSpread) return false;
      }
      return true;
    }

    const maxTrimY = Math.floor(height * maxCropRatio);
    const maxTrimX = Math.floor(width * maxCropRatio);

    let top = 0;
    while (top < maxTrimY && isRowDark(top)) top += 1;

    let bottom = height - 1;
    while (height - 1 - bottom < maxTrimY && bottom > top + 32 && isRowDark(bottom)) {
      bottom -= 1;
    }

    let left = 0;
    while (left < maxTrimX && isColDark(left, top, bottom + 1)) left += 1;

    let right = width - 1;
    while (width - 1 - right < maxTrimX && right > left + 32 && isColDark(right, top, bottom + 1)) {
      right -= 1;
    }

    const cropW = right - left + 1;
    const cropH = bottom - top + 1;
    const trimmed = top >= 4 || height - 1 - bottom >= 4 || left >= 4 || width - 1 - right >= 4;
    if (!trimmed || cropW < 32 || cropH < 32) return null;

    return { x: left, y: top, width: cropW, height: cropH, trimmed: true };
  }

  return {
    DEFAULTS,
    MIN_CLIP_DURATION,
    MAX_CLIP_DURATION,
    CAPTURE_SCOPES,
    isValidClipDuration,
    normalizeClipDuration,
    shouldBufferVideo,
    isValidCaptureScope,
    mapCaptureRectToImage,
    organizeOcrBlocks,
    isMediaRecorderAvailable,
    selectRecordingMimeType,
    pad2,
    formatVideoPos,
    sanitizeTitle,
    buildCaptureFilename,
    detectBlackBars,
  };
});
