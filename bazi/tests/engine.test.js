// Run: node --test bazi/tests/engine.test.js
// reference.json holds charts made with two established calendar libraries (lunar_python and
// sxtwl). Row: date, time, pillars as [stem, branch], day pillar when the day starts at 23:00,
// lunar date. Times are UTC+8 without daylight saving.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const B = require('../engine.js');
const reference = require('./reference.json');

const pairs = pillars => pillars.map(p => p && [p.stem, p.branch]);
const plain = { zone: 'Etc/GMT-8', lon: 120, solarTime: false };
const shanghai = { zone: 'Asia/Shanghai', lon: 121.47, solarTime: false };

test('pillars match the reference charts', () => {
  for (const [date, time, pillars, day23] of reference) {
    const c = B.buildChart({ ...plain, date, time });
    assert.deepEqual(pairs(c.pillars), pillars, date + ' ' + time);
    const late = B.buildChart({ ...plain, date, time, dayStartsAt23: true });
    assert.deepEqual(pairs(late.pillars)[2], day23, date + ' ' + time + ' late');
    assert.deepEqual(pairs(late.pillars)[3], pillars[3]);
  }
});

test('lunar dates convert both ways', () => {
  for (const [date, , , , [year, month, leap, day]] of reference) {
    assert.deepEqual(B.solarToLunar(date), { year, month, leap, day });
    assert.equal(B.lunarToSolar(year, month, day, leap), date);
  }
  assert.equal(B.lunarToSolar(2025, 6, 1, true), '2025-07-25');
  assert.equal(B.lunarToSolar(2024, 6, 1, true), null);
  assert.equal(B.lunarToSolar(2024, 1, 30, false), null);
});

test('daylight saving is taken off the clock time', () => {
  const summer = B.buildChart({ ...shanghai, date: '1988-07-15', time: '09:30' });
  assert.equal(summer.clock.dst, 60);
  assert.equal(summer.pillars[3].branch, 4); // 08:30 standard time
  assert.equal(B.buildChart({ ...shanghai, date: '1995-07-15', time: '09:30' }).clock.dst, 0);
  const toronto = B.buildChart({ zone: 'America/Toronto', lon: -79.38, solarTime: false, date: '2012-07-15', time: '13:20' });
  assert.equal(toronto.clock.dst, 60);
  assert.equal(toronto.pillars[3].branch, 6);
});

test('solar time moves the hour in the far west of a time zone', () => {
  const urumqi = { zone: 'Asia/Shanghai', lon: 87.62, date: '2000-02-12', time: '12:00' };
  assert.equal(B.buildChart({ ...urumqi, solarTime: false }).pillars[3].branch, 6);
  assert.equal(B.buildChart({ ...urumqi, solarTime: true }).pillars[3].branch, 5); // 09:36 by the sun
});

test('the year changes at the exact minute of the solar term, in any time zone', () => {
  // The 2027 term falls on February 4 at 09:46 in Beijing, February 3 at 20:46 in Toronto.
  const at = (zone, date, time) => B.buildChart({ zone, lon: 0, solarTime: false, date, time }).pillars[0].stem;
  assert.equal(at('Asia/Shanghai', '2027-02-04', '09:44'), 2);
  assert.equal(at('Asia/Shanghai', '2027-02-04', '09:48'), 3);
  assert.equal(at('America/Toronto', '2027-02-03', '20:44'), 2);
  assert.equal(at('America/Toronto', '2027-02-03', '20:48'), 3);
});

test('an unknown birth time gives three pillars and says when the month is unsure', () => {
  const c = B.buildChart({ ...shanghai, date: '1990-01-01', time: null, solarTime: true });
  assert.equal(c.pillars[3], null);
  assert.equal(c.monthUnsure, false);
  assert.ok(Math.abs(c.share.reduce((a, b) => a + b) - 1) < 1e-9);
  assert.equal(B.buildChart({ ...shanghai, date: '2027-02-04', time: null }).monthUnsure, true);
});

test('weak charts favour support, strong charts favour outlets', () => {
  let weak = 0, strong = 0;
  for (const [date, time] of reference) {
    const c = B.buildChart({ ...plain, date, time });
    const helps = [c.me, (c.me + 4) % 5];
    if (c.strength === 'weak') { weak++; assert.ok(helps.includes(c.good[0]) || c.season, date); }
    if (c.strength === 'strong') { strong++; assert.ok(!helps.includes(c.good[0]) || c.season, date); }
  }
  assert.ok(weak > 150 && strong > 100, weak + ' weak, ' + strong + ' strong');
});

test('colours land in their traditional element', () => {
  B.SHADES.forEach((list, el) => list.forEach(s => assert.equal(B.elementOf(s.hex), el, s.key)));
  const cases = {
    '#008000': 0, '#00a86b': 0, '#556b2f': 0, '#ff0000': 1, '#ffc0cb': 1, '#800080': 1, '#ff7f27': 1, '#800020': 1,
    '#ffd700': 2, '#8b4513': 2, '#f5deb3': 2, '#d2b48c': 2, '#ffffff': 3, '#d3d3d3': 3, '#c0c0c0': 3,
    '#000000': 4, '#0000ff': 4, '#87ceeb': 4, '#000080': 4, '#555555': 4,
  };
  for (const [hex, el] of Object.entries(cases)) assert.equal(B.elementOf(hex), el, hex);
});

test('the main colour comes from the middle of the picture', () => {
  const size = 20, data = new Uint8ClampedArray(size * size * 4).fill(255);
  for (let y = 5; y < 15; y++) for (let x = 5; x < 15; x++) data.set([31, 48, 80, 255], (y * size + x) * 4);
  assert.equal(B.mainColor(data, size, size), '#1f3050');
});

test('outfits are complete, differ, and use the wardrobe first', () => {
  const chart = B.buildChart({ ...shanghai, date: '1990-01-01', time: '09:30' });
  const day = B.scoreDay(chart, '2027-01-02', 'daily');
  const empty = B.outfits({ items: [], day, scene: 'daily', weather: 'cold' });
  assert.ok(empty.looks.length >= 6);
  for (const look of empty.looks) assert.deepEqual(look.map(p => p.cat), ['outer', 'top', 'bottom', 'shoes', 'bag']);
  assert.ok(empty.looks[0].some(p => p.el === day.order[0]), 'uses the best element');
  assert.ok(!empty.looks[0].filter(p => B.AREA[p.cat] > .2).some(p => p.el === day.order[4]), 'keeps the worst element out');

  const coat = { id: 'a', cat: 'outer', hex: '#1f3050', el: 4, warmth: 2, scenes: [] };
  const own = B.outfits({ items: [coat], day, scene: 'daily', weather: 'cold' });
  assert.ok(own.looks.every(l => l[0].id === 'a'));
  assert.ok(!B.outfits({ items: [], day, scene: 'daily', weather: 'hot' }).looks[0].some(p => p.cat === 'outer'));

  const tops = ['t1', 't2'].map(id => ({ id, cat: 'top', hex: '#1f3050', el: 4, warmth: 2, scenes: [] }));
  const rested = B.outfits({ items: tops, day, scene: 'daily', weather: 'cold', recent: new Map([['t1', 1]]) });
  assert.equal(rested.looks[0].find(p => p.cat === 'top').id, 't2');
});

test('the best element changes from day to day', () => {
  const chart = B.buildChart({ ...shanghai, date: '1990-01-01', time: '09:30' });
  const best = new Set();
  for (let i = 0; i < 60; i++) best.add(B.scoreDay(chart, B.isoOf(20820 + i), 'daily').order[0]);
  assert.ok(best.size >= 2, [...best].join());
});

test('ratings move an element only a little at first', () => {
  const pieces = [{ cat: 'top', el: 1 }, { cat: 'bottom', el: 4 }];
  const one = B.learnFrom({ '2027-01-01': { rating: 1, pieces } });
  assert.ok(one[1] > 0 && one[1] < .2);
  assert.equal(B.learnFrom({ '2027-01-01': { rating: null, pieces } })[1], 0);
});

test('the code has no Chinese; the words live in zh-CN.json', () => {
  const dir = path.join(__dirname, '..');
  const files = fs.readdirSync(dir, { recursive: true }).filter(f => /\.(js|html|css|py|md|svg)$/.test(f));
  assert.ok(files.length > 5);
  for (const f of files) assert.doesNotMatch(fs.readFileSync(path.join(dir, f), 'utf8'), /[\u3000-\u303f\u3400-\u9fff\uff00-\uffef]/, f);
});
