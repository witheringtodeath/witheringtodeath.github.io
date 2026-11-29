/*!
 * Savings Tracker: Making UTM's Building Upgrades Last
 * ------------------------------------------------------------------
 * Model and guide: Nicolas Vargas Gonzalez (witheringtodeath_), MScSM,
 * University of Toronto Mississauga. Original model: Savings_Tracker.nlogo (NetLogo).
 * Web version coded with Claude (Anthropic): a line-by-line port of the
 * NetLogo procedures to JavaScript. Names in comments refer to the NetLogo code.
 *
 * This file is the model only. It has no drawing code, so it runs the same in
 * the browser (window.SavingsModel) and in Node (module.exports).
 */
(function (root) {
  'use strict';

  // ---- calendar ---------------------------------------------------------
  // 1 tick = 1 month. Tick 0 is January 2024, the last tick is December 2030.
  var START_YEAR = 2024;
  var END_TICK = 84;
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  // Monthly heating and cooling degree-day normals (to-report normals).
  var HDD_N = [680, 600, 520, 330, 160, 40, 5, 10, 80, 260, 410, 590];
  var CDD_N = [0, 0, 0, 0, 10, 60, 130, 110, 30, 0, 0, 0];

  // Example list: name, floor area (m²), re-tune month, energy factor.
  var DEFAULT_BUILDINGS = [
    ['Maanjiwe', 20500, '2026-03', 1.00],
    ['IB', 13000, '2026-06', 0.90],
    ['Deerfield', 10440, '2026-09', 1.00],
    ['Library', 10080, '2027-01', 0.85],
    ['Innovation', 6300, '2027-04', 0.95],
    ['Kaneff', 3000, '2027-07', 1.10],
    ['RAWC', 6780, '2027-10', 1.30],
    ['Health Sci', 5960, '2028-01', 1.20],
    ['Davis', 20000, '2028-04', 1.15],
    ['CCT', 9000, '2028-08', 1.00],
    ['HMALC', 10000, '2029-01', 0.90],
    ['Oscar Peterson', 8000, '2029-06', 0.80]
  ].map(function (r) { return { name: r[0], area: r[1], retune: r[2], factor: r[3] }; });

  // Interface defaults, as saved in the .nlogo file.
  var DEFAULT_PARAMS = {
    monitoring: false,       // monitoring?
    consult: false,          // consult-occupants?
    alertLevel: 60,          // alert-level, % of target (30–90)
    responseTime: 3,         // response-time, months (1–12)
    expectedSaving: 16,      // expected-saving, % (5–30)
    driftRate: 0.3,          // drift-rate, % lost per month (0–2)
    overrideRate: 4          // override-rate, % (0–15)
  };

  // The world: x from -40 to 40, y from -24 to 24. Roads and the building grid.
  var WORLD = { minX: -40, maxX: 40, minY: -24, maxY: 24, bannerY: 21,
    roadsX: [-20, 0, 20], roadsY: [6, -8], xs: [-30, -10, 10, 30], ys: [14, -1, -16] };

  // ---- random numbers ----------------------------------------------------
  // NetLogo has one random stream. Here every building, the weather and the
  // drawing each get their own seeded stream, so switching a strategy on or off
  // never changes the weather or the luck a building gets. That makes the
  // strategy comparison fair: same seed, same seven years, only the choice differs.
  function mix(a, b) {
    var h = Math.imul((a >>> 0) ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul((b >>> 0) + 0x632be5ab, 0xc2b2ae35);
    h ^= h >>> 16; h = Math.imul(h, 0x7feb352d); h ^= h >>> 15; h = Math.imul(h, 0x846ca68b); h ^= h >>> 16;
    return h >>> 0;
  }
  function rng(seed) {
    var a = seed >>> 0, spare = null;
    function r() { // mulberry32, like random-float 1
      a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
    r.normal = function (mean, sd) { // like random-normal mean sd (polar method)
      if (spare !== null) { var z = spare; spare = null; return mean + sd * z; }
      var u, v, s;
      do { u = r() * 2 - 1; v = r() * 2 - 1; s = u * u + v * v; } while (s >= 1 || s === 0);
      var m = Math.sqrt(-2 * Math.log(s) / s);
      spare = v * m;
      return mean + sd * u * m;
    };
    r.int = function (n) { return Math.floor(r() * n); };
    return r;
  }

  // ---- helpers -----------------------------------------------------------
  function sum(a) { var s = 0; for (var i = 0; i < a.length; i++) s += a[i]; return s; }
  function mean(a) { return a.length ? sum(a) / a.length : 0; }
  function lastN(a, n) { return a.length > n ? a.slice(a.length - n) : a; }
  function monthLabel(t) { t = Math.max(0, t); return MONTHS[t % 12] + ' ' + (START_YEAR + Math.floor(t / 12)); }
  function parseMonth(s) {
    var m = /^\s*(\d{4})-(\d{1,2})\s*$/.exec(String(s));
    if (!m) return null;
    var y = +m[1], mo = +m[2];
    if (mo < 1 || mo > 12) return null;
    return { y: y, m: mo };
  }
  // month-index: ticks for a "YYYY-MM" date. Never before tick 12, so every
  // building has at least a year of meter data for its baseline.
  function monthIndex(y, m) { return Math.max(12, (y - START_YEAR) * 12 + (m - 1)); }

  // OLS fit of monthly use against degree-days (IPMVP Option C baseline).
  function fitLine(xs, ys) {
    var n = xs.length, mx = mean(xs), my = mean(ys), sxx = 0, sxy = 0, syy = 0;
    for (var i = 0; i < n; i++) { var dx = xs[i] - mx, dy = ys[i] - my; sxx += dx * dx; sxy += dx * dy; syy += dy * dy; }
    if (sxx === 0) return null;
    var b = sxy / sxx, a = my - b * mx, sse = 0;
    for (var j = 0; j < n; j++) { var e = ys[j] - (a + b * xs[j]); sse += e * e; }
    return { a: a, b: b, r2: syy > 0 ? 1 - sse / syy : 1, cvrmse: n > 2 && my ? Math.sqrt(sse / (n - 2)) / my : 0, n: n };
  }

  // ---- the model ---------------------------------------------------------
  function Model(buildings, params, seed) {
    this.seed = (seed == null ? (Math.random() * 4294967296) : seed) >>> 0;
    this.params = Object.assign({}, DEFAULT_PARAMS, params || {});
    this.wx = rng(mix(this.seed, 1));
    this.ticks = 0;
    this.totalOverrides = 0;
    this.totalFixes = 0;
    this.kept = null;
    this.tKept = 0;
    this.done = 0;
    this.history = [];
    this.events = [];
    var list = (buildings && buildings.length ? buildings : DEFAULT_BUILDINGS).slice(0, 12);
    var self = this;
    this.buildings = list.map(function (d, i) {
      var pm = parseMonth(d.retune) || { y: 2026, m: 1 };
      var hw = Math.max(3, Math.min(7, Math.round(Math.sqrt(d.area) / 20)));
      return {
        id: i, name: String(d.name), area: +d.area, factor: +d.factor, retune: d.retune,
        retuneTick: monthIndex(pm.y, pm.m),
        cx: WORLD.xs[i % 4], cy: WORLD.ys[Math.floor(i / 4)], hw: hw, hh: Math.max(2, Math.round(hw * 0.6)),
        rng: rng(mix(self.seed, 100 + i)),
        retuned: false, saving: 0, target: 0,
        histDD: [], histUse: [], predHist: [], actualHist: [], recent: [],
        baseA: 0, baseB: 0, fit: null,
        fixing: false, timer: 0, overrides: 0, fixes: 0,
        series: [],   // one entry per month: { t, actual, pred, dd }
        log: []       // { t, type: 'retune' | 'override' | 'alert' | 'fixed' }
      };
    });
    // setup: yearSwing starts at 1 and the first month's weather is set once.
    this.yearSwing = 1;
    this.setWeather();
  }


  // set-weather: this month's degree-days from the normals, with a yearly swing.
  Model.prototype.setWeather = function () {
    var m = this.ticks % 12;
    this.month = m;
    this.hdd = Math.max(0, HDD_N[m] * this.yearSwing * (1 + this.wx.normal(0, 0.06)));
    this.cdd = Math.max(0, CDD_N[m] * (2 - this.yearSwing) * (1 + this.wx.normal(0, 0.10)));
    this.dd = this.hdd + this.cdd;
  };

  // go: one month for every building, then the campus numbers.
  Model.prototype.step = function () {
    if (this.ticks >= END_TICK) return false;
    this.events = [];
    // ask buildings [ run-month ]. Buildings don't affect each other, so the
    // order NetLogo picks doesn't change any result.
    for (var i = 0; i < this.buildings.length; i++) this.runMonth(this.buildings[i]);
    this.updateCampusNumbers();
    this.history.push({ t: this.ticks, x: START_YEAR + this.ticks / 12, kept: this.kept, tKept: this.tKept,
      overrides: this.totalOverrides, fixes: this.totalFixes, done: this.done, hdd: this.hdd, cdd: this.cdd });
    this.ticks++;
    if (this.ticks < END_TICK) {
      if (this.ticks % 12 === 0) this.yearSwing = 1 + this.wx.normal(0, 0.08);
      this.setWeather();
    }
    return true;
  };

  Model.prototype.runToEnd = function () { while (this.step()) {} return this; };

  // run-month (building procedure)
  Model.prototype.runMonth = function (b) {
    var P = this.params, pred = null;
    if (!b.retuned && this.ticks >= b.retuneTick) this.startRetune(b);
    if (b.retuned) {
      b.saving *= 1 - P.driftRate / 100;     // settings drift a little every month
      this.occupantPressure(b);
    }
    var trueUse = b.area * b.factor * (10 + 0.032 * this.dd);          // kWh this month
    var actual = trueUse * (1 - b.saving) * (1 + b.rng.normal(0, 0.03)); // what the meter reads
    if (b.retuned) {
      pred = b.baseA + b.baseB * this.dd;   // adjusted baseline: what it would have used
      b.predHist.push(pred);
      b.actualHist.push(actual);
      b.recent.push((pred - actual) / pred);
      if (b.recent.length > 3) b.recent.shift();
      this.facilitiesCheck(b);
    } else {
      b.histDD.push(this.dd);
      b.histUse.push(actual);
    }
    b.series.push({ t: this.ticks, actual: actual, pred: pred, dd: this.dd });
  };

  // start-retune: the upgrade is done. The real saving varies around expected-saving.
  Model.prototype.startRetune = function (b) {
    b.retuned = true;
    b.target = this.params.expectedSaving / 100 * (0.7 + b.rng() * 0.6);
    b.saving = b.target;
    var f = b.histDD.length >= 6 ? fitLine(b.histDD, b.histUse) : null;
    if (f) { b.baseA = f.a; b.baseB = f.b; b.fit = f; }
    else { b.baseA = b.area * b.factor * 10; b.baseB = b.area * b.factor * 0.032; b.fit = null; }
    b.log.push({ t: this.ticks, type: 'retune' });
    this.events.push({ type: 'retune', b: b.id });
  };

  // occupant-pressure: in very cold or hot months people override the new settings.
  Model.prototype.occupantPressure = function (b) {
    var P = this.params;
    var p = P.overrideRate / 100 * (this.hdd / 600 + this.cdd / 100) * (b.saving / 0.16);
    if (P.consult) p *= 0.4;
    if (b.rng() < p) {
      b.saving *= 0.8;
      b.overrides++;
      this.totalOverrides++;
      b.log.push({ t: this.ticks, type: 'override' });
      this.events.push({ type: 'override', b: b.id });
    }
  };

  // facilities-check: if monitoring, a crew goes out when measured savings fall.
  Model.prototype.facilitiesCheck = function (b) {
    var P = this.params;
    if (b.fixing) {
      b.timer--;
      if (b.timer <= 0) {
        b.saving = b.target;
        b.fixing = false;
        b.recent = [];
        b.fixes++;
        this.totalFixes++;
        b.log.push({ t: this.ticks, type: 'fixed' });
        this.events.push({ type: 'fixed', b: b.id });
      }
      return;
    }
    if (P.monitoring && b.recent.length === 3 && mean(b.recent) < b.target * P.alertLevel / 100) {
      b.fixing = true;
      b.timer = P.responseTime;
      b.fixTotal = P.responseTime;
      b.alertAt = this.ticks;
      b.log.push({ t: this.ticks, type: 'alert' });
      this.events.push({ type: 'alert', b: b.id });
    }
  };

  // update-campus-numbers: savings kept over the last 12 months, and t CO2e kept.
  Model.prototype.updateCampusNumbers = function () {
    var expected = 0, delivered = 0, done = 0;
    for (var i = 0; i < this.buildings.length; i++) {
      var b = this.buildings[i];
      if (b.retuned) done++;
      if (b.retuned && b.predHist.length) {
        var p = sum(lastN(b.predHist, 12)), a = sum(lastN(b.actualHist, 12));
        expected += b.target * p;
        delivered += p - a;
      }
    }
    this.done = done;
    this.expected = expected;
    this.delivered = delivered;
    this.kept = expected > 0 ? 100 * delivered / expected : null;
    this.tKept = this.kept == null ? 0 : 250 * (done / this.buildings.length) * this.kept / 100;
  };

  // ---- reporters used by the monitors ------------------------------------
  // Status colour: grey before re-tuning, then by how much of its saving is left.
  Model.prototype.status = function (b) {
    if (!b.retuned) return 'waiting';
    var r = b.target ? b.saving / b.target : 0;
    return r >= 0.8 ? 'good' : r >= 0.5 ? 'warning' : 'critical';
  };
  Model.prototype.measured = function (b) { return b.recent.length ? mean(b.recent) : null; };
  Model.prototype.focusStatus = function (b) {
    if (!b.retuned) return 're-tuning in ' + monthLabel(b.retuneTick);
    if (b.fixing) return 'being fixed';
    if (!b.recent.length) return 'just re-tuned';
    return Math.round(100 * mean(b.recent)) + '% saved (target ' + Math.round(100 * b.target) + '%)';
  };
  Model.prototype.monthText = function () { return monthLabel(this.ticks === 0 ? 0 : this.ticks - 1); };

  // ---- strategy lab ------------------------------------------------------
  // Runs the same seeds under each strategy and summarises the end of 2030.
  var STRATEGIES = [
    { key: 'none', name: 'Neither', monitoring: false, consult: false },
    { key: 'monitor', name: 'Monitoring only', monitoring: true, consult: false },
    { key: 'consult', name: 'Consulting only', monitoring: false, consult: true },
    { key: 'both', name: 'Both', monitoring: true, consult: true }
  ];
  function quantile(sorted, q) {
    if (!sorted.length) return null;
    var pos = (sorted.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
  }
  function runStrategies(buildings, params, seeds) {
    return STRATEGIES.map(function (s) {
      var p = Object.assign({}, params, { monitoring: s.monitoring, consult: s.consult });
      var finals = [], tk = [], ov = [], fx = [], byMonth = [];
      for (var t = 0; t < END_TICK; t++) byMonth.push([]);
      seeds.forEach(function (seed) {
        var m = new Model(buildings, p, seed).runToEnd();
        m.history.forEach(function (h) { if (h.kept != null) byMonth[h.t].push(h.kept); });
        finals.push(m.kept == null ? 0 : m.kept); tk.push(m.tKept); ov.push(m.totalOverrides); fx.push(m.totalFixes);
      });
      var sorted = finals.slice().sort(function (a, b) { return a - b; });
      return {
        key: s.key, name: s.name, runs: seeds.length,
        kept: mean(finals), p10: quantile(sorted, 0.1), p90: quantile(sorted, 0.9), min: sorted[0], max: sorted[sorted.length - 1],
        tKept: mean(tk), overrides: mean(ov), fixes: mean(fx), finals: finals,
        curve: byMonth.map(function (v, t) { return v.length ? { x: START_YEAR + t / 12, y: mean(v) } : null; }).filter(Boolean)
      };
    });
  }

  var api = {
    Model: Model, STRATEGIES: STRATEGIES, runStrategies: runStrategies,
    DEFAULT_BUILDINGS: DEFAULT_BUILDINGS, DEFAULT_PARAMS: DEFAULT_PARAMS, WORLD: WORLD,
    HDD_N: HDD_N, CDD_N: CDD_N, MONTHS: MONTHS, START_YEAR: START_YEAR, END_TICK: END_TICK,
    rng: rng, mix: mix, mean: mean, monthLabel: monthLabel, parseMonth: parseMonth, monthIndex: monthIndex, fitLine: fitLine
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SavingsModel = api;
})(this);
