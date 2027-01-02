// BaZi chart, colour and outfit logic. No DOM and no text: app.js draws the page and
// zh-CN.json holds every word. Elements are numbers everywhere:
//   0 wood, 1 fire, 2 earth, 3 metal, 4 water.
// In that order each element feeds the next one and controls the one after it.
(function (root) {
'use strict';

const CAL = root.BAZI_CALENDAR || require('./calendar-data.js');
const MIN = 60000, DAY = 86400000;
const mod = (n, m) => ((n % m) + m) % m;
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const sum = a => a.reduce((x, y) => x + y, 0);

// ---------- dates ----------

const dayNumber = iso => Math.round(Date.parse(iso + 'T00:00:00Z') / DAY);
const isoOf = n => new Date(n * DAY).toISOString().slice(0, 10);
const FIRST_LUNAR = 1900, LAST_LUNAR = 2100;

function lunarMonths(year) {
  const [, leap, lengths] = CAL.lunar[year];
  return [...lengths].map((c, i) => ({
    month: leap && i >= leap ? i : i + 1,
    leap: leap > 0 && i === leap,
    days: c === '1' ? 30 : 29,
  }));
}

function lunarNewYear(year) {
  const mmdd = CAL.lunar[year][0];
  return Date.UTC(year, Math.floor(mmdd / 100) - 1, mmdd % 100) / DAY;
}

function lunarToSolar(year, month, day, leap) {
  if (!CAL.lunar[year]) return null;
  let n = lunarNewYear(year);
  for (const m of lunarMonths(year)) {
    if (m.month === month && m.leap === !!leap) return day >= 1 && day <= m.days ? isoOf(n + day - 1) : null;
    n += m.days;
  }
  return null;
}

function solarToLunar(iso) {
  const n = dayNumber(iso);
  let year = +iso.slice(0, 4);
  if (!CAL.lunar[year] || n < lunarNewYear(year)) year--;
  if (!CAL.lunar[year]) return null;
  let left = n - lunarNewYear(year);
  for (const m of lunarMonths(year)) {
    if (left < m.days) return { year, month: m.month, leap: m.leap, day: left + 1 };
    left -= m.days;
  }
  return null;
}

// Minutes east of UTC on this instant. The browser's time zone data knows past daylight saving.
const formats = {};
function zoneOffset(zone, utc) {
  const f = formats[zone] || (formats[zone] = new Intl.DateTimeFormat('en-US', {
    timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric',
    hour: 'numeric', minute: 'numeric', second: 'numeric',
  }));
  const p = {};
  for (const x of f.formatToParts(utc)) p[x.type] = +x.value;
  return Math.round((Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(utc / 1000) * 1000) / MIN);
}

function wallToUtc(wall, zone) {
  let utc = wall - zoneOffset(zone, wall) * MIN;
  return wall - zoneOffset(zone, utc) * MIN;
}

function standardOffset(zone, year) {
  return Math.min(zoneOffset(zone, Date.UTC(year, 0, 1)), zoneOffset(zone, Date.UTC(year, 6, 1)));
}

// Minutes that a sundial is ahead of the mean sun. Good to about half a minute.
function equationOfTime(utc) {
  const d = new Date(utc);
  const n = (utc - Date.UTC(d.getUTCFullYear(), 0, 1)) / DAY + 1;
  const b = 2 * Math.PI * (n - 81) / 364;
  return 9.87 * Math.sin(2 * b) - 7.53 * Math.cos(b) - 1.5 * Math.sin(b);
}

// ---------- pillars ----------

const stemElement = s => s >> 1;
const BRANCH_ELEMENT = [4, 2, 0, 0, 2, 1, 1, 2, 3, 3, 2, 4];
// Stems inside each branch, main one first, with their share.
const HIDDEN = [
  [[9, 1]], [[5, .6], [9, .25], [7, .15]], [[0, .6], [2, .25], [4, .15]], [[1, 1]],
  [[4, .6], [1, .25], [9, .15]], [[2, .6], [6, .25], [4, .15]], [[3, .7], [5, .3]], [[5, .6], [3, .25], [1, .15]],
  [[6, .6], [8, .25], [4, .15]], [[7, 1]], [[4, .6], [7, .25], [3, .15]], [[8, .7], [0, .3]],
];

function monthStart(year, month) {
  const code = CAL.terms[year].slice(month * 3, month * 3 + 3);
  return Date.UTC(year, month, 1) + parseInt(code, 36) * MIN;
}

const pillar = index => ({ stem: mod(index, 10), branch: mod(index, 12) });
const DAY_ZERO = dayNumber('1984-01-31'); // a Jia-Zi day
const dayPillar = iso => pillar(dayNumber(iso) - DAY_ZERO);

function yearMonthPillars(utc) {
  const d = new Date(utc);
  let y = d.getUTCFullYear(), m = d.getUTCMonth();
  if (utc < monthStart(y, m)) { m--; if (m < 0) { m = 11; y--; } }
  const year = pillar((m >= 1 ? y : y - 1) - 1984);
  const branch = (m + 1) % 12, order = mod(branch - 2, 12);
  return { year, month: { stem: (year.stem % 5 * 2 + 2 + order) % 10, branch } };
}

// birth: { date: 'YYYY-MM-DD', time: 'HH:MM' or null, zone, lon, solarTime, dayStartsAt23 }
function buildChart(birth) {
  const known = !!birth.time;
  const [h, min] = (birth.time || '12:00').split(':').map(Number);
  const wall = dayNumber(birth.date) * DAY + (h * 60 + min) * MIN;
  const year = +birth.date.slice(0, 4);
  const utc = wallToUtc(wall, birth.zone);
  const standard = utc + standardOffset(birth.zone, year) * MIN;
  const sun = utc + (birth.lon * 4 + equationOfTime(utc)) * MIN;
  const local = known && birth.solarTime ? sun : standard;
  const hour = new Date(local).getUTCHours();
  const late = known && hour === 23;

  const { year: yp, month: mp } = yearMonthPillars(utc);
  const n = Math.floor(local / DAY) - DAY_ZERO;
  const dp = pillar(n + (late && birth.dayStartsAt23 ? 1 : 0));
  let hp = null;
  if (known) {
    const branch = Math.floor((hour + 1) / 2) % 12;
    hp = { stem: (mod(n + (late ? 1 : 0), 10) % 5 * 2 + branch) % 10, branch };
  }

  let monthUnsure = false;
  if (!known) {
    const noon = 12 * 60 * MIN;
    const a = yearMonthPillars(utc - noon).month, b = yearMonthPillars(utc + noon).month;
    monthUnsure = a.branch !== b.branch;
  }
  return {
    pillars: [yp, mp, dp, hp], late, monthUnsure,
    clock: { wall, dst: Math.round((wall - standard) / MIN), sun, used: local },
    ...readElements([yp, mp, dp, hp]),
  };
}

// ---------- which elements suit this chart ----------

const STEM_WEIGHT = [.8, 1.2, 1, 1];
const BRANCH_WEIGHT = [1, 3, 1.4, 1.2]; // the birth month counts most

function readElements(pillars) {
  const raw = [0, 0, 0, 0, 0];
  pillars.forEach((p, i) => {
    if (!p) return;
    raw[stemElement(p.stem)] += STEM_WEIGHT[i];
    for (const [s, w] of HIDDEN[p.branch]) raw[stemElement(s)] += BRANCH_WEIGHT[i] * w;
  });
  const total = sum(raw), share = raw.map(x => x / total);
  const me = stemElement(pillars[2].stem);
  const rel = e => mod(e - me, 5); // 0 same, 1 I feed it, 2 I control it, 3 it controls me, 4 it feeds me
  const support = share[me] + share[mod(me - 1, 5)];
  const degree = clamp((support - .45) / .22, -1, 1);
  const strength = degree > .2 ? 'strong' : degree < -.2 ? 'weak' : 'balanced';
  const WEAK = [.8, -.5, -.6, -.8, 1], STRONG = [-.8, .9, .8, .7, -.9];

  const branch = pillars[1].branch;
  const season = [11, 0, 1].includes(branch) ? 'winter' : [5, 6, 7].includes(branch) ? 'summer' : null;
  const fav = share.map((s, e) => {
    let f = (degree < 0 ? WEAK : STRONG)[rel(e)] * Math.sqrt(Math.abs(degree));
    f += clamp((.2 - s) / .2, -1, 1) * .5;
    if (season === 'winter') f += e === 1 ? .5 : e === 4 ? -.25 : 0;
    if (season === 'summer') f += e === 4 ? .5 : e === 1 ? -.25 : 0;
    return f;
  });
  const top = Math.max(...fav.map(Math.abs));
  const norm = fav.map(f => f / top);
  const order = [0, 1, 2, 3, 4].sort((a, b) => norm[b] - norm[a]);
  return { me, share, support, strength, season, fav: norm, good: order.slice(0, 2), bad: order[4], order };
}

// ---------- the colours of one day ----------

const SCENES = {
  daily: [.3, .1, .5, .4, .3], work: [.1, 0, .5, .8, .7], date: [.4, .7, .2, .2, .3], creative: [.7, .8, .1, .2, .4],
};

// How much wearing element c turns up (+) or down (-) the day's element d.
const effect = (c, d) => [1, .6, -.6, -.2, -.5][mod(d - c, 5)];

function scoreDay(chart, iso, scene, learned) {
  const p = dayPillar(iso);
  const dayParts = [[stemElement(p.stem), .45], [BRANCH_ELEMENT[p.branch], .55]];
  // Scaled so that every day has the same say, whatever the chart.
  const flow = [0, 1, 2, 3, 4].map(c => sum(dayParts.map(([d, w]) => w * effect(c, d) * chart.fav[d])));
  const mean = sum(flow) / 5, top = Math.max(...flow.map(x => Math.abs(x - mean))) || 1;
  const parts = flow.map((x, c) => ({
    chart: chart.fav[c] * .8, day: (x - mean) / top * .65,
    scene: (SCENES[scene][c] - .35) * .4, log: (learned ? learned[c] : 0) * .5,
  }));
  const raw = parts.map(x => x.chart + x.day + x.scene + x.log);
  const score = raw.map(x => Math.round(clamp(50 + x * 26, 4, 98)));
  const order = [0, 1, 2, 3, 4].sort((a, b) => raw[b] - raw[a]);
  return { iso, pillar: p, dayElements: dayParts.map(x => x[0]), parts, raw, score, order };
}

// What past ratings say about each element: -1 to 1, close to 0 until there are many.
function learnFrom(log) {
  const total = [0, 0, 0, 0, 0], count = [0, 0, 0, 0, 0];
  for (const entry of Object.values(log)) {
    if (typeof entry.rating !== 'number') continue;
    for (const piece of entry.pieces) {
      const w = AREA[piece.cat];
      total[piece.el] += w * entry.rating;
      count[piece.el] += w;
    }
  }
  return total.map((t, e) => t / (count[e] + 3));
}

// ---------- colour ----------

function hexToLch(hex) {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
  const l = Math.cbrt(.4122214708 * r + .5363325363 * g + .0514459929 * b);
  const m = Math.cbrt(.2119034982 * r + .6806995451 * g + .1073969566 * b);
  const s = Math.cbrt(.0883024619 * r + .2817188376 * g + .6299787005 * b);
  const L = .2104542553 * l + .793617785 * m - .0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + .4505937099 * s;
  const B = .0259040371 * l + .7825956 * m - .8086757660 * s;
  return { L, A, B, C: Math.hypot(A, B), H: mod(Math.atan2(B, A) * 180 / Math.PI, 360) };
}

// Traditional groups: green; red, orange, pink, purple; yellow, beige, brown; white, pale grey; blue, black, dark grey.
function elementOf(hex) {
  const { L, C, H } = hexToLch(hex);
  if (L < .28 && C < .05) return 4;
  if (C < .022) return L > .7 ? 3 : 4;
  const warm = H >= 55 && H < 112;
  if (L > .93 && C < .035) return 3;
  if (warm) return C > .13 && H < 62 && L > .5 ? 1 : 2;
  if (H >= 112 && H < 200) return 0;
  if (H >= 200 && H < 292) return 4;
  return H >= 42 && H < 55 && (C < .1 || L < .52) ? 2 : 1;
}

// [key, hex] for each element; the names are in zh-CN.json.
const SHADES = [
  [['pine', '#2f5d46'], ['bamboo', '#6f9a5f'], ['olive', '#666b35'], ['sage', '#a5b99d'], ['teal', '#2c7a70']],
  [['terracotta', '#b9543c'], ['wine', '#6e2233'], ['cinnabar', '#c63d2f'], ['rose', '#d9929a'], ['plum', '#6b4472']],
  [['sand', '#cdb58c'], ['khaki', '#a68c5f'], ['oat', '#dfd0b4'], ['camel', '#b88a4e'], ['coffee', '#5d4331']],
  [['offwhite', '#f3efe6'], ['coolwhite', '#f6f8fa'], ['silver', '#bcc2c9'], ['pearl', '#dcdfe2']],
  [['ink', '#1f3050'], ['mist', '#8ba7bf'], ['deepsea', '#3c5669'], ['black', '#1c1c20'], ['charcoal', '#46494e'], ['denim', '#41658f']],
];
SHADES.forEach((list, el) => list.forEach((s, i) => { list[i] = { key: s[0], hex: s[1], el }; }));
const ALL_SHADES = SHADES.flat();

function distance(a, b) {
  const x = hexToLch(a), y = hexToLch(b);
  return Math.hypot(x.L - y.L, x.A - y.A, x.B - y.B);
}

function nearestShade(hex, el) {
  const list = el === undefined ? ALL_SHADES : SHADES[el];
  return list.reduce((best, s) => distance(hex, s.hex) < distance(hex, best.hex) ? s : best);
}

// The main colour of a picture's centre. data: RGBA bytes.
function mainColor(data, width, height) {
  const bins = new Map();
  const x0 = Math.floor(width * .25), x1 = Math.ceil(width * .75);
  const y0 = Math.floor(height * .25), y1 = Math.ceil(height * .75);
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const i = (y * width + x) * 4;
    if (data[i + 3] < 128) continue;
    const key = (data[i] >> 5) << 6 | (data[i + 1] >> 5) << 3 | data[i + 2] >> 5;
    const bin = bins.get(key) || [0, 0, 0, 0];
    bin[0]++; bin[1] += data[i]; bin[2] += data[i + 1]; bin[3] += data[i + 2];
    bins.set(key, bin);
  }
  let best = null;
  for (const bin of bins.values()) if (!best || bin[0] > best[0]) best = bin;
  if (!best) return '#888888';
  return '#' + best.slice(1).map(v => Math.round(v / best[0]).toString(16).padStart(2, '0')).join('');
}

// ---------- outfits ----------

const AREA = { outer: .32, top: .3, bottom: .22, dress: .52, shoes: .08, bag: .08 };
const WEATHER = { hot: 0, mild: 1, cold: 2 };

// Colours to suggest for a piece that the person has not added to the wardrobe.
const IDEAS = {
  outer: ['ink', 'black', 'charcoal', 'camel', 'oat', 'olive', 'pine', 'wine', 'silver', 'deepsea', 'terracotta', 'offwhite'],
  top: ['offwhite', 'coolwhite', 'mist', 'ink', 'black', 'sage', 'bamboo', 'pine', 'terracotta', 'rose', 'wine', 'oat', 'camel', 'silver', 'denim', 'cinnabar'],
  bottom: ['denim', 'ink', 'black', 'charcoal', 'khaki', 'sand', 'oat', 'olive', 'offwhite', 'coffee', 'silver', 'pine', 'wine'],
  shoes: ['black', 'coffee', 'offwhite', 'camel', 'ink', 'wine', 'olive', 'silver'],
  bag: ['black', 'camel', 'coffee', 'wine', 'pine', 'mist', 'cinnabar', 'offwhite', 'silver', 'olive', 'ink'],
};

function ideasFor(cat, warmth) {
  return IDEAS[cat].map(key => {
    const s = ALL_SHADES.find(x => x.key === key);
    return { id: 'idea-' + cat + '-' + key, idea: true, cat, hex: s.hex, el: s.el, warmth };
  });
}

function harmony(pieces) {
  let score = 0;
  const colors = pieces.filter(p => p.cat !== 'shoes').map(p => hexToLch(p.hex)).filter(c => c.C > .045 && c.L > .3);
  for (let i = 0; i < colors.length; i++) for (let j = i + 1; j < colors.length; j++) {
    const gap = Math.abs(mod(colors[i].H - colors[j].H + 180, 360) - 180);
    const loud = Math.min(1, (colors[i].C + colors[j].C) / .2);
    if (gap > 45) score -= (gap > 150 ? .06 : .14) * loud;
  }
  const big = pieces.filter(p => AREA[p.cat] > .2).map(p => hexToLch(p.hex).L);
  if (big.length > 1 && Math.max(...big) - Math.min(...big) < .12) score -= .1; // all one depth looks flat
  return score;
}

// A small fixed wobble per day and item, so that equal choices do not repeat every day.
function wobble(text) {
  let h = 2166136261;
  for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return ((h >>> 8) % 1000) / 1000 - .5;
}

/** Outfits for one day, best first. recent: Map of item id to days since it was last worn. */
function outfits({ items, day, scene, weather, recent = new Map() }) {
  const spread = Math.max(...day.raw.map(Math.abs)) || 1;
  const value = item => {
    let v = day.raw[item.el] / spread + wobble(day.iso + item.id) * .3;
    if (item.idea) {
      // Quiet shoes, and a bag in the second colour.
      const c = hexToLch(item.hex);
      if (item.cat === 'shoes' && (c.C < .05 || item.el === 2)) v += .9;
      if (item.cat === 'bag' && item.el === day.order[1]) v += 1;
    } else {
      v += .35; // the person's own clothes win over an idea
      v -= Math.abs((item.warmth ?? 1) - WEATHER[weather]) * .3;
      if (item.scenes && item.scenes.length && !item.scenes.includes(scene)) v -= .5;
      if (recent.has(item.id) && recent.get(item.id) < 4) v -= .45 - recent.get(item.id) * .1;
    }
    return v;
  };
  const choices = {};
  for (const cat of ['outer', 'top', 'bottom', 'dress', 'shoes', 'bag']) {
    const own = items.filter(i => i.cat === cat);
    choices[cat] = (own.length || cat === 'dress' ? own : ideasFor(cat, WEATHER[weather]))
      .map(item => ({ item, v: value(item) })).sort((a, b) => b.v - a.v);
  }
  const shapes = [['top', 'bottom', 'shoes', 'bag']];
  if (choices.dress.length) shapes.push(['dress', 'shoes', 'bag']);
  if (weather !== 'hot') shapes.forEach(s => s.unshift('outer'));

  const all = [];
  for (const shape of shapes) {
    const walk = (i, pieces, v) => {
      if (i === shape.length) {
        const have = new Set(pieces.filter(p => AREA[p.cat] > .2).map(p => p.el));
        const both = have.has(day.order[0]) && have.size > 1 ? .12 : 0;
        all.push({ pieces, v: v + harmony(pieces) + both });
        return;
      }
      const cat = shape[i];
      for (const c of choices[cat].slice(0, 6)) walk(i + 1, [...pieces, c.item], v + c.v * AREA[cat]);
    };
    walk(0, [], 0);
  }
  all.sort((a, b) => b.v - a.v);
  // Take the best look, then keep adding the best one that repeats few large pieces.
  const large = o => o.pieces.filter(p => AREA[p.cat] > .2).map(p => p.id);
  const pool = all.slice(0, 1500).map(o => ({ ...o, ids: large(o), shared: 0 }));
  const looks = [];
  while (looks.length < 12 && pool.length) {
    let at = 0;
    pool.forEach((o, i) => { if (o.v - o.shared * .3 > pool[at].v - pool[at].shared * .3) at = i; });
    const [next] = pool.splice(at, 1);
    looks.push(next.pieces);
    for (let i = pool.length - 1; i >= 0; i--) {
      const same = pool[i].ids.filter(id => next.ids.includes(id)).length / next.ids.length;
      if (same === 1) pool.splice(i, 1);
      else pool[i].shared = Math.max(pool[i].shared, same);
    }
  }
  return { looks, choices: Object.fromEntries(Object.entries(choices).map(([k, l]) => [k, l.map(c => c.item)])) };
}

const api = {
  FIRST_LUNAR, LAST_LUNAR, SCENES, SHADES, AREA, WEATHER,
  dayNumber, isoOf, lunarMonths, lunarToSolar, solarToLunar, zoneOffset,
  dayPillar, stemElement, branchElement: b => BRANCH_ELEMENT[b],
  buildChart, scoreDay, learnFrom, elementOf, nearestShade, mainColor, hexToLch, outfits,
};
root.Bazi = api;
if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
