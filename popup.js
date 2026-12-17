(() => {
  "use strict";

  const DEFAULTS = window.StillframeShared
    ? window.StillframeShared.DEFAULTS
    : {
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
      };

  const hasChrome = typeof chrome !== "undefined" && Boolean(chrome.runtime);
  const previewParams = new URLSearchParams(window.location.search);
  const previewTheme = previewParams.get("previewTheme");
  if (previewParams.get("showcase") === "1") {
    document.documentElement.dataset.showcase = "true";
  }
  if (!hasChrome && (previewTheme === "dark" || previewTheme === "light")) {
    DEFAULTS.theme = previewTheme;
  }
  const $ = (selector) => document.querySelector(selector);

  const statusEl = $("#status");
  const sourceBadge = $("#sourceBadge");
  const sourceText = $("#sourceText");
  const themeToggleBtn = $("#themeToggle");
  const captureBtn = $("#capture");
  const captureScopeInput = $("#captureScope");
  const saveClipBtn = $("#saveClip");
  const recordNextClipBtn = $("#recordNextClip");
  const clipStatusEl = $("#clipStatus");
  const clipMeter = $("#clipMeter");
  const clipMeterFill = $("#clipMeterFill");
  const clipBufferValue = $("#clipBufferValue");
  const toggleBtn = $("#toggleSubs");
  const toggleLabel = $("#toggleSubsLabel");
  const qualityRow = $("#qualityRow");
  const qualityInput = $("#quality");
  const qualityVal = $("#qualityVal");
  const filenameInput = $("#filename");
  const filenamePreview = $("#filenamePreview");
  const captureKbd = $("#captureKbd");
  const saveClipKbd = $("#saveClipKbd");
  const recordNextClipKbd = $("#recordNextClipKbd");
  const toggleKbd = $("#toggleKbd");
  const openShortcutsBtn = $("#openShortcuts");
  const pickOverlayBtn = $("#pickOverlay");
  const clearCustomBtn = $("#clearCustom");

  let statusTimer = 0;
  let currentFormat = DEFAULTS.format;
  let subsHidden = false;
  let activeHosts = [];
  let activeTabTitle = "Sample episode";
  let activeVideoTime = 862;
  let clipSaving = false;
  let clipDurationMs = Math.max(1, Number(DEFAULTS.clipDuration) || 5) * 1000;

  function updateClipMeter(res) {
    const state = res && res.state ? res.state : "unavailable";
    const reportedDurationMs = Number(res && res.durationMs);
    if (Number.isFinite(reportedDurationMs) && reportedDurationMs > 0) {
      clipDurationMs = reportedDurationMs;
    }
    let bufferedMs = Number(res && res.bufferedMs) || 0;
    if (state === "ready") bufferedMs = clipDurationMs;
    if (state === "recording-next") {
      const remainingMs = Math.max(0, Number(res.remainingMs) || 0);
      bufferedMs = clipDurationMs - Math.min(clipDurationMs, remainingMs);
    }
    bufferedMs = Math.max(0, Math.min(clipDurationMs, bufferedMs));

    clipMeter.dataset.state = state;
    clipMeter.setAttribute("aria-valuemax", String(clipDurationMs));
    clipMeter.setAttribute("aria-valuenow", String(Math.round(bufferedMs)));
    clipMeter.setAttribute(
      "aria-valuetext",
      state === "unavailable"
        ? "Buffer unavailable"
        : `${(bufferedMs / 1000).toFixed(1)} of ${(clipDurationMs / 1000).toFixed(0)} seconds buffered`,
    );
    clipMeterFill.style.width = `${(bufferedMs / clipDurationMs) * 100}%`;
    clipBufferValue.textContent = state === "unavailable"
      ? "Unavailable"
      : `${(bufferedMs / 1000).toFixed(1)} / ${(clipDurationMs / 1000).toFixed(0)} sec`;
  }

  function paintTheme(theme) {
    const isLight = theme === "light";
    document.documentElement.dataset.theme = isLight ? "light" : "dark";
    themeToggleBtn.setAttribute("aria-label", `Switch to ${isLight ? "dark" : "light"} theme`);
    themeToggleBtn.setAttribute("aria-pressed", isLight ? "true" : "false");
  }

  function setStatus(message, tone = "") {
    statusEl.textContent = message;
    if (tone) {
      statusEl.dataset.tone = tone;
    } else {
      delete statusEl.dataset.tone;
    }
    window.clearTimeout(statusTimer);
    if (message) {
      statusTimer = window.setTimeout(() => {
        statusEl.textContent = "";
        delete statusEl.dataset.tone;
      }, 2600);
    }
  }

  function save(patch) {
    if (!hasChrome || !chrome.storage || !chrome.storage.sync) return;
    try {
      chrome.storage.sync.set(patch);
    } catch (e) {
    }
  }

  function pad2(value) {
    return String(value).padStart(2, "0");
  }

  function renderFilenamePreview(template, format) {
    if (window.StillframeShared) {
      filenamePreview.textContent = window.StillframeShared.buildCaptureFilename(template, {
        format,
        counter: 1,
        title: activeTabTitle,
        videoTime: activeVideoTime,
      });
      return;
    }
    const now = new Date();
    const tokens = {
      "{date}": now.getFullYear() + pad2(now.getMonth() + 1) + pad2(now.getDate()),
      "{time}": pad2(now.getHours()) + pad2(now.getMinutes()) + pad2(now.getSeconds()),
      "{ts}": String(now.getTime()),
      "{n}": "1",
    };
    let name = (template || DEFAULTS.filename).trim() || "stillframe";
    for (const token of Object.keys(tokens)) {
      name = name.split(token).join(tokens[token]);
    }
    name = name.replace(/[\\/:*?"<>|]+/g, "-").replace(/\s+/g, " ").trim() || "stillframe";
    const ext = format === "jpg" ? "jpg" : "png";
    filenamePreview.textContent = `${name}.${ext}`;
  }

  function paintFormat(format) {
    currentFormat = format === "jpg" ? "jpg" : "png";
    document.querySelectorAll("[data-format]").forEach((button) => {
      button.classList.toggle("on", button.dataset.format === currentFormat);
    });
    qualityRow.hidden = currentFormat !== "jpg";
    renderFilenamePreview(filenameInput.value, currentFormat);
  }

  function paintSubsState(hidden) {
    subsHidden = Boolean(hidden);
    toggleBtn.setAttribute("aria-pressed", subsHidden ? "true" : "false");
    toggleLabel.textContent = subsHidden ? "Subtitles hidden" : "Hide subtitles";
  }

  function paintSourceBadge(res) {
    if (!res) {
      sourceBadge.dataset.state = "idle";
      sourceText.textContent = "Preview";
      return;
    }
    if (!res.ok) {
      sourceBadge.dataset.state = "restricted";
      sourceText.textContent = res.reason === "restricted-page" ? "Restricted" : "No tab";
      return;
    }
    if (!res.hasVideo) {
      sourceBadge.dataset.state = "ready";
      sourceText.textContent = "Page";
      return;
    }
    sourceBadge.dataset.state = "ready";
    const dims = res.width && res.height ? `${res.width}x${res.height}` : "Video";
    sourceText.textContent = res.playing ? `${dims}` : `${dims} paused`;
  }

  async function activeTab() {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    return tabs[0];
  }

  async function sendToActiveTab(message) {
    if (!hasChrome || !chrome.tabs) return null;
    const tab = await activeTab();
    if (!tab || tab.id == null) {
      setStatus("No active tab.", "warn");
      return null;
    }
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id, allFrames: true },
        files: [
          "shared.js",
          "rolling-clip.js",
          "vendor/fix-webm-duration/fix-webm-duration.js",
          "content.js",
        ],
      });
    } catch (e) {
    }
    try {
      return await chrome.tabs.sendMessage(tab.id, message);
    } catch (e) {
      setStatus("Reload tab to use Stillframe.", "warn");
      return null;
    }
  }

  function applySettings(settings) {
    paintTheme(settings.theme);
    captureScopeInput.value = window.StillframeShared &&
      window.StillframeShared.isValidCaptureScope(settings.captureScope)
      ? settings.captureScope
      : "tab";
    captureScopeInput.addEventListener("change", () => {
      save({ captureScope: captureScopeInput.value });
    });
    document.querySelectorAll("[data-key]").forEach((input) => {
      input.checked = Boolean(settings[input.dataset.key]);
      input.addEventListener("change", () => {
        save({ [input.dataset.key]: input.checked });
      });
    });

    paintFormat(settings.format);
    document.querySelectorAll("[data-format]").forEach((button) => {
      button.addEventListener("click", () => {
        paintFormat(button.dataset.format);
        save({ format: button.dataset.format });
      });
    });

    const storedQuality = Number(settings.quality);
    const quality = storedQuality === 0.92
      ? 1
      : Math.max(0.6, Math.min(1, Number.isFinite(storedQuality) ? storedQuality : 1));
    qualityInput.value = Math.round(quality * 100);
    qualityVal.textContent = `${qualityInput.value}%`;
    if (quality !== storedQuality) save({ quality });
    qualityInput.addEventListener("input", () => {
      qualityVal.textContent = `${qualityInput.value}%`;
      save({ quality: Number(qualityInput.value) / 100 });
    });

    filenameInput.value = settings.filename;
    renderFilenamePreview(filenameInput.value, currentFormat);

    let filenameTimer = 0;
    filenameInput.addEventListener("input", () => {
      renderFilenamePreview(filenameInput.value, currentFormat);
      window.clearTimeout(filenameTimer);
      filenameTimer = window.setTimeout(() => {
        save({ filename: filenameInput.value || DEFAULTS.filename });
      }, 400);
    });
  }

  function refreshCommands() {
    if (!hasChrome || !chrome.commands || !chrome.commands.getAll) return;
    const labels = {
      "clean-capture": captureKbd,
      "toggle-subs": toggleKbd,
      "save-last-clip": saveClipKbd,
      "record-next-clip": recordNextClipKbd,
    };
    Object.values(labels).forEach((label) => {
      label.textContent = "Not set";
    });
    chrome.commands.getAll((commands) => {
      if (!Array.isArray(commands)) return;
      for (const cmd of commands) {
        const label = labels[cmd.name];
        if (label) label.textContent = cmd.shortcut || "Not set";
      }
    });
  }

  async function refreshTabStatus() {
    if (!hasChrome) {
      paintSourceBadge(null);
      return;
    }
    try {
      const res = await chrome.runtime.sendMessage({ type: "STILLFRAME_GET_STATUS" });
      paintSourceBadge(res);
      if (res && res.ok) {
        paintSubsState(res.subsHidden);
        activeHosts = Array.isArray(res.hosts) ? res.hosts : [];
        if (res.tabTitle) activeTabTitle = res.tabTitle;
        if (typeof res.videoTime === "number") activeVideoTime = res.videoTime;
        renderFilenamePreview(filenameInput.value, currentFormat);
        const count = Number(res.customRulesCount || 0);
        if (count > 0) {
          clearCustomBtn.hidden = false;
          clearCustomBtn.textContent = `Clear ${count} rules`;
        } else {
          clearCustomBtn.hidden = true;
        }
      }
    } catch (e) {
      paintSourceBadge({ ok: false, reason: "status-failed" });
    }
  }

  function showClipStatus(res) {
    updateClipMeter(res);
    if (!res || (!res.ok && !res.state)) {
      saveClipBtn.disabled = true;
      recordNextClipBtn.disabled = true;
      const reasons = {
        "no-tab": "No active tab.",
        "no-video": "No HTML5 video found on this tab.",
        "restricted-page": "Clipping unavailable on this page.",
        "reload-tab": "Reload this tab to start buffering.",
        "download-failed": "Download failed. Check Chrome's Downloads permission.",
        "export-failed": "Could not prepare this clip.",
        "buffer-incomplete": "The recent clip buffer has a gap. Keep the video playing and try again.",
        "buffer-limit": "Clip buffering stopped because the browser memory limit was reached.",
        "decode-failed": "The buffered video could not be decoded into a clip.",
        "encode-failed": "Chrome could not encode the recent clip.",
        "invalid-output": "The exported clip failed duration or playback validation.",
        "audio-unsupported": "Audio was available but could not be preserved in the exported clip.",
        "duration-fixer-unavailable": "Could not finalize the WebM duration metadata.",
        "empty-clip": "No clip data is available to save.",
        "not-playing": `Play an HTML5 video to record the next ${(clipDurationMs / 1000).toFixed(0)} seconds.`,
        "already-recording": "A next-five-seconds recording is already in progress.",
        "already-exporting": "A recent clip is already being prepared.",
        "video-stopped": "Video stopped before the clip was complete.",
        "protected-stream": "Stream may be protected or restricted.",
      };
      clipStatusEl.textContent = reasons[res && res.reason] || "Clip buffer unavailable.";
      clipStatusEl.dataset.tone = "warn";
      return;
    }

    const reasons = {
      "recorder-unsupported": "Clipping unavailable: recording is not supported here.",
      "stream-unsupported": "This video stream cannot be captured.",
      "buffer-incomplete": "The recent clip buffer has a gap. Keep the video playing and try again.",
      "buffer-limit": "Clip buffering stopped because the browser memory limit was reached.",
      "decode-failed": "The buffered video could not be decoded into a clip.",
      "encode-failed": "Chrome could not encode the recent clip.",
      "invalid-output": "The exported clip failed duration or playback validation.",
      "audio-unsupported": "Audio was available but could not be preserved in the exported clip.",
      "duration-fixer-unavailable": "Could not finalize the WebM duration metadata.",
      "protected-stream": "Stream may be protected or restricted.",
      "recorder-stopped": "Recorder stopped. Play the video to try again.",
      "no-video": "No HTML5 video found on this tab.",
    };
    if (res.state === "ready") {
      saveClipBtn.disabled = false;
      recordNextClipBtn.disabled = false;
      clipStatusEl.textContent = `Ready — last ${(clipDurationMs / 1000).toFixed(0)} seconds buffered.`;
      clipStatusEl.dataset.tone = "ok";
    } else if (res.state === "buffering") {
      saveClipBtn.disabled = true;
      recordNextClipBtn.disabled = false;
      const seconds = (Number(res.bufferedMs || 0) / 1000).toFixed(1);
      const duration = (clipDurationMs / 1000).toFixed(0);
      clipStatusEl.textContent = `Buffering last ${duration} seconds (${seconds}s ready).`;
      clipStatusEl.dataset.tone = "";
    } else if (res.state === "buffer-disabled") {
      saveClipBtn.disabled = true;
      recordNextClipBtn.disabled = !res.canRecordNext;
      clipStatusEl.textContent = res.canRecordNext
        ? "Background buffering is off. Enable it above to save the previous clip; you can still record the next clip."
        : "Background buffering is off. Enable it above to save the previous clip, or play a video to record the next clip.";
      clipStatusEl.dataset.tone = "";
    } else if (res.state === "recording-next") {
      saveClipBtn.disabled = !res.canSaveLast;
      recordNextClipBtn.disabled = true;
      const seconds = Math.max(0, Number(res.remainingMs || 0) / 1000).toFixed(1);
      clipStatusEl.textContent = res.subtitlesHidden
        ? `Recording next clip (${seconds}s); subtitles temporarily hidden.`
        : `Recording next clip (${seconds}s).`;
      clipStatusEl.dataset.tone = "";
    } else if (res.state === "exporting") {
      saveClipBtn.disabled = true;
      recordNextClipBtn.disabled = true;
      clipStatusEl.textContent = "Preparing the recent clip…";
      clipStatusEl.dataset.tone = "";
    } else if (res.state === "paused") {
      saveClipBtn.disabled = true;
      recordNextClipBtn.disabled = true;
      clipStatusEl.textContent = "Play an HTML5 video to start buffering.";
      clipStatusEl.dataset.tone = "";
    } else {
      saveClipBtn.disabled = true;
      recordNextClipBtn.disabled = true;
      clipStatusEl.textContent = reasons[res.reason] || "Clip buffer unavailable.";
      clipStatusEl.dataset.tone = "warn";
    }
  }

  async function refreshClipStatus() {
    if (clipSaving) return;
    if (!hasChrome) {
      showClipStatus({ ok: false, reason: "no-video" });
      return;
    }
    try {
      const res = await chrome.runtime.sendMessage({ type: "STILLFRAME_GET_CLIP_STATUS" });
      showClipStatus(res);
    } catch (error) {
      showClipStatus({ ok: false, reason: "restricted-page" });
    }
  }

  if (hasChrome && chrome.storage && chrome.storage.sync) {
    chrome.storage.sync.get(DEFAULTS, (items) => {
      applySettings({ ...DEFAULTS, ...items });
    });
  } else {
    applySettings({ ...DEFAULTS });
  }

  if (hasChrome && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
      if (!message || message.type !== "STILLFRAME_CLOSE_AREA_POPUP") return false;
      sendResponse({ ok: true });
      window.close();
      return false;
    });
  }

  refreshCommands();
  refreshTabStatus();
  refreshClipStatus();
  window.setInterval(refreshClipStatus, 1000);

  themeToggleBtn.addEventListener("click", () => {
    const nextTheme = document.documentElement.dataset.theme === "light" ? "dark" : "light";
    paintTheme(nextTheme);
    save({ theme: nextTheme });
  });

  document.querySelectorAll(".mode-button").forEach((button) => {
    button.addEventListener("click", () => {
      const mode = button.dataset.mode;
      document.querySelectorAll(".mode-button").forEach((item) => {
        const active = item === button;
        item.classList.toggle("is-active", active);
        item.setAttribute("aria-pressed", String(active));
      });
      document.querySelectorAll(".capture-deck").forEach((deck) => {
        deck.hidden = deck.dataset.view !== mode;
      });
    });
  });

  document.querySelectorAll(".token-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const token = btn.dataset.token || "";
      const start = filenameInput.selectionStart ?? filenameInput.value.length;
      const end = filenameInput.selectionEnd ?? filenameInput.value.length;
      const before = filenameInput.value.slice(0, start);
      const after = filenameInput.value.slice(end);
      filenameInput.value = before + token + after;
      const nextPos = start + token.length;
      filenameInput.focus();
      filenameInput.setSelectionRange(nextPos, nextPos);
      renderFilenamePreview(filenameInput.value, currentFormat);
      save({ filename: filenameInput.value || DEFAULTS.filename });
    });
  });

  captureBtn.addEventListener("click", async () => {
    if (!hasChrome) {
      setStatus("Screenshot saved.", "ok");
      return;
    }
    captureBtn.disabled = true;
    setStatus(
      captureScopeInput.value === "area" ? "Select an area in the page; press Esc to cancel." : "Taking screenshot...",
      "ok",
    );
    let res = null;
    try {
      res = await chrome.runtime.sendMessage({
        type: "STILLFRAME_CAPTURE_ACTIVE_TAB",
        captureScope: captureScopeInput.value,
      });
    } catch (e) {
      captureBtn.disabled = false;
      setStatus("Capture service unavailable.", "warn");
      return;
    }
    captureBtn.disabled = false;

    if (res && res.ok) {
      setStatus(
        res.windowCapture
          ? res.overlaysPrepared
            ? "Choose your page’s Chrome window, not the Stillframe helper."
            : "Choose the page’s Chrome window; overlays may remain visible."
          : res.review
            ? "Review screenshot in tab."
            : "Screenshot saved.",
        "ok",
      );
      window.setTimeout(() => window.close(), 420);
    } else if (res && res.reason === "no-video") {
      setStatus("No video found on this tab.", "warn");
      paintSourceBadge({ ok: true, hasVideo: false });
    } else if (res && res.reason === "restricted-page") {
      setStatus("Chrome blocks page capture here. Allow Stillframe site access or choose Whole browser window.", "warn");
      paintSourceBadge({ ok: false, reason: "restricted-page" });
    } else if (res && res.reason === "page-too-large") {
      setStatus("Page is too large for full-page capture. Try visible tab.", "warn");
    } else if (res && (res.reason === "capture-failed" || res.reason === "visible-capture-failed")) {
      setStatus("Chrome couldn't capture a page section. Try again or choose Tab only.", "warn");
    } else if (res && res.reason === "window-open-failed") {
      setStatus("Couldn't open the window-capture picker.", "warn");
    } else if (res && res.reason === "selection-cancelled") {
      setStatus("Area selection cancelled.", "warn");
    } else if (res && res.reason === "selection-too-small") {
      setStatus("Select a larger area and try again.", "warn");
    } else if (res && res.reason === "fullscreen-exit-failed") {
      setStatus("Could not exit fullscreen to choose an area. Exit fullscreen and try again.", "warn");
    } else if (res && res.reason === "popup-close-failed") {
      setStatus("Could not switch to area selection. Try again.", "warn");
    } else {
      setStatus("Screenshot failed.", "warn");
    }
  });

  saveClipBtn.addEventListener("click", async () => {
    if (!hasChrome || clipSaving) return;
    clipSaving = true;
    saveClipBtn.disabled = true;
    recordNextClipBtn.disabled = true;
    clipStatusEl.textContent = "Saving clip…";
    clipStatusEl.dataset.tone = "";
    try {
      const res = await chrome.runtime.sendMessage({ type: "STILLFRAME_SAVE_CLIP" });
      if (res && res.ok) {
        clipStatusEl.textContent = "Clip download started.";
        clipStatusEl.dataset.tone = "ok";
      } else {
        showClipStatus(res);
      }
    } catch (error) {
      clipStatusEl.textContent = "Clip could not be saved.";
      clipStatusEl.dataset.tone = "warn";
    } finally {
      clipSaving = false;
      window.setTimeout(refreshClipStatus, 1800);
    }
  });

  recordNextClipBtn.addEventListener("click", async () => {
    if (!hasChrome || clipSaving) return;
    clipSaving = true;
    saveClipBtn.disabled = true;
    recordNextClipBtn.disabled = true;
    const hideSubs = Boolean(document.querySelector('[data-key="hideSubs"]')?.checked);
    clipStatusEl.textContent = hideSubs
      ? `Recording next ${(clipDurationMs / 1000).toFixed(0)} seconds; subtitles temporarily hidden…`
      : `Recording next ${(clipDurationMs / 1000).toFixed(0)} seconds…`;
    clipStatusEl.dataset.tone = "";
    try {
      const res = await chrome.runtime.sendMessage({ type: "STILLFRAME_RECORD_NEXT_CLIP" });
      if (res && res.ok) {
        clipStatusEl.textContent = "Clip download started.";
        clipStatusEl.dataset.tone = "ok";
      } else {
        showClipStatus(res);
      }
    } catch (error) {
      clipStatusEl.textContent = "Clip could not be recorded.";
      clipStatusEl.dataset.tone = "warn";
    } finally {
      clipSaving = false;
      window.setTimeout(refreshClipStatus, 1800);
    }
  });

  toggleBtn.addEventListener("click", async () => {
    if (!hasChrome) {
      paintSubsState(!subsHidden);
      setStatus(subsHidden ? "Subtitles hidden." : "Subtitles shown.");
      return;
    }
    const res = await sendToActiveTab({ type: "STILLFRAME_TOGGLE_SUBS" });
    if (res && res.ok && !res.debounced) {
      paintSubsState(res.hidden);
      setStatus(res.hidden ? "Subtitles hidden." : "Subtitles restored.");
    }
  });

  openShortcutsBtn.addEventListener("click", () => {
    if (hasChrome && chrome.tabs && chrome.tabs.create) {
      chrome.tabs.create({ url: "chrome://extensions/shortcuts" });
    }
  });

  pickOverlayBtn.addEventListener("click", async () => {
    if (!hasChrome) {
      setStatus("Pick an overlay on an open video tab.");
      return;
    }
    const res = await chrome.runtime.sendMessage({ type: "STILLFRAME_START_PICKER" });
    if (res && res.ok) {
      window.close();
    } else {
      setStatus("Blocked on this page.", "warn");
    }
  });

  clearCustomBtn.addEventListener("click", () => {
    if (!hasChrome || !chrome.storage || !chrome.storage.sync || !activeHosts.length) return;
    chrome.storage.sync.get({ siteRules: {} }, (stored) => {
      const nextRules = { ...(stored.siteRules || {}) };
      for (const h of activeHosts) delete nextRules[h];
      chrome.storage.sync.set({ siteRules: nextRules }, () => {
        clearCustomBtn.hidden = true;
        setStatus("Site rules cleared.", "ok");
      });
    });
  });
})();
