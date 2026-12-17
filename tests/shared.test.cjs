const assert = require("node:assert/strict");
const { test } = require("node:test");
const StillframeShared = require("../shared.js");

test("video buffering requires opt-in and active playback", () => {
  const playingVideo = { paused: false, ended: false, readyState: 2 };

  assert.equal(StillframeShared.DEFAULTS.clipBufferEnabled, false);
  assert.equal(StillframeShared.shouldBufferVideo(false, playingVideo), false);
  assert.equal(StillframeShared.shouldBufferVideo(true, playingVideo), true);
  assert.equal(StillframeShared.shouldBufferVideo(true, { ...playingVideo, paused: true }), false);
  assert.equal(StillframeShared.shouldBufferVideo(true, { ...playingVideo, ended: true }), false);
  assert.equal(StillframeShared.shouldBufferVideo(true, { ...playingVideo, readyState: 1 }), false);
});
