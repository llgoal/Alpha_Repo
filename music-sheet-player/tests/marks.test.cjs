// Marks on the page, the order of the bars and how it is all played.
// Run with: node --test music-sheet-player/tests/*.test.cjs
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const OMR = require('../omr.js');
const Order = require('../order.js');
const Expression = require('../expression.js');
const readPng = require('./png.cjs');

const fixture = name => path.join(__dirname, 'fixtures-marks', name);
const read = name => { const img = readPng(fixture(name)); return OMR.recognize(img.rgba, img.width, img.height); };
const near = (a, b, r = 1e-6) => assert.ok(Math.abs(a - b) <= r, `${a} is not ${b}`);

// ---------- reading ----------

test('hairpins, dynamics and signs at the notes are read from the page', () => {
  const res = read('marks.png');
  const marks = res.marks.map(m => (m.kind === 'hairpin' ? m.type : m.text));
  assert.deepStrictEqual(marks.filter(m => !/^(cresc|dim)$/.test(m)).sort(), ['ff', 'ff', 'pp']);
  // Three printed "<" and two ">", two of them carried over the line's end.
  assert.strictEqual(marks.filter(m => m === 'cresc').length, 4);
  assert.strictEqual(marks.filter(m => m === 'dim').length, 3);
  const count = {};
  for (const e of res.events) for (const a of e.art || []) count[a] = (count[a] || 0) + 1;
  assert.deepStrictEqual(count, { staccato: 7, tenuto: 5, accent: 3, marcato: 1, fermata: 1 });
});

test('the endings "1. 2." and "3." are read and played', () => {
  const res = read('endings.png');
  assert.deepStrictEqual(res.playOrder, [1, 2, 3, 4, 5, 1, 2, 3, 4, 5, 1, 2, 3, 4, 6, 7, 8]);
  // Every bar of three times through has its start times.
  const first = res.events.find(e => e.bar === 0);
  assert.deepStrictEqual(first.starts, [0, 20, 40]);
});

test('D.S. al Coda: signs from the page, words from the AI reader', () => {
  const page = read('coda.png');
  assert.deepStrictEqual(page.marks.map(m => m.type), ['segno', 'coda']);
  const answer = JSON.parse(fs.readFileSync(fixture('coda.answer.json'), 'utf8'));
  const res = OMR.combine(page, answer);
  assert.deepStrictEqual(res.playOrder, [1, 2, 3, 4, 5, 6, 2, 3, 4, 7, 8]);
  assert.strictEqual(res.totalBeats, 44);
  assert.deepStrictEqual(res.warnings, []);
  // The AI reader took the segno for a turn at the note under it.
  assert.ok(answer.events.some(e => (e.art || []).includes('turn')));
  assert.ok(!res.events.some(e => (e.art || []).includes('turn')));
  // The same picture sent at half the size gives the same.
  const half = JSON.parse(JSON.stringify(answer), (k, v) => (['x', 'y', 'x0', 'x1', 'y0', 'y1'].includes(k) && typeof v === 'number' ? v / 2 : v));
  assert.deepStrictEqual(OMR.combine(page, half, 0.5).playOrder, res.playOrder);
});

test('a D.S. whose sign is not found is reported, not guessed', () => {
  const page = read('coda.png');
  page.marks = [];
  const answer = JSON.parse(fs.readFileSync(fixture('coda.answer.json'), 'utf8'));
  const res = OMR.combine(page, answer);
  assert.deepStrictEqual(res.playOrder, [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.match(res.warnings.join(), /D\.S\. al Coda .*segno/);
});

// ---------- the order of the bars ----------

// Bars from a short text: "|:" and ":|" repeat signs, [1.2. an ending
// (until the next one or "]"), and words after a bar's number.
function order(text) {
  const bars = [];
  let volta = 0, numbers = null, voltas = 0, start = false;
  for (const w of text.split(' ')) {
    const last = bars[bars.length - 1];
    if (w === '|:') { start = true; volta = 0; }
    else if (w === ':|') last.endRepeat = true;
    else if (w[0] === '[') { volta = ++voltas; numbers = w === '[?' ? null : w.slice(1).split('.').filter(Boolean).map(Number); }
    else if (w === ']') volta = 0;
    else if (w === 'x3') last.times = 3;
    else if (w === 'Fine') last.fine = true;
    else if (w === 'ToCoda') last.toCoda = true;
    else if (w === 'DC') last.jump = { to: 'start', al: null, text: 'D.C.' };
    else if (w === 'DCfine') last.jump = { to: 'start', al: 'fine', text: 'D.C. al Fine' };
    else if (w === 'DSfine') last.jump = { to: 'segno', al: 'fine', text: 'D.S. al Fine' };
    else if (w === 'DScoda') last.jump = { to: 'segno', al: 'coda', text: 'D.S. al Coda' };
    else if (w === 'S') last.segno = true;
    else if (w === 'Coda') last.coda = true;
    else {
      const b = { len: 4, startRepeat: start };
      if (volta) { b.volta = volta; if (numbers) b.numbers = numbers; }
      bars.push(b);
      start = false;
    }
  }
  Order.numberEndings(bars);
  return Order.playOrder(bars).order.map(i => i + 1).join(' ');
}

test('repeats and endings', () => {
  assert.strictEqual(order('1 2 3'), '1 2 3');
  assert.strictEqual(order('1 2 :| 3'), '1 2 1 2 3');
  assert.strictEqual(order('1 |: 2 3 :| 4'), '1 2 3 2 3 4');
  // A second repeat without a start sign goes back to where the first ended.
  assert.strictEqual(order('1 2 :| 3 4 :|'), '1 2 1 2 3 4 3 4');
  assert.strictEqual(order('1 [1. 2 :| [2. 3 ] 4'), '1 2 1 3 4');
  assert.strictEqual(order('1 [1. 2 :| [2. 3 :| [3. 4 ] 5'), '1 2 1 3 1 4 5');
  // Three endings whose numbers were not read.
  assert.strictEqual(order('1 [? 2 :| [? 3 :| [? 4 ] 5'), '1 2 1 3 1 4 5');
  assert.strictEqual(order('1 [1.2. 2 :| [3. 3 ] 4'), '1 2 1 2 1 3 4');
  assert.strictEqual(order('1 [1.2.3. 2 :| [4. 3'), '1 2 1 2 1 2 1 3');
  assert.strictEqual(order('1 [1.3. 2 :| [2. 3 :| [4. 4'), '1 2 1 3 1 2 1 4');
  // "1.2." of which only the 2 was read.
  assert.strictEqual(order('1 [2. 2 :| [3. 3'), '1 2 1 2 1 3');
  // Endings over two bars, and a repeat sign too faint to be seen.
  assert.strictEqual(order('1 [1.2. 2 3 :| [3. 4 5'), '1 2 3 1 2 3 1 4 5');
  assert.strictEqual(order('1 [1. 2 [2. 3 ] 4'), '1 2 1 3 4');
  // Both endings go back: the third time goes past them.
  assert.strictEqual(order('1 [1. 2 :| [2. 3 :| ] 4'), '1 2 1 3 1 4');
  // Two repeats with endings, one after the other.
  assert.strictEqual(order('1 [1. 2 :| [2. 3 |: 4 [1. 5 :| [2. 6'), '1 2 1 3 4 5 4 6');
  // A bracket without any repeat leaves nothing out.
  assert.strictEqual(order('1 [2. 2 ] 3'), '1 2 3');
});

test('play three times, D.C., D.S., Fine and Coda', () => {
  assert.strictEqual(order('1 |: 2 3 :| x3 4'), '1 2 3 2 3 2 3 4');
  assert.strictEqual(order('1 2 Fine 3 4 DCfine'), '1 2 3 4 1 2');
  assert.strictEqual(order('1 2 Fine 3 4 DC'), '1 2 3 4 1 2');
  assert.strictEqual(order('1 2 DC'), '1 2 1 2');
  // No repeats the second time.
  assert.strictEqual(order('|: 1 2 :| 3 Fine 4 DCfine'), '1 2 1 2 3 4 1 2 3');
  assert.strictEqual(order('1 [1. 2 :| [2. 3 Fine ] 4 DCfine'), '1 2 1 3 4 1 3');
  assert.strictEqual(order('1 2 S 3 Fine 4 DSfine'), '1 2 3 4 2 3');
  assert.strictEqual(order('1 2 S 3 ToCoda 4 5 DScoda 6 Coda 7'), '1 2 3 4 5 2 3 6 7');
  // No Coda sign after it: the bar after the D.S. is the coda.
  assert.strictEqual(order('1 S 2 ToCoda 3 DScoda 4'), '1 2 3 1 2 4');
  // Nowhere to go back to.
  assert.strictEqual(order('1 2 3 DSfine 4'), '1 2 3 4');
});

// ---------- the beat ----------

test('a note tied over the bar line does not make its bar longer', () => {
  const ev = (measure, off, beats, midi, extra) => Object.assign({ type: 'note', hand: 'right', staff: 0, measure, off, start: measure * 3 + off, beats, pitches: [{ midi, name: OMR.noteName(midi) }] }, extra);
  const bar = { len: 3, time: '3/4', startRepeat: false, endRepeat: false };
  const res = OMR.repairExternal({
    staves: [{ hand: 'right', time: '3/4' }, { hand: 'left', time: '3/4' }], bars: [bar, bar, bar], playOrder: [1, 2, 3],
    events: [ev(0, 0, 1, 72), ev(0, 1, 6, 74, { written: 2 }), ev(2, 1, 2, 76),
      ...[0, 1, 2].map(m => ev(m, 0, 3, 48, { hand: 'left', staff: 1 }))]
  });
  assert.strictEqual(res.totalBeats, 9);
  assert.deepStrictEqual(res.events.map(e => e.start), [0, 1, 7, 0, 3, 6]);
  assert.strictEqual(res.events[1].beats, 6);
});

test('a bar read too long is made to fit its time signature', () => {
  const ev = (staff, off, beats, midi, x) => ({ type: midi ? 'note' : 'rest', hand: staff ? 'left' : 'right', staff, measure: 1, off, start: 1.5 + off, beats, x, y: 0, pitches: midi ? [{ midi, name: OMR.noteName(midi) }] : undefined });
  const whole = m => [0, 1].map(s => ({ type: 'note', hand: s ? 'left' : 'right', staff: s, measure: m, off: 0, start: m * 1.5, beats: 1.5, pitches: [{ midi: 60, name: 'C4' }] }));
  const bar = len => ({ len, time: '3/8', startRepeat: false, endRepeat: false });
  // The second eighth was a sixteenth; the left hand has a gap instead.
  const res = OMR.repairExternal({
    staves: [{ hand: 'right', time: '3/8' }, { hand: 'left', time: '3/8' }], bars: [bar(1.5), bar(1.75), bar(1.5)],
    events: [...whole(0),
      ev(0, 0, 0.5, 71, 118), ev(0, 0.5, 0.25, 64, 152), ev(0, 0.75, 0.25, 64, 185), ev(0, 1, 0.5, 76, 203), ev(0, 1.5, 0.25, null, 253),
      ev(1, 0, 0.25, 40, 121), ev(1, 0.25, 0.25, 52, 143), ev(1, 0.5, 0.5, null, 168), ev(1, 1, 0.25, null, 196), ev(1, 1.5, 0.25, 64, 254),
      ...whole(2)]
  });
  assert.deepStrictEqual(res.bars.map(b => b.len), [1.5, 1.5, 1.5]);
  assert.deepStrictEqual(res.events.filter(e => e.measure === 1 && e.staff === 0).map(e => e.beats), [0.5, 0.25, 0.25, 0.25, 0.25]);
  assert.strictEqual(res.events.filter(e => e.measure === 1 && e.staff === 1).pop().off, 1.25);
});

// One bar of 4/4 as the AI reader gives it: [start, beats, midi numbers].
const oneBar = (right, left) => OMR.repairExternal({
  staves: [{ hand: 'right', time: '4/4' }, { hand: 'left', time: '4/4' }], bars: [{ len: 4, time: '4/4', startRepeat: false, endRepeat: false }],
  events: [right, left].flatMap((hand, staff) => hand.map(([start, beats, ...midi]) => ({ type: midi.length ? 'note' : 'rest', hand: staff ? 'left' : 'right', staff, measure: 0, start, beats,
    pitches: midi.length ? midi.map(m => ({ midi: m, name: OMR.noteName(m) })) : undefined })))
});
const handOf = (res, staff) => res.events.filter(e => e.staff === staff).map(e => [e.start, e.beats].map(v => Math.round(v * 100) / 100));

test('a quarter under a long note, read as long, does not make the bar longer', () => {
  const third = 1 / 3;
  // The quarter A lasts as long as the chord above it, and the triplet
  // under the chord comes two beats late in both hands.
  const res = oneBar(
    [[0, 3, 52, 64], [0, 3, 57], [3, third, 57], [3 + third, third, 57], [3 + 2 * third, third, 57], [4, 1, 57], [5, 1, 45, 57]],
    [[0, 1, 38], [3, third, 38], [3 + third, third, 38], [3 + 2 * third, third, 38], [4, 1, 38], [5, 1]]);
  assert.deepStrictEqual(res.bars.map(b => b.len), [4]);
  assert.deepStrictEqual(handOf(res, 0).map(e => e[0]), [0, 0, 1, 1.33, 1.67, 2, 3]);
  assert.deepStrictEqual(handOf(res, 1), [[0, 1], [1, 0.33], [1.33, 0.33], [1.67, 0.33], [2, 1], [3, 1]]);
  // A run under a whole note that starts late: the right hand waits for it.
  const run = oneBar(
    [[0, 3, 62, 74], [5.5, 1, 52, 64]],
    [[0, 1], [0, 4, 31, 43], [1, 0.5], [4, 0.25, 31], [4.25, 0.25, 31], [4.5, 0.5, 31], [5, 0.25, 31], [5.25, 0.25, 31], [5.5, 0.5, 28], [6, 0.5, 28]]);
  assert.deepStrictEqual(run.bars.map(b => b.len), [4]);
  assert.deepStrictEqual(handOf(run, 0), [[0, 3], [3, 1]]);
  assert.deepStrictEqual(handOf(run, 1).map(e => e[0]), [0, 0, 1, 1.5, 1.75, 2, 2.5, 2.75, 3, 3.5]);
});

test('three to a beat are thirds, also with a rest between', () => {
  const third = 1 / 3, values = [third, third, third, 0.5, third, third, third, third, third, 0.5, third, third];
  let t = 0;
  const right = values.map((v, i) => { const e = [t, v, ...(i === 4 || i === 10 ? [] : [74])]; t += v; return e; });
  const res = oneBar(right, [[0, 1, 31], [1, 0.5, 55], [1.5, 0.5], [2 + 1 / 6, 1, 31], [3 + 1 / 6, 0.5, 55], [3 + 2 / 3, 0.5]]);
  assert.deepStrictEqual(res.bars.map(b => b.len), [4]);
  assert.deepStrictEqual(handOf(res, 0).map(e => e[0]), [0, 0.33, 0.67, 1, 1.33, 1.67, 2, 2.33, 2.67, 3, 3.33, 3.67]);
  assert.deepStrictEqual(handOf(res, 1).map(e => e[0]), [0, 1, 1.5, 2, 3, 3.5]);
  // An eighth, two sixteenths and an eighth of a triplet stay as they are.
  const plain = [[0, third, 60], [third, third, 62], [2 * third, 1 / 6, 64], [2.5 * third, 1 / 6, 65], [1, 3, 67]];
  assert.deepStrictEqual(handOf(oneBar(plain, [[0, 4, 48]]), 0), plain.map(e => e.slice(0, 2).map(v => Math.round(v * 100) / 100)));
});

test('a rest too many, a note read twice and a lost rest are put right', () => {
  const ev = (measure, staff, off, beats, name, x, extra) => Object.assign({ type: name ? 'note' : 'rest', hand: staff ? 'left' : 'right', staff, measure, off, start: 0, beats, x, y: 0, name, pitches: name ? [{ midi: 60, name }] : undefined }, extra);
  const bar = { len: 2, time: '2/4', startRepeat: false, endRepeat: false };
  const res = OMR.repairExternal({
    staves: [{ hand: 'right', time: '2/4' }, { hand: 'left', time: '2/4' }], bars: [bar, bar, bar],
    events: [
      // The right hand lost an eighth rest beside the dotted one; its last
      // chord is tied into the next bar.
      ev(0, 0, 0, 0.5, 'A4', 100), ev(0, 0, 0.5, 0.75, null, 120), ev(0, 0, 1.25, 1, 'C5', 180, { written: 0.25 }),
      ev(0, 1, 0, 0.5, 'F3', 100), ev(0, 1, 0.5, 0.5, null, 120), ev(0, 1, 1, 1, null, 150),
      // One rest too many in the left hand, a gap for it in the right.
      ev(1, 0, 0.75, 1, 'F4', 253), ev(1, 0, 2, 0.75, 'E4', 310, { written: 0.25 }),
      ev(1, 1, 0, 0.5, 'F3', 224), ev(1, 1, 0.5, 0.5, null, 252), ev(1, 1, 1, 0.5, 'D3', 281), ev(1, 1, 1.5, 0.5, null, 295), ev(1, 1, 2, 0.5, null, 310),
      // The second D5 is there twice.
      ...['D4', 'D4', 'F#4', 'A4', 'D5', 'D5', 'D5', 'F#5', 'A5'].map((n, i) => ev(2, 0, i / 4, 0.25, n, [331, 350, 364, 377, 391, 399, 405, 418, 432][i])),
      ...['D3', 'D3', 'F#3', 'A3', 'D4', 'D4', 'F#4', 'A4'].map((n, i) => ev(2, 1, (i + (i > 3)) / 4, 0.25, n, [336, 350, 364, 377, 387, 404, 418, 432][i]))
    ]
  });
  assert.deepStrictEqual(res.bars.map(b => b.len), [2, 2, 2]);
  const at = (m, s) => res.events.filter(e => e.measure === m && e.staff === s).map(e => (e.name || 'r') + '@' + e.off).join(' ');
  assert.strictEqual(at(0, 0), 'A4@0 r@0.5 C5@1.75');
  assert.strictEqual(at(1, 0), 'F4@0.75 E4@1.75');
  assert.strictEqual(at(1, 1), 'F3@0 r@0.5 D3@1 r@1.5');
  assert.strictEqual(at(2, 0), 'D4@0 D4@0.25 F#4@0.5 A4@0.75 D5@1 D5@1.25 F#5@1.5 A5@1.75');
  assert.deepStrictEqual(res.events.filter(e => e.measure === 2 && e.name === 'D5').map(e => e.x), [391, 405]);
});

test('strong and weak beats follow the time signature', () => {
  const beats = (time, step, len) => { const m = Expression.metre(time); const out = []; for (let b = 0; b < len; b += step) out.push(Expression.weightAt(m, b)[0]); return out.join(''); };
  assert.strictEqual(beats('4/4', 1, 4), 'swmw');
  assert.strictEqual(beats('3/4', 1, 3), 'sww');
  assert.strictEqual(beats('2/4', 0.5, 2), 'sowo');
  assert.strictEqual(beats('6/8', 0.5, 3), 'soomoo');
  assert.strictEqual(beats('3/8', 0.5, 1.5), 'sww');
  assert.strictEqual(beats('C|', 1, 4), 'sowo');
});

// ---------- playing ----------

// One hand, bars of 4/4 in quarter notes; marks at beats on one long line.
function piece(bars, change = {}, marks = []) {
  const events = [];
  for (let b = 0; b < bars; b++) for (let k = 0; k < 4; k++) {
    events.push(Object.assign({ type: 'note', staff: 0, hand: null, bar: b, measure: b, off: k, beats: 1, x: 100 + (b * 4 + k) * 40, y: 40, pitches: [{ midi: 60 + k, name: OMR.noteName(60 + k) }] }, change[`${b}.${k}`]));
  }
  const res = {
    staves: [{ index: 0, left: 60, right: 100 + bars * 160, lines: [0, 1, 2, 3, 4].map(i => [20 + 10 * i, 20 + 10 * i]), bars: [], time: '4/4', key: { type: null, count: 0 } }],
    systems: [{ staves: [0] }], space: 10, barLength: 4, events, bars: Array.from({ length: bars }, () => ({ len: 4, startRepeat: false, endRepeat: false })),
    marks: marks.map(m => { const x = 100 + m.at * 40; return Object.assign({ staff: 0, x, x0: m.to == null ? x - 8 : x, x1: m.to == null ? x + 8 : 100 + m.to * 40, y0: 80, y1: 90 }, m); })
  };
  return Order.arrange(res);
}
const play = (...a) => Expression.perform(piece(...a), { spb: 1 });
// Loudness without the weight of the beat: the first beats of the bars.
const firsts = p => p.notes.filter(n => n.midi === 60).map(n => n.db);

test('plain music: written lengths, and only the beats differ in loudness', () => {
  const p = play(2);
  assert.deepStrictEqual(p.notes.map(n => n.at), [0, 1, 2, 3, 4, 5, 6, 7]);
  const [one, two, three, four] = p.notes.map(n => n.db);
  assert.ok(one > three && three > two && two === four);
  assert.strictEqual(p.end, 8);
});

test('staccato is short, not louder; accent is louder, not shorter', () => {
  const plain = play(1).notes, p = play(1, { '0.1': { art: ['staccato'] }, '0.3': { art: ['accent'] } }).notes;
  near(p[1].len, 0.45);
  assert.ok(p[1].damp < 0.15, 'the damper stops it at once');
  assert.strictEqual(p[1].db, plain[1].db);
  assert.strictEqual(p[2].at, 2);
  assert.ok(p[3].db >= plain[3].db + 3);
  assert.strictEqual(p[3].len, plain[3].len);
  // Shorter still, detached under a slur, held for its full length.
  const q = play(1, { '0.0': { art: ['staccatissimo'] }, '0.1': { art: ['staccato'], slurStart: true }, '0.2': { slurStop: true }, '0.3': { art: ['tenuto'] } }).notes;
  assert.ok(q[0].len < p[1].len && q[1].len > p[1].len && q[3].len === 1);
});

test('in a fast piece dots and wedges still leave a note time to sound', () => {
  const p = Expression.perform(piece(1, { '0.0': { art: ['staccatissimo'] }, '0.1': { art: ['staccato'] } }), { spb: 0.22 }).notes;
  near(p[0].len, 0.12); near(p[1].len, 0.16);
  const fast = Expression.perform(piece(1, { '0.0': { art: ['staccatissimo'] } }), { spb: 0.1 }).notes;
  near(fast[0].len, 0.09); // never into the next note
});

test('dynamics and hairpins shape the loudness', () => {
  const L = Expression.LEVELS;
  const base = firsts(play(1))[0];
  // p, a crescendo over bar 2 to the f of bar 3.
  const db = firsts(play(4, {}, [{ kind: 'dynamic', text: 'p', at: 0 }, { kind: 'hairpin', type: 'cresc', at: 4, to: 7.8 }, { kind: 'dynamic', text: 'f', at: 8 }]));
  near(db[0], base + L.p); near(db[1], base + L.p); near(db[2], base + L.f); near(db[3], base + L.f);
  const mid = play(4, {}, [{ kind: 'dynamic', text: 'p', at: 0 }, { kind: 'hairpin', type: 'cresc', at: 4, to: 7.8 }, { kind: 'dynamic', text: 'f', at: 8 }]).notes.slice(4, 8).map(n => n.db);
  assert.ok(mid[2] > mid[0] - 1 && mid[3] > mid[1] + 3, 'it grows note by note');
  // ">" with nothing after it: one step softer, and it stays there.
  const soft = firsts(play(3, {}, [{ kind: 'hairpin', type: 'dim', at: 0, to: 3.8 }]));
  assert.ok(soft[1] < base - 3 && soft[1] === soft[2]);
  // "< >" comes back to where it began.
  const swell = firsts(play(3, {}, [{ kind: 'hairpin', type: 'cresc', at: 0, to: 3.8 }, { kind: 'hairpin', type: 'dim', at: 4, to: 7.8 }]));
  assert.ok(swell[1] > base + 3); near(swell[2], base);
});

test('a repeat starts at its own loudness again', () => {
  const res = piece(2, {}, [{ kind: 'hairpin', type: 'dim', at: 4, to: 7.8 }]);
  res.bars[1].endRepeat = true;
  const db = firsts(Expression.perform(Order.arrange(res), { spb: 1 }));
  assert.strictEqual(db.length, 4);
  assert.strictEqual(db[2], db[0]);
});

test('1st time f, 2nd time p', () => {
  const res = piece(3, {}, [{ kind: 'word', type: 'pass', levels: { 1: 'f', 2: 'p' }, at: 0 }]);
  res.bars[1].endRepeat = true;
  const db = firsts(Expression.perform(Order.arrange(res), { spb: 1 }));
  const L = Expression.LEVELS, base = db[0] - L.f;
  db.forEach((v, i) => near(v, base + [L.f, L.f, L.p, L.p, L.p][i]));
});

test('sfz and fp', () => {
  const plain = play(2).notes, s = play(2, {}, [{ kind: 'dynamic', text: 'sfz', at: 1 }]).notes, f = play(2, {}, [{ kind: 'dynamic', text: 'fp', at: 4 }]).notes;
  assert.ok(s[1].db > plain[1].db + 5 && s[2].db === plain[2].db);
  assert.ok(f[4].db > plain[4].db + 3 && f[5].db < plain[5].db - 6);
});

test('a fermata holds, rit. slows down, a tempo takes it back', () => {
  const h = play(2, { '0.3': { art: ['fermata'] } });
  assert.ok(h.notes[4].at >= 4.75 && h.notes[3].len > 1.5);
  near(h.notes[5].at - h.notes[4].at, 1);
  const r = play(4, {}, [{ kind: 'word', type: 'rit', amount: 1, at: 4 }, { kind: 'word', type: 'atempo', at: 8 }]);
  const gaps = r.notes.slice(1).map((n, i) => n.at - r.notes[i].at);
  near(gaps[0], 1); near(gaps[9], 1);
  assert.ok(gaps[7] > gaps[5] && gaps[5] > gaps[4] && gaps[7] < 1.6);
  // The clock runs both ways, also inside the rit.
  for (const b of [0.5, 5.3, 7.9, 9]) near(r.clock.beatAt(r.clock.at(b)), b);
});

test('ornaments: trill, turn, rolled chord, grace note', () => {
  const chord = [60, 64, 67].map(m => ({ midi: m, name: OMR.noteName(m) }));
  const p = play(2, { '0.0': { art: ['trill'] }, '0.2': { art: ['turn'] }, '1.0': { art: ['arpeggio'], pitches: chord }, '1.2': { grace: [61] } }).notes;
  const at = (a, b) => p.filter(n => n.at >= a - 0.2 && n.at < b).map(n => n.midi);
  assert.deepStrictEqual(at(0, 0.45).slice(0, 4), [60, 62, 60, 62]);
  assert.deepStrictEqual(at(2, 2.6), [64, 62, 60, 62]);
  const roll = p.filter(n => n.at >= 4 && n.at < 4.5);
  assert.deepStrictEqual(roll.map(n => n.midi), [60, 64, 67]);
  assert.ok(roll[0].at < roll[1].at && roll[1].at < roll[2].at);
  assert.deepStrictEqual(at(6, 6.5), [61, 62]);
});

test('with expression off every note is played alike', () => {
  const res = piece(1, { '0.1': { art: ['staccato', 'accent'] } }, [{ kind: 'dynamic', text: 'pp', at: 0 }]);
  const p = Expression.perform(res, { spb: 0.5, expression: false });
  assert.deepStrictEqual(p.notes.map(n => [n.at, n.db]), [[0, 0], [0.5, 0], [1, 0], [1.5, 0]]);
  assert.ok(p.notes.every(n => n.len === p.notes[0].len));
});

test('8va: the notes under the line sound an octave higher', () => {
  const page = read('coda.png');
  const answer = JSON.parse(fs.readFileSync(fixture('coda.answer.json'), 'utf8'));
  const bar3 = answer.events.filter(e => e.measure === 2 && e.hand === 'right');
  answer.words.push({ kind: 'word', type: 'octave', shift: 1, text: '8va', x0: bar3[0].x - 5, x1: bar3[1].x + 5, y0: 60, y1: 75 });
  const before = OMR.combine(page, Object.assign({}, answer, { words: [] })), after = OMR.combine(page, answer);
  const tones = r => r.events.filter(e => e.type === 'note').map(e => e.midi);
  const moved = tones(after).map((m, i) => m - tones(before)[i]).filter(Boolean);
  assert.deepStrictEqual(moved, [12, 12]);
});
