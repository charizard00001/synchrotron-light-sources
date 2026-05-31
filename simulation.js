/* ============================================================
   simulation.js
   State · UI wiring · storage-ring animation · ID trajectory ·
   readouts · brightness bars · facility presets.
   Depends on  window.PHYS / window.Spectrum  (spectrum.js).
   ============================================================ */
(function () {
  "use strict";
  const $ = id => document.getElementById(id);
  const { fmtEng, fmtKeV } = window.__fmt;

  // ---------------- STATE ----------------
  const state = {
    mode: "bend",
    E: 3.0, I: 200, timeSpeed: 1.0,
    showCone: true, showTraj: true, animate: true, playing: true,
    // bend
    Bbend: 1.0, rho: 10,
    // wiggler
    B0w: 1.5, lamw: 50, Nw: 50, cmpBM: false,
    // undulator
    Ku: 0.8, lamu: 30, Nu: 100, harm: true, cmpAll: false,
  };

  const FACILITIES = [
    { name: "ESRF-EBS",  loc: "Grenoble, FR", E: 6,   I: 200 },
    { name: "APS-U",     loc: "Argonne, US",  E: 7,   I: 100 },
    { name: "SPring-8",  loc: "Hyōgo, JP",    E: 8,   I: 100 },
    { name: "Indus-2",   loc: "RRCAT, IN",    E: 2.5, I: 300 },
    { name: "Diamond",   loc: "Oxford, UK",   E: 3,   I: 300 },
  ];

  let D = {};                 // derived physics (PHYS.derive)
  function recompute() { D = PHYS.derive(state); }

  // ============================================================
  //  UI WIRING
  // ============================================================
  function bindSlider(id, key, onInput) {
    const el = $(id);
    el.addEventListener("input", () => { state[key] = parseFloat(el.value); onInput && onInput(); refreshAll(); });
  }

  function initUI() {
    // global
    bindSlider("sl-E", "E", () => { syncBendLinks(); });
    bindSlider("sl-I", "I");
    bindSlider("sl-time", "timeSpeed");

    // bend links (ρ ↔ B)
    $("sl-Bbend").addEventListener("input", () => {
      state.Bbend = parseFloat($("sl-Bbend").value);
      state.rho = PHYS.rhoFromB(state.E, state.Bbend);
      pushBendUI(); refreshAll();
    });
    $("sl-rho").addEventListener("input", () => {
      state.rho = parseFloat($("sl-rho").value);
      state.Bbend = PHYS.BFromRho(state.E, state.rho);
      pushBendUI(); refreshAll();
    });

    // wiggler
    bindSlider("sl-B0w", "B0w");
    bindSlider("sl-lamw", "lamw");
    bindSlider("sl-Nw", "Nw");
    $("tg-cmpBM").addEventListener("change", e => { state.cmpBM = e.target.checked; refreshAll(); });

    // undulator
    bindSlider("sl-Ku", "Ku");
    bindSlider("sl-lamu", "lamu");
    bindSlider("sl-Nu", "Nu");
    $("tg-harm").addEventListener("change", e => { state.harm = e.target.checked; refreshAll(); });
    $("tg-cmpAll").addEventListener("change", e => { state.cmpAll = e.target.checked; refreshAll(); });

    // viz toggles
    $("tg-cone").addEventListener("change", e => state.showCone = e.target.checked);
    $("tg-traj").addEventListener("change", e => state.showTraj = e.target.checked);
    $("tg-anim").addEventListener("change", e => state.animate = e.target.checked);

    // play / reset
    $("btn-play").addEventListener("click", () => {
      state.playing = !state.playing;
      $("btn-play").innerHTML = state.playing ? "❚❚ PAUSE" : "▶ PLAY";
      $("beam-status").innerHTML = state.playing
        ? '<span class="led on"></span> BEAM&nbsp;ON' : '<span class="led"></span> BEAM&nbsp;HOLD';
    });
    $("btn-reset").addEventListener("click", resetAll);

    // mode cards
    document.querySelectorAll(".mode-card").forEach(card => {
      card.addEventListener("click", () => setMode(card.dataset.mode));
    });

    // facilities
    const fg = $("fac-grid");
    FACILITIES.forEach(f => {
      const el = document.createElement("div");
      el.className = "fac-card";
      el.innerHTML = `<div><div class="fac-name">${f.name}</div><div class="fac-loc">${f.loc}</div></div>`
        + `<div class="fac-par">${f.E} GeV<br>${f.I} mA</div>`;
      el.addEventListener("click", () => loadFacility(f));
      fg.appendChild(el);
    });

    // harmonic click info (undulator)
    $("spectrum-chart").addEventListener("click", onChartClick);
    document.addEventListener("mousemove", e => {
      if (state.mode !== "undulator") return;
      const h = window.Spectrum.harmonicAt(e.clientX, e.clientY);
      $("spectrum-chart").style.cursor = h ? "pointer" : "default";
    });
  }

  function pushBendUI() {
    $("sl-Bbend").value = clamp(state.Bbend, 0.1, 3);
    $("sl-rho").value = clamp(state.rho, 1, 50);
    $("v-Bbend").textContent = state.Bbend.toFixed(2);
    $("v-rho").textContent = state.rho.toFixed(1);
  }
  function syncBendLinks() {
    // E changed: keep B fixed, recompute ρ
    state.rho = PHYS.rhoFromB(state.E, state.Bbend);
    pushBendUI();
  }

  function onChartClick(e) {
    if (state.mode !== "undulator") return;
    const h = window.Spectrum.harmonicAt(e.clientX, e.clientY);
    const pop = $("harm-pop");
    if (!h) { pop.hidden = true; return; }
    pop.innerHTML = `<b>n = ${h.n}</b> harmonic<br>E = ${h.n}·E₁ = <b>${fmtEng(h.E)} eV</b><br>λ = <b>${PHYS.eV2nm(h.E).toFixed(3)} nm</b><br>ΔE/E ≈ 1/${h.n}N`;
    pop.style.left = Math.min(e.clientX + 14, window.innerWidth - 220) + "px";
    pop.style.top = (e.clientY + 14) + "px";
    pop.hidden = false;
    clearTimeout(pop._t); pop._t = setTimeout(() => pop.hidden = true, 3200);
  }

  // ---------------- MODE SWITCH ----------------
  const MODE_TAG = { bend: "BEND", wiggler: "WIGGLER", undulator: "UNDULATOR" };
  const SPEC_TITLE = { bend: "BENDING MAGNET SPECTRUM", wiggler: "WIGGLER SPECTRUM", undulator: "UNDULATOR SPECTRUM" };
  function setMode(m) {
    state.mode = m;
    document.querySelectorAll(".mode-card").forEach(c => c.classList.toggle("active", c.dataset.mode === m));
    ["bend", "wiggler", "undulator"].forEach(k => $("ctrl-" + k).hidden = (k !== m));
    $("mode-tag").textContent = MODE_TAG[m];
    $("spec-title").textContent = SPEC_TITLE[m];
    $("ring-tag").textContent = m === "bend" ? "DIPOLE SECTOR ACTIVE" : "STRAIGHT · ID ACTIVE";
    refreshAll();
  }

  function loadFacility(f) {
    state.E = f.E; state.I = f.I;
    $("sl-E").value = f.E; $("sl-I").value = f.I;
    $("v-E").textContent = f.E.toFixed(2); $("v-I").textContent = f.I;
    syncBendLinks(); refreshAll();
    // brief flash on the topbar clock
    $("facility-clock").style.color = "#fff";
    setTimeout(() => $("facility-clock").style.color = "", 250);
  }

  function resetAll() {
    Object.assign(state, {
      E: 3.0, I: 200, timeSpeed: 1.0, showCone: true, showTraj: true, animate: true, playing: true,
      Bbend: 1.0, rho: 10, B0w: 1.5, lamw: 50, Nw: 50, cmpBM: false,
      Ku: 0.8, lamu: 30, Nu: 100, harm: true, cmpAll: false,
    });
    // push to controls
    const set = (id, v) => { if ($(id)) $(id).value = v; };
    set("sl-E", 3); set("sl-I", 200); set("sl-time", 1);
    set("sl-Bbend", 1); set("sl-rho", 10);
    set("sl-B0w", 1.5); set("sl-lamw", 50); set("sl-Nw", 50);
    set("sl-Ku", 0.8); set("sl-lamu", 30); set("sl-Nu", 100);
    ["tg-cone", "tg-traj", "tg-anim", "tg-harm"].forEach(i => $(i).checked = true);
    ["tg-cmpBM", "tg-cmpAll"].forEach(i => $(i).checked = false);
    $("btn-play").innerHTML = "❚❚ PAUSE";
    $("beam-status").innerHTML = '<span class="led on"></span> BEAM&nbsp;ON';
    refreshAll();
  }

  // ---------------- REFRESH (labels + spectrum + readouts) ----------------
  function refreshAll() {
    recompute();
    // slider value labels
    $("v-E").textContent = state.E.toFixed(2);
    $("v-I").textContent = Math.round(state.I);
    $("v-time").textContent = state.timeSpeed.toFixed(1);
    $("v-Bbend").textContent = state.Bbend.toFixed(2);
    $("v-rho").textContent = state.rho.toFixed(1);
    $("v-B0w").textContent = state.B0w.toFixed(2);
    $("v-lamw").textContent = Math.round(state.lamw);
    $("v-Nw").textContent = Math.round(state.Nw);
    $("v-Ku").textContent = state.Ku.toFixed(2);
    $("v-lamu").textContent = Math.round(state.lamu);
    $("v-Nu").textContent = Math.round(state.Nu);

    // wiggler K display
    $("kbig-w").querySelector("b").textContent = D.K ? D.K.toFixed(1) : "—";

    // undulator regime pill
    const pill = $("regime-pill");
    if (D.regime === "und") { pill.className = "regime-pill und"; pill.innerHTML = "UNDULATOR · K &lt; 1"; }
    else if (D.regime === "wig") { pill.className = "regime-pill wig"; pill.innerHTML = "WIGGLER · K &gt; 1"; }
    else { pill.className = "regime-pill trans"; pill.innerHTML = "TRANSITION · K ≈ 1"; }

    // cone tag
    $("cone-tag").textContent = "1/γ = " + D.invG_mrad.toFixed(3) + " mrad";

    window.Spectrum.update(D, state);
    renderReadouts();
    renderBrightBars();
  }

  // ---------------- READOUTS ----------------
  function ro(k, v, cls) { return `<div class="ro"><span class="ro-k">${k}</span><span class="ro-v ${cls || ""}">${v}</span></div>`; }
  function roFull(k, v, cls) { return `<div class="ro full"><span class="ro-k">${k}</span><span class="ro-v ${cls || ""}">${v}</span></div>`; }

  function renderReadouts() {
    let h = "";
    h += ro("E", state.E.toFixed(2) + " GeV");
    h += ro("γ", Math.round(D.gamma).toLocaleString());
    h += ro("1/γ", D.invG_mrad.toFixed(3) + " mrad");
    h += ro("I", Math.round(state.I) + " mA");

    if (state.mode === "bend") {
      h += ro("ρ", D.rho.toFixed(2) + " m");
      h += ro("B", D.B.toFixed(3) + " T");
      h += ro("E_c", fmtKeV(D.Ec_keV), "white");
      h += ro("λ_c", D.lamC_nm.toFixed(4) + " nm", "white");
    } else if (state.mode === "wiggler") {
      h += ro("K", D.K.toFixed(2), "amber");
      h += ro("N", Math.round(D.N));
      h += ro("B₀", D.B0.toFixed(3) + " T");
      h += ro("λ_u", Math.round(D.lam_mm) + " mm");
      h += ro("E_c", fmtKeV(D.Ec_keV), "amber");
      h += roFull("Flux enhancement", D.fluxEnh + "× vs single bending magnet", "amber");
    } else {
      h += ro("K", D.K.toFixed(2), D.regime === "und" ? "" : (D.regime === "wig" ? "amber" : "white"));
      h += ro("N", Math.round(D.N));
      h += ro("B₀", D.B0.toFixed(3) + " T");
      h += ro("λ_u", Math.round(D.lam_mm) + " mm");
      h += ro("E₁", fmtEng(D.E1_eV) + " eV", "purple");
      h += ro("λ₁", D.lam1_nm.toFixed(4) + " nm", "purple");
      h += roFull("Brightness enhancement", "N² = " + D.brightEnh.toLocaleString() + "× vs bending magnet", "purple");
      const reg = D.regime === "und" ? ["UNDULATOR (K<1)", ""] : D.regime === "wig" ? ["WIGGLER (K>1)", "amber"] : ["TRANSITION (K≈1)", "white"];
      h += roFull("Regime", reg[0], reg[1]);
    }
    $("readouts").innerHTML = h;
  }

  // ---------------- BRIGHTNESS BARS ----------------
  function renderBrightBars() {
    const Bbm = 1;
    const Bwig = 2 * state.Nw;
    const Bund = Math.pow(state.Nu, 3) / 100;     // N² coherence × ~N collimation
    const items = [
      { lab: "BEND", v: Bbm, col: "#3da9ff", on: state.mode === "bend" },
      { lab: "WIGGLER", v: Bwig, col: "#ffb13d", on: state.mode === "wiggler" },
      { lab: "UNDULATOR", v: Bund, col: "#b98bff", on: state.mode === "undulator" },
    ];
    const lmax = Math.log10(Math.max(Bbm, Bwig, Bund));
    let h = "";
    items.forEach(it => {
      const frac = lmax > 0 ? Math.max(0.03, Math.log10(it.v) / lmax) : 0.03;
      const exp = Math.round(Math.log10(it.v));
      h += `<div class="bbar">
        <div class="bbar-lab" style="color:${it.col};opacity:${it.on ? 1 : .55}">${it.lab}</div>
        <div class="bbar-track"><div class="bbar-fill" style="width:${(frac * 100).toFixed(1)}%;background:${it.col};box-shadow:${it.on ? "0 0 10px " + it.col : "none"}"></div></div>
        <div class="bbar-val">~10${sup(exp)}×</div></div>`;
    });
    $("bright-bars").innerHTML = h;
  }
  function sup(n) { const m = { "-": "⁻", 0: "⁰", 1: "¹", 2: "²", 3: "³", 4: "⁴", 5: "⁵", 6: "⁶", 7: "⁷", 8: "⁸", 9: "⁹" }; return String(n).split("").map(c => m[c] || c).join(""); }

  // ============================================================
  //  CANVAS — STORAGE RING
  // ============================================================
  let ringC, ringX, trajC, trajX, DPR = window.devicePixelRatio || 1;
  function fit(c) {
    const r = c.getBoundingClientRect();
    c.width = Math.max(2, r.width * DPR); c.height = Math.max(2, r.height * DPR);
    return { w: r.width, h: r.height };
  }

  let ringGeom = null;
  function buildRing(w, h) {
    const cx = w / 2, cy = h / 2;
    const W = Math.min(w, h) * 0.40;      // half-extent to flat side
    const r = W * 0.42;                   // corner (bend) radius
    const a = W - r;                      // corner-centre offset
    const segs = [];
    const line = (x0, y0, x1, y1, kind) => {
      const len = Math.hypot(x1 - x0, y1 - y0);
      segs.push({ type: "line", x0, y0, x1, y1, len, kind, ang: Math.atan2(y1 - y0, x1 - x0) });
    };
    const arc = (ccx, ccy, a0, a1, kind) => {
      segs.push({ type: "arc", ccx, ccy, r, a0, a1, len: r * Math.abs(a1 - a0), kind });
    };
    // clockwise from top-left tangent point
    line(cx - a, cy - W, cx + a, cy - W, "straightTop");                 // top straight (ID home)
    arc(cx + a, cy - a, -Math.PI / 2, 0, "bend");                       // TR bend
    line(cx + W, cy - a, cx + W, cy + a, "straight");                    // right straight
    arc(cx + a, cy + a, 0, Math.PI / 2, "bend");                        // BR bend
    line(cx + a, cy + W, cx - a, cy + W, "straight");                    // bottom straight
    arc(cx - a, cy + a, Math.PI / 2, Math.PI, "bend");                  // BL bend
    line(cx - W, cy + a, cx - W, cy - a, "straight");                    // left straight
    arc(cx - a, cy - a, Math.PI, 1.5 * Math.PI, "bend");               // TL bend
    let total = 0; segs.forEach(s => { s.s0 = total; total += s.len; });
    return { cx, cy, W, r, a, segs, total };
  }
  function posAt(g, s) {
    s = ((s % g.total) + g.total) % g.total;
    for (const seg of g.segs) {
      if (s <= seg.s0 + seg.len) {
        const t = (s - seg.s0) / seg.len;
        if (seg.type === "line") {
          return { x: seg.x0 + (seg.x1 - seg.x0) * t, y: seg.y0 + (seg.y1 - seg.y0) * t, ang: seg.ang, seg };
        } else {
          const ang = seg.a0 + (seg.a1 - seg.a0) * t;
          return { x: seg.ccx + seg.r * Math.cos(ang), y: seg.ccy + seg.r * Math.sin(ang), ang: ang + Math.PI / 2, seg };
        }
      }
    }
    return posAt(g, 0);
  }

  let bunchPhase = 0;
  function drawRing(w, h) {
    const x = ringX;
    x.clearRect(0, 0, w * DPR, h * DPR);
    x.save(); x.scale(DPR, DPR);
    if (!ringGeom) ringGeom = buildRing(w, h);
    const g = ringGeom;

    // central radial glow
    const gl = x.createRadialGradient(g.cx, g.cy, 0, g.cx, g.cy, g.W * 1.3);
    gl.addColorStop(0, "rgba(40,90,180,0.10)"); gl.addColorStop(1, "rgba(0,0,0,0)");
    x.fillStyle = gl; x.fillRect(0, 0, w, h);

    const activeStraight = (state.mode !== "bend");
    // draw segments
    g.segs.forEach((seg, i) => {
      const isActiveBend = (state.mode === "bend" && seg.kind === "bend" && i === 1);
      const isActiveID = (activeStraight && seg.kind === "straightTop");
      let col = "#22303f", glow = 0, lw = 7;
      if (seg.kind === "bend") { col = isActiveBend ? "#ffb13d" : "#1f63cf"; glow = isActiveBend ? 22 : 12; }
      if (seg.kind === "straightTop" || seg.kind === "straight") { col = isActiveID ? "#ffb13d" : "#2a3a4c"; glow = isActiveID ? 20 : 0; lw = isActiveID ? 8 : 6; }
      x.lineCap = "round"; x.lineWidth = lw; x.strokeStyle = col;
      x.shadowBlur = glow; x.shadowColor = col;
      x.beginPath();
      if (seg.type === "line") { x.moveTo(seg.x0, seg.y0); x.lineTo(seg.x1, seg.y1); }
      else x.arc(seg.ccx, seg.ccy, seg.r, seg.a0, seg.a1);
      x.stroke();
    });
    x.shadowBlur = 0;

    // section labels
    x.font = "10px 'Share Tech Mono'"; x.fillStyle = "#5a6b80"; x.textAlign = "center";
    label(x, g, "BENDING MAGNET", 1, "#5fa0ff");
    label(x, g, activeStraight ? (state.mode === "wiggler" ? "WIGGLER" : "UNDULATOR") : "STRAIGHT", 0, "#ffb13d");
    // RF cavity marker on right straight
    const rf = posAt(g, g.segs[2].s0 + g.segs[2].len * 0.5);
    x.fillStyle = "#5a6b80"; x.fillText("RF CAVITY", rf.x + 46, rf.y);
    drawRF(x, rf);

    // radiation from active section
    if (state.showCone) drawRingRadiation(x, g);

    // electron bunches
    if (state.animate) {
      const NB = 4;
      for (let b = 0; b < NB; b++) {
        const s = bunchPhase + b * g.total / NB;
        drawBunch(x, g, s);
      }
    } else {
      drawBunch(x, g, g.segs[0].s0 + g.segs[0].len * 0.5);
    }
    x.restore();
  }
  function label(x, g, txt, segIndexFromTop, col) {
    // place label outside the relevant flat side
    let p;
    if (segIndexFromTop === 0) { p = { x: g.cx, y: g.cy - g.W - 14 }; }
    else { p = { x: g.cx + g.W + 4, y: g.cy - g.a - 10 }; }
    x.fillStyle = col; x.textAlign = "center"; x.font = "10px 'Share Tech Mono'";
    x.fillText(txt, p.x, p.y);
  }
  function drawRF(x, p) {
    x.save(); x.strokeStyle = "#5a6b80"; x.lineWidth = 2; x.shadowBlur = 6; x.shadowColor = "#7fd0ff";
    x.strokeRect(p.x - 5, p.y - 7, 10, 14); x.restore();
  }

  function drawBunch(x, g, s) {
    const head = posAt(g, s);
    // comet trail ~30°-of-arc worth of length
    const trailLen = g.total * 0.06;
    const steps = 22;
    for (let i = steps; i >= 1; i--) {
      const p = posAt(g, s - trailLen * i / steps);
      const a = (1 - i / steps);
      x.beginPath();
      x.fillStyle = `rgba(255,240,170,${0.5 * a * a})`;
      x.arc(p.x, p.y, 1 + 2.4 * a, 0, 7); x.fill();
    }
    x.beginPath();
    x.shadowBlur = 14; x.shadowColor = "#fff7c0";
    x.fillStyle = "#fffbe6";
    x.arc(head.x, head.y, 3.2, 0, 7); x.fill();
    x.shadowBlur = 0;
  }

  function drawRingRadiation(x, g) {
    // emit a tangential fan from the middle of the active section, outward from ring centre
    let s, fanDeg, col;
    if (state.mode === "bend") {
      const seg = g.segs[1]; s = seg.s0 + seg.len * 0.5; fanDeg = 26; col = [180, 210, 255];
    } else {
      const seg = g.segs[0]; s = seg.s0 + seg.len * 0.62;
      fanDeg = state.mode === "wiggler" ? 18 : 4; col = state.mode === "wiggler" ? [255, 210, 150] : [210, 180, 255];
    }
    const p = posAt(g, s);
    // outward tangent direction
    let dir = p.ang;
    const outx = p.x - g.cx, outy = p.y - g.cy;
    if (Math.cos(dir) * outx + Math.sin(dir) * outy < 0) dir += Math.PI;
    const L = g.W * 1.15, half = fanDeg * Math.PI / 180;
    const grad = x.createLinearGradient(p.x, p.y, p.x + Math.cos(dir) * L, p.y + Math.sin(dir) * L);
    grad.addColorStop(0, `rgba(${col[0]},${col[1]},${col[2]},0.55)`);
    grad.addColorStop(1, `rgba(${col[0]},${col[1]},${col[2]},0)`);
    x.save();
    x.beginPath(); x.moveTo(p.x, p.y);
    x.lineTo(p.x + Math.cos(dir - half) * L, p.y + Math.sin(dir - half) * L);
    x.lineTo(p.x + Math.cos(dir + half) * L, p.y + Math.sin(dir + half) * L);
    x.closePath(); x.fillStyle = grad; x.fill();
    x.restore();
  }

  // ============================================================
  //  CANVAS — INSERTION DEVICE TRAJECTORY (close-up)
  // ============================================================
  let trajPhase = 0;
  function drawTraj(w, h) {
    const x = trajX;
    x.clearRect(0, 0, w * DPR, h * DPR);
    x.save(); x.scale(DPR, DPR);
    const midY = h * 0.54, padX = 20, x0 = padX, x1 = w - padX, span = x1 - x0;

    // map 1/γ (mrad) -> a visible cone half-angle (deg), collapses with energy
    const coneDeg = clamp(D.invG_mrad * 19, 0.7, 32);
    const coneRad = coneDeg * Math.PI / 180;

    if (!state.showTraj) {
      x.fillStyle = "#3a4a5e"; x.font = "11px 'Share Tech Mono'"; x.textAlign = "center";
      x.fillText("TRAJECTORY HIDDEN", w / 2, midY); x.restore(); return;
    }

    if (state.mode === "bend") drawBendTraj(x, w, h, x0, span, midY, coneRad);
    else drawIDTraj(x, w, h, x0, span, midY, coneRad);

    // 1/γ annotation (bottom-left) + regime note (top-right, no collision)
    x.fillStyle = "#7fd0ff"; x.font = "11px 'Share Tech Mono'"; x.textAlign = "left";
    x.fillText("1/γ = " + D.invG_mrad.toFixed(3) + " mrad", x0, h - 10);
    x.textAlign = "right";
    x.fillStyle = "#5a6b80";
    x.fillText(state.mode === "bend" ? "tangential fan ∝ 1/γ" : (state.mode === "wiggler" ? "K=" + D.K.toFixed(1) + " · fans add incoherently" : "K=" + D.K.toFixed(2) + " · cones overlap coherently"), x1, 16);
    x.restore();
  }

  function drawBendTraj(x, w, h, x0, span, midY, coneRad) {
    // dipole pole pieces (top N / bottom S)
    poleBlock(x, x0, 10, span, 26, "#7a2230", "N");
    poleBlock(x, x0, midY + 64, span, 26, "#1d3f8c", "S");
    // shallow circular arc trajectory
    x.beginPath(); x.lineWidth = 2.4; x.strokeStyle = "#fff7c0"; x.shadowBlur = 8; x.shadowColor = "#fff7c0";
    const sag = 36;
    for (let i = 0; i <= 60; i++) {
      const t = i / 60, px = x0 + span * t;
      const py = midY - sag * Math.sin(Math.PI * t) * 0.0 + (sag) * (Math.pow(t - 0.5, 2) - 0.25) * -1; // gentle curve
      i ? x.lineTo(px, py) : x.moveTo(px, py);
    }
    x.stroke(); x.shadowBlur = 0;
    // tangential radiation fan at apex
    if (state.showCone) {
      const apex = { x: x0 + span * 0.5, y: midY - 0.25 * 36 };
      radCone(x, apex.x, apex.y, -Math.PI / 2 + 0.0, coneRad, span * 0.5, [180, 210, 255], true);
    }
    // moving electron
    const t = (trajPhase * 0.18) % 1;
    const ex = x0 + span * t, ey = midY + (36) * (Math.pow(t - 0.5, 2) - 0.25) * -1;
    electron(x, ex, ey);
  }

  function drawIDTraj(x, w, h, x0, span, midY, coneRad) {
    const isWig = state.mode === "wiggler";
    const visPeriods = isWig ? clamp(Math.round(state.lamw / 12), 4, 8) : clamp(Math.round(state.lamu / 6), 6, 14);
    // visual amplitude grows with K (A ∝ K). Undulator small, wiggler large.
    const amp = clamp(D.K, 0, 30) * (isWig ? 6 : 14);
    const ampPx = Math.min(amp, h * 0.22);
    // alternating magnet poles top & bottom
    const pw = span / (visPeriods * 2);
    for (let i = 0; i < visPeriods * 2; i++) {
      const bx = x0 + i * pw;
      const top = (i % 2 === 0);
      poleBlock(x, bx + 1, 10, pw - 2, 24, top ? "#7a2230" : "#1d3f8c", top ? "N" : "S");
      poleBlock(x, bx + 1, h - 34, pw - 2, 24, top ? "#1d3f8c" : "#7a2230", top ? "S" : "N");
    }
    // sinusoidal trajectory
    x.beginPath(); x.lineWidth = 2.2; x.strokeStyle = "#fff7c0"; x.shadowBlur = 8; x.shadowColor = "#fff7c0";
    const k = visPeriods * 2 * Math.PI;
    for (let i = 0; i <= 240; i++) {
      const t = i / 240, px = x0 + span * t, py = midY + ampPx * Math.sin(k * t);
      i ? x.lineTo(px, py) : x.moveTo(px, py);
    }
    x.stroke(); x.shadowBlur = 0;

    // radiation cones at each crest, emitted along axis (downstream, to the right)
    if (state.showCone) {
      const col = isWig ? [255, 210, 150] : [210, 180, 255];
      const reach = isWig ? span * 0.5 : span * 0.92;
      for (let p = 0; p < visPeriods; p++) {
        const t = (p + 0.25) / visPeriods, px = x0 + span * t, py = midY + ampPx * Math.sin(k * t);
        radCone(x, px, py, 0, coneRad, reach, col, false, isWig ? 0.32 : 0.5);
      }
      // merged forward pencil/fan exiting the device
      radCone(x, x1OfSpan(x0, span), midY, 0, coneRad, span * 0.0, col, false); // marker only
    }
    // moving electron
    const t = (trajPhase * (isWig ? 0.10 : 0.16)) % 1;
    const ex = x0 + span * t, ey = midY + ampPx * Math.sin(k * t);
    electron(x, ex, ey);
  }
  function x1OfSpan(x0, span) { return x0 + span; }

  function poleBlock(x, bx, by, bw, bh, col, letter) {
    x.save();
    const g = x.createLinearGradient(0, by, 0, by + bh);
    g.addColorStop(0, col); g.addColorStop(1, "rgba(0,0,0,0.4)");
    x.fillStyle = g; x.globalAlpha = 0.85;
    x.fillRect(bx, by, bw, bh);
    x.globalAlpha = 1; x.strokeStyle = "rgba(255,255,255,0.08)"; x.strokeRect(bx, by, bw, bh);
    if (bw > 16) { x.fillStyle = "rgba(255,255,255,0.5)"; x.font = "9px 'Share Tech Mono'"; x.textAlign = "center"; x.fillText(letter, bx + bw / 2, by + bh / 2 + 3); }
    x.restore();
  }

  function radCone(x, ox, oy, dir, half, reach, col, twoSided, alpha) {
    alpha = alpha == null ? 0.5 : alpha;
    const draw = (d) => {
      const grad = x.createLinearGradient(ox, oy, ox + Math.cos(d) * reach, oy + Math.sin(d) * reach);
      grad.addColorStop(0, `rgba(${col[0]},${col[1]},${col[2]},${alpha})`);
      grad.addColorStop(1, `rgba(${col[0]},${col[1]},${col[2]},0)`);
      x.beginPath(); x.moveTo(ox, oy);
      x.lineTo(ox + Math.cos(d - half) * reach, oy + Math.sin(d - half) * reach);
      x.lineTo(ox + Math.cos(d + half) * reach, oy + Math.sin(d + half) * reach);
      x.closePath(); x.fillStyle = grad; x.fill();
    };
    draw(dir); if (twoSided) draw(dir + Math.PI);
  }

  function electron(x, ex, ey) {
    x.beginPath(); x.shadowBlur = 12; x.shadowColor = "#fff7c0"; x.fillStyle = "#fffbe6";
    x.arc(ex, ey, 3.4, 0, 7); x.fill(); x.shadowBlur = 0;
  }

  // ============================================================
  //  ANIMATION LOOP
  // ============================================================
  let dims = {};
  function resize() {
    dims.ring = fit(ringC); dims.traj = fit(trajC);
    ringGeom = buildRing(dims.ring.w, dims.ring.h);
    if (window.Spectrum && Chart.getChart) { const c = Chart.getChart("spectrum-chart"); if (c) c.resize(); }
  }

  let last = performance.now();
  function loop(now) {
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    if (state.playing && state.animate) {
      const v = ringGeom ? ringGeom.total * 0.16 * state.timeSpeed : 0;
      bunchPhase += v * dt;
      trajPhase += dt * state.timeSpeed * 6;
    }
    drawRing(dims.ring.w, dims.ring.h);
    drawTraj(dims.traj.w, dims.traj.h);
    requestAnimationFrame(loop);
  }

  // ---------------- helpers ----------------
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

  // ---------------- CLOCK ----------------
  function tickClock() {
    const d = new Date();
    $("facility-clock").textContent =
      String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0") + ":" + String(d.getSeconds()).padStart(2, "0");
  }

  // ============================================================
  //  BOOT
  // ============================================================
  window.addEventListener("DOMContentLoaded", () => {
    ringC = $("ring-canvas"); ringX = ringC.getContext("2d");
    trajC = $("traj-canvas"); trajX = trajC.getContext("2d");
    window.Spectrum.init();
    initUI();
    resize();
    recompute();
    refreshAll();
    setMode("bend");
    tickClock(); setInterval(tickClock, 1000);
    new ResizeObserver(resize).observe($("visuals"));
    window.addEventListener("resize", resize);
    requestAnimationFrame(loop);
  });
})();
