/*!
 * UTM Building Savings Tracker: do the energy savings from re-tuning UTM's 12 buildings persist?
 * ------------------------------------------------------------------
 * Model and guide: Nicolas Vargas Gonzalez (witheringtodeath_), MScSM, Institute for
 * Management & Innovation, University of Toronto Mississauga. Lawson Climate Institute,
 * Campus as a Living Lab. Original model: UTM_Savings_Tracker.nlogox (NetLogo 7).
 * Web version coded with Claude (Anthropic): a procedure-by-procedure port of the NetLogo
 * code to JavaScript. Names in comments are the NetLogo procedures and variables.
 *
 * This file is the model only, with no drawing code, so it runs the same in the browser
 * (window.SavingsModel) and in Node (module.exports).
 */
(function (root) {
  'use strict';

  // ---- calendar: one tick = one month, from January 2022 to December of end-year ----
  var START_YEAR = 2022;
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  // Approximate monthly degree-day normals, Toronto Pearson, base 18 C
  var HDD_N = [680, 600, 520, 330, 160, 40, 5, 10, 80, 260, 410, 590];
  var CDD_N = [0, 0, 0, 0, 10, 60, 130, 110, 30, 0, 0, 0];
  var EF_GAS = 1.93;            // kg CO2e per m3 of natural gas
  var R2_LIMIT = 0.75, CV_LIMIT = 20;
  var TRACKING = ['no tracking', 'pilot buildings only', 'pilots, then all from 2028', 'all buildings from 2027'];

  // Example list, used only if buildings.csv is missing
  var DEFAULT_BUILDINGS = [
    ['Maanjiwe', 20500, '2026-03', 1.00, true], ['IB', 13000, '2026-06', 0.90, true],
    ['Deerfield', 10440, '2026-09', 1.00], ['Library', 10080, '2027-01', 0.85],
    ['Innovation', 6300, '2027-04', 0.95], ['Kaneff', 3000, '2027-07', 1.10],
    ['RAWC', 6780, '2027-10', 1.30], ['Health Sci', 5960, '2028-01', 1.20],
    ['Davis', 20000, '2028-04', 1.15], ['CCT', 9000, '2028-08', 1.00],
    ['HMALC', 10000, '2029-01', 0.90], ['Oscar Peterson', 8000, '2029-06', 0.80]
  ].map(function (r) { return { name: r[0], area: r[1], retune: r[2], factor: r[3], pilot: !!r[4], gas: 0, elec: 0 }; });

  // Interface defaults, as saved in the .nlogox file
  var DEFAULT_PARAMS = {
    tracking: 'pilots, then all from 2028',
    alertLevel: 60, responseTime: 3, expectedSaving: 16, driftRate: 0.2,
    consult: false, overrideRate: 2.5,
    useMeasuredRates: false, scaleToUtm: true, endYear: 2039
  };

  var WORLD = { roadsX: [-20, 0, 20], roadsY: [6, -8], xs: [-30, -10, 10, 30], ys: [14, -1, -16] };

  // ---- random numbers ------------------------------------------------------------
  // NetLogo has one random stream. Here the weather and every building get their own
  // seeded stream, so changing tracking or consultation never changes the weather or
  // a building's luck: same seed, same years, only the choice differs.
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
    r.normal = function (mean, sd) { // like random-normal
      if (spare !== null) { var z = spare; spare = null; return mean + sd * z; }
      var u, v, s;
      do { u = r() * 2 - 1; v = r() * 2 - 1; s = u * u + v * v; } while (s >= 1 || s === 0);
      var m = Math.sqrt(-2 * Math.log(s) / s);
      spare = v * m;
      return mean + sd * u * m;
    };
    r.int = function (n) { return Math.floor(r() * n); }; // like random n
    return r;
  }

  // ---- helpers ---------------------------------------------------------------------
  function sum(a) { var s = 0; for (var i = 0; i < a.length; i++) s += a[i]; return s; }
  function mean(a) { return a.length ? sum(a) / a.length : 0; }
  function lastN(a, n) { return n >= a.length ? a : a.slice(a.length - n); }
  function prec(x, d) { var k = Math.pow(10, d); return Math.round(x * k) / k; }          // like precision
  function monthLabel(t) { t = Math.max(0, t); return MONTHS[t % 12] + ' ' + (START_YEAR + Math.floor(t / 12)); }
  function monthIso(t) { var m = (t % 12) + 1; return (START_YEAR + Math.floor(t / 12)) + '-' + (m < 10 ? '0' : '') + m; }
  function validMonth(s) { s = String(s || ''); return s.length >= 6 && '12'.indexOf(s[0]) >= 0 && '-/'.indexOf(s[4]) >= 0; }
  function monthNumber(s) { s = String(s); return (parseInt(s.slice(0, 4), 10) - START_YEAR) * 12 + (parseInt(s.slice(5, 7), 10) - 1); }
  function monthIndex(s) { return Math.max(12, monthNumber(s)); }  // at least 12 baseline months
  function parseMonth(s) { if (!validMonth(s)) return null; var y = parseInt(String(s).slice(0, 4), 10), m = parseInt(String(s).slice(5, 7), 10); return m >= 1 && m <= 12 ? { y: y, m: m } : null; }
  // Ontario grid, average g CO2e/kWh: 2025-2027 as in the project, held outside that range
  function gridFactor(y) { return y <= 2025 ? 38 : y === 2026 ? 59 : 73; }
  // overrides a year (normal weather, 16% saving) -> the override-rate used by the model
  function overridesToRate(perYear) { var wl = 0; for (var i = 0; i < 12; i++) wl += HDD_N[i] / 600 + CDD_N[i] / 100; return 100 * perYear / wl; }

  // fit-line: IPMVP Option C baseline, as in the Excel tracker (INTERCEPT, SLOPE, RSQ)
  // plus CV(RMSE) for the ASHRAE Guideline 14 check. Returns { a, b, r2, cv, n }.
  function fitLine(xs, ys) {
    var n = xs.length;
    if (n < 3) return { a: n > 0 ? mean(ys) : 0, b: 0, r2: 0, cv: 100, n: n };
    var xm = mean(xs), ym = mean(ys), sxy = 0, sxx = 0, syy = 0, sse = 0, i;
    for (i = 0; i < n; i++) { sxy += (xs[i] - xm) * (ys[i] - ym); sxx += (xs[i] - xm) * (xs[i] - xm); syy += (ys[i] - ym) * (ys[i] - ym); }
    var b = sxx > 0 ? sxy / sxx : 0, a = ym - b * xm;
    var r2 = sxx > 0 && syy > 0 ? (sxy * sxy) / (sxx * syy) : 0;
    for (i = 0; i < n; i++) { var e = ys[i] - (a + b * xs[i]); sse += e * e; }
    return { a: a, b: b, r2: r2, cv: ym !== 0 ? 100 * Math.sqrt(sse / (n - 2)) / ym : 100, n: n };
  }
  // The gate: at least 12 months, R2 of 0.75 or more, CV(RMSE) within the limit
  function passesGate(f) { return f.n >= 12 && f.r2 >= R2_LIMIT && f.cv <= CV_LIMIT; }

  // ---- CSV files, read the way the NetLogo model reads them --------------------------
  function clean(s) { return String(s == null ? '' : s).replace(/"/g, '').replace(/^[ \t\r]+|[ \t\r]+$/g, ''); }
  function numeric(s) { return s.length > 0 && '0123456789.-'.indexOf(s[0]) >= 0; }
  function readNumber(s) { var t = clean(s); if (t === '') return 0; var v = parseFloat(t); return isFinite(v) ? v : 0; }
  function csvRows(text) {
    return String(text).replace(/\r\n?/g, '\n').split('\n').map(clean)
      .filter(function (l) { return l.length > 0 && l[0] !== '#'; })
      .map(function (l) { return l.split(',').map(clean); });
  }
  // buildings.csv: name, area_m2, retune_month, energy_factor, pilot, gas_m3_per_year, elec_kwh_per_year
  function parseBuildings(text) {
    return csvRows(text).filter(function (f) { return f.length >= 4 && numeric(f[1]); }).slice(0, 12).map(function (f) {
      return { name: f[0], area: readNumber(f[1]), retune: f[2], factor: readNumber(f[3]),
        pilot: f.length >= 5 && ['yes', 'y', 'pilot', 'true', '1'].indexOf(f[4].toLowerCase()) >= 0,
        gas: f.length >= 6 ? readNumber(f[5]) : 0, elec: f.length >= 7 ? readNumber(f[6]) : 0 };
    });
  }
  // weather.csv: month (YYYY-MM), HDD, CDD
  function parseWeather(text) {
    var out = {};
    csvRows(text).forEach(function (f) { if (f.length >= 3 && f[0].length >= 6 && numeric(f[0]) && numeric(f[1]) && numeric(f[2])) out[f[0].slice(0, 7).replace('/', '-')] = [readNumber(f[1]), readNumber(f[2])]; });
    return out;
  }
  // measured-rates.csv: building, drift_pct_per_month, overrides_per_year
  function parseRates(text) {
    var out = {};
    csvRows(text).forEach(function (f) { if (f.length >= 2 && numeric(f[1])) out[f[0]] = { drift: readNumber(f[1]), overrides: f.length >= 3 && numeric(f[2]) ? readNumber(f[2]) : null }; });
    return out;
  }
  function buildingsCsv(list) {
    return 'name,area_m2,retune_month,energy_factor,pilot,gas_m3_per_year,elec_kwh_per_year\n' + list.map(function (b) {
      return [String(b.name).replace(/,/g, ' '), b.area, b.retune, (+b.factor).toFixed(2), b.pilot ? 'yes' : 'no', b.gas || '', b.elec || ''].join(',');
    }).join('\n') + '\n';
  }

  // ---- the model ---------------------------------------------------------------------
  // data: { weather: { 'YYYY-MM': [hdd, cdd] }, rates: { name: { drift, overrides } } }
  function Model(buildings, params, seed, data) {
    var self = this;
    data = data || {};
    this.seed = (seed == null ? Math.random() * 4294967296 : seed) >>> 0;
    this.params = Object.assign({}, DEFAULT_PARAMS, params || {});
    var P = this.params;
    this.endYear = P.endYear;
    this.maxTicks = (P.endYear - START_YEAR + 1) * 12;
    this.trackingStart = monthNumber('2027-04');
    this.allStart = monthNumber('2028-01');
    this.wx = rng(mix(this.seed, 1));
    this.ticks = 0;
    this.totalOverrides = 0; this.totalAlerts = 0; this.totalFixes = 0; this.totalAnomalies = 0;
    this.keptPct = 0; this.tKept = 0; this.tExpected = 0;
    this.history = []; this.events = []; this.log = [];

    // load-weather
    this.weatherData = [];
    var wn = 0;
    for (var t = 0; t < this.maxTicks; t++) { var w = data.weather && data.weather[monthIso(t)]; this.weatherData.push(w || null); if (w) wn++; }
    this.weatherSource = wn ? 'weather.csv (' + wn + ' months, normals for the rest)' : 'approximate Pearson normals';

    // load-buildings
    var list = (buildings && buildings.length ? buildings : DEFAULT_BUILDINGS).slice(0, 12);
    this.buildings = list.map(function (d, i) {
      return {
        id: i, idx: i + 1, name: String(d.name), area: +d.area, factor: +d.factor, retune: d.retune,
        retuneTick: validMonth(d.retune) ? monthIndex(d.retune) : 1000000, pilot: !!d.pilot,
        gasAnnual: +d.gas || 0, elecAnnual: +d.elec || 0, rng: rng(mix(self.seed, 100 + i))
      };
    });
    if (!this.buildings.some(function (b) { return b.pilot; })) {
      this.buildings.slice().sort(function (a, b) { return a.retuneTick - b.retuneTick || a.id - b.id; })
        .slice(0, Math.min(2, this.buildings.length)).forEach(function (b) { b.pilot = true; });
    }
    this.setEnergyCoefficients();
    // load-measured-rates
    this.ratesSource = 'sliders';
    this.buildings.forEach(function (b) { b.myDrift = -1; b.myOverride = -1; });
    if (P.useMeasuredRates) {
      if (data.rates) {
        var n = 0;
        Object.keys(data.rates).forEach(function (name) {
          var b = self.buildings.filter(function (x) { return x.name === name; })[0], r = data.rates[name];
          if (b) { b.myDrift = r.drift; if (r.overrides != null) b.myOverride = overridesToRate(r.overrides); n++; }
        });
        this.ratesSource = 'measured-rates.csv for ' + n + ' buildings, sliders for the rest';
      } else this.ratesSource = 'sliders (measured-rates.csv not found)';
    }
    // place-buildings
    this.buildings.forEach(function (b, i) {
      b.cx = WORLD.xs[i % 4]; b.cy = WORLD.ys[Math.floor(i / 4)];
      b.hw = Math.max(3, Math.min(7, Math.round(Math.sqrt(b.area) / 20))); b.hh = Math.max(2, Math.round(b.hw * 0.6));
      b.retuned = false; b.target = 0; b.saving = 0;
      b.bHdd = []; b.bCdd = []; b.bGas = []; b.bElec = [];
      b.predCo2 = []; b.actCo2 = []; b.expCo2 = []; b.recent = []; b.records = [];
      b.gas = null; b.el = null; b.gasOk = false; b.elOk = false;
      b.keptM12 = null; b.keptM48 = null;
      b.lastGas = 0; b.lastGasPred = 0; b.lastElec = 0; b.lastElecPred = 0;
      b.tracked = false; b.fixing = false; b.fixTimer = 0; b.fixTotal = 0;
      b.overrides = 0; b.fixes = 0; b.alerts = 0;
      b.series = []; b.marks = [];
    });
    this.yearSwing = 1;
    this.setWeather();
    this.updateCampusNumbers();
    this.logLine('Setup: ' + this.buildings.length + ' buildings (' + this.buildings.filter(function (b) { return b.pilot; }).length + ' pilot). Weather: ' + this.weatherSource + '. Rates: ' + this.ratesSource + '.');
    if (this.energyScale !== 1) this.logLine('Placeholder energy use scaled by ' + prec(this.energyScale, 2) + ' so that a 16% saving in every building comes to about 250 t CO2e a year.');
  }
  var M = Model.prototype;

  M.logLine = function (s) { this.log.push({ t: this.ticks, text: s }); };
  M.dateNow = function () { return monthLabel(this.ticks); };

  // set-energy-coefficients: gas = g0 + g1 * HDD (m3), electricity = e0 + e1 * CDD (kWh)
  M.setEnergyCoefficients = function () {
    var ah = sum(HDD_N), ac = sum(CDD_N), bs = this.buildings;
    bs.forEach(function (b) {
      var k;
      if (b.gasAnnual > 0) { k = b.gasAnnual / (12 * 0.15 + 0.0028 * ah); b.g0 = 0.15 * k; b.g1 = 0.0028 * k; }
      else { b.g0 = b.area * b.factor * 0.15; b.g1 = b.area * b.factor * 0.0028; }
      if (b.elecAnnual > 0) { k = b.elecAnnual / (12 * 9 + 0.035 * ac); b.e0 = 9 * k; b.e1 = 0.035 * k; }
      else { b.e0 = b.area * b.factor * 9; b.e1 = b.area * b.factor * 0.035; }
    });
    this.energyScale = 1;
    // buildings without meter totals take the average intensity of those with them
    var realGas = bs.filter(function (b) { return b.gasAnnual > 0 && b.area * b.factor > 0; });
    if (realGas.length) {
      var rg = mean(realGas.map(function (b) { return b.gasAnnual / (b.area * b.factor * (12 * 0.15 + 0.0028 * ah)); }));
      bs.forEach(function (b) { if (b.gasAnnual <= 0) { b.g0 *= rg; b.g1 *= rg; } });
    }
    var realEl = bs.filter(function (b) { return b.elecAnnual > 0 && b.area * b.factor > 0; });
    if (realEl.length) {
      var re = mean(realEl.map(function (b) { return b.elecAnnual / (b.area * b.factor * (12 * 9 + 0.035 * ac)); }));
      bs.forEach(function (b) { if (b.elecAnnual <= 0) { b.e0 *= re; b.e1 *= re; } });
    }
    // until real meter totals are in buildings.csv, scale the placeholders to UTM's estimate
    if (this.params.scaleToUtm && !bs.some(function (b) { return b.gasAnnual > 0 || b.elecAnnual > 0; })) {
      var tRef = sum(bs.map(function (b) { return 0.16 * ((12 * b.g0 + b.g1 * ah) * EF_GAS / 1000 + (12 * b.e0 + b.e1 * ac) * 73 / 1000000); }));
      if (tRef > 0) {
        var sc = this.energyScale = 250 / tRef;
        bs.forEach(function (b) { b.g0 *= sc; b.g1 *= sc; b.e0 *= sc; b.e1 *= sc; });
      }
    }
  };

  M.setWeather = function () {
    var w = this.weatherData[this.ticks];
    if (w) { this.hdd = w[0]; this.cdd = w[1]; }
    else {
      var m = this.ticks % 12;
      this.hdd = Math.max(0, HDD_N[m] * this.yearSwing * (1 + this.wx.normal(0, 0.06)));
      this.cdd = Math.max(0, CDD_N[m] * (2 - this.yearSwing) * (1 + this.wx.normal(0, 0.10)));
    }
  };

  // go
  M.step = function () {
    if (this.ticks >= this.maxTicks) return false;
    this.events = [];
    if (this.ticks % 12 === 0) this.yearSwing = 1 + this.wx.normal(0, 0.08);
    this.setWeather();
    for (var i = 0; i < this.buildings.length; i++) this.runMonth(this.buildings[i]);
    this.updateCampusNumbers();
    var any = this.buildings.some(function (b) { return b.retuned && b.predCo2.length; });
    this.history.push({ t: this.ticks, x: START_YEAR + this.ticks / 12, kept: any ? this.keptPct : null, tKept: any ? this.tKept : null, tExpected: any ? this.tExpected : null,
      overrides: this.totalOverrides, alerts: this.totalAlerts, fixes: this.totalFixes, hdd: this.hdd, cdd: this.cdd });
    this.ticks++;
    if (this.ticks === this.maxTicks) this.finalSummary();
    return true;
  };
  M.runToEnd = function () { while (this.step()) {} return this; };

  M.runMonth = function (b) {
    var P = this.params, r = b.rng, gf = gridFactor(START_YEAR + Math.floor(this.ticks / 12));
    b.overrideNow = false; b.fixNow = false;
    if (!b.retuned && this.ticks === b.retuneTick) this.startRetune(b);
    var reporting = b.retuned && this.ticks > b.retuneTick;
    if (reporting) {
      b.saving *= 1 - this.driftInUse(b) / 100;
      this.occupantPressure(b);
    }
    // metered use this month (the re-tuning month itself gets half the saving)
    var s = reporting ? b.saving : b.retuned ? b.saving / 2 : 0;
    b.lastGas = (b.g0 + b.g1 * this.hdd) * (1 - s) * (1 + r.normal(0, 0.04));
    b.lastElec = (b.e0 + b.e1 * this.cdd) * (1 - s) * (1 + r.normal(0, 0.04));
    // a known one-off (meter fault, event, shutdown): kept on record, left out of the analysis
    var anomaly = r() < 0.005;
    if (anomaly) {
      var k = r.int(2) === 0 ? 1.3 + r() * 0.3 : 0.4 + r() * 0.3;
      if (r.int(2) === 0) b.lastGas *= k; else b.lastElec *= k;
      this.totalAnomalies++;
      b.marks.push({ t: this.ticks, type: 'anomaly' });
      this.logLine(this.dateNow() + '  ' + b.name + ': known anomaly, month excluded and documented');
    }
    var period = 'Baseline', pred = 0, act = 0;
    b.lastGasPred = 0; b.lastElecPred = 0;
    if (!b.retuned) {
      if (anomaly) period = 'Excluded';
      else { b.bHdd.push(this.hdd); b.bCdd.push(this.cdd); b.bGas.push(b.lastGas); b.bElec.push(b.lastElec); }
    } else if (!reporting) {
      period = 'Re-tuning month';
    } else {
      b.lastGasPred = b.gas.a + b.gas.b * this.hdd;
      b.lastElecPred = b.el.a + b.el.b * this.cdd;
      pred = b.lastGasPred * EF_GAS + b.lastElecPred * gf / 1000;
      act = b.lastGas * EF_GAS + b.lastElec * gf / 1000;
      if (anomaly) period = 'Excluded';
      else {
        period = 'After';
        b.predCo2.push(pred); b.actCo2.push(act); b.expCo2.push(b.target * pred);
        b.recent.push((pred - act) / pred);
        if (b.recent.length > 3) b.recent.shift();
      }
      this.checkWindows(b);
      this.facilitiesCheck(b);
    }
    b.series.push({ t: this.ticks, gas: b.lastGas, gasPred: b.lastGasPred, elec: b.lastElec, elecPred: b.lastElecPred, period: period });
    this.addRecord(b, period, gf, pred, act, anomaly);
  };

  M.startRetune = function (b) {
    b.retuned = true;
    b.target = this.params.expectedSaving / 100 * (0.7 + b.rng() * 0.6);
    b.saving = b.target;
    b.gas = fitLine(b.bHdd, b.bGas); b.gasOk = passesGate(b.gas);
    b.el = fitLine(b.bCdd, b.bElec); b.elOk = passesGate(b.el);
    b.marks.push({ t: this.ticks, type: 'retune' });
    this.events.push({ type: 'retune', b: b.id });
    this.logLine(this.dateNow() + '  ' + b.name + ' re-tuned' + (b.pilot ? ' (pilot)' : '') + '. Baseline from ' + b.gas.n + ' months. Gas vs HDD: R2 ' + prec(b.gas.r2, 2) + ', CV(RMSE) ' + prec(b.gas.cv, 1) + '%, ' + passWord(b.gasOk) +
      '. Electricity vs CDD: R2 ' + prec(b.el.r2, 2) + ', CV(RMSE) ' + prec(b.el.cv, 1) + '%, ' + passWord(b.elOk) + '.');
  };
  function passWord(ok) { return ok ? 'passes' : 'FAILS the gate'; }

  M.occupantPressure = function (b) {
    var weatherLoad = this.hdd / 600 + this.cdd / 100;   // about 1 in a cold or hot month
    var depth = b.saving / 0.16;                         // deeper savings mean tighter settings
    var p = this.overrideInUse(b) / 100 * weatherLoad * depth;
    if (this.params.consult) p *= 0.4;
    if (b.rng() < p) {
      b.saving *= 0.8;
      b.overrideNow = true; b.overrides++; this.totalOverrides++;
      b.marks.push({ t: this.ticks, type: 'override' });
      this.events.push({ type: 'override', b: b.id });
      this.logLine(this.dateNow() + '  ' + b.name + ': setting overridden after occupant complaints (' + (this.hdd >= this.cdd ? 'heating' : 'cooling') + ')');
    }
  };
  M.driftInUse = function (b) { return b.myDrift >= 0 ? b.myDrift : this.params.driftRate; };
  M.overrideInUse = function (b) { return b.myOverride >= 0 ? b.myOverride : this.params.overrideRate; };

  // Save on Energy checks the first 12 months; Bourassa et al. (2004) looked at years 2 to 4
  M.checkWindows = function (b) {
    var m = this.ticks - b.retuneTick;
    if (m === 12) b.keptM12 = windowKept(b);
    if (m === 48) b.keptM48 = windowKept(b);
  };
  function windowKept(b) {
    var n = Math.min(12, b.predCo2.length);
    if (n === 0) return null;
    var ex = sum(lastN(b.expCo2, n));
    if (ex <= 0) return null;
    return 100 * (sum(lastN(b.predCo2, n)) - sum(lastN(b.actCo2, n))) / ex;
  }

  M.facilitiesCheck = function (b) {
    var P = this.params;
    b.tracked = this.isTracked(b);
    if (b.fixing) {
      b.fixTimer--;
      if (b.fixTimer <= 0) {
        b.saving = b.target; b.fixing = false; b.recent = [];
        b.fixNow = true; b.fixes++; this.totalFixes++;
        b.marks.push({ t: this.ticks, type: 'fixed' });
        this.events.push({ type: 'fixed', b: b.id });
        this.logLine(this.dateNow() + '  ' + b.name + ': Facilities restored the re-tuned settings');
      }
      return;
    }
    if (b.tracked && b.recent.length === 3 && mean(b.recent) < b.target * P.alertLevel / 100) {
      b.fixing = true; b.fixTimer = P.responseTime; b.fixTotal = P.responseTime;
      b.alerts++; this.totalAlerts++;
      b.marks.push({ t: this.ticks, type: 'alert' });
      this.events.push({ type: 'alert', b: b.id });
      this.logLine(this.dateNow() + '  ' + b.name + ': tracker alert, measured saving ' + prec(100 * mean(b.recent), 1) + '% against ' + prec(100 * b.target, 1) + '% expected. Facilities notified');
    }
  };

  // Which buildings the tracker covers: pilots from April 2027, built to extend to all 12
  M.isTracked = function (b) {
    var tr = this.params.tracking;
    if (!(b.retuned && b.gasOk && b.elOk)) return false;
    if (this.ticks < this.trackingStart || tr === 'no tracking') return false;
    if (tr === 'pilot buildings only') return b.pilot;
    if (tr === 'pilots, then all from 2028') return b.pilot || this.ticks >= this.allStart;
    return true;
  };

  // ---- results -------------------------------------------------------------------------
  M.updateCampusNumbers = function () {
    var expected = 0, delivered = 0, tNow = 0, tExp = 0, any = false;
    this.buildings.forEach(function (b) {
      if (!b.retuned || !b.predCo2.length) return;
      any = true;
      var n = Math.min(12, b.predCo2.length), p = sum(lastN(b.predCo2, n)), a = sum(lastN(b.actCo2, n)), ex = sum(lastN(b.expCo2, n));
      expected += ex; delivered += p - a;
      tNow += (p - a) * 12 / n / 1000; tExp += ex * 12 / n / 1000;
    });
    this.keptPct = any && expected > 0 ? 100 * delivered / expected : 0;
    this.tKept = any ? tNow : 0;
    this.tExpected = any ? tExp : 0;
  };
  function meanOf(bs, k) { var v = bs.map(function (b) { return b[k]; }).filter(function (x) { return typeof x === 'number'; }); return v.length ? prec(mean(v), 1) : null; }
  M.keptYear1 = function () { return meanOf(this.buildings, 'keptM12'); };
  M.keptYear4 = function () { return meanOf(this.buildings, 'keptM48'); };
  M.retunedCount = function () { return this.buildings.filter(function (b) { return b.retuned; }).length; };
  M.trackedCount = function () { return this.buildings.filter(function (b) { return b.tracked; }).length; };
  M.gateCount = function () { return this.buildings.filter(function (b) { return b.retuned && b.gasOk && b.elOk; }).length; };
  M.dateLabel = function () { return monthLabel(this.ticks === 0 ? 0 : this.ticks - 1); }; // the month just simulated
  M.status = function (b) {
    if (!b.retuned) return 'waiting';
    var r = b.saving / b.target;
    return r >= 0.8 ? 'good' : r >= 0.5 ? 'warning' : 'critical';
  };
  M.measured = function (b) { return b.recent.length ? mean(b.recent) : null; };
  M.focusStatus = function (b) {
    if (!b) return '-';
    if (!b.retuned) return 'not re-tuned yet (' + (b.retuneTick >= 1000000 ? 'no date set' : 'planned for ' + monthLabel(b.retuneTick)) + ')';
    if (b.fixing) return 'tracker alert: Facilities is fixing it';
    if (!b.recent.length) return 're-tuned, waiting for data';
    return prec(100 * mean(b.recent), 1) + '% saved over the last 3 months (expected ' + prec(100 * b.target, 1) + '%), ' + (b.tracked ? 'tracked' : 'not tracked') + ', ' + b.overrides + ' overrides, ' + b.fixes + ' fixes';
  };
  M.finalSummary = function () {
    var P = this.params, y1 = this.keptYear1(), y4 = this.keptYear4();
    this.logLine('----');
    this.logLine('End of ' + this.endYear + '. Tracking: ' + P.tracking + '. Consult occupants: ' + P.consult + '.');
    this.logLine('Last 12 months: ' + prec(this.keptPct, 1) + '% of expected savings kept, ' + Math.round(this.tKept) + ' t CO2e a year saved (expected ' + Math.round(this.tExpected) + ').');
    this.logLine('Average kept in year 1: ' + (y1 == null ? '-' : y1) + '%. In year 4: ' + (y4 == null ? '-' : y4) + '%.');
    this.logLine('Overrides ' + this.totalOverrides + ', tracker alerts ' + this.totalAlerts + ', fixes ' + this.totalFixes + ', documented anomalies ' + this.totalAnomalies + '.');
  };

  // ---- export, same layout as the monthly tracker ---------------------------------------------
  M.addRecord = function (b, period, gf, pred, act, anomaly) {
    var after = period === 'After', ev = '';
    if (b.overrideNow) ev = 'Override';
    if (b.fixNow) ev = b.overrideNow ? 'Override + Facilities fix' : 'Facilities fix';
    if (anomaly) ev = 'Anomaly (exclude)';
    var gb = b.lastGasPred, eb = b.lastElecPred;
    b.records.push([b.name, b.pilot ? 'yes' : 'no', monthIso(this.ticks), Math.round(b.lastGas), Math.round(b.lastElec), ev,
      anomaly ? 'known one-off (meter fault, event or shutdown)' : '', prec(this.hdd, 1), prec(this.cdd, 1), period,
      after ? Math.round(gb) : '', after ? Math.round(gb - b.lastGas) : '', after ? Math.round(eb) : '', after ? Math.round(eb - b.lastElec) : '',
      after ? gf : '', after ? Math.round(pred) : '', after ? Math.round(pred - act) : '', after ? prec(100 * (pred - act) / pred, 2) : '',
      after ? Math.round(b.target * pred) : '', after ? this.ticks - b.retuneTick : '']);
  };
  function csvLine(items) { return items.map(function (x) { var s = String(x); return s.indexOf(',') >= 0 ? '"' + s + '"' : s; }).join(','); }
  M.exportTracker = function () {
    var out = 'building,pilot,month,gas_m3,elec_kwh,event,notes,hdd,cdd,period,gas_baseline_m3,gas_saved_m3,elec_baseline_kwh,elec_saved_kwh,grid_g_co2e_per_kwh,baseline_co2e_kg,co2e_saved_kg,saving_pct,expected_saving_kg,months_since_retuning\n';
    this.buildings.forEach(function (b) { b.records.forEach(function (r) { out += csvLine(r) + '\n'; }); });
    var base = 'building,pilot,retune_month,fuel,driver,months,slope,intercept,rsq,cv_rmse_pct,passes_gate\n';
    this.buildings.filter(function (b) { return b.retuned; }).forEach(function (b) {
      var p = b.pilot ? 'yes' : 'no', m = monthIso(b.retuneTick);
      base += csvLine([b.name, p, m, 'gas_m3', 'HDD', b.gas.n, prec(b.gas.b, 4), prec(b.gas.a, 2), prec(b.gas.r2, 3), prec(b.gas.cv, 2), b.gasOk ? 'yes' : 'no']) + '\n';
      base += csvLine([b.name, p, m, 'electricity_kwh', 'CDD', b.el.n, prec(b.el.b, 4), prec(b.el.a, 2), prec(b.el.r2, 3), prec(b.el.cv, 2), b.elOk ? 'yes' : 'no']) + '\n';
    });
    return { output: out, baselines: base };
  };

  // ---- scenario lab: the BehaviorSpace experiment "Tracking scenarios" -------------------------
  function quantile(sorted, q) {
    if (!sorted.length) return null;
    var pos = (sorted.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
  }
  function runScenarios(buildings, params, seeds, data) {
    var out = [];
    TRACKING.forEach(function (tr) {
      [false, true].forEach(function (con) {
        var p = Object.assign({}, params, { tracking: tr, consult: con });
        var R = { kept: [], tKept: [], tExp: [], y1: [], y4: [], ov: [], al: [], fx: [] }, byMonth = [];
        seeds.forEach(function (seed) {
          var m = new Model(buildings, p, seed, data).runToEnd();
          m.history.forEach(function (h) { if (h.kept != null) (byMonth[h.t] = byMonth[h.t] || []).push(h.kept); });
          R.kept.push(m.keptPct); R.tKept.push(m.tKept); R.tExp.push(m.tExpected);
          var y1 = m.keptYear1(), y4 = m.keptYear4(); if (y1 != null) R.y1.push(y1); if (y4 != null) R.y4.push(y4);
          R.ov.push(m.totalOverrides); R.al.push(m.totalAlerts); R.fx.push(m.totalFixes);
        });
        var sorted = R.kept.slice().sort(function (a, b) { return a - b; });
        out.push({ tracking: tr, consult: con, runs: seeds.length,
          kept: mean(R.kept), p10: quantile(sorted, 0.1), p90: quantile(sorted, 0.9), min: sorted[0], max: sorted[sorted.length - 1],
          tKept: mean(R.tKept), tExpected: mean(R.tExp), year1: R.y1.length ? mean(R.y1) : null, year4: R.y4.length ? mean(R.y4) : null,
          overrides: mean(R.ov), alerts: mean(R.al), fixes: mean(R.fx),
          curve: byMonth.map(function (v, t) { return v && v.length ? { x: START_YEAR + t / 12, y: mean(v) } : null; }).filter(Boolean) });
      });
    });
    return out;
  }

  var api = {
    Model: Model, runScenarios: runScenarios, TRACKING: TRACKING,
    DEFAULT_BUILDINGS: DEFAULT_BUILDINGS, DEFAULT_PARAMS: DEFAULT_PARAMS, WORLD: WORLD,
    HDD_N: HDD_N, CDD_N: CDD_N, MONTHS: MONTHS, START_YEAR: START_YEAR, EF_GAS: EF_GAS,
    rng: rng, mix: mix, mean: mean, prec: prec, monthLabel: monthLabel, monthIso: monthIso, parseMonth: parseMonth, validMonth: validMonth,
    monthIndex: monthIndex, fitLine: fitLine, gridFactor: gridFactor,
    parseBuildings: parseBuildings, parseWeather: parseWeather, parseRates: parseRates, buildingsCsv: buildingsCsv
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SavingsModel = api;
})(this);
