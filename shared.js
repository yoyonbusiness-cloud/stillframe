/**
 * Stillframe — shared pure utilities (usable in browser globals & Node tests).
 */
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
    burst: false,
    trimBars: false,
    dualShot: false,
    format: "png",
    quality: 0.92,
    filename: "stillframe-{date}-{time}",
    siteRules: {},
  };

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
    // Strip common site suffixes like " - YouTube" or " | Netflix"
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
    const ext = opts.format === "jpg" ? "jpg" : "png";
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

  /**
   * Detect uniform near-black letterbox / pillarbox bars on RGBA pixel data.
   * Returns { x, y, width, height, trimmed } or null if no meaningful crop.
   */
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
    // Ignore tiny 1-3px edge noise
    const trimmed = top >= 4 || height - 1 - bottom >= 4 || left >= 4 || width - 1 - right >= 4;
    if (!trimmed || cropW < 32 || cropH < 32) return null;

    return { x: left, y: top, width: cropW, height: cropH, trimmed: true };
  }

  return {
    DEFAULTS,
    pad2,
    formatVideoPos,
    sanitizeTitle,
    buildCaptureFilename,
    detectBlackBars,
  };
});
