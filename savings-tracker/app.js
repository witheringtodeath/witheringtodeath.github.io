/*!
 * UTM Building Savings Tracker: do the energy savings from re-tuning UTM's 12 buildings persist?
 * ------------------------------------------------------------------
 * Model and guide: Nicolas Vargas Gonzalez (witheringtodeath_), MScSM, Institute for
 * Management & Innovation, University of Toronto Mississauga. Lawson Climate Institute,
 * Campus as a Living Lab.
 * Web version coded with Claude (Anthropic).
 *
 * The interface: campus map, controls, monitors, plots, log, scenario lab, data files and
 * the guide, which is read word for word from the Info tab of UTM_Savings_Tracker.nlogox.
 * Like the NetLogo model, it reads buildings.csv, weather.csv and measured-rates.csv when
 * they sit next to this page. The model itself lives in model.js.
 */
(function () {
  'use strict';
  var S = window.SavingsModel;
  var W0 = S.WORLD;
  var $ = function (id) { return document.getElementById(id); };
  var reduceMotion = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  var COL = { waiting: '#5b6378', good: '#0aac23', warning: '#fbb315', critical: '#dc3c3d',
    s1: '#338ced', s2: '#e76624', s3: '#00a888', s4: '#d28e05', red: '#eb6263', truck: '#034694', ink: '#eef0f8', muted: '#7a839b', line: '#222838' };
  var STATUS_TEXT = { waiting: 'Not re-tuned yet', good: 'Holding', warning: 'Slipping', critical: 'Mostly lost', fixing: 'Being fixed' };

  function store(k, v) { try { if (v === undefined) return localStorage.getItem(k); if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { return null; } }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function fmtInt(v) { return Math.round(v).toLocaleString('en-CA'); }
  function pct(v, d) { return v == null || !isFinite(v) ? '–' : (v * 100).toFixed(d || 0) + '%'; }
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function randomSeed() { return (Math.random() * 1e9) >>> 0; }
  function toast(msg) { var t = $('toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toast.h); toast.h = setTimeout(function () { t.classList.remove('on'); }, 2000); }
  function retuneText(b) { return b.retuneTick >= 1000000 ? 'no date' : S.monthLabel(b.retuneTick); }
  function download(name, text) {
    var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' })); a.download = name;
    document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 800);
  }

  // ---- settings, named as on the NetLogo interface ------------------------------------
  var SLIDERS = [
    { key: 'alertLevel', grp: 'g-tracker', name: 'alert-level', min: 30, max: 90, step: 5, fmt: function (v) { return v + '% of expected'; }, hint: 'A tracked building raises an alert below this.', more: 'If a tracked building\'s measured saving over the last three months falls below this share of what was expected, Facilities is alerted.' },
    { key: 'responseTime', grp: 'g-tracker', name: 'response-time', min: 1, max: 12, step: 1, fmt: function (v) { return v + (v === 1 ? ' month' : ' months'); }, hint: 'From the alert until settings are restored.', more: 'Months from the tracker alert until Facilities restores the re-tuned settings.' },
    { key: 'expectedSaving', grp: 'g-retune', name: 'expected-saving', min: 5, max: 30, step: 1, fmt: function (v) { return v + '%'; }, hint: 'Each building gets 70 to 130% of it.', more: 'What a re-tune is expected to save. Each building gets 70 to 130% of it, set when it is re-tuned.' },
    { key: 'driftRate', grp: 'g-retune', name: 'drift-rate', min: 0, max: 2, step: 0.05, fmt: function (v) { return v.toFixed(2) + '%/month'; }, hint: 'Saving lost to drift, every month.', more: 'Savings shrink a little every month.' },
    { key: 'overrideRate', grp: 'g-occ', name: 'override-rate', min: 0, max: 15, step: 0.5, fmt: function (v) { return v.toFixed(1) + '%'; }, hint: 'Override chance in a cold month at a 16% saving.', more: 'In cold or hot months, and when savings are deep, occupants may get a setting overridden. Each override removes 20% of the remaining saving.' },
    { key: 'endYear', grp: 'g-data', name: 'end-year', min: 2030, max: 2040, step: 1, setup: true, fmt: function (v) { return String(v); }, hint: 'Press Setup after changing.', more: 'The run goes from January 2022 to December of this year.' }
  ];
  var SWITCHES = [
    { key: 'consult', grp: 'g-occ', name: 'consult-occupants?', hint: 'Overrides 60% less likely.' },
    { key: 'useMeasuredRates', grp: 'g-data', name: 'use-measured-rates?', setup: true, hint: 'Rates from measured-rates.csv. Setup after changing.' },
    { key: 'scaleToUtm', grp: 'g-data', name: 'scale-to-utm-estimate?', setup: true, hint: '16% everywhere ≈ 250 t CO2e a year. Setup after changing.' }
  ];
  var params = Object.assign({}, S.DEFAULT_PARAMS);
  var data = { weather: null, rates: null };
  var src = { buildings: 'the example list built into the model', weather: 'not found: approximate Pearson normals', rates: 'not found' };
  var folderBuildings = null;      // buildings.csv next to this page
  var buildings = null;            // the list in use
  var seedTyped = false;

  function baseList() { return (folderBuildings || S.DEFAULT_BUILDINGS).map(function (b) { return Object.assign({}, b); }); }
  function sameList(a, b) {
    return a.length === b.length && a.every(function (x, i) { var y = b[i]; return x.name === y.name && +x.area === +y.area && String(x.retune) === String(y.retune) && +x.factor === +y.factor && !!x.pilot === !!y.pilot && (+x.gas || 0) === (+y.gas || 0) && (+x.elec || 0) === (+y.elec || 0); });
  }
  function savedList() { var raw = store('st2.buildings'); if (!raw) return null; try { var b = JSON.parse(raw); return Array.isArray(b) && b.length && validList(b).ok ? b : null; } catch (e) { return null; } }

  // settings and seed travel in the address, so a link reproduces a run
  var HASH = { tr: 'tracking', con: 'consult', al: 'alertLevel', rt: 'responseTime', es: 'expectedSaving', dr: 'driftRate', or: 'overrideRate', mr: 'useMeasuredRates', sc: 'scaleToUtm', ey: 'endYear' };
  var hashList = null;
  function readHash() {
    var h = location.hash.replace(/^#/, ''), out = {};
    if (!h || h.indexOf('=') < 0) return null;
    h.split('&').forEach(function (kv) { var i = kv.indexOf('='); if (i > 0) out[kv.slice(0, i)] = decodeURIComponent(kv.slice(i + 1)); });
    Object.keys(HASH).forEach(function (k) {
      if (!(k in out)) return;
      var key = HASH[k];
      if (key === 'tracking') { var ti = +out[k]; if (S.TRACKING[ti]) params.tracking = S.TRACKING[ti]; }
      else if (typeof S.DEFAULT_PARAMS[key] === 'boolean') params[key] = out[k] === '1';
      else { var sd = SLIDERS.filter(function (s) { return s.key === key; })[0], v = parseFloat(out[k]); if (sd && isFinite(v)) params[key] = clamp(v, sd.min, sd.max); }
    });
    if (out.b) {
      var list = out.b.split(';').map(function (r) { var f = r.split(','); return { name: f[0], area: +f[1], retune: f[2], factor: +f[3], pilot: f[4] === '1', gas: +f[5] || 0, elec: +f[6] || 0 }; });
      if (validList(list).ok) hashList = list;
    }
    if (out.s && /^\d+$/.test(out.s)) { seedTyped = true; return +out.s >>> 0; }
    return null;
  }
  function linkFor(seed) {
    var parts = ['s=' + seed];
    Object.keys(HASH).forEach(function (k) { var v = params[HASH[k]]; parts.push(k + '=' + (k === 'tr' ? S.TRACKING.indexOf(v) : typeof v === 'boolean' ? (v ? 1 : 0) : v)); });
    if (!sameList(buildings, baseList())) parts.push('b=' + encodeURIComponent(buildings.map(function (b) { return [String(b.name).replace(/[,;]/g, ' '), b.area, b.retune, b.factor, b.pilot ? 1 : 0, b.gas || 0, b.elec || 0].join(','); }).join(';')));
    return location.href.split('#')[0] + '#' + parts.join('&');
  }

  // ---- model ----------------------------------------------------------------------------
  var model = null, playing = false, speed = 6, acc = 0, uiDirty = true, focus = 0, logShown = 0;
  function xDomain() { return [S.START_YEAR, (model ? model.endYear : params.endYear) + 1]; }

  function newModel(seed) { var m = new S.Model(buildings, params, seed, data); m.params = params; return m; } // sliders act live, as in NetLogo
  function setup(seed) {
    pause();
    if (seed == null) {
      var typed = parseInt($('seed').value, 10);
      seed = seedTyped && isFinite(typed) ? typed >>> 0 : randomSeed();
    }
    $('seed').value = seed;
    model = newModel(seed);
    focus = clamp(focus, 0, model.buildings.length - 1);
    view.reset();
    buildFocusSelect();
    buildTimelineMarks();
    $('log').innerHTML = ''; logShown = 0;
    acc = 0; uiDirty = true;
    renderDataStatus();
  }
  function stepOnce(silent) {
    if (!model || model.ticks >= model.maxTicks) return false;
    model.step();
    if (!silent) view.onEvents(model.events);
    view.monthTick();
    uiDirty = true;
    return true;
  }
  function stepN(n) { pause(); for (var i = 0; i < n; i++) if (!stepOnce(false)) break; }
  function play() {
    if (!model || model.ticks >= model.maxTicks) setup();
    playing = true; acc = 0.999;
    $('go').setAttribute('aria-pressed', 'true');
    $('go').querySelector('span').textContent = 'Pause';
    $('go-ico').innerHTML = '<path d="M4 2.8h3v10.4H4zM9 2.8h3v10.4H9z" fill="currentColor"/>';
  }
  function pause() {
    playing = false;
    var g = $('go');
    g.setAttribute('aria-pressed', 'false');
    g.querySelector('span').textContent = model && model.ticks >= model.maxTicks ? 'Run again' : 'Go';
    $('go-ico').innerHTML = '<path d="M4.5 2.8v10.4L13 8z" fill="currentColor"/>';
  }
  // jump to a month: forward runs ahead, back replays from January 2022 with the same seed
  function seekTo(t) {
    if (!model) setup();
    t = clamp(Math.round(t), 0, model.maxTicks);
    if (t === model.ticks) return;
    pause();
    if (t < model.ticks) { model = newModel(model.seed); view.reset(true); $('log').innerHTML = ''; logShown = 0; }
    while (model.ticks < t) stepOnce(true);
    view.syncFromModel();
    uiDirty = true;
  }

  // ---- campus map ------------------------------------------------------------
  var view = (function () {
    var cv = $('cv'), ctx = cv.getContext('2d'), box = $('map');
    var Wpx = 0, Hpx = 0, s = 1, dpr = 1;
    var trees = [], people = [], trucks = [], fx = [], specks = [], shown = [];
    var hover = -1, needs = true, time = 0, monthPos = 0;
    var vis = S.rng(1);

    function X(x) { return (x + 40.5) * s; }
    function Y(y) { return (24.5 - y) * s; }
    function resize() {
      var r = box.getBoundingClientRect();
      dpr = Math.min(2.5, window.devicePixelRatio || 1);
      Wpx = r.width; Hpx = r.height; s = Wpx / 81;
      cv.width = Math.round(Wpx * dpr); cv.height = Math.round(Hpx * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      needs = true;
    }
    function nearRoad(x, y, d) {
      for (var i = 0; i < W0.roadsX.length; i++) if (Math.abs(x - W0.roadsX[i]) < d && y < 21) return true;
      for (var j = 0; j < W0.roadsY.length; j++) if (Math.abs(y - W0.roadsY[j]) < d) return true;
      return false;
    }
    function nearBuilding(x, y) {
      var bs = model.buildings;
      for (var i = 0; i < bs.length; i++) {
        var b = bs[i];
        if (x > b.cx - b.hw - 2.2 && x < b.cx + b.hw + 4.2 && y > b.cy - b.hh - 2.2 && y < b.cy + b.hh + 4) return true;
      }
      return false;
    }
    function perimeter(b) { var m = 1.4, w = 2 * (b.hw + m), h = 2 * (b.hh + m); return { w: w, h: h, L: 2 * (w + h), x0: b.cx - b.hw - m, y0: b.cy + b.hh + m }; }
    function onPerimeter(b, u, off) {
      var p = perimeter(b), x, y;
      u = ((u % p.L) + p.L) % p.L;
      if (u < p.w) { x = p.x0 + u; y = p.y0 + off; }
      else if (u < p.w + p.h) { x = p.x0 + p.w + off; y = p.y0 - (u - p.w); }
      else if (u < 2 * p.w + p.h) { x = p.x0 + p.w - (u - p.w - p.h); y = p.y0 - p.h - off; }
      else { x = p.x0 - off; y = p.y0 - p.h + (u - 2 * p.w - p.h); }
      return { x: x, y: y };
    }
    function truckSpot(b) { return { x: b.cx + b.hw + 2.5, y: b.cy + b.hh }; }

    function reset(keepVisual) {
      vis = S.rng(S.mix(model.seed, 7));
      trucks = []; fx = [];
      shown = model.buildings.map(function () { return 0; });
      if (!keepVisual || !trees.length) {
        trees = [];
        for (var tries = 0; trees.length < 40 && tries < 4000; tries++) {
          var x = -39.5 + vis() * 79, y = -23.5 + vis() * 43;
          if (nearRoad(x, y, 2.6) || nearBuilding(x, y)) continue;
          if (trees.some(function (t) { return Math.hypot(t.x - x, t.y - y) < 2.3; })) continue;
          trees.push({ x: x, y: y, r: 0.85 + vis() * 0.55, v: vis() });
        }
        specks = [];
        for (var k = 0; k < 520; k++) specks.push({ x: -40.5 + vis() * 81, y: -24.5 + vis() * 49, r: 0.06 + vis() * 0.12, v: vis() });
      }
      people = [];
      model.buildings.forEach(function (b) {
        var n = Math.max(2, Math.min(7, Math.round(b.area / 3000))), L = perimeter(b).L;
        for (var i = 0; i < n; i++) people.push({ b: b.id, u: vis() * L, dir: vis() < 0.5 ? -1 : 1, v: 1.2 + vis() * 1.6, off: (vis() - 0.5) * 0.8, red: 0, turn: 2 + vis() * 6 });
      });
      monthPos = 0;
      needs = true;
    }
    function syncFromModel() {
      trucks = [];
      model.buildings.forEach(function (b, i) { shown[i] = ratio(b); if (b.fixing) { var p = truckSpot(b); trucks.push({ b: b.id, x: p.x, y: p.y, path: null, t: 1, out: 0 }); } });
      people.forEach(function (p) { p.red = 0; });
      monthPos = Math.max(0, model.ticks - 1);
      needs = true;
    }
    function ratio(b) { return b.retuned && b.target ? clamp(b.saving / b.target, 0, 1) : 0; }

    function onEvents(evts) {
      evts.forEach(function (e) {
        var b = model.buildings[e.b];
        if (e.type === 'override') {
          var mine = people.filter(function (p) { return p.b === e.b; });
          if (mine.length) mine[vis.int(mine.length)].red = 3;
          fx.push({ type: 'override', b: e.b, t: 0, d: 0.9 });
        } else if (e.type === 'retune') {
          fx.push({ type: 'retune', b: e.b, t: 0, d: 1.6 });
        } else if (e.type === 'alert') {
          var spot = truckSpot(b), rx = W0.roadsX.reduce(function (a, r) { return Math.abs(r - spot.x) < Math.abs(a - spot.x) ? r : a; }, W0.roadsX[0]);
          var sy = spot.y > -1 ? 20.5 : -24.5;
          trucks.push({ b: e.b, x: rx, y: sy, path: [{ x: rx, y: sy }, { x: rx, y: spot.y }, { x: spot.x, y: spot.y }], t: reduceMotion ? 1 : 0, out: 0 });
        } else if (e.type === 'fixed') {
          trucks.forEach(function (t) { if (t.b === e.b && !t.out) t.out = 0.001; });
          fx.push({ type: 'fixed', b: e.b, t: 0, d: 1.2 });
        }
      });
      needs = true;
    }
    function monthTick() {
      people.forEach(function (p) { if (p.red > 0) p.red--; });
      needs = true;
    }

    function update(dt, frac) {
      time += dt;
      var target = model ? Math.max(0, model.ticks - 1) : 0;
      if (Math.abs(monthPos - target) > 0.001) { monthPos = Math.abs(target - monthPos) > 2 ? target : lerp(monthPos, target, 1 - Math.pow(0.002, dt)); needs = true; }
      if (playing && !reduceMotion) {
        people.forEach(function (p) {
          var b = model.buildings[p.b];
          p.u += p.dir * p.v * dt * 1.4;
          p.turn -= dt; if (p.turn < 0) { p.dir = -p.dir; p.turn = 2 + vis() * 6; }
          void b;
        });
        needs = true;
      }
      for (var i = 0; i < model.buildings.length; i++) {
        var r = ratio(model.buildings[i]);
        if (Math.abs(shown[i] - r) > 0.002) { shown[i] = reduceMotion ? r : lerp(shown[i], r, 1 - Math.pow(0.001, dt)); needs = true; }
      }
      trucks.forEach(function (t) {
        if (t.t < 1) { t.t = Math.min(1, t.t + dt / 1.1); needs = true; }
        if (t.out) { t.out += dt / 0.5; needs = true; }
      });
      trucks = trucks.filter(function (t) { return t.out < 1; });
      fx.forEach(function (f) { f.t += dt; }); fx = fx.filter(function (f) { return f.t < f.d; });
      if (fx.length || trucks.some(function (t) { return t.b != null && model.buildings[t.b].fixing; })) needs = true;
      return frac;
    }

    // seasons: weight of winter and summer from the degree-day normals
    function season(m) {
      var a = Math.floor(m) % 12, b = (a + 1) % 12, f = m - Math.floor(m);
      return { w: lerp(S.HDD_N[a], S.HDD_N[b], f) / 680, su: lerp(S.CDD_N[a], S.CDD_N[b], f) / 130 };
    }
    var TREE = [[58, 66, 76], [60, 68, 78], [78, 92, 80], [92, 160, 96], [70, 150, 92], [40, 132, 88], [34, 122, 80], [44, 120, 76], [142, 156, 70], [186, 116, 56], [134, 86, 58], [70, 72, 80]];
    function treeCol(m, v) {
      var a = Math.floor(m) % 12, b = (a + 1) % 12, f = m - Math.floor(m);
      var c = [0, 1, 2].map(function (k) { return lerp(TREE[a][k], TREE[b][k], f) * (0.85 + v * 0.3); });
      return c;
    }
    function rgb(c, a) { return 'rgba(' + Math.round(c[0]) + ',' + Math.round(c[1]) + ',' + Math.round(c[2]) + ',' + a + ')'; }
    function rr(x, y, w, h, r) { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }
    function statusOf(b) { return model.status(b); }

    function draw() {
      if (!needs || !Wpx) return;
      needs = false;
      var m = monthPos % 12, se = season(monthPos), w = se.w, su = se.su;
      // ground
      var mid = [16, 24, 30], win = [24, 34, 50], sum = [13, 33, 25];
      var g = [0, 1, 2].map(function (k) { return mid[k] + w * (win[k] - mid[k]) + su * (sum[k] - mid[k]); });
      var grd = ctx.createRadialGradient(Wpx * 0.5, Hpx * 0.55, 10, Wpx * 0.5, Hpx * 0.55, Wpx * 0.75);
      grd.addColorStop(0, rgb(g.map(function (v) { return v * 1.18; }), 1)); grd.addColorStop(1, rgb(g.map(function (v) { return v * 0.7; }), 1));
      ctx.fillStyle = grd; ctx.fillRect(0, 0, Wpx, Hpx);
      // ground texture: frost in winter, grass in summer
      for (var i = 0; i < specks.length; i++) {
        var sp = specks[i], al = sp.v < 0.5 ? w * 0.22 : su * 0.25 + (1 - w) * 0.05;
        if (al < 0.01) continue;
        ctx.fillStyle = sp.v < 0.5 ? 'rgba(220,232,255,' + al + ')' : 'rgba(90,200,120,' + al + ')';
        ctx.fillRect(X(sp.x), Y(sp.y), Math.max(1, sp.r * s), Math.max(1, sp.r * s));
      }
      // faint survey grid every 5 patches
      ctx.strokeStyle = 'rgba(255,255,255,.028)'; ctx.lineWidth = 1; ctx.beginPath();
      for (var gx = -40; gx <= 40; gx += 5) { ctx.moveTo(X(gx - 0.5) + 0.5, 0); ctx.lineTo(X(gx - 0.5) + 0.5, Hpx); }
      for (var gy = -20; gy <= 25; gy += 5) { ctx.moveTo(0, Y(gy - 0.5) + 0.5); ctx.lineTo(Wpx, Y(gy - 0.5) + 0.5); }
      ctx.stroke();
      // roads
      var rw = 2.3 * s, top = Y(20.5);
      ctx.fillStyle = '#171c29';
      W0.roadsX.forEach(function (rx) { ctx.fillRect(X(rx) - rw / 2, top, rw, Hpx - top); });
      W0.roadsY.forEach(function (ry) { ctx.fillRect(0, Y(ry) - rw / 2, Wpx, rw); });
      ctx.strokeStyle = 'rgba(255,255,255,.07)'; ctx.lineWidth = 1; ctx.beginPath();
      W0.roadsX.forEach(function (rx) { [-1, 1].forEach(function (sgn) { ctx.moveTo(X(rx) + sgn * rw / 2, top); ctx.lineTo(X(rx) + sgn * rw / 2, Hpx); }); });
      W0.roadsY.forEach(function (ry) { [-1, 1].forEach(function (sgn) { ctx.moveTo(0, Y(ry) + sgn * rw / 2); ctx.lineTo(Wpx, Y(ry) + sgn * rw / 2); }); });
      ctx.stroke();
      ctx.save(); ctx.setLineDash([s * 0.9, s * 0.9]); ctx.strokeStyle = 'rgba(255,214,120,.18)'; ctx.beginPath();
      W0.roadsX.forEach(function (rx) { ctx.moveTo(X(rx), top); ctx.lineTo(X(rx), Hpx); });
      W0.roadsY.forEach(function (ry) { ctx.moveTo(0, Y(ry)); ctx.lineTo(Wpx, Y(ry)); });
      ctx.stroke(); ctx.restore();
      // trees
      trees.forEach(function (t) {
        var c = treeCol(monthPos, t.v), r = t.r * s * (0.75 + 0.25 * (1 - w));
        ctx.fillStyle = 'rgba(0,0,0,.28)'; ctx.beginPath(); ctx.ellipse(X(t.x) + r * 0.25, Y(t.y) + r * 0.35, r, r * 0.8, 0, 0, Math.PI * 2); ctx.fill();
        var tg = ctx.createRadialGradient(X(t.x) - r * 0.35, Y(t.y) - r * 0.4, r * 0.1, X(t.x), Y(t.y), r);
        tg.addColorStop(0, rgb(c.map(function (v) { return Math.min(255, v * 1.18); }), 0.9)); tg.addColorStop(1, rgb(c.map(function (v) { return v * 0.72; }), 0.9));
        ctx.fillStyle = tg; ctx.beginPath(); ctx.arc(X(t.x), Y(t.y), r, 0, Math.PI * 2); ctx.fill();
        if (w > 0.55) { ctx.fillStyle = 'rgba(235,242,255,' + ((w - 0.55) * 1.6).toFixed(3) + ')'; ctx.beginPath(); ctx.arc(X(t.x) - r * 0.2, Y(t.y) - r * 0.25, r * 0.55, 0, Math.PI * 2); ctx.fill(); }
      });
      // buildings
      var small = s < 7, fs = clamp(s * 1.12, 10, 14);
      model.buildings.forEach(function (b, i) {
        var st = statusOf(b), col = COL[st], x0 = X(b.cx - b.hw - 0.5), y0 = Y(b.cy + b.hh + 0.5), bw = (2 * b.hw + 1) * s, bh = (2 * b.hh + 1) * s, rad = Math.min(8, s * 0.8);
        ctx.save();
        ctx.shadowColor = 'rgba(0,0,0,.55)'; ctx.shadowBlur = s * 2; ctx.shadowOffsetY = s * 0.6;
        var bg = ctx.createLinearGradient(0, y0, 0, y0 + bh); bg.addColorStop(0, '#1c2334'); bg.addColorStop(1, '#121724');
        ctx.fillStyle = bg; rr(x0, y0, bw, bh, rad); ctx.fill();
        ctx.restore();
        ctx.save(); rr(x0, y0, bw, bh, rad); ctx.clip();
        // windows
        ctx.fillStyle = 'rgba(255,255,255,.045)';
        var cw = Math.max(3, s * 1.1), chh = Math.max(2, s * 0.55);
        for (var wy = y0 + s * 0.7; wy < y0 + bh - s * 0.6; wy += s * 1.35) for (var wx = x0 + s * 0.7; wx < x0 + bw - s * 0.8; wx += s * 1.7) ctx.fillRect(wx, wy, cw, chh);
        // fill level: share of the saving still there
        var lvl = shown[i] * bh;
        if (lvl > 0.5) {
          var fg = ctx.createLinearGradient(0, y0 + bh - lvl, 0, y0 + bh);
          fg.addColorStop(0, hexA(col, 0.42)); fg.addColorStop(1, hexA(col, 0.14));
          ctx.fillStyle = fg; ctx.fillRect(x0, y0 + bh - lvl, bw, lvl);
          ctx.fillStyle = hexA(col, 0.95); ctx.fillRect(x0, y0 + bh - lvl, bw, Math.max(1.5, s * 0.18));
        }
        ctx.restore();
        // outline, glowing once re-tuned
        ctx.save();
        if (b.retuned) { ctx.shadowColor = hexA(col, 0.6); ctx.shadowBlur = s * 1.6; }
        ctx.lineWidth = hover === i ? 2.4 : 1.6; ctx.strokeStyle = hexA(col, b.retuned ? 0.95 : 0.75);
        if (b.fixing) { ctx.setLineDash([s * 0.8, s * 0.5]); ctx.lineDashOffset = -time * s * 3; ctx.strokeStyle = '#5aa2ff'; }
        rr(x0 + 0.5, y0 + 0.5, bw - 1, bh - 1, rad); ctx.stroke();
        ctx.restore();
        // blue outline: covered by the tracker
        if (b.tracked) { ctx.save(); ctx.shadowColor = 'rgba(90,180,255,.8)'; ctx.shadowBlur = s; ctx.strokeStyle = '#5ab4ff'; ctx.lineWidth = 2; rr(x0 - s * 0.35, y0 - s * 0.35, bw + s * 0.7, bh + s * 0.7, rad + 3); ctx.stroke(); ctx.restore(); }
        // focus brackets (yellow, as in NetLogo)
        if (i === focus) {
          var p = s * 0.95, L = Math.max(6, s * 1.6), X1 = x0 - p, Y1 = y0 - p, X2 = x0 + bw + p, Y2 = y0 + bh + p;
          ctx.strokeStyle = '#ffd640'; ctx.lineWidth = 2.2; ctx.lineCap = 'round'; ctx.beginPath();
          ctx.moveTo(X1, Y1 + L); ctx.lineTo(X1, Y1); ctx.lineTo(X1 + L, Y1);
          ctx.moveTo(X2 - L, Y1); ctx.lineTo(X2, Y1); ctx.lineTo(X2, Y1 + L);
          ctx.moveTo(X2, Y2 - L); ctx.lineTo(X2, Y2); ctx.lineTo(X2 - L, Y2);
          ctx.moveTo(X1 + L, Y2); ctx.lineTo(X1, Y2); ctx.lineTo(X1, Y2 - L);
          ctx.stroke(); ctx.lineCap = 'butt';
        }
        // repair progress ring
        if (b.fixing && b.fixTotal) {
          var pr = 1 - b.fixTimer / b.fixTotal, rx = x0 + bw, ry = y0, R = Math.max(5, s * 0.9);
          ctx.fillStyle = '#07080f'; ctx.beginPath(); ctx.arc(rx, ry, R + 2, 0, Math.PI * 2); ctx.fill();
          ctx.strokeStyle = 'rgba(255,255,255,.15)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(rx, ry, R, 0, Math.PI * 2); ctx.stroke();
          ctx.strokeStyle = '#5aa2ff'; ctx.beginPath(); ctx.arc(rx, ry, R, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0.04, pr)); ctx.stroke();
        }
      });
      // effects
      fx.forEach(function (f) {
        var b = model.buildings[f.b], k = f.t / f.d, x0 = X(b.cx - b.hw - 0.5), y0 = Y(b.cy + b.hh + 0.5), bw = (2 * b.hw + 1) * s, bh = (2 * b.hh + 1) * s;
        if (f.type === 'override') {
          ctx.strokeStyle = 'rgba(255,92,108,' + (1 - k) * 0.9 + ')'; ctx.lineWidth = 2 + 4 * (1 - k);
          rr(x0 - 2, y0 - 2, bw + 4, bh + 4, 8); ctx.stroke();
        } else {
          var grow = k * s * 3, c = f.type === 'retune' ? '61,220,151' : '90,162,255';
          ctx.strokeStyle = 'rgba(' + c + ',' + (1 - k) + ')'; ctx.lineWidth = 2;
          rr(x0 - grow, y0 - grow, bw + grow * 2, bh + grow * 2, 8 + grow); ctx.stroke();
          if (!small && f.type === 'retune') {
            ctx.font = '600 ' + (fs - 1) + 'px "Geist Mono", ui-monospace, monospace'; ctx.textAlign = 'center';
            ctx.fillStyle = 'rgba(93,242,176,' + Math.min(1, (1 - k) * 2) + ')'; ctx.fillText('re-tuned', X(b.cx), y0 + bh + fs * 0.9 + k * 6);
          }
        }
      });
      // people
      var pr2 = Math.max(1.7, s * 0.36);
      people.forEach(function (p) {
        var b = model.buildings[p.b], q = onPerimeter(b, p.u, p.off), px = X(q.x), py = Y(q.y);
        if (p.red > 0) { ctx.save(); ctx.shadowColor = '#ff5c6c'; ctx.shadowBlur = 8; ctx.fillStyle = '#ff5c6c'; ctx.beginPath(); ctx.arc(px, py, pr2 * 1.15, 0, Math.PI * 2); ctx.fill(); ctx.restore(); }
        else { ctx.fillStyle = 'rgba(232,236,246,.92)'; ctx.beginPath(); ctx.arc(px, py, pr2, 0, Math.PI * 2); ctx.fill(); }
      });
      // labels go on top of people so names stay readable
      model.buildings.forEach(function (b, i) {
        var col = COL[statusOf(b)], y0 = Y(b.cy + b.hh + 0.5), cxp = X(b.cx), cyp = Y(b.cy);
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        if (small) {
          ctx.font = '600 ' + Math.max(9, s * 1.6) + 'px "Geist Mono", ui-monospace, monospace';
          ctx.fillStyle = 'rgba(238,240,248,.92)'; ctx.fillText(String(i + 1), cxp, cyp);
          return;
        }
        ctx.font = '650 ' + fs + 'px -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif';
        var nw = ctx.measureText(b.name + (b.pilot ? '*' : '')).width + 12, nh = fs + 6, ny = y0 - fs * 0.85;
        ctx.fillStyle = 'rgba(7,9,16,.62)'; rr(cxp - nw / 2, ny - nh / 2, nw, nh, 6); ctx.fill();
        ctx.fillStyle = '#eef0f8'; ctx.fillText(b.name + (b.pilot ? '*' : ''), cxp, ny + 0.5);
        var tag = b.retuned ? (b.recent.length ? Math.round(100 * S.mean(b.recent)) + '%' : 'new') : retuneText(b);
        ctx.font = '600 ' + (fs - 1) + 'px "Geist Mono", ui-monospace, monospace';
        var tw = ctx.measureText(tag).width + 12, th = fs + 6;
        ctx.fillStyle = b.retuned ? 'rgba(7,8,15,.72)' : 'rgba(7,8,15,.5)'; rr(cxp - tw / 2, cyp - th / 2, tw, th, th / 2); ctx.fill();
        ctx.strokeStyle = hexA(col, 0.5); ctx.lineWidth = 1; ctx.stroke();
        ctx.fillStyle = b.retuned ? '#eef0f8' : '#9aa3b9'; ctx.fillText(tag, cxp, cyp + 0.5);
      });
      // repair crews in Chelsea blue
      trucks.forEach(function (t) {
        var pos = t.path ? along(t.path, ease(t.t)) : { x: t.x, y: t.y, ang: 0 }, a = t.out ? 1 - t.out : 1;
        var tw = 2.4 * s, th = 1.3 * s, px = X(pos.x), py = Y(pos.y);
        ctx.save(); ctx.globalAlpha = clamp(a, 0, 1); ctx.translate(px, py); ctx.rotate(pos.ang || 0);
        ctx.shadowColor = 'rgba(0,0,0,.5)'; ctx.shadowBlur = 6;
        ctx.fillStyle = COL.truck; rr(-tw / 2, -th / 2, tw, th, Math.max(2, s * 0.25)); ctx.fill();
        ctx.shadowBlur = 0; ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.lineWidth = 1; ctx.stroke();
        ctx.fillStyle = 'rgba(210,228,255,.85)'; ctx.fillRect(tw / 2 - tw * 0.3, -th / 2 + th * 0.22, tw * 0.18, th * 0.56);
        if (t.t >= 1 && !t.out && Math.sin(time * 9) > 0) { ctx.fillStyle = '#ffb547'; ctx.shadowColor = '#ffb547'; ctx.shadowBlur = 10; ctx.beginPath(); ctx.arc(-tw * 0.15, 0, Math.max(1.5, s * 0.22), 0, Math.PI * 2); ctx.fill(); }
        ctx.restore();
      });
      // banner shade at the top (y ≥ 21)
      var bgr = ctx.createLinearGradient(0, 0, 0, Y(20.5)); bgr.addColorStop(0, 'rgba(5,7,12,.55)'); bgr.addColorStop(1, 'rgba(5,7,12,0)');
      ctx.fillStyle = bgr; ctx.fillRect(0, 0, Wpx, Y(20.5));
    }
    function ease(t) { return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2; }
    function along(path, t) {
      var segs = [], total = 0;
      for (var i = 1; i < path.length; i++) { var d = Math.hypot(path[i].x - path[i - 1].x, path[i].y - path[i - 1].y); segs.push(d); total += d; }
      var dist = t * total;
      for (var j = 0; j < segs.length; j++) {
        if (dist <= segs[j] || j === segs.length - 1) {
          var f = segs[j] ? Math.min(1, dist / segs[j]) : 1, a = path[j], b = path[j + 1];
          return { x: lerp(a.x, b.x, f), y: lerp(a.y, b.y, f), ang: Math.atan2(-(b.y - a.y), b.x - a.x) };
        }
        dist -= segs[j];
      }
      return path[path.length - 1];
    }
    function hexA(hex, a) { var n = parseInt(hex.slice(1), 16); return 'rgba(' + (n >> 16) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')'; }

    // hover and click
    function hit(ev) {
      var r = cv.getBoundingClientRect(), x = (ev.clientX - r.left) / s - 40.5, y = 24.5 - (ev.clientY - r.top) / s;
      for (var i = 0; i < model.buildings.length; i++) { var b = model.buildings[i]; if (Math.abs(x - b.cx) <= b.hw + 1 && y >= b.cy - b.hh - 1 && y <= b.cy + b.hh + 2.5) return i; }
      return -1;
    }
    var tip = $('tip');
    function showTip(i, ev) {
      if (i < 0) { tip.classList.remove('on'); return; }
      var b = model.buildings[i], st = b.fixing ? 'fixing' : model.status(b), c = COL[st === 'fixing' ? 's1' : st];
      tip.innerHTML = '<h4><span class="num">' + (i + 1) + '</span>' + esc(b.name) + (b.pilot ? ' <small class="muted">pilot</small>' : '') + '</h4><dl>' +
        '<dt>Status</dt><dd style="color:' + c + '">' + STATUS_TEXT[st] + '</dd>' +
        (b.retuned ? '<dt>Saving now</dt><dd>' + pct(b.saving, 1) + '</dd><dt>Target</dt><dd>' + pct(b.target, 1) + '</dd><dt>Measured, 3 months</dt><dd>' + (b.recent.length ? pct(S.mean(b.recent)) : '–') + '</dd>'
          : '<dt>Re-tune</dt><dd>' + retuneText(b) + '</dd>') + '<dt>Tracker</dt><dd>' + (b.tracked ? 'tracked' : 'not tracked') + '</dd>' +
        '<dt>Overrides</dt><dd>' + b.overrides + '</dd><dt>Fixes</dt><dd>' + b.fixes + '</dd></dl>';
      var r = box.getBoundingClientRect(), x = ev.clientX - r.left, y = ev.clientY - r.top;
      tip.classList.add('on');
      var tw = tip.offsetWidth, th = tip.offsetHeight;
      tip.style.left = clamp(x + 14 + tw > r.width ? x - tw - 14 : x + 14, 6, r.width - tw - 6) + 'px';
      tip.style.top = clamp(y + 14 + th > r.height ? y - th - 10 : y + 14, 6, Math.max(6, r.height - th - 6)) + 'px';
    }
    cv.addEventListener('pointermove', function (ev) { var i = hit(ev); if (i !== hover) { hover = i; needs = true; } cv.style.cursor = i >= 0 ? 'pointer' : 'default'; showTip(i, ev); });
    cv.addEventListener('pointerleave', function () { hover = -1; needs = true; showTip(-1); });
    cv.addEventListener('click', function (ev) { var i = hit(ev); if (i >= 0) setFocus(i); });
    if ('ResizeObserver' in window) new ResizeObserver(resize).observe(box); else window.addEventListener('resize', resize);
    resize();

    return { reset: reset, syncFromModel: syncFromModel, onEvents: onEvents, monthTick: monthTick, update: update, draw: draw, invalidate: function () { needs = true; }, refreshTip: function () { if (hover >= 0) needs = true; } };
  })();
  // ---- charts ----------------------------------------------------------------
  function niceStep(span, n) { var raw = span / n, p = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p; }
  function LineChart(el, cfg) {
    var tip = document.createElement('div'); tip.className = 'ctip'; el.parentNode.appendChild(tip);
    var last = null, hoverX = null, sc = null;
    function render(data) {
      last = data;
      var w = el.clientWidth, h = el.clientHeight;
      if (!w || !h) return;
      var ml = 40, mr = cfg.endLabels ? 44 : 12, mt = 8, mb = 22, iw = w - ml - mr, ih = h - mt - mb;
      var dom = xDomain(), x0 = dom[0], x1 = dom[1], ys = [];
      data.series.forEach(function (s) { s.points.forEach(function (p) { if (p.y != null && isFinite(p.y)) ys.push(p.y); }); });
      (data.refs || []).forEach(function (r) { ys.push(r.y); });
      var lo = cfg.yMin != null ? Math.min(cfg.yMin, ys.length ? Math.min.apply(null, ys) : cfg.yMin) : Math.min.apply(null, ys.concat([0]));
      var hi = Math.max.apply(null, ys.concat([cfg.yMinMax || 1]));
      var step = niceStep(Math.max(1e-9, hi - lo), cfg.ticks || 4);
      lo = Math.floor(lo / step) * step; hi = Math.ceil(hi / step) * step; if (hi === lo) hi = lo + step;
      var X = function (x) { return ml + (x - x0) / (x1 - x0) * iw; }, Y = function (y) { return mt + (1 - (y - lo) / (hi - lo)) * ih; };
      sc = { X: X, Y: Y, ml: ml, iw: iw, x0: x0, x1: x1, mt: mt, ih: ih };
      var o = ['<svg viewBox="0 0 ' + w + ' ' + h + '" aria-hidden="true">'];
      o.push('<g class="grid">');
      for (var v = lo; v <= hi + step / 2; v += step) o.push('<line x1="' + ml + '" x2="' + (ml + iw) + '" y1="' + Y(v).toFixed(1) + '" y2="' + Y(v).toFixed(1) + '"/>');
      o.push('</g><g class="ax">');
      for (var v2 = lo; v2 <= hi + step / 2; v2 += step) o.push('<text x="' + (ml - 8) + '" y="' + (Y(v2) + 3.5).toFixed(1) + '" text-anchor="end">' + (cfg.yFmt ? cfg.yFmt(v2) : v2) + '</text>');
      var per = iw / (x1 - x0), every = per >= 44 ? 1 : per >= 22 ? 2 : per >= 12 ? 4 : 5, short = per < 34 * every;
      for (var yr = x0; yr <= x1; yr++) if ((yr - x0) % every === 0) o.push('<text x="' + X(yr).toFixed(1) + '" y="' + (h - 5) + '" text-anchor="middle">' + (short ? "'" + String(yr).slice(2) : yr) + '</text>');
      o.push('</g>');
      (data.bands || []).forEach(function (b) { o.push('<rect x="' + X(b.x0).toFixed(1) + '" y="' + mt + '" width="' + Math.max(2, X(b.x1) - X(b.x0)).toFixed(1) + '" height="' + ih + '" fill="' + b.color + '"/>'); });
      (data.markers || []).forEach(function (m) { o.push('<line x1="' + X(m.x).toFixed(1) + '" x2="' + X(m.x).toFixed(1) + '" y1="' + mt + '" y2="' + (mt + ih) + '" stroke="#7a839b" stroke-dasharray="2 3"/><text x="' + (X(m.x) + 5).toFixed(1) + '" y="' + (mt + 11) + '" fill="#b9c0d4" style="font:500 10.5px var(--mono)">' + esc(m.label) + '</text>'); });
      (data.refs || []).forEach(function (r) { o.push('<line x1="' + ml + '" x2="' + (ml + iw) + '" y1="' + Y(r.y).toFixed(1) + '" y2="' + Y(r.y).toFixed(1) + '" stroke="' + (r.color || '#7a839b') + '" stroke-width="1.5" stroke-dasharray="5 4"/>'); });
      o.push('<line class="base" x1="' + ml + '" x2="' + (ml + iw) + '" y1="' + (mt + ih) + '" y2="' + (mt + ih) + '" stroke="#2f3650"/>');
      var ends = [];
      data.series.forEach(function (s) {
        var d = '', pen = false, prev = null;
        s.points.forEach(function (p) {
          if (p.y == null || !isFinite(p.y)) { pen = false; return; }
          var px = X(p.x).toFixed(1), py = Y(p.y).toFixed(1);
          if (!pen) d += 'M' + px + ' ' + py; else if (s.step) d += 'H' + px + 'V' + py; else d += 'L' + px + ' ' + py;
          pen = true; prev = p;
        });
        if (d) o.push('<path d="' + d + '" fill="none" stroke="' + s.color + '" stroke-width="' + (s.width || 2) + '" stroke-linejoin="round" stroke-linecap="round"' + (s.dash ? ' stroke-dasharray="' + s.dash + '"' : '') + (s.opacity ? ' opacity="' + s.opacity + '"' : '') + '/>');
        if (prev && s.end !== false) { o.push('<circle cx="' + X(prev.x).toFixed(1) + '" cy="' + Y(prev.y).toFixed(1) + '" r="3.6" fill="' + s.color + '" stroke="#10131e" stroke-width="2"/>'); if (cfg.endLabels) ends.push({ x: X(prev.x), y: Y(prev.y), t: (cfg.tipFmt || cfg.yFmt || String)(prev.y), c: s.color }); }
      });
      // end labels, nudged apart so they never overlap
      ends.sort(function (a, b) { return a.y - b.y; });
      for (var i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < 13) ends[i].y = ends[i - 1].y + 13;
      ends.forEach(function (e) { o.push('<text x="' + (e.x + 8).toFixed(1) + '" y="' + (e.y + 3.5).toFixed(1) + '" fill="#eef0f8" style="font:600 11px var(--mono)">' + esc(e.t) + '</text>'); });
      o.push('<g class="hov"></g><rect class="hit" x="' + ml + '" y="0" width="' + iw + '" height="' + h + '" fill="transparent"/></svg>');
      el.innerHTML = o.join('');
      if (hoverX != null) drawHover(hoverX);
    }
    function nearest(s, x) {
      var best = null, bd = Infinity;
      s.points.forEach(function (p) { if (p.y == null || !isFinite(p.y)) return; var d = Math.abs(p.x - x); if (d < bd) { bd = d; best = p; } });
      return bd <= 1 / 12 + 1e-9 ? best : null;
    }
    function drawHover(x) {
      var g = el.querySelector('.hov'); if (!g || !last || !sc) return;
      var rows = [], snapX = null;
      last.series.forEach(function (s) { if (s.hover === false) return; var p = nearest(s, x); if (p) { if (snapX == null || Math.abs(p.x - x) < Math.abs(snapX - x)) snapX = p.x; } });
      if (snapX == null) { g.innerHTML = ''; tip.classList.remove('on'); return; }
      var dots = '';
      last.series.forEach(function (s) {
        if (s.hover === false) return;
        var p = nearest(s, snapX); if (!p || Math.abs(p.x - snapX) > 1e-6) return;
        dots += '<circle cx="' + sc.X(p.x) + '" cy="' + sc.Y(p.y) + '" r="4.5" fill="' + s.color + '" stroke="#07080f" stroke-width="2"/>';
        rows.push('<div><i class="key" style="background:' + s.color + '"></i><span>' + esc(s.name) + '</span><span>' + (cfg.tipFmt || cfg.yFmt || String)(p.y) + '</span></div>');
      });
      g.innerHTML = '<line x1="' + sc.X(snapX) + '" x2="' + sc.X(snapX) + '" y1="' + sc.mt + '" y2="' + (sc.mt + sc.ih) + '" stroke="#b9c0d4" stroke-opacity=".5"/>' + dots;
      var t = Math.round((snapX - S.START_YEAR) * 12);
      tip.innerHTML = '<b>' + S.monthLabel(t) + '</b>' + rows.join('') + (cfg.tipExtra ? cfg.tipExtra(t) : '');
      tip.classList.add('on');
      var pw = el.parentNode.clientWidth, tw = tip.offsetWidth, px = sc.X(snapX) + el.offsetLeft;
      tip.style.left = clamp(px + 14 + tw > pw - 8 ? px - tw - 14 : px + 14, 8, pw - tw - 8) + 'px';
      tip.style.top = (el.offsetTop + 6) + 'px';
    }
    el.addEventListener('pointermove', function (ev) { if (!sc) return; var r = el.getBoundingClientRect(); hoverX = sc.x0 + (ev.clientX - r.left - sc.ml) / sc.iw * (sc.x1 - sc.x0); drawHover(hoverX); });
    el.addEventListener('pointerleave', function () { hoverX = null; var g = el.querySelector('.hov'); if (g) g.innerHTML = ''; tip.classList.remove('on'); });
    if ('ResizeObserver' in window) new ResizeObserver(function () { if (last) render(last); }).observe(el);
    return { render: render };
  }

  var pctFmt = function (v) { return Math.round(v) + '%'; }, pct1 = function (v) { return v.toFixed(1) + '%'; };
  var chKept = LineChart($('ch-kept'), { yMin: 0, yMinMax: 110, yFmt: pctFmt, tipFmt: pct1, endLabels: true });
  var chCo2 = LineChart($('ch-co2'), { yMin: 0, yMinMax: 260, yFmt: function (v) { return fmtInt(v); }, tipFmt: function (v) { return Math.round(v) + ' t'; }, endLabels: true });
  var chOF = LineChart($('ch-of'), { yMin: 0, yMinMax: 5, yFmt: function (v) { return fmtInt(v); }, endLabels: true });
  var chGas = LineChart($('ch-gas'), { yMin: 0, yFmt: function (v) { return v < 10 ? v.toFixed(1) : fmtInt(v); }, tipFmt: function (v) { return v.toFixed(2); } });
  var chEl = LineChart($('ch-el'), { yMin: 0, yFmt: function (v) { return fmtInt(v); }, tipFmt: function (v) { return v.toFixed(1); } });
  var chLab = LineChart($('ch-lab'), { yMin: 0, yMinMax: 110, yFmt: pctFmt, tipFmt: pct1, endLabels: true });

  // ---- monitors, plots and panels ---------------------------------------------------------
  function setText(id, v) { var e = $(id); if (e.textContent !== String(v)) e.textContent = v; }
  function renderUI() {
    if (!model) return;
    var m = model, t = m.ticks, END = m.maxTicks, label = m.dateLabel(), any = m.retunedCount() > 0, n = m.buildings.length;
    setText('tl-month', label); setText('hud-month', label); setText('k-month', label);
    setText('tl-sub', t >= END ? 'Finished · Setup for a new run' : t === 0 ? 'Month 0 of ' + END + ' · press Go' : 'Month ' + t + ' of ' + END);
    var h = m.history.length ? m.history[m.history.length - 1] : { hdd: m.hdd, cdd: m.cdd };
    setText('hud-hdd', Math.round(h.hdd)); setText('hud-cdd', Math.round(h.cdd));
    var mo = t === 0 ? 0 : (t - 1) % 12;
    setText('hud-season', ['Winter', 'Winter', 'Spring', 'Spring', 'Spring', 'Summer', 'Summer', 'Summer', 'Autumn', 'Autumn', 'Autumn', 'Winter'][mo]);
    // monitors, as on the NetLogo interface
    $('k-kept').textContent = any ? S.prec(m.keptPct, 1) + '%' : '–';
    $('k-kept-s').innerHTML = any && m.history.some(function (x) { return x.kept != null; }) ? statusIcon(m.keptPct >= 80 ? 'good' : m.keptPct >= 50 ? 'warning' : 'critical') + 'of expected, last 12 months' : 'of expected, last 12 months';
    $('k-co2').innerHTML = (any ? Math.round(m.tKept) : '–') + '<small>t CO₂e/yr</small>';
    setText('k-co2-s', any ? 'expected ' + Math.round(m.tExpected) + ' · UTM estimate 250' : 'UTM estimate: 250 t a year');
    var y1 = m.keptYear1(), y4 = m.keptYear4();
    $('k-y1').textContent = y1 == null ? '–' : y1 + '%'; $('k-y4').textContent = y4 == null ? '–' : y4 + '%';
    $('k-done').innerHTML = m.retunedCount() + '<small>of ' + n + '</small>'; $('k-done-bar').style.width = (100 * m.retunedCount() / n) + '%';
    $('k-trk').innerHTML = m.trackedCount() + '<small>of ' + n + '</small>';
    setText('k-trk-s', t < m.trackingStart ? 'tracking starts Apr 2027' : params.tracking);
    $('k-gate').innerHTML = m.gateCount() + '<small>of ' + m.retunedCount() + '</small>';
    setText('k-ov', m.totalOverrides); setText('k-al', m.totalAlerts); setText('k-fx', m.totalFixes); setText('k-an', m.totalAnomalies);
    // timeline
    var f = 100 * t / END;
    $('tl-fill').style.width = f + '%'; $('tl-knob').style.left = f + '%';
    $('tl').setAttribute('aria-valuemax', END); $('tl').setAttribute('aria-valuenow', t); $('tl').setAttribute('aria-valuetext', label);
    Array.prototype.forEach.call($('tl-marks').children, function (el, i) { var b = m.buildings[i]; if (b) el.classList.toggle('on', b.retuned); });
    // plots
    var H = m.history;
    chKept.render({ series: [{ name: 'Measured', color: COL.s1, points: H.map(function (p) { return { x: p.x, y: p.kept }; }) }], refs: [{ y: 100 }] });
    chCo2.render({ series: [
      { name: 'Measured', color: COL.s3, points: H.map(function (p) { return { x: p.x, y: p.tKept }; }) },
      { name: 'Expected', color: COL.muted, dash: '5 4', width: 1.6, points: H.map(function (p) { return { x: p.x, y: p.tExpected }; }) }], refs: [{ y: 250, color: COL.s2 }] });
    chOF.render({ series: [
      { name: 'Overrides', color: COL.red, step: true, points: H.map(function (p) { return { x: p.x, y: p.overrides }; }) },
      { name: 'Alerts', color: COL.s2, step: true, points: H.map(function (p) { return { x: p.x, y: p.alerts }; }) },
      { name: 'Fixes', color: COL.s1, step: true, points: H.map(function (p) { return { x: p.x, y: p.fixes }; }) }] });
    renderFocus();
    renderList();
    renderLog();
    $('go').querySelector('span').textContent = playing ? 'Pause' : (t >= END ? 'Run again' : 'Go');
  }
  function statusIcon(st) {
    var c = COL[st];
    if (st === 'good') return '<svg class="st-ico" viewBox="0 0 16 16"><circle cx="8" cy="8" r="7" fill="' + c + '"/><path d="M4.8 8.2 7 10.4l4.2-4.6" stroke="#07080f" stroke-width="1.8" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    if (st === 'warning') return '<svg class="st-ico" viewBox="0 0 16 16"><path d="M8 1.5 15 14H1z" fill="' + c + '"/><path d="M8 6v3.6M8 11.6v.1" stroke="#07080f" stroke-width="1.8" stroke-linecap="round"/></svg>';
    return '<svg class="st-ico" viewBox="0 0 16 16"><circle cx="8" cy="8" r="7" fill="' + c + '"/><path d="M5.5 5.5l5 5M10.5 5.5l-5 5" stroke="#07080f" stroke-width="1.8" stroke-linecap="round"/></svg>';
  }
  function eqHtml(f, ok, unit, driver) {
    if (!f) return '<span class="muted">fitted at re-tuning</span>';
    return '<code>' + fmtInt(f.a) + ' + ' + S.prec(f.b, 1) + ' × ' + driver + '</code><span class="eq-meta">R² ' + S.prec(f.r2, 2) + ' · CV(RMSE) ' + S.prec(f.cv, 1) + '% · ' + f.n + ' months ·</span> <span class="gate ' + (ok ? 'ok' : 'bad') + '">' + (ok ? 'passes' : 'FAILS the gate') + '</span>';
  }
  function renderFocus() {
    var b = model.buildings[focus]; if (!b) return;
    var st = b.fixing ? 'fixing' : model.status(b), c = st === 'fixing' ? '#5aa2ff' : COL[st];
    setText('f-name', b.name + (b.pilot ? ' (pilot)' : ''));
    if ($('focus').value !== String(focus)) $('focus').value = String(focus);
    var pill = $('f-status'); pill.style.setProperty('--c', c); setText('f-status-t', model.focusStatus(b));
    setText('f-saving', b.retuned ? pct(b.saving, 1) : '–'); setText('f-target', b.retuned ? pct(b.target, 1) : '–');
    var range = Math.max(params.expectedSaving * 1.3, 1) / 100;
    var gi = $('f-gauge'); gi.style.width = (b.retuned ? clamp(b.saving / range, 0, 1) * 100 : 0) + '%'; gi.style.setProperty('--c', c);
    $('f-gauge-t').style.left = (b.retuned ? clamp(b.target / range, 0, 1) * 100 : 0) + '%'; $('f-gauge-t').style.opacity = b.retuned ? 1 : 0;
    setText('f-area', fmtInt(b.area) + ' m²'); setText('f-factor', b.factor.toFixed(2)); setText('f-retune', retuneText(b));
    setText('f-trk', b.tracked ? 'yes' : 'no'); setText('f-y1', b.keptM12 == null ? '–' : S.prec(b.keptM12, 1) + '%'); setText('f-y4', b.keptM48 == null ? '–' : S.prec(b.keptM48, 1) + '%');
    $('f-gas-eq').innerHTML = eqHtml(b.gas, b.gasOk, 'm³', 'HDD');
    $('f-el-eq').innerHTML = eqHtml(b.el, b.elOk, 'kWh', 'CDD');
    // focus plots: actual against the baseline, as in NetLogo
    var gas = [], gasB = [], el = [], elB = [], bands = [], open = null;
    b.series.forEach(function (p) {
      var x = S.START_YEAR + p.t / 12;
      gas.push({ x: x, y: p.gas / 1000 }); el.push({ x: x, y: p.elec / 1000 });
      gasB.push({ x: x, y: p.gasPred > 0 ? p.gasPred / 1000 : null }); elB.push({ x: x, y: p.elecPred > 0 ? p.elecPred / 1000 : null });
    });
    b.marks.forEach(function (e) {
      var x = S.START_YEAR + e.t / 12;
      if (e.type === 'alert') open = x;
      if (e.type === 'fixed' && open != null) { bands.push({ x0: open, x1: x, color: 'rgba(51,140,237,.16)' }); open = null; }
    });
    if (open != null) bands.push({ x0: open, x1: S.START_YEAR + (model.ticks - 1) / 12, color: 'rgba(51,140,237,.16)' });
    var mk = b.retuned ? [{ x: S.START_YEAR + b.retuneTick / 12, label: 're-tuned' }] : [];
    chGas.render({ series: [{ name: 'Actual', color: COL.s1, points: gas }, { name: 'Baseline', color: COL.s2, points: gasB }], bands: bands, markers: mk });
    chEl.render({ series: [{ name: 'Actual', color: COL.s1, points: el }, { name: 'Baseline', color: COL.s2, points: elB }], bands: bands, markers: mk });
  }
  function buildFocusSelect() {
    var sel = $('focus');
    sel.innerHTML = model.buildings.map(function (b, i) { return '<option value="' + i + '">' + (i + 1) + ' · ' + esc(b.name) + (b.pilot ? '*' : '') + '</option>'; }).join('');
    sel.value = String(focus);
  }
  function setFocus(i) { focus = clamp(i, 0, model.buildings.length - 1); view.invalidate(); uiDirty = true; }
  function renderList() {
    $('blist').innerHTML = model.buildings.map(function (b, i) {
      var st = b.fixing ? 'fixing' : model.status(b), c = st === 'fixing' ? '#5aa2ff' : COL[st], r = b.retuned && b.target ? clamp(b.saving / b.target, 0, 1) : 0;
      return '<tr data-i="' + i + '" class="' + (i === focus ? 'sel' : '') + '"><td><span class="num">' + (i + 1) + '</span>' + esc(b.name) + (b.pilot ? '<span class="pilot" title="Pilot building">pilot</span>' : '') + '</td><td class="mono">' + retuneText(b) + '</td>' +
        '<td><span class="st" style="--c:' + c + '"><i></i>' + STATUS_TEXT[st] + '</span>' + (b.retuned ? '<span class="bar-mini" style="--c:' + c + '" title="' + Math.round(r * 100) + '% of its saving left"><i style="width:' + (r * 100).toFixed(0) + '%"></i></span>' : '') + '</td>' +
        '<td>' + (b.tracked ? '<span class="trk-dot" title="Covered by the tracker"></span>yes' : '<span class="muted">no</span>') + '</td>' +
        '<td class="n">' + (b.recent.length ? pct(S.mean(b.recent)) : '–') + '</td><td class="n">' + b.overrides + '</td><td class="n">' + b.alerts + '</td><td class="n">' + b.fixes + '</td></tr>';
    }).join('');
  }
  function renderLog() {
    var L = model.log, box = $('log');
    if (logShown > L.length) { box.innerHTML = ''; logShown = 0; }
    if (logShown === L.length) return;
    var frag = '';
    for (var i = logShown; i < L.length; i++) {
      var tx = L[i].text, cls = /tracker alert/.test(tx) ? 'al' : /overridden/.test(tx) ? 'ov' : /restored/.test(tx) ? 'fx' : /re-tuned/.test(tx) ? 'rt' : /anomaly/.test(tx) ? 'an' : '';
      frag += '<div class="' + cls + '">' + esc(tx) + '</div>';
    }
    box.insertAdjacentHTML('beforeend', frag); logShown = L.length;
    box.scrollTop = box.scrollHeight;
  }
  $('blist').addEventListener('click', function (ev) { var tr = ev.target.closest('tr[data-i]'); if (tr) setFocus(+tr.getAttribute('data-i')); });
  $('focus').addEventListener('change', function () { setFocus(+this.value); });

  function buildTimelineMarks() {
    var END = model.maxTicks, y0 = S.START_YEAR, y1 = model.endYear + 1, yrs = '', every = (y1 - y0) > 12 ? 2 : 1;
    for (var y = y0; y <= y1; y++) { var p = 100 * (y - y0) * 12 / END; yrs += '<i style="left:' + p + '%"></i>' + (y < y1 && (y - y0) % every === 0 ? '<span style="left:' + (p + 100 * 6 * every / END) + '%">' + y + '</span>' : ''); }
    $('tl-years').innerHTML = yrs;
    $('tl-marks').innerHTML = model.buildings.map(function (b) { return b.retuneTick < END ? '<b style="left:' + (100 * (b.retuneTick + 0.5) / END) + '%" title="' + esc(b.name) + ' re-tune, ' + S.monthLabel(b.retuneTick) + '"></b>' : '<b hidden></b>'; }).join('') +
      '<em style="left:' + (100 * model.trackingStart / END) + '%" title="Tracking starts, April 2027"></em>';
  }
  (function timelineInput() {
    var tl = $('tl'), drag = false;
    function at(ev) { var r = tl.getBoundingClientRect(); return clamp((ev.clientX - r.left) / r.width, 0, 1) * model.maxTicks; }
    tl.addEventListener('pointerdown', function (ev) { drag = true; tl.setPointerCapture(ev.pointerId); seekTo(at(ev)); });
    tl.addEventListener('pointermove', function (ev) { if (drag) seekTo(at(ev)); });
    tl.addEventListener('pointerup', function () { drag = false; });
    tl.addEventListener('keydown', function (ev) {
      var t = model.ticks;
      if (ev.key === 'ArrowRight' || ev.key === 'ArrowUp') t += ev.shiftKey ? 12 : 1; else if (ev.key === 'ArrowLeft' || ev.key === 'ArrowDown') t -= ev.shiftKey ? 12 : 1;
      else if (ev.key === 'Home') t = 0; else if (ev.key === 'End') t = model.maxTicks; else return;
      ev.preventDefault(); ev.stopPropagation(); seekTo(t);
    });
    tl.title = 'Jump to a month. Going back replays the run from January 2022 with the same seed and the current settings.';
  })();

  // ---- controls -------------------------------------------------------------------------------
  (function buildControls() {
    $('tracking').innerHTML = S.TRACKING.map(function (t, i) { return '<label class="opt-row"><input type="radio" name="tracking" value="' + i + '"><span>' + t + '</span></label>'; }).join('');
    $('tracking').addEventListener('change', function (ev) { params.tracking = S.TRACKING[+ev.target.value]; saveHash(); uiDirty = true; });
    SWITCHES.forEach(function (d) {
      var row = document.createElement('div'); row.className = 'sw-row';
      row.innerHTML = '<b id="lbl-' + d.key + '">' + d.name + '</b><button class="switch" role="switch" aria-checked="false" aria-labelledby="lbl-' + d.key + '" id="sw-' + d.key + '"></button><small>' + d.hint + '</small>';
      $(d.grp).appendChild(row);
      row.querySelector('button').addEventListener('click', function () { params[d.key] = !params[d.key]; syncControls(); saveHash(); uiDirty = true; if (d.setup) toast('Press Setup to use this'); });
    });
    SLIDERS.forEach(function (d) {
      var wrap = document.createElement('div'); wrap.className = 'sl'; wrap.title = d.more;
      wrap.innerHTML = '<div class="sl-top"><label for="sl-' + d.key + '">' + d.name + '</label><output id="out-' + d.key + '" for="sl-' + d.key + '"></output></div>' +
        '<input type="range" id="sl-' + d.key + '" min="' + d.min + '" max="' + d.max + '" step="' + d.step + '"><small>' + d.hint + '</small>';
      $(d.grp).appendChild(wrap);
      var input = wrap.querySelector('input');
      input.addEventListener('input', function () { params[d.key] = parseFloat(input.value); syncControls(); saveHash(); uiDirty = true; });
      if (d.setup) input.addEventListener('change', function () { toast('Press Setup to use the new end-year'); });
    });
    var seedRow = $('seed-row'); $('g-data').appendChild(seedRow); $('g-data').appendChild($('run-extra'));
  })();
  function syncControls() {
    SLIDERS.forEach(function (d) {
      var input = $('sl-' + d.key), v = params[d.key];
      if (+input.value !== v) input.value = v;
      input.style.setProperty('--p', (100 * (v - d.min) / (d.max - d.min)) + '%');
      $('out-' + d.key).textContent = d.fmt(v);
    });
    SWITCHES.forEach(function (d) { $('sw-' + d.key).setAttribute('aria-checked', params[d.key] ? 'true' : 'false'); });
    var r = document.querySelector('#tracking input[value="' + S.TRACKING.indexOf(params.tracking) + '"]'); if (r) r.checked = true;
  }
  $('defaults').addEventListener('click', function () { Object.assign(params, S.DEFAULT_PARAMS); syncControls(); saveHash(); uiDirty = true; toast('Settings back to the model defaults'); });
  function saveHash() { if (model) try { history.replaceState(null, '', linkFor(model.seed)); } catch (e) {} }

  $('setup').addEventListener('click', function () { setup(); saveHash(); });
  $('go').addEventListener('click', function () { if (playing) pause(); else play(); });
  $('step1').addEventListener('click', function () { stepN(1); });
  $('step12').addEventListener('click', function () { stepN(12); });
  $('speed').addEventListener('click', function (ev) {
    var b = ev.target.closest('button'); if (!b) return;
    speed = +b.getAttribute('data-v');
    Array.prototype.forEach.call(this.children, function (x) { x.setAttribute('aria-pressed', x === b ? 'true' : 'false'); });
    store('st.speed', String(speed));
  });
  $('seed').addEventListener('input', function () { seedTyped = this.value.trim() !== ''; });
  $('seed').addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { setup(); saveHash(); } });
  $('dice').addEventListener('click', function () { seedTyped = false; setup(); saveHash(); });
  $('share').addEventListener('click', function () {
    var url = linkFor(model.seed);
    try { history.replaceState(null, '', url); } catch (e) {}
    if (navigator.clipboard) navigator.clipboard.writeText(url).then(function () { toast('Link copied: same seed and settings'); }, function () { toast('Copy the address bar to share this run'); });
    else toast('Copy the address bar to share this run');
  });
  $('export').addEventListener('click', function () {
    var ex = model.exportTracker();
    download('model_tracker_output.csv', ex.output);
    setTimeout(function () { download('model_baselines.csv', ex.baselines); }, 400);
    model.logLine('Exported model_tracker_output.csv and model_baselines.csv.'); uiDirty = true;
  });
  document.addEventListener('keydown', function (ev) {
    var tag = (ev.target.tagName || '').toLowerCase();
    if (ev.metaKey || ev.ctrlKey || ev.altKey || /input|select|textarea|button/.test(tag) || ev.target.isContentEditable) return;
    if (ev.key === ' ') { ev.preventDefault(); if (playing) pause(); else play(); }
    else if (ev.key === 'ArrowRight') { ev.preventDefault(); stepN(ev.shiftKey ? 12 : 1); }
    else if (ev.key === 'r' || ev.key === 'R') { setup(); saveHash(); }
  });

  // ---- scenario lab: the BehaviorSpace experiment "Tracking scenarios" -------------------------
  var labN = 10, labRes = null, labConsult = false;
  function segPick(el, cb) {
    el.addEventListener('click', function (ev) {
      var b = ev.target.closest('button'); if (!b) return;
      Array.prototype.forEach.call(el.children, function (x) { x.setAttribute('aria-pressed', x === b ? 'true' : 'false'); });
      cb(b.getAttribute('data-v'));
    });
  }
  segPick($('lab-n'), function (v) { labN = +v; });
  segPick($('lab-con'), function (v) { labConsult = v === '1'; if (labRes) showLab(); });
  var LAB_COL = [COL.s1, COL.s2, COL.s3, COL.s4];
  $('lab-run').addEventListener('click', function () {
    var btn = this, ctrl = $('lab-ctrl');
    btn.disabled = true; ctrl.classList.add('busy'); $('lab-prog').style.width = '30%';
    var base = model ? model.seed : randomSeed(), seeds = [];
    for (var i = 1; i <= labN; i++) seeds.push(S.mix(base, 1000 + i));
    requestAnimationFrame(function () {
      setTimeout(function () {
        labRes = S.runScenarios(buildings, params, seeds, data); labRes.base = base; labRes.endYear = params.endYear;
        $('lab-prog').style.width = '100%';
        setTimeout(function () { showLab(); btn.disabled = false; ctrl.classList.remove('busy'); }, 120);
      }, 30);
    });
  });
  function showLab() {
    var res = labRes, P = params;
    $('lab-sub').textContent = res[0].runs + ' runs of each combination, ' + S.START_YEAR + ' to ' + res.endYear + ' · alert-level ' + P.alertLevel + '%, response-time ' + P.responseTime + ', expected-saving ' + P.expectedSaving + '%, drift-rate ' + P.driftRate.toFixed(2) + ', override-rate ' + P.overrideRate.toFixed(1);
    var shown = res.filter(function (r) { return r.consult === labConsult; });
    $('lab-legend').innerHTML = shown.map(function (r, i) { return '<span><i class="key" style="background:' + LAB_COL[i] + '"></i>' + r.tracking + '</span>'; }).join('') + '<span style="color:var(--muted)"><i class="key dash"></i>Expected</span>';
    chLab.render({ series: shown.map(function (r, i) { return { name: r.tracking, color: LAB_COL[i], points: r.curve }; }), refs: [{ y: 100 }] });
    var best = res.reduce(function (a, r) { return r.kept > a.kept ? r : a; }, res[0]);
    var hi = Math.max(110, Math.ceil(Math.max.apply(null, res.map(function (r) { return r.max; })) / 10) * 10), L = function (v) { return (100 * v / hi).toFixed(1) + '%'; };
    var f1 = function (v) { return v == null ? '–' : v.toFixed(1); };
    $('lab-rows').innerHTML = res.map(function (r) {
      var ti = S.TRACKING.indexOf(r.tracking);
      return '<tr class="' + (r === best ? 'best' : '') + '"><td><i class="key" style="background:' + LAB_COL[ti] + '"></i>' + r.tracking + '</td><td>' + (r.consult ? 'yes' : 'no') + '</td>' +
        '<td class="n"><b>' + r.kept.toFixed(1) + '%</b></td><td><div class="range" style="--c:' + LAB_COL[ti] + '" title="8 in 10 runs: ' + r.p10.toFixed(0) + ' to ' + r.p90.toFixed(0) + '%"><div class="rail"></div><div class="span" style="left:' + L(r.p10) + ';width:calc(' + L(r.p90) + ' - ' + L(r.p10) + ')"></div><div class="m" style="left:' + L(r.kept) + '"></div></div></td>' +
        '<td class="n">' + Math.round(r.tKept) + '</td><td class="n">' + f1(r.year1) + '</td><td class="n">' + f1(r.year4) + '</td><td class="n">' + f1(r.overrides) + '</td><td class="n">' + f1(r.alerts) + '</td><td class="n">' + f1(r.fixes) + '</td></tr>';
    }).join('');
    $('lab-table').hidden = false; $('lab-empty').hidden = true;
  }

  // ---- data files: buildings.csv, weather.csv, measured-rates.csv --------------------------------
  var draft = [];
  function validRow(b) {
    var e = {};
    if (!String(b.name || '').trim()) e.name = 1;
    if (!(+b.area > 0)) e.area = 1;
    if (String(b.retune || '').trim() && !S.parseMonth(b.retune)) e.retune = 1;
    if (!(+b.factor > 0)) e.factor = 1;
    if (b.gas !== '' && b.gas != null && !(+b.gas >= 0)) e.gas = 1;
    if (b.elec !== '' && b.elec != null && !(+b.elec >= 0)) e.elec = 1;
    return e;
  }
  function validList(list) {
    if (!list.length) return { ok: false, msg: 'Add at least one building.' };
    if (list.length > 12) return { ok: false, msg: 'The model uses up to 12 buildings.' };
    var bad = list.filter(function (b) { return Object.keys(validRow(b)).length; }).length;
    return bad ? { ok: false, msg: bad + (bad === 1 ? ' row needs' : ' rows need') + ' fixing: a name, an area and factor above 0, and a month as YYYY-MM (or blank for not scheduled).' } : { ok: true };
  }
  function normMonth(s) { var p = S.parseMonth(s); return p ? p.y + '-' + String(p.m).padStart(2, '0') : String(s || '').trim(); }
  function renderEditor() {
    $('ed-rows').innerHTML = draft.map(function (b, i) {
      var e = validRow(b), cell = function (k, extra, label) { return '<td><input class="field' + (e[k] ? ' bad' : '') + '" data-k="' + k + '" ' + extra + ' value="' + esc(b[k] == null || (k === 'gas' || k === 'elec') && !+b[k] ? '' : b[k]) + '" aria-label="' + label + '"></td>'; };
      return '<tr data-i="' + i + '"><td>' + (i + 1) + '</td>' + cell('name', '', 'Name') + cell('area', 'inputmode="numeric"', 'Floor area, m²') +
        cell('retune', 'placeholder="YYYY-MM"', 'Re-tune month') + cell('factor', 'inputmode="decimal"', 'Energy factor') +
        '<td class="c"><input type="checkbox" data-k="pilot"' + (b.pilot ? ' checked' : '') + ' aria-label="Pilot"></td>' +
        cell('gas', 'inputmode="numeric" placeholder="estimate"', 'Gas, m³ a year') + cell('elec', 'inputmode="numeric" placeholder="estimate"', 'Electricity, kWh a year') +
        '<td><button class="x" data-del="' + i + '" type="button" aria-label="Remove ' + esc(b.name) + '"><svg width="14" height="14" viewBox="0 0 14 14" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M3 3l8 8M11 3l-8 8"/></svg></button></td></tr>';
    }).join('');
    $('ed-add').disabled = draft.length >= 12;
    edStatus();
  }
  function edStatus() {
    var v = validList(draft), msg = $('ed-msg');
    msg.className = 'msg' + (v.ok ? '' : ' bad');
    msg.textContent = v.ok ? (sameList(cleanList(draft), buildings) ? draft.length + ' buildings in the model' : 'Unsaved changes') : v.msg;
    $('ed-apply').disabled = !v.ok;
  }
  function cleanList(list) { return list.map(function (b) { return { name: String(b.name).trim(), area: +b.area, retune: normMonth(b.retune), factor: +b.factor, pilot: !!b.pilot, gas: +b.gas || 0, elec: +b.elec || 0 }; }); }
  $('ed-rows').addEventListener('input', function (ev) {
    var inp = ev.target, tr = inp.closest('tr'); if (!tr || !inp.dataset.k) return;
    var i = +tr.getAttribute('data-i'), k = inp.dataset.k;
    draft[i][k] = k === 'pilot' ? inp.checked : /area|factor|gas|elec/.test(k) ? inp.value.replace(',', '.') : inp.value;
    if (k !== 'pilot') inp.classList.toggle('bad', !!validRow(draft[i])[k]);
    edStatus();
  });
  $('ed-rows').addEventListener('change', function (ev) { if (ev.target.type === 'checkbox') { var i = +ev.target.closest('tr').getAttribute('data-i'); draft[i].pilot = ev.target.checked; edStatus(); } });
  $('ed-rows').addEventListener('click', function (ev) { var b = ev.target.closest('[data-del]'); if (b) { draft.splice(+b.getAttribute('data-del'), 1); renderEditor(); } });
  $('ed-add').addEventListener('click', function () { if (draft.length < 12) { draft.push({ name: 'New building', area: 8000, retune: '2029-09', factor: 1, pilot: false, gas: '', elec: '' }); renderEditor(); } });
  $('ed-reset').addEventListener('click', function () { draft = baseList(); renderEditor(); });
  $('ed-apply').addEventListener('click', function () {
    if (!validList(draft).ok) return;
    buildings = cleanList(draft);
    if (sameList(buildings, baseList())) store('st2.buildings', null); else store('st2.buildings', JSON.stringify(buildings));
    src.buildings = sameList(buildings, baseList()) ? (folderBuildings ? 'buildings.csv on this site' : 'the example list built into the model') : 'your edited list (saved in this browser)';
    focus = 0; setup(); saveHash(); renderEditor();
    var msg = $('ed-msg'); msg.className = 'msg ok'; msg.textContent = 'Applied. The model is set up with ' + buildings.length + ' buildings.';
    $('model').scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
  });
  $('ed-export').addEventListener('click', function () { download('buildings.csv', '# UTM re-tuning buildings, saved from the web version of the Savings Tracker.\n' + S.buildingsCsv(cleanList(draft))); });
  function pickFile(cb) {
    var inp = $('file-pick');
    inp.onchange = function () { var f = inp.files && inp.files[0]; if (!f) return; var rd = new FileReader(); rd.onload = function () { cb(String(rd.result), f.name); }; rd.readAsText(f); inp.value = ''; };
    inp.click();
  }
  $('ed-import').addEventListener('click', function () {
    pickFile(function (text) {
      var list = S.parseBuildings(text);
      if (!list.length) { var m = $('ed-msg'); m.className = 'msg bad'; m.textContent = 'No buildings found. Columns: name, area_m2, retune_month, energy_factor, pilot, gas_m3_per_year, elec_kwh_per_year.'; return; }
      draft = list; renderEditor();
    });
  });
  $('w-load').addEventListener('click', function () {
    pickFile(function (text, name) {
      var w = S.parseWeather(text), n = Object.keys(w).length;
      if (!n) { toast('No months found in ' + name); return; }
      data.weather = w; src.weather = name + ' (' + n + ' months, loaded in this browser)'; setup(); saveHash(); toast('Weather loaded: ' + n + ' months');
    });
  });
  $('r-load').addEventListener('click', function () {
    pickFile(function (text, name) {
      var r = S.parseRates(text), n = Object.keys(r).length;
      if (!n) { toast('No rates found in ' + name + '. Remove the # from a line to use it.'); return; }
      data.rates = r; src.rates = name + ' (' + n + ' buildings, loaded in this browser)';
      if (!params.useMeasuredRates) { params.useMeasuredRates = true; syncControls(); }
      setup(); saveHash(); toast('Measured rates loaded for ' + n + ' buildings');
    });
  });
  function renderDataStatus() {
    setText('d-b', src.buildings); setText('d-w', src.weather);
    setText('d-r', src.rates + (params.useMeasuredRates ? '' : ' · used only when use-measured-rates? is on'));
    setText('d-scale', model && model.energyScale !== 1 ? 'Placeholder energy use is scaled by ' + S.prec(model.energyScale, 2) + ' so that a 16% saving in every building comes to about 250 t CO2e a year.' : 'Energy use is not scaled.');
  }

  // ---- the guide, read word for word from the model file ------------------------------
  function slug(s, used) { var b = s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'section', id = 'g-' + b, n = 2; while (used[id]) id = 'g-' + b + '-' + n++; used[id] = 1; return id; }
  function inline(s) {
    var codes = [];
    s = esc(s).replace(/`([^`]+)`/g, function (_, c) { codes.push(c); return '\u0000' + (codes.length - 1) + '\u0000'; });
    s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)[^)]*\)/g, function (_, alt, u) { return /^(https?:|\.?\/|[\w-]+\.(png|jpe?g|gif|svg|webp))/i.test(u) ? '<img alt="' + alt + '" src="' + u + '" loading="lazy">' : alt; });
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)[^)]*\)/g, function (_, t, u) { return /^(https?:|mailto:|#)/i.test(u) ? '<a href="' + u + '" rel="noopener" target="_blank">' + t + '</a>' : t; });
    s = s.replace(/(^|[\s(])(https?:\/\/[^\s<)]+[^\s<).,;:!?])/g, '$1<a href="$2" rel="noopener" target="_blank">$2</a>');
    s = s.replace(/\*\*([^*]+)\*\*|__([^_]+)__/g, function (_, a, b) { return '<strong>' + (a || b) + '</strong>'; });
    s = s.replace(/(^|[^*\w])\*([^*\s][^*]*?)\*(?!\w)/g, '$1<em>$2</em>').replace(/(^|[^_\w])_([^_\s][^_]*?)_(?!\w)/g, '$1<em>$2</em>');
    return s.replace(/\u0000(\d+)\u0000/g, function (_, i) { return '<code>' + codes[+i] + '</code>'; });
  }
  function markdown(src, used) {
    used = used || {};
    var L = src.replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n'), out = [], i = 0;
    var isList = function (l) { return /^\s*([-*+]|\d+[.)])\s+/.test(l); };
    var isBlock = function (l) { return /^\s*#{1,6}\s/.test(l) || /^\s*```/.test(l) || /^\s*>/.test(l) || isList(l) || /^\s*([-*_])(\s*\1){2,}\s*$/.test(l); };
    while (i < L.length) {
      var l = L[i];
      if (!l.trim()) { i++; continue; }
      if (/^\s*```/.test(l)) { var code = []; i++; while (i < L.length && !/^\s*```/.test(L[i])) code.push(L[i++]); i++; out.push('<pre><code>' + esc(code.join('\n')) + '</code></pre>'); continue; }
      var h = /^\s*(#{1,6})\s+(.*?)\s*#*\s*$/.exec(l);
      if (h) { var n = h[1].length, id = slug(h[2], used); out.push('<h' + n + ' id="' + id + '">' + inline(h[2]) + '</h' + n + '>'); i++; continue; }
      if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) { out.push('<hr>'); i++; continue; }
      if (/^\s*>/.test(l)) { var q = []; while (i < L.length && /^\s*>/.test(L[i])) q.push(L[i++].replace(/^\s*>\s?/, '')); out.push('<blockquote>' + markdown(q.join('\n'), used) + '</blockquote>'); continue; }
      if (/^\s*\|/.test(l) && i + 1 < L.length && /^\s*\|?\s*:?-{2,}/.test(L[i + 1])) {
        var cells = function (r) { return r.trim().replace(/^\||\|$/g, '').split('|').map(function (c) { return c.trim(); }); };
        var head = cells(l), body = []; i += 2;
        while (i < L.length && /^\s*\|/.test(L[i])) body.push(cells(L[i++]));
        out.push('<table><thead><tr>' + head.map(function (c) { return '<th>' + inline(c) + '</th>'; }).join('') + '</tr></thead><tbody>' + body.map(function (r) { return '<tr>' + r.map(function (c) { return '<td>' + inline(c) + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table>');
        continue;
      }
      if (isList(l)) {
        var ind = l.match(/^\s*/)[0].length, ordered = /^\s*\d/.test(l), items = [], cur = null;
        while (i < L.length) {
          var li = L[i], li_ind = li.match(/^\s*/)[0].length;
          if (!li.trim()) { if (i + 1 < L.length && (L[i + 1].match(/^\s*/)[0].length > ind || (isList(L[i + 1]) && L[i + 1].match(/^\s*/)[0].length === ind))) { if (cur) cur.push(''); i++; continue; } break; }
          if (li_ind === ind && isList(li)) { cur = [li.replace(/^\s*([-*+]|\d+[.)])\s+/, '')]; items.push(cur); i++; continue; }
          if (li_ind > ind && cur) { cur.push(li.slice(Math.min(li_ind, ind + 2))); i++; continue; }
          if (cur && !isBlock(li) && li_ind <= ind) { cur.push(li.trim()); i++; continue; }
          break;
        }
        out.push((ordered ? '<ol>' : '<ul>') + items.map(function (it) {
          var txt = it.join('\n').replace(/\n+$/, '');
          return '<li>' + (/\n\s*\n|\n\s*([-*+]|\d+[.)])\s/.test(txt) ? markdown(txt, used) : inline(txt.replace(/\n/g, ' '))) + '</li>';
        }).join('') + (ordered ? '</ol>' : '</ul>'));
        continue;
      }
      if (/^ {4}/.test(l)) { var pre = []; while (i < L.length && (/^ {4}/.test(L[i]) || !L[i].trim())) pre.push(L[i++].slice(4)); out.push('<pre><code>' + esc(pre.join('\n').replace(/\n+$/, '')) + '</code></pre>'); continue; }
      var para = [];
      while (i < L.length && L[i].trim() && !(para.length && isBlock(L[i])) && !(/^\s*\|/.test(L[i]) && para.length === 0 && false)) {
        para.push(L[i]); i++;
        if (i < L.length && isBlock(L[i])) break;
      }
      out.push('<p>' + para.map(function (p, k) { return inline(p.trim()) + (k < para.length - 1 ? (/ {2,}$/.test(p) ? '<br>' : ' ') : ''); }).join('') + '</p>');
    }
    return out.join('\n');
  }
  function showGuide(info) {
    var body = $('guide-body');
    body.innerHTML = markdown(info);
    var heads = body.querySelectorAll('h1, h2'), toc = $('toc');
    if (heads.length > 1) {
      toc.innerHTML = Array.prototype.map.call(heads, function (h) { return '<a href="#' + h.id + '">' + esc(h.textContent) + '</a>'; }).join('');
      toc.hidden = false;
      if ('IntersectionObserver' in window) {
        var links = toc.querySelectorAll('a'), io = new IntersectionObserver(function (es) {
          es.forEach(function (e) { if (e.isIntersecting) Array.prototype.forEach.call(links, function (a) { a.classList.toggle('on', a.getAttribute('href') === '#' + e.target.id); }); });
        }, { rootMargin: '-80px 0px -65% 0px' });
        Array.prototype.forEach.call(heads, function (h) { io.observe(h); });
      }
    }
  }
  function getText(url) { return fetch(url, { cache: 'no-cache' }).then(function (r) { if (!r.ok) throw new Error(r.status); return r.text(); }); }
  function loadGuide() {
    getText('UTM_Savings_Tracker.nlogox').then(function (xml) {
      var doc = new DOMParser().parseFromString(xml, 'application/xml'), info = doc.querySelector('info');
      if (!info || !info.textContent.trim()) throw new Error('no info');
      showGuide(info.textContent.trim());
    }).catch(function () {
      return getText('Savings_Tracker.nlogo').then(function (text) {
        var info = (text.split('@#$#@#$#@')[2] || '').trim(); if (!info) throw new Error('no info'); showGuide(info);
      });
    }).catch(function () {
      $('guide-body').innerHTML = '<div class="guide-missing"><b>The guide is read straight from the model file.</b><br>Put <code>UTM_Savings_Tracker.nlogox</code> in this page\'s folder (<code>savings-tracker/</code>) and its Info tab shows here, word for word.</div>';
    });
    // downloads: show each file that is on the site
    Array.prototype.forEach.call(document.querySelectorAll('[data-file]'), function (a) {
      fetch(a.getAttribute('href'), { method: 'HEAD', cache: 'no-cache' }).then(function (r) { if (r.ok) a.hidden = false; }).catch(function () {});
    });
  }
  function loadFolderData() {
    var opt = function (u) { return getText(u).catch(function () { return null; }); };
    Promise.all([opt('buildings.csv'), opt('weather.csv'), opt('measured-rates.csv')]).then(function (r) {
      if (r[0]) { var list = S.parseBuildings(r[0]); if (list.length) folderBuildings = list; }
      if (!hashList && !savedList()) { buildings = baseList(); src.buildings = folderBuildings ? 'buildings.csv on this site (' + buildings.length + ' buildings)' : src.buildings; }
      if (r[1]) { var w = S.parseWeather(r[1]), nw = Object.keys(w).length; if (nw) { data.weather = w; src.weather = 'weather.csv on this site (' + nw + ' months, normals for the rest)'; } }
      if (r[2]) { var rt = S.parseRates(r[2]), nr = Object.keys(rt).length; if (nr) { data.rates = rt; src.rates = 'measured-rates.csv on this site (' + nr + ' buildings)'; } else src.rates = 'measured-rates.csv on this site has no rates yet'; }
      if (model && model.ticks === 0 && !playing) setup(model.seed);
      draft = buildings.map(function (b) { return Object.assign({}, b); });
      renderEditor(); renderDataStatus();
    });
  }

  // ---- start --------------------------------------------------------------------------------
  var startSeed = readHash();
  var sp = +store('st.speed'); if ([2, 6, 12, 40].indexOf(sp) >= 0) { speed = sp; Array.prototype.forEach.call($('speed').children, function (x) { x.setAttribute('aria-pressed', +x.getAttribute('data-v') === sp ? 'true' : 'false'); }); }
  var saved = savedList();
  buildings = hashList || saved || baseList();
  if (hashList) src.buildings = 'the list in this link'; else if (saved) src.buildings = 'your edited list (saved in this browser)';
  draft = buildings.map(function (b) { return Object.assign({}, b); });
  syncControls();
  setup(startSeed);
  renderEditor();
  loadGuide();
  loadFolderData();

  var last = 0;
  function frame(ts) {
    var dt = last ? Math.min(0.1, (ts - last) / 1000) : 0; last = ts;
    if (playing) {
      acc += dt * speed;
      var n = 0;
      while (acc >= 1 && n < 8) { stepOnce(false); acc -= 1; n++; if (model.ticks >= model.maxTicks) { acc = 0; pause(); break; } }
    }
    view.update(dt, acc);
    if (uiDirty) { uiDirty = false; renderUI(); }
    view.draw();
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { view.invalidate(); });
})();
