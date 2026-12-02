(() => {
  "use strict";

  if (window.__stillframeLoaded) return;
  window.__stillframeLoaded = true;

  const STYLE_ID = "stillframe-hide-style";
  const TOGGLE_STYLE_ID = "stillframe-toggle-style";
  const PREPARE_STYLE_ID = "stillframe-prepare-style";
  const FLASH_ID = "stillframe-flash";
  const TOAST_ID = "stillframe-toast";
  const PICKER_BOX_ID = "stillframe-picker-box";
  const PICKER_HUD_ID = "stillframe-picker-hud";
  const BURST_PICKER_ID = "stillframe-burst-picker";
  const CAPTURE_REVIEW_ID = "stillframe-capture-review";
  const FRAME_BRIDGE = `stillframe-frame-bridge:${chrome.runtime.id}`;

  const DEFAULTS = {
    ...StillframeShared.DEFAULTS,
    captureCombo: { alt: true, ctrl: false, meta: false, shift: true, key: "s" },
    toggleCombo: { alt: true, ctrl: false, meta: false, shift: true, key: "h" },
  };

  let settings = { ...DEFAULTS };
  let capturing = false;
  let subsForceHidden = false;
  let lastToggleAt = 0;
  let fileCounter = 0;
  let trackMemory = [];
  let toggleTrackMemory = [];
  let prepareTrackMemory = [];
  const frameOffsetWaiters = new Map();
  let frameOffsetSequence = 0;

  const CAPTION_SELECTORS = [
    ".player-timedtext",
    ".player-timedtext-container",
    '[data-uia="player-timedtext"]',
    ".ytp-caption-window-container",
    ".ytp-caption-window",
    ".caption-window",
    ".dss-subtitle-container",
    "dss-subtitle-renderer",
    ".btm-media-overlays-container",
    ".atvwebplayersdk-captions-container",
    ".atvwebplayersdk-caption-style",
    '[data-testid="subtitle-renderer"]',
    "#vilosCaptions",
    ".vilos-captions",
    "#velocity-captions",
    ".vjs-text-track-display",
    ".vjs-text-track-cue",
    ".jw-text-track-display",
    ".jw-captions",
    ".jw-cue",
    ".plyr__captions",
    ".plyr__caption",
    ".art-subtitle",
    ".artplayer-subtitle",
    ".dplayer-subtitle",
    ".prism-subtitles",
    ".shaka-text-container",
    ".video-player-caption",
    ".video-player__subtitle",
    ".video-player__captions",
    '[class*="subtitle" i]',
    '[class*="caption" i]',
    '[id*="subtitle" i]',
    '[id*="caption" i]',
    '[class*="timedtext" i]',
    '[aria-label="Subtitles"]',
  ];

  const PLAYER_UI_SELECTORS = [
    ".ytp-chrome-bottom",
    ".ytp-chrome-top",
    ".ytp-gradient-bottom",
    ".ytp-gradient-top",
    ".ytp-title",
    ".ytp-spinner",
    ".ytp-bezel",
    ".ytp-ce-element",
    ".ytp-cards-button",
    '[data-uia="controls"]',
    ".PlayerControls",
    ".watch-video--controls",
    ".skip-credits",
    ".btm-media-control-bar",
    ".atvwebplayersdk-player-control-bar",
    ".vjs-control-bar",
    ".vjs-big-play-button",
    ".vjs-loading-spinner",
    ".jw-controls",
    ".jw-controlbar",
    ".jw-display-icon-container",
    ".plyr__controls",
    ".plyr__control--overlaid",
    ".art-controls",
    ".art-mask",
    ".dplayer-controller",
    ".prism-controlbar",
  ];

  function loadSettings() {
    try {
      if (chrome && chrome.storage && chrome.storage.sync) {
        chrome.storage.sync.get(DEFAULTS, (items) => {
          settings = { ...DEFAULTS, ...items };
        });
        chrome.storage.onChanged.addListener((changes, area) => {
          if (area !== "sync") return;
          for (const key of Object.keys(changes)) {
            settings[key] = changes[key].newValue;
          }
        });
      }
      if (chrome && chrome.storage && chrome.storage.local) {
        chrome.storage.local.get({ stillframeCounter: 0 }, (items) => {
          fileCounter = items.stillframeCounter || 0;
        });
      }
    } catch (e) {
    }
  }

  function persistCounter() {
    try {
      if (chrome && chrome.storage && chrome.storage.local) {
        chrome.storage.local.set({ stillframeCounter: fileCounter });
      }
    } catch (e) {
    }
  }

  function customSelectorsForHost() {
    const host = (window.location.hostname || "").toLowerCase();
    const rules = settings.siteRules && typeof settings.siteRules === "object" ? settings.siteRules : {};
    const list = Array.isArray(rules[host]) ? rules[host] : [];
    return list.filter((sel) => {
      if (typeof sel !== "string" || !sel.trim()) return false;
      try {
        document.querySelector(sel);
        return true;
      } catch (e) {
        return false;
      }
    });
  }

  function buildCSS({ subs, ui, cursor }) {
    let css = "";
    if (subs) {
      css += CAPTION_SELECTORS.join(",") + "{display:none!important;}";
      css += "video::cue,::cue{color:transparent!important;background:transparent!important;text-shadow:none!important;}";
    }
    if (ui) {
      css += PLAYER_UI_SELECTORS.join(",") + "{display:none!important;opacity:0!important;}";
      css += "video::-webkit-media-controls{display:none!important;}";
      const custom = customSelectorsForHost();
      if (custom.length) {
        css += custom.join(",") + "{display:none!important;opacity:0!important;}";
      }
    }
    if (cursor) {
      css += "html.stillframe-no-cursor,html.stillframe-no-cursor *{cursor:none!important;}";
    }
    return css;
  }

  function applyStyle(id, css) {
    removeStyle(id);
    if (!css) return;
    const style = document.createElement("style");
    style.id = id;
    style.textContent = css;
    (document.head || document.documentElement).appendChild(style);
  }

  function removeStyle(id) {
    const existing = document.getElementById(id);
    if (existing && existing.parentNode) existing.parentNode.removeChild(existing);
  }

  function hideOverlays(opts) {
    applyStyle(STYLE_ID, buildCSS(opts));
    if (opts.cursor) document.documentElement.classList.add("stillframe-no-cursor");
  }

  function restoreOverlays() {
    removeStyle(STYLE_ID);
    document.documentElement.classList.remove("stillframe-no-cursor");
  }

  function snapshotInto(store, scope) {
    store.length = 0;
    const videos = scope ? [scope] : Array.from(document.querySelectorAll("video"));
    for (const video of videos) {
      try {
        const tracks = video.textTracks;
        if (!tracks) continue;
        for (let i = 0; i < tracks.length; i++) {
          store.push({ track: tracks[i], prevMode: tracks[i].mode });
        }
      } catch (e) {
      }
    }
  }

  function muteStore(store) {
    for (const entry of store) {
      try {
        entry.track.mode = "hidden";
      } catch (e) {
      }
    }
  }

  function restoreStore(store) {
    for (const entry of store) {
      try {
        entry.track.mode = entry.prevMode;
      } catch (e) {
      }
    }
    store.length = 0;
  }

  function snapshotTracks(scope) {
    snapshotInto(trackMemory, scope);
  }

  function muteTracks() {
    muteStore(trackMemory);
  }

  function restoreTracks() {
    restoreStore(trackMemory);
  }

  function snapshotToggleTracks() {
    snapshotInto(toggleTrackMemory, null);
  }

  function muteToggleTracks() {
    muteStore(toggleTrackMemory);
  }

  function restoreToggleTracks() {
    restoreStore(toggleTrackMemory);
  }

  function snapshotPreparedTracks() {
    snapshotInto(prepareTrackMemory, null);
  }

  function mutePreparedTracks() {
    muteStore(prepareTrackMemory);
  }

  function restorePreparedTracks() {
    restoreStore(prepareTrackMemory);
  }

  function prepareFrameCapture(skipSubs = false) {
    const hideSubsNow = !skipSubs && settings.hideSubs;
    applyStyle(
      PREPARE_STYLE_ID,
      buildCSS({
        subs: hideSubsNow,
        ui: settings.hideUI,
        cursor: settings.hideCursor,
      }),
    );
    if (settings.hideCursor) document.documentElement.classList.add("stillframe-no-cursor");
    if (hideSubsNow) {
      snapshotPreparedTracks();
      mutePreparedTracks();
    } else {
      restorePreparedTracks();
    }
  }

  function restorePreparedFrame() {
    restorePreparedTracks();
    removeStyle(PREPARE_STYLE_ID);
    document.documentElement.classList.remove("stillframe-no-cursor");
  }

  function rectArea(rect) {
    return Math.max(0, rect.width) * Math.max(0, rect.height);
  }

  function visibleVideos() {
    return Array.from(document.querySelectorAll("video")).filter((video) => {
      const rect = video.getBoundingClientRect();
      return (
        rect.width > 160 &&
        rect.height > 90 &&
        rect.bottom > 0 &&
        rect.right > 0 &&
        rect.top < window.innerHeight &&
        rect.left < window.innerWidth
      );
    });
  }

  function findMainVideo() {
    const videos = visibleVideos();
    if (!videos.length) return null;
    const playing = videos.filter(
      (video) => !video.paused && !video.ended && video.readyState >= 2,
    );
    const pool = playing.length ? playing : videos;
    pool.sort(
      (a, b) => rectArea(b.getBoundingClientRect()) - rectArea(a.getBoundingClientRect()),
    );
    return pool[0];
  }

  function rootTransform() {
    return {
      offsetX: 0,
      offsetY: 0,
      scaleX: 1,
      scaleY: 1,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
    };
  }

  function findFrameForWindow(source) {
    const directFrames = Array.from(document.querySelectorAll("iframe,frame"));
    for (const frame of directFrames) {
      try {
        if (frame.contentWindow === source) return frame;
      } catch (e) {
      }
    }

    for (const host of Array.from(document.querySelectorAll("*"))) {
      if (!host.shadowRoot) continue;
      for (const frame of Array.from(host.shadowRoot.querySelectorAll("iframe,frame"))) {
        try {
          if (frame.contentWindow === source) return frame;
        } catch (e) {
        }
      }
    }
    return null;
  }

  function getFrameTransform() {
    if (window === window.top) return Promise.resolve(rootTransform());

    const id = `${FRAME_BRIDGE}:${++frameOffsetSequence}`;
    return new Promise((resolve) => {
      const timer = window.setTimeout(() => {
        frameOffsetWaiters.delete(id);
        resolve(rootTransform());
      }, 500);
      frameOffsetWaiters.set(id, { resolve, timer });
      try {
        window.parent.postMessage({ stillframe: FRAME_BRIDGE, type: "OFFSET_REQUEST", id }, "*");
      } catch (e) {
        window.clearTimeout(timer);
        frameOffsetWaiters.delete(id);
        resolve(rootTransform());
      }
    });
  }

  window.addEventListener("message", (event) => {
    const message = event.data;
    if (!message || message.stillframe !== FRAME_BRIDGE) return;

    if (message.type === "OFFSET_RESPONSE" && event.source === window.parent) {
      const pending = frameOffsetWaiters.get(message.id);
      if (!pending) return;
      window.clearTimeout(pending.timer);
      frameOffsetWaiters.delete(message.id);
      pending.resolve(message.transform || rootTransform());
      return;
    }

    if (message.type !== "OFFSET_REQUEST") return;
    const childFrame = findFrameForWindow(event.source);
    if (!childFrame) return;

    getFrameTransform().then((parentTransform) => {
      const rect = childFrame.getBoundingClientRect();
      const boxWidth = childFrame.offsetWidth || childFrame.clientWidth || rect.width || 1;
      const boxHeight = childFrame.offsetHeight || childFrame.clientHeight || rect.height || 1;
      const localScaleX = rect.width / boxWidth;
      const localScaleY = rect.height / boxHeight;
      const localLeft = rect.left + (childFrame.clientLeft || 0) * localScaleX;
      const localTop = rect.top + (childFrame.clientTop || 0) * localScaleY;
      const transform = {
        offsetX: parentTransform.offsetX + localLeft * parentTransform.scaleX,
        offsetY: parentTransform.offsetY + localTop * parentTransform.scaleY,
        scaleX: parentTransform.scaleX * localScaleX,
        scaleY: parentTransform.scaleY * localScaleY,
        viewportWidth: parentTransform.viewportWidth,
        viewportHeight: parentTransform.viewportHeight,
      };
      try {
        event.source.postMessage(
          { stillframe: FRAME_BRIDGE, type: "OFFSET_RESPONSE", id: message.id, transform },
          "*",
        );
      } catch (e) {
      }
    });
  });

  function sendMessage(message) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(message, (response) => resolve(response || null));
      } catch (e) {
        resolve(null);
      }
    });
  }

  function applyUiTheme(element) {
    const palette =
      settings.theme === "light"
        ? {
            "--stillframe-bg": "#ffffff",
            "--stillframe-surface": "#f0eee8",
            "--stillframe-border": "#c9c5bc",
            "--stillframe-ink": "#20221f",
            "--stillframe-muted": "#5f655d",
            "--stillframe-accent": "#925b00",
            "--stillframe-action-bg": "#20221f",
            "--stillframe-action-ink": "#ffffff",
          }
        : {
            "--stillframe-bg": "#0d0e10",
            "--stillframe-surface": "#14161a",
            "--stillframe-border": "#323741",
            "--stillframe-ink": "#f1f0ea",
            "--stillframe-muted": "#8b909a",
            "--stillframe-accent": "#e2a03f",
            "--stillframe-action-bg": "#f1f0ea",
            "--stillframe-action-ink": "#0d0e10",
          };
    for (const [name, value] of Object.entries(palette)) {
      element.style.setProperty(name, value);
    }
  }

  function nextPaint(waitMs) {
    return new Promise((resolve) => {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          window.setTimeout(resolve, waitMs);
        });
      });
    });
  }

  function loadImage(dataUrl) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("decode-failed"));
      img.src = dataUrl;
    });
  }

  function canvasGrab(video) {
    const width = video.videoWidth;
    const height = video.videoHeight;
    if (!width || !height) throw new Error("no-video-size");
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(video, 0, 0, width, height);
    try {
      ctx.getImageData(0, 0, 1, 1);
    } catch (e) {
      throw new Error("tainted-canvas");
    }
    return canvas;
  }

  async function visibleTabGrab(rect) {
    const response = await sendMessage({ type: "STILLFRAME_CAPTURE_VISIBLE" });
    if (!response || !response.ok || !response.dataUrl) {
      throw new Error("visible-capture-failed");
    }
    const shot = await loadImage(response.dataUrl);
    const transform = await getFrameTransform();
    const scaleX = shot.width / transform.viewportWidth;
    const scaleY = shot.height / transform.viewportHeight;
    const sx = Math.max(0, Math.round((transform.offsetX + rect.left * transform.scaleX) * scaleX));
    const sy = Math.max(0, Math.round((transform.offsetY + rect.top * transform.scaleY) * scaleY));
    let sw = Math.round(rect.width * transform.scaleX * scaleX);
    let sh = Math.round(rect.height * transform.scaleY * scaleY);
    sw = Math.min(sw, shot.width - sx);
    sh = Math.min(sh, shot.height - sy);
    if (sw < 8 || sh < 8) throw new Error("video-too-small");
    const canvas = document.createElement("canvas");
    canvas.width = sw;
    canvas.height = sh;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(shot, sx, sy, sw, sh, 0, 0, sw, sh);
    return canvas;
  }

  function buildFilename(ext, opts = {}) {
    fileCounter += 1;
    persistCounter();
    return StillframeShared.buildCaptureFilename(settings.filename, {
      format: ext,
      counter: fileCounter,
      title: opts.title,
      videoTime: opts.videoTime,
      suffix: opts.suffix,
    });
  }

  function applyTrimBars(canvas) {
    if (!settings.trimBars || !canvas) return canvas;
    try {
      const ctx = canvas.getContext("2d");
      const { width, height } = canvas;
      const imgData = ctx.getImageData(0, 0, width, height);
      const crop = StillframeShared.detectBlackBars(imgData.data, width, height);
      if (!crop) return canvas;
      const out = document.createElement("canvas");
      out.width = crop.width;
      out.height = crop.height;
      out.getContext("2d").drawImage(
        canvas,
        crop.x,
        crop.y,
        crop.width,
        crop.height,
        0,
        0,
        crop.width,
        crop.height,
      );
      return out;
    } catch (e) {
      return canvas;
    }
  }

  async function saveImageFile(dataUrl, filename) {
    const downloaded = await sendMessage({
      type: "STILLFRAME_DOWNLOAD",
      dataUrl,
      filename,
    });
    if (!downloaded || !downloaded.ok) {
      triggerAnchorDownload(dataUrl, filename);
    }
  }

  async function copyDataUrlToClipboard(dataUrl) {
    const img = await loadImage(dataUrl);
    const canvas = document.createElement("canvas");
    canvas.width = img.width;
    canvas.height = img.height;
    canvas.getContext("2d").drawImage(img, 0, 0);
    await copyCanvasToClipboard(canvas);
  }

  function canvasToDataUrl(canvas, mime, quality) {
    return mime === "image/jpeg"
      ? canvas.toDataURL("image/jpeg", quality)
      : canvas.toDataURL("image/png");
  }

  function triggerAnchorDownload(dataUrl, filename) {
    const link = document.createElement("a");
    link.href = dataUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
  }

  async function copyCanvasToClipboard(canvas) {
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) throw new Error("encode-failed");
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
  }

  function flash() {
    try {
      let el = document.getElementById(FLASH_ID);
      if (!el) {
        el = document.createElement("div");
        el.id = FLASH_ID;
        el.setAttribute(
          "style",
          "position:fixed;inset:0;z-index:2147483647;pointer-events:none;background:#fff;opacity:0;transition:opacity 90ms ease-out;",
        );
        document.documentElement.appendChild(el);
      }
      el.style.opacity = "0.85";
      window.setTimeout(() => {
        el.style.opacity = "0";
      }, 90);
    } catch (e) {
    }
  }

  function toast(message) {
    try {
      let el = document.getElementById(TOAST_ID);
      if (!el) {
        el = document.createElement("div");
        el.id = TOAST_ID;
        el.setAttribute(
          "style",
          "position:fixed;left:50%;bottom:28px;transform:translateX(-50%);z-index:2147483647;pointer-events:none;background:var(--stillframe-bg);color:var(--stillframe-ink);font:12px/1.4 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;padding:9px 14px;border-radius:8px;border:1px solid var(--stillframe-border);box-shadow:0 8px 24px rgba(0,0,0,0.25);opacity:0;transition:opacity 160ms ease;",
        );
        document.documentElement.appendChild(el);
      }
      applyUiTheme(el);
      el.textContent = message;
      el.style.opacity = "1";
      window.clearTimeout(el.__timer);
      el.__timer = window.setTimeout(() => {
        el.style.opacity = "0";
      }, 2200);
    } catch (e) {
    }
  }

  async function captureSubtitledPair(tabTitle, deferSave = false) {
    const video = findMainVideo();
    if (!video) return { ok: false, reason: "no-video" };
    const rect = video.getBoundingClientRect();
    const ext = settings.format === "jpg" ? "jpg" : "png";
    const mime = ext === "jpg" ? "image/jpeg" : "image/png";
    try {
      let canvas = await visibleTabGrab(rect);
      canvas = applyTrimBars(canvas);
      const filename = buildFilename(ext, {
        title: tabTitle || document.title,
        videoTime: video.currentTime,
        suffix: "-subs",
      });
      const dataUrl = canvasToDataUrl(canvas, mime, settings.quality);
      if (deferSave) {
        return { ok: true, filename, dataUrl };
      }
      await saveImageFile(dataUrl, filename);
      return { ok: true, filename };
    } catch (e) {
      return { ok: false };
    }
  }

  async function captureClean(tabTitle, options = {}) {
    if (capturing) return { ok: false, reason: "busy" };
    const video = findMainVideo();
    if (!video) {
      toast("No video found on this page.");
      return { ok: false, reason: "no-video" };
    }

    capturing = true;
    const existingReview = document.getElementById(CAPTURE_REVIEW_ID);
    const reviewDisplay = existingReview ? existingReview.style.display : "";
    if (existingReview) existingReview.style.display = "none";
    const rect = video.getBoundingClientRect();
    hideOverlays({
      subs: settings.hideSubs,
      ui: settings.hideUI,
      cursor: settings.hideCursor,
    });
    if (settings.hideSubs) {
      snapshotTracks(video);
      muteTracks();
    }

    try {
      await nextPaint(90);

      const shotsCount = options.burst ? 3 : 1;
      const reviewCapture = Boolean(options.reviewCapture && shotsCount === 1);
      const ext = settings.format === "jpg" ? "jpg" : "png";
      const mime = ext === "jpg" ? "image/jpeg" : "image/png";
      let method = "canvas";
      let lastFilename = "";
      let lastCanvas = null;
      let reviewShot = null;
      const burstShots = [];

      for (let i = 0; i < shotsCount; i++) {
        if (i > 0) await new Promise((r) => window.setTimeout(r, 240));
        let canvas = null;
        try {
          canvas = canvasGrab(video);
        } catch (e) {
          canvas = null;
        }
        if (!canvas) {
          method = "visible-tab";
          canvas = await visibleTabGrab(rect);
        }
        canvas = applyTrimBars(canvas);

        const filename = buildFilename(ext, {
          title: tabTitle || document.title,
          videoTime: video.currentTime,
        });
        const dataUrl = canvasToDataUrl(canvas, mime, settings.quality);

        if (shotsCount > 1) {
          burstShots.push({
            dataUrl,
            filename,
            width: canvas.width,
            height: canvas.height,
          });
        } else if (reviewCapture) {
          reviewShot = {
            dataUrl,
            filename,
            width: canvas.width,
            height: canvas.height,
          };
        } else {
          await saveImageFile(dataUrl, filename);
        }

        lastFilename = filename;
        lastCanvas = canvas;
        if (settings.flash) flash();
      }

      if (shotsCount > 1) {
        const opened = await sendMessage({
          type: "STILLFRAME_OPEN_BURST_PICKER",
          shots: burstShots,
        });
        if (!opened || !opened.ok) {
          for (const shot of burstShots) {
            await saveImageFile(shot.dataUrl, shot.filename);
          }
          toast("Saved 3 screenshots.");
        }
        return { ok: true, method, shots: shotsCount };
      }

      if (reviewShot) {
        const opened = await sendMessage({
          type: "STILLFRAME_OPEN_CAPTURE_REVIEW",
          shot: reviewShot,
          subtitledShot: options.subtitledShot || null,
          copyToClipboard: settings.clipboard,
        });
        if (opened && opened.ok) {
          toast("Review your screenshot before saving.");
          return { ok: true, method, shots: 1, review: true };
        }

        await saveImageFile(reviewShot.dataUrl, reviewShot.filename);
        if (options.subtitledShot && options.subtitledShot.dataUrl) {
          await saveImageFile(options.subtitledShot.dataUrl, options.subtitledShot.filename);
        }
        if (settings.clipboard && lastCanvas) {
          try {
            await copyCanvasToClipboard(lastCanvas);
          } catch (e) {
          }
        }
        toast("Preview unavailable. Screenshot saved.");
        return { ok: true, method, shots: 1 };
      }

      if (settings.clipboard && lastCanvas) {
        try {
          await copyCanvasToClipboard(lastCanvas);
        } catch (e) {
        }
      }

      toast(
        settings.dualShot && settings.hideSubs
          ? "Saved a clean screenshot and a copy with subtitles."
          : "Screenshot saved: " + lastFilename,
      );
      return { ok: true, method, shots: 1 };
    } catch (error) {
      toast("Couldn't take a screenshot.");
      return { ok: false, reason: String((error && error.message) || error) };
    } finally {
      restoreTracks();
      restoreOverlays();
      if (existingReview && existingReview.parentNode) {
        existingReview.style.display = reviewDisplay;
      }
      capturing = false;
    }
  }

  function toggleSubsQuick() {
    const now = Date.now();
    if (now - lastToggleAt < 350) return { ok: true, debounced: true };
    lastToggleAt = now;

    subsForceHidden = !subsForceHidden;
    if (subsForceHidden) {
      snapshotToggleTracks();
      muteToggleTracks();
      applyStyle(TOGGLE_STYLE_ID, buildCSS({ subs: true, ui: false, cursor: false }));
      toast("Subtitles hidden. Press again to show them.");
    } else {
      restoreToggleTracks();
      removeStyle(TOGGLE_STYLE_ID);
      toast("Subtitles restored");
    }
    return { ok: true, hidden: subsForceHidden };
  }

  let pickerActive = false;
  let pickerTarget = null;
  let pickerCleanup = null;

  function cssEscapeIdent(value) {
    if (window.CSS && typeof window.CSS.escape === "function") {
      return window.CSS.escape(value);
    }
    return String(value).replace(/([^\w-])/g, "\\$1");
  }

  function isOwnUi(el) {
    if (!el || el.nodeType !== 1) return false;
    return (
      el.id === PICKER_BOX_ID ||
      el.id === PICKER_HUD_ID ||
      el.id === FLASH_ID ||
      el.id === TOAST_ID ||
      Boolean(el.closest && el.closest(`#${PICKER_HUD_ID}`))
    );
  }

  function isProtectedVideoEl(el) {
    if (!el || el.nodeType !== 1) return true;
    if (el === document.documentElement || el === document.body) return true;
    if (el.tagName === "VIDEO" || el.tagName === "IFRAME") return true;
    if (el.querySelector && el.querySelector("video")) return true;
    return false;
  }

  function buildElementSelector(el) {
    if (el.id && !/^\d/.test(el.id)) {
      const byId = `#${cssEscapeIdent(el.id)}`;
      try {
        if (document.querySelectorAll(byId).length === 1) return byId;
      } catch (e) {
      }
    }

    for (const attr of ["data-testid", "data-uia", "aria-label"]) {
      const val = el.getAttribute && el.getAttribute(attr);
      if (val && val.length <= 64) {
        const escaped = val.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
        const byAttr = `${el.tagName.toLowerCase()}[${attr}="${escaped}"]`;
        try {
          if (document.querySelectorAll(byAttr).length === 1) return byAttr;
        } catch (e) {
        }
      }
    }

    const parts = [];
    let cur = el;
    for (let depth = 0; depth < 4 && cur && cur.nodeType === 1 && cur !== document.body; depth += 1) {
      let part = cur.tagName.toLowerCase();
      const classes = Array.from(cur.classList || [])
        .filter((cls) => cls && !cls.startsWith("stillframe-") && !/^\d+$/.test(cls))
        .slice(0, 2);
      if (classes.length) {
        part += "." + classes.map(cssEscapeIdent).join(".");
      } else if (cur.parentElement) {
        const siblings = Array.from(cur.parentElement.children).filter(
          (child) => child.tagName === cur.tagName,
        );
        if (siblings.length > 1) {
          part += `:nth-of-type(${siblings.indexOf(cur) + 1})`;
        }
      }
      parts.unshift(part);
      const joined = parts.join(" > ");
      try {
        if (document.querySelectorAll(joined).length === 1) return joined;
      } catch (e) {
      }
      cur = cur.parentElement;
    }
    return parts.join(" > ");
  }

  function saveSiteSelector(selector) {
    const host = (window.location.hostname || "").toLowerCase();
    if (!host || !selector) return;
    const prevRules = settings.siteRules && typeof settings.siteRules === "object" ? settings.siteRules : {};
    const existing = Array.isArray(prevRules[host]) ? prevRules[host] : [];
    if (existing.includes(selector)) return;
    const nextRules = { ...prevRules, [host]: [...existing, selector] };
    settings.siteRules = nextRules;
    try {
      if (chrome && chrome.storage && chrome.storage.sync) {
        chrome.storage.sync.set({ siteRules: nextRules });
      }
    } catch (e) {
    }
  }

  function stopElementPicker() {
    if (!pickerActive) return;
    pickerActive = false;
    pickerTarget = null;
    if (pickerCleanup) {
      pickerCleanup();
      pickerCleanup = null;
    }
  }

  function startElementPicker() {
    stopElementPicker();
    pickerActive = true;

    const box = document.createElement("div");
    box.id = PICKER_BOX_ID;
    box.setAttribute(
      "style",
      "position:fixed;left:0;top:0;width:0;height:0;z-index:2147483646;pointer-events:none;border:2px dashed #e2a03f;background:rgba(226,160,63,0.12);border-radius:3px;display:none;box-sizing:border-box;",
    );
    document.documentElement.appendChild(box);

    let hud = null;
    if (window === window.top) {
      hud = document.createElement("div");
      hud.id = PICKER_HUD_ID;
      hud.textContent = "Stillframe · Click any overlay or watermark to hide on this site · Esc to cancel";
      hud.setAttribute(
        "style",
        "position:fixed;left:50%;top:16px;transform:translateX(-50%);z-index:2147483647;pointer-events:none;background:var(--stillframe-bg);color:var(--stillframe-ink);border:1px solid var(--stillframe-accent);border-radius:5px;padding:8px 13px;font:500 12px/1.3 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;box-shadow:0 10px 28px rgba(0,0,0,0.25);",
      );
      applyUiTheme(hud);
      document.documentElement.appendChild(hud);
    }

    const onMove = (event) => {
      const el = document.elementFromPoint(event.clientX, event.clientY);
      if (!el || isOwnUi(el) || isProtectedVideoEl(el)) {
        pickerTarget = null;
        box.style.display = "none";
        return;
      }
      pickerTarget = el;
      const rect = el.getBoundingClientRect();
      box.style.display = "block";
      box.style.left = `${rect.left}px`;
      box.style.top = `${rect.top}px`;
      box.style.width = `${rect.width}px`;
      box.style.height = `${rect.height}px`;
    };

    const onClick = (event) => {
      if (!pickerActive) return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();

      const el = pickerTarget || document.elementFromPoint(event.clientX, event.clientY);
      if (!el || isOwnUi(el) || isProtectedVideoEl(el)) {
        toast("Pick an overlay or caption, not the video itself.");
        return;
      }

      const selector = buildElementSelector(el);
      saveSiteSelector(selector);
      stopElementPicker();
      sendMessage({ type: "STILLFRAME_PICKER_DONE" });
      toast(`Overlay hidden on ${window.location.hostname}.`);
    };

    const onKeyDown = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        stopElementPicker();
        sendMessage({ type: "STILLFRAME_PICKER_DONE" });
        toast("Overlay picker canceled.");
      }
    };

    window.addEventListener("mousemove", onMove, true);
    window.addEventListener("click", onClick, true);
    window.addEventListener("keydown", onKeyDown, true);

    pickerCleanup = () => {
      window.removeEventListener("mousemove", onMove, true);
      window.removeEventListener("click", onClick, true);
      window.removeEventListener("keydown", onKeyDown, true);
      if (box.parentNode) box.parentNode.removeChild(box);
      if (hud && hud.parentNode) hud.parentNode.removeChild(hud);
    };
  }

  function closeCaptureReview() {
    const existing = document.getElementById(CAPTURE_REVIEW_ID);
    if (existing && existing.parentNode) existing.parentNode.removeChild(existing);
  }

  function showCaptureReview(shot, subtitledShot, copyToClipboard) {
    if (window !== window.top || !shot || !shot.dataUrl || !shot.filename) return false;
    closeCaptureReview();

    const host = document.createElement("div");
    host.id = CAPTURE_REVIEW_ID;
    host.setAttribute("role", "dialog");
    host.setAttribute("aria-modal", "true");
    host.setAttribute("aria-labelledby", `${CAPTURE_REVIEW_ID}-title`);
    host.style.cssText =
      "position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(0,0,0,0.72);font:13px/1.4 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:var(--stillframe-ink);";
    applyUiTheme(host);

    const panel = document.createElement("section");
    panel.style.cssText =
      "width:min(760px,100%);max-height:100%;overflow:auto;padding:16px;border:1px solid var(--stillframe-border);border-radius:8px;background:var(--stillframe-bg);box-shadow:0 20px 60px rgba(0,0,0,0.4);";

    const title = document.createElement("h2");
    title.id = `${CAPTURE_REVIEW_ID}-title`;
    title.textContent = "Review screenshot";
    title.style.cssText = "margin:0 0 12px;font-size:15px;font-weight:600;";

    const image = document.createElement("img");
    image.src = shot.dataUrl;
    image.alt = "Screenshot preview";
    image.style.cssText =
      "display:block;width:100%;max-height:70vh;object-fit:contain;background:var(--stillframe-surface);border-radius:4px;";

    const filename = document.createElement("p");
    filename.textContent = shot.filename;
    filename.style.cssText =
      "margin:10px 0;color:var(--stillframe-muted);font:11px/1.4 ui-monospace,Consolas,monospace;overflow-wrap:anywhere;";

    const note = document.createElement("p");
    note.textContent = subtitledShot ? "A copy with subtitles will be saved too." : "";
    note.style.cssText = "margin:0 0 10px;color:var(--stillframe-muted);font-size:12px;";

    const status = document.createElement("p");
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    status.style.cssText = "min-height:18px;margin:0 0 10px;color:var(--stillframe-accent);font-size:12px;";

    const actions = document.createElement("div");
    actions.style.cssText = "display:flex;justify-content:flex-end;gap:8px;";

    const retakeButton = document.createElement("button");
    retakeButton.type = "button";
    retakeButton.textContent = "Retake";
    retakeButton.style.cssText =
      "padding:8px 12px;border:1px solid var(--stillframe-border);border-radius:4px;background:var(--stillframe-surface);color:var(--stillframe-ink);font:inherit;cursor:pointer;";

    const saveButton = document.createElement("button");
    saveButton.type = "button";
    saveButton.textContent = "Save screenshot";
    saveButton.style.cssText =
      "padding:8px 12px;border:1px solid var(--stillframe-action-bg);border-radius:4px;background:var(--stillframe-action-bg);color:var(--stillframe-action-ink);font:600 13px/1.4 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;cursor:pointer;";

    saveButton.addEventListener("click", async () => {
      saveButton.disabled = true;
      retakeButton.disabled = true;
      status.textContent = "Saving...";
      try {
        await saveImageFile(shot.dataUrl, shot.filename);
        if (subtitledShot && subtitledShot.dataUrl && subtitledShot.filename) {
          await saveImageFile(subtitledShot.dataUrl, subtitledShot.filename);
        }
        if (copyToClipboard) {
          try {
            await copyDataUrlToClipboard(shot.dataUrl);
          } catch (e) {
            closeCaptureReview();
            toast("Saved, but couldn't copy to clipboard.");
            return;
          }
        }
        closeCaptureReview();
        toast(subtitledShot ? "Saved both screenshots." : `Screenshot saved: ${shot.filename}`);
      } catch (e) {
        status.textContent = "Couldn't save the screenshot. Try again.";
        saveButton.disabled = false;
        retakeButton.disabled = false;
      }
    });

    retakeButton.addEventListener("click", async () => {
      retakeButton.disabled = true;
      saveButton.disabled = true;
      status.textContent = "Taking another screenshot...";
      host.style.display = "none";
      const result = await sendMessage({ type: "STILLFRAME_RETAKE_CAPTURE" });
      if (!result || !result.ok) {
        host.style.display = "flex";
        status.textContent =
          result && result.reason === "no-video"
            ? "No video found. You can save this screenshot."
            : "Couldn't take another screenshot. Try again or save this one.";
        retakeButton.disabled = false;
        saveButton.disabled = false;
      } else if (!result.review) {
        closeCaptureReview();
      }
    });

    actions.append(retakeButton, saveButton);
    panel.append(title, image, filename, note, status, actions);
    host.appendChild(panel);
    document.documentElement.appendChild(host);
    saveButton.focus();
    return true;
  }

  function closeBurstPicker() {
    const existing = document.getElementById(BURST_PICKER_ID);
    if (existing && existing.parentNode) existing.parentNode.removeChild(existing);
    if (window.__stillframeBurstEsc) {
      window.removeEventListener("keydown", window.__stillframeBurstEsc, true);
      window.__stillframeBurstEsc = null;
    }
  }

  function showBurstPicker(shots) {
    if (window !== window.top || !Array.isArray(shots) || !shots.length) return;
    closeBurstPicker();

    const host = document.createElement("div");
    host.id = BURST_PICKER_ID;
    host.setAttribute(
      "style",
      "position:fixed;left:50%;bottom:20px;transform:translateX(-50%);z-index:2147483647;width:min(540px,calc(100vw - 32px));background:var(--stillframe-bg);color:var(--stillframe-ink);border:1px solid var(--stillframe-border);border-radius:6px;padding:10px;box-shadow:0 20px 50px rgba(0,0,0,0.35);font:12px/1.35 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;",
    );
    applyUiTheme(host);

    const header = document.createElement("div");
    header.setAttribute(
      "style",
      "display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:8px;",
    );
    const title = document.createElement("span");
    title.textContent = "Pick a burst frame to save";
    title.setAttribute("style", "font-weight:600;font-size:12px;");

    const actions = document.createElement("div");
    actions.setAttribute("style", "display:flex;align-items:center;gap:8px;");

    const saveAllBtn = document.createElement("button");
    saveAllBtn.type = "button";
    saveAllBtn.textContent = `Save all ${shots.length}`;
    saveAllBtn.setAttribute(
      "style",
      "padding:4px 8px;border:1px solid var(--stillframe-border);border-radius:4px;background:var(--stillframe-surface);color:var(--stillframe-ink);font-size:11px;cursor:pointer;",
    );
    saveAllBtn.addEventListener("click", async () => {
      for (const shot of shots) {
        await saveImageFile(shot.dataUrl, shot.filename);
      }
      closeBurstPicker();
      toast(`Saved all ${shots.length} screenshots.`);
    });

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.textContent = "×";
    closeBtn.setAttribute("aria-label", "Close burst picker");
    closeBtn.setAttribute(
      "style",
      "width:22px;height:22px;border:0;border-radius:4px;background:transparent;color:var(--stillframe-muted);font-size:16px;line-height:1;cursor:pointer;",
    );
    closeBtn.addEventListener("click", closeBurstPicker);

    actions.append(saveAllBtn, closeBtn);
    header.append(title, actions);

    const grid = document.createElement("div");
    grid.setAttribute(
      "style",
      "display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;",
    );

    shots.forEach((shot, index) => {
      const card = document.createElement("button");
      card.type = "button";
      card.setAttribute(
        "style",
        "display:flex;flex-direction:column;padding:0;border:1px solid var(--stillframe-border);border-radius:4px;background:var(--stillframe-surface);color:var(--stillframe-ink);overflow:hidden;cursor:pointer;text-align:left;",
      );

      const img = document.createElement("img");
      img.src = shot.dataUrl;
      img.alt = `Frame ${index + 1}`;
      img.setAttribute("style", "display:block;width:100%;aspect-ratio:16/9;object-fit:cover;");

      const meta = document.createElement("span");
      meta.textContent = `#${index + 1} · ${shot.width}×${shot.height}`;
      meta.setAttribute(
        "style",
        "padding:5px 7px;font-family:ui-monospace,Consolas,monospace;font-size:10px;color:var(--stillframe-muted);",
      );

      card.addEventListener("mouseenter", () => {
        card.style.borderColor = "var(--stillframe-ink)";
      });
      card.addEventListener("mouseleave", () => {
        card.style.borderColor = "var(--stillframe-border)";
      });
      card.addEventListener("click", async () => {
        await saveImageFile(shot.dataUrl, shot.filename);
        if (settings.clipboard) {
          try {
            await copyDataUrlToClipboard(shot.dataUrl);
          } catch (e) {
          }
        }
        closeBurstPicker();
        toast(`Saved screenshot ${index + 1}: ${shot.filename}`);
      });

      card.append(img, meta);
      grid.appendChild(card);
    });

    host.append(header, grid);
    document.documentElement.appendChild(host);

    window.__stillframeBurstEsc = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeBurstPicker();
      }
    };
    window.addEventListener("keydown", window.__stillframeBurstEsc, true);
  }

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || !message.type) return false;
    if (message.type === "STILLFRAME_PREPARE_CAPTURE") {
      prepareFrameCapture(Boolean(message.skipSubs));
      sendResponse({ ok: true });
      return false;
    }
    if (message.type === "STILLFRAME_RESTORE_CAPTURE") {
      restorePreparedFrame();
      sendResponse({ ok: true });
      return false;
    }
    if (message.type === "STILLFRAME_TRIGGER_SUB_CAPTURE") {
      captureSubtitledPair(message.tabTitle, Boolean(message.deferSave)).then(sendResponse);
      return true;
    }
    if (message.type === "STILLFRAME_TRIGGER_CAPTURE") {
      captureClean(message.tabTitle, message).then(sendResponse);
      return true;
    }
    if (message.type === "STILLFRAME_SHOW_CAPTURE_REVIEW") {
      sendResponse({
        ok: showCaptureReview(message.shot, message.subtitledShot, Boolean(message.copyToClipboard)),
      });
      return false;
    }
    if (message.type === "STILLFRAME_SHOW_BURST_PICKER") {
      showBurstPicker(message.shots);
      sendResponse({ ok: true });
      return false;
    }
    if (message.type === "STILLFRAME_TOGGLE_SUBS") {
      sendResponse(toggleSubsQuick());
      return false;
    }
    if (message.type === "STILLFRAME_START_PICKER") {
      startElementPicker();
      sendResponse({ ok: true });
      return false;
    }
    if (message.type === "STILLFRAME_STOP_PICKER") {
      stopElementPicker();
      sendResponse({ ok: true });
      return false;
    }
    if (message.type === "STILLFRAME_PING") {
      sendResponse({
        ok: true,
        version: "1.0.1",
        subsHidden: subsForceHidden,
        host: (window.location.hostname || "").toLowerCase(),
      });
      return false;
    }
    return false;
  });

  loadSettings();
})();
