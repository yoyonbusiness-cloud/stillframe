(() => {
  "use strict";

  const canvas = document.getElementById("sceneCanvas");
  const ctx = canvas.getContext("2d");
  const viewport = document.getElementById("viewport");
  const rawOverlay = document.getElementById("rawOverlay");
  const splitLine = document.getElementById("splitLine");

  const layerSubs = document.getElementById("layerSubs");
  const layerUI = document.getElementById("layerUI");
  const layerCursor = document.getElementById("layerCursor");
  const layerWatermark = document.getElementById("layerWatermark");

  const simSubs = document.getElementById("simSubs");
  const simUI = document.getElementById("simUI");
  const simCursor = document.getElementById("simCursor");
  const simWatermark = document.getElementById("simWatermark");
  const simTrimBars = document.getElementById("simTrimBars");

  const simFlash = document.getElementById("simFlash");
  const simToast = document.getElementById("simToast");
  const contactGrid = document.getElementById("contactGrid");
  const contactCount = document.getElementById("contactCount");

  const heroCaptureBtn = document.getElementById("heroCaptureBtn");
  const heroToggleSubsBtn = document.getElementById("heroToggleSubsBtn");
  const heroToggleLabel = document.getElementById("heroToggleLabel");
  const miniCaptureBtn = document.getElementById("miniCaptureBtn");
  const miniToggleSubsBtn = document.getElementById("miniToggleSubsBtn");
  const miniToggleLabel = document.getElementById("miniToggleLabel");
  const miniStatus = document.getElementById("miniStatus");

  let splitPct = 54;
  let dragging = false;
  let subsManuallyHidden = false;
  let shotCounter = 0;
  let toastTimer = 0;

  /* ------------------------------------------------------------------ */
  /* Procedural atmospheric cinema frame on canvas                       */
  /* ------------------------------------------------------------------ */
  function drawScene(timeSec) {
    const w = canvas.width;
    const h = canvas.height;

    // Dusk sky gradient
    const sky = ctx.createLinearGradient(0, 0, 0, h * 0.72);
    sky.addColorStop(0, "#0b1020");
    sky.addColorStop(0.5, "#19213a");
    sky.addColorStop(0.85, "#422b3e");
    sky.addColorStop(1, "#7c4743");
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);

    // Distant horizon glow
    const sunGlow = ctx.createRadialGradient(w * 0.62, h * 0.62, 10, w * 0.62, h * 0.62, 340);
    sunGlow.addColorStop(0, "rgba(255, 168, 107, 0.48)");
    sunGlow.addColorStop(0.45, "rgba(217, 72, 50, 0.16)");
    sunGlow.addColorStop(1, "rgba(10, 11, 13, 0)");
    ctx.fillStyle = sunGlow;
    ctx.fillRect(0, 0, w, h);

    // Soft clouds
    ctx.fillStyle = "rgba(255, 198, 168, 0.08)";
    for (let i = 0; i < 6; i += 1) {
      const cx = ((i * 250 + timeSec * 7) % (w + 300)) - 150;
      const cy = 120 + (i % 3) * 48;
      ctx.beginPath();
      ctx.ellipse(cx, cy, 170 + (i % 2) * 50, 18 + (i % 3) * 6, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Distant mountain / skyline ridge
    ctx.fillStyle = "#10131e";
    ctx.beginPath();
    ctx.moveTo(0, h * 0.64);
    ctx.lineTo(w * 0.14, h * 0.54);
    ctx.lineTo(w * 0.29, h * 0.6);
    ctx.lineTo(w * 0.45, h * 0.51);
    ctx.lineTo(w * 0.58, h * 0.59);
    ctx.lineTo(w * 0.74, h * 0.53);
    ctx.lineTo(w * 0.89, h * 0.58);
    ctx.lineTo(w, h * 0.52);
    ctx.lineTo(w, h * 0.7);
    ctx.lineTo(0, h * 0.7);
    ctx.closePath();
    ctx.fill();

    // Lake / wet harbor water reflection
    const waterTop = h * 0.65;
    const water = ctx.createLinearGradient(0, waterTop, 0, h);
    water.addColorStop(0, "#191c2b");
    water.addColorStop(1, "#08090d");
    ctx.fillStyle = water;
    ctx.fillRect(0, waterTop, w, h - waterTop);

    // Shimmering reflection lines
    for (let i = 0; i < 36; i += 1) {
      const y = waterTop + 8 + i * 6.8;
      const sway = Math.sin(timeSec * 1.4 + i * 0.7) * 14;
      const width = 180 - i * 3.2;
      const alpha = Math.max(0.02, 0.28 - i * 0.007);
      ctx.fillStyle = `rgba(255, 174, 118, ${alpha})`;
      ctx.fillRect(w * 0.62 - width / 2 + sway, y, width, 2);
    }

    // Foreground train / pier silhouette & lantern
    ctx.fillStyle = "#08090c";
    ctx.fillRect(0, h * 0.72, w * 0.42, h * 0.28);
    ctx.beginPath();
    ctx.moveTo(w * 0.42, h * 0.72);
    ctx.lineTo(w * 0.5, h * 0.77);
    ctx.lineTo(w * 0.5, h);
    ctx.lineTo(w * 0.42, h);
    ctx.closePath();
    ctx.fill();

    // Pier railing posts
    ctx.fillStyle = "#0e1015";
    for (let x = 36; x < w * 0.47; x += 68) {
      ctx.fillRect(x, h * 0.65, 5, h * 0.09);
    }
    ctx.fillRect(0, h * 0.655, w * 0.475, 4);

    // Warm lantern glow
    const lx = w * 0.37;
    const ly = h * 0.625;
    const pulse = 1 + Math.sin(timeSec * 2.5) * 0.06;
    const lantern = ctx.createRadialGradient(lx, ly, 2, lx, ly, 78 * pulse);
    lantern.addColorStop(0, "rgba(255, 224, 160, 0.95)");
    lantern.addColorStop(0.28, "rgba(232, 152, 72, 0.42)");
    lantern.addColorStop(1, "rgba(232, 152, 72, 0)");
    ctx.fillStyle = lantern;
    ctx.fillRect(lx - 90, ly - 90, 180, 180);

    ctx.fillStyle = "#ffe6b3";
    ctx.beginPath();
    ctx.arc(lx, ly, 4, 0, Math.PI * 2);
    ctx.fill();

    // Subtle cinema letterbox bars
    ctx.fillStyle = "#050607";
    ctx.fillRect(0, 0, w, 26);
    ctx.fillRect(0, h - 26, w, 26);
  }

  function animate(now) {
    drawScene(now * 0.001);
    requestAnimationFrame(animate);
  }
  requestAnimationFrame(animate);

  /* ------------------------------------------------------------------ */
  /* Split compare & toggle controls                                     */
  /* ------------------------------------------------------------------ */
  function setSplit(pct) {
    splitPct = Math.max(4, Math.min(96, pct));
    splitLine.style.left = `${splitPct}%`;
    splitLine.setAttribute("aria-valuenow", String(Math.round(splitPct)));
    rawOverlay.style.clipPath = `inset(0 ${100 - splitPct}% 0 0)`;
  }

  function updateSplitFromClientX(clientX) {
    const rect = viewport.getBoundingClientRect();
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setSplit(pct);
  }

  splitLine.addEventListener("pointerdown", (e) => {
    dragging = true;
    splitLine.setPointerCapture(e.pointerId);
    updateSplitFromClientX(e.clientX);
  });

  window.addEventListener("pointermove", (e) => {
    if (dragging) updateSplitFromClientX(e.clientX);
  });

  window.addEventListener("pointerup", () => {
    dragging = false;
  });

  splitLine.addEventListener("keydown", (e) => {
    if (e.key === "ArrowLeft") setSplit(splitPct - 4);
    if (e.key === "ArrowRight") setSplit(splitPct + 4);
  });

  function syncOverlayVisibility() {
    layerSubs.classList.toggle("is-hidden-layer", subsManuallyHidden);
    heroToggleLabel.textContent = subsManuallyHidden ? "Restore subs" : "Toggle subs";
    miniToggleSubsBtn.setAttribute("aria-pressed", subsManuallyHidden ? "true" : "false");
    miniToggleLabel.textContent = subsManuallyHidden ? "Subtitles hidden" : "Hide subtitles";
  }

  function showToast(msg) {
    simToast.textContent = msg;
    simToast.classList.add("show");
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      simToast.classList.remove("show");
    }, 2000);
  }

  function toggleSubs() {
    subsManuallyHidden = !subsManuallyHidden;
    syncOverlayVisibility();
    showToast(subsManuallyHidden ? "Subtitles hidden" : "Subtitles restored");
  }

  /* ------------------------------------------------------------------ */
  /* Simulated Clean Frame Capture                                       */
  /* ------------------------------------------------------------------ */
  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  function simulateCapture() {
    // Temporarily hide whatever the user chose to strip
    const hideS = simSubs.checked;
    const hideU = simUI.checked;
    const hideC = simCursor.checked;
    const hideW = simWatermark.checked;

    if (hideS) layerSubs.classList.add("is-hidden-layer");
    if (hideU) layerUI.classList.add("is-hidden-layer");
    if (hideC) layerCursor.classList.add("is-hidden-layer");
    if (hideW) layerWatermark.classList.add("is-hidden-layer");

    simFlash.style.opacity = "0.8";
    window.setTimeout(() => {
      simFlash.style.opacity = "0";
    }, 100);

    // Export clean canvas frame to contact sheet (crop 26px letterbox bars when Trim black bars is on)
    shotCounter += 1;
    const now = new Date();
    const filename = `stillframe-${now.getFullYear()}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}-${pad2(now.getHours())}${pad2(now.getMinutes())}${pad2(now.getSeconds())}.png`;
    let outW = canvas.width;
    let outH = canvas.height;
    let dataUrl = "";
    if (simTrimBars && simTrimBars.checked) {
      const trimCanvas = document.createElement("canvas");
      trimCanvas.width = canvas.width;
      trimCanvas.height = canvas.height - 52;
      trimCanvas.getContext("2d").drawImage(
        canvas,
        0,
        26,
        canvas.width,
        canvas.height - 52,
        0,
        0,
        canvas.width,
        canvas.height - 52,
      );
      outH = trimCanvas.height;
      dataUrl = trimCanvas.toDataURL("image/png");
    } else {
      dataUrl = canvas.toDataURL("image/png");
    }

    const card = document.createElement("div");
    card.className = "shot-card";
    card.innerHTML = `
      <img src="${dataUrl}" alt="Captured clean frame ${shotCounter}" />
      <div class="shot-meta">
        <span>#${shotCounter} · ${outW}×${outH}</span>
        <a class="shot-dl" href="${dataUrl}" download="${filename}">Download</a>
      </div>
    `;
    contactGrid.prepend(card);
    if (contactGrid.children.length > 4) {
      contactGrid.removeChild(contactGrid.lastElementChild);
    }

    contactCount.textContent = `${shotCounter} clean ${shotCounter === 1 ? "frame" : "frames"} captured`;
    showToast(`Clean frame saved — ${filename}`);
    miniStatus.textContent = "Frame saved.";
    window.setTimeout(() => {
      miniStatus.textContent = "";
    }, 2000);

    window.setTimeout(() => {
      if (!subsManuallyHidden) layerSubs.classList.remove("is-hidden-layer");
      layerUI.classList.remove("is-hidden-layer");
      layerCursor.classList.remove("is-hidden-layer");
      layerWatermark.classList.remove("is-hidden-layer");
    }, 260);
  }

  heroCaptureBtn.addEventListener("click", simulateCapture);
  miniCaptureBtn.addEventListener("click", simulateCapture);
  heroToggleSubsBtn.addEventListener("click", toggleSubs);
  miniToggleSubsBtn.addEventListener("click", toggleSubs);

  // Also respond to real Alt+Shift+S and Alt+Shift+H on the demo page
  window.addEventListener("keydown", (e) => {
    if (e.altKey && e.shiftKey && e.key.toLowerCase() === "s") {
      e.preventDefault();
      simulateCapture();
    } else if (e.altKey && e.shiftKey && e.key.toLowerCase() === "h") {
      e.preventDefault();
      toggleSubs();
    }
  });

  setSplit(54);
})();
