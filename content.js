(() => {
  "use strict";

  if (window.__stillframeLoaded) return;
  window.__stillframeLoaded = true;

  const STYLE_ID = "stillframe-hide-style";
  const TOGGLE_STYLE_ID = "stillframe-toggle-style";
  const PREPARE_STYLE_ID = "stillframe-prepare-style";
  const CLIP_SUBTITLE_STYLE_ID = "stillframe-clip-subs-style";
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
          clipDurationMs = StillframeShared.normalizeClipDuration(settings.clipDuration) * 1000;
          scanClipVideo();
        });
        chrome.storage.onChanged.addListener((changes, area) => {
          if (area !== "sync") return;
          for (const key of Object.keys(changes)) {
            settings[key] = changes[key].newValue;
          }
          if (changes.clipDuration) {
            clipDurationMs = StillframeShared.normalizeClipDuration(changes.clipDuration.newValue) * 1000;
            stopClipRecorder();
            clipFailure = "";
            scanClipVideo();
          }
          if (changes.clipBufferEnabled) {
            stopClipRecorder();
            clipFailure = "";
            scanClipVideo();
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
      css += [
        "video::-webkit-media-controls",
        "video::-webkit-media-controls-enclosure",
        "video::-webkit-media-controls-panel",
        "video::-webkit-media-controls-timeline",
        "video::-webkit-media-controls-current-time-display",
        "video::-webkit-media-controls-time-remaining-display",
        "video::-webkit-media-controls-play-button",
        "video::-webkit-media-controls-mute-button",
        "video::-webkit-media-controls-volume-slider",
        "video::-webkit-media-controls-fullscreen-button",
        "video::-internal-media-controls-overlay-cast-button",
      ].map((selector) => `${selector}{display:none!important;opacity:0!important;}`).join("");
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

  function openShadowRoots() {
    const roots = [document];
    for (let i = 0; i < roots.length; i += 1) {
      for (const element of roots[i].querySelectorAll("*")) {
        if (element.shadowRoot) roots.push(element.shadowRoot);
      }
    }
    return roots;
  }

  function allVideos() {
    return openShadowRoots().flatMap((root) => Array.from(root.querySelectorAll("video")));
  }

  function applyStyle(id, css) {
    removeStyle(id);
    if (!css) return;
    for (const root of openShadowRoots()) {
      const style = document.createElement("style");
      style.id = id;
      style.textContent = css;
      (root === document ? document.head || document.documentElement : root).appendChild(style);
    }
  }

  function removeStyle(id) {
    for (const root of openShadowRoots()) {
      for (const style of root.querySelectorAll("style")) {
        if (style.id === id) style.remove();
      }
    }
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
    const videos = scope ? [scope] : allVideos();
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
    return allVideos().filter((video) => {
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
            "--stillframe-bg": "#eef1f3",
            "--stillframe-surface": "#e2e8eb",
            "--stillframe-border": "#c0cbd0",
            "--stillframe-ink": "#20292d",
            "--stillframe-muted": "#5e6b71",
            "--stillframe-accent": "#527d87",
            "--stillframe-action-bg": "#527d87",
            "--stillframe-action-ink": "#ffffff",
          }
        : {
            "--stillframe-bg": "#1b1d21",
            "--stillframe-surface": "#111316",
            "--stillframe-border": "#383b42",
            "--stillframe-ink": "#e9eaec",
            "--stillframe-muted": "#a6a8af",
            "--stillframe-accent": "#8eb6bb",
            "--stillframe-action-bg": "#527d87",
            "--stillframe-action-ink": "#ffffff",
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

  async function visibleTabImage(mime, quality, cropRect = null) {
    const response = await sendMessage({ type: "STILLFRAME_CAPTURE_VISIBLE" });
    if (!response || !response.ok || !response.dataUrl) {
      throw new Error("visible-capture-failed");
    }
    const image = await loadImage(response.dataUrl);
    if (cropRect) {
      const crop = StillframeShared.mapCaptureRectToImage(
        cropRect,
        window.innerWidth,
        window.innerHeight,
        image.naturalWidth,
        image.naturalHeight,
      );
      if (!crop) throw new Error("selection-too-small");
      const canvas = document.createElement("canvas");
      canvas.width = crop.width;
      canvas.height = crop.height;
      canvas.getContext("2d").drawImage(
        image,
        crop.x,
        crop.y,
        crop.width,
        crop.height,
        0,
        0,
        crop.width,
        crop.height,
      );
      return {
        dataUrl: canvasToDataUrl(canvas, mime, quality),
        width: canvas.width,
        height: canvas.height,
      };
    }
    if (mime === "image/png") {
      return {
        dataUrl: response.dataUrl,
        width: image.naturalWidth,
        height: image.naturalHeight,
      };
    }
    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    canvas.getContext("2d").drawImage(image, 0, 0);
    return {
      dataUrl: canvasToDataUrl(canvas, mime, quality),
      width: canvas.width,
      height: canvas.height,
    };
  }

  async function selectCaptureArea() {
    if (document.fullscreenElement) {
      if (typeof document.exitFullscreen !== "function") {
        throw new Error("fullscreen-exit-failed");
      }
      try {
        await document.exitFullscreen();
      } catch {
        throw new Error("fullscreen-exit-failed");
      }
      if (document.fullscreenElement) throw new Error("fullscreen-exit-failed");
      await new Promise((resolve) => {
        window.requestAnimationFrame(() => window.requestAnimationFrame(resolve));
      });
    }

    return new Promise((resolve, reject) => {
      const overlay = document.createElement("div");
      const selection = document.createElement("div");
      const instructions = document.createElement("div");
      const cursorIndicator = document.createElement("div");
      const measurement = document.createElement("div");
      const previousFocus = document.activeElement;
      const restoreHiddenCursor = document.documentElement.classList.contains("stillframe-no-cursor");
      const supportsPopover = typeof overlay.showPopover === "function";
      let start = null;
      let settled = false;

      if (restoreHiddenCursor) {
        document.documentElement.classList.remove("stillframe-no-cursor");
      }

      Object.assign(overlay.style, {
        position: "fixed",
        inset: "0",
        zIndex: "2147483647",
        background: "rgba(8, 13, 17, 0.40)",
        cursor: "crosshair",
        touchAction: "none",
        userSelect: "none",
        outline: "none",
        width: "100vw",
        height: "100vh",
        maxWidth: "100vw",
        maxHeight: "100vh",
        margin: "0",
        padding: "0",
        border: "0",
        overflow: "visible",
      });
      overlay.style.setProperty("cursor", "crosshair", "important");
      if (supportsPopover) overlay.setAttribute("popover", "manual");
      overlay.tabIndex = -1;
      Object.assign(selection.style, {
        position: "fixed",
        display: "none",
        border: "2px solid #8eb6bb",
        background: "rgba(142, 182, 187, 0.11)",
        boxShadow: "0 0 0 1px rgba(11, 17, 13, 0.72)",
        pointerEvents: "none",
      });
      const corners = [
        { left: "0", top: "0", borderTop: "2px solid #fff", borderLeft: "2px solid #fff" },
        { right: "0", top: "0", borderTop: "2px solid #fff", borderRight: "2px solid #fff" },
        { left: "0", bottom: "0", borderBottom: "2px solid #fff", borderLeft: "2px solid #fff" },
        { right: "0", bottom: "0", borderBottom: "2px solid #fff", borderRight: "2px solid #fff" },
      ];
      for (const corner of corners) {
        const handle = document.createElement("span");
        Object.assign(handle.style, {
          position: "absolute",
          width: "9px",
          height: "9px",
          boxSizing: "border-box",
          filter: "drop-shadow(0 1px 1px rgba(0,0,0,.8))",
          ...corner,
        });
        selection.appendChild(handle);
      }
      Object.assign(instructions.style, {
        position: "fixed",
        top: "16px",
        left: "50%",
        transform: "translateX(-50%)",
        display: "flex",
        alignItems: "center",
        gap: "9px",
        padding: "8px 11px",
        border: "1px solid #4b5a5e",
        borderRadius: "7px",
        background: "#1b2326",
        color: "#e9edef",
        boxShadow: "0 5px 16px rgba(0, 0, 0, 0.28)",
        font: "500 13px/1.35 -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
        pointerEvents: "none",
        whiteSpace: "nowrap",
      });
      instructions.innerHTML =
        '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">' +
        '<path d="M5 2H2v3m9-3h3v3M2 11v3h3m9-3v3h-3" stroke="#8eb6bb" stroke-width="1.5" stroke-linecap="square"/>' +
        "</svg>" +
        '<span>Drag to select</span>' +
        '<kbd style="padding:2px 5px;border:1px solid #566267;border-radius:4px;color:#c5d2d4;font:10px ui-monospace,Consolas,monospace">Esc</kbd>' +
        '<span style="color:#aab4b7;font-size:11px">to cancel</span>';
      measurement.style.cssText =
        "position:fixed;left:0;top:0;z-index:2;display:none;padding:3px 6px;border:1px solid #4b5a5e;border-radius:4px;background:#1b2326;color:#e9edef;font:10px ui-monospace,Consolas,monospace;pointer-events:none;white-space:nowrap;box-shadow:0 2px 6px rgba(0,0,0,.24);";
      cursorIndicator.setAttribute("aria-hidden", "true");
      cursorIndicator.style.cssText =
        "position:fixed;left:0;top:0;z-index:2;display:none;width:32px;height:32px;transform:translate(-50%,-50%);pointer-events:none;filter:drop-shadow(0 1px 2px rgba(0,0,0,.75));";
      cursorIndicator.innerHTML =
        '<svg viewBox="0 0 32 32" width="32" height="32" aria-hidden="true">' +
        '<circle cx="16" cy="16" r="11" fill="none" stroke="#111820" stroke-width="4"/>' +
        '<circle cx="16" cy="16" r="11" fill="none" stroke="#fff" stroke-width="1.5"/>' +
        '<circle cx="16" cy="16" r="2.5" fill="#8eb6bb" stroke="#111820" stroke-width="1.5"/>' +
        "</svg>";
      overlay.append(selection, instructions, measurement, cursorIndicator);
      document.documentElement.appendChild(overlay);
      if (supportsPopover) overlay.showPopover();
      overlay.focus({ preventScroll: true });

      const stopEvent = (event) => {
        event.preventDefault();
        event.stopImmediatePropagation();
      };
      const clampPoint = (event) => ({
        x: Math.max(0, Math.min(window.innerWidth, event.clientX)),
        y: Math.max(0, Math.min(window.innerHeight, event.clientY)),
      });
      const updateCursor = (event) => {
        cursorIndicator.style.display = "block";
        cursorIndicator.style.left = `${event.clientX}px`;
        cursorIndicator.style.top = `${event.clientY}px`;
      };
      const updateSelection = (point) => {
        const left = Math.min(start.x, point.x);
        const top = Math.min(start.y, point.y);
        selection.style.display = "block";
        selection.style.left = `${left}px`;
        selection.style.top = `${top}px`;
        selection.style.width = `${Math.abs(point.x - start.x)}px`;
        selection.style.height = `${Math.abs(point.y - start.y)}px`;
        measurement.style.display = "block";
        measurement.style.left = `${left}px`;
        measurement.style.top = `${Math.max(8, top - 28)}px`;
        measurement.textContent =
          `${Math.round(Math.abs(point.x - start.x))} × ${Math.round(Math.abs(point.y - start.y))} px`;
      };
      const cleanup = () => {
        window.removeEventListener("pointerdown", onPointerDown, true);
        window.removeEventListener("pointermove", onPointerMove, true);
        window.removeEventListener("pointerup", onPointerUp, true);
        window.removeEventListener("pointercancel", onPointerCancel, true);
        window.removeEventListener("keydown", onKeyDown, true);
        overlay.remove();
        if (previousFocus && typeof previousFocus.focus === "function" && previousFocus.isConnected) {
          previousFocus.focus({ preventScroll: true });
        }
        if (restoreHiddenCursor) {
          document.documentElement.classList.add("stillframe-no-cursor");
        }
      };
      const finish = (error, rect) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (error) reject(new Error(error));
        else resolve(rect);
      };
      const onPointerDown = (event) => {
        stopEvent(event);
        updateCursor(event);
        if (!event.isPrimary || event.button !== 0) return;
        start = clampPoint(event);
        updateSelection(start);
      };
      const onPointerMove = (event) => {
        stopEvent(event);
        updateCursor(event);
        if (start) updateSelection(clampPoint(event));
      };
      const onPointerUp = (event) => {
        stopEvent(event);
        updateCursor(event);
        if (!start) return;
        const end = clampPoint(event);
        const rect = {
          x: Math.min(start.x, end.x),
          y: Math.min(start.y, end.y),
          width: Math.abs(end.x - start.x),
          height: Math.abs(end.y - start.y),
        };
        finish(rect.width < 8 || rect.height < 8 ? "selection-too-small" : null, rect);
      };
      const onPointerCancel = (event) => {
        stopEvent(event);
        finish("selection-cancelled");
      };
      const onKeyDown = (event) => {
        if (event.key !== "Escape") return;
        stopEvent(event);
        finish("selection-cancelled");
      };

      window.addEventListener("pointerdown", onPointerDown, true);
      window.addEventListener("pointermove", onPointerMove, true);
      window.addEventListener("pointerup", onPointerUp, true);
      window.addEventListener("pointercancel", onPointerCancel, true);
      window.addEventListener("keydown", onKeyDown, true);
    });
  }

  async function fullPageImage(mime, quality) {
    const root = document.documentElement;
    const documentScroller = document.scrollingElement || root;
    const documentHeight = Math.max(
      root.scrollHeight,
      document.body ? document.body.scrollHeight : 0,
      documentScroller.scrollHeight,
      window.innerHeight,
    );
    const viewportHeight = window.innerHeight;
    let scrollTarget = null;
    let targetRect = null;
    let pageHeight = documentHeight;

    const viewportArea = window.innerWidth * viewportHeight;
    for (const element of document.querySelectorAll("*")) {
      if (element === root || element === document.body || element === documentScroller) continue;
      const style = window.getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      const scrollableHeight = element.scrollHeight;
      if (
        !/(auto|scroll)/.test(style.overflowY) ||
        scrollableHeight <= element.clientHeight + 1 ||
        rect.width * rect.height < viewportArea * 0.35 ||
        rect.width < window.innerWidth * 0.55 ||
        rect.height < viewportHeight * 0.55 ||
        rect.left < 0 ||
        rect.top < 0 ||
        rect.right > window.innerWidth ||
        rect.bottom > viewportHeight
      ) continue;
      if (!scrollTarget || rect.width * rect.height > targetRect.width * targetRect.height) {
        scrollTarget = element;
        targetRect = rect;
        pageHeight = scrollableHeight;
      }
    }

    const originalX = window.scrollX;
    const originalY = window.scrollY;
    const originalTargetScrollTop = scrollTarget ? scrollTarget.scrollTop : 0;
    const previousTargetScrollBehavior = scrollTarget
      ? scrollTarget.style.getPropertyValue("scroll-behavior")
      : "";
    const previousTargetScrollPriority = scrollTarget
      ? scrollTarget.style.getPropertyPriority("scroll-behavior")
      : "";
    const captureViewportHeight = scrollTarget ? scrollTarget.clientHeight : viewportHeight;
    const previousScrollBehavior = root.style.getPropertyValue("scroll-behavior");
    const previousScrollPriority = root.style.getPropertyPriority("scroll-behavior");
    let canvas = null;
    let context = null;
    let scaleY = 1;
    let lastScrollY = -1;
    const repeatedChrome = [];

    function hideRepeatedChrome() {
      if (repeatedChrome.length) return;
      for (const element of document.querySelectorAll("*")) {
        if (element === scrollTarget || element === root || element === document.body) continue;
        const style = window.getComputedStyle(element);
        if (style.position !== "fixed" && style.position !== "sticky") continue;
        const rect = element.getBoundingClientRect();
        if (rect.width < window.innerWidth * 0.2 || rect.height < 1) continue;
        repeatedChrome.push({ element, visibility: element.style.visibility });
        element.style.visibility = "hidden";
      }
    }

    function restoreRepeatedChrome() {
      for (const entry of repeatedChrome) entry.element.style.visibility = entry.visibility;
      repeatedChrome.length = 0;
    }

    try {
      root.style.setProperty("scroll-behavior", "auto", "important");
      if (scrollTarget) scrollTarget.style.setProperty("scroll-behavior", "auto", "important");
      for (let y = 0; y < pageHeight; y += captureViewportHeight) {
        const scrollY = Math.min(y, Math.max(0, pageHeight - captureViewportHeight));
        if (scrollTarget) {
          scrollTarget.scrollTop = scrollY;
        } else {
          window.scrollTo(0, scrollY);
        }
        if (scrollY === lastScrollY) break;
        lastScrollY = scrollY;
        if (y > 0) hideRepeatedChrome();
        await nextPaint(80);
        const tile = await visibleTabImage("image/png", quality);
        const image = await loadImage(tile.dataUrl);
        if (!canvas) {
          scaleY = tile.height / window.innerHeight;
          const scaleX = tile.width / window.innerWidth;
          const outputWidth = scrollTarget
            ? Math.ceil(targetRect.width * scaleX)
            : tile.width;
          const outputHeight = Math.ceil(pageHeight * scaleY);
          if (outputWidth > 32767 || outputHeight > 32767 || outputWidth * outputHeight > 40000000) {
            throw new Error("page-too-large");
          }
          canvas = document.createElement("canvas");
          canvas.width = outputWidth;
          canvas.height = outputHeight;
          context = canvas.getContext("2d");
          if (!context) throw new Error("canvas-unavailable");
        }
        const top = Math.round(scrollY * scaleY);
        const sx = scrollTarget ? Math.max(0, Math.round(targetRect.left * tile.width / window.innerWidth)) : 0;
        const sy = scrollTarget ? Math.max(0, Math.round(targetRect.top * tile.height / window.innerHeight)) : 0;
        const sw = scrollTarget ? Math.min(canvas.width, image.naturalWidth - sx) : image.naturalWidth;
        const sh = Math.min(
          scrollTarget ? Math.round(captureViewportHeight * scaleY) : image.naturalHeight,
          image.naturalHeight - sy,
          canvas.height - top,
        );
        if (sw > 0 && sh > 0) {
          context.drawImage(image, sx, sy, sw, sh, 0, top, canvas.width, sh);
        }
      }
    } finally {
      restoreRepeatedChrome();
      window.scrollTo(originalX, originalY);
      if (scrollTarget) {
        scrollTarget.scrollTop = originalTargetScrollTop;
        if (previousTargetScrollBehavior) {
          scrollTarget.style.setProperty(
            "scroll-behavior",
            previousTargetScrollBehavior,
            previousTargetScrollPriority,
          );
        } else {
          scrollTarget.style.removeProperty("scroll-behavior");
        }
      }
      if (previousScrollBehavior) {
        root.style.setProperty("scroll-behavior", previousScrollBehavior, previousScrollPriority);
      } else {
        root.style.removeProperty("scroll-behavior");
      }
    }

    return {
      dataUrl: canvasToDataUrl(canvas, mime, quality),
      width: canvas.width,
      height: canvas.height,
    };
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
      if (settings.chooseLocation) throw new Error("download-failed");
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

  async function capturePageClean(tabTitle, options = {}) {
    if (capturing) return { ok: false, reason: "busy" };
    capturing = true;
    try {
      const cropRect = options.selectArea ? await selectCaptureArea() : null;
      if (cropRect) await nextPaint(80);
      const shotsCount = options.burst ? 3 : 1;
      const reviewCapture = Boolean(options.reviewCapture && shotsCount === 1);
      const ext = settings.format === "jpg" ? "jpg" : "png";
      const mime = ext === "jpg" ? "image/jpeg" : "image/png";
      let lastFilename = "";
      let lastDataUrl = "";
      let lastWidth = 0;
      let lastHeight = 0;
      let reviewShot = null;
      const burstShots = [];

      for (let i = 0; i < shotsCount; i += 1) {
        if (i > 0) await new Promise((resolve) => window.setTimeout(resolve, 240));
        const screenshot = options.fullPage
          ? await fullPageImage(mime, settings.quality)
          : await visibleTabImage(mime, settings.quality, cropRect);
        const filename = buildFilename(ext, {
          title: tabTitle || document.title,
          videoTime: 0,
        });

        if (shotsCount > 1) {
          burstShots.push({
            dataUrl: screenshot.dataUrl,
            filename,
            width: screenshot.width,
            height: screenshot.height,
          });
        } else if (reviewCapture) {
          reviewShot = {
            dataUrl: screenshot.dataUrl,
            filename,
            width: screenshot.width,
            height: screenshot.height,
          };
        } else {
          await saveImageFile(screenshot.dataUrl, filename);
        }

        lastFilename = filename;
        lastDataUrl = screenshot.dataUrl;
        lastWidth = screenshot.width;
        lastHeight = screenshot.height;
        if (settings.flash) flash();
      }

      if (shotsCount > 1) {
        const opened = await sendMessage({ type: "STILLFRAME_OPEN_BURST_PICKER", shots: burstShots });
        if (!opened || !opened.ok) {
          for (const shot of burstShots) await saveImageFile(shot.dataUrl, shot.filename);
          toast("Saved 3 screenshots.");
        }
        return { ok: true, method: "visible-tab", shots: shotsCount };
      }

      if (reviewShot) {
        const opened = await sendMessage({
          type: "STILLFRAME_OPEN_CAPTURE_REVIEW",
          shot: reviewShot,
          subtitledShot: null,
          copyToClipboard: settings.clipboard,
        });
        if (opened && opened.ok) {
          toast("Review your screenshot before saving.");
          return { ok: true, method: "visible-tab", shots: 1, review: true };
        }
        await saveImageFile(reviewShot.dataUrl, reviewShot.filename);
      }

      if (settings.clipboard && lastDataUrl) {
        try {
          await copyDataUrlToClipboard(lastDataUrl);
        } catch (error) {
          toast("Screenshot saved, but couldn't copy it to the clipboard.");
          return { ok: true, method: "visible-tab", shots: 1 };
        }
      }
      const captureArea = options.fullPage ? "full webpage" : "visible tab";
      toast(`Saved ${captureArea} (${lastWidth}x${lastHeight}): ${lastFilename}`);
      return {
        ok: true,
        method: options.fullPage ? "full-page" : "visible-tab",
        shots: 1,
        width: lastWidth,
        height: lastHeight,
      };
    } catch (error) {
      const reason = String((error && error.message) || error);
      toast(
        reason === "fullscreen-exit-failed"
          ? "Exit fullscreen and try area selection again."
          : reason === "selection-cancelled"
            ? "Area selection cancelled."
            : reason === "selection-too-small"
              ? "Select a larger area and try again."
              : "Couldn't take a screenshot of this page.",
      );
      return { ok: false, reason };
    } finally {
      capturing = false;
    }
  }

  async function captureClean(tabTitle, options = {}) {
    if (capturing) return { ok: false, reason: "busy" };
    if (options.pageCapture || options.fullPage || options.selectArea) {
      return capturePageClean(tabTitle, options);
    }
    const video = findMainVideo();
    if (!video) {
      return capturePageClean(tabTitle, options);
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
          method = "visible-tab";
          canvas = await visibleTabGrab(rect);
        } catch (e) {
          try {
            method = "canvas";
            canvas = canvasGrab(video);
          } catch (canvasError) {
            throw e;
          }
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
      "position:fixed;left:0;top:0;width:0;height:0;z-index:2147483646;pointer-events:none;border:2px dashed #8eb6bb;background:rgba(142,182,187,.11);border-radius:4px;display:none;box-sizing:border-box;",
    );
    document.documentElement.appendChild(box);

    let hud = null;
    if (window === window.top) {
      hud = document.createElement("div");
      hud.id = PICKER_HUD_ID;
      hud.textContent = "Stillframe · Hover to highlight, click to hide on this site · Esc to cancel";
      hud.setAttribute(
        "style",
        "position:fixed;left:50%;top:16px;transform:translateX(-50%);z-index:2147483647;pointer-events:none;background:var(--stillframe-bg);color:var(--stillframe-ink);border:1px solid var(--stillframe-border);border-radius:6px;padding:8px 12px;font:500 12px/1.4 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;box-shadow:0 8px 24px rgba(0,0,0,0.28);",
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
      "position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(7,9,12,.76);font:13px/1.5 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:var(--stillframe-ink);";
    applyUiTheme(host);

    const panel = document.createElement("section");
    panel.style.cssText =
      "display:flex;flex-direction:column;width:min(1040px,100%);max-height:calc(100vh - 32px);overflow:auto;padding:18px;border:1px solid var(--stillframe-border);border-radius:9px;background:var(--stillframe-bg);box-shadow:0 18px 54px rgba(0,0,0,.42);";

    const title = document.createElement("h2");
    title.id = `${CAPTURE_REVIEW_ID}-title`;
    title.textContent = "Review screenshot";
    title.style.cssText = "margin:0;font-size:18px;line-height:1.25;font-weight:650;letter-spacing:-.02em;";

    const header = document.createElement("div");
    header.style.cssText = "display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:12px;";

    const closeButton = document.createElement("button");
    closeButton.type = "button";
    closeButton.setAttribute("aria-label", "Close screenshot review");
    closeButton.title = "Close";
    closeButton.textContent = "×";
    closeButton.style.cssText =
      "display:grid;place-items:center;width:32px;height:32px;padding:0;border:1px solid var(--stillframe-border);border-radius:5px;background:transparent;color:var(--stillframe-muted);font:20px/1 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;cursor:pointer;";
    closeButton.addEventListener("click", closeCaptureReview);
    host.addEventListener("keydown", (event) => {
      if (event.key === "Escape") closeCaptureReview();
    });

    const image = document.createElement("img");
    image.src = shot.dataUrl;
    image.alt = "Screenshot preview";
    image.style.cssText =
      "display:block;width:100%;max-height:calc(100vh - 180px);object-fit:contain;background:var(--stillframe-surface);border:1px solid var(--stillframe-border);border-radius:5px;";

    const filename = document.createElement("p");
    filename.textContent = shot.filename;
    filename.style.cssText =
      "min-width:0;margin:10px 0 0;color:var(--stillframe-muted);font:11px/1.4 ui-monospace,Consolas,monospace;overflow-wrap:anywhere;";

    const note = document.createElement("p");
    note.textContent = subtitledShot ? "A copy with subtitles will be saved too." : "";
    note.style.cssText = "margin:4px 0 0;color:var(--stillframe-muted);font-size:11px;";

    const status = document.createElement("p");
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    status.style.cssText = "min-height:18px;margin:8px 0 0;color:var(--stillframe-accent);font-size:11px;";

    const actions = document.createElement("div");
    actions.style.cssText = "display:flex;flex-wrap:wrap;justify-content:flex-end;gap:7px;margin-top:8px;";

    const retakeButton = document.createElement("button");
    retakeButton.type = "button";
    retakeButton.textContent = "Retake";
    retakeButton.style.cssText =
      "min-height:36px;padding:0 12px;border:1px solid var(--stillframe-border);border-radius:5px;background:transparent;color:var(--stillframe-ink);font:inherit;font-size:12px;cursor:pointer;";

    const editButton = document.createElement("button");
    editButton.type = "button";
    editButton.textContent = "Recognize text / redact";
    editButton.style.cssText =
      "min-height:36px;padding:0 12px;border:1px solid var(--stillframe-border);border-radius:5px;background:var(--stillframe-surface);color:var(--stillframe-ink);font:inherit;font-size:12px;cursor:pointer;";
    editButton.addEventListener("click", async () => {
      editButton.disabled = true;
      status.textContent = "Opening the local image editor...";
      const result = await sendMessage({ type: "STILLFRAME_OPEN_IMAGE_EDITOR", shot });
      if (result && result.ok) {
        closeCaptureReview();
      } else {
        editButton.disabled = false;
        status.textContent = "Could not open the image editor. The screenshot has not been changed.";
      }
    });

    const saveButton = document.createElement("button");
    saveButton.type = "button";
    saveButton.textContent = "Save screenshot";
    saveButton.style.cssText =
      "min-height:36px;padding:0 14px;border:1px solid var(--stillframe-action-bg);border-radius:5px;background:var(--stillframe-action-bg);color:var(--stillframe-action-ink);font:600 12px/1.4 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;cursor:pointer;";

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

    actions.append(editButton, retakeButton, saveButton);
    header.append(title, closeButton);
    panel.append(header, image, filename, note, status, actions);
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
      "position:fixed;left:50%;bottom:20px;transform:translateX(-50%);z-index:2147483647;width:min(560px,calc(100vw - 32px));background:var(--stillframe-bg);color:var(--stillframe-ink);border:1px solid var(--stillframe-border);border-radius:7px;padding:11px;box-shadow:0 16px 42px rgba(0,0,0,0.38);font:12px/1.4 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;",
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
        "display:flex;flex-direction:column;padding:0;border:1px solid var(--stillframe-border);border-radius:5px;background:var(--stillframe-surface);color:var(--stillframe-ink);overflow:hidden;cursor:pointer;text-align:left;",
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

  let clipDurationMs = StillframeShared.DEFAULTS.clipDuration * 1000;
  let clipVideo = null;
  let clipStream = null;
  let clipBuffer = null;
  let clipMimeType = "";
  let clipFailure = "";
  let clipScanTimer = 0;
  let clipExporting = false;
  let nextClipCapture = null;

  function clipRecorderOptions(mimeType, width, height) {
    const pixelsPerSecond = Math.max(1, width * height * 60);
    const videoBitsPerSecond = Math.min(100_000_000, Math.max(20_000_000, Math.round(pixelsPerSecond * 0.32)));
    const options = { videoBitsPerSecond, audioBitsPerSecond: 320_000 };
    if (mimeType) options.mimeType = mimeType;
    return options;
  }

  function clipBufferMetrics() {
    if (!clipBuffer) return { bufferedMs: 0, ready: false };
    const status = clipBuffer.getStatus();
    return {
      bufferedMs: status.bufferedMs,
      ready: status.state === "ready",
      reason: status.reason,
    };
  }

  function clipStatus() {
    if (!clipVideo || !clipVideo.isConnected) {
      return {
        ok: true,
        state: "unavailable",
        reason: clipFailure || "no-video",
        bufferedMs: 0,
        durationMs: clipDurationMs,
      };
    }
    if (clipFailure) {
      return { ok: true, state: "unavailable", reason: clipFailure, bufferedMs: 0, durationMs: clipDurationMs };
    }
    const metrics = settings.clipBufferEnabled
      ? clipBufferMetrics()
      : { bufferedMs: 0, ready: false };
    if (nextClipCapture) {
      return {
        ok: true,
        state: "recording-next",
        bufferedMs: metrics.bufferedMs,
        remainingMs: Math.max(0, nextClipCapture.endsAt - performance.now()),
        durationMs: clipDurationMs,
        canSaveLast: false,
        subtitlesHidden: Boolean(settings.hideSubs),
      };
    }
    if (clipExporting) return { ok: true, state: "exporting", durationMs: clipDurationMs };
    if (!settings.clipBufferEnabled) {
      return {
        ok: true,
        state: "buffer-disabled",
        reason: "buffer-disabled",
        bufferedMs: 0,
        durationMs: clipDurationMs,
        canRecordNext: !clipVideo.paused && !clipVideo.ended,
      };
    }
    if (metrics.reason) {
      return {
        ok: true,
        state: "unavailable",
        reason: metrics.reason,
        bufferedMs: metrics.bufferedMs,
        durationMs: clipDurationMs,
      };
    }
    if (metrics.ready) {
      return { ok: true, state: "ready", bufferedMs: metrics.bufferedMs, durationMs: clipDurationMs };
    }
    if (clipBuffer) {
      return { ok: true, state: "buffering", bufferedMs: metrics.bufferedMs, durationMs: clipDurationMs };
    }
    if (clipVideo.paused || clipVideo.ended) {
      return { ok: true, state: "paused", bufferedMs: metrics.bufferedMs, durationMs: clipDurationMs };
    }
    return {
      ok: true,
      state: "unavailable",
      reason: "recorder-stopped",
      bufferedMs: metrics.bufferedMs,
      durationMs: clipDurationMs,
    };
  }

  function stopClipRecorder() {
    const stream = clipStream;
    const buffer = clipBuffer;
    clipBuffer = null;
    clipStream = null;
    buffer?.stop(true);
    stream?.getTracks().forEach((track) => track.stop());
  }

  function finishNextClip(result) {
    const task = nextClipCapture;
    if (!task) return;
    nextClipCapture = null;
    task.aborted = true;
    window.clearTimeout(task.timer);
    restoreStore(task.trackMemory);
    removeStyle(CLIP_SUBTITLE_STYLE_ID);
    if (task.stream) {
      if (task.recorder && task.recorder.state !== "inactive") {
        task.recorder.addEventListener("stop", () => {
          task.stream.getTracks().forEach((track) => track.stop());
        }, { once: true });
        try {
          task.recorder.stop();
        } catch (error) {
          task.stream.getTracks().forEach((track) => track.stop());
        }
      } else {
        task.stream.getTracks().forEach((track) => track.stop());
      }
    }
    if (result) task.resolve(result);
  }

  function completeNextClip(task, result) {
    if (nextClipCapture !== task || task.aborted) return;
    nextClipCapture = null;
    window.clearTimeout(task.timer);
    restoreStore(task.trackMemory);
    removeStyle(CLIP_SUBTITLE_STYLE_ID);
    if (task.stream) task.stream.getTracks().forEach((track) => track.stop());
    task.resolve(result);
  }

  function recordNextClip() {
    if (clipExporting) return Promise.resolve({ ok: false, reason: "already-exporting" });
    if (nextClipCapture) return Promise.resolve({ ok: false, reason: "already-recording" });
    if (!clipVideo || clipVideo.paused || clipVideo.ended) {
      return Promise.resolve({ ok: false, reason: "not-playing" });
    }
    if (!StillframeShared.isMediaRecorderAvailable(window)) {
      return Promise.resolve({ ok: false, reason: "recorder-unsupported" });
    }

    const video = clipVideo;
    const captureStream = video.captureStream || video.mozCaptureStream;
    if (typeof captureStream !== "function") {
      return Promise.resolve({ ok: false, reason: "stream-unsupported" });
    }

    let stream;
    let recorder;
    try {
      stream = captureStream.call(video);
      const mimeType = StillframeShared.selectRecordingMimeType(window.MediaRecorder);
      recorder = new MediaRecorder(stream, clipRecorderOptions(mimeType, video.videoWidth, video.videoHeight));
    } catch (error) {
      stream?.getTracks().forEach((track) => track.stop());
      return Promise.resolve({
        ok: false,
        reason: error && error.message === "stream-unsupported" ? "stream-unsupported" : "protected-stream",
      });
    }

    const trackMemory = [];
    snapshotInto(trackMemory, video);
    muteStore(trackMemory);
    applyStyle(CLIP_SUBTITLE_STYLE_ID, buildCSS({
      subs: Boolean(settings.hideSubs),
      ui: true,
      cursor: true,
    }));
    const durationSeconds = (clipDurationMs / 1000).toFixed(0);
    toast(settings.hideSubs
      ? `Recording the next ${durationSeconds} seconds; subtitles temporarily hidden.`
      : `Recording the next ${durationSeconds} seconds.`);

    return new Promise((resolve) => {
      const task = {
        resolve,
        video,
        stream,
        recorder,
        chunks: [],
        aborted: false,
        stopping: false,
        trackMemory,
        startedAt: performance.now(),
        endsAt: performance.now() + clipDurationMs,
        timer: 0,
      };
      nextClipCapture = task;
      recorder.addEventListener("dataavailable", (event) => {
        if (event.data && event.data.size) task.chunks.push(event.data);
      });
      recorder.addEventListener("error", () => {
        finishNextClip({ ok: false, reason: "protected-stream" });
      }, { once: true });
      recorder.addEventListener("stop", async () => {
        if (task.aborted || nextClipCapture !== task) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        try {
          const mimeType = recorder.mimeType || task.chunks.find((chunk) => chunk.type)?.type || "video/webm";
          let blob = new Blob(task.chunks, { type: mimeType });
          if (mimeType.includes("webm")) {
            if (typeof globalThis.ysFixWebmDuration !== "function") {
              const error = new Error("duration-fixer-unavailable");
              error.reason = "duration-fixer-unavailable";
              throw error;
            }
            blob = await globalThis.ysFixWebmDuration(
              blob,
              Math.max(1, performance.now() - task.startedAt),
              { logger: false },
            );
          }
          const clip = await buildClipResult(
            blob,
            mimeType,
            video && Number.isFinite(video.currentTime) ? video.currentTime : 0,
          );
          completeNextClip(task, clip);
        } catch (error) {
          completeNextClip(task, {
            ok: false,
            reason: error && error.reason === "duration-fixer-unavailable"
              ? error.reason
              : "export-failed",
          });
        }
      }, { once: true });

      try {
        recorder.start(200);
      } catch (error) {
        finishNextClip({ ok: false, reason: "protected-stream" });
        return;
      }
      task.timer = window.setTimeout(() => {
        if (nextClipCapture !== task) return;
        task.stopping = true;
        try {
          recorder.stop();
        } catch (error) {
          finishNextClip({ ok: false, reason: "record-failed" });
        }
      }, clipDurationMs);
    });
  }

  function startClipRecorder(video) {
    if (!settings.clipBufferEnabled) return;
    if (clipBuffer && clipVideo === video) return;
    if (clipFailure) return;
    if (clipVideo !== video) stopClipRecorder();
    clipVideo = video;

    if (!StillframeShared.isMediaRecorderAvailable(window)) {
      clipFailure = "recorder-unsupported";
      return;
    }

    const captureStream = video.captureStream || video.mozCaptureStream;
    if (typeof captureStream !== "function") {
      clipFailure = "stream-unsupported";
      return;
    }

    try {
      clipStream = captureStream.call(video);
      if (!clipStream.getVideoTracks().some((track) => track.readyState === "live")) {
        clipFailure = "stream-unsupported";
        stopClipRecorder();
        return;
      }
      clipMimeType = StillframeShared.selectRecordingMimeType(window.MediaRecorder);
      clipBuffer = StillframeRollingClip.createBuffer(clipStream, {
        durationMs: clipDurationMs,
        mimeType: clipMimeType,
        width: video.videoWidth,
        height: video.videoHeight,
        onFailure: (reason) => {
          clipFailure = reason;
          finishNextClip({ ok: false, reason });
          window.setTimeout(() => stopClipRecorder(), 0);
        },
      });
      clipFailure = "";
      clipBuffer.start();
    } catch (error) {
      clipFailure = "protected-stream";
      stopClipRecorder();
    }
  }

  function scanClipVideo() {
    if (nextClipCapture && nextClipCapture.stopping) return;
    const videos = allVideos();
    const candidate = videos
      .filter((video) => {
        const rect = video.getBoundingClientRect();
        return video.isConnected && video.videoWidth > 0 && rect.width > 0 && rect.height > 0;
      })
      .map((video) => {
        const rect = video.getBoundingClientRect();
        const area = rect.width * rect.height;
        return { video, score: area * (!video.paused && !video.ended && video.readyState >= 2 ? 2 : 1) };
      })
      .sort((a, b) => b.score - a.score)[0]?.video || null;

    if (!candidate) {
      finishNextClip({ ok: false, reason: "video-stopped" });
      stopClipRecorder();
      clipVideo = null;
      clipFailure = "";
      return;
    }
    if (candidate !== clipVideo) {
      finishNextClip({ ok: false, reason: "video-stopped" });
      stopClipRecorder();
      clipVideo = candidate;
      clipFailure = "";
    }
    if (StillframeShared.shouldBufferVideo(settings.clipBufferEnabled, candidate)) {
      startClipRecorder(candidate);
    } else if (clipBuffer) {
      if (settings.clipBufferEnabled) finishNextClip({ ok: false, reason: "video-stopped" });
      stopClipRecorder();
    }
  }

  function handleClipPlaybackChange(event) {
    if (event.target instanceof HTMLVideoElement) {
      if (event.type === "play" || event.type === "playing") clipFailure = "";
      scanClipVideo();
    }
  }

  function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.addEventListener("load", () => {
        const dataUrl = String(reader.result || "");
        const marker = ";base64,";
        const markerIndex = dataUrl.indexOf(marker);
        if (markerIndex < 0) {
          resolve(dataUrl);
          return;
        }
        const safeMime = String(blob.type || "application/octet-stream").split(";", 1)[0];
        resolve(`data:${safeMime}${marker}${dataUrl.slice(markerIndex + marker.length)}`);
      });
      reader.addEventListener("error", () => reject(new Error("Clip export could not be read.")));
      reader.readAsDataURL(blob);
    });
  }

  async function buildClipResult(blob, mimeType, videoTime) {
    const actualMimeType = String(blob.type || mimeType || "").toLowerCase();
    const extension = actualMimeType.includes("mp4") ? "mp4" : actualMimeType.includes("ogg") ? "ogv" : "webm";
    if (!blob.size) return { ok: false, reason: "empty-clip" };
    const dataUrl = await blobToDataUrl(blob);
    const filename = StillframeShared.buildCaptureFilename(settings.filename, {
      title: document.title,
      videoTime,
      extension,
    });
    return { ok: true, dataUrl, filename, mimeType: actualMimeType || mimeType };
  }

  async function exportClip() {
    if (clipExporting) return { ok: false, reason: "already-exporting" };
    const status = clipStatus();
    if (status.state !== "ready") return { ok: false, ...status };
    clipExporting = true;
    const buffer = clipBuffer;
    try {
      const snapshot = await buffer.snapshot();
      const output = await StillframeRollingClip.renderRecentClip(snapshot, {
        mimeType: clipMimeType,
        hasAudio: Boolean(clipStream && clipStream.getAudioTracks().some((track) => track.readyState === "live")),
      });
      return buildClipResult(
        output.blob,
        output.mimeType,
        clipVideo && Number.isFinite(clipVideo.currentTime) ? clipVideo.currentTime : 0,
      );
    } catch (error) {
      const reason = error && error.reason
        ? error.reason
        : ["buffer-incomplete", "buffer-limit", "decode-failed", "encode-failed", "invalid-output",
          "audio-unsupported", "duration-fixer-unavailable", "stream-unsupported", "recorder-unsupported",
          "empty-clip"].includes(error && error.message)
          ? error.message
          : "export-failed";
      return { ok: false, reason };
    } finally {
      clipExporting = false;
      if (clipBuffer === buffer && clipVideo && !clipVideo.paused && !clipVideo.ended) {
        buffer.resume();
      }
    }
  }
  function startClipBuffering() {
    document.addEventListener("play", handleClipPlaybackChange, true);
    document.addEventListener("playing", handleClipPlaybackChange, true);
    document.addEventListener("pause", handleClipPlaybackChange, true);
    document.addEventListener("ended", handleClipPlaybackChange, true);
    clipScanTimer = window.setInterval(scanClipVideo, 500);
    window.addEventListener("pagehide", () => {
      window.clearInterval(clipScanTimer);
      finishNextClip({ ok: false, reason: "page-closed" });
      stopClipRecorder();
      clipVideo = null;
    }, { once: true });
    scanClipVideo();
  }

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || !message.type) return false;
    if (message.type === "STILLFRAME_CLIP_STATUS") {
      sendResponse(clipStatus());
      return false;
    }
    if (message.type === "STILLFRAME_EXPORT_CLIP") {
      exportClip()
        .then(sendResponse)
        .catch(() => sendResponse({ ok: false, reason: "export-failed" }));
      return true;
    }
    if (message.type === "STILLFRAME_RECORD_NEXT_CLIP") {
      recordNextClip()
        .then(sendResponse)
        .catch(() => sendResponse({ ok: false, reason: "record-failed" }));
      return true;
    }
    if (message.type === "STILLFRAME_CLIP_DOWNLOAD_RESULT") {
      toast(message.ok ? "Clip download started." : "Couldn't save the clip.");
      return false;
    }
    if (message.type === "STILLFRAME_CLIP_COMMAND_STATUS") {
      toast(message.message || "Clip shortcut could not run.");
      return false;
    }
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
  startClipBuffering();
})();
