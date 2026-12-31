// How a recognized score is played: turns the notes and the marks on the
// page into what the piano does. No sound and no page here, only numbers,
// so it also runs in tests.
//
//   perform(result, { spb, expression }) -> { notes, spans, clock, end }
//
// notes: every key that is struck: { i (event), midi, at, len, db, damp }
// with times in seconds from the first beat, loudness in dB against a plain
// mf note, and damp, how fast the sound stops after len (seconds; null for
// the usual ringing on). spans: when each written event sounds, to light it
// up. clock.at(beat) and clock.beatAt(seconds) go between the beats of the
// score and the time they fall on (rit., accel. and holds bend it).
(function (global) {
  'use strict';

  const Order = typeof module !== 'undefined' && module.exports ? require('./order.js') : global.ScoreOrder;

  // Loudness of the dynamics in dB against mf. Closer together than on a
  // concert grand, so that a phone's speaker still brings out pp.
  const LEVELS = { ppp: -15, pp: -12, p: -8, mp: -4, mf: 0, f: 4, ff: 7, fff: 9 };
  const STEP = 4;                            // one dynamic step, for a hairpin with no letter after it
  const SUDDEN = { sf: 6, sfz: 6, fz: 6, rf: 5, rfz: 5, sfp: 6, fp: 4 };
  // A staccato dot makes a note short, not loud.
  const ACCENT = { accent: 3.5, marcato: 5, tenuto: 0.7 };
  // Weight of the beats: strong, medium, weak, between the beats.
  const BEAT = { strong: 2.2, medium: 0.8, weak: -1, off: -2 };
  // Share of its written value a note is held.
  const HELD = { plain: 0.95, staccato: 0.5, staccatissimo: 0.3, portato: 0.75, tenuto: 1, marcato: 0.85, slurEnd: 0.85 };
  // The shortest a note with a dot or a wedge sounds (seconds), as far as its
  // value leaves room: a piano string needs about that long to speak, and in
  // a fast piece the notes of a chord could not be told apart.
  const SHORTEST = { staccato: 0.16, staccatissimo: 0.12 };
  const near = (a, b, r = 1e-6) => Math.abs(a - b) < r;

  // ---------- beats of the bar ----------

  // Time signature -> { len, strong beats }: the beat lengths in quarter
  // notes, with the weight of each.
  function metre(time, barLength) {
    const m = /^(\d+)\/(\d+)$/.exec(time || '');
    let n, unit;
    if (m) { n = Number(m[1]); unit = 4 / Number(m[2]); }
    else if (time === 'C|') { n = 2; unit = 2; }
    else {
      const len = barLength || 4;
      if (near(len, 1.5)) { n = 3; unit = 0.5; }
      else { n = Math.max(1, Math.round(len)); unit = 1; }
    }
    let beat = unit, weights;
    if (unit < 1 && n > 3 && n % 3 === 0) {
      // 6/8, 9/8, 12/8: beats of three.
      beat = unit * 3;
      n /= 3;
    }
    if (n === 4) weights = ['strong', 'weak', 'medium', 'weak'];
    else if (n === 5) weights = ['strong', 'weak', 'weak', 'medium', 'weak'];
    else if (n === 6) weights = ['strong', 'weak', 'weak', 'medium', 'weak', 'weak'];
    else if (n === 7) weights = ['strong', 'weak', 'weak', 'medium', 'weak', 'medium', 'weak'];
    else if (n === 2 && beat > unit) weights = ['strong', 'medium'];
    else weights = Array.from({ length: n }, (_, i) => (i ? 'weak' : 'strong'));
    return { len: n * beat, beat, weights };
  }

  // How heavy a place in the bar is ('strong', 'medium', 'weak', 'off').
  function weightAt(met, pos) {
    const k = pos / met.beat;
    const i = Math.round(k);
    return near(k, i, 0.02) ? met.weights[((i % met.weights.length) + met.weights.length) % met.weights.length] : 'off';
  }

  // The metre of every bar, and where a short first bar begins in it.
  function metres(result) {
    const time = (result.staves || []).map(s => s.time).find(t => t && t !== 'digits');
    return result.bars.map((b, i) => {
      const met = metre(b.time || time, result.barLength);
      const prev = result.bars[i - 1];
      const opens = !prev || prev.endRepeat || b.startRepeat || (b.volta && b.volta !== prev.volta);
      return { met, from: opens && b.len < met.len - 1e-6 ? met.len - b.len : 0 };
    });
  }

  // ---------- where the marks fall ----------

  // The place in the music under x on a line of music: { bar, off }.
  // snap: take the note next to x when one is close (letters and words are
  // printed at their note).
  function placeAt(result, line, x, D, snap) {
    const p = line.find(q => x < q.x1) || line[line.length - 1];
    const points = new Map(); // off -> x
    for (const e of p.events) if (e.x != null) points.set(e.off, Math.min(points.has(e.off) ? points.get(e.off) : Infinity, e.x));
    const len = result.bars[p.bar].len;
    const list = [...points].map(([off, px]) => ({ off, x: px })).sort((a, b) => a.off - b.off);
    if (!list.length) return { bar: p.bar, off: 0 };
    if (snap) {
      const best = list.reduce((a, q) => (Math.abs(q.x - x) < Math.abs(a.x - x) ? q : a));
      if (Math.abs(best.x - x) < 2.5 * D) return { bar: p.bar, off: best.off };
      if (x < list[0].x) return { bar: p.bar, off: list[0].off };
    }
    list.push({ off: len, x: Math.max(p.x1, list[list.length - 1].x + 1) });
    if (x <= list[0].x) return { bar: p.bar, off: list[0].off };
    for (let i = 1; i < list.length; i++) if (x <= list[i].x) {
      const a = list[i - 1], b = list[i];
      return { bar: p.bar, off: a.off + (b.off - a.off) * (x - a.x) / Math.max(1, b.x - a.x) };
    }
    return { bar: p.bar, off: len };
  }

  // All marks of the score in one list, each at its written beat w (bars
  // counted as they stand on the page) and for one hand or both.
  function marksInTime(result, written) {
    const D = result.space || 20;
    const out = [];
    if ((result.marks || []).length) {
      const places = Order.places(result);
      for (const p of places) p.events = result.events.filter(e => e.bar === p.bar);
      const lineOf = m => {
        const system = m.staff != null && result.staves[m.staff] ? systemOfStaff(result, m.staff) : (Order.systemAt(result, (m.x0 + m.x1) / 2, (m.y0 + m.y1) / 2) || {}).system;
        return { line: places.filter(p => p.system === system), system };
      };
      const at = (line, x, snap) => { const q = placeAt(result, line, x, D, snap); return written[q.bar] + q.off; };
      for (const m of result.marks) {
        const { line } = lineOf(m);
        if (!line.length) continue;
        const hand = m.both || m.staff == null ? null : handOf(result, m.staff);
        if (m.kind === 'hairpin') {
          const w0 = at(line, m.x0 + 0.5 * D, true), w1 = at(line, m.x1 - 0.2 * D, false);
          if (w1 > w0 + 0.1) out.push({ kind: m.type, w: w0, to: w1, hand });
        } else if (m.kind === 'dynamic') out.push({ kind: 'dyn', text: m.text, w: at(line, m.x + 0.4 * D, true), hand });
        else if (m.kind === 'word' && (m.type === 'cresc' || m.type === 'dim')) out.push({ kind: m.type, w: at(line, m.x0 + 0.8 * D, true), to: null, hand: null });
        else if (m.kind === 'word') out.push({ kind: m.type, amount: m.amount || 1, levels: m.levels, w: at(line, m.x0 + 0.8 * D, true), hand: null });
      }
    }
    // Letters the other reader saw and this page's reading did not (they
    // come with the note they stand at).
    for (const d of result.dynamics || []) {
      if (d.bar == null || written[d.bar] == null) continue;
      const w = written[d.bar] + d.off;
      const twin = out.find(o => o.kind === 'dyn' && Math.abs(o.w - w) <= (o.text === d.text ? 2.01 : 0.6));
      if (twin) { if (twin.text !== d.text) twin.text = d.text; } else out.push({ kind: 'dyn', text: d.text, w, hand: null });
    }
    const passes = out.filter(m => m.kind === 'pass');
    return out.filter(m => m.kind !== 'dyn' || !passes.some(p => Math.abs(p.w - m.w) < 2.01)).sort((a, b) => a.w - b.w);
  }

  function systemOfStaff(result, idx) {
    const systems = result.systems && result.systems.length ? result.systems : result.staves.map((_, i) => ({ staves: [i] }));
    return systems.findIndex(s => s.staves.includes(idx));
  }
  function handOf(result, idx) { const s = result.staves[idx]; return (s && s.hand) || null; }

  // ---------- loudness ----------

  // The loudness along the written music for one hand, as points
  // [{ w, db }] with straight lines between them (two points at one w are
  // a sudden change). pass: which time through ("1st time f, 2nd time p").
  function loudness(marks, hand, total, barLen, pass) {
    const mine = marks.filter(m => !m.hand || !hand || m.hand === hand);
    const level = m => {
      if (m.kind === 'pass') {
        // Only a second time is named: before it, the mark says nothing.
        if (pass < 2 && !m.levels[1]) return null;
        return LEVELS[m.levels[Math.min(pass, 2)]];
      }
      if (m.text === 'fp' || m.text === 'sfp') return LEVELS.p;
      return LEVELS[m.text];
    };
    const letters = mine.filter(m => (m.kind === 'dyn' || m.kind === 'pass') && level(m) != null);
    const swells = mine.filter(m => m.kind === 'cresc' || m.kind === 'dim');
    const points = [{ w: 0, db: 0 }];
    let db = 0, w = 0;
    const steps = [...letters.map(m => ({ w: m.w, set: level(m) })), ...swells.map(m => ({ w: m.w, swell: m }))].sort((a, b) => a.w - b.w || (a.swell ? 1 : -1));
    for (let i = 0; i < steps.length; i++) {
      const s = steps[i];
      if (s.w < w - 1e-6 && s.swell) s.w = w; // overlaps the swell before
      if (s.swell) {
        const m = s.swell, up = m.kind === 'cresc';
        // It leads to the next letter, if that fits its direction and is
        // not far off; otherwise one step.
        const nextLetter = steps.slice(i + 1).find(o => o.set != null && o.w > s.w + 1e-6);
        const nextSwell = steps.slice(i + 1).find(o => o.swell && o.w > s.w + 1e-6);
        let to = m.to;
        if (to == null) {
          // The word "cresc.": up to the next mark, at most four bars.
          to = Math.min(s.w + 4 * barLen, total, nextLetter ? nextLetter.w : Infinity, nextSwell ? nextSwell.w : Infinity);
        } else if (nextLetter && nextLetter.w < to - 1e-6 && nextLetter.w > s.w + 0.5 * (to - s.w)) to = nextLetter.w;
        if (to <= s.w + 1e-6) continue;
        const goal = nextLetter && nextLetter.w <= to + barLen + 1e-6 && (!nextSwell || nextSwell.w >= nextLetter.w - 1e-6) && (up ? nextLetter.set > db : nextLetter.set < db) ? nextLetter.set : null;
        const size = to - s.w > 1.5 * barLen ? 1.4 * STEP : STEP;
        let end = goal != null ? goal : db + (up ? size : -size);
        end = Math.max(LEVELS.ppp, Math.min(LEVELS.fff, end));
        points.push({ w: s.w, db }, { w: to, db: end });
        db = end;
        w = to;
      } else {
        if (s.w < w - 1e-6) { points.push({ w, db: s.set }); db = s.set; continue; }
        points.push({ w: s.w, db }, { w: s.w, db: s.set });
        db = s.set;
        w = s.w;
      }
    }
    points.push({ w: Math.max(total, w), db });
    return points;
  }

  function along(points, w) {
    // The last point at or before w (so a letter counts for its own note).
    let k = 0;
    while (k + 1 < points.length && points[k + 1].w <= w + 1e-6) k++;
    const a = points[k], b = points[k + 1];
    if (!b || b.w - a.w < 1e-6) return a.db;
    return a.db + (b.db - a.db) * (w - a.w) / (b.w - a.w);
  }

  // ---------- time ----------

  // Speed along the written music (1 = the set tempo): a list of
  // { w0, w1, f0, f1 }.
  function speeds(marks, result, written, total) {
    const barLen = result.barLength || 4;
    const words = marks.filter(m => m.kind === 'rit' || m.kind === 'accel' || m.kind === 'atempo');
    const out = [];
    let speed = 1;
    const barEnds = result.bars.map((b, i) => written[i] + b.len);
    words.forEach((m, i) => {
      if (m.kind === 'atempo') { speed = 1; return; }
      const next = words[i + 1];
      const holds = result.events.filter(e => (e.art || []).includes('fermata')).map(e => written[e.bar] + e.off + inBar(e)).filter(w => w > m.w + 1e-6);
      // A part's end stops it too.
      const partEnd = result.bars.findIndex((b, k) => barEnds[k] > m.w + 1e-6 && (b.endRepeat || b.jump || b.fine || k === result.bars.length - 1));
      const limits = [next ? next.w : Infinity, holds.length ? Math.min(...holds) : Infinity, partEnd >= 0 ? barEnds[partEnd] : total];
      let to = Math.min(...limits);
      const back = next && next.kind === 'atempo' && to === next.w;
      if (to - m.w > (back ? 8 : 4) * barLen) {
        // Nothing says how far it goes: to the end of the next bar.
        to = barEnds.find(w => w >= m.w + barLen - 1e-6) || total;
      }
      if (to <= m.w + 1e-6) return;
      const goal = m.kind === 'rit' ? Math.max(0.45, speed * (1 - 0.32 * m.amount)) : Math.min(1.6, speed * (1 + 0.25 * m.amount));
      out.push({ w0: m.w, w1: to, f0: speed, f1: goal });
      // Faster stays faster until "a tempo"; after a rit. the beat is back.
      if (m.kind === 'accel') { const until = words.slice(i + 1).find(o => o.kind !== 'accel'); out.push({ w0: to, w1: until ? until.w : total, f0: goal, f1: goal }); speed = goal; } else speed = 1;
    });
    return out;
  }
  const speedAt = (list, w) => { const s = list.find(o => w >= o.w0 - 1e-6 && w < o.w1 - 1e-6); return s ? s.f0 + (s.f1 - s.f0) * (w - s.w0) / Math.max(1e-6, s.w1 - s.w0) : 1; };

  // The clock: beats of the performance -> beats of the set tempo.
  function makeClock(visits, bars, written, speedList, holds, spb) {
    const pts = [{ b: 0, t: 0 }];
    const push = (b, t) => pts.push({ b, t });
    let t = 0;
    visits.forEach((v, k) => {
      const len = bars[v.bar].len, w0 = written[v.bar];
      const stops = holds.filter(h => h.visit === k).sort((a, b) => a.off - b.off);
      const bent = speedList.some(s => s.w0 < w0 + len - 1e-6 && s.w1 > w0 + 1e-6);
      const cuts = new Set([0, len]);
      if (bent) for (let q = 0.125; q < len; q += 0.125) cuts.add(q);
      for (const h of stops) cuts.add(Math.min(len, h.off));
      const grid = [...cuts].sort((a, b) => a - b);
      for (let i = 0; i < grid.length; i++) {
        if (i) { t += (grid[i] - grid[i - 1]) / speedAt(speedList, w0 + (grid[i] + grid[i - 1]) / 2); push(v.start + grid[i], t); }
        const extra = Math.max(0, ...stops.filter(h => near(Math.min(len, h.off), grid[i])).map(h => h.extra));
        if (extra) { t += extra; push(v.start + grid[i], t); }
      }
    });
    const at = b => {
      if (b <= 0) return b * spb;
      let lo = 0, hi = pts.length - 1;
      if (b >= pts[hi].b) return (pts[hi].t + b - pts[hi].b) * spb;
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (pts[m].b <= b + 1e-9) lo = m; else hi = m; }
      const p = pts[lo], q = pts[hi];
      return (p.t + (q.b - p.b < 1e-9 ? 0 : (q.t - p.t) * (b - p.b) / (q.b - p.b))) * spb;
    };
    const beatAt = s => {
      const x = s / spb;
      if (x <= 0) return x;
      let lo = 0, hi = pts.length - 1;
      if (x >= pts[hi].t) return pts[hi].b + x - pts[hi].t;
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (pts[m].t <= x) lo = m; else hi = m; }
      const p = pts[lo], q = pts[hi];
      return p.b + (q.t - p.t < 1e-9 ? 0 : (q.b - p.b) * (x - p.t) / (q.t - p.t));
    };
    return { at, beatAt };
  }

  // ---------- notes ----------

  const inBar = e => (e.written != null ? e.written : e.beats);

  // The next note of the key above (up) or below a note.
  function neighbour(midi, up, key) {
    const sharps = [6, 1, 8, 3, 10, 5, 0], flats = [10, 3, 8, 1, 6, 11, 4];
    const scale = new Set([0, 2, 4, 5, 7, 9, 11]);
    const n = (key && key.count) || 0;
    for (let i = 0; i < n; i++) {
      if (key.type === 'sharp') { scale.delete((sharps[i] + 11) % 12); scale.add(sharps[i]); }
      if (key.type === 'flat') { scale.delete((flats[i] + 1) % 12); scale.add(flats[i]); }
    }
    for (let d = 1; d <= 3; d++) { const m = midi + (up ? d : -d); if (scale.has(((m % 12) + 12) % 12)) return m; }
    return midi + (up ? 2 : -2);
  }

  // Which notes are under a slur, and which one ends it: event -> 'in' | 'end'.
  function slurs(events) {
    const out = new Map(), byStaff = new Map();
    for (const e of events) { const k = e.hand || e.staff; if (!byStaff.has(k)) byStaff.set(k, []); byStaff.get(k).push(e); }
    for (const list of byStaff.values()) {
      list.sort((a, b) => a.bar - b.bar || a.off - b.off);
      let open = 0, since = 0;
      list.forEach((e, i) => {
        const ends = e.slurStop && open > 0;
        if (ends) open--;
        if (e.slurStart) { open++; since = i; }
        // A slur whose end was not read stops after a while.
        if (open && i - since > 24) open = 0;
        if (open) out.set(e, 'in'); else if (ends) out.set(e, 'end');
      });
    }
    return out;
  }

  function perform(result, options = {}) {
    const spb = options.spb || 60 / 96;
    const on = options.expression !== false && !!result.bars && !!result.visits;
    const events = result.events;
    if (!on) return plain(result, spb);

    const bars = result.bars, visits = result.visits;
    const written = [];
    let total = 0;
    for (const b of bars) { written.push(total); total += b.len; }
    const barLen = result.barLength || 4;
    const marks = marksInTime(result, written);
    const met = metres(result);
    const slurred = slurs(events);
    // Which time through a bar is played: bars after the repeat go on as the
    // last time left it.
    const often = new Map();
    for (const v of visits) often.set(v.bar, (often.get(v.bar) || 0) + 1);
    const passOf = v => {
      const ends = bars[v.bar].endings;
      if (ends) return ends[v.pass - 1] || ends[ends.length - 1];
      return often.get(v.bar) > 1 ? v.pass : 2;
    };
    const curves = new Map();
    const curve = (hand, pass) => {
      const k = hand + ':' + (marks.some(m => m.kind === 'pass') ? pass : 1);
      if (!curves.has(k)) curves.set(k, loudness(marks, hand, total, barLen, pass));
      return curves.get(k);
    };
    // An ending goes on from where the music stood before the first ending.
    const before = bars.map((b, i) => {
      if (!b.endings || b.endings.includes(1)) return null;
      let k = i;
      while (k > 0 && bars[k - 1].endings) k--;
      return written[k];
    });
    const loud = (hand, bar, off, pass) => {
      const c = curve(hand, pass), w = written[bar] + off;
      if (before[bar] == null) return along(c, w);
      // Unless it has a letter of its own by now.
      const own = marks.some(m => (m.kind === 'dyn' || m.kind === 'cresc' || m.kind === 'dim' || m.kind === 'pass') && (!m.hand || !hand || m.hand === hand) && m.w >= firstOf(bar) - 1e-6 && m.w <= w + 1e-6);
      return along(c, own ? w : before[bar] - 0.01);
    };
    const firstOf = bar => { let k = bar; while (k > 0 && bars[k - 1].volta && bars[k - 1].volta === bars[bar].volta) k--; return written[k]; };

    // Holds: the beat waits at the end of a note with a fermata, a little
    // at a breath mark.
    const byBar = bars.map(() => []);
    events.forEach((e, i) => { if (byBar[e.bar]) byBar[e.bar].push([e, i]); });
    const holds = [];
    visits.forEach((v, k) => {
      for (const [e] of byBar[v.bar]) {
        const art = e.art || [];
        const off = Math.min(bars[v.bar].len, e.off + inBar(e));
        if (art.includes('fermata')) holds.push({ visit: k, off, extra: Math.max(0.75, Math.min(2.5, 0.8 * inBar(e))) });
        else if (art.includes('breath')) holds.push({ visit: k, off, extra: 0.25 });
      }
    });
    const clock = makeClock(visits, bars, written, speeds(marks, result, written, total), holds, spb);

    const notes = [], spans = [];
    let end = 0;
    visits.forEach(v => {
      for (const [e, i] of byBar[v.bar]) {
        const b0 = v.start + e.off, b1 = b0 + e.beats;
        const t0 = clock.at(b0), t1 = clock.at(b1);
        spans.push({ i, beat: b0, start: t0, end: t1 });
        end = Math.max(end, t1);
        if (e.type !== 'note' || !e.pitches || !e.pitches.length) continue;
        const art = e.art || [], has = n => art.includes(n);
        // Loudness: the dynamics, the beat it falls on, its own sign.
        const m = met[v.bar];
        let db = loud(e.hand, v.bar, e.off, passOf(v)) + BEAT[weightAt(m.met, m.from + e.off)];
        db += Math.max(0, ...art.map(n => ACCENT[n] || 0));
        const sudden = marks.find(o => o.kind === 'dyn' && SUDDEN[o.text] && Math.abs(o.w - written[v.bar] - e.off) < 0.05 && (!o.hand || o.hand === e.hand));
        if (sudden) db += /p$/.test(sudden.text) ? LEVELS.f - LEVELS.p + SUDDEN[sudden.text] - 4 : SUDDEN[sudden.text];
        db = Math.max(-18, Math.min(12, db));
        // Length.
        const slur = slurred.get(e);
        const short = has('staccatissimo') ? 'staccatissimo' : has('staccato') ? (slur === 'in' || has('tenuto') ? 'portato' : 'staccato') : has('portato') ? 'portato' : null;
        let held = short ? HELD[short] : has('tenuto') || has('fermata') || slur === 'in' ? HELD.tenuto : slur === 'end' ? HELD.slurEnd : has('marcato') ? HELD.marcato : HELD.plain;
        if (has('breath')) held = Math.min(held, 0.8);
        let len = (t1 - t0) * held;
        if (short === 'staccato') len = Math.min(len, 0.45);
        if (short === 'staccatissimo') len = Math.min(len, 0.25);
        if (SHORTEST[short]) len = Math.max(len, Math.min(SHORTEST[short], (t1 - t0) * 0.9));
        if (slur === 'in' && !short) len += 0.04;
        const damp = short ? 0.14 : slur === 'end' ? 0.25 : null;
        strike(notes, result, e, i, t0, len, t1 - t0, db, damp, has);
      }
    });
    notes.sort((a, b) => a.at - b.at);
    // A key struck again must come up first.
    const last = new Map();
    for (const n of notes) {
      const p = last.get(n.midi);
      if (p && p.at + p.len > n.at - 0.02) p.len = Math.max(0.03, n.at - 0.02 - p.at);
      last.set(n.midi, n);
    }
    return { notes, spans, clock, end };
  }

  // The keys struck for one written note or chord, with its ornaments.
  function strike(notes, result, e, i, t0, len, full, db, damp, has) {
    const n = e.pitches.length, key = (result.staves[e.staff] || {}).key;
    const share = -10 * Math.log10(n) || 0; // a chord is not n times as loud
    const add = (midi, at, l, d = db) => notes.push({ i, midi, at: Math.max(0, at), len: Math.max(0.05, l), db: d + share, damp });
    const top = e.pitches[n - 1].midi;
    // Grace notes, quickly before the beat.
    const quick = Math.min(0.09, full / 4);
    (e.grace || []).forEach((g, k, all) => notes.push({ i, midi: g, at: Math.max(0, t0 - (all.length - k) * quick), len: quick, db: db - 2, damp: 0.09 }));
    const run = list => {
      // An ornament on the top note; the last note of it is held.
      let t = t0;
      for (const [midi, l] of list) { notes.push({ i, midi, at: t, len: l, db: db - (t > t0 ? 1.5 : 0) + share, damp: 0.12 }); t += l; }
      add(top, t, Math.max(0.08, len - (t - t0)), db - 1);
      for (const p of e.pitches.slice(0, -1)) add(p.midi, t0, len);
    };
    if (has('trill')) {
      const up = neighbour(top, true, key), step = Math.max(0.07, Math.min(0.1, full / 4)), list = [];
      const count = Math.max(1, Math.floor((len - step) / (2 * step)));
      for (let k = 0; k < Math.min(count, 60); k++) list.push([top, step], [up, step]);
      return run(list);
    }
    if (has('mordent') || has('mordentUp')) {
      const step = Math.min(0.09, full / 5);
      return run([[top, step], [neighbour(top, has('mordentUp'), key), step]]);
    }
    if (has('turn')) {
      const step = Math.min(0.12, full / 5);
      return run([[neighbour(top, true, key), step], [top, step], [neighbour(top, false, key), step]]);
    }
    const roll = has('arpeggio') && n > 1 ? Math.min(0.045, full / (2 * n)) : 0;
    e.pitches.forEach((p, k) => add(p.midi, t0 + k * roll, len - k * roll));
  }

  // Every note alike, as written.
  function plain(result, spb) {
    const notes = [], spans = [];
    let seq = 0, end = 0;
    result.events.forEach((e, i) => {
      const beats = e.starts && e.starts.length ? e.starts : [e.start != null ? e.start : seq];
      seq = beats[0] + e.beats;
      for (const b of beats) {
        const at = b * spb, len = e.beats * spb;
        spans.push({ i, beat: b, start: at, end: at + len });
        end = Math.max(end, at + len);
        if (e.type === 'note') for (const p of e.pitches) notes.push({ i, midi: p.midi, at, len: len * HELD.plain, db: -10 * Math.log10(e.pitches.length) || 0, damp: null });
      }
    });
    notes.sort((a, b) => a.at - b.at);
    return { notes, spans, clock: { at: b => b * spb, beatAt: s => s / spb }, end };
  }

  // For the page: what was found and where it counts, in words.
  function marksAt(result) {
    const written = [];
    let total = 0;
    for (const b of result.bars) { written.push(total); total += b.len; }
    return marksInTime(result, written).map(m => {
      let bar = 0;
      while (bar + 1 < written.length && written[bar + 1] <= m.w + 1e-6) bar++;
      return Object.assign({ bar, off: m.w - written[bar] }, m);
    });
  }

  const api = { perform, marksAt, metre, weightAt, LEVELS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.ScoreExpression = api;
})(typeof window !== 'undefined' ? window : this);
