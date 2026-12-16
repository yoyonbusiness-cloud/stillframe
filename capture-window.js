(() => {
  "use strict";

  const params = new URLSearchParams(window.location.search);
  const targetTabId = Number(params.get("tabId"));
  const tabTitle = params.get("title") || "browser-window";
  const overlaysPrepared = params.get("overlaysPrepared") === "true";
  const targetTitle = document.querySelector("#targetTitle");
  const captureButton = document.querySelector("#captureWindow");
  const status = document.querySelector("#status");
  const sourceVideo = document.querySelector("#source");
  let stream = null;
  let restoreSent = false;
  let finished = false;

  targetTitle.textContent = `Target tab: ${tabTitle}`;
  document.title = `Capture ${tabTitle} - Stillframe`;
  if (!overlaysPrepared) {
    setStatus("This page blocks overlay cleanup, but you can still capture its browser window.", "error");
  }

  function setStatus(message, tone = "") {
    status.textContent = message;
    if (tone) status.dataset.tone = tone;
    else delete status.dataset.tone;
  }

  function stopStream() {
    if (stream) stream.getTracks().forEach((track) => track.stop());
    stream = null;
    sourceVideo.srcObject = null;
  }

  async function restoreTargetTab() {
    if (restoreSent || !Number.isInteger(targetTabId)) return;
    restoreSent = true;
    try {
      await chrome.runtime.sendMessage({
        type: "STILLFRAME_WINDOW_CAPTURE_DONE",
        targetTabId,
      });
    } catch (error) {
      setStatus("Capture ended. Reload the page if its overlays remain hidden.", "error");
    }
  }

  function waitForFrame() {
    return new Promise((resolve) => {
      let timeout = window.setTimeout(resolve, 1200);
      if (typeof sourceVideo.requestVideoFrameCallback === "function") {
        sourceVideo.requestVideoFrameCallback(() => {
          window.clearTimeout(timeout);
          resolve();
        });
      } else {
        window.requestAnimationFrame(() => {
          window.clearTimeout(timeout);
          resolve();
        });
      }
    });
  }

  async function makeScreenshot() {
    const stored = await chrome.storage.sync.get(StillframeShared.DEFAULTS);
    const settings = { ...StillframeShared.DEFAULTS, ...stored };
    const width = sourceVideo.videoWidth;
    const height = sourceVideo.videoHeight;
    if (!width || !height) throw new Error("No window image was received.");

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Screenshot canvas is unavailable.");
    context.drawImage(sourceVideo, 0, 0, width, height);

    const format = settings.format === "jpg" ? "jpg" : "png";
    const mime = format === "jpg" ? "image/jpeg" : "image/png";
    const dataUrl = canvas.toDataURL(mime, settings.quality);
    const counterState = await chrome.storage.local.get({ stillframeCounter: 0 });
    const counter = Number(counterState.stillframeCounter || 0) + 1;
    await chrome.storage.local.set({ stillframeCounter: counter });
    const filename = StillframeShared.buildCaptureFilename(settings.filename, {
      format,
      extension: format,
      counter,
      title: tabTitle,
      videoTime: 0,
    });

    let editorOpened = false;
    let editorFailed = false;
    if (settings.reviewCapture) {
      try {
        const editor = await chrome.runtime.sendMessage({
          type: "STILLFRAME_OPEN_IMAGE_EDITOR",
          shot: { dataUrl, filename, width, height },
        });
        editorOpened = Boolean(editor && editor.ok);
        editorFailed = !editorOpened;
      } catch (error) {
        editorFailed = true;
      }
    }

    if (!editorOpened) {
      const download = await chrome.runtime.sendMessage({
        type: "STILLFRAME_DOWNLOAD",
        dataUrl,
        filename,
      });
      if (!download || !download.ok) throw new Error("Could not save the screenshot.");
    }

    let clipboardFailed = false;
    if (settings.clipboard) {
      try {
        const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
        if (!blob) throw new Error("Clipboard image could not be created.");
        await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      } catch (error) {
        clipboardFailed = true;
      }
    }
    return { clipboardFailed, editorOpened, editorFailed, width, height };
  }

  captureButton.addEventListener("click", async () => {
    if (finished) {
      window.close();
      return;
    }
    captureButton.disabled = true;
    setStatus("Choose the Chrome window in the screen-sharing picker.");
    let restoreAfterAttempt = true;

    try {
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: { displaySurface: "window" },
        audio: false,
      });
      const track = stream.getVideoTracks()[0];
      const displaySurface = track && track.getSettings().displaySurface;
      if (displaySurface && displaySurface !== "window") {
        restoreAfterAttempt = false;
        stopStream();
        setStatus("Choose a window, not a tab or full screen, then try again.", "error");
        captureButton.disabled = false;
        return;
      }

      sourceVideo.srcObject = stream;
      await sourceVideo.play();
      await waitForFrame();
      const captureWidth = sourceVideo.videoWidth;
      const captureHeight = sourceVideo.videoHeight;
      const scale = window.devicePixelRatio || 1;
      const tolerance = Math.round(64 * scale);
      const matchesWindowSize = (width, height) =>
        Math.abs(captureWidth - width) <= tolerance &&
        Math.abs(captureHeight - height) <= tolerance;
      if (
        matchesWindowSize(window.outerWidth, window.outerHeight) ||
        matchesWindowSize(window.outerWidth * scale, window.outerHeight * scale)
      ) {
        restoreAfterAttempt = false;
        stopStream();
        setStatus("That was the Stillframe helper window, not your browser page. Choose the larger Chrome window and retry.", "error");
        captureButton.textContent = "Choose another window";
        captureButton.disabled = false;
        return;
      }
      const result = await makeScreenshot();
      stopStream();
      await restoreTargetTab();
      let message = result.editorOpened
        ? `Screenshot ready for review (${result.width}x${result.height}). The local editor opened in a new tab.`
        : `Screenshot saved (${result.width}x${result.height}).`;
      if (result.editorFailed) message += " The editor could not open, so the original was saved.";
      if (result.clipboardFailed) message += " Clipboard copy failed.";
      setStatus(message, result.clipboardFailed || result.editorFailed ? "error" : "");
      captureButton.textContent = "Close";
      finished = true;
      captureButton.disabled = false;
    } catch (error) {
      stopStream();
      await restoreTargetTab();
      setStatus(
        error && error.name === "NotAllowedError"
          ? "Capture was cancelled. Start again from Stillframe when ready."
          : (error && error.message) || "Window capture failed.",
        "error",
      );
      captureButton.textContent = "Close";
      finished = true;
      captureButton.disabled = false;
    } finally {
      stopStream();
      if (restoreAfterAttempt) await restoreTargetTab();
    }
  });

  window.addEventListener("pagehide", () => {
    stopStream();
    restoreTargetTab();
  }, { once: true });

  if (!Number.isInteger(targetTabId)) {
    captureButton.disabled = true;
    setStatus("Could not identify the tab to capture. Close this window and try again.", "error");
  }
})();
