(() => {
  "use strict";

  const canvas = document.querySelector("#imageCanvas");
  const context = canvas.getContext("2d", { willReadFrequently: true });
  const previewCanvas = document.querySelector("#previewCanvas");
  const previewContext = previewCanvas.getContext("2d");
  const status = document.querySelector("#status");
  const filename = document.querySelector("#filename");
  const recognizeButton = document.querySelector("#recognize");
  const saveButton = document.querySelector("#saveEdited");
  const undoButton = document.querySelector("#undo");
  const redoButton = document.querySelector("#redo");
  const copyButton = document.querySelector("#copyText");
  const toolButtons = Array.from(document.querySelectorAll(".tool-button"));
  const activeToolLabel = document.querySelector("#activeToolLabel");
  const activeToolHint = document.querySelector("#activeToolHint");
  const annotationColor = document.querySelector("#annotationColor");
  const colorPicker = document.querySelector("#colorPicker");
  const colorTrigger = document.querySelector("#colorTrigger");
  const colorSwatch = document.querySelector("#colorSwatch");
  const colorHexLabel = document.querySelector("#colorHexLabel");
  const colorPopover = document.querySelector("#colorPopover");
  const closeColorPickerButton = document.querySelector("#closeColorPicker");
  const colorPlane = document.querySelector("#colorPlane");
  const colorPlaneMarker = document.querySelector("#colorPlaneMarker");
  const colorHue = document.querySelector("#colorHue");
  const colorHex = document.querySelector("#colorHex");
  const colorError = document.querySelector("#colorError");
  const colorPresets = Array.from(document.querySelectorAll(".color-preset"));
  const canvasDimensions = document.querySelector("#canvasDimensions");
  const strokeWidth = document.querySelector("#strokeWidth");
  const sizeLabel = document.querySelector("#sizeLabel");
  const annotationText = document.querySelector("#annotationText");
  const textArea = document.querySelector("#recognizedText");
  const suggestions = document.querySelector("#suggestions");
  const params = new URLSearchParams(location.search);
  const image = new Image();
  const history = [];
  const MAX_HISTORY = 100;
  let sourceShot = null;
  let isDrawing = false;
  let startPoint = null;
  let selectedTool = "blur";
  let historyPosition = 0;
  let ocrWorker = null;
  const TOOL_INFO = {
    blur: { label: "Blur", hint: "Drag across text; adjust strength below" },
    solid: { label: "Solid redact", hint: "Drag to cover sensitive content" },
    arrow: { label: "Arrow", hint: "Drag from the start to the arrow tip" },
    rectangle: { label: "Box", hint: "Drag to outline an area" },
    ellipse: { label: "Ellipse", hint: "Drag to outline an oval" },
    highlight: { label: "Highlight", hint: "Drag to emphasize an area" },
    text: { label: "Text", hint: "Type a label, then click to place it" },
    step: { label: "Numbered step", hint: "Click to place the next step number" },
  };
  let colorPlaneDragging = false;
  let colorHsv = { h: 31, s: 0.93, v: 0.96 };

  function setStatus(message, isError = false) {
    status.textContent = message;
    if (isError) status.dataset.tone = "error";
    else delete status.dataset.tone;
  }

  function hexToHsv(hex) {
    const value = hex.replace("#", "");
    const red = parseInt(value.slice(0, 2), 16) / 255;
    const green = parseInt(value.slice(2, 4), 16) / 255;
    const blue = parseInt(value.slice(4, 6), 16) / 255;
    const max = Math.max(red, green, blue);
    const min = Math.min(red, green, blue);
    const delta = max - min;
    let hue = 0;
    if (delta) {
      if (max === red) hue = 60 * (((green - blue) / delta) % 6);
      else if (max === green) hue = 60 * ((blue - red) / delta + 2);
      else hue = 60 * ((red - green) / delta + 4);
    }
    return {
      h: (hue + 360) % 360,
      s: max === 0 ? 0 : delta / max,
      v: max,
    };
  }

  function hsvToHex(hue, saturation, value) {
    const chroma = value * saturation;
    const segment = hue / 60;
    const secondary = chroma * (1 - Math.abs((segment % 2) - 1));
    const offset = value - chroma;
    let rgb;
    if (segment < 1) rgb = [chroma, secondary, 0];
    else if (segment < 2) rgb = [secondary, chroma, 0];
    else if (segment < 3) rgb = [0, chroma, secondary];
    else if (segment < 4) rgb = [0, secondary, chroma];
    else if (segment < 5) rgb = [secondary, 0, chroma];
    else rgb = [chroma, 0, secondary];
    return `#${rgb.map((channel) => Math.round((channel + offset) * 255)
      .toString(16).padStart(2, "0")).join("")}`;
  }

  function setColor(hex) {
    const normalized = hex.toUpperCase();
    annotationColor.value = normalized;
    colorHex.value = normalized;
    colorHexLabel.textContent = normalized;
    colorSwatch.style.backgroundColor = normalized;
    colorHsv = hexToHsv(normalized);
    colorHue.value = Math.round(colorHsv.h);
    colorPlane.style.setProperty("--picker-hue", `hsl(${colorHsv.h} 100% 50%)`);
    colorPlaneMarker.style.left = `${colorHsv.s * 100}%`;
    colorPlaneMarker.style.top = `${(1 - colorHsv.v) * 100}%`;
    for (const preset of colorPresets) {
      preset.setAttribute("aria-pressed", String(preset.dataset.color.toUpperCase() === normalized));
    }
  }

  function setColorPickerOpen(open) {
    colorPopover.hidden = !open;
    colorTrigger.setAttribute("aria-expanded", String(open));
    if (open) colorPlane.focus();
  }

  function updateColorFromPlane(event) {
    const bounds = colorPlane.getBoundingClientRect();
    colorHsv.s = Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width));
    colorHsv.v = 1 - Math.max(0, Math.min(1, (event.clientY - bounds.top) / bounds.height));
    setColor(hsvToHex(Number(colorHue.value), colorHsv.s, colorHsv.v));
  }

  setColor(annotationColor.value);
  colorTrigger.addEventListener("click", () => setColorPickerOpen(colorPopover.hidden));
  closeColorPickerButton.addEventListener("click", () => {
    setColorPickerOpen(false);
    colorTrigger.focus();
  });
  colorHue.addEventListener("input", () => {
    setColor(hsvToHex(Number(colorHue.value), colorHsv.s, colorHsv.v));
  });
  colorPlane.addEventListener("pointerdown", (event) => {
    colorPlaneDragging = true;
    colorPlane.setPointerCapture(event.pointerId);
    updateColorFromPlane(event);
    event.preventDefault();
  });
  colorPlane.addEventListener("pointermove", (event) => {
    if (colorPlaneDragging) updateColorFromPlane(event);
  });
  colorPlane.addEventListener("pointerup", () => {
    colorPlaneDragging = false;
  });
  colorPlane.addEventListener("pointercancel", () => {
    colorPlaneDragging = false;
  });
  colorPlane.addEventListener("keydown", (event) => {
    const step = event.shiftKey ? 0.1 : 0.02;
    if (event.key === "ArrowLeft") colorHsv.s = Math.max(0, colorHsv.s - step);
    else if (event.key === "ArrowRight") colorHsv.s = Math.min(1, colorHsv.s + step);
    else if (event.key === "ArrowUp") colorHsv.v = Math.min(1, colorHsv.v + step);
    else if (event.key === "ArrowDown") colorHsv.v = Math.max(0, colorHsv.v - step);
    else return;
    event.preventDefault();
    setColor(hsvToHex(Number(colorHue.value), colorHsv.s, colorHsv.v));
  });
  for (const preset of colorPresets) {
    preset.addEventListener("click", () => {
      setColor(preset.dataset.color);
      setColorPickerOpen(false);
    });
  }
  colorHex.addEventListener("input", () => {
    const value = colorHex.value.trim();
    const isValid = /^#[\da-f]{6}$/i.test(value);
    colorHex.setAttribute("aria-invalid", String(!isValid));
    colorError.hidden = isValid;
    if (isValid) setColor(value);
  });
  colorHex.addEventListener("blur", () => {
    if (colorHex.getAttribute("aria-invalid") !== "true") return;
    colorHex.value = annotationColor.value;
    colorHex.setAttribute("aria-invalid", "false");
    colorError.hidden = true;
  });
  document.addEventListener("click", (event) => {
    if (!colorPicker.contains(event.target)) setColorPickerOpen(false);
  });

  function selectTool(tool) {
    if (!TOOL_INFO[tool]) return;
    selectedTool = tool;
    for (const button of toolButtons) {
      const active = button.dataset.tool === tool;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", String(active));
    }
    canvas.dataset.tool = tool;
    annotationText.hidden = tool !== "text";
    activeToolLabel.textContent = TOOL_INFO[tool].label;
    activeToolHint.textContent = TOOL_INFO[tool].hint;
    sizeLabel.textContent = tool === "blur" ? "Strength" : "Size";
    colorTrigger.disabled = tool === "blur" || tool === "solid";
    if (colorTrigger.disabled) setColorPickerOpen(false);
    strokeWidth.disabled = tool === "solid";
    if (sourceShot) setStatus(`${TOOL_INFO[tool].label} selected. ${TOOL_INFO[tool].hint}.`);
    if (tool === "text") annotationText.focus();
  }

  for (const button of toolButtons) {
    button.addEventListener("click", () => selectTool(button.dataset.tool));
  }
  selectTool("blur");

  const toolShortcuts = {
    b: "blur",
    r: "solid",
    a: "arrow",
    o: "rectangle",
    e: "ellipse",
    h: "highlight",
    t: "text",
    n: "step",
  };

  function isTextEntry(target) {
    return target instanceof Element &&
      (target.isContentEditable || target.matches("input, textarea, select"));
  }

  function undoEdit() {
    if (!historyPosition) return;
    historyPosition -= 1;
    drawEditor();
    setStatus("Last edit undone.");
  }

  function redoEdit() {
    if (historyPosition >= history.length) return;
    historyPosition += 1;
    drawEditor();
    setStatus("Edit restored.");
  }

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !colorPopover.hidden) {
      event.preventDefault();
      setColorPickerOpen(false);
      colorTrigger.focus();
      return;
    }
    if (!colorPopover.hidden && colorPicker.contains(event.target)) return;
    if (isTextEntry(event.target)) return;
    const key = event.key.toLowerCase();
    if ((event.ctrlKey || event.metaKey) && key === "z") {
      event.preventDefault();
      if (event.shiftKey) redoEdit();
      else undoEdit();
      return;
    }
    if ((event.ctrlKey || event.metaKey) && key === "y") {
      event.preventDefault();
      redoEdit();
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
    if (toolShortcuts[key]) {
      event.preventDefault();
      selectTool(toolShortcuts[key]);
    }
  });

  function loadShot() {
    if (!params.get("id")) {
      setStatus("The screenshot reference is missing. Return to the tab and capture again.", true);
      return;
    }
    chrome.runtime.sendMessage(
      { type: "STILLFRAME_GET_IMAGE_EDITOR_SHOT", id: params.get("id") },
      (result) => {
        if (chrome.runtime.lastError || !result || !result.ok || !result.shot) {
          setStatus("Screenshot data expired or could not be loaded. Capture again to edit.", true);
          return;
        }
        sourceShot = result.shot;
        filename.textContent = sourceShot.filename;
        image.src = sourceShot.dataUrl;
      },
    );
  }

  image.addEventListener("load", () => {
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    previewCanvas.width = image.naturalWidth;
    previewCanvas.height = image.naturalHeight;
    canvasDimensions.textContent = `${image.naturalWidth.toLocaleString()} × ${image.naturalHeight.toLocaleString()} px`;
    history.length = 0;
    historyPosition = 0;
    drawEditor();
    recognizeButton.disabled = false;
    saveButton.disabled = false;
    setStatus("Screenshot loaded. Choose a tool, then drag or click on the image.");
  });
  image.addEventListener("error", () => setStatus("Screenshot image could not be decoded.", true));

  function pointFromEvent(event) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(canvas.width, (event.clientX - rect.left) * canvas.width / rect.width)),
      y: Math.max(0, Math.min(canvas.height, (event.clientY - rect.top) * canvas.height / rect.height)),
    };
  }

  function drawArrow(action, targetContext) {
    const angle = Math.atan2(action.y2 - action.y1, action.x2 - action.x1);
    const head = Math.max(12, action.lineWidth * 3);
    targetContext.beginPath();
    targetContext.moveTo(action.x1, action.y1);
    targetContext.lineTo(action.x2, action.y2);
    targetContext.moveTo(action.x2, action.y2);
    targetContext.lineTo(
      action.x2 - head * Math.cos(angle - Math.PI / 6),
      action.y2 - head * Math.sin(angle - Math.PI / 6),
    );
    targetContext.moveTo(action.x2, action.y2);
    targetContext.lineTo(
      action.x2 - head * Math.cos(angle + Math.PI / 6),
      action.y2 - head * Math.sin(angle + Math.PI / 6),
    );
    targetContext.stroke();
  }

  function drawAction(action, targetContext = context, sourceCanvas = canvas) {
    const x = Math.floor(action.x);
    const y = Math.floor(action.y);
    const width = Math.ceil(action.width);
    const height = Math.ceil(action.height);
    if (action.type === "blur") {
      const selectedLeft = Math.max(0, x);
      const selectedTop = Math.max(0, y);
      const selectedRight = Math.min(canvas.width, Math.ceil(action.x + action.width));
      const selectedBottom = Math.min(canvas.height, Math.ceil(action.y + action.height));
      const selectedWidth = selectedRight - selectedLeft;
      const selectedHeight = selectedBottom - selectedTop;
      if (selectedWidth < 2 || selectedHeight < 2) return;
      const blurRadius = Math.max(1, Math.round((Number(action.lineWidth) || 5) * 12.8));
      const padding = blurRadius * 2;
      const sampleLeft = Math.max(0, selectedLeft - padding);
      const sampleTop = Math.max(0, selectedTop - padding);
      const sampleRight = Math.min(canvas.width, selectedRight + padding);
      const sampleBottom = Math.min(canvas.height, selectedBottom + padding);
      const sampleWidth = sampleRight - sampleLeft;
      const sampleHeight = sampleBottom - sampleTop;
      const sample = document.createElement("canvas");
      sample.width = sampleWidth;
      sample.height = sampleHeight;
      sample.getContext("2d").drawImage(
        sourceCanvas,
        sampleLeft,
        sampleTop,
        sampleWidth,
        sampleHeight,
        0,
        0,
        sampleWidth,
        sampleHeight,
      );
      const blurred = document.createElement("canvas");
      blurred.width = sampleWidth;
      blurred.height = sampleHeight;
      const blurredContext = blurred.getContext("2d");
      blurredContext.filter = `blur(${blurRadius}px)`;
      blurredContext.drawImage(sample, 0, 0);
      targetContext.save();
      targetContext.drawImage(
        blurred,
        selectedLeft - sampleLeft,
        selectedTop - sampleTop,
        selectedWidth,
        selectedHeight,
        selectedLeft,
        selectedTop,
        selectedWidth,
        selectedHeight,
      );
      targetContext.restore();
      sample.width = 0;
      sample.height = 0;
      blurred.width = 0;
      blurred.height = 0;
      return;
    }
    if (action.type === "solid") {
      targetContext.fillStyle = "#000";
      targetContext.fillRect(x, y, width, height);
      return;
    }

    targetContext.save();
    targetContext.strokeStyle = action.color;
    targetContext.fillStyle = action.color;
    targetContext.lineWidth = action.lineWidth;
    targetContext.lineCap = "round";
    targetContext.lineJoin = "round";
    if (action.type === "arrow") {
      drawArrow(action, targetContext);
    } else if (action.type === "rectangle") {
      targetContext.strokeRect(x, y, width, height);
    } else if (action.type === "ellipse") {
      targetContext.beginPath();
      targetContext.ellipse(x + width / 2, y + height / 2, width / 2, height / 2, 0, 0, Math.PI * 2);
      targetContext.stroke();
    } else if (action.type === "highlight") {
      targetContext.globalAlpha = 0.3;
      targetContext.fillRect(x, y, width, height);
    } else if (action.type === "text") {
      targetContext.font = `${Math.max(18, action.lineWidth * 6)}px sans-serif`;
      targetContext.textBaseline = "top";
      targetContext.fillText(action.text, x, y);
    } else if (action.type === "step") {
      const radius = Math.max(14, action.lineWidth * 4);
      targetContext.beginPath();
      targetContext.arc(action.x1, action.y1, radius, 0, Math.PI * 2);
      targetContext.fill();
      targetContext.fillStyle = "#fff";
      targetContext.font = `bold ${Math.max(16, radius)}px sans-serif`;
      targetContext.textAlign = "center";
      targetContext.textBaseline = "middle";
      targetContext.fillText(String(action.number), action.x1, action.y1);
    }
    targetContext.restore();
  }

  function drawEditor() {
    context.clearRect(0, 0, canvas.width, canvas.height);
    if (image.complete && image.naturalWidth) context.drawImage(image, 0, 0);
    for (let index = 0; index < historyPosition; index += 1) drawAction(history[index]);
    undoButton.disabled = historyPosition === 0;
    redoButton.disabled = historyPosition === history.length;
  }

  function showPreview(action) {
    previewContext.clearRect(0, 0, previewCanvas.width, previewCanvas.height);
    if (action) drawAction(action, previewContext, canvas);
  }

  function commitAction(action) {
    if (historyPosition < history.length) history.splice(historyPosition);
    history.push(action);
    if (history.length > MAX_HISTORY) history.shift();
    historyPosition = history.length;
    drawEditor();
    setStatus("Edit applied. Review the image before saving.");
  }

  function selectedStepNumber() {
    return history.slice(0, historyPosition).filter((action) => action.type === "step").length + 1;
  }

  function makeAction(start, end) {
    const type = selectedTool;
    const lineWidth = Number(strokeWidth.value) || 5;
    const x = Math.min(start.x, end.x);
    const y = Math.min(start.y, end.y);
    const width = Math.abs(end.x - start.x);
    const height = Math.abs(end.y - start.y);
    if (type === "text") {
      const text = annotationText.value.trim();
      return text ? { type, x: end.x, y: end.y, text, color: annotationColor.value, lineWidth } : null;
    }
    if (type === "step") {
      return {
        type,
        x1: end.x,
        y1: end.y,
        number: selectedStepNumber(),
        color: annotationColor.value,
        lineWidth,
      };
    }
    if (width < 2 || height < 2) return null;
    return {
      type,
      x,
      y,
      width,
      height,
      x1: start.x,
      y1: start.y,
      x2: end.x,
      y2: end.y,
      color: annotationColor.value,
      lineWidth,
    };
  }

  canvas.addEventListener("pointerdown", (event) => {
    if (!sourceShot || !canvas.width) return;
    event.preventDefault();
    isDrawing = true;
    startPoint = pointFromEvent(event);
    canvas.setPointerCapture(event.pointerId);
    showPreview(makeAction(startPoint, startPoint));
  });
  canvas.addEventListener("pointermove", (event) => {
    if (!isDrawing || !startPoint) return;
    showPreview(makeAction(startPoint, pointFromEvent(event)));
  });
  canvas.addEventListener("pointerup", (event) => {
    if (!isDrawing || !startPoint) return;
    isDrawing = false;
    const action = makeAction(startPoint, pointFromEvent(event));
    showPreview(null);
    startPoint = null;
    if (!action) {
      if (selectedTool === "text") setStatus("Enter a label before placing text.", true);
      return;
    }
    commitAction(action);
  });
  canvas.addEventListener("pointercancel", () => {
    isDrawing = false;
    startPoint = null;
    showPreview(null);
  });

  undoButton.addEventListener("click", undoEdit);
  redoButton.addEventListener("click", redoEdit);

  async function copyTextValue(value, successMessage) {
    try {
      if (!navigator.clipboard || typeof navigator.clipboard.writeText !== "function") {
        throw new Error("clipboard-unavailable");
      }
      await navigator.clipboard.writeText(value);
      setStatus(successMessage);
    } catch (error) {
      const start = textArea.value.indexOf(value);
      textArea.focus();
      if (start >= 0) textArea.setSelectionRange(start, start + value.length);
      else textArea.select();
      setStatus("Clipboard access was denied. The text is selected so you can copy it manually.", true);
    }
  }

  function makeSuggestions(lines) {
    suggestions.replaceChildren();
    for (const line of lines) {
      const entry = document.createElement("div");
      entry.className = "suggestion";
      const text = document.createElement("div");
      text.textContent = `${line.text} (${Math.round(line.confidence)}%)`;
      const redact = document.createElement("button");
      redact.type = "button";
      redact.textContent = "Blur this detected line";
      redact.addEventListener("click", () => commitAction({
        type: "blur",
        x: line.bbox.x0,
        y: line.bbox.y0,
        width: line.bbox.x1 - line.bbox.x0,
        height: line.bbox.y1 - line.bbox.y0,
        lineWidth: Number(strokeWidth.value) || 5,
      }));
      entry.append(text, redact);
      if (line.words.length) {
        const wordList = document.createElement("div");
        wordList.className = "word-suggestions";
        for (const word of line.words) {
          const wordRow = document.createElement("div");
          wordRow.className = "word-suggestion";
          const wordText = document.createElement("span");
          wordText.textContent = word.text;
          const actions = document.createElement("span");
          actions.className = "word-actions";
          const blurWord = document.createElement("button");
          blurWord.type = "button";
          blurWord.textContent = "Blur word";
          blurWord.addEventListener("click", () => {
            const padding = Math.max(2, Math.round((word.bbox.y1 - word.bbox.y0) * 0.12));
            commitAction({
              type: "blur",
              x: word.bbox.x0 - padding,
              y: word.bbox.y0 - padding,
              width: word.bbox.x1 - word.bbox.x0 + padding * 2,
              height: word.bbox.y1 - word.bbox.y0 + padding * 2,
              lineWidth: Number(strokeWidth.value) || 5,
            });
          });
          const copyWord = document.createElement("button");
          copyWord.type = "button";
          copyWord.textContent = "Copy";
          copyWord.addEventListener("click", () =>
            copyTextValue(word.text, `Copied: ${word.text}`));
          actions.append(blurWord, copyWord);
          wordRow.append(wordText, actions);
          wordList.appendChild(wordRow);
        }
        entry.appendChild(wordList);
      }
      suggestions.appendChild(entry);
    }
  }

  recognizeButton.addEventListener("click", async () => {
    recognizeButton.disabled = true;
    copyButton.disabled = true;
    suggestions.replaceChildren();
    setStatus("Loading the bundled English OCR model…");
    try {
      ocrWorker = await Tesseract.createWorker("eng", 1, {
        workerPath: chrome.runtime.getURL("vendor/stillframe-ocr/worker.min.js"),
        corePath: chrome.runtime.getURL("vendor/stillframe-ocr/core"),
        langPath: chrome.runtime.getURL("vendor/stillframe-ocr/tessdata/4.0.0_best_int"),
        workerBlobURL: false,
        gzip: true,
        cacheMethod: "none",
        logger: (progress) => {
          if (progress.status) setStatus(`${progress.status}${Number.isFinite(progress.progress)
            ? ` (${Math.round(progress.progress * 100)}%)`
            : ""}`);
        },
      });
      const { data } = await ocrWorker.recognize(canvas, {}, { blocks: true });
      const organized = StillframeShared.organizeOcrBlocks(data.blocks, data.lines, data.words);
      textArea.value = organized.text;
      makeSuggestions(organized.lines);
      copyButton.disabled = !textArea.value;
      setStatus(organized.lines.length
        ? `Recognition complete: ${organized.lines.length} line(s) in reading order. Review the text and suggestions; OCR can miss content.`
        : "Recognition complete. No text lines were detected; this does not mean the image contains no text.");
    } catch (error) {
      setStatus("Offline OCR could not start or decode this image. No image was uploaded.", true);
    } finally {
      recognizeButton.disabled = false;
      if (ocrWorker) {
        await ocrWorker.terminate();
        ocrWorker = null;
      }
    }
  });

  copyButton.addEventListener("click", () => copyTextValue(textArea.value, "Recognized text copied to the clipboard."));

  saveButton.addEventListener("click", () => {
    if (!sourceShot) return;
    saveButton.disabled = true;
    setStatus("Preparing edited image…");
    const isJpeg = sourceShot.filename.toLowerCase().endsWith(".jpg") ||
      sourceShot.filename.toLowerCase().endsWith(".jpeg");
    const type = isJpeg ? "image/jpeg" : "image/png";
    const extension = isJpeg ? "jpg" : "png";
    const editedDataUrl = canvas.toDataURL(type, 0.95);
    const originalName = sourceShot.filename.replace(/\.[^.]+$/, "");
    chrome.runtime.sendMessage({
      type: "STILLFRAME_SAVE_EDITED_IMAGE",
      dataUrl: editedDataUrl,
      filename: `${originalName}-edited.${extension}`,
    }, (result) => {
      saveButton.disabled = false;
      if (chrome.runtime.lastError || !result || !result.ok) {
        setStatus("Edited image could not be saved. Check Chrome's Downloads permission.", true);
      } else {
        setStatus("Edited screenshot saved.");
      }
    });
  });

  window.addEventListener("pagehide", () => {
    if (ocrWorker) ocrWorker.terminate();
  }, { once: true });

  loadShot();
})();
