// Page logic. Every visible word comes from zh-CN.json (T). Data stays in this browser.
(async function () {
'use strict';

const VERSION = '2';
const B = window.Bazi, { garmentIcon, flatLay } = window.Garments;
const app = document.getElementById('app'), sheet = document.getElementById('sheet'), toastBox = document.getElementById('toast');
const T = await (await fetch('zh-CN.json?v=' + VERSION)).json();
document.title = T.app;
document.querySelector('meta[name="apple-mobile-web-app-title"]').content = T.app;

const fill = (text, vars) => text.replace(/\{(\w+)\}/g, (_, k) => vars[k]);
const esc = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const pad = n => String(n).padStart(2, '0');

const CLASS = ['wood', 'fire', 'earth', 'metal', 'water'];
const CATS = ['outer', 'top', 'bottom', 'dress', 'shoes', 'bag'];
const SCENES = Object.keys(B.SCENES), WEATHER = Object.keys(B.WEATHER);
const SH = 'Asia/Shanghai';
const PLACES = {
  china: { beijing: [SH, 116.41], shanghai: [SH, 121.47], guangzhou: [SH, 113.26], shenzhen: [SH, 114.06], tianjin: [SH, 117.2], chongqing: [SH, 106.55], chengdu: [SH, 104.07], wuhan: [SH, 114.31], xian: [SH, 108.94], nanjing: [SH, 118.8], hangzhou: [SH, 120.16], suzhou: [SH, 120.58], ningbo: [SH, 121.55], wenzhou: [SH, 120.7], shenyang: [SH, 123.43], dalian: [SH, 121.61], changchun: [SH, 125.32], harbin: [SH, 126.64], qingdao: [SH, 120.38], jinan: [SH, 117.12], zhengzhou: [SH, 113.63], changsha: [SH, 112.94], nanchang: [SH, 115.86], fuzhou: [SH, 119.3], xiamen: [SH, 118.09], hefei: [SH, 117.23], kunming: [SH, 102.83], guiyang: [SH, 106.63], nanning: [SH, 108.37], haikou: [SH, 110.2], taiyuan: [SH, 112.55], shijiazhuang: [SH, 114.51], hohhot: [SH, 111.75], lanzhou: [SH, 103.83], xining: [SH, 101.78], yinchuan: [SH, 106.23], urumqi: [SH, 87.62], lhasa: [SH, 91.11], hongkong: ['Asia/Hong_Kong', 114.17], macau: ['Asia/Macau', 113.54], taipei: ['Asia/Taipei', 121.57] },
  asia: { singapore: ['Asia/Singapore', 103.82], kualalumpur: ['Asia/Kuala_Lumpur', 101.69], tokyo: ['Asia/Tokyo', 139.69], seoul: ['Asia/Seoul', 126.98], bangkok: ['Asia/Bangkok', 100.5] },
  america: { toronto: ['America/Toronto', -79.38], vancouver: ['America/Vancouver', -123.12], montreal: ['America/Toronto', -73.57], ottawa: ['America/Toronto', -75.7], calgary: ['America/Edmonton', -114.07], edmonton: ['America/Edmonton', -113.49], newyork: ['America/New_York', -74.01], boston: ['America/New_York', -71.06], chicago: ['America/Chicago', -87.63], houston: ['America/Chicago', -95.37], losangeles: ['America/Los_Angeles', -118.24], sanfrancisco: ['America/Los_Angeles', -122.42], seattle: ['America/Los_Angeles', -122.33] },
  elsewhere: { london: ['Europe/London', -.13], paris: ['Europe/Paris', 2.35], berlin: ['Europe/Berlin', 13.4], sydney: ['Australia/Sydney', 151.21], melbourne: ['Australia/Melbourne', 144.96], auckland: ['Pacific/Auckland', 174.76] },
};
const PLACE = Object.assign({}, ...Object.values(PLACES));
// One-tap clothes: [name key, category, shade, warmth].
const BASICS = [
  ['whiteTee', 'top', 'coolwhite', 0], ['whiteShirt', 'top', 'offwhite', 1], ['blackTee', 'top', 'black', 0], ['greyKnit', 'top', 'silver', 2], ['navyKnit', 'top', 'ink', 2],
  ['jeans', 'bottom', 'denim', 1], ['blackPants', 'bottom', 'black', 1], ['khakis', 'bottom', 'khaki', 1],
  ['blackCoat', 'outer', 'black', 2], ['camelCoat', 'outer', 'camel', 2], ['navyBlazer', 'outer', 'ink', 1],
  ['whiteShoes', 'shoes', 'coolwhite', 1], ['blackShoes', 'shoes', 'black', 1],
];
const shadeHex = key => B.SHADES.flat().find(s => s.key === key).hex;

// ---------- saved data ----------

const KEY = 'bazi-wardrobe-1';
const empty = () => ({ v: 1, birth: null, scene: 'daily', weather: null, items: [], log: {} });
const isDate = s => /^\d{4}-\d\d-\d\d$/.test(s) && !isNaN(Date.parse(s)) && B.isoOf(B.dayNumber(s)) === s;
const isHex = s => /^#[0-9a-f]{6}$/i.test(s);
const isEl = n => Number.isInteger(n) && n >= 0 && n < 5;
const isZone = z => { try { new Intl.DateTimeFormat('en', { timeZone: z }); return typeof z === 'string' && !!z; } catch { return false; } };

// Keeps only what this app understands. Used for the saved data and for backup files.
function clean(raw) {
  if (!raw || typeof raw !== 'object' || raw.v !== 1) return null;
  const out = empty(), b = raw.birth;
  if (b && isDate(b.date) && b.date >= '1901-01-01' && b.date < '2100-01-01' && isZone(b.zone) && Math.abs(b.lon) <= 180) {
    out.birth = {
      date: b.date, lunar: !!b.lunar, time: /^([01]\d|2[0-3]):[0-5]\d$/.test(b.time) ? b.time : null,
      place: PLACE[b.place] ? b.place : 'other', zone: b.zone, lon: +b.lon, solarTime: !!b.solarTime, dayStartsAt23: !!b.dayStartsAt23,
    };
  }
  if (SCENES.includes(raw.scene)) out.scene = raw.scene;
  if (raw.weather && isDate(raw.weather.date) && WEATHER.includes(raw.weather.value)) out.weather = { date: raw.weather.date, value: raw.weather.value };
  const piece = p => ({ id: String(p.id).replace(/[^\w-]/g, ''), cat: p.cat, hex: p.hex.toLowerCase(), el: isEl(p.el) ? p.el : B.elementOf(p.hex), name: String(p.name || '').slice(0, 40), warmth: [0, 1, 2].includes(p.warmth) ? p.warmth : 1 });
  const good = p => p && CATS.includes(p.cat) && isHex(p.hex);
  for (const p of Array.isArray(raw.items) ? raw.items : []) if (good(p)) out.items.push({
    ...piece(p), fixed: !!p.fixed,
    scenes: SCENES.filter(s => Array.isArray(p.scenes) && p.scenes.includes(s)),
    photo: /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(p.photo) ? p.photo : null,
  });
  for (const [date, e] of Object.entries(raw.log || {})) if (isDate(date) && e && Array.isArray(e.pieces)) {
    const pieces = e.pieces.filter(good).map(p => ({ ...piece(p), idea: !!p.idea }));
    if (pieces.length) out.log[date] = { scene: SCENES.includes(e.scene) ? e.scene : 'daily', rating: [-1, 0, 1].includes(e.rating) ? e.rating : null, pieces };
  }
  return out;
}

let store = empty(), rev = 0;
try { store = clean(JSON.parse(localStorage.getItem(KEY))) || store; } catch { /* start empty */ }

// Applies a change and saves it. If the device is full, the change is taken back.
function change(edit) {
  const before = JSON.stringify(store);
  edit(store);
  rev++;
  try { localStorage.setItem(KEY, JSON.stringify(store)); return true; } catch {
    store = JSON.parse(before);
    toast(T.error.storage);
    return false;
  }
}

// ---------- shared pieces of text ----------

const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const ymd = iso => iso.split('-').map(Number);
const weekday = iso => (B.dayNumber(iso) + 4) % 7;
const shortDate = iso => { const [, m, d] = ymd(iso); return fill(T.date.short, { m, d }); };
const longDate = iso => { const [, m, d] = ymd(iso); return fill(T.date.long, { m, d, w: T.weekdays[weekday(iso)] }); };
const glyphs = p => T.stems[p.stem] + T.branches[p.branch];
const meName = c => T.stems[c.pillars[2].stem] + T.elements[c.me];
const names = list => list.map(e => T.elements[e]).join(T.comma);
const pieceName = p => p.name || T.shades[B.nearestShade(p.hex).key] + T.catShort[p.cat];
const mark = el => `<i class="mark ${CLASS[el]}">${T.elements[el]}</i>`;
const button = (act, v, text, cls = '', pressed) =>
  `<button type="button" class="${cls}" data-act="${act}" data-v="${esc(v)}"${pressed === undefined ? '' : ` aria-pressed="${pressed}"`}>${text}</button>`;
const round = (act, v, name, label) => `<button type="button" class="round" data-act="${act}" data-v="${v}" aria-label="${esc(label)}">${icon(name)}</button>`;
const segment = (act, label, options, value) =>
  `<div class="seg" role="group" aria-label="${label}">${options.map(([v, text]) => button(act, v, text, '', v === value)).join('')}</div>`;
const ICON = {
  today: 'M8 4L3 7l2 4 2-1v10h10V10l2 1 2-4-5-3q-1 3-4 3T8 4Z',
  calendar: 'M4 6h16v14H4ZM4 10h16M8 3v4M16 3v4M9 14h2M14 14h2',
  closet: 'M12 9V8q3-1 2-3.5a2.3 2.3 0 0 0-4.400 1M12 9l9 7q1 2-1 2H4q-2 0-1-2Z',
  chart: 'M4 4h3v16H4ZM8.5 4h3v16h-3ZM13 4h3v16h-3ZM17.5 4h3v16h-3Z',
  left: 'M15 5l-7 7 7 7', right: 'M9 5l7 7-7 7', swap: 'M5 9a7.5 7.5 0 0 1 13-2l2 2M20 4v5h-5M19 15a7.5 7.5 0 0 1-13 2l-2-2M4 20v-5h5',
};
const icon = name => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${ICON[name]}"/></svg>`;

// ---------- what to show ----------

const TABS = ['today', 'calendar', 'closet', 'chart'];
const ui = { tab: 'today', date: today(), day: today(), month: today().slice(0, 7), look: 0, swaps: {}, filter: 'all', form: null, item: null, check: null };

function chart() {
  const key = 'chart' + rev;
  if (chart.key !== key) { chart.key = key; chart.value = B.buildChart(store.birth); }
  return chart.value;
}

function learned(except) {
  return B.learnFrom(Object.fromEntries(Object.entries(store.log).filter(([d]) => d !== except)));
}

function weatherOf(iso) {
  if (store.weather && store.weather.date === iso) return store.weather.value;
  const m = ymd(iso)[1];
  return m >= 11 || m <= 3 ? 'cold' : m >= 6 && m <= 8 ? 'hot' : 'mild';
}

function plan() {
  const iso = ui.date, weather = weatherOf(iso), key = [rev, iso].join();
  if (plan.key !== key) {
    const day = B.scoreDay(chart(), iso, store.scene, learned(iso)), recent = new Map();
    for (let back = 5; back >= 1; back--) {
      const entry = store.log[B.isoOf(B.dayNumber(iso) - back)];
      if (entry) for (const p of entry.pieces) recent.set(p.id, back);
    }
    plan.key = key;
    plan.value = { day, weather, ...B.outfits({ items: store.items, day, scene: store.scene, weather, recent }) };
  }
  return plan.value;
}

function currentPieces() {
  const { looks, choices } = plan();
  return looks[ui.look % looks.length].map(p => {
    const list = choices[p.cat], by = ui.swaps[p.cat] || 0;
    return by ? list[(list.findIndex(x => x.id === p.id) + by) % list.length] : p;
  });
}

function pieceRow(p, swap, avoid) {
  const own = store.items.find(i => i.id === p.id);
  const pic = own && own.photo ? `<img src="${own.photo}" alt="">` : garmentIcon(p.cat, p.hex, p.warmth === 0);
  return `<li><span class="thumb">${pic}</span><span class="what"><b>${esc(pieceName(p))}</b>${p.idea ? `<small>${T.today.idea}</small>` : p.el === avoid ? `<small class="warn">${T.today.avoid}</small>` : ''}</span>${mark(p.el)}` +
    (swap ? round('swap', p.cat, 'swap', fill(T.today.swap, { cat: T.cats[p.cat] })) : '') + '</li>';
}

const VIEWS = {
  today() {
    const { day, weather } = plan(), c = chart(), iso = ui.date, [a, b] = day.order, entry = store.log[iso];
    const pieces = entry ? entry.pieces : currentPieces();
    const own = pieces.some(p => !p.idea);
    const flow = day.parts.map(x => x.day), up = flow.indexOf(Math.max(...flow)), down = flow.indexOf(Math.min(...flow));
    const won = learned(iso), lift = won.indexOf(Math.max(...won));
    const why = [
      fill(T.today.whyChart, { me: meName(c), strength: T.strength[c.strength], good: names(c.good), bad: T.elements[c.bad] }),
      c.season === 'winter' ? T.today.whyWinter : c.season === 'summer' ? T.today.whySummer : '',
      fill(T.today.whyDay, { date: shortDate(iso), pillar: glyphs(day.pillar), a: T.elements[day.dayElements[0]], b: T.elements[day.dayElements[1]] }) +
      fill(T.today.whyDayUp, { up: T.elements[up], down: T.elements[down] }),
      won[lift] > .1 ? fill(T.today.whyLog, { el: T.elements[lift] }) : '',
    ].filter(Boolean);
    return `<section class="hero tint-${CLASS[a]}"><div class="wrap">
      <nav class="days">${round('day', -1, 'left', T.today.prev)}
        <p>${longDate(iso)}<span>${fill(T.date.pillar, { p: glyphs(day.pillar) })}</span></p>
        ${round('day', 1, 'right', T.today.next)}</nav>
      <div class="pair"><div class="say">
        <h1>${fill(T.today.headline, { main: `<span>${T.families[a]}</span>`, accent: `<span>${T.families[b]}</span>` })}</h1>
        ${entry ? `<p class="worn">${T.today.worn}</p><p class="ask">${T.today.rate}</p>
          ${segment('rate', T.today.rate, T.today.rates.map((r, i) => [String(i - 1), r]), String(entry.rating))}
          <div class="acts">${button('redo', '', T.today.redo, 'plain')}${iso !== ui.day ? button('goto', ui.day, T.today.back, 'plain') : ''}</div>`
        : `${segment('scene', T.today.scene, SCENES.map(s => [s, T.scenes[s]]), store.scene)}
          ${segment('weather', T.today.weather, WEATHER.map(w => [w, T.weather[w]]), weather)}
          <div class="acts">${button('wear', '', T.today.wear, 'main')}${button('another', '', T.today.another, 'plain')}${iso !== ui.day ? button('goto', ui.day, T.today.back, 'plain') : ''}</div>`}
      </div>${flatLay(pieces, entry ? null : p => esc(fill(T.today.swap, { cat: T.cats[p.cat] }) + ' ' + pieceName(p)))}</div>
    </div></section>
    <div class="wrap cols"><section><h2>${T.today.pieces}</h2><ul class="pieces">${pieces.map(p => pieceRow(p, !entry, day.order[4])).join('')}</ul>
      ${own ? '' : `<p class="soft">${T.today.addHint} ${button('tab', 'closet', T.today.addLink, 'link')}</p>`}</section>
    <section><h2>${T.today.ranking}</h2><ol class="rank">${day.order.map((e, i) => `<li>${mark(e)}<span class="chips">${B.SHADES[e].slice(0, 5).map(s => `<i style="background:${s.hex}"></i>`).join('')}</span>
      <b>${T.levels[i]}</b><span class="bar"><i class="${CLASS[e]}" style="width:${day.score[e]}%"></i></span><em>${day.score[e]}</em></li>`).join('')}</ol>
      <h2>${T.today.why}</h2>${why.map(w => `<p>${w}</p>`).join('')}</section></div>`;
  },

  calendar() {
    const [y, m] = ui.month.split('-').map(Number), first = `${ui.month}-01`, n = B.dayNumber(first);
    const days = new Date(Date.UTC(y, m, 0)).getUTCDate(), won = learned(), c = chart();
    const cells = Array.from({ length: days }, (_, i) => {
      const iso = B.isoOf(n + i), d = B.scoreDay(c, iso, store.scene, won), text = glyphs(d.pillar);
      return `<button type="button" class="cell fill-${CLASS[d.order[0]]}${iso === ui.day ? ' now' : ''}" data-act="goto" data-v="${iso}" aria-label="${longDate(iso)} ${text} ${T.families[d.order[0]]}">
        <b>${i + 1}</b><small>${text}</small><i class="${CLASS[d.order[1]]}"></i>${store.log[iso] ? '<u></u>' : ''}</button>`;
    });
    const log = Object.entries(store.log).sort((a, b) => a[0] < b[0] ? 1 : -1).slice(0, 60);
    return `<div class="wrap cols page"><section><nav class="days">
      ${round('month', -1, 'left', T.calendar.prev)}<h1>${fill(T.date.month, { y, m })}</h1>
      ${round('month', 1, 'right', T.calendar.next)}</nav>
      <div class="month">${[...T.weekdays].map(w => `<span>${w}</span>`).join('')}${'<span></span>'.repeat(weekday(first))}${cells.join('')}</div>
      <p class="soft">${T.calendar.hint}</p></section>
    <section><h2>${T.calendar.log}</h2>${log.length ? `<ul class="log">${log.map(([iso, e]) => `<li><button type="button" data-act="goto" data-v="${iso}">
      <span>${longDate(iso)}</span><span class="chips">${e.pieces.map(p => `<i style="background:${p.hex}"></i>`).join('')}</span>
      <em>${e.rating === null ? T.calendar.unrated : T.today.rates[e.rating + 1]}</em></button></li>`).join('')}</ul>` : `<p class="soft">${T.calendar.empty}</p>`}</section></div>`;
  },

  closet() {
    const items = store.items.filter(i => ui.filter === 'all' || i.cat === ui.filter);
    const have = new Set(store.items.map(i => i.name));
    const basics = BASICS.filter(([k]) => !have.has(T.basics[k]));
    return `<div class="wrap page"><header class="title"><h1>${T.closet.title}</h1><span>${fill(T.closet.count, { n: store.items.length })}</span>${button('edit', '', T.closet.add, 'main')}</header>
      ${store.items.length ? `<div class="filters">${['all', ...CATS].map(k => button('filter', k, k === 'all' ? T.closet.all : T.cats[k], 'chip', ui.filter === k)).join('')}</div>
        ${items.length ? `<div class="grid">${items.map(i => `<button type="button" class="card" data-act="edit" data-v="${i.id}">
          <span class="pic">${i.photo ? `<img src="${i.photo}" alt="">` : garmentIcon(i.cat, i.hex, i.warmth === 0)}</span><b>${esc(pieceName(i))}</b>
          <span class="meta"><i class="dot" style="background:${i.hex}"></i>${T.cats[i.cat]}${mark(i.el)}</span></button>`).join('')}</div>` : `<p class="soft">${T.closet.none}</p>`}`
      : `<div class="blank"><h2>${T.closet.emptyTitle}</h2><p>${T.closet.emptyText}</p></div>`}
      ${basics.length ? `<h2>${T.closet.basics}</h2><div class="basics">${basics.map(([k, cat, shade, warmth]) => button('basic', k, `<span class="thumb">${garmentIcon(cat, shadeHex(shade), warmth === 0)}</span>${T.basics[k]}`)).join('')}</div>` : ''}</div>`;
  },

  chart() {
    const c = chart(), b = store.birth, X = T.chart, [y, m, d] = ymd(b.date), l = B.solarToLunar(b.date);
    const clock = ms => new Date(ms).toISOString().slice(11, 16);
    const facts = [
      [X.solar, `${y}-${pad(m)}-${pad(d)}`],
      [X.lunar, fill(T.date.lunar, { y: l.year, leap: l.leap ? T.date.leap : '', m: T.lunarMonths[l.month - 1], d: T.lunarDays[l.day - 1] })],
      [X.place, b.place === 'other' ? `${esc(b.zone)}, ${b.lon}` : T.places[b.place]],
      b.time && [X.clock, b.time],
      b.time && c.clock.dst && [X.dst, fill(X.dstValue, { n: c.clock.dst })],
      b.time && [X.sun, fill(b.solarTime ? X.sunUsed : X.sunOff, { t: clock(c.clock.sun) })],
    ].filter(Boolean);
    const notes = [c.monthUnsure && X.unsure, c.late && X.late].filter(Boolean);
    return `<div class="wrap page"><header class="title"><h1>${fill(X.summary, { me: meName(c), strength: T.strength[c.strength] })}</h1>${button('birth', '', X.edit, 'plain')}</header>
      <div class="pillars">${c.pillars.map((p, i) => `<div class="${i === 2 ? 'me' : ''}"><small>${X.pillars[i]}</small>${p
        ? `<b class="ink-${CLASS[B.stemElement(p.stem)]}">${T.stems[p.stem]}</b><b class="ink-${CLASS[B.branchElement(p.branch)]}">${T.branches[p.branch]}</b><small>${T.elements[B.stemElement(p.stem)]}${T.elements[B.branchElement(p.branch)]}</small>`
        : `<b class="none">?</b><small>${X.unknown}</small>`}</div>`).join('')}</div>
      <div class="cols"><section><h2>${X.balance}</h2><ol class="rank flat">${c.share.map((s, e) => `<li>${mark(e)}<span class="bar"><i class="${CLASS[e]}" style="width:${Math.round(s * 100)}%"></i></span>
        <b>${c.good.includes(e) ? X.good : c.bad === e ? X.bad : ''}</b><em>${Math.round(s * 100)}%</em></li>`).join('')}</ol><p class="soft">${X.method}</p></section>
      <section><h2>${X.how}</h2><dl>${facts.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>${notes.map(n => `<p>${n}</p>`).join('')}
        <h2>${X.check}</h2><p>${ui.check || X.checkHint}</p><div class="acts">${button('check', '', X.checkRun, 'plain')}</div><p class="sites">${siteLinks().map((u, i) => `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${X.sites[i]}</a>`).join('')}</p></section></div>
      <section><h2>${X.data}</h2><p>${X.dataHint}</p><div class="acts">${button('export', '', X.export, 'plain')}<label class="file plain">${X.import}<input type="file" id="importFile" accept=".json,application/json"></label>${button('clear', '', X.clear, 'plain')}</div>
      <p class="soft">${X.note}</p></section></div>`;
  },

  birth() {
    const f = ui.form, X = T.birth, first = !store.birth;
    const opt = (v, text, sel) => `<option value="${esc(v)}"${String(v) === String(sel) ? ' selected' : ''}>${text}</option>`;
    const field = (id, label, control) => `<div class="field"><label for="${id}">${label}</label>${control}</div>`;
    let when;
    if (f.lunar) {
      const months = B.lunarMonths(f.ly), mi = Math.min(f.lm, months.length - 1), last = new Date().getFullYear();
      when = `<div class="three">${field('ly', X.year, `<select id="ly" data-f="ly">${Array.from({ length: last - 1900 }, (_, i) => opt(last - i, last - i, f.ly)).join('')}</select>`)}
        ${field('lm', X.month, `<select id="lm" data-f="lm">${months.map((m, i) => opt(i, (m.leap ? T.date.leap : '') + T.lunarMonths[m.month - 1] + X.month, mi)).join('')}</select>`)}
        ${field('ld', X.day, `<select id="ld" data-f="ld">${Array.from({ length: months[mi].days }, (_, i) => opt(i + 1, T.lunarDays[i], Math.min(f.ld, months[mi].days))).join('')}</select>`)}</div>`;
    } else when = field('bdate', X.date, `<input id="bdate" type="date" data-f="date" min="1901-01-01" max="${today()}" value="${esc(f.date)}">`);
    const check = (key, text, hint) => `<label class="check"><input type="checkbox" id="${key}" data-f="${key}"${f[key] ? ' checked' : ''}><span>${text}${hint ? `<small>${hint}</small>` : ''}</span></label>`;
    return `<div class="${first ? 'welcome' : 'wrap page'}"><div class="intro">${first ? `<h1>${X.welcome.replace('\n', '<br>')}</h1><p>${X.intro}</p>` : `<h1>${X.title}</h1>`}</div>
      <form id="birthForm" novalidate>
      ${segment('cal', X.date, [['solar', X.solar], ['lunar', X.lunar]], f.lunar ? 'lunar' : 'solar')}${when}
      ${field('btime', X.time, `<input id="btime" type="time" data-f="time" value="${esc(f.time)}"${f.noTime ? ' disabled' : ''}>`)}${check('noTime', X.noTime)}
      ${field('place', X.place, `<select id="place" data-f="place">${opt('', X.choosePlace, f.place)}${Object.entries(PLACES).map(([g, list]) =>
        `<optgroup label="${T.placeGroups[g]}">${Object.keys(list).map(k => opt(k, T.places[k], f.place)).join('')}</optgroup>`).join('')}${opt('other', X.other, f.place)}</select>`)}
      ${f.place === 'other' ? field('zone', X.zone, `<select id="zone" data-f="zone">${zones().map(z => opt(z, z, f.zone)).join('')}</select>`) + field('lon', X.lon, `<input id="lon" data-f="lon" inputmode="text" value="${esc(f.lon)}">`) : ''}
      ${f.noTime ? '' : check('solarTime', X.solarTime, X.solarTimeHint)}${!f.noTime && /^(22|23|00)/.test(f.time) ? check('day23', X.day23, X.day23Hint) : ''}
      <p class="error" role="alert">${f.error || ''}</p>
      <div class="acts"><button type="submit" class="main">${first ? X.submit : X.save}</button>${first ? '' : button('birthCancel', '', X.cancel, 'plain')}</div></form></div>`;
  },
};

const zones = () => Intl.supportedValuesOf ? Intl.supportedValuesOf('timeZone') : ['Asia/Shanghai', 'America/Toronto', 'America/Vancouver', 'Europe/London', 'UTC'];

function siteLinks() {
  const b = store.birth, [y, m, d] = ymd(b.date), h = b.time ? +b.time.slice(0, 2) : 12;
  return [`https://yisuan.net/app/bazi-wuxing?_year=${y}&_month=${m}&_day=${d}&_hour=${h}&_sex=1`, 'https://www.bazi-lab.com/zh/bazi-calculator', 'https://jiufengshui.com/tools/bazi-analysis/'];
}

function render(top) {
  const form = !store.birth || ui.form, at = document.activeElement, held = at && app.contains(at) ? [at.id, at.dataset.act, at.dataset.v] : null;
  if (form && !ui.form) ui.form = startForm();
  document.body.className = store.birth ? '' : 'first';
  app.innerHTML = (store.birth ? `<nav class="tabs">${TABS.map(t => `<button type="button" data-act="tab" data-v="${t}"${ui.tab === t ? ' aria-current="page"' : ''}>${icon(t)}${T.tabs[t]}</button>`).join('')}</nav>` : '') +
    `<main>${form ? VIEWS.birth() : VIEWS[ui.tab]()}</main>`;
  if (top) scrollTo(0, 0);
  else if (held) {
    const same = held[0] ? document.getElementById(held[0]) : [...app.querySelectorAll('[data-act]')].find(e => e.dataset.act === held[1] && e.dataset.v === held[2]);
    if (same) same.focus({ preventScroll: true });
  }
}

let toastTimer;
function toast(text, undo) {
  toastBox.innerHTML = `<span>${esc(text)}</span>${undo ? `<button type="button">${T.closet.undo}</button>` : ''}`;
  toastBox.hidden = false;
  if (undo) toastBox.querySelector('button').onclick = () => { toastBox.hidden = true; undo(); render(); };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastBox.hidden = true; }, undo ? 7000 : 4000);
}

function ask(text, yes, run) {
  sheet.innerHTML = `<div class="sheet ask"><p>${text}</p><div class="acts">${button('yes', '', yes, 'main')}${button('close', '', T.item.cancel, 'plain')}</div></div>`;
  sheet.querySelector('[data-act=yes]').onclick = () => { sheet.close(); run(); };
  sheet.showModal();
}

// ---------- birth form ----------

function startForm() {
  const b = store.birth, l = b && B.solarToLunar(b.date);
  return {
    lunar: !!(b && b.lunar), date: b ? b.date : '', time: b && b.time || '', noTime: !!(b && !b.time),
    ly: l ? l.year : 1990, lm: l ? B.lunarMonths(l.year).findIndex(m => m.month === l.month && m.leap === l.leap) : 0, ld: l ? l.day : 1,
    place: b ? b.place : '', zone: b ? b.zone : Intl.DateTimeFormat().resolvedOptions().timeZone, lon: b ? String(b.lon) : '',
    solarTime: b ? b.solarTime : true, day23: !!(b && b.dayStartsAt23),
  };
}

function submitBirth() {
  const f = ui.form, X = T.birth, fail = text => { f.error = text; render(); };
  let date = f.date;
  if (f.lunar) {
    const months = B.lunarMonths(f.ly), m = months[Math.min(f.lm, months.length - 1)];
    date = B.lunarToSolar(f.ly, m.month, Math.min(f.ld, m.days), m.leap);
  }
  if (!isDate(date) || date < '1901-01-01' || date > today()) return fail(X.errDate);
  if (!f.noTime && !/^\d\d:\d\d/.test(f.time)) return fail(X.errTime);
  if (!f.place) return fail(X.errPlace);
  const lon = f.place === 'other' ? parseFloat(f.lon) : PLACE[f.place][1];
  if (!(Math.abs(lon) <= 180)) return fail(X.errLon);
  const ok = change(s => {
    s.birth = {
      date, lunar: f.lunar, time: f.noTime ? null : f.time.slice(0, 5), place: f.place, zone: f.place === 'other' ? f.zone : PLACE[f.place][0], lon,
      solarTime: f.solarTime, dayStartsAt23: f.day23,
    };
  });
  if (!ok) return;
  ui.form = null; ui.check = null;
  fresh();
  render(true);
}

// ---------- clothes editor ----------

let canvas = null; // the picture being edited, for picking a colour

function editItem(id) {
  const i = store.items.find(x => x.id === id);
  canvas = null;
  sheet.innerHTML = '';
  ui.item = i ? { ...i, scenes: [...i.scenes] } : { id: null, cat: ui.filter === 'all' ? 'top' : ui.filter, hex: '#1f3050', el: 4, fixed: false, warmth: 1, scenes: [], name: '', photo: null };
  if (i && i.photo) loadPicture(i.photo).then(c => { canvas = c; }).catch(() => {});
  drawItem();
  sheet.showModal();
}

function drawItem() {
  const d = ui.item, X = T.item, auto = B.elementOf(d.hex), y = sheet.firstElementChild ? sheet.firstElementChild.scrollTop : 0;
  const name = sheet.querySelector('#itemName');
  if (name) d.name = name.value;
  sheet.innerHTML = `<form class="sheet" id="itemForm"><h2>${d.id ? X.edit : X.new}</h2>
    <div class="photo">${d.photo ? `<img id="itemPhoto" src="${d.photo}" alt="">` : `<span class="pic">${garmentIcon(d.cat, d.hex, d.warmth === 0)}</span>`}
      <div><label class="file plain">${d.photo ? X.changePhoto : X.photo}<input type="file" id="photoFile" accept="image/*"></label>
      ${d.photo ? `${button('noPhoto', '', X.removePhoto, 'link')}<p class="soft">${X.pick}</p>` : ''}</div></div>
    <h3>${X.cat}</h3><div class="filters">${CATS.map(c => button('iCat', c, T.cats[c], 'chip', d.cat === c)).join('')}</div>
    <h3>${X.color}</h3><p class="picked"><i class="dot" style="background:${d.hex}"></i>${T.shades[B.nearestShade(d.hex).key]}<label class="file link">${X.custom}<input type="color" id="itemColor" value="${d.hex}"></label></p>
    <div class="shades">${B.SHADES.flat().map(s => `<button type="button" data-act="iHex" data-v="${s.hex}" aria-pressed="${s.hex === d.hex}" aria-label="${T.shades[s.key]}" style="background:${s.hex}"></button>`).join('')}</div>
    <div class="two"><div class="field"><label for="itemEl">${X.element}</label><select id="itemEl"><option value="">${fill(X.auto, { el: T.elements[auto] })}</option>${CLASS.map((_, e) => `<option value="${e}"${d.fixed && d.el === e ? ' selected' : ''}>${T.elements[e]}</option>`).join('')}</select></div>
    <div class="field"><label for="itemName">${X.name}</label><input id="itemName" maxlength="40" value="${esc(d.name)}" placeholder="${X.namePlaceholder}" autocomplete="off"></div></div>
    <h3>${X.warmth}</h3>${segment('iWarm', X.warmth, T.warmth.map((w, i) => [String(i), w]), String(d.warmth))}
    <h3>${X.scenes}<small>${X.scenesHint}</small></h3><div class="filters">${SCENES.map(s => button('iScene', s, T.scenes[s], 'chip', d.scenes.includes(s))).join('')}</div>
    <div class="acts last"><button type="submit" class="main">${X.save}</button>${button('close', '', X.cancel, 'plain')}${d.id ? button('iDelete', '', X.delete, 'link') : ''}</div></form>`;
  sheet.firstElementChild.scrollTop = y;
}

function setColor(hex) {
  ui.item.hex = hex.toLowerCase();
  if (!ui.item.fixed) ui.item.el = B.elementOf(hex);
}

function loadPicture(src) {
  return new Promise((done, fail) => {
    const img = new Image();
    img.onerror = fail;
    img.onload = () => {
      const k = Math.min(1, 320 / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.naturalWidth * k));
      c.height = Math.max(1, Math.round(img.naturalHeight * k));
      const g = c.getContext('2d', { willReadFrequently: true });
      g.fillStyle = '#fff';
      g.fillRect(0, 0, c.width, c.height);
      g.drawImage(img, 0, 0, c.width, c.height);
      done(c);
    };
    img.src = src;
  });
}

async function takePhoto(file) {
  const url = URL.createObjectURL(file), item = ui.item;
  try {
    const c = await loadPicture(url);
    if (ui.item !== item) return;
    canvas = c;
    item.photo = c.toDataURL('image/jpeg', .75);
    setColor(B.mainColor(c.getContext('2d').getImageData(0, 0, c.width, c.height).data, c.width, c.height));
    drawItem();
  } catch { toast(T.item.badPhoto); } finally { URL.revokeObjectURL(url); }
}

function pickFromPhoto(e) {
  if (!canvas) return;
  const box = e.target.getBoundingClientRect(), size = 7;
  const at = (v, from, span, max) => Math.min(Math.max(0, max - size), Math.max(0, Math.round((v - from) / span * max - size / 2)));
  const x = at(e.clientX, box.left, box.width, canvas.width), y = at(e.clientY, box.top, box.height, canvas.height);
  const px = canvas.getContext('2d').getImageData(x, y, size, size).data, mid = [0, 1, 2].map(k => {
    let total = 0;
    for (let i = k; i < px.length; i += 4) total += px[i];
    return Math.round(total / (px.length / 4)).toString(16).padStart(2, '0');
  });
  setColor('#' + mid.join(''));
  drawItem();
}

const newId = () => 'i' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

function saveItem() {
  const d = ui.item;
  d.name = sheet.querySelector('#itemName').value.trim();
  const isNew = !d.id;
  if (isNew) d.id = newId();
  const ok = change(s => { const at = s.items.findIndex(i => i.id === d.id); if (at < 0) s.items.unshift(d); else s.items[at] = d; });
  if (!ok) { if (isNew) d.id = null; return; }
  fresh();
  sheet.close();
  render();
}

// ---------- backup and check ----------

async function exportData() {
  const name = `wuxing-wardrobe-${today()}.json`, file = new File([JSON.stringify(store)], name, { type: 'application/json' });
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

async function importData(file) {
  let data = null;
  try { data = clean(JSON.parse(await file.text())); } catch { /* not JSON */ }
  if (!data || !data.birth) return toast(T.chart.badFile);
  ask(T.chart.importAsk, T.chart.importYes, () => {
    if (change(s => Object.assign(s, data))) toast(T.chart.imported);
    ui.check = null;
    fresh();
    render(true);
  });
}

async function checkOutside() {
  const X = T.chart, b = store.birth, [y, m, d] = ymd(b.date), [h, min] = (b.time || '12:00').split(':').map(Number);
  ui.check = X.checking;
  render();
  try {
    const res = await fetch('https://www.bazi-lab.com/api/sxtwl', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, signal: AbortSignal.timeout(20000),
      body: JSON.stringify({ userData: { calendarType: 'solar', birthYear: y, birthMonth: m, birthDay: d, birthHour: h, birthMinute: min, gender: 'male', userName: '' } }),
    });
    if (!res.ok) throw new Error('status ' + res.status);
    const { chart: answer } = await res.json(), theirs = T.bazilab.keys.map(k => answer[k]);
    const pairs = chart().pillars.map((p, i) => [p && glyphs(p), theirs[i]]).filter(([p]) => p);
    if (pairs.some(([, t]) => typeof t !== 'string')) throw new Error('unexpected answer');
    const off = pairs.filter(([p, t]) => p !== t).length;
    ui.check = off ? esc(fill(X.checkDiff, { n: off, p: pairs.map(x => x[1]).join(' ') })) : X.checkSame;
  } catch { ui.check = X.checkFail; }
  if (ui.tab === 'chart') render();
}

// ---------- events ----------

function fresh() { ui.look = 0; ui.swaps = {}; }
function go(tab) { ui.tab = tab; ui.form = null; ui.check = null; history.replaceState(null, '', '#' + tab); render(true); }

const ACTS = {
  tab: go,
  day(v) { const iso = B.isoOf(B.dayNumber(ui.date) + +v); if (iso >= '1901-01-01' && iso < '2100-01-01') { ui.date = iso; fresh(); render(); } },
  goto(v) { ui.date = v; fresh(); go('today'); },
  month(v) {
    const [y, m] = ui.month.split('-').map(Number), d = new Date(Date.UTC(y, m - 1 + +v, 1)).toISOString().slice(0, 7);
    if (d >= '1901-01' && d < '2100-01') { ui.month = d; render(); }
  },
  scene(v) { change(s => { s.scene = v; }); fresh(); render(); },
  weather(v) { change(s => { s.weather = { date: ui.date, value: v }; }); fresh(); render(); },
  another() { ui.look++; ui.swaps = {}; render(); },
  swap(v) { ui.swaps[v] = (ui.swaps[v] || 0) + 1; render(); },
  wear() {
    const pieces = currentPieces().map(p => ({ id: p.id, cat: p.cat, hex: p.hex, el: p.el, name: p.name || '', warmth: p.warmth, idea: !!p.idea }));
    change(s => { s.log[ui.date] = { scene: s.scene, rating: null, pieces }; });
    render();
  },
  redo() { change(s => { delete s.log[ui.date]; }); fresh(); render(); },
  rate(v) { change(s => { const e = s.log[ui.date]; e.rating = e.rating === +v ? null : +v; }); render(); },
  filter(v) { ui.filter = v; render(); },
  edit: editItem,
  basic(v) {
    const [key, cat, shade, warmth] = BASICS.find(b => b[0] === v), hex = shadeHex(shade), id = newId();
    if (!change(s => s.items.unshift({ id, cat, hex, el: B.elementOf(hex), fixed: false, warmth, scenes: [], name: T.basics[key], photo: null }))) return;
    fresh(); render();
    toast(fill(T.closet.added, { name: T.basics[key] }), () => change(s => { s.items = s.items.filter(i => i.id !== id); }));
  },
  birth() { ui.form = startForm(); render(true); },
  birthCancel() { ui.form = null; render(true); },
  cal(v) {
    const f = ui.form, lunar = v === 'lunar';
    if (lunar && !f.lunar && isDate(f.date) && f.date >= '1901-01-01') {
      const l = B.solarToLunar(f.date);
      if (l) Object.assign(f, { ly: l.year, ld: l.day, lm: B.lunarMonths(l.year).findIndex(m => m.month === l.month && m.leap === l.leap) });
    }
    if (!lunar && f.lunar) { const ms = B.lunarMonths(f.ly), m = ms[Math.min(f.lm, ms.length - 1)]; f.date = B.lunarToSolar(f.ly, m.month, Math.min(f.ld, m.days), m.leap); }
    f.lunar = lunar;
    render();
  },
  check: checkOutside, export: exportData,
  clear() { ask(T.chart.clearAsk, T.chart.clearYes, () => { change(s => { Object.assign(s, empty()); }); Object.assign(ui, { tab: 'today', date: today(), filter: 'all', form: null }); fresh(); render(true); }); },
  close() { sheet.close(); },
  iCat(v) { ui.item.cat = v; drawItem(); },
  iHex(v) { setColor(v); drawItem(); },
  iWarm(v) { ui.item.warmth = +v; drawItem(); },
  iScene(v) { const s = ui.item.scenes; ui.item.scenes = s.includes(v) ? s.filter(x => x !== v) : [...s, v]; drawItem(); },
  noPhoto() { ui.item.photo = null; canvas = null; drawItem(); },
  iDelete() {
    const at = store.items.findIndex(i => i.id === ui.item.id), gone = store.items[at];
    change(s => { s.items.splice(at, 1); });
    fresh(); sheet.close(); render();
    toast(fill(T.closet.deleted, { name: pieceName(gone) }), () => change(s => { s.items.splice(at, 0, gone); }));
  },
};

document.addEventListener('click', e => {
  if (e.target.id === 'itemPhoto') return pickFromPhoto(e);
  if (e.target === sheet) return sheet.close(); // outside the panel
  const el = e.target.closest('[data-act]');
  if (el && ACTS[el.dataset.act]) ACTS[el.dataset.act](el.dataset.v);
});
document.addEventListener('keydown', e => {
  const el = e.target.closest && e.target.closest('g[data-act]');
  if (el && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); ACTS[el.dataset.act](el.dataset.v); }
});
document.addEventListener('submit', e => {
  e.preventDefault();
  if (e.target.id === 'birthForm') submitBirth(); else if (e.target.id === 'itemForm') saveItem();
});
document.addEventListener('change', e => {
  const el = e.target, key = el.dataset.f;
  if (key) {
    const f = ui.form;
    f[key] = el.type === 'checkbox' ? el.checked : /^l[ymd]$/.test(key) ? +el.value : el.value;
    f.error = '';
    if (['ly', 'lm', 'noTime', 'place', 'time'].includes(key)) render();
  } else if (el.id === 'photoFile' && el.files[0]) takePhoto(el.files[0]);
  else if (el.id === 'importFile' && el.files[0]) { importData(el.files[0]); el.value = ''; } else if (el.id === 'itemColor') { setColor(el.value); drawItem(); } else if (el.id === 'itemEl') {
    ui.item.fixed = el.value !== '';
    ui.item.el = ui.item.fixed ? +el.value : B.elementOf(ui.item.hex);
  }
});
document.addEventListener('input', e => { if (e.target.dataset.f && e.target.type !== 'checkbox' && e.target.tagName === 'INPUT') ui.form[e.target.dataset.f] = e.target.value; });
// The app can stay open overnight: move on to the new day.
document.addEventListener('visibilitychange', () => {
  if (document.hidden || ui.day === today()) return;
  const wasToday = ui.date === ui.day;
  ui.day = today();
  if (wasToday) { ui.date = ui.day; fresh(); }
  if (store.birth && !ui.form && !sheet.open) render();
});
addEventListener('hashchange', () => { const t = location.hash.slice(1); if (TABS.includes(t) && t !== ui.tab) go(t); });

if (TABS.includes(location.hash.slice(1))) ui.tab = location.hash.slice(1);
render(true);
})();
