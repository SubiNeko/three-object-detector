(async () => {
  const $ = (id) => document.getElementById(id);
  const canvas = $("view"), ctx = canvas.getContext("2d");
  const video = document.createElement("video");
  video.playsInline = true; video.muted = true;

  const IOU_THRESHOLD = 0.45;
  let confThreshold = 0.5, facing = "environment", stream = null, running = false;
  let configs = [], models = {}, detections = {};

  const ICONS = {
    tv: '<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="4" width="19" height="13" rx="2"/><path d="M8 21h8M12 17v4"/></svg>',
    refrigerator: '<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="5.5" y="2.5" width="13" height="19" rx="2"/><path d="M5.5 10h13M9 6v1.5M9 13v3"/></svg>',
    router: '<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 16.5h.01M11 16.5h.01M7 13L5 6M17 13l2-7M9.5 8.5a3.5 3.5 0 0 1 5 0"/></svg>',
    generic: '<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="4" y="4" width="16" height="16" rx="3"/></svg>'
  };
  const icon = (id) => ICONS[id] || ICONS.generic;

  const err = (m) => { $("err").textContent = m || ""; };
  const setPill = (text, kind) => { $("pillText").textContent = text; $("pill").className = "pill " + (kind || ""); };

  $("conf").addEventListener("input", (e) => {
    confThreshold = e.target.value / 100; $("confOut").textContent = e.target.value + "%";
  });

  ort.env.wasm.wasmPaths = new URL("lib/", document.baseURI).href;
  ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 2) : 1;
  setPill("Loading detectors…", "busy");

  try { configs = await (await fetch("models.json")).json(); }
  catch (e) { err("Could not read models.json. Open the site through the server (node server.js), not by double-clicking index.html."); return; }

  // ---- choices: "All 3" + one card per object (pick one) ----
  const ALL_ICON = '<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/></svg>';
  $("chips").innerHTML = configs.map((c) => `<span style="color:${c.color}">${icon(c.id)}</span>`).join("");

  let mode = null;  // nothing chosen until the user clicks a card
  const choices = [{ id: "all", label: `All ${configs.length}`, color: "#5B4BFF", isAll: true }, ...configs];
  choices.forEach((c) => {
    const el = document.createElement("label");
    el.className = "card"; el.style.setProperty("--c", c.color);
    el.innerHTML = `<input type="radio" name="target" value="${c.id}" ${c.id === mode ? "checked" : ""}>
      <div class="ico">${c.isAll ? ALL_ICON : icon(c.id)}</div>
      <div><div class="name">${c.label}</div><div class="meter"><i></i></div></div>
      <span class="badge"></span>`;
    el.querySelector("input").addEventListener("change", () => { mode = c.id; applyMode(); });
    c.el = el; $("list").appendChild(el);
  });
  const allCard = choices[0];

  configs.forEach((c) => { c.enabled = true; c.best = 0; });

  function render(c) {
    const inView = c.enabled && c.best > 0;
    c.el.classList.toggle("off", !c.loaded);
    c.el.classList.toggle("picked", c.enabled);
    c.el.classList.toggle("inview", inView);
    c.el.querySelector(".meter i").style.width = (inView ? Math.round(c.best * 100) : 0) + "%";
    c.el.querySelector(".badge").textContent = !c.loaded ? "Not loaded" : inView ? Math.round(c.best * 100) + "%" : "Searching";
    renderAll();
  }
  function renderAll() {
    const picked = mode === "all", n = configs.filter((c) => c.enabled && c.best > 0).length;
    allCard.el.classList.toggle("picked", picked);
    allCard.el.classList.toggle("inview", picked && n > 0);
    allCard.el.querySelector(".meter i").style.width = picked ? Math.round(n / configs.length * 100) + "%" : "0%";
    allCard.el.querySelector(".badge").textContent = n > 0 ? `${n} of ${configs.length} in view` : "Searching";
  }
  function applyMode() {
    configs.forEach((c) => {
      c.enabled = c.loaded !== false && mode !== null && (mode === "all" || mode === c.id);
      detections[c.id] = []; c.best = 0; render(c);
    });
  }

  // ---- load models ----
  const problems = [];
  await Promise.all(configs.map(async (c) => {
    try {
      const head = await fetch(c.file, { method: "HEAD" });
      if (!head.ok) throw new Error(`File not found: ${c.file}. Put the model in the models folder and name it exactly ${c.file.split("/").pop()}.`);
      models[c.id] = await ort.InferenceSession.create(c.file, { executionProviders: ["wasm"], graphOptimizationLevel: "all" });
      c.loaded = true;
    } catch (e) {
      console.error(c.file, e); c.loaded = false; c.enabled = false; c.el.querySelector("input").disabled = true;
      problems.push(e.message || String(e));
    }
  }));
  applyMode();
  const ready = configs.filter((c) => c.loaded).length;
  if (problems.length) err(problems.join("  |  "));
  setPill(ready === configs.length ? `${ready} detectors ready` : `${ready} of ${configs.length} loaded (see console)`, ready ? "ok" : "");
  $("startBtn").disabled = ready === 0; $("startLabel").textContent = "Start camera";

  // ---- preprocessing ----
  const work = document.createElement("canvas"), wctx = work.getContext("2d", { willReadFrequently: true });
  function preprocess(size) {
    work.width = size; work.height = size;
    const vw = video.videoWidth, vh = video.videoHeight;
    const r = Math.min(size / vw, size / vh);
    const nw = Math.round(vw * r), nh = Math.round(vh * r);
    const dx = Math.floor((size - nw) / 2), dy = Math.floor((size - nh) / 2);
    wctx.fillStyle = "rgb(114,114,114)"; wctx.fillRect(0, 0, size, size);
    wctx.drawImage(video, 0, 0, vw, vh, dx, dy, nw, nh);
    const px = wctx.getImageData(0, 0, size, size).data, n = size * size;
    const out = new Float32Array(3 * n);
    for (let i = 0, j = 0; i < n; i++, j += 4) { out[i] = px[j] / 255; out[n + i] = px[j + 1] / 255; out[2 * n + i] = px[j + 2] / 255; }
    return { tensor: new ort.Tensor("float32", out, [1, 3, size, size]), r, dx, dy };
  }

  // ---- postprocessing ----
  function iou(a, b) {
    const x1 = Math.max(a.x, b.x), y1 = Math.max(a.y, b.y);
    const x2 = Math.min(a.x + a.w, b.x + b.w), y2 = Math.min(a.y + a.h, b.y + b.h);
    const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
    return inter / (a.w * a.h + b.w * b.h - inter + 1e-9);
  }
  function postprocess(out, pre, thr) {
    const [, rows, N] = out.dims, d = out.data, nc = rows - 4, cands = [];
    for (let i = 0; i < N; i++) {
      let best = 0;
      for (let k = 0; k < nc; k++) { const s = d[(4 + k) * N + i]; if (s > best) best = s; }
      if (best < thr) continue;
      const cx = d[i], cy = d[N + i], w = d[2 * N + i], h = d[3 * N + i];
      cands.push({ x: (cx - w / 2 - pre.dx) / pre.r, y: (cy - h / 2 - pre.dy) / pre.r, w: w / pre.r, h: h / pre.r, score: best });
    }
    cands.sort((a, b) => b.score - a.score);
    const keep = [];
    for (const c of cands) { if (keep.every((k) => iou(k, c) < IOU_THRESHOLD)) keep.push(c); if (keep.length >= 20) break; }
    return keep;
  }

  // ---- camera ----
  async function startCamera() {
    err("");
    if (stream) stream.getTracks().forEach((t) => t.stop());
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 720 } } });
    } catch (e) {
      err(e.name === "NotAllowedError" ? "Camera permission was blocked. Allow the camera in the address bar, then press Start camera again."
        : e.name === "NotFoundError" ? "No camera found on this device." : "Could not start the camera: " + e.message);
      return false;
    }
    video.srcObject = stream; await video.play();
    canvas.width = video.videoWidth; canvas.height = video.videoHeight;
    $("start").hidden = true; $("flip").disabled = false; $("snap").disabled = false; $("live").classList.add("on");
    return true;
  }
  $("startBtn").addEventListener("click", async () => { if (await startCamera() && !running) { running = true; draw(); detectLoop(); } });
  $("flip").addEventListener("click", async () => { facing = facing === "environment" ? "user" : "environment"; await startCamera(); });

  // ---- drawing ----
  function draw() {
    if (video.readyState >= 2) {
      if (canvas.width !== video.videoWidth) { canvas.width = video.videoWidth; canvas.height = video.videoHeight; }
      ctx.drawImage(video, 0, 0);
      const lw = Math.max(3, canvas.width / 320), fs = Math.max(16, canvas.width / 55);
      ctx.lineWidth = lw; ctx.lineJoin = "round"; ctx.font = `600 ${fs}px Figtree, system-ui, sans-serif`; ctx.textBaseline = "top";
      for (const c of configs) {
        if (!c.enabled) continue;
        for (const b of detections[c.id] || []) {
          ctx.strokeStyle = c.color; ctx.strokeRect(b.x, b.y, b.w, b.h);
          const text = `${c.label} ${Math.round(b.score * 100)}%`, tw = ctx.measureText(text).width + 14, th = fs + 10;
          const ty = b.y - th < 0 ? b.y : b.y - th;
          ctx.fillStyle = c.color; ctx.beginPath(); ctx.roundRect(b.x - lw / 2, ty, tw, th, 6); ctx.fill();
          ctx.fillStyle = "#fff"; ctx.fillText(text, b.x - lw / 2 + 7, ty + 5);
        }
      }
    }
    requestAnimationFrame(draw);
  }

  // ---- detection loop ----
  async function detectLoop() {
    let last = performance.now(), fps = 0;
    while (true) {
      if (video.readyState < 2 || video.videoWidth === 0) { await new Promise((r) => setTimeout(r, 100)); continue; }
      const active = configs.filter((c) => c.loaded && c.enabled);
      if (!active.length) { $("hud").textContent = "Pick something to find"; await new Promise((r) => setTimeout(r, 200)); continue; }
      for (const c of active) {
        try {
          const pre = preprocess(c.size);
          const res = await models[c.id].run({ [models[c.id].inputNames[0]]: pre.tensor });
          const dets = postprocess(res[models[c.id].outputNames[0]], pre, confThreshold);
          detections[c.id] = dets;
          c.best = dets.length ? dets[0].score : 0;
          render(c);
        } catch (e) { console.error(e); err("Detection error: " + e.message); await new Promise((r) => setTimeout(r, 1000)); }
      }
      const now = performance.now(); fps = 0.8 * fps + 0.2 * (1000 / (now - last)); last = now;
      $("hud").textContent = `Live · ${fps.toFixed(1)} scans/sec`;
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  // ---- save photo ----
  $("snap").addEventListener("click", () => {
    canvas.toBlob((blob) => {
      const a = document.createElement("a"); a.href = URL.createObjectURL(blob);
      a.download = "room-scan-" + new Date().toISOString().replace(/[:.]/g, "-") + ".png"; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }, "image/png");
  });
})();
