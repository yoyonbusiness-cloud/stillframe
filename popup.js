/**
 * Stillframe — popup logic
 * Loads / saves settings from chrome.storage.sync, queries active tab video
 * status, reads live command shortcuts, and triggers clean captures.
 */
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
        burst: false,
        trimBars: false,
        dualShot: false,
        format: "png",
        quality: 0.92,
        filename: "stillframe-{date}-{time}",
      };

  const hasChrome = typeof chrome !== "undefined" && Boolean(chrome.runtime);
  const $ = (selector) => document.querySelector(selector);

  const statusEl = $("#status");
  const sourceBadge = $("#sourceBadge");
  const sourceText = $("#sourceText");
  const captureBtn = $("#capture");
  const toggleBtn = $("#toggleSubs");
  const toggleLabel = $("#toggleSubsLabel");
  const qualityRow = $("#qualityRow");
  const qualityInput = $("#quality");
  const qualityVal = $("#qualityVal");
  const filenameInput = $("#filename");
  const filenamePreview = $("#filenamePreview");
  const captureKbd = $("#captureKbd");
  const toggleKbd = $("#toggleKbd");
  const openShortcutsBtn = $("#openShortcuts");
  const pickOverlayBtn = $("#pickOverlay");
  const clearCustomBtn = $("#clearCustom");

  let statusTimer = 0;
  let currentFormat = DEFAULTS.format;
  let subsHidden = false;
  let activeHosts = [];
  let activeTabTitle = "Sample-Episode";
  let activeVideoTime = 862;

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
      /* ignore */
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
      sourceBadge.dataset.state = "empty";
      sourceText.textContent = "No video";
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
        files: ["content.js"],
      });
    } catch (e) {
      // Already injected, or a child frame rejected injection.
    }
    try {
      return await chrome.tabs.sendMessage(tab.id, message);
    } catch (e) {
      setStatus("Reload tab to use Stillframe.", "warn");
      return null;
    }
  }

  function applySettings(settings) {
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

    qualityInput.value = Math.round(settings.quality * 100);
    qualityVal.textContent = `${qualityInput.value}%`;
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
    chrome.commands.getAll((commands) => {
      if (!Array.isArray(commands)) return;
      for (const cmd of commands) {
        if (cmd.name === "clean-capture" && cmd.shortcut) {
          captureKbd.textContent = cmd.shortcut;
        } else if (cmd.name === "toggle-subs" && cmd.shortcut) {
          toggleKbd.textContent = cmd.shortcut;
        }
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
          clearCustomBtn.textContent = `Clear ${count}`;
        } else {
          clearCustomBtn.hidden = true;
        }
      }
    } catch (e) {
      paintSourceBadge({ ok: false, reason: "status-failed" });
    }
  }

  // --- init ---
  if (hasChrome && chrome.storage && chrome.storage.sync) {
    chrome.storage.sync.get(DEFAULTS, (items) => {
      applySettings({ ...DEFAULTS, ...items });
    });
  } else {
    applySettings({ ...DEFAULTS });
  }

  refreshCommands();
  refreshTabStatus();

  // --- token insertion ---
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

  // --- actions ---
  captureBtn.addEventListener("click", async () => {
    if (!hasChrome) {
      setStatus("Saved (preview).", "ok");
      return;
    }
    captureBtn.disabled = true;
    setStatus("Capturing…");
    let res = null;
    try {
      res = await chrome.runtime.sendMessage({ type: "STILLFRAME_CAPTURE_ACTIVE_TAB" });
    } catch (e) {
      captureBtn.disabled = false;
      setStatus("Capture service unavailable.", "warn");
      return;
    }
    captureBtn.disabled = false;

    if (res && res.ok) {
      setStatus("Frame saved.", "ok");
      window.setTimeout(() => window.close(), 420);
    } else if (res && res.reason === "no-video") {
      setStatus("No video found.", "warn");
      paintSourceBadge({ ok: true, hasVideo: false });
    } else if (res && res.reason === "restricted-page") {
      setStatus("Blocked on this page.", "warn");
      paintSourceBadge({ ok: false, reason: "restricted-page" });
    } else {
      setStatus("Capture failed.", "warn");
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
      setStatus("Picker runs on live tabs.");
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
