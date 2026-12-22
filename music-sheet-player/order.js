// The order the bars of a score are played in: repeats, endings ("1.",
// "1.2.", "3."), "play 3 times", D.C. / D.S. al Fine / al Coda.
//
// A result has `bars` (one entry per written bar: len in beats and what is
// printed at it) and events that know their bar and their place in it
// (event.bar, event.off). applyWords() adds what the words on the page say,
// arrange() works out the order and every event's start times.
(function (global) {
  'use strict';

  // ---------- endings ----------

  // Bars under one bracket share bar.volta (a number of their own); what is
  // printed at the bracket, when it could be read, is bar.numbers. Gives
  // every such bar its endings: the times through that play it.
  function numberEndings(bars) {
    for (const b of bars) delete b.endings;
    const groups = [];
    bars.forEach((b, i) => {
      if (!b.volta) return;
      const last = groups[groups.length - 1];
      if (last && last.to === i - 1 && last.volta === b.volta) { last.to = i; last.numbers = last.numbers || (b.numbers ? b.numbers.slice() : null); }
      else groups.push({ volta: b.volta, from: i, to: i, numbers: b.numbers ? b.numbers.slice() : null });
    });
    // Brackets side by side belong to one repeat.
    const runs = [];
    for (const g of groups) {
      const run = runs[runs.length - 1];
      const prev = run && run[run.length - 1];
      const restarts = prev && g.numbers && prev.numbers && g.numbers[0] <= Math.min(...prev.numbers) && g.numbers[0] === 1;
      if (prev && prev.to === g.from - 1 && !restarts) run.push(g); else runs.push([g]);
    }
    for (const run of runs) {
      const read = !!run[0].numbers;
      // The first time through needs an ending: it is the first bracket's,
      // whose "1." was not read.
      if (run.length > 1 && run[0].numbers && !run.some(g => g.numbers && g.numbers.includes(1))) {
        run[0].numbers = [1, ...run[0].numbers.filter(n => !run.some(g => g !== run[0] && g.numbers && g.numbers.includes(n)))];
      }
      let most = 0;
      run.forEach((g, i) => {
        // Not readable: it counts on from the bracket before, up to the
        // one printed next ("?" then "3." is 1 and 2).
        if (!g.numbers) {
          const after = run[i + 1] && run[i + 1].numbers ? run[i + 1].numbers[0] : 0;
          g.numbers = [most + 1];
          for (let n = most + 2; n < after; n++) g.numbers.push(n);
        } else if (run[i + 1] && run[i + 1].numbers && i === 0 && g.numbers.length === 1) {
          // Half read: "1." before "3." with nothing between was "1.2.".
          const after = Math.min(...run[i + 1].numbers);
          const known = new Set(run.flatMap(o => o.numbers || []));
          for (let n = g.numbers[0] + 1; n < after; n++) if (!known.has(n)) g.numbers.push(n);
        }
        most = Math.max(most, ...g.numbers);
      });
      run.forEach((g, i) => {
        const lastOne = i === run.length - 1;
        // Every ending but the last goes back, also when its small repeat
        // dots were not seen.
        if (!lastOne) bars[g.to].endRepeat = true;
        for (let k = g.from; k <= g.to; k++) bars[k].endings = g.numbers.slice();
      });
      const g = run[0];
      if (run.length > 1) continue;
      // One bracket alone: "1." goes back; anything else means nothing
      // without a repeat and must not leave bars out.
      if (read && g.numbers[0] === 1 && !bars[g.to].endRepeat && !bars.some(b => b.endRepeat) && g.to < bars.length - 1) bars[g.to].endRepeat = true;
      if (!bars[g.to].endRepeat || !g.numbers.includes(1)) for (let k = g.from; k <= g.to; k++) delete bars[k].endings;
    }
  }

  // ---------- the order ----------

  // Returns { order: [bar index, ...], jumpAt: place in the order where a
  // D.C. or D.S. went back (-1 when none), problems: [text, ...] }.
  function playOrder(bars) {
    const n = bars.length, order = [], problems = [];
    const inEnding = i => i >= 0 && i < n && bars[i].endings;
    // How often the repeat that ends at bar i is played.
    const passes = i => {
      if (!inEnding(i)) return bars[i].times || 2;
      let a = i, b = i;
      while (inEnding(a - 1)) a--;
      while (inEnding(b + 1)) b++;
      let most = 0;
      for (let k = a; k <= b; k++) most = Math.max(most, ...bars[k].endings);
      // A last ending with a repeat sign of its own and music after it: the
      // time after goes past all the endings.
      const last = Math.max(...bars[i].endings) === most;
      if (last && b === i && i + 1 < n && !bars[i + 1].startRepeat) most++;
      return Math.max(most, bars[i].times || 0, 2);
    };
    // Where a D.S. goes back to, and where a coda begins.
    const segno = bars.findIndex(b => b.segno);
    const codaAfter = i => { const k = bars.findIndex((b, j) => j > i && b.coda); return k > i ? k : i + 1; };
    const lastEnding = i => {
      let b = i, most = 0;
      while (inEnding(b + 1)) b++;
      for (let k = b; inEnding(k); k--) most = Math.max(most, ...bars[k].endings);
      return bars[i].endings.includes(most);
    };

    let i = 0, start = 0, pass = 1, back = -1, jump = null, jumpAt = -1;
    const limit = 12 * n + 16;
    while (i < n && order.length < limit) {
      const b = bars[i];
      if (b.startRepeat && i !== back) { start = i; pass = 1; }
      // Past the last ending a new part begins.
      if (!b.endings && inEnding(i - 1) && i !== back) { start = i; pass = 1; }
      back = -1;
      if (b.endings && !(jump ? lastEnding(i) : b.endings.includes(pass))) { i++; continue; }
      order.push(i);
      if (jump) {
        // The second time round: no repeats, to the Fine or out to the coda.
        if (jump.al !== 'coda' && b.fine) break;
        if (jump.al === 'coda' && b.toCoda) { i = jump.coda; jump = { al: 'done' }; continue; }
        i++;
        continue;
      }
      if (b.endRepeat) {
        if (pass < passes(i)) { pass++; i = start; back = start; continue; }
        if (!b.endings) { start = i + 1; pass = 1; }
      }
      if (b.jump) {
        const to = b.jump.to === 'segno' ? segno : 0;
        const leaves = bars.findIndex(o => o.toCoda);
        const al = b.jump.al || (bars.some(o => o.fine) ? 'fine' : leaves >= 0 && leaves < i ? 'coda' : null);
        if (to < 0) problems.push(b.jump.text + ' is printed, but its sign (segno) was not found: it goes on without going back.');
        else if (al === 'coda' && (leaves < 0 || leaves > i || codaAfter(i) >= n)) problems.push(b.jump.text + ' is printed, but the place to leave for the coda was not found: it goes on without going back.');
        else {
          if (al === 'fine' && !bars.some(o => o.fine)) problems.push(b.jump.text + ' is printed, but no Fine was found: it plays to the end again.');
          jump = { al, coda: codaAfter(i) };
          jumpAt = order.length;
          i = to;
          continue;
        }
      }
      i++;
    }
    return { order, jumpAt, problems };
  }

  // ---------- start times ----------

  // Works out result.playOrder and the start times of every event from
  // result.bars and the events' own places (event.bar, event.off).
  function arrange(result) {
    const bars = result.bars;
    numberEndings(bars);
    const { order, jumpAt, problems } = playOrder(bars);
    const byBar = bars.map(() => []);
    for (const e of result.events) { e.starts = []; if (byBar[e.bar]) byBar[e.bar].push(e); }
    let t = 0;
    const visits = []; // every bar as it is played: { bar, start, pass }
    const seen = new Map();
    order.forEach((b, k) => {
      const pass = (seen.get(b) || 0) + 1;
      seen.set(b, pass);
      visits.push({ bar: b, start: t, pass, afterJump: jumpAt >= 0 && k >= jumpAt });
      for (const e of byBar[b]) e.starts.push(t + e.off);
      t += bars[b].len;
    });
    for (const e of result.events) e.start = e.starts.length ? e.starts[0] : 0;
    result.totalBeats = t;
    result.visits = visits;
    result.playOrder = order.map(b => b + 1);
    result.repeats = bars.some(b => b.startRepeat || b.endRepeat || b.endings) || jumpAt >= 0;
    result.orderProblems = problems;
    return result;
  }

  // ---------- where things stand on the page ----------

  // Which bars a line of music (system) holds and from where to where, in
  // the coordinates of the result's staves: [{ bar, system, x0, x1 }].
  // Bar lines found on the page are used where there are some.
  function places(result) {
    const systems = result.systems && result.systems.length ? result.systems : result.staves.map((_, i) => ({ staves: [i] }));
    const sysOf = new Map();
    systems.forEach((sys, si) => sys.staves.forEach(idx => sysOf.set(idx, si)));
    const spans = new Map();
    for (const e of result.events) {
      if (e.bar == null || e.x == null || !sysOf.has(e.staff)) continue;
      const s = spans.get(e.bar) || { bar: e.bar, votes: new Map(), xs: [] };
      const si = sysOf.get(e.staff);
      s.votes.set(si, (s.votes.get(si) || 0) + 1);
      s.xs.push([si, e.x]);
      spans.set(e.bar, s);
    }
    const out = [];
    for (const s of spans.values()) {
      const system = [...s.votes].sort((a, b) => b[1] - a[1])[0][0];
      const xs = s.xs.filter(p => p[0] === system).map(p => p[1]);
      out.push({ bar: s.bar, system, x0: Math.min(...xs), x1: Math.max(...xs) });
    }
    out.sort((a, b) => a.bar - b.bar);
    // Bars run from left to right; one that steps back stands on a line of
    // music that was not found on the page, and so has no place.
    for (let i = 1, last = out[0]; i < out.length; i++) {
      const p = out[i];
      if (p.system === last.system && p.x0 < last.x1) p.system = -1; else if (p.system >= last.system) last = p; else p.system = -1;
    }
    const D = result.space || 20;
    systems.forEach((sys, si) => {
      const line = out.filter(p => p.system === si);
      const staves = sys.staves.map(i => result.staves[i]).filter(Boolean);
      const lines = staves.map(s => s.bars || []).reduce((a, b) => (b.length > a.length ? b : a), []);
      const left = Math.min(...staves.map(s => s.headerEnd || s.left)), right = Math.max(...staves.map(s => s.right));
      line.forEach((p, k) => {
        const next = line[k + 1];
        const from = p.x1, to = next ? next.x0 : right + D;
        const found = lines.filter(x => x > from && x < to + 0.5 * D);
        p.end = next ? (found.length ? found[0] : (from + to) / 2) : (found.length ? found[0] : right);
      });
      line.forEach((p, k) => { p.begin = k ? line[k - 1].end : Math.min(left, p.x0); });
    });
    return out.filter(p => p.system >= 0).map(p => ({ bar: p.bar, system: p.system, x0: p.begin, x1: p.end, notes: [p.x0, p.x1] }));
  }

  // The staves' lines at x: y of the top and the bottom line.
  function staffAt(s, x) {
    const t = Math.max(0, Math.min(1, (x - s.left) / Math.max(1, s.right - s.left)));
    const y = l => l[0] * (1 - t) + l[1] * t;
    return { top: y(s.lines[0]), bottom: y(s.lines[s.lines.length - 1]) };
  }

  // The system a mark at (x, y) belongs to, and where it is: above the
  // upper staff, between the staves or below the lower one.
  function systemAt(result, x, y) {
    const systems = result.systems && result.systems.length ? result.systems : result.staves.map((_, i) => ({ staves: [i] }));
    let best = null;
    systems.forEach((sys, si) => {
      const staves = sys.staves.map(i => result.staves[i]).filter(s => s && s.lines);
      if (!staves.length) return;
      const top = staffAt(staves[0], x).top, bottom = staffAt(staves[staves.length - 1], x).bottom;
      const away = y < top ? top - y : y > bottom ? y - bottom : 0;
      if (best && away >= best.away) return;
      best = { system: si, away, where: y < top ? 'above' : y > bottom ? 'below' : 'between' };
    });
    return best;
  }

  // ---------- words ----------

  // The bar whose end the word stands at ("Fine", "D.C." and the like are
  // printed at a bar line, flush with it or centred on it).
  function barEndingAt(line, w, D) {
    const near = (x, r) => line.filter(p => Math.abs(p.x1 - x) <= r * D).sort((a, b) => Math.abs(a.x1 - x) - Math.abs(b.x1 - x))[0];
    const mid = (w.x0 + w.x1) / 2;
    return near(w.x1, 1.6) || near(mid, 1) || line.find(p => mid >= p.x0 && mid < p.x1) || (mid >= line[line.length - 1].x1 ? line[line.length - 1] : line[0]);
  }
  const barHolding = (line, x) => line.find(p => x < p.x1) || line[line.length - 1];
  // The bar whose beginning is nearest to x (segno and coda signs).
  const barStartingAt = line => x => line.reduce((a, p) => (Math.abs(p.x0 - x) < Math.abs(a.x0 - x) ? p : a), line[0]);

  // Puts what the page's words and signs say about the order at the bars.
  // words: [{ type, x0, x1, y0, y1, ... }] in the coordinates of the
  // result's staves. Returns the words that are not about the order.
  function applyWords(result, words) {
    const D = result.space || 20;
    const bars = result.bars, all = places(result), rest = [];
    const flags = { jump: 1, fine: 1, toCoda: 1, coda: 1, segno: 1, times: 1, ending: 1 };
    const order = words.filter(w => flags[w.type]).sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
    const at = w => {
      const s = systemAt(result, (w.x0 + w.x1) / 2, (w.y0 + w.y1) / 2);
      const line = s ? all.filter(p => p.system === s.system) : [];
      return line.length && s.away < 12 * D ? { line, where: s.where, away: s.away } : null;
    };
    const lastJump = () => bars.reduce((a, b, i) => (b.jump ? i : a), -1);
    for (const w of words) if (!flags[w.type]) rest.push(w);
    for (const w of order) if (w.type === 'jump' || w.type === 'fine' || w.type === 'times' || w.type === 'toCoda') {
      const p = at(w);
      if (!p) continue;
      const b = bars[barEndingAt(p.line, w, D).bar];
      if (w.type === 'jump') b.jump = { to: w.to, al: w.al, text: w.text || (w.to === 'segno' ? 'D.S.' : 'D.C.') };
      else if (w.type === 'fine') b.fine = true;
      else if (w.type === 'toCoda') b.toCoda = true;
      else {
        // "Play 3 times" stands anywhere over the repeated bars.
        let k = barHolding(p.line, w.x0).bar;
        while (k < bars.length - 1 && !bars[k].endRepeat) k++;
        if (bars[k].endRepeat && k - barHolding(p.line, w.x0).bar < 16) bars[k].times = w.count;
      }
    }
    for (const w of order) if (w.type === 'segno') {
      const p = at(w);
      if (p) bars[barStartingAt(p.line)((w.x0 + w.x1) / 2 - D).bar].segno = true;
    }
    // A coda sign before the D.C. or D.S. is where to leave; the one after
    // it is where the coda begins. (The word "Coda" is only the second.)
    const signs = order.filter(w => w.type === 'coda');
    for (const w of signs) {
      const p = at(w);
      if (!p) continue;
      const x = (w.x0 + w.x1) / 2, begins = barStartingAt(p.line)(w.text ? w.x0 : x - D).bar;
      const j = lastJump();
      if (j >= 0 && begins > j) bars[begins].coda = true;
      else if (!w.text && !bars.some(b => b.toCoda)) bars[barEndingAt(p.line, w, D).bar].toCoda = true;
    }
    // Numbers at the brackets of the endings.
    for (const w of order) if (w.type === 'ending') {
      const p = at(w);
      if (!p || p.where !== 'above') continue;
      const here = barStartingAt(p.line)(w.x0 - 0.8 * D);
      if (Math.abs(w.x0 - here.x0) > 5 * D) continue;
      const b = bars[here.bar];
      if (!b.volta) continue;
      for (const o of bars) if (o.volta === b.volta) o.numbers = w.numbers.slice();
    }
    return rest;
  }

  const api = { playOrder, numberEndings, arrange, places, systemAt, staffAt, applyWords };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.ScoreOrder = api;
})(typeof window !== 'undefined' ? window : this);
