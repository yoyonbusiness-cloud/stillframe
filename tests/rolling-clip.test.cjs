const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createBuffer } = require("../rolling-clip.js");

globalThis.window = {
  clearTimeout,
  setTimeout,
};

class FakeMediaRecorder {
  constructor() {
    this.mimeType = "video/mp4";
    this.state = "inactive";
    this.listeners = new Map();
  }

  addEventListener(type, listener, options = {}) {
    const listeners = this.listeners.get(type) || [];
    listeners.push({ listener, once: Boolean(options.once) });
    this.listeners.set(type, listeners);
  }

  dispatch(type, event = {}) {
    const listeners = this.listeners.get(type) || [];
    this.listeners.set(type, listeners.filter((entry) => !entry.once));
    for (const entry of listeners) entry.listener(event);
  }

  start() {
    this.state = "recording";
  }

  stop() {
    this.state = "inactive";
    setTimeout(() => {
      this.dispatch("dataavailable", {
        data: new Blob(["segment"], { type: this.mimeType }),
      });
      this.dispatch("stop");
    }, 5);
  }
}

function createTestBuffer(options = {}) {
  let time = 0;
  const track = { readyState: "live", stop() { this.readyState = "ended"; } };
  const stream = {
    getTracks: () => [track],
    getVideoTracks: () => [track],
  };
  const buffer = createBuffer(stream, {
    MediaRecorder: FakeMediaRecorder,
    durationMs: 500,
    segmentMs: 500,
    maxBytes: 1024,
    mimeType: "video/mp4",
    now: () => time,
    ...options,
  });
  buffer.start();
  time = 1000;
  return buffer;
}

test("stop(true) waits for finalization, then clears the final segment", async () => {
  const buffer = createTestBuffer();

  await buffer.stop(true);

  await assert.rejects(buffer.snapshot(), { message: "buffer-incomplete" });
});

test("snapshot waits for finalization and includes the active segment", async () => {
  const buffer = createTestBuffer();

  const snapshot = await buffer.snapshot();

  assert.equal(snapshot.segments.length, 1);
  assert.equal(snapshot.startAt, 500);
  assert.equal(snapshot.endAt, 1000);
});

test("a snapshot already in progress remains complete when the buffer is cleared", async () => {
  const buffer = createTestBuffer();

  const snapshotPromise = buffer.snapshot();
  const stopPromise = buffer.stop(true);
  const snapshot = await snapshotPromise;
  await stopPromise;

  assert.equal(snapshot.segments.length, 1);
  await assert.rejects(buffer.snapshot(), { message: "buffer-incomplete" });
});

test("snapshot reports a recorder failure instead of returning partial data", async () => {
  const buffer = createTestBuffer({ maxBytes: 1 });

  await assert.rejects(buffer.snapshot(), { message: "buffer-limit" });
});
