// Recognition tests: each fixture is a rendered score (some blurred, rotated,
// noisy or photo-like) with the notes it contains as "midi:beats" / "R:beats".
// Run with: node --test music-sheet-player/tests
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const OMR = require('../omr.js');
const readPng = require('./png.cjs');

const dir = path.join(__dirname, 'fixtures');
for (const file of fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort()) {
  const name = file.replace(/\.json$/, '');
  test(`recognizes ${name}`, () => {
    const { expected } = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
    const img = readPng(path.join(dir, name + '.png'));
    const res = OMR.recognize(img.rgba, img.width, img.height);
    const got = res.events.map(e => (e.type === 'note' ? `${e.midi}:${e.beats}` : `R:${e.beats}`));
    assert.deepStrictEqual(got, expected);
  });
}

test('the demo score reads exactly', () => {
  const img = readPng(path.join(__dirname, '..', 'demo.png'));
  const res = OMR.recognize(img.rgba, img.width, img.height);
  assert.strictEqual(res.staves.length, 4);
  assert.strictEqual(res.staves[0].clef, 'treble');
  assert.deepStrictEqual(res.staves[0].key, { type: 'sharp', count: 1 });
  const notes = res.events.filter(e => e.type === 'note');
  assert.strictEqual(notes.length, 53);
  assert.deepStrictEqual(notes.slice(0, 6).map(e => e.name), ['D4', 'G4', 'G4', 'A4', 'B4', 'B4']);
});

test('a reading sent as JSON joins the AI reader as before', () => {
  const img = readPng(path.join(__dirname, '..', 'demo-piano.png'));
  const page = OMR.recognize(img.rgba, img.width, img.height);
  const sent = JSON.parse(OMR.pack(page));
  // The picture that was read was half the size of the one shown.
  const local = OMR.unpack(sent, 0.5), a = page.toImage(100, 200), b = local.toImage(100, 200), back = local.fromImage(b.x, b.y);
  assert.ok(Math.abs(b.x - 2 * a.x) < 0.1 && Math.abs(b.y - 2 * a.y) < 0.1 && Math.abs(back.x - 100) < 0.01);
  const answer = { staves: [{ hand: 'right', clef: 'treble', time: '4/4' }, { hand: 'left', clef: 'bass', time: '4/4' }], events: page.events.filter(e => e.type === 'note').map(e => ({ ...e, ...page.toImage(e.x, e.y), pitches: e.pitches.map(p => ({ midi: p.midi, name: p.name })) })), words: [], dynamics: [] };
  const joined = OMR.combine(OMR.unpack(sent), answer), before = OMR.combine(page, answer);
  assert.deepStrictEqual(joined.events.map(e => [e.staff, e.start, e.name]), before.events.map(e => [e.staff, e.start, e.name]));
  // Without a reading of the page the notes are still there.
  assert.strictEqual(OMR.combine(OMR.unpack(null), answer).events.length, answer.events.length);
});

test('a blank page reports no staff', () => {
  const w = 400, h = 200;
  const res = OMR.recognize(new Uint8Array(w * h).fill(255), w, h);
  assert.strictEqual(res.staves.length, 0);
  assert.strictEqual(res.events.length, 0);
  assert.ok(res.warnings.length > 0);
});

test('note names', () => {
  assert.strictEqual(OMR.noteName(60), 'C4');
  assert.strictEqual(OMR.noteName(66), 'F#4');
  assert.strictEqual(OMR.noteName(70), 'Bb4');
});

// Piano music: a treble and a bass staff joined by a brace. Each fixture
// lists the notes of each hand ("midi+midi:beats" for chords).
const pianoDir = path.join(__dirname, 'fixtures-piano');
const chordToken = e => (e.type === 'note' ? e.pitches.map(p => p.midi).sort((a, b) => a - b).join('+') + ':' + e.beats : 'R:' + e.beats);
for (const file of fs.readdirSync(pianoDir).filter(f => f.endsWith('.json')).sort()) {
  const name = file.replace(/\.json$/, '');
  test(`reads both hands of ${name}`, () => {
    const { hands } = JSON.parse(fs.readFileSync(path.join(pianoDir, file), 'utf8'));
    const img = readPng(path.join(pianoDir, name + '.png'));
    const res = OMR.recognize(img.rgba, img.width, img.height);
    assert.ok(res.systems.length > 0 && res.systems.every(s => s.staves.length === 2), 'staves paired into piano systems');
    const got = { right: [], left: [] };
    for (const e of res.events) got[e.hand].push(chordToken(e));
    assert.deepStrictEqual(got.right, hands.rh);
    assert.deepStrictEqual(got.left, hands.lh);
    // The hands stay in step: each bar starts at the same beat in both.
    for (const sys of res.systems) {
      const starts = sys.staves.map(idx => {
        const m = new Map();
        for (const e of res.events) if (e.staff === idx && !m.has(e.measure)) m.set(e.measure, e.start);
        return [...m.values()];
      });
      assert.deepStrictEqual(starts[0], starts[1]);
    }
  });
}

test('single-line music is not paired into piano systems', () => {
  const img = readPng(path.join(__dirname, '..', 'demo.png'));
  const res = OMR.recognize(img.rgba, img.width, img.height);
  assert.ok(res.systems.every(s => s.staves.length === 1));
  // Lines play one after another.
  let prev = -1;
  for (const e of res.events) { assert.ok(e.start >= prev); prev = e.start; }
});

// A piano page made of copies of a fixture, one below the other, to paint on.
function pianoSheet(copies, above) {
  const img = readPng(path.join(pianoDir, 'twinkle_alberti.png'));
  const width = img.width, height = above + copies * img.height;
  const rgba = new Uint8ClampedArray(width * height * 4).fill(255);
  for (let c = 0; c < copies; c++) rgba.set(img.rgba.subarray(0, width * img.height * 4), (above + c * img.height) * width * 4);
  const fill = (x0, y0, x1, y1, v) => {
    for (let y = y0; y < y1; y++) rgba.fill(v, (y * width + x0) * 4, (y * width + x1) * 4);
    for (let k = 3; k < rgba.length; k += 4) rgba[k] = 255;
  };
  return { rgba, width, height, fill };
}

test('staves that lost their brace and clef in the dark are paired like the others', () => {
  const img = pianoSheet(2, 0);
  for (const top of [0, 390]) img.fill(0, top, 150, top + 330, 255);
  const res = OMR.recognize(img.rgba, img.width, img.height);
  assert.deepStrictEqual(res.systems.map(s => s.staves), [[0, 1], [2, 3], [4, 5], [6, 7]]);
});

test('the ledger lines of a run of high notes are no staff', () => {
  const img = pianoSheet(1, 100);
  for (let line = 1; line <= 5; line++) for (let i = 0; i < 12; i++) {
    const x = 300 + i * 25, y = Math.round(160 - line * 13.27);
    img.fill(x, y, x + 22, y + 2, 0);
  }
  const res = OMR.recognize(img.rgba, img.width, img.height);
  assert.deepStrictEqual(res.systems.map(s => s.staves), [[0, 1], [2, 3]]);
});

// The AI reader's notes are put on the page's own barlines: a bar it ran
// short (a dropped note) takes the page's reading, and the hands stay together.
test('a second reader missing a note keeps the hands together', () => {
  const staff = (index, top, clef, hand) => ({
    index, left: 0, right: 400, headerEnd: 0, clef, hand, key: { type: null, count: 0 }, time: '4/4',
    lines: [0, 1, 2, 3, 4].map(i => [top + 20 * i, top + 20 * i]), bars: [100, 200, 300, 400], repeats: [], voltas: []
  });
  const half = (staffIdx, x, k, midi) => ({
    type: 'note', beats: 2, base: 2, staff: staffIdx, x, y: 0,
    pitches: [{ midi, name: OMR.noteName(midi), x, y: 0, k }], midi, name: OMR.noteName(midi)
  });
  // Page reading: four bars of two half notes in each hand.
  const local = {
    staves: [staff(0, 0, 'treble', 'right'), staff(1, 200, 'bass', 'left')],
    systems: [{ staves: [0, 1] }], space: 20, scale: 1, tempo: null,
    toImage: (x, y) => ({ x, y }), fromImage: (x, y) => ({ x, y }), events: []
  };
  for (let b = 0; b < 4; b++) {
    local.events.push(half(0, b * 100 + 30, 4, 71), half(0, b * 100 + 70, 3, 72));
    local.events.push(half(1, b * 100 + 30, 4, 50), half(1, b * 100 + 70, 4, 50));
  }
  for (const e of local.events) e.y = e.pitches[0].y = local.staves[e.staff].lines[2][0];
  // Second reader: same notes, but the right hand's bar 2 lost its second note.
  const ext = { engine: 'homr', staves: [{ hand: 'right', clef: 'treble', key: { type: 'sharp', count: 2 } }, { hand: 'left', clef: 'bass', key: { type: 'sharp', count: 2 } }], events: [] };
  for (const e of local.events) {
    const hand = e.staff === 0 ? 'right' : 'left';
    if (hand === 'right' && e.x === 170) continue;
    const m = Math.floor(e.x / 100), start = m * 4 + (e.x % 100 > 50 ? 2 : 0);
    ext.events.push({ type: 'note', beats: 2, hand, measure: m, x: e.x + 3, y: e.y, start, starts: [start],
      pitches: e.pitches.map(p => Object.assign({}, p, { midi: p.midi + 1, x: p.x + 3 })) });
  }
  const res = OMR.mergeExternal(local, ext);
  assert.ok(res);
  assert.strictEqual(res.measures, 4);
  assert.strictEqual(res.filledBars, 1);
  const rh = res.events.filter(e => e.hand === 'right'), lh = res.events.filter(e => e.hand === 'left');
  assert.deepStrictEqual(rh.map(e => e.start), [0, 2, 4, 6, 8, 10, 12, 14]);
  assert.deepStrictEqual(lh.map(e => e.start), [0, 2, 4, 6, 8, 10, 12, 14]);
  // The filled note is spelled with the second reader's key (C sharp).
  assert.strictEqual(rh[3].midi, 73);
});

// The AI reader's own bars, repeats and endings are kept; a note value it
// misread (a bar that doesn't add up in one hand) is put right.
test('second reader: misread value fixed, repeats kept', () => {
  const ev = (hand, measure, start, beats, midi) => ({ type: midi ? 'note' : 'rest', hand, staff: hand === 'right' ? 0 : 1, measure, start, starts: [start], beats,
    pitches: midi ? [{ midi, name: OMR.noteName(midi) }] : undefined });
  // 3/8 with a pickup: bar 0 = two sixteenths; bar 1 has six sixteenths but
  // the first was read as an eighth; bar 2 is the end of a repeat.
  const ext = { staves: [{ hand: 'right', time: '3/8' }, { hand: 'left', time: '3/8' }], playOrder: [1, 2, 3, 1, 2, 3], events: [
    ev('right', 0, 0, 0.25, 76), ev('right', 0, 0.25, 0.25, 75), ev('left', 0, 0, 0.5),
    ev('right', 1, 0.5, 0.5, 76), ev('right', 1, 1, 0.25, 75), ev('right', 1, 1.25, 0.25, 76), ev('right', 1, 1.5, 0.25, 71), ev('right', 1, 1.75, 0.25, 74), ev('right', 1, 2, 0.25, 72),
    ev('left', 1, 0.5, 1.5),
    ev('right', 2, 2.25, 0.5, 69), ev('right', 2, 2.75, 1, null), ev('left', 2, 2.25, 0.25, 45), ev('left', 2, 2.5, 0.25, 52), ev('left', 2, 2.75, 0.25, 57), ev('left', 2, 3, 0.75)
  ] };
  const res = OMR.repairExternal(ext);
  assert.strictEqual(res.fixedValues, 1);
  assert.strictEqual(res.events[3].beats, 0.25);
  assert.ok(res.pickup);
  assert.strictEqual(res.totalBeats, 2 * (0.5 + 1.5 + 1.5));
  // The C after the fix ends bar 1 exactly; bar 2 starts at 2.0 and is played twice.
  assert.deepStrictEqual(res.events[8].starts, [1.75, 5.25]);
  assert.deepStrictEqual(res.events[10].starts, [2, 5.5]);
});

// The page's metronome number (it knows a dotted note) wins; the AI
// reader's tempo word is kept with it, and used alone when there is none.
test('tempo: page number first, AI reader word kept', () => {
  assert.deepStrictEqual(OMR.pickTempo({ bpm: 90 }, { bpm: 132, text: 'Allegro' }), { bpm: 90, text: 'Allegro' });
  assert.deepStrictEqual(OMR.pickTempo(null, { bpm: 132, text: 'Allegro' }), { bpm: 132, text: 'Allegro' });
  assert.deepStrictEqual(OMR.pickTempo({ bpm: 89 }, null), { bpm: 89 });
  assert.strictEqual(OMR.pickTempo(null, null), null);
});

// A page as it comes in a small screenshot: shrunk until the staff lines are
// pale grey and the staff space is about 9 pixels.
function smallCopy(img, f) {
  const w = Math.floor(img.width * f), h = Math.floor(img.height * f), out = new Uint8Array(w * h);
  // Every small pixel takes in a little more than its own area (blur).
  const r = 1.1 / f;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let sum = 0, n = 0;
    const cx = (x + 0.5) / f, cy = (y + 0.5) / f;
    for (let yy = Math.max(0, Math.round(cy - r)); yy < Math.min(img.height, cy + r); yy++) {
      for (let xx = Math.max(0, Math.round(cx - r)); xx < Math.min(img.width, cx + r); xx++) { sum += img.rgba[(yy * img.width + xx) * 4]; n++; }
    }
    out[y * w + x] = n ? Math.round(sum / n) : 255;
  }
  return { gray: out, width: w, height: h };
}

for (const [file, space] of [['demo.png', 9], ['demo-piano.png', 9]]) {
  test(`reads ${file} as a small, pale screenshot`, () => {
    const img = readPng(path.join(__dirname, '..', file));
    const full = OMR.recognize(img.rgba, img.width, img.height);
    const small = smallCopy(img, space / (full.space / full.scale));
    const res = OMR.recognize(small.gray, small.width, small.height);
    const list = r => r.events.map(e => `${e.staff}:${e.type === 'note' ? e.pitches.map(p => p.midi).sort().join('+') : 'R'}:${e.beats}`);
    assert.strictEqual(res.staves.length, full.staves.length);
    const got = list(res), want = list(full);
    const alike = want.filter(e => got.includes(e)).length;
    assert.ok(Math.abs(got.length - want.length) <= 0.05 * want.length && alike >= 0.95 * want.length, `${alike} of ${want.length} notes and rests alike, ${got.length} read`);
  });
}

// ---------- several pages ----------

// What the server gives for a page of one staff in 3/4: notes as [midi,
// beats] bar by bar, x from left to right, on a staff at y = 100.
function pageAnswer(bars, more = {}) {
  const events = [];
  let start = 0;
  bars.forEach((notes, m) => {
    let off = 0;
    notes.forEach(([midi, beats, extra], i) => {
      const x = 100 + m * 200 + i * 40;
      events.push(Object.assign({ type: 'note', beats, staff: 0, measure: m, off, start: start + off, starts: [start + off], x, y: 100, pitches: [{ midi, name: OMR.noteName(midi), x, y: 100 }], midi, name: OMR.noteName(midi), hand: null }, extra));
      off += beats;
    });
    start += off;
  });
  return Object.assign({
    staves: [{ index: 0, clef: 'treble', key: { type: null, count: 0 }, time: null, hand: null, bars: [] }], systems: [{ staves: [0] }], events,
    bars: bars.map(notes => ({ len: notes.reduce((a, n) => a + n[1], 0), time: null, startRepeat: false, endRepeat: false })), words: [], dynamics: [], tempo: null, warnings: []
  }, more);
}
const pageOf = (width = 1000) => {
  const lines = [80, 90, 100, 110, 120].map(y => [y, y]);
  return { width, height: 400, scale: 1, skew: 0, space: 10, staves: [{ index: 0, left: 50, right: 900, lines, clef: 'treble', key: { type: null, count: 0 }, bars: [], hand: null }], systems: [{ staves: [0] }], events: [], marks: [], warnings: [] };
};
const bar = (...midis) => midis.map(m => [m, 1]);

test('pages: one piece, one below the other, bars counted on', () => {
  const one = pageAnswer([bar(60, 62, 64), bar(65, 67, 69)], { tempo: { bpm: 120, text: 'Allegro' }, dynamics: [{ text: 'p', measure: 0, off: 0, x: 100, y: 130 }] });
  one.staves[0].time = '3/4';
  for (const b of one.bars) b.time = '3/4';
  const two = pageAnswer([bar(71, 72, 74)], { tempo: { bpm: 60 }, dynamics: [{ text: 'f', measure: 0, off: 1, x: 140, y: 130 }] });
  // The second page was read at twice the size it is shown at.
  const res = OMR.combinePages([{ local: OMR.unpack(pageOf(), 1), srv: one, f: 1, y: 0 }, { local: OMR.unpack(pageOf(), 2), srv: two, f: 2, y: 400 }]);
  assert.deepStrictEqual(res.events.map(e => [e.start, e.midi, e.bar, e.staff]), [[0, 60, 0, 0], [1, 62, 0, 0], [2, 64, 0, 0], [3, 65, 1, 0], [4, 67, 1, 0], [5, 69, 1, 0], [6, 71, 2, 1], [7, 72, 2, 1], [8, 74, 2, 1]]);
  assert.strictEqual(res.totalBeats, 9);
  assert.strictEqual(res.tempo.bpm, 120);
  assert.deepStrictEqual([res.staves.length, res.systems], [2, [{ staves: [0] }, { staves: [1] }]]);
  assert.deepStrictEqual([res.staves[1].lines[0], res.staves[1].right, res.staves[1].time], [[440, 440], 450, '3/4']);
  assert.deepStrictEqual([res.events[6].x, res.events[6].y, res.events[6].pitches[0].y], [50, 450, 450]);
  assert.deepStrictEqual(res.dynamics.map(d => [d.text, d.bar]), [['p', 0], ['f', 2]]);
});

test('pages: repeats and D.C. al Fine go across', () => {
  const one = pageAnswer([bar(60, 60, 60), bar(62, 62, 62)], { words: [{ type: 'fine', text: 'Fine', x0: 440, x1: 480, y0: 130, y1: 140 }] });
  one.bars[1].startRepeat = true;
  const two = pageAnswer([bar(64, 64, 64), bar(65, 65, 65)], { words: [{ type: 'jump', to: 'start', al: 'fine', text: 'D.C. al Fine', x0: 400, x1: 480, y0: 130, y1: 140 }] });
  two.bars[0].endRepeat = true;
  const res = OMR.combinePages([one, two].map((srv, i) => ({ local: OMR.unpack(pageOf(), 1), srv, f: 1, y: 400 * i })));
  assert.deepStrictEqual(res.playOrder, [1, 2, 3, 2, 3, 4, 1, 2]);
  assert.deepStrictEqual(res.warnings, []);
});

test('pages: a note tied to the next page is struck once', () => {
  const pages = (first, second) => [first, second].map((srv, i) => ({ local: OMR.unpack(pageOf(), 1), srv, f: 1, y: 400 * i }));
  const notes = res => res.events.map(e => [e.start, e.midi, e.beats]);
  const one = () => pageAnswer([[[60, 1], [62, 2, { slurStart: true }]]]);
  const tied = OMR.combinePages(pages(one(), pageAnswer([[[62, 2, { slurStop: true }], [64, 1]]])));
  assert.deepStrictEqual(notes(tied), [[0, 60, 1], [1, 62, 4], [5, 64, 1]]);
  assert.strictEqual(tied.totalBeats, 6);
  // Another note at the end of the curve: a slur.
  const slur = OMR.combinePages(pages(one(), pageAnswer([[[64, 2, { slurStop: true }], [64, 1]]])));
  assert.strictEqual(slur.events.length, 4);
});
