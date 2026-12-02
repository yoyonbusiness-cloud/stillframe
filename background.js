
importScripts("shared.js");

const DEFAULTS = {
  ...StillframeShared.DEFAULTS,
  captureCombo: { alt: true, ctrl: false, meta: false, shift: true, key: "s" },
  toggleCombo: { alt: true, ctrl: false, meta: false, shift: true, key: "h" },
};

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

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tab;
}

async function ensureContentScripts(tabId) {
  try {
    await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      files: ["shared.js", "content.js"],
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
        const videos = Array.from(document.querySelectorAll("video"));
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

async function dispatchCapture(tab) {
  if (!tab || tab.id == null) return { ok: false, reason: "no-tab" };
  const tabId = tab.id;
  const ready = await ensureContentScripts(tabId);
  if (!ready) return { ok: false, reason: "restricted-page" };

  const candidates = await videoFrames(tabId);
  const target = candidates[0];
  let capturePrefs = { dualShot: false, hideSubs: true, burst: false, reviewCapture: false };
  try {
    capturePrefs = await chrome.storage.sync.get({
      dualShot: false,
      hideSubs: true,
      burst: false,
      reviewCapture: false,
    });
  } catch (e) {
  }
  const reviewCapture = Boolean(capturePrefs.reviewCapture && !capturePrefs.burst);
  let subtitledShot = null;

  try {
    if (!target) {
      await broadcast(tabId, { type: "STILLFRAME_PREPARE_CAPTURE" });
      await delay(120);
      await chrome.tabs.sendMessage(
        tabId,
        { type: "STILLFRAME_TRIGGER_CAPTURE", tabTitle: tab.title || "" },
        { frameId: 0 },
      );
      return { ok: false, reason: "no-video" };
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

chrome.commands.onCommand.addListener(async (command, tab) => {
  const activeTab = tab && tab.id != null ? tab : await getActiveTab();
  if (command === "clean-capture") {
    await dispatchCapture(activeTab);
  } else if (command === "toggle-subs") {
    await dispatchToggle(activeTab);
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || !message.type) return false;

  if (message.type === "STILLFRAME_GET_STATUS") {
    getActiveTab()
      .then(getTabStatus)
      .then(sendResponse)
      .catch(() => sendResponse({ ok: false, reason: "status-failed" }));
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
      .then(dispatchCapture)
      .then(sendResponse)
      .catch(() => sendResponse({ ok: false, reason: "capture-failed" }));
    return true;
  }

  if (message.type === "STILLFRAME_CAPTURE_VISIBLE") {
    const windowId = sender.tab ? sender.tab.windowId : chrome.windows.WINDOW_ID_CURRENT;
    chrome.tabs.captureVisibleTab(
      windowId,
      { format: "png" },
      (dataUrl) => {
        if (chrome.runtime.lastError || !dataUrl) {
          sendResponse({ ok: false, reason: "capture-failed" });
        } else {
          sendResponse({ ok: true, dataUrl });
        }
      },
    );
    return true;
  }

  if (message.type === "STILLFRAME_DOWNLOAD") {
    chrome.downloads.download(
      {
        url: message.dataUrl,
        filename: message.filename || "stillframe.png",
        saveAs: false,
      },
      (downloadId) => {
        if (chrome.runtime.lastError || downloadId == null) {
          sendResponse({ ok: false, reason: "download-failed" });
        } else {
          sendResponse({ ok: true, downloadId });
        }
      },
    );
    return true;
  }

  return false;
});