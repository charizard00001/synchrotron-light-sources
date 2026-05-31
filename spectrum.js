/* ============================================================
   spectrum.js
   Physics core + Chart.js spectral-flux plot for all 3 sources.
   Exposes:  window.PHYS  (formulas + derive())
             window.Spectrum  (init / update / hit-testing)
   ============================================================ */
(function () {
  "use strict";

  // ---------- fundamental constants ----------
  const MEC2_GeV = 0.000511;        // electron rest energy  m_e c^2 = 0.511 MeV
  const PLANCK_eV_nm = 1239.84;     // hc in eV·nm  ->  lambda[nm] = 1239.84 / E[eV]

  // ---------- closed-form physics ----------
  const PHYS = {
    MEC2_GeV,
    gamma:    (E_GeV) => E_GeV / MEC2_GeV,                    // Lorentz factor
    Ec_keV:   (E_GeV, B_T) => 0.665 * E_GeV * E_GeV * B_T,   // critical photon energy
    Kval:     (B0_T, lam_cm) => 0.934 * B0_T * lam_cm,        // deflection parameter
    rhoFromB: (E_GeV, B_T) => E_GeV / (0.3 * B_T),            // bending radius [m]
    BFromRho: (E_GeV, rho_m) => E_GeV / (0.3 * rho_m),        // bending field  [T]
    B0FromK:  (K, lam_cm) => K / (0.934 * lam_cm),            // peak field from K
    // undulator fundamental on-axis  E1 [eV]
    E1_eV:    (E_GeV, lam_mm, K) => 950 * E_GeV * E_GeV / (lam_mm * (1 + K * K / 2)),
    eV2nm:    (E_eV) => PLANCK_eV_nm / E_eV,

    // universal bending-magnet spectral shape (Bessel-free approximation):
    //   S(x) ∝ x^(1/3) · e^(-x),   x = E_photon / E_c     (peaks near x≈1/3)
    bmShape: (Eph_eV, Ec_eV) => {
      const x = Eph_eV / Ec_eV;
      return Math.pow(x, 0.3333) * Math.exp(-x);
    },

    /* ---- derive every quantity needed by readouts + visuals ---- */
    derive(s) {
      const E = s.E;
      const gamma = E / MEC2_GeV;
      const invG_mrad = 1000 / gamma;          // 1/γ cone half-angle in mrad
      const d = { E, gamma, invG_mrad, I: s.I };

      if (s.mode === "bend") {
        const B = s.Bbend;
        const rho = E / (0.3 * B);
        const Ec_keV = 0.665 * E * E * B;
        d.B = B; d.rho = rho;
        d.Ec_keV = Ec_keV; d.Ec_eV = Ec_keV * 1000;
        d.lamC_nm = PLANCK_eV_nm / d.Ec_eV;
        d.K = 0;             // a single dipole has no deflection parameter
        d.amp = 0;           // (drawn as an arc, not an oscillation)
      } else if (s.mode === "wiggler") {
        const B0 = s.B0w, lam_cm = s.lamw / 10;
        const K = 0.934 * B0 * lam_cm;
        const Ec_keV = 0.665 * E * E * B0;
        d.B0 = B0; d.lam_mm = s.lamw; d.N = s.Nw; d.K = K;
        d.Ec_keV = Ec_keV; d.Ec_eV = Ec_keV * 1000;
        d.lamC_nm = PLANCK_eV_nm / d.Ec_eV;
        d.fluxEnh = 2 * s.Nw;
        // transverse oscillation amplitude  A = K λ_u / (2π γ)
        d.amp = (K * (s.lamw / 1000)) / (2 * Math.PI * gamma); // metres
      } else { // undulator
        const K = s.Ku, lam_mm = s.lamu, lam_cm = lam_mm / 10;
        const B0 = K / (0.934 * lam_cm);
        const Ec_keV = 0.665 * E * E * B0;
        const E1 = 950 * E * E / (lam_mm * (1 + K * K / 2));
        d.K = K; d.B0 = B0; d.lam_mm = lam_mm; d.N = s.Nu;
        d.E1_eV = E1; d.lam1_nm = PLANCK_eV_nm / E1;
        d.Ec_keV = Ec_keV; d.Ec_eV = Ec_keV * 1000;
        d.brightEnh = s.Nu * s.Nu;
        d.amp = (K * (lam_mm / 1000)) / (2 * Math.PI * gamma);
        d.regime = K < 0.93 ? "und" : (K > 1.07 ? "wig" : "trans");
      }
      return d;
    }
  };

  // ============================================================
  //  SPECTRUM PLOT
  // ============================================================
  const COL = { blue: "#3da9ff", amber: "#ffb13d", purple: "#b98bff" };
  const BASE = 1.0;                 // arbitrary-units baseline for a single dipole peak

  // log-spaced base energy grid  [eV]
  function logGrid(lo, hi, n) {
    const a = Math.log10(lo), b = Math.log10(hi), out = [];
    for (let i = 0; i < n; i++) out.push(Math.pow(10, a + (b - a) * i / (n - 1)));
    return out;
  }
  const GRID = logGrid(1, 1e6, 260);

  // ---- bending-magnet / wiggler continuum as {x,y} points ----
  function continuumCurve(Ec_eV, scale, Icur) {
    return GRID.map(E => ({ x: E, y: BASE * scale * (Icur / 200) * PHYS.bmShape(E, Ec_eV) }));
  }

  // ---- undulator harmonic comb (the heart of the K-transition) ----
  // Returns {points, harmonics:[{n,E,h}]}
  function undulatorCurve(d, Icur) {
    const E1 = d.E1_eV, Ec = d.Ec_eV, N = d.N, K = d.K;
    // coherence: full N² brightness for K<1; decays toward incoherent 2N as K grows
    const coher = 1 / (1 + Math.pow(K / 1.0, 4));
    const collim = N;                                   // central-cone angular collimation
    const heightScale = (N * N * collim) * coher + (2 * N) * (1 - coher);
    // K-driven broadening makes peaks merge into a continuum for K>1
    const broaden = 0.18 * K * K / (1 + 0.3 * K * K);

    const harmonics = [];
    const xs = new Set(GRID);                            // base grid + dense clusters per harmonic
    for (let n = 1; n <= 75; n += 2) {                  // odd harmonics only (on-axis)
      const En = n * E1;
      if (En > 1.2e6) break;
      const env = PHYS.bmShape(En, Ec);                 // harmonics ride the bend envelope
      if (env < 1e-5 && n > 1) continue;
      const h = BASE * heightScale * (Icur / 200) * env;
      const relW = Math.sqrt(1 / (n * N) ** 2 + broaden * broaden); // relative FWHM
      harmonics.push({ n, E: En, h, w: En * relW });
      const half = En * Math.max(relW * 5, 0.002);
      for (let k = -16; k <= 16; k++) xs.add(En + (half * k) / 16);
    }
    const xarr = [...xs].filter(x => x >= 1 && x <= 1e6).sort((a, b) => a - b);
    const pts = xarr.map(E => {
      let y = 0;
      for (const hm of harmonics) {                     // sum of peak-normalised Lorentzians
        const dd = (E - hm.E) / (hm.w / 2);
        y += hm.h / (1 + dd * dd);
      }
      return { x: E, y: Math.max(y, 1e-6) };
    });
    return { points: pts, harmonics };
  }

  let chart = null;
  let lastHarm = [];     // for click hit-testing in undulator mode

  // dashed vertical marker (E_c or E1) drawn via plugin
  const markerPlugin = {
    id: "vmarker",
    afterDatasetsDraw(c) {
      const m = c.$marker; if (!m) return;
      const x = c.scales.x.getPixelForValue(m.value);
      if (!isFinite(x)) return;
      const top = c.chartArea.top, bot = c.chartArea.bottom;
      const ctx = c.ctx;
      ctx.save();
      ctx.setLineDash([5, 4]); ctx.lineWidth = 1.2; ctx.strokeStyle = m.color;
      ctx.beginPath(); ctx.moveTo(x, top); ctx.lineTo(x, bot); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = m.color; ctx.font = "11px 'Share Tech Mono', monospace";
      ctx.textAlign = x > (c.chartArea.left + c.chartArea.right) / 2 ? "right" : "left";
      ctx.fillText(m.label, x + (ctx.textAlign === "right" ? -6 : 6), top + 12);
      ctx.restore();
    }
  };

  const Spectrum = {
    init() {
      const ctx = document.getElementById("spectrum-chart").getContext("2d");
      chart = new Chart(ctx, {
        type: "line",
        data: { datasets: [] },
        options: {
          responsive: true, maintainAspectRatio: false,
          animation: { duration: 220 },
          parsing: false,
          interaction: { mode: "nearest", intersect: false, axis: "x" },
          scales: {
            x: {
              type: "logarithmic", min: 1, max: 1e6,
              title: { display: true, text: "PHOTON ENERGY  [eV]", color: "#62758c", font: { family: "'Share Tech Mono'", size: 10 } },
              grid: { color: "rgba(35,53,74,.35)" },
              ticks: { color: "#62758c", font: { family: "'Roboto Mono'", size: 9 },
                callback: v => { const l = Math.log10(v); return Math.abs(l - Math.round(l)) < 1e-6 ? (v >= 1e3 ? (v / 1e3 + "k") : v) : ""; } }
            },
            y: {
              type: "logarithmic",
              title: { display: true, text: "SPECTRAL BRIGHTNESS  [arb.]", color: "#62758c", font: { family: "'Share Tech Mono'", size: 10 } },
              grid: { color: "rgba(35,53,74,.35)" },
              ticks: { color: "#62758c", font: { family: "'Roboto Mono'", size: 9 },
                callback: v => { const l = Math.log10(v); return Math.abs(l - Math.round(l)) < 1e-6 ? "1e" + Math.round(l) : ""; } }
            }
          },
          plugins: {
            legend: { display: true, labels: { color: "#c8d6e5", font: { family: "'Share Tech Mono'", size: 10 }, boxWidth: 14, usePointStyle: true } },
            tooltip: {
              backgroundColor: "rgba(8,12,18,.95)", borderColor: "#23354a", borderWidth: 1,
              titleColor: "#fff", bodyColor: "#2bff88", titleFont: { family: "'Share Tech Mono'" }, bodyFont: { family: "'Roboto Mono'" },
              callbacks: {
                title: items => "E = " + fmtEng(items[0].parsed.x) + " eV",
                label: it => " " + it.dataset.label + ":  " + it.parsed.y.toExponential(2)
              }
            }
          }
        },
        plugins: [markerPlugin]
      });
    },

    update(d, s) {
      const ds = [];
      let marker = null;
      lastHarm = [];

      const lineBase = { borderWidth: 2, pointRadius: 0, tension: 0.25, fill: true };

      if (s.mode === "bend") {
        ds.push(Object.assign({}, lineBase, {
          label: "Bending Magnet", data: continuumCurve(d.Ec_eV, 100, d.I),
          borderColor: COL.blue, backgroundColor: "rgba(61,169,255,.10)"
        }));
        marker = { value: d.Ec_eV, color: COL.blue, label: "E_c = " + fmtKeV(d.Ec_keV) };
      }

      else if (s.mode === "wiggler") {
        ds.push(Object.assign({}, lineBase, {
          label: "Wiggler (×2N)", data: continuumCurve(d.Ec_eV, 100 * d.fluxEnh, d.I),
          borderColor: COL.amber, backgroundColor: "rgba(255,177,61,.10)"
        }));
        if (s.cmpBM) ds.push(Object.assign({}, lineBase, {
          label: "Single Bending Magnet", data: continuumCurve(d.Ec_eV, 100, d.I),
          borderColor: COL.blue, backgroundColor: "rgba(61,169,255,.05)", borderDash: [6, 4], fill: false
        }));
        marker = { value: d.Ec_eV, color: COL.amber, label: "E_c = " + fmtKeV(d.Ec_keV) };
      }

      else { // undulator
        const u = undulatorCurve(d, d.I);
        lastHarm = u.harmonics;
        ds.push(Object.assign({}, lineBase, {
          label: "Undulator", data: u.points,
          borderColor: COL.purple, backgroundColor: "rgba(185,139,255,.10)", tension: 0
        }));
        if (s.cmpAll) {
          // overlay incoherent references so the brightness gap is visible
          const Bbm = 1.5, EcBM = 0.665 * d.E * d.E * Bbm * 1000;
          ds.push(Object.assign({}, lineBase, {
            label: "Bending Magnet", data: continuumCurve(EcBM, 100, d.I),
            borderColor: COL.blue, backgroundColor: "transparent", fill: false
          }));
          ds.push(Object.assign({}, lineBase, {
            label: "Wiggler (×2N)", data: continuumCurve(EcBM, 100 * 2 * d.N, d.I),
            borderColor: COL.amber, backgroundColor: "transparent", fill: false, borderDash: [6, 4]
          }));
        }
        marker = { value: d.E1_eV, color: COL.purple, label: "E₁ = " + fmtEng(d.E1_eV) + " eV" };
      }

      chart.data.datasets = ds;
      chart.$marker = marker;

      // y-axis range to embrace the full dynamic range
      let maxY = 0;
      ds.forEach(set => set.data.forEach(p => { if (p.y > maxY) maxY = p.y; }));
      chart.options.scales.y.max = Math.pow(10, Math.ceil(Math.log10(maxY)) + 0.3);
      chart.options.scales.y.min = chart.options.scales.y.max / 1e9;
      chart.update();
    },

    // click hit-test for undulator harmonics → returns {n,E} or null
    harmonicAt(clientX, clientY) {
      if (!chart || !lastHarm.length) return null;
      const rect = chart.canvas.getBoundingClientRect();
      const px = clientX - rect.left, py = clientY - rect.top;
      if (py < chart.chartArea.top || py > chart.chartArea.bottom) return null;
      let best = null, bestDx = 24;
      for (const h of lastHarm) {
        const x = chart.scales.x.getPixelForValue(h.E);
        const dx = Math.abs(x - px);
        if (dx < bestDx) { bestDx = dx; best = h; }
      }
      return best;
    }
  };

  // ---------- formatting helpers ----------
  function fmtEng(v) {
    if (v >= 1e6) return (v / 1e6).toFixed(2) + "M";
    if (v >= 1e3) return (v / 1e3).toFixed(2) + "k";
    if (v >= 1) return v.toFixed(1);
    return v.toFixed(3);
  }
  function fmtKeV(keV) {
    if (keV >= 1) return keV.toFixed(2) + " keV";
    return (keV * 1000).toFixed(0) + " eV";
  }

  window.PHYS = PHYS;
  window.Spectrum = Spectrum;
  window.__fmt = { fmtEng, fmtKeV };
})();
