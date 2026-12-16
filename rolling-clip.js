((root, factory) => {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.StillframeRollingClip = api;
})(typeof globalThis !== "undefined" ? globalThis : this, () => {
  "use strict";

  const SEGMENT_MS = 500;
  const MAX_BUFFER_BYTES = 64 * 1024 * 1024;
  const MAX_GAP_MS = 120;
  const MIN_DURATION_TOLERANCE_SECONDS = 0.35;

  function recorderOptions(mimeType, width, height) {
    const pixelsPerSecond = Math.max(1, width * height * 60);
    const videoBitsPerSecond = Math.min(100_000_000, Math.max(20_000_000, Math.round(pixelsPerSecond * 0.32)));
    const options = { videoBitsPerSecond, audioBitsPerSecond: 320_000 };
    if (mimeType) options.mimeType = mimeType;
    return options;
  }

  function createBuffer(stream, options = {}) {
    const Recorder = options.MediaRecorder || globalThis.MediaRecorder;
    const durationMs = options.durationMs || 5000;
    const segmentMs = options.segmentMs || SEGMENT_MS;
    const maxBytes = options.maxBytes || MAX_BUFFER_BYTES;
    const now = options.now || (() => performance.now());
    const onFailure = options.onFailure || (() => {});
    const segments = [];
    let activeRecorder = null;
    let activeChunks = [];
    let activeStartedAt = 0;
    let activeTimer = 0;
    let bufferedBytes = 0;
    let activeBytes = 0;
    let stopped = false;
    let failure = "";
    let activeStopPromise = Promise.resolve();
    let resolveActiveStop = null;

    function prune(atTime = now()) {
      const keepAfter = atTime - durationMs - segmentMs;
      while (segments.length && segments[0].endAt < keepAfter) {
        bufferedBytes -= segments.shift().blob.size;
      }
      while (segments.length && bufferedBytes > maxBytes) {
        bufferedBytes -= segments.shift().blob.size;
        if (!failure) {
          failure = "buffer-limit";
          stopped = true;
          onFailure(failure);
        }
      }
    }

    async function finishSegment(recorder) {
      if (recorder !== activeRecorder) return;
      window.clearTimeout(activeTimer);
      const endAt = now();
      const chunks = activeChunks;
      const startAt = activeStartedAt;
      activeRecorder = null;
      activeChunks = [];
      activeStartedAt = 0;
      activeBytes = 0;
      const mimeType = recorder.mimeType || chunks.find((chunk) => chunk.type)?.type || "";
      let blob = new Blob(chunks, { type: mimeType });
      if (blob.size && !failure) {
        if (mimeType.includes("webm")) {
          if (typeof globalThis.ysFixWebmDuration !== "function") {
            fail("duration-fixer-unavailable");
            return;
          }
          try {
            blob = await globalThis.ysFixWebmDuration(blob, endAt - startAt, { logger: false });
          } catch (error) {
            fail("encode-failed");
            return;
          }
        }
        if (blob.size + bufferedBytes > maxBytes) {
          fail("buffer-limit");
          return;
        }
        segments.push({ blob, startAt, endAt, mimeType });
        bufferedBytes += blob.size;
        prune(endAt);
      }
      if (!stopped && stream.getTracks().some((track) => track.readyState === "live")) {
        beginSegment();
      }
    }

    function fail(reason) {
      if (failure) return;
      failure = reason;
      stopped = true;
      window.clearTimeout(activeTimer);
      onFailure(reason);
      if (activeRecorder && activeRecorder.state !== "inactive") {
        try {
          activeRecorder.stop();
          return;
        } catch (error) {
          activeRecorder = null;
        }
      }
      if (resolveActiveStop) {
        const resolve = resolveActiveStop;
        resolveActiveStop = null;
        resolve();
      }
    }

    function beginSegment() {
      if (stopped || activeRecorder || failure) return;
      try {
        const mimeType = options.mimeType || "";
        const recorder = new Recorder(
          stream,
          recorderOptions(mimeType, options.width || 1920, options.height || 1080),
        );
        activeRecorder = recorder;
        activeChunks = [];
        activeBytes = 0;
        activeStartedAt = now();
        let resolveSegmentStop;
        activeStopPromise = new Promise((resolve) => {
          resolveSegmentStop = resolve;
          resolveActiveStop = resolve;
        });
        recorder.addEventListener("dataavailable", (event) => {
          if (recorder !== activeRecorder || !event.data || !event.data.size) return;
          if (bufferedBytes + activeBytes + event.data.size > maxBytes) {
            fail("buffer-limit");
            return;
          }
          activeBytes += event.data.size;
          activeChunks.push(event.data);
        });
        recorder.addEventListener("error", () => fail("protected-stream"), { once: true });
        recorder.addEventListener("stop", async () => {
          try {
            await finishSegment(recorder);
          } catch (error) {
            fail("encode-failed");
          } finally {
            if (resolveActiveStop === resolveSegmentStop) resolveActiveStop = null;
            resolveSegmentStop();
          }
        }, { once: true });
        recorder.start(Math.min(250, segmentMs));
        activeTimer = window.setTimeout(() => {
          if (recorder !== activeRecorder || recorder.state === "inactive") return;
          try {
            recorder.stop();
          } catch (error) {
            fail("protected-stream");
            if (resolveActiveStop) {
              const resolve = resolveActiveStop;
              resolveActiveStop = null;
              resolve();
            }
          }
        }, segmentMs);
      } catch (error) {
        fail("protected-stream");
      }
    }

    function intervals(atTime) {
      const result = segments.map((segment) => ({ startAt: segment.startAt, endAt: segment.endAt }));
      if (activeRecorder && activeRecorder.state === "recording") {
        result.push({ startAt: activeStartedAt, endAt: atTime });
      }
      return result.sort((a, b) => a.startAt - b.startAt);
    }

    function getStatus() {
      if (failure) return { state: "unavailable", reason: failure, bufferedMs: 0 };
      const atTime = now();
      prune(atTime);
      const spans = intervals(atTime);
      if (!spans.length) return { state: "buffering", bufferedMs: 0, durationMs };
      const latestEnd = spans[spans.length - 1].endAt;
      if ((!activeRecorder || activeRecorder.state !== "recording") && atTime - latestEnd > MAX_GAP_MS) {
        return { state: "unavailable", reason: "recorder-stopped", bufferedMs: 0 };
      }
      const targetStart = latestEnd - durationMs;
      let coveredUntil = targetStart;
      let firstStart = Infinity;
      for (const span of spans) {
        firstStart = Math.min(firstStart, span.startAt);
        if (span.endAt < coveredUntil) continue;
        if (span.startAt > coveredUntil + MAX_GAP_MS) break;
        coveredUntil = Math.max(coveredUntil, span.endAt);
      }
      const bufferedMs = Math.max(0, Math.min(durationMs, latestEnd - firstStart));
      const ready = bufferedMs >= durationMs && coveredUntil >= latestEnd - MAX_GAP_MS;
      return { state: ready ? "ready" : "buffering", bufferedMs, durationMs };
    }

    function stopCurrentSegment() {
      const currentStopPromise = activeStopPromise;
      if (!activeRecorder || activeRecorder.state === "inactive") return currentStopPromise;
      window.clearTimeout(activeTimer);
      try {
        activeRecorder.stop();
      } catch (error) {
        fail("protected-stream");
      }
      return currentStopPromise;
    }

    async function snapshot() {
      stopped = true;
      await stopCurrentSegment();
      if (failure) throw new Error(failure);
      const status = getStatus();
      if (status.state !== "ready") {
        const error = new Error("buffer-incomplete");
        error.reason = "buffer-incomplete";
        throw error;
      }
      const endAt = segments.length ? segments[segments.length - 1].endAt : now();
      const startAt = endAt - durationMs;
      const selected = segments.filter((segment) => segment.endAt > startAt && segment.startAt < endAt);
      return { segments: selected, startAt, endAt, durationMs };
    }

    function start() {
      if (!Recorder) {
        fail("recorder-unsupported");
      } else if (!stream || !stream.getVideoTracks().some((track) => track.readyState === "live")) {
        fail("stream-unsupported");
      } else {
        beginSegment();
      }
    }

    function stop(clear = false) {
      stopped = true;
      window.clearTimeout(activeTimer);
      if (activeRecorder && activeRecorder.state !== "inactive") {
        try {
          activeRecorder.stop();
        } catch (error) {
          fail("protected-stream");
        }
      }
      if (clear) {
        segments.length = 0;
        bufferedBytes = 0;
      }
    }

    function resume() {
      if (failure || !stream || !stream.getVideoTracks().some((track) => track.readyState === "live")) return;
      stopped = false;
      beginSegment();
    }

    return {
      start,
      stop,
      resume,
      snapshot,
      getStatus,
      get failure() {
        return failure;
      },
    };
  }

  function waitForEvent(target, eventName, timeoutMs = 5000) {
    return new Promise((resolve, reject) => {
      const timer = window.setTimeout(() => {
        target.removeEventListener(eventName, done);
        reject(new Error("decode-failed"));
      }, timeoutMs);
      function done() {
        window.clearTimeout(timer);
        target.removeEventListener(eventName, done);
        resolve();
      }
      target.addEventListener(eventName, done, { once: true });
    });
  }

  async function waitForVideoTime(video, targetTime) {
    const deadline = performance.now() + 2000;
    while (video.currentTime + 0.015 < targetTime) {
      if (video.paused || video.ended || performance.now() > deadline) {
        throw new Error("decode-failed");
      }
      await new Promise((resolve) => window.requestAnimationFrame(resolve));
    }
  }

  function recordingResult(recorder, chunks) {
    return new Promise((resolve, reject) => {
      let totalBytes = 0;
      let overflow = false;
      recorder.addEventListener("dataavailable", (event) => {
        if (!event.data || !event.data.size || overflow) return;
        if (totalBytes + event.data.size > MAX_BUFFER_BYTES) {
          overflow = true;
          chunks.length = 0;
          reject(new Error("buffer-limit"));
          if (recorder.state !== "inactive") recorder.stop();
          return;
        }
        totalBytes += event.data.size;
        chunks.push(event.data);
      });
      recorder.addEventListener("error", () => reject(new Error("encode-failed")), { once: true });
      recorder.addEventListener("stop", () => {
        if (overflow) return;
        const mimeType = recorder.mimeType || chunks.find((chunk) => chunk.type)?.type || "";
        const blob = new Blob(chunks, { type: mimeType });
        if (!blob.size || !mimeType) reject(new Error("empty-clip"));
        else resolve({ blob, mimeType });
      }, { once: true });
    });
  }

  async function renderRecentClip(snapshot, options = {}) {
    const durationSeconds = snapshot.durationMs / 1000;
    const parts = snapshot.segments;
    if (!parts.length) throw new Error("buffer-incomplete");
    let coveredUntil = snapshot.startAt;
    for (const segment of parts) {
      if (segment.startAt > coveredUntil + MAX_GAP_MS) throw new Error("buffer-incomplete");
      coveredUntil = Math.max(coveredUntil, segment.endAt);
    }
    if (coveredUntil < snapshot.endAt - MAX_GAP_MS) throw new Error("buffer-incomplete");

    const video = document.createElement("video");
    video.muted = false;
    video.playsInline = true;
    video.preload = "auto";
    video.style.cssText = "position:fixed;left:-10000px;top:0;width:1px;height:1px;";
    document.documentElement.appendChild(video);
    const firstUrl = URL.createObjectURL(parts[0].blob);
    video.src = firstUrl;
    try {
      await waitForEvent(video, "loadedmetadata");
      if (video.readyState < 2) await waitForEvent(video, "loadeddata");
    } catch (error) {
      URL.revokeObjectURL(firstUrl);
      video.remove();
      throw error;
    }

    const width = video.videoWidth;
    const height = video.videoHeight;
    if (!width || !height || !Number.isFinite(video.duration) || video.duration <= 0) {
      URL.revokeObjectURL(firstUrl);
      video.remove();
      throw new Error("decode-failed");
    }

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context || typeof canvas.captureStream !== "function") {
      URL.revokeObjectURL(firstUrl);
      video.remove();
      throw new Error("stream-unsupported");
    }

    const outputStream = canvas.captureStream(30);
    let audioContext = null;
    let hasAudio = Boolean(options.hasAudio);
    if (hasAudio) {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      if (!AudioContext) {
        outputStream.getTracks().forEach((track) => track.stop());
        URL.revokeObjectURL(firstUrl);
        video.remove();
        throw new Error("audio-unsupported");
      }
      try {
        audioContext = new AudioContext();
        const source = audioContext.createMediaElementSource(video);
        const destination = audioContext.createMediaStreamDestination();
        source.connect(destination);
        destination.stream.getAudioTracks().forEach((track) => outputStream.addTrack(track));
        await audioContext.resume();
      } catch (error) {
        outputStream.getTracks().forEach((track) => track.stop());
        await audioContext?.close();
        URL.revokeObjectURL(firstUrl);
        video.remove();
        throw new Error("audio-unsupported");
      }
    }

    const mimeType = options.mimeType || "";
    let recorder;
    try {
      recorder = new MediaRecorder(outputStream, recorderOptions(mimeType, width, height));
    } catch (error) {
      outputStream.getTracks().forEach((track) => track.stop());
      await audioContext?.close();
      URL.revokeObjectURL(firstUrl);
      video.remove();
      throw new Error("recorder-unsupported");
    }

    const chunks = [];
    const resultPromise = recordingResult(recorder, chunks);
    let drawFrame = 0;
    const draw = () => {
      if (video.readyState >= 2 && !video.paused) context.drawImage(video, 0, 0, width, height);
      drawFrame = window.requestAnimationFrame(draw);
    };
    draw();

    const urls = [firstUrl];
    let validationUrl = "";
    let outputStarted = false;
    let contentDurationSeconds = 0;
    try {
      for (let index = 0; index < parts.length; index += 1) {
        const segment = parts[index];
        if (index > 0) {
          if (recorder.state === "recording") recorder.pause();
          video.pause();
          const url = URL.createObjectURL(segment.blob);
          urls.push(url);
          video.src = url;
          await waitForEvent(video, "loadedmetadata");
          if (video.readyState < 2) await waitForEvent(video, "loadeddata");
          if (!Number.isFinite(video.duration) || video.duration <= 0) throw new Error("decode-failed");
        }

        const partStart = Math.max(snapshot.startAt, segment.startAt);
        const partEnd = Math.min(snapshot.endAt, segment.endAt);
        const wallDuration = segment.endAt - segment.startAt;
        if (partEnd - partStart <= 0 || wallDuration <= 0) continue;
        const scale = video.duration * 1000 / wallDuration;
        const from = Math.max(0, (partStart - segment.startAt) * scale / 1000);
        const to = Math.min(video.duration, (partEnd - segment.startAt) * scale / 1000);
        if (to <= from) throw new Error("decode-failed");
        contentDurationSeconds += to - from;
        video.currentTime = from;
        if (video.seeking) await waitForEvent(video, "seeked");
        context.drawImage(video, 0, 0, width, height);
        if (!outputStarted) {
          recorder.start(200);
          outputStarted = true;
        } else if (recorder.state === "paused") {
          recorder.resume();
        }
        try {
          await video.play();
        } catch (error) {
          throw new Error(hasAudio ? "audio-unsupported" : "decode-failed");
        }
        await waitForVideoTime(video, to);
        video.pause();
        if (index < parts.length - 1 && recorder.state === "recording") recorder.pause();
      }
      if (!outputStarted) throw new Error("empty-clip");
      recorder.stop();
      const output = await resultPromise;
      let outputBlob = output.blob;
      if (output.mimeType.includes("webm")) {
        if (typeof globalThis.ysFixWebmDuration !== "function") {
          throw new Error("duration-fixer-unavailable");
        }
        outputBlob = await globalThis.ysFixWebmDuration(
          outputBlob,
          contentDurationSeconds * 1000,
          { logger: false },
        );
      }
      if (outputBlob.size > MAX_BUFFER_BYTES) throw new Error("buffer-limit");
      validationUrl = URL.createObjectURL(outputBlob);
      const validationVideo = document.createElement("video");
      validationVideo.preload = "auto";
      validationVideo.muted = true;
      validationVideo.src = validationUrl;
      await waitForEvent(validationVideo, "loadedmetadata");
      if (validationVideo.readyState < 2) await waitForEvent(validationVideo, "loadeddata");
      const finiteDuration = Number.isFinite(validationVideo.duration) && validationVideo.duration > 0;
      const durationOk = finiteDuration &&
        Math.abs(validationVideo.duration - durationSeconds) <= MIN_DURATION_TOLERANCE_SECONDS &&
        Math.abs(contentDurationSeconds - durationSeconds) <= MIN_DURATION_TOLERANCE_SECONDS;
      if (!durationOk || validationVideo.videoWidth <= 0 || validationVideo.videoHeight <= 0) {
        const error = new Error(
          `invalid-output: duration=${validationVideo.duration}, dimensions=${validationVideo.videoWidth}x${validationVideo.videoHeight}`,
        );
        error.reason = "invalid-output";
        throw error;
      }
      if (typeof validationVideo.requestVideoFrameCallback === "function") {
        await new Promise((resolve, reject) => {
          const timer = window.setTimeout(() => reject(new Error("decode-failed")), 2000);
          validationVideo.requestVideoFrameCallback(() => {
            window.clearTimeout(timer);
            validationVideo.pause();
            resolve();
          });
          validationVideo.play().catch(reject);
        });
      }
      return { blob: outputBlob, mimeType: output.mimeType, duration: validationVideo.duration };
    } catch (error) {
      if (recorder.state !== "inactive") {
        try {
          recorder.stop();
        } catch (stopError) {
          // The original encoding failure is more useful here.
        }
      }
      await resultPromise.catch(() => {});
      throw error;
    } finally {
      window.cancelAnimationFrame(drawFrame);
      video.pause();
      outputStream.getTracks().forEach((track) => track.stop());
      await audioContext?.close();
      urls.forEach((url) => URL.revokeObjectURL(url));
      if (validationUrl) URL.revokeObjectURL(validationUrl);
      video.remove();
    }
  }

  return { createBuffer, renderRecentClip, SEGMENT_MS, MAX_BUFFER_BYTES };
});
