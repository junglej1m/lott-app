(() => {
  if (window.__dlgExtInitialized) return;
  window.__dlgExtInitialized = true;

  function detectGame() {
    const p = location.pathname.toLowerCase();
    if (p.includes("oz-lotto") && (p.includes("/play") || location.hostname.includes("lotterywest"))) {
      return {
        id: "oz", key: "oz", label: "Oz Lotto (7/47)", k: 7, maxBall: 47,
        presets: [
          { n: 7, label: "7g ($10.20 SA ★)" },
          { n: 6, label: "6g ($8.75 SA)" },
          { n: 4, label: "4g ($5.85 SA)" },
        ],
        defaultN: 7,
      };
    }
    if ((p.includes("weekday-windfall") || p.includes("millionaire-medley")) && (p.includes("/play") || location.hostname.includes("lotterywest"))) {
      return {
        id: "ww", key: "medley", label: "Weekday Windfall (6/45)", k: 6, maxBall: 45,
        presets: [
          { n: 6, label: "6g ($4.00 SA ★)" },
          { n: 4, label: "4g ($2.70 SA)" },
          { n: 3, label: "3g ($2.00 WA)" },
        ],
        defaultN: 6,
      };
    }
    if ((p.includes("saturday") || p.includes("x-lotto") || p.includes("tattslotto") || p.includes("gold-lotto")) && (p.includes("/play") || location.hostname.includes("lotterywest"))) {
      return {
        id: "sat", key: "saturday", label: "Saturday X Lotto (6/45) • lower priority", k: 6, maxBall: 45,
        presets: [
          { n: 6, label: "6g ($5.75 SA)" },
          { n: 4, label: "4g ($3.85 SA)" },
        ],
        defaultN: 6,
      };
    }
    if (p.includes("powerball") && (p.includes("/play") || location.hostname.includes("lotterywest"))) {
      return {
        id: "pb", key: "powerball", label: "Powerball (7/35 + PB) • lower priority", k: 7, maxBall: 35, hasPowerball: true,
        presets: [
          { n: 8, label: "8g ($12.60 SA)" },
          { n: 4, label: "4g ($6.25 WA)" },
        ],
        defaultN: 8,
      };
    }
    if (p.includes("set-for-life") && (p.includes("/play") || location.hostname.includes("lotterywest"))) {
      return {
        id: "sfl", key: "setforlife", label: "Set for Life (7/44) • lower priority", k: 7, maxBall: 44,
        presets: [
          { n: 2, label: "2g × 7d ($11.00 SA)" },
        ],
        defaultN: 2,
      };
    }
    return null;
  }

  // === Widened Soft-Scored Anti-Crowding Generator (M6 — matches web app & Python) ===
  const OVERCROWDED = new Set([1, 3, 5, 7, 8, 9, 11, 12, 13, 19, 21, 27]);
  const OZ_WEIGHTS = {16:0.985,26:0.992,28:0.995,30:0.998,32:0.966,33:0.993,34:0.97,35:0.99,36:0.945,37:0.969,38:0.947,39:0.933,40:0.944,41:0.932,42:0.962,43:0.945,44:0.941,45:0.978,46:0.831,47:0.836};
  const MED_WEIGHTS = {30:0.93,31:0.94,32:0.852,33:0.89,34:0.844,35:0.89,36:0.86,37:0.812,38:0.82,39:0.78,40:0.868,41:0.788,42:0.836,43:0.804,44:0.796,45:0.828};

  // Lower-priority games (mirrors NUMBER_GAMES in src/game_plan_2_generator.py)
  const SAT_WEIGHTS = {30:1.08,31:1.08,32:0.836,33:0.89,34:0.844,35:0.89,36:0.868,37:0.828,38:0.812,39:0.78,40:0.86,41:0.788,42:0.82,43:0.804,44:0.796,45:0.852};
  const PB_WEIGHTS = {2:1.05,4:1.05,6:1.05,10:1.05,14:1.0,15:1.0,16:1.0,17:1.0,18:1.0,20:1.0,22:0.97,23:1.0,24:0.97,25:0.97,26:0.97,28:0.97,29:0.97,30:0.97,31:0.97,32:0.9,33:0.9,34:0.9,35:0.9};
  const SFL_WEIGHTS = {24:1.08,25:1.08,26:1.08,28:1.08,29:1.08,30:1.08,31:1.08,32:0.86,33:0.89,34:0.836,35:0.844,36:0.852,37:0.868,38:0.788,39:0.78,40:0.82,41:0.804,42:0.812,43:0.796,44:0.828};
  const PB_BEST_POWERBALLS = [1, 2, 16, 17, 6, 14, 4, 10];  // 8 least-picked of 1-20
  const GEN_CFG = {
    oz:         { k: 7, weights: OZ_WEIGHTS, bdayCap: 2 },
    medley:     { k: 6, weights: MED_WEIGHTS, bdayCap: 2 },
    saturday:   { k: 6, weights: SAT_WEIGHTS, bdayCap: 2 },
    powerball:  { k: 7, weights: PB_WEIGHTS, bdayCap: null },  // 1-35 barrel: birthdays unavoidable
    setforlife: { k: 7, weights: SFL_WEIGHTS, bdayCap: 2 },
  };

  function randInt(max) {
    const buf = new Uint32Array(1);
    const lim = Math.floor(0x100000000 / max) * max;
    let x;
    do { crypto.getRandomValues(buf); x = buf[0]; } while (x >= lim);
    return x % max;
  }
  function sample(arr, k) {
    const c = arr.slice();
    for (let i = 0; i < k; i++) {
      const j = i + randInt(c.length - i);
      [c[i], c[j]] = [c[j], c[i]];
    }
    return c.slice(0, k);
  }
  function lineStats(s) {
    let adj = 0, cols = 0, diag = 0, run = 1, maxRun = 1, maxAp = 2, gapEnt = 0;
    const set = new Set(s);
    const totG = s.length > 1 ? s[s.length - 1] - s[0] : 0;
    for (let i = 0; i < s.length; i++) {
      if (i > 0) {
        const g = s[i] - s[i - 1];
        if (totG > 0 && g > 0) gapEnt -= (g / totG) * Math.log(g / totG);
        run = (g === 1) ? run + 1 : 1;
        if (run > maxRun) maxRun = run;
      }
      for (let j = i + 1; j < s.length; j++) {
        const d = s[j] - s[i];
        if (d === 1) adj++;
        if (d % 10 === 0) cols++;
        if (d === 6 || d === 11) diag++;
        let cnt = 2, nxt = s[j] + d;
        while (set.has(nxt)) { cnt++; nxt += d; }
        if (cnt > maxAp) maxAp = cnt;
      }
    }
    const bdays = s.filter(b => b <= 31).length;
    const over = s.filter(b => OVERCROWDED.has(b)).length;
    const anchor = s.some(b => b === 46 || b === 47);
    return { adj, cols, diag, maxRun, maxAp, gapEnt, bdays, over, anchor };
  }
  function generateLines(gameKey, nGames) {
    const isOz = gameKey === "oz";
    const cfg = GEN_CFG[gameKey];
    const k = cfg.k, weights = cfg.weights, capB = cfg.bdayCap;
    const pool = Object.keys(weights).map(Number).sort((a, b) => a - b);
    const chosen = [], chosenKeys = new Set(), usage = {};
    for (const b of pool) usage[b] = 0;
    const trials = nGames > 15 ? 900 : 1800;
    for (let g = 0; g < nGames; g++) {
      const cands = new Map();
      for (let t = 0; t < trials; t++) {
        const line = sample(pool, k).sort((a, b) => a - b);
        const key = line.join(",");
        if (chosenKeys.has(key) || cands.has(key)) continue;
        const st = lineStats(line);
        if (st.maxRun >= 4 || st.maxAp >= 5 || st.over > 0) continue;
        if (capB !== null && st.bdays > capB) continue;
        let maxOv = 0, sqOv = 0;
        for (const prev of chosen) {
          let ov = 0;
          for (const b of line) if (prev.has(b)) ov++;
          if (ov > maxOv) maxOv = ov;
          sqOv += ov * ov;
        }
        const cost =
          line.reduce((a, b) => a + weights[b], 0) * 16.0 +
          (capB === null ? 0 : st.bdays * 4.0) + st.cols * 2.5 + st.diag * 0.8 + st.gapEnt * 1.2 +
          (st.adj >= 1 && st.adj <= 2 ? -1.2 : 0) +
          (isOz && st.anchor ? -1.0 : 0) +
          line.reduce((a, b) => a + usage[b] * usage[b], 0) * 2.5 +
          (maxOv >= k - 1 ? 300 : 0) + 18 * Math.pow(Math.max(0, maxOv - (k - 4)), 2) + 2 * sqOv;
        cands.set(key, { line, cost });
      }
      const ranked = [...cands.values()].sort((a, b) => a.cost - b.cost);
      if (!ranked.length) break;
      const best = ranked[0].cost;
      let elite = ranked.slice(0, 150).filter(x => x.cost <= best + 5.0);
      if (elite.length < 20) elite = ranked.slice(0, Math.min(40, ranked.length));
      const picked = elite[randInt(elite.length)].line;
      chosen.push(new Set(picked));
      chosenKeys.add(picked.join(","));
      for (const b of picked) usage[b]++;
    }
    return chosen.map(s => [...s].sort((a, b) => a - b));
  }

  function pickPowerballs(n) {
    const out = [];
    while (out.length < n) out.push(...sample(PB_BEST_POWERBALLS, PB_BEST_POWERBALLS.length));
    return out.slice(0, n);
  }

  function parseClipboardLines(txt, expectedK, maxBall) {
    const out = [];
    for (const raw of (txt || "").split(/\r?\n/)) {
      // The "| PB n" suffix on copied Powerball lines is not a main number
      const cleaned = raw.replace(/^\s*(?:G|Game)\s*\d+\s*[:\-.]?\s*/i, "").replace(/\|?\s*PB\s*\d+\s*$/i, "");
      const nums = (cleaned.match(/\d+/g) || []).map(Number).filter(n => n >= 1 && n <= maxBall);
      const uniq = [...new Set(nums)];
      if (uniq.length === expectedK) out.push(uniq.sort((a, b) => a - b));
    }
    return out;
  }

  const sleep = ms => new Promise(r => setTimeout(r, ms));

  // === Exact The Lott (Aurelia) Playslip Filler (NEVER touches Cart / Checkout!) ===
  async function fillTheLott(lines, setStatus) {
    // 1. Switch to "Create your own" if number grid isn't visible yet
    if (!document.querySelector(".number-grid button")) {
      setStatus("Switching to 'Create your own'...");
      const cyo = [...document.querySelectorAll("button,a,[role=tab],li,div,span")].find(e =>
        /^Create your own$/i.test((e.innerText || "").trim()) && e.children.length <= 2 && e.getBoundingClientRect().width > 0
      );
      if (cyo) {
        cyo.click();
        for (let w = 0; w < 25; w++) {
          await sleep(150);
          if (document.querySelector(".number-grid button")) break;
        }
      }
    }

    if (!document.querySelector(".number-grid button")) {
      throw new Error("Could not find playslip grid — click 'Create your own' first.");
    }

    // 2. Select exact (or smallest >=) number of games in the Games/Sets <select>
    let selectNote = "";
    const gameSel = [...document.querySelectorAll("select")].find(s =>
      [...s.options].some(o => /^\d+\s+(?:Games?|Sets?)\s*-\s*\$/i.test(o.text.trim()))
    );
    if (gameSel) {
      const opts = [...gameSel.options]
        .map(o => {
          const m = o.text.trim().match(/^(\d+)\s+(?:Games?|Sets?)\s*-/i);
          return m ? { n: Number(m[1]), opt: o } : null;
        })
        .filter(Boolean)
        .sort((a, b) => a.n - b.n);
      const exact = opts.find(x => x.n === lines.length);
      const chosen = exact || opts.find(x => x.n >= lines.length);
      if (!chosen && opts.length) {
        throw new Error(`This playslip supports up to ${opts[opts.length - 1].n} games (you asked for ${lines.length}).`);
      }
      if (chosen) {
        if (!exact) selectNote = ` (slip has ${chosen.n}g — filled first ${lines.length})`;
        if (gameSel.value !== chosen.opt.value) {
          setStatus(`Setting ${chosen.n} games...`);
          gameSel.value = chosen.opt.value;
          gameSel.dispatchEvent(new Event("input", { bubbles: true }));
          gameSel.dispatchEvent(new Event("change", { bubbles: true }));
          for (let w = 0; w < 25; w++) {
            await sleep(120);
            if (document.querySelectorAll(".content .number-grid").length >= lines.length) break;
          }
        }
      }
    }

    // 3. Click "Clear all" so old numbers are wiped cleanly
    const clearBtn = [...document.querySelectorAll("button.clear, button")].find(b =>
      /^Clear all$/i.test((b.innerText || "").trim()) && b.getBoundingClientRect().width > 0
    );
    if (clearBtn) {
      clearBtn.click();
      await sleep(220);
    }

    // 4. Fill each game row's OWN .number-grid (each div.content contains its own grid!)
    let filledGames = 0;
    for (let idx = 0; idx < lines.length; idx++) {
      const gNum = String(idx + 1);
      setStatus(`Filling Game ${idx + 1} / ${lines.length}...`);

      const colEl = [...document.querySelectorAll(".content .game-column")].find(el => (el.innerText || "").trim() === gNum);
      const rowEl = colEl ? colEl.closest(".content") : document.querySelectorAll(".content")[idx];
      if (!rowEl) throw new Error(`Game row ${gNum} not found in playslip.`);

      // Scope strictly to THIS row's .number-grid!
      // Main numbers only: use the row's FIRST grid (a Powerball row may hold a second grid for the Powerball)
      const btnMap = new Map();
      const mainGrid = rowEl.querySelector(".number-grid");
      (mainGrid || rowEl).querySelectorAll(mainGrid ? "button" : ".number-grid button").forEach(b => {
        const t = (b.innerText || "").trim();
        if (/^\d+$/.test(t) && !btnMap.has(Number(t))) btnMap.set(Number(t), b);
      });
      if (btnMap.size < 35) throw new Error(`Number grid missing inside Game ${gNum}.`);

      const want = new Set(lines[idx]);
      for (const [num, btn] of btnMap.entries()) {
        if (btn.classList.contains("selected") && !want.has(num)) {
          btn.click();
          await sleep(15);
        }
      }
      for (const num of lines[idx]) {
        const btn = btnMap.get(num);
        if (btn && !btn.classList.contains("selected")) {
          btn.click();
          await sleep(20);
        }
      }
      const selectedCount = [...btnMap.values()].filter(b => b.classList.contains("selected")).length;
      if (selectedCount === lines[idx].length) filledGames++;
      await sleep(50);
    }

    if (filledGames !== lines.length) {
      throw new Error(`Only verified ${filledGames}/${lines.length} games — please double-check playslip.`);
    }
    setStatus(`Filled ${filledGames}/${lines.length} games${selectNote}! Review & click Add to Cart manually.`);
  }

  async function fillGenericGrid(lines, setStatus) {
    const isVis = el => { const r = el.getBoundingClientRect(); return r.width >= 12 && r.height >= 12; };
    const els = [...document.querySelectorAll('button,[role="button"],label')].filter(e => isVis(e) && /^([1-9]|[1-3]\d|4[0-7])$/.test((e.innerText || "").trim()));
    const map = new Map();
    for (const e of els) { const n = Number(e.innerText.trim()); if (!map.has(n)) map.set(n, e); }
    if (map.size < 35) throw new Error("Switch to Marked / Pick Your Own Numbers first.");
    setStatus("Filling visible game grid...");
    for (const num of lines[0]) { map.get(num)?.click(); await sleep(45); }
    setStatus("Filled Game 1! Switch to next game & click again.");
  }

  // === Cached live radar + live Lucky Lotteries SA state + self-update check ===
  const LOCAL_VERSION = (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.getManifest)
    ? chrome.runtime.getManifest().version
    : "0.0.0";
  let remoteVersion = null;
  let radarData = null;
  let luckyData = null;

  function isNewerVersion(remote, local) {
    const r = String(remote || "").split(".").map(Number);
    const l = String(local || "").split(".").map(Number);
    for (let i = 0; i < Math.max(r.length, l.length); i++) {
      if ((r[i] || 0) > (l[i] || 0)) return true;
      if ((r[i] || 0) < (l[i] || 0)) return false;
    }
    return false;
  }

  fetch("https://junglej1m.github.io/lott-app/extension/manifest.json?t=" + Math.floor(Date.now() / 300000))
    .then(r => r.ok ? r.json() : null)
    .then(m => {
      if (m && m.version && isNewerVersion(m.version, LOCAL_VERSION)) {
        remoteVersion = m.version;
        applyUpdateBanner();
      }
    })
    .catch(() => {});

  fetch("https://junglej1m.github.io/lott-app/radar.json")
    .then(r => r.ok ? r.json() : null)
    .then(d => { radarData = d; applyRadarBadge(); })
    .catch(() => {});

  if (location.hostname.includes("thelott.com")) {
    fetch("https://data.api.thelott.com/sales/vmax/web/data/lotto/opendraws", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ CompanyId: "SALotteries", MaxDrawCount: 20, OptionalProductFilter: ["LuckyLotteries2", "LuckyLotteries5"] }),
    })
      .then(r => r.ok ? r.json() : null)
      .then(d => {
        if (!d || !d.Draws) return;
        const sup = d.Draws.find(x => x.ProductId === "LuckyLotteries2" && x.Div1Amount > 500000) || d.Draws.find(x => x.ProductId === "LuckyLotteries2");
        const meg = d.Draws.find(x => x.ProductId === "LuckyLotteries5" && x.Div1Amount > 1000000) || d.Draws.find(x => x.ProductId === "LuckyLotteries5");
        luckyData = { superJp: sup ? sup.Div1Amount : null, megaJp: meg ? meg.Div1Amount : null };
        applyLuckyStrip();
      })
      .catch(() => {});
  }

  let activeGameId = null;
  let hostEl = null;
  let shadowRoot = null;

  function applyUpdateBanner() {
    if (!shadowRoot || !remoteVersion) return;
    const el = shadowRoot.getElementById("upd-banner");
    if (!el) return;
    el.style.display = "flex";
    el.querySelector("#upd-txt").textContent = `Update v${remoteVersion} available (you have v${LOCAL_VERSION})`;
  }

  function applyLuckyStrip() {
    if (!shadowRoot || !luckyData) return;
    const el = shadowRoot.getElementById("lucky-strip");
    if (!el) return;
    const fmt = (jp, be, step, dpd) => {
      if (!jp) return "—";
      const m = (jp / 1e6).toFixed(2);
      if (jp >= be) return `$${m}M BUY (+EV!)`;
      const left = Math.ceil((be - jp) / step);
      const dt = new Date(Date.now() + left * dpd * 86400000);
      const mo = dt.toLocaleString("en-AU", { month: "short", year: "2-digit" });
      return `$${m}M (~${left} draws, ≥${mo})`;
    };
    const isBuy = (luckyData.superJp >= 28850000) || (luckyData.megaJp >= 36620000);
    el.style.display = "block";
    el.className = "lucky" + (isBuy ? " buy" : "");
    el.innerHTML =
      `<strong>Lucky +EV Radar (SA):</strong><br>` +
      `Super ($2.30): ${fmt(luckyData.superJp, 28850000, 130001, 2.5)}<br>` +
      `Mega ($5.70): ${fmt(luckyData.megaJp, 36620000, 240001, 7.8)}`;
    if (isBuy) {
      const sigEl = shadowRoot.getElementById("sig");
      if (sigEl) { sigEl.textContent = "BUY (+EV)"; sigEl.className = "sig buy"; }
    }
  }

  function applyRadarBadge() {
    if (!shadowRoot || !radarData) return;
    const sigEl = shadowRoot.getElementById("sig");
    const lblEl = shadowRoot.getElementById("game-lbl");
    if (!sigEl) return;
    const s = radarData.signal || "HOLD";
    sigEl.textContent = s;
    sigEl.className = "sig" + (s === "BUY" ? " buy" : (s === "OPTIONAL" ? " opt" : ""));
    const g = detectGame();
    if (g && lblEl && s === "HOLD" && radarData.wait_until?.label) {
      lblEl.textContent = `${g.label} • Radar: HOLD (${radarData.wait_until.label})`;
    }
  }

  function mountWidget(GAME) {
    if (hostEl) hostEl.remove();
    hostEl = document.createElement("div");
    hostEl.id = "__dlg_ext_host";
    hostEl.style.cssText = "position:fixed;bottom:16px;right:16px;z-index:2147483647;";
    shadowRoot = hostEl.attachShadow({ mode: "open" });

    shadowRoot.innerHTML = `
      <style>
        * { box-sizing: border-box; margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
        .box {
          width: 326px; background: #0f172a; color: #e2e8f0; border: 1.5px solid #263659;
          border-radius: 13px; box-shadow: 0 14px 36px rgba(0,0,0,0.55); overflow: hidden;
        }
        .hdr {
          display: flex; align-items: center; justify-content: space-between; gap: 8px;
          padding: 10px 12px; background: #16223b; border-bottom: 1px solid #263659; cursor: pointer;
        }
        .title { font-weight: 800; font-size: 12.5px; color: #fff; display: flex; align-items: center; gap: 6px; }
        .sig {
          font-size: 10px; font-weight: 900; padding: 2px 7px; border-radius: 99px;
          background: rgba(244,63,94,0.2); color: #fb7185; border: 1px solid rgba(244,63,94,0.45);
        }
        .sig.opt { background: rgba(56,189,248,0.18); color: #38bdf8; border-color: rgba(56,189,248,0.45); }
        .sig.buy { background: rgba(16,185,129,0.2); color: #34d399; border-color: rgba(16,185,129,0.5); }
        .min-btn { background: none; border: none; color: #94a3b8; font-size: 15px; cursor: pointer; }
        .body { padding: 11px 12px; display: flex; flex-direction: column; gap: 8px; }
        .body.hidden { display: none; }
        .sub { font-size: 11px; color: #94a3b8; line-height: 1.35; }
        .chips { display: flex; gap: 5px; flex-wrap: wrap; }
        .chip {
          background: #1e293b; color: #cbd5e1; border: 1px solid #334155; border-radius: 7px;
          padding: 4px 8px; font-size: 11px; font-weight: 700; cursor: pointer;
        }
        .chip.active { background: rgba(16,185,129,0.2); border-color: #10b981; color: #fff; }
        .custom-row {
          display: flex; align-items: center; justify-content: space-between; gap: 6px;
          background: #0b1120; border: 1px solid #1e293b; border-radius: 8px; padding: 5px 8px;
        }
        .custom-lbl { font-size: 11px; color: #94a3b8; font-weight: 700; }
        .stepper { display: flex; align-items: center; gap: 4px; }
        .step-btn {
          width: 24px; height: 24px; border-radius: 6px; border: 1px solid #334155;
          background: #1e293b; color: #e2e8f0; font-size: 14px; font-weight: 800; cursor: pointer;
          line-height: 1;
        }
        .step-btn:hover { border-color: #10b981; color: #fff; }
        .num-in {
          width: 52px; height: 24px; text-align: center; border-radius: 6px;
          border: 1px solid #334155; background: #0f172a; color: #fff;
          font-size: 12px; font-weight: 800;
        }
        .num-in:focus { outline: none; border-color: #10b981; }
        .btn-go {
          width: 100%; padding: 10px; border: none; border-radius: 9px; cursor: pointer;
          background: linear-gradient(135deg, #10b981, #059669); color: #042f2e;
          font-weight: 900; font-size: 13px;
        }
        .btn-go:disabled { opacity: 0.55; cursor: wait; }
        .row2 { display: flex; gap: 5px; }
        .btn-sm {
          flex: 1; padding: 6px 6px; border-radius: 7px; border: 1px solid #334155;
          background: #1e293b; color: #e2e8f0; font-size: 10.5px; font-weight: 700; cursor: pointer;
          text-align: center; text-decoration: none;
        }
        .btn-sm:disabled { opacity: 0.45; cursor: not-allowed; }
        .status { font-size: 11px; color: #6ee7b7; min-height: 15px; font-weight: 600; }
        .status.err { color: #fda4af; }
        .lines {
          max-height: 130px; overflow-y: auto; background: #0b1120; border: 1px solid #1e293b;
          border-radius: 8px; padding: 6px 8px; font-family: ui-monospace, monospace; font-size: 11px;
          color: #cbd5e1; display: none; white-space: pre;
        }
        .lines.show { display: block; }
        .lucky {
          background: #0b1120; border: 1px solid #1e293b; border-radius: 8px;
          padding: 6px 8px; font-size: 10.5px; color: #94a3b8; line-height: 1.4; display: none;
        }
        .lucky strong { color: #cbd5e1; }
        .lucky.buy { border-color: #10b981; background: rgba(16,185,129,0.14); color: #6ee7b7; }
        .upd {
          display: none; flex-direction: column; gap: 5px;
          background: rgba(245,158,11,0.14); border: 1px solid rgba(245,158,11,0.55);
          border-radius: 8px; padding: 7px 8px; font-size: 10.5px; color: #fde68a;
        }
        .upd-row { display: flex; gap: 5px; }
        .upd-btn {
          flex: 1; padding: 4px 6px; border-radius: 6px; border: 1px solid rgba(245,158,11,0.5);
          background: rgba(245,158,11,0.2); color: #fff; font-size: 10px; font-weight: 800;
          cursor: pointer; text-align: center; text-decoration: none;
        }
        .foot { font-size: 10px; color: #64748b; }
      </style>
      <div class="box">
        <div class="hdr" id="hdr">
          <span class="title">&#9889; Degenerate Autofill <span id="sig" class="sig">...</span></span>
          <button class="min-btn" id="min" title="Collapse/Expand">&#8722;</button>
        </div>
        <div class="body" id="body">
          <div class="upd" id="upd-banner">
            <strong id="upd-txt">Update available!</strong>
            <div class="upd-row">
              <button class="upd-btn" id="upd-copy" type="button">Copy git pull</button>
              <a class="upd-btn" href="https://github.com/junglej1m/lott-app/archive/refs/heads/main.zip" target="_blank" rel="noopener">Download ZIP &#8599;</a>
            </div>
            <span style="font-size:9.5px;color:#fcd34d;">Run pull/unzip, then hit &#8635; Reload on chrome://extensions</span>
          </div>
          <div class="sub" id="game-lbl">${GAME.label} • 1-click generator &amp; playslip filler (never clicks Buy).</div>
          <div class="chips" id="chips"></div>
          <div class="custom-row">
            <span class="custom-lbl">Games (1–50):</span>
            <div class="stepper">
              <button class="step-btn" id="dec" type="button" title="Fewer games">&#8722;</button>
              <input class="num-in" id="custom-n" type="number" min="1" max="50" value="${GAME.defaultN}">
              <button class="step-btn" id="inc" type="button" title="More games">+</button>
            </div>
          </div>
          <button class="btn-go" id="go">&#127922; Generate &amp; Fill ${GAME.defaultN} Games</button>
          <div class="status" id="status"></div>
          <div class="lines" id="lines"></div>
          <div class="lucky" id="lucky-strip"></div>
          <div class="row2">
            <button class="btn-sm" id="paste" title="Paste lines copied from WhatsApp or Radar app">&#128229; Paste &amp; Fill</button>
            <button class="btn-sm" id="copy" disabled>&#128203; Copy Mates</button>
            <a class="btn-sm" href="https://junglej1m.github.io/lott-app/" target="_blank" rel="noopener">Radar &#8599;</a>
          </div>
          <div class="foot">18+ Gamble Responsibly • Helpline 1800 858 858</div>
        </div>
      </div>
    `;
    document.body.appendChild(hostEl);

    let selectedN = GAME.defaultN;
    let lastLines = [];
    let lastPbs = null;
    const chipsEl = shadowRoot.getElementById("chips");
    const customIn = shadowRoot.getElementById("custom-n");
    const decBtn = shadowRoot.getElementById("dec");
    const incBtn = shadowRoot.getElementById("inc");
    const statusEl = shadowRoot.getElementById("status");
    const linesEl = shadowRoot.getElementById("lines");
    const goBtn = shadowRoot.getElementById("go");
    const pasteBtn = shadowRoot.getElementById("paste");
    const copyBtn = shadowRoot.getElementById("copy");
    const bodyEl = shadowRoot.getElementById("body");
    const minBtn = shadowRoot.getElementById("min");

    function setGameCount(n) {
      const clamped = Math.max(1, Math.min(50, Math.round(Number(n) || GAME.defaultN)));
      selectedN = clamped;
      customIn.value = String(clamped);
      goBtn.innerHTML = `&#127922; Generate &amp; Fill ${clamped} ${clamped === 1 ? "Game" : "Games"}`;
      chipsEl.querySelectorAll(".chip").forEach(x => {
        x.classList.toggle("active", Number(x.dataset.n) === clamped);
      });
    }

    GAME.presets.forEach(p => {
      const b = document.createElement("button");
      b.className = "chip" + (p.n === selectedN ? " active" : "");
      b.dataset.n = String(p.n);
      b.textContent = p.label;
      b.addEventListener("click", () => setGameCount(p.n));
      chipsEl.appendChild(b);
    });

    decBtn.addEventListener("click", () => setGameCount(selectedN - 1));
    incBtn.addEventListener("click", () => setGameCount(selectedN + 1));
    customIn.addEventListener("input", () => {
      const raw = parseInt(customIn.value, 10);
      if (!Number.isNaN(raw) && raw >= 1 && raw <= 50) {
        selectedN = raw;
        goBtn.innerHTML = `&#127922; Generate &amp; Fill ${raw} ${raw === 1 ? "Game" : "Games"}`;
        chipsEl.querySelectorAll(".chip").forEach(x => x.classList.toggle("active", Number(x.dataset.n) === raw));
      }
    });
    customIn.addEventListener("change", () => setGameCount(customIn.value));
    setGameCount(GAME.defaultN);

    shadowRoot.getElementById("hdr").addEventListener("click", () => {
      const h = bodyEl.classList.toggle("hidden");
      minBtn.textContent = h ? "+" : "−";
    });

    function setStatus(msg, isErr = false) {
      statusEl.textContent = msg;
      statusEl.className = isErr ? "status err" : "status";
    }

    async function runFill(lines) {
      goBtn.disabled = true;
      pasteBtn.disabled = true;
      try {
        lastLines = lines;
        lastPbs = GAME.hasPowerball ? pickPowerballs(lines.length) : null;
        linesEl.textContent = lastLines.map((l, i) => `G${i + 1}: ${l.join(" - ")}${lastPbs ? ` | PB ${lastPbs[i]}` : ""}`).join("\n");
        linesEl.classList.add("show");
        copyBtn.disabled = false;
        if (location.hostname.includes("thelott.com")) {
          await fillTheLott(lastLines, setStatus);
        } else {
          await fillGenericGrid(lastLines, setStatus);
        }
        if (lastPbs) setStatus(`${statusEl.textContent} Main numbers only — tap each Powerball (PB) yourself from the list above.`);
      } catch (err) {
        setStatus(err.message || String(err), true);
      } finally {
        goBtn.disabled = false;
        pasteBtn.disabled = false;
      }
    }

    goBtn.addEventListener("click", () => {
      runFill(generateLines(GAME.key, selectedN));
    });

    pasteBtn.addEventListener("click", async () => {
      try {
        const txt = await navigator.clipboard.readText();
        const parsed = parseClipboardLines(txt, GAME.k, GAME.maxBall);
        if (!parsed.length) {
          setStatus(`No ${GAME.k}-ball lines found in clipboard.`, true);
          return;
        }
        await runFill(parsed);
      } catch (err) {
        setStatus("Clipboard blocked — click Generate & Fill instead.", true);
      }
    });

    copyBtn.addEventListener("click", () => {
      const txt = `Degenerate Lottery Generator — ${GAME.label}:\n` + lastLines.map((l, i) => `G${i + 1}: ${l.join(" - ")}${lastPbs ? ` | PB ${lastPbs[i]}` : ""}`).join("\n");
      navigator.clipboard.writeText(txt).then(() => {
        const o = copyBtn.textContent;
        copyBtn.textContent = "Copied!";
        setTimeout(() => { copyBtn.textContent = o; }, 1200);
      });
    });

    shadowRoot.getElementById("upd-copy").addEventListener("click", e => {
      navigator.clipboard.writeText("cd ~/lott && git pull").then(() => {
        const o = e.target.textContent;
        e.target.textContent = "Copied!";
        setTimeout(() => { e.target.textContent = o; }, 1200);
      });
    });

    applyUpdateBanner();
    applyRadarBadge();
    applyLuckyStrip();
  }

  function syncRoute() {
    const g = detectGame();
    if (!g) {
      if (hostEl) { hostEl.remove(); hostEl = null; shadowRoot = null; activeGameId = null; }
      return;
    }
    if (g.id !== activeGameId || !document.getElementById("__dlg_ext_host")) {
      activeGameId = g.id;
      mountWidget(g);
    }
  }

  syncRoute();
  window.addEventListener("popstate", syncRoute);
  setInterval(syncRoute, 600);
})();
