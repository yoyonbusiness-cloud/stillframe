((root, factory) => {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.StillframeEditorCore = api;
})(typeof globalThis !== "undefined" ? globalThis : this, () => {
  "use strict";

  const MAX_EDITOR_PIXELS = 20_000_000;
  const MAX_CANVAS_DIMENSION = 32_767;

  function isSupportedImageSize(width, height) {
    return Number.isInteger(width) &&
      Number.isInteger(height) &&
      width > 0 &&
      height > 0 &&
      width <= MAX_CANVAS_DIMENSION &&
      height <= MAX_CANVAS_DIMENSION &&
      width * height <= MAX_EDITOR_PIXELS;
  }

  function createHistory(limit = 100) {
    if (!Number.isInteger(limit) || limit < 1) throw new RangeError("Invalid history limit.");
    const actions = [];
    let position = 0;

    return {
      clear() {
        actions.length = 0;
        position = 0;
      },
      commit(action) {
        actions.splice(position);
        actions.push(action);
        if (actions.length > limit) actions.shift();
        position = actions.length;
      },
      undo() {
        if (!position) return false;
        position -= 1;
        return true;
      },
      redo() {
        if (position >= actions.length) return false;
        position += 1;
        return true;
      },
      getActions() {
        return actions.slice(0, position);
      },
      get canUndo() {
        return position > 0;
      },
      get canRedo() {
        return position < actions.length;
      },
      nextStepNumber() {
        return actions.slice(0, position).filter((action) => action.type === "step").length + 1;
      },
    };
  }

  function drawSolidRedaction(context, action) {
    context.fillStyle = "#000";
    context.fillRect(
      Math.floor(action.x),
      Math.floor(action.y),
      Math.ceil(action.width),
      Math.ceil(action.height),
    );
  }

  function createEditedImagePayload(canvas, sourceFilename) {
    const originalName = String(sourceFilename || "screenshot");
    const isJpeg = /\.(jpg|jpeg)$/i.test(originalName);
    const extension = isJpeg ? "jpg" : "png";
    const type = isJpeg ? "image/jpeg" : "image/png";
    return {
      dataUrl: canvas.toDataURL(type, 0.95),
      filename: `${originalName.replace(/\.[^.]+$/, "")}-edited.${extension}`,
    };
  }

  async function recognizeCanvas(createWorker, canvas, workerOptions, onWorker = () => {}) {
    let worker = null;
    try {
      worker = await createWorker("eng", 1, workerOptions);
      onWorker(worker);
      return await worker.recognize(canvas, {}, { blocks: true });
    } finally {
      if (worker) {
        try {
          await worker.terminate();
        } finally {
          onWorker(null);
        }
      }
    }
  }

  return {
    MAX_EDITOR_PIXELS,
    MAX_CANVAS_DIMENSION,
    isSupportedImageSize,
    createHistory,
    drawSolidRedaction,
    createEditedImagePayload,
    recognizeCanvas,
  };
});
