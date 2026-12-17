
importScripts("shared.js");

const DEFAULTS = {
  ...StillframeShared.DEFAULTS,
  captureCombo: { alt: true, ctrl: false, meta: false, shift: true, key: "s" },
  toggleCombo: { alt: true, ctrl: false, meta: false, shift: true, key: "h" },
};
const WINDOW_CAPTURE_STORAGE_KEY = "stillframeWindowCaptures";
const EDITOR_DB_NAME = "stillframe-image-editor";
const EDITOR_DB_STORE = "screenshots";
const VISIBLE_CAPTURE_INTERVAL_MS = 550;
let visibleCaptureLastAt = 0;
let visibleCaptureQueue = Promise.resolve();

chrome.runtime.onInstalled.addListener(async (details) => {
  if (details.reason === "install") {
    try {
      const current = await chrome.storage.sync.get(DEFAULTS);
      await chrome.storage.sync.set({ ...DEFAULTS, ...current });
    } catch (e) {
    }
  }
});

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function captureVisibleTab(windowId) {
  const capture = async () => {
    const waitMs = Math.max(0, VISIBLE_CAPTURE_INTERVAL_MS - (Date.now() - visibleCaptureLastAt));
    if (waitMs) await delay(waitMs);
    visibleCaptureLastAt = Date.now();
    return new Promise((resolve) => {
      chrome.tabs.captureVisibleTab(windowId, { format: "png" }, (dataUrl) => {
        const error = chrome.runtime.lastError;
        if (error || !dataUrl) {
          resolve({ ok: false, reason: "capture-failed" });
        } else {
          resolve({ ok: true, dataUrl });
        }
      });
    });
  };
  const result = visibleCaptureQueue.then(capture, capture);
  visibleCaptureQueue = result.then(() => undefined, () => undefined);
  return result;
}

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tab;
}

async function ensureContentScripts(tabId) {
  try {
    await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      files: [
        "shared.js",
        "rolling-clip.js",
        "vendor/fix-webm-duration/fix-webm-duration.js",
        "content.js",
      ],
    });
    return true;
  } catch (injectError) {
    try {
      await chrome.tabs.sendMessage(tabId, { type: "STILLFRAME_PING" }, { frameId: 0 });
      return true;
    } catch (e) {
      return false;
    }
  }
}

async function videoFrames(tabId) {
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: () => {
        const roots = [document];
        const videos = [];
        for (let i = 0; i < roots.length; i += 1) {
          const root = roots[i];
          videos.push(...root.querySelectorAll("video"));
          for (const element of root.querySelectorAll("*")) {
            if (element.shadowRoot) roots.push(element.shadowRoot);
          }
        }
        const candidates = videos
          .map((video) => {
            const rect = video.getBoundingClientRect();
            const visible =
              rect.width > 160 &&
              rect.height > 90 &&
              rect.bottom > 0 &&
              rect.right > 0 &&
              rect.top < innerHeight &&
              rect.left < innerWidth;
            if (!visible) return null;
            const area = rect.width * rect.height;
            const playing = !video.paused && !video.ended && video.readyState >= 2;
            return {
              area,
              playing,
              width: video.videoWidth || Math.round(rect.width),
              height: video.videoHeight || Math.round(rect.height),
              videoTime: Number.isFinite(video.currentTime) ? video.currentTime : 0,
              host: (window.location.hostname || "").toLowerCase(),
              score: area * (playing ? 2 : 1),
            };
          })
          .filter(Boolean)
          .sort((a, b) => b.score - a.score);
        return candidates[0] || null;
      },
    });
    return (results || [])
      .filter((entry) => entry.result)
      .sort((a, b) => b.result.score - a.result.score);
  } catch (e) {
    return [];
  }
}

async function broadcast(tabId, message) {
  try {
    await chrome.tabs.sendMessage(tabId, message);
  } catch (e) {
  }
}

async function restoreWindowCapture(windowId, fallbackTabId) {
  const stored = await chrome.storage.local.get({ [WINDOW_CAPTURE_STORAGE_KEY]: {} });
  const pending = { ...(stored[WINDOW_CAPTURE_STORAGE_KEY] || {}) };
  const tabId = pending[windowId] == null ? fallbackTabId : pending[windowId];
  if (tabId == null) return;
  delete pending[windowId];
  await chrome.storage.local.set({ [WINDOW_CAPTURE_STORAGE_KEY]: pending });
  await broadcast(tabId, { type: "STILLFRAME_RESTORE_CAPTURE" });
}

chrome.windows.onRemoved.addListener((windowId) => {
  restoreWindowCapture(windowId).catch((error) => {
    console.error("Stillframe could not restore the page after window capture.", error);
  });
});

async function startWindowCapture(tab) {
  if (!tab || tab.id == null) return { ok: false, reason: "no-tab" };
  const overlaysPrepared = await ensureContentScripts(tab.id);
  if (overlaysPrepared) {
    await broadcast(tab.id, { type: "STILLFRAME_PREPARE_CAPTURE" });
    await delay(160);
  }
  const url = new URL(chrome.runtime.getURL("capture-window.html"));
  url.searchParams.set("tabId", String(tab.id));
  url.searchParams.set("title", tab.title || "");
  url.searchParams.set("overlaysPrepared", String(overlaysPrepared));

  let openedWindowId = null;
  try {
    const captureWindow = await chrome.windows.create({
      url: url.href,
      type: "popup",
      width: 760,
      height: 440,
    });
    if (!captureWindow || captureWindow.id == null) {
      if (overlaysPrepared) await broadcast(tab.id, { type: "STILLFRAME_RESTORE_CAPTURE" });
      return { ok: false, reason: "window-open-failed" };
    }
    openedWindowId = captureWindow.id;
    const stored = await chrome.storage.local.get({ [WINDOW_CAPTURE_STORAGE_KEY]: {} });
    const pending = { ...(stored[WINDOW_CAPTURE_STORAGE_KEY] || {}) };
    pending[captureWindow.id] = tab.id;
    await chrome.storage.local.set({ [WINDOW_CAPTURE_STORAGE_KEY]: pending });
    try {
      await chrome.windows.get(captureWindow.id);
    } catch (error) {
      await restoreWindowCapture(captureWindow.id, tab.id);
      return { ok: false, reason: "window-open-failed" };
    }
    return { ok: true, windowCapture: true, overlaysPrepared };
  } catch (error) {
    if (openedWindowId != null) {
      try {
        await chrome.windows.remove(openedWindowId);
      } catch (closeError) {
        console.error("Stillframe could not close the capture window.", closeError);
      }
    }
    if (overlaysPrepared) await broadcast(tab.id, { type: "STILLFRAME_RESTORE_CAPTURE" });
    return { ok: false, reason: "window-open-failed" };
  }
}

async function dispatchCapture(tab, captureScopeOverride, options = {}) {
  if (!tab || tab.id == null) return { ok: false, reason: "no-tab" };
  const tabId = tab.id;

  let capturePrefs = {
    dualShot: false,
    hideSubs: true,
    burst: false,
    reviewCapture: false,
    captureScope: "auto",
  };
  try {
    capturePrefs = await chrome.storage.sync.get({
      dualShot: false,
      hideSubs: true,
      burst: false,
      reviewCapture: false,
      captureScope: "auto",
    });
  } catch (e) {
  }
  const captureScope = StillframeShared.isValidCaptureScope(captureScopeOverride)
    ? captureScopeOverride
    : StillframeShared.isValidCaptureScope(capturePrefs.captureScope)
      ? capturePrefs.captureScope
      : "auto";
  if (captureScope === "window") return startWindowCapture(tab);
  if (!(await ensureContentScripts(tabId))) return { ok: false, reason: "restricted-page" };

  const reviewCapture = Boolean(capturePrefs.reviewCapture && !capturePrefs.burst);
  if (captureScope === "area" || captureScope === "tab" || captureScope === "full-page") {
    try {
      await broadcast(tabId, { type: "STILLFRAME_PREPARE_CAPTURE" });
      await delay(120);
      if (captureScope === "area" && options.closePopup) {
        let closeResult;
        try {
          closeResult = await chrome.runtime.sendMessage({
            type: "STILLFRAME_CLOSE_AREA_POPUP",
          });
        } catch (error) {
          console.error("Stillframe could not close the area-selection popup.", error);
          return { ok: false, reason: "popup-close-failed" };
        }
        if (!closeResult || !closeResult.ok) {
          return { ok: false, reason: "popup-close-failed" };
        }
      }
      const result = await chrome.tabs.sendMessage(
        tabId,
        {
          type: "STILLFRAME_TRIGGER_CAPTURE",
          tabTitle: tab.title || "",
          reviewCapture,
          burst: Boolean(capturePrefs.burst),
          pageCapture: true,
          selectArea: captureScope === "area",
          fullPage: captureScope === "full-page",
        },
        { frameId: 0 },
      );
      return result || { ok: false, reason: "no-response" };
    } catch (error) {
      return { ok: false, reason: "no-response" };
    } finally {
      await broadcast(tabId, { type: "STILLFRAME_RESTORE_CAPTURE" });
    }
  }

  const candidates = await videoFrames(tabId);
  const target = candidates[0];
  let subtitledShot = null;

  try {
    if (!target) {
      await broadcast(tabId, { type: "STILLFRAME_PREPARE_CAPTURE" });
      await delay(120);
      const result = await chrome.tabs.sendMessage(
        tabId,
        {
          type: "STILLFRAME_TRIGGER_CAPTURE",
          tabTitle: tab.title || "",
          reviewCapture,
          burst: Boolean(capturePrefs.burst),
        },
        { frameId: 0 },
      );
      return result || { ok: false, reason: "no-response" };
    }

    if (capturePrefs.dualShot && capturePrefs.hideSubs && !capturePrefs.burst) {
      await broadcast(tabId, { type: "STILLFRAME_PREPARE_CAPTURE", skipSubs: true });
      await delay(90);
      try {
        const result = await chrome.tabs.sendMessage(
          tabId,
          {
            type: "STILLFRAME_TRIGGER_SUB_CAPTURE",
            tabTitle: tab.title || "",
            deferSave: reviewCapture,
          },
          { frameId: target.frameId },
        );
        if (reviewCapture && result && result.ok && result.dataUrl) {
          subtitledShot = {
            dataUrl: result.dataUrl,
            filename: result.filename,
          };
        }
      } catch (e) {
      }
    }

    await broadcast(tabId, { type: "STILLFRAME_PREPARE_CAPTURE" });
    await delay(120);

    return await chrome.tabs.sendMessage(
      tabId,
      {
        type: "STILLFRAME_TRIGGER_CAPTURE",
        tabTitle: tab.title || "",
        reviewCapture,
        burst: Boolean(capturePrefs.burst),
        subtitledShot,
      },
      { frameId: target.frameId },
    );
  } catch (e) {
    return { ok: false, reason: "no-response" };
  } finally {
    await broadcast(tabId, { type: "STILLFRAME_RESTORE_CAPTURE" });
  }
}

async function dispatchToggle(tab) {
  if (!tab || tab.id == null) return { ok: false, reason: "no-tab" };
  if (!(await ensureContentScripts(tab.id))) return { ok: false, reason: "restricted-page" };
  try {
    await chrome.tabs.sendMessage(tab.id, { type: "STILLFRAME_TOGGLE_SUBS" });
    return { ok: true };
  } catch (e) {
    return { ok: false, reason: "no-response" };
  }
}

async function getTabStatus(tab) {
  if (!tab || tab.id == null) return { ok: false, reason: "no-tab" };
  const ready = await ensureContentScripts(tab.id);
  if (!ready) return { ok: false, reason: "restricted-page" };

  const candidates = await videoFrames(tab.id);
  const top = candidates[0]?.result || null;
  let subsHidden = false;
  try {
    const ping = await chrome.tabs.sendMessage(tab.id, { type: "STILLFRAME_PING" }, { frameId: 0 });
    subsHidden = Boolean(ping && ping.subsHidden);
  } catch (e) {
  }

  let topHost = "";
  try {
    topHost = tab.url ? new URL(tab.url).hostname.toLowerCase() : "";
  } catch (e) {
    topHost = "";
  }
  const hosts = Array.from(new Set([topHost, top?.host || ""].filter(Boolean)));
  let customRulesCount = 0;
  try {
    const stored = await chrome.storage.sync.get({ siteRules: {} });
    const siteRules = stored.siteRules && typeof stored.siteRules === "object" ? stored.siteRules : {};
    for (const h of hosts) {
      if (Array.isArray(siteRules[h])) customRulesCount += siteRules[h].length;
    }
  } catch (e) {
  }

  return {
    ok: true,
    hasVideo: Boolean(top),
    playing: Boolean(top && top.playing),
    width: top ? top.width : 0,
    height: top ? top.height : 0,
    videoTime: top ? top.videoTime : 0,
    tabTitle: tab.title || "",
    subsHidden,
    hosts,
    customRulesCount,
  };
}

async function startPicker(tab) {
  if (!tab || tab.id == null) return { ok: false, reason: "no-tab" };
  const ready = await ensureContentScripts(tab.id);
  if (!ready) return { ok: false, reason: "restricted-page" };
  await broadcast(tab.id, { type: "STILLFRAME_START_PICKER" });
  return { ok: true };
}

async function getClipTarget(tab) {
  if (!tab || tab.id == null) return { ok: false, reason: "no-tab" };
  if (!(await ensureContentScripts(tab.id))) return { ok: false, reason: "restricted-page" };
  const candidates = await videoFrames(tab.id);
  if (!candidates.length) return { ok: false, reason: "no-video" };
  return { ok: true, tabId: tab.id, frameId: candidates[0].frameId };
}

async function getClipStatus(tab) {
  const target = await getClipTarget(tab);
  if (!target.ok) return target;
  try {
    return await chrome.tabs.sendMessage(
      target.tabId,
      { type: "STILLFRAME_CLIP_STATUS" },
      { frameId: target.frameId },
    );
  } catch (error) {
    return { ok: false, reason: "reload-tab" };
  }
}

async function downloadFile(url, filename) {
  const { chooseLocation } = await chrome.storage.sync.get({ chooseLocation: false });
  return new Promise((resolve) => {
    chrome.downloads.download(
      { url, filename, saveAs: Boolean(chooseLocation) },
      (downloadId) => {
        if (chrome.runtime.lastError || downloadId == null) {
          resolve({ ok: false, reason: "download-failed" });
        } else {
          resolve({ ok: true, downloadId });
        }
      },
    );
  });
}

function openEditorDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(EDITOR_DB_NAME, 1);
    request.addEventListener("upgradeneeded", () => {
      request.result.createObjectStore(EDITOR_DB_STORE, { keyPath: "id" });
    });
    request.addEventListener("success", () => resolve(request.result), { once: true });
    request.addEventListener("error", () => reject(request.error || new Error("Editor storage unavailable.")), {
      once: true,
    });
  });
}

async function storeEditorShot(shot) {
  const db = await openEditorDatabase();
  const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  await new Promise((resolve, reject) => {
    const transaction = db.transaction(EDITOR_DB_STORE, "readwrite");
    const store = transaction.objectStore(EDITOR_DB_STORE);
    const cutoff = Date.now() - 10 * 60 * 1000;
    const cursorRequest = store.openCursor();
    cursorRequest.addEventListener("success", () => {
      const cursor = cursorRequest.result;
      if (!cursor) return;
      if (cursor.value.createdAt < cutoff) cursor.delete();
      cursor.continue();
    });
    const request = store.add({ id, shot, createdAt: Date.now() });
    request.addEventListener("error", () => reject(request.error || new Error("Screenshot storage failed.")), {
      once: true,
    });
    transaction.addEventListener("complete", resolve, { once: true });
    transaction.addEventListener("error", () => reject(transaction.error || new Error("Screenshot storage failed.")), {
      once: true,
    });
  }).finally(() => db.close());
  return id;
}

async function deleteEditorShot(id) {
  const db = await openEditorDatabase();
  await new Promise((resolve, reject) => {
    const transaction = db.transaction(EDITOR_DB_STORE, "readwrite");
    transaction.objectStore(EDITOR_DB_STORE).delete(id);
    transaction.addEventListener("complete", resolve, { once: true });
    transaction.addEventListener("error", () => reject(transaction.error || new Error("Screenshot cleanup failed.")), {
      once: true,
    });
  }).finally(() => db.close());
}

async function takeEditorShot(id) {
  const db = await openEditorDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(EDITOR_DB_STORE, "readwrite");
    const store = transaction.objectStore(EDITOR_DB_STORE);
    const request = store.get(id);
    let result;
    request.addEventListener("success", () => {
      const entry = request.result;
      if (!entry || Date.now() - entry.createdAt > 10 * 60 * 1000) {
        store.delete(id);
        result = { ok: false, reason: "editor-shot-expired" };
        return;
      }
      store.delete(id);
      result = { ok: true, shot: entry.shot };
    }, { once: true });
    request.addEventListener("error", () => reject(request.error || new Error("Screenshot storage failed.")), {
      once: true,
    });
    transaction.addEventListener("complete", () => resolve(result), { once: true });
    transaction.addEventListener("error", () => {
      reject(transaction.error || new Error("Screenshot storage failed."));
    }, { once: true });
    transaction.addEventListener("abort", () => {
      reject(transaction.error || new Error("Screenshot storage failed."));
    }, { once: true });
  }).finally(() => db.close());
}

async function openImageEditor(shot) {
  if (!shot || typeof shot.dataUrl !== "string" || typeof shot.filename !== "string") {
    return { ok: false, reason: "invalid-screenshot" };
  }
  const id = await storeEditorShot(shot);
  const url = new URL(chrome.runtime.getURL("image-editor.html"));
  url.searchParams.set("id", id);
  return new Promise((resolve) => {
    chrome.tabs.create({ url: url.href }, (tab) => {
      if (chrome.runtime.lastError || !tab) {
        deleteEditorShot(id)
          .then(() => resolve({ ok: false, reason: "editor-open-failed" }))
          .catch(() => resolve({ ok: false, reason: "editor-cleanup-failed" }));
      } else {
        resolve({ ok: true });
      }
    });
  });
}

async function downloadClipForTarget(target, clip) {
  const result = await downloadFile(clip.dataUrl, clip.filename);
  try {
    await chrome.tabs.sendMessage(
      target.tabId,
      { type: "STILLFRAME_CLIP_DOWNLOAD_RESULT", ok: result.ok },
      { frameId: target.frameId },
    );
  } catch (error) {
  }
  return result;
}

async function dispatchSaveClip(tab) {
  const target = await getClipTarget(tab);
  if (!target.ok) return target;
  let clip;
  try {
    clip = await chrome.tabs.sendMessage(
      target.tabId,
      { type: "STILLFRAME_EXPORT_CLIP" },
      { frameId: target.frameId },
    );
  } catch (error) {
    return { ok: false, reason: "reload-tab" };
  }
  if (!clip || !clip.ok) return clip || { ok: false, reason: "export-failed" };
  return downloadClipForTarget(target, clip);
}

async function dispatchRecordNextClip(tab) {
  const target = await getClipTarget(tab);
  if (!target.ok) return target;
  let clip;
  try {
    clip = await chrome.tabs.sendMessage(
      target.tabId,
      { type: "STILLFRAME_RECORD_NEXT_CLIP" },
      { frameId: target.frameId },
    );
  } catch (error) {
    return { ok: false, reason: "reload-tab" };
  }
  if (!clip || !clip.ok) return clip || { ok: false, reason: "record-failed" };
  return downloadClipForTarget(target, clip);
}

async function reportClipCommandFailure(tab, result) {
  if (!tab || tab.id == null || !result || result.ok || result.reason === "download-failed") return;
  const messages = {
    "no-video": "No HTML5 video found for clip capture.",
    "buffer-disabled": "Enable Buffer while video plays in Stillframe to save the previous clip.",
    "restricted-page": "Chrome blocks clipping on this page.",
    "reload-tab": "Reload the tab before using the clip shortcut.",
    "recorder-unsupported": "This browser cannot record video clips.",
    "stream-unsupported": "This video does not expose a capturable stream.",
    "buffer-incomplete": "The recent clip buffer has a gap. Keep the video playing and try again.",
    "buffer-limit": "Clip buffering stopped because the browser memory limit was reached.",
    "decode-failed": "The buffered video could not be decoded into a clip.",
    "encode-failed": "Chrome could not encode the recent clip.",
    "invalid-output": "The exported clip failed duration or playback validation.",
    "audio-unsupported": "Audio was available but could not be preserved in the exported clip.",
    "duration-fixer-unavailable": "Could not finalize the WebM duration metadata.",
    "protected-stream": "This stream may be protected or restricted.",
    "already-exporting": "A recent clip is already being prepared.",
    "not-playing": "Play a video before recording the next five seconds.",
    "empty-clip": "No video data was captured.",
    "export-failed": "Could not prepare the clip.",
    "download-failed": "Could not download the clip.",
  };
  const message = messages[result.reason] || "Clip shortcut failed.";
  try {
    await chrome.tabs.sendMessage(
      tab.id,
      { type: "STILLFRAME_CLIP_COMMAND_STATUS", message },
      { frameId: 0 },
    );
  } catch (error) {
    await chrome.action.setBadgeText({ tabId: tab.id, text: "!" });
    await chrome.action.setTitle({ tabId: tab.id, title: message });
    setTimeout(() => {
      chrome.action.setBadgeText({ tabId: tab.id, text: "" });
    }, 5000);
  }
}

chrome.commands.onCommand.addListener(async (command, tab) => {
  const activeTab = tab && tab.id != null ? tab : await getActiveTab();
  if (command === "clean-capture") {
    await dispatchCapture(activeTab);
  } else if (command === "toggle-subs") {
    await dispatchToggle(activeTab);
  } else if (command === "save-last-clip") {
    const result = await dispatchSaveClip(activeTab);
    await reportClipCommandFailure(activeTab, result);
  } else if (command === "record-next-clip") {
    const result = await dispatchRecordNextClip(activeTab);
    await reportClipCommandFailure(activeTab, result);
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || !message.type) return false;

  if (message.type === "STILLFRAME_WINDOW_CAPTURE_DONE") {
    const windowId = sender.tab && sender.tab.windowId;
    restoreWindowCapture(windowId, message.targetTabId)
      .then(() => sendResponse({ ok: true }))
      .catch(() => sendResponse({ ok: false, reason: "restore-failed" }));
    return true;
  }

  if (message.type === "STILLFRAME_GET_STATUS") {
    getActiveTab()
      .then(getTabStatus)
      .then(sendResponse)
      .catch(() => sendResponse({ ok: false, reason: "status-failed" }));
    return true;
  }

  if (message.type === "STILLFRAME_GET_CLIP_STATUS") {
    getActiveTab()
      .then(getClipStatus)
      .then(sendResponse)
      .catch(() => sendResponse({ ok: false, reason: "status-failed" }));
    return true;
  }

  if (message.type === "STILLFRAME_SAVE_CLIP") {
    getActiveTab()
      .then(dispatchSaveClip)
      .then(sendResponse)
      .catch(() => sendResponse({ ok: false, reason: "save-failed" }));
    return true;
  }

  if (message.type === "STILLFRAME_RECORD_NEXT_CLIP") {
    getActiveTab()
      .then(dispatchRecordNextClip)
      .then(sendResponse)
      .catch(() => sendResponse({ ok: false, reason: "record-failed" }));
    return true;
  }

  if (message.type === "STILLFRAME_START_PICKER") {
    getActiveTab()
      .then(startPicker)
      .then(sendResponse)
      .catch(() => sendResponse({ ok: false, reason: "picker-failed" }));
    return true;
  }

  if (message.type === "STILLFRAME_PICKER_DONE") {
    const tabId = sender.tab && sender.tab.id;
    if (tabId != null) {
      broadcast(tabId, { type: "STILLFRAME_STOP_PICKER" });
    }
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === "STILLFRAME_OPEN_BURST_PICKER") {
    const tabId = sender.tab && sender.tab.id;
    if (tabId == null) {
      sendResponse({ ok: false });
      return false;
    }
    chrome.tabs
      .sendMessage(
        tabId,
        { type: "STILLFRAME_SHOW_BURST_PICKER", shots: message.shots || [] },
        { frameId: 0 },
      )
      .then((res) => sendResponse(res || { ok: true }))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }

  if (message.type === "STILLFRAME_OPEN_CAPTURE_REVIEW") {
    const tabId = sender.tab && sender.tab.id;
    if (tabId == null) {
      sendResponse({ ok: false });
      return false;
    }
    chrome.tabs
      .sendMessage(
        tabId,
        {
          type: "STILLFRAME_SHOW_CAPTURE_REVIEW",
          shot: message.shot,
          subtitledShot: message.subtitledShot,
          copyToClipboard: Boolean(message.copyToClipboard),
        },
        { frameId: 0 },
      )
      .then((res) => sendResponse(res || { ok: true }))
      .catch(() => sendResponse({ ok: false, reason: "review-ui-failed" }));
    return true;
  }

  if (message.type === "STILLFRAME_RETAKE_CAPTURE") {
    if (!sender.tab || sender.tab.id == null) {
      sendResponse({ ok: false, reason: "no-tab" });
      return false;
    }
    dispatchCapture(sender.tab)
      .then(sendResponse)
      .catch(() => sendResponse({ ok: false, reason: "capture-failed" }));
    return true;
  }

  if (message.type === "STILLFRAME_CAPTURE_ACTIVE_TAB") {
    getActiveTab()
      .then((tab) => dispatchCapture(tab, message.captureScope, {
        closePopup: Boolean(sender.url && sender.url.startsWith(chrome.runtime.getURL("popup.html"))),
      }))
      .then(sendResponse)
      .catch(() => sendResponse({ ok: false, reason: "capture-failed" }));
    return true;
  }

  if (message.type === "STILLFRAME_CAPTURE_VISIBLE") {
    const windowId = sender.tab ? sender.tab.windowId : chrome.windows.WINDOW_ID_CURRENT;
    captureVisibleTab(windowId)
      .then(sendResponse)
      .catch(() => sendResponse({ ok: false, reason: "capture-failed" }));
    return true;
  }

  if (message.type === "STILLFRAME_DOWNLOAD") {
    downloadFile(message.dataUrl, message.filename || "stillframe.png")
      .then(sendResponse)
      .catch(() => sendResponse({ ok: false, reason: "download-failed" }));
    return true;
  }

  if (message.type === "STILLFRAME_OPEN_IMAGE_EDITOR") {
    openImageEditor(message.shot)
      .then(sendResponse)
      .catch(() => sendResponse({ ok: false, reason: "editor-open-failed" }));
    return true;
  }

  if (message.type === "STILLFRAME_GET_IMAGE_EDITOR_SHOT") {
    takeEditorShot(message.id)
      .then(sendResponse)
      .catch(() => sendResponse({ ok: false, reason: "editor-storage-failed" }));
    return true;
  }

  if (message.type === "STILLFRAME_SAVE_EDITED_IMAGE") {
    downloadFile(message.dataUrl, message.filename || "stillframe-edited.png")
      .then(sendResponse)
      .catch(() => sendResponse({ ok: false, reason: "download-failed" }));
    return true;
  }

  return false;
});
