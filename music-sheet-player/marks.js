// Expression marks on a page the recognizer (omr.js) has already read:
// crescendo and diminuendo hairpins, dynamics letters (p, mf, f...) and the
// small signs at a note (staccato dot, accent, tenuto, marcato, fermata).
//
// find(ctx, result, posY) returns the hairpins and letters as a list of
// marks in the page's working coordinates and puts the signs at the notes
// they belong to (event.art, a list of names).
(function (global) {
  'use strict';

  const DEBUG = typeof process !== 'undefined' && process.env && process.env.OMR_DEBUG;

  // ---------- hairpins ----------

  // A hairpin is two thin, nearly straight strokes that meet at one end and
  // stop at the same place at the other. Strokes are followed column by
  // column in the space between the staves, measured from the nearest staff
  // line so that the curve of a photographed page drops out. A barline or a
  // stem through the hairpin only leaves a short gap.
  function traceStrokes(ctx, base, x0, x1, top, bottom) {
    const { bin, w, h, D, T } = ctx;
    const maxRun = Math.max(T + 3, 0.42 * D);
    const tracks = [];
    let live = [];
    for (let x = Math.max(0, Math.round(x0)); x <= Math.min(w - 1, x1); x++) {
      const b = base(x);
      const ya = Math.max(0, Math.round(top(x))), yb = Math.min(h - 1, Math.round(bottom(x)));
      const runs = [];
      for (let y = ya; y <= yb; y++) {
        if (!bin[y * w + x]) continue;
        const s = y;
        while (y + 1 < h && bin[(y + 1) * w + x]) y++;
        if (s > ya && y < yb && y - s + 1 <= maxRun) runs.push({ y: (s + y) / 2 - b, t: y - s + 1 });
      }
      const pairs = [];
      live = live.filter(tr => x - tr.lastX <= 1.3 * D);
      for (const tr of live) for (const r of runs) {
        const d = Math.abs(r.y - (tr.lastY + tr.slope * (x - tr.lastX)));
        if (d <= Math.max(1.6, 0.11 * D) + 0.05 * (x - tr.lastX)) pairs.push({ tr, r, d });
      }
      pairs.sort((p, q) => p.d - q.d);
      const usedT = new Set(), usedR = new Set();
      for (const { tr, r } of pairs) {
        if (usedT.has(tr) || usedR.has(r)) continue;
        usedT.add(tr); usedR.add(r);
        tr.xs.push(x); tr.ys.push(r.y); tr.lastX = x; tr.lastY = r.y;
        const n = tr.xs.length, m = Math.max(0, n - 1 - Math.round(1.6 * D));
        if (n > 0.6 * D) tr.slope = Math.max(-0.4, Math.min(0.4, (tr.ys[n - 1] - tr.ys[m]) / Math.max(1, tr.xs[n - 1] - tr.xs[m])));
      }
      for (const r of runs) if (!usedR.has(r)) {
        const tr = { xs: [x], ys: [r.y], lastX: x, lastY: r.y, slope: 0 };
        tracks.push(tr); live.push(tr);
      }
    }
    return tracks.map(tr => fitLine(tr.xs, tr.ys)).filter(l => l.x1 - l.x0 >= 0.9 * D && l.n >= 0.55 * (l.x1 - l.x0));
  }

  function fitLine(xs, ys) {
    const n = xs.length;
    let sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (let i = 0; i < n; i++) { sx += xs[i]; sy += ys[i]; sxx += xs[i] * xs[i]; sxy += xs[i] * ys[i]; }
    const den = n * sxx - sx * sx;
    const m = den ? (n * sxy - sx * sy) / den : 0, c = (sy - m * sx) / n;
    let e = 0;
    for (let i = 0; i < n; i++) { const d = ys[i] - m * xs[i] - c; e += d * d; }
    return { xs, ys, n, m, c, x0: xs[0], x1: xs[n - 1], err: Math.sqrt(e / n), at: x => m * x + c };
  }

  // Pieces of one straight stroke, broken by something printed over it.
  function joinStrokes(lines, D) {
    lines = lines.slice().sort((a, b) => a.x0 - b.x0);
    for (let changed = true; changed;) {
      changed = false;
      for (let i = 0; i < lines.length && !changed; i++) for (let j = 0; j < lines.length && !changed; j++) {
        const a = lines[i], b = lines[j];
        if (i === j || b.x0 <= a.x1 - 0.2 * D || b.x0 - a.x1 > 3.2 * D) continue;
        const la = a.x1 - a.x0, lb = b.x1 - b.x0;
        if (Math.max(la, lb) < 2 * D) continue;
        const longer = la >= lb ? a : b;
        const x = longer === a ? (b.x0 + b.x1) / 2 : (a.x0 + a.x1) / 2, other = longer === a ? b : a;
        if (Math.abs(longer.at(x) - other.at(x)) > 0.12 * D + 0.02 * Math.abs(x - (longer === a ? a.x1 : b.x0))) continue;
        const f = fitLine(a.xs.concat(b.xs), a.ys.concat(b.ys));
        if (f.err > 0.11 * D) continue;
        lines.splice(Math.max(i, j), 1); lines.splice(Math.min(i, j), 1); lines.push(f);
        changed = true;
      }
    }
    return lines;
  }

  function hairpinsIn(ctx, base, x0, x1, top, bottom) {
    const { bin, w, h, D } = ctx;
    const lines = joinStrokes(traceStrokes(ctx, base, x0, x1, top, bottom), D)
      .filter(l => l.x1 - l.x0 >= 1.8 * D && l.err <= 0.13 * D && Math.abs(l.m) <= 0.36);
    const found = [];
    for (const u of lines) for (const l of lines) {
      if (u === l) continue;
      const a = Math.max(u.x0, l.x0), b = Math.min(u.x1, l.x1);
      const lo = Math.min(u.x0, l.x0), hi = Math.max(u.x1, l.x1), len = hi - lo;
      if (len < 2.4 * D || b - a < 0.55 * len) continue;
      const mid = (a + b) / 2;
      if (l.at(mid) <= u.at(mid)) continue;
      const sa = l.at(lo) - u.at(lo), sb = l.at(hi) - u.at(hi);
      const opensRight = sb > sa;
      const wide = Math.max(sa, sb), narrow = Math.min(sa, sb);
      if (wide < 0.5 * D || wide > 3 * D) continue;
      // Both strokes stop together at the open end.
      const endGap = opensRight ? Math.abs(u.x1 - l.x1) : Math.abs(u.x0 - l.x0);
      if (endGap > 0.8 * D + 0.03 * len) continue;
      // They meet at the other end; a hairpin carried over from or to the
      // next line of music is still a little open where the line ends.
      const atEdge = opensRight ? lo - x0 < 5 * D : x1 - hi < 2.5 * D;
      if (narrow > (atEdge ? 0.62 * wide : 0.36 * wide) || narrow < -0.5 * wide) continue;
      // Roughly the same slant away from the middle on both sides.
      const spread = Math.abs(u.m - l.m);
      if (Math.abs(u.m + l.m) > 2.2 * spread + 0.03) continue;
      // Near the point the two strokes run together (more so in a blurred
      // photo): follow the single stroke on to where it really ends.
      let lo2 = lo, hi2 = hi;
      const mids = x => (u.at(x) + l.at(x)) / 2;
      const dir = opensRight ? -1 : 1, from = opensRight ? lo : hi;
      const reach = Math.min(0.5 * len, 1.3 * Math.max(0, narrow) / Math.max(1e-3, spread) + D);
      let tip = from;
      for (let k = 1, gap = 0; k <= reach && gap <= 0.5 * D; k++) {
        const x = from + dir * k;
        if (x < 0 || x >= w) break;
        const yc = mids(x) + base(x), r = 0.16 * D;
        let on = false;
        for (let y = Math.max(0, Math.round(yc - r)); y <= Math.min(h - 1, yc + r) && !on; y++) if (bin[y * w + x]) on = true;
        if (on) { tip = x; gap = 0; } else gap++;
      }
      if (opensRight) lo2 = tip; else hi2 = tip;
      found.push({ type: opensRight ? 'cresc' : 'dim', x0: lo2, x1: hi2, wide, narrow, score: (u.err + l.err) / D + endGap / len + Math.abs(narrow) / wide * 0.3, y: x => (u.at(x) + l.at(x)) / 2 });
    }
    // Best first; one hairpin per place.
    found.sort((p, q) => p.score - q.score);
    const out = [];
    for (const f of found) if (!out.some(o => Math.min(o.x1, f.x1) - Math.max(o.x0, f.x0) > 0.2 * Math.min(o.x1 - o.x0, f.x1 - f.x0) && Math.abs(o.y((o.x0 + o.x1) / 2) - f.y((f.x0 + f.x1) / 2)) < 2.5 * D)) out.push(f);
    return out;
  }

  // ---------- dynamics letters ----------

  // Dynamics from common music fonts: width and height in staff spaces and
  // a 16x12 grid of ink levels (hex).
  const LETTERS = [
    ['p', 1.82, 1.68, "000018dfa27cfea20002a79ffda3affa000970cffb008ffd001705ffe300affc00000aff9004fff800004fff401bffc20001cfff42affc300005fffadefd7100000affb012200000004fff400000000000bffa0000000000abfffda500000000"],
    ['f', 2.02, 2.38, "00000000017cc9c8000000003cfb1bff00000002dff403740000255affd552000000256eff9552000000006ffe200000000001cff8000000000005ffc100000000000bfe4000000036404ff600000000dfe3ce60000000007d8aa30000000000"],
    ['ppp', 4.67, 1.68, "01c8bb1c6d93d6d705ae7f8bd7f7cd8d058d2f6aa4f4c96f03b93f3c75f2e67e00e65f3f58e4f39c02f48c4f2bb6f1c905f5d77f4e69e4f308ddc1addb1cce900a9110d8210e62000d7001f6003f30001f4004f3005e1000afa01cf802de7000"],
    ['pp', 3.23, 1.68, "002cd4ce51bd4be60089fd5ec78fd5de0378f80de46f90cf042bf32fd0af51ef002fd05fb1ee14fc006fa0af74fb08f800af94ed18fb3ee201debec30cfbed4004fb12102fd1210007f800006f9000000bf40000af500000affb2009efb30000"],
    ['mp', 3.38, 1.68, "09c4e79e209e4be658fbceaf558fd5dd84f4ac3f484fa0df57d1d76e278f61ee0ba3f3ab54bf24fb1e67d1d782fc08f75f3ba3f965fc2ed17b1c52fb19fbed30000000200cf22100000000002fc00000000000005f80000000000006dfc50000"],
    ['mf', 3.35, 2.38, "0000000000005ca9000000000004e7be00000000000cf24518a4b67b247fd52065f9ae6e54afb52066e1c94f20af50000c94f4ab21ee10004f49c2e964f90000591952b918f40000000000260cb000000000009f5e4000000000006bb5000000"],
    ['ff', 3, 2.38, "0000003bbe41abb9000001dd5f7be2ed000008f8037f905400045ef955df951000048fe657ff650000009fa006fd00000000df600af800000002fe101ef300000006f9006f900000460bd340af200000df4e5af3e70000009ab606ca70000000"],
    ['fff', 3.95, 2.38, "000019ca1ac91aba00007d7d8c7b9b8e0000da13e914f7250037fa58fa59f8300039f85bf85cf6300009f20be10cc000000cc01eb02f9000002f804f605f5000005f307f208e1000538b31aa41b80000e8c5e6d4f7d20000aa80ba61ca500000"],
    ['fp', 3.05, 2.38, "0000003bab400000000002dc5f90000000000af61620000000046ff84276277200049fe568bf95ed00009f9072ef32ff0000df5006fb06fb0004fd100bf71de40007f7004fd9cd50450bc100af712000de4e4001fe1000009ab50049dc710000"],
    ['fz', 2.55, 2.38, "000000019c9c50000000001bf58fa0000000009fc0272000000256ffb5345446000259ff756dcde700000afe00522a4000002ef90005a44000007fe2008c56e20000cf80079bfc703624fc1000001100df7ae300000000008c9b300000000000"],
    ['sf', 2.42, 2.38, "000000000018c9c80000000002cf66fd000000000afd0164015763357ffb540009c1ad35bff853000af95401dfd10000129fd205ff700000cb08f40afd100000a96b802ef60000000126507fa0000000006fe3dc20000000002c9a9200000000"],
    ['sfz', 2.92, 2.38, "0000000019cb900000000001be3ce10000000007fa0450000266345dfa5354450b76d47ff759ccf80cd6406fd105196014ce30af90019540d81e51ef301b95e3a88a15fa0089dd9101560ae30000120000ce4e7000000000008ab70000000000"],
    ['p', 1.65, 1.8, "00005bffc37beea2000791affe957ffd004804fff6000cff000009ffc1002eff00002eff70007ffb00008fff2004efe30002effdb9bffe400007fff559a96100001cffc100000000006fff700000000000bffd10000000009dffffb700000000"],
    ['f', 2.13, 2.38, "00000000028cddc5000000004df82efd00000004efa003630000355dff9530000000359ffd5530000000009ff9000000000000cff4000000000004ffb0000000000009fe4000000036304ef600000000efd3df60000000008eeca30000000000"],
    ['ppp', 4.42, 1.8, "04e7c74e7c73e8c805ad8d5ad8d59d8e14d73e5c82f5c81f01f53e1e53e0e62f03f35c3f35c3f44d06e1995f1995f28a08eaf48eaf47eae40aa860aa7709b7700d7000c8000c80001f5001e6000e60003f3003f3002f4000cf900bf900bfa000"],
    ['pp', 3.05, 1.8, "006ec5cd14de5bd40279fb6f876fd5dc051ce20dd49f509f002eb01e90cf20ad005f904f73fd00db008f609f25fa05f700cfbaf908fd9ec102fd3a700bf5992005fa00001ee1000008f700005fa000000bf400008f700000affb1007efd40000"],
    ['mp', 3.1, 1.8, "1be6e9ae22cf5ae573fa9f5f675fe6cd53f6ac5f557f708f06f2e98f10af309f09c2f6bc02df10cd0c95f3e847fc04f82f69c1eaa6fd9dd10312205919f68920000000000bf20000000000002ec00000000000005f90000000000004dfd50000"],
    ['mf', 3.27, 2.38, "0000000000018dd800000000000ae3de00000000005f90440441514235cf940058f8dbac36fe640054f4d89c03fc000008d3f5e806f800000c87e5f359f400003f4b95f85cd00000020111b54f700000000005f8bb100000000002eda1000000"],
    ['ff', 3.23, 2.38, "0000004cdc318dd8000004e96f79e3ce00001ce2156f903400158fd555cf94000015cfa557ff64000000cf5004fc00000001ee2007f900000004fb000af400000008f6001ed10000430cc2515f600000ec6e47f7cb000000aeb404eda1000000"],
    ['fff', 4.33, 2.38, "00001bd71ad809d90000aa9c8b8d7c7f0003f425e625d715004af659f758f820004dd55be55af620000da00bc009d000001e800d900bb000003f401f600e8000006e104f203f40004199428b327d0000e8d3d8c4b9c60000bd60ad808d900000"],
    ['fp', 3.08, 2.52, "0000002acd800000000002dc2ed1000000000bf60220000000189ffa5178257200018fc2277fb6db00009f80229f40ae0000cf4001dd00cc0002fc0005fb17f50007f60009f9cd60ab2db1001ee10000deba10005f90000025300004cfb20000"],
    ['fz', 2.85, 2.38, "00000004cdd500000000005e85fc0000000003ee1153000000045bfd5245555500046ff954efffe500004ff404425a2000007fd1000674500000af9001ae9bc00001ef30199cfc304406f90000002000ef4db10000000000afc8100000000000"],
    ['sf', 2.45, 2.38, "000000000029ddd70000000004ee48fe000000003ef7015300454155cff751001bc5db56ffc551003fc35504ff70000009ff8008ff200000534cf50bfa000000dc3ad33ff3000000169b309f8000000000bfa5fb00000000007edc7100000000"],
    ['sfz', 3.17, 2.38, "000000006dda100000000006f69f40000000002ec0250000015425afb51555552d7d95ef858fffe55f6531ef205239301cf804fc00028450539f27f8004db9d0d97d1bf3039aed5026b32e900000110004f99d200000000001ddb30000000000"],
    ['p', 1.65, 1.7, "000005dfc328dfb20000662cfea53cfa0003903ffd200cfe000110aff5003efc000004ffc0008ff900000aff9003efd200005fffb14dfe400000affb7acc93000004fff600000000000bffb000000000004fff500000000088cffe8850000000"],
    ['f', 1.88, 2.45, "00000000029daad7000000003df90bff00000001dfe3046300003aacffeaa3000000134eff6331000000006ffa000000000001cfe2000000000005ff8000000000000afd2000000048713ef600000000efe29f80000000006c99b40000000000"],
    ['ppp', 4.22, 1.7, "00b87b3d7995d6a8037e6d86e5d77e5e045d0c77c0e58b1f00890e4981f2b73f00b72f1c64d0d55d00e65c1e57b2f48a03f7b83f6d65f5d505e8b26d9b18caa108c0009b000a90000b9000c8000d60000d6001e6002f40008fa319f922af9100"],
    ['pp', 2.92, 1.7, "000ae38d64ce47e70055fd5ad82ed59d0063fa09f53fb08f0017f50be17f509f000ae21eb0af31dd001ed05f71ef24f8005fe2bd14ff3ce2008f8bc308f9bc5000ce20000bf3000003fb00001ec0000006f800005f8000008cfa7018bfa70000"],
    ['mp', 2.8, 1.7, "2a54917602cd39e57ae9fcce075fd4ad4ae2fa7e165f909f0da4f4ac01af30bf2f67f1e900ee01ec6f3bd2f664fc05f7ae0fa1fb38fe1dd1651640550cf7bc40000000002fe00000000000006f90000000000000af50000000000038ef850000"],
    ['mf', 2.85, 2.45, "000000000001abb900000000000af3cf00000000004fb054396694865adfda105ae6fbac24ef53001d95f4bb04fb00006f4ac3f738f70000bc2e93fa2be20000321320322fa00000000001846f400000000007f8ba000000000003c9a1000000"],
    ['ff', 2.9, 2.45, "0000005d9d31abb9000004ea7f79e2de00000bf5265fa0540009affbaacfda100003afa334ef43000000bf5004fd00000000ed1007f800000003f9000bf300000007f3001eb00000570ba1845f500000ee4e37faab0000009ba703d8a2000000"],
    ['fff', 3.9, 2.48, "00002a961a9719a90000aa9c8c7d7d6f0001f745e845da36006afa89fb89fc50002be33af438f520000ca00ac009d000001e700d800ca000003f302f401e6000006d005e004f10006398548a457b0000e8c3dab4bba60000aa709a807a900000"],
    ['fp', 2.88, 2.45, "0000005c9d300000000003e96f70000000000af4261000000009aefb629c57b600038fa3264fc18e00009f50028f40ae0000dd0001dc03f90004f90006fc3bd20007f4000bf58820581bc0003fb00000ee5e50009f6000008ba6001567540000"],
    ['fz', 2.4, 2.45, "00000003bcac30000000002ef2bf7000000000afa04610000003aaffda39caaa00013afe333849a200000df80043856100003ff2018d31d300007fb03b5cf9800000cf40110132004833fb0000000000ef69e300000000007d8b300000000000"],
    ['sf', 2.27, 2.45, "00000000002ad9d70000000001cf56fd0000000009fc026305a7855aaffda5001d917813afe5320009fd8100cfa00000b918f604ff400000ca49d308fb0000001353000cf40000000017824fa0000000005ff5bd20000000001ab9b300000000"],
    ['sfz', 2.8, 2.45, "000000002bac700000000000ce1ee00000000006fa064000088857adfca2bbaa2f35825fe43757b21cf9106fa0045751b54f60af402b90a4c75d30ee04b6fb90144104f801102300004828f20000000000bf5d8000000000006c990000000000"],
    ['p', 2.02, 1.77, "000003bfc406bdc40000383bfea84afb0001811dff600aff0005107ffb003efd000001dff5009ff8000007ffe103efd200001dfff43cfd3000007ffb5bed92000001dff5002000000008ffc100000000001dff50000000008acfffb930000000"],
    ['f', 2.15, 2.58, "00000000004ab7a9000000002afb18fc00000001cfe304620000255affc553000000003eff5000000000009ffc100000000002eff6000000000008ffa000000000001dfe2000000048408fe500000000ef94ed40000000008d9b810000000000"],
    ['ppp', 5.03, 1.77, "00894c2a67a1c498016e8b87d7d69d7d033f39a5d0d69b2f025d0c68a1f3b74e008b1e4b84e1e57c00b94e1d67b3f3a800eb8a2f8c66f5e303f9d35e9c19bc9006e1108b000c810008b000b8001f50000b9001e6004f20009ec32afb14cf8000"],
    ['pp', 3.52, 1.77, "0007e45c819d37d60035cc98e64ec7bc0051ee16f62fb09e0134f909f26f60cd0008f50dc0bf33fa000cf23f82fe07f5002ff5ae25ff3cc0006f9be509f8cc3000af30100df2100000ed00003fb0000004f900007f7000009cfd6029dfb40000"],
    ['mp', 3.42, 1.77, "0ad5d69b01bc28d74afbeebf28bfc7ae43f3c96d385fa09f36c1f58a728f50ce0994f2c680cf22fb0c57c2f943fc07f62e2a83fc07fe3dc1260521a30bf7dc30000000002fc01000000000006f900000000000009f5000000000003aefb30000"],
    ['mf', 3.45, 2.58, "0000000000004b7a000000000003e78e00000000000ce14407949668157fc52047f9cd9f00af700044e1d68c01ef40000994e1c824fd00000d48a2f928f80000161431840bf30000000000452f900000000000cb9c1000000000008ab2000000"],
    ['ff', 3.17, 2.58, "00000018a8706b7a000001ae3ca8f4be000007f9066fb05300045df855cfa52000005fe103ff300000009fa007fc00000001df500bf800000004fe102ff200000008f8006fa00000561dd470be300000ec6e4ae5f6000000aab406bb60000000"],
    ['fff', 4.2, 2.58, "000005990699078900005e4e7e4e8d5e0000db15da25e9240036fa57f958f8300008f408f30af200000be10cd00dc000001eb02fa03f8000004f705f506f4000007f208f109e100062bb62ca71d90000f8e4f7e5f7d20000aa50ba41ba300000"],
    ['fp', 3.25, 2.58, "0000001999400000000001cd3e700000000009f72610000000156ef74497179500007fc0357fa3bd0000bf8040cf31dd0002ff4005fb06f90006fc000bfa1dd1000af6004fc7a920552ec000af600000eb8d3001fd100000a9b3005788610000"],
    ['fz', 2.75, 2.58, "000000007b7a30000000001bf57f5000000000afb0450000000257ff9533666500000aff101bcdc300002efb0010571000006ff5001648500000afb002ba68900002ef500569c9204818fa0000000000ee5eb100000000009bb8100000000000"],
    ['sf', 2.67, 2.58, "000000000003a98b00000000006eb2de0000000004ef4163028688255cfd55100ad04d305ff8000009fb5000aff30000436df501efa00000e806f506ff5000005879600afb0000000002823fe2000000000af6be400000000006baa300000000"],
    ['sfz', 3.25, 2.58, "0000000004b6a100000000005f77e20000000001ee14400004888259fc5346661e62d20bf602bce51de6002ff201174053af606fb0017590e31e60af602c95c1688712ee1056ab50001836f700000000006f7cb100000000002ba91000000000"],
    ['p', 1.85, 1.77, "000000002a90251000000025cfebefd4000003effffefffd0000008fff914dfe0000005ffb0009f8000001cffe979fa1000007fdffffd60000004ea0356410000001ce3000000000169bfe9500000000cffffffc00000000ca88beb400000000"],
    ['f', 2.38, 2.63, "00000000004adfd60000000008fb7dfc000000008f71bc8200000016fd11000000000cfffffe40000000016fe42100000000006fb0000000000000af50000000000002eb00000000ce5009f5000000008e538f800000000008ffb60000000000"],
    ['ppp', 4.33, 1.8, "00003410172106000001bce58ee94ecb000cfffffeefffff000ae3cbf57deb6f0009a0a9e078e53c000dd7b9f8c6faa6004fff4dff58ffb000856347230a361000b000930057000029d33ae805ca0000cff79ffb4fff1000a8d2639458b90000"],
    ['pp', 3.17, 1.82, "0000008553005100000028fefd15e8c70000affbefcffffe00006fa06fcfd5df00006f506b7f50ab0000cfc8c4cf85c40004ddfe55ffff60000a50410b679400003c00005c0000003ade7015cb200000dfffa0bfff800000769932c9de300000"],
    ['mp', 3.15, 1.82, "01a72d75d601601007fdcfeef619eae53effffffd2dffffdceff9fdf50bfa5fe78f98f8e107f30cb0ad3e97eb6bf86e51e76d25fd5ffff801811200517958500000000000c400000000000048f7000000000004ffff300000000006a9da00000"],
    ['mf', 3.42, 2.6, "0000000000002bfa000000000002d9cd00000000000a96d402935a29617f41001bfcffef7cffe700affecfec11e910006ae6d9c622f300001e79c2de76c00000170310350b800000000009903f40000000000a82ac000000000005efa1000000"],
    ['ff', 3.27, 2.63, "00000007ef803ad80000008d7db4e9df000003e38a3d77d600004bd224ae43100005effedefed60000004f5002f6000000006e1003f2000000009a0006d000002100c6000a900000e703e8b02e400000b96d87b3ab0000003bb602beb2000000"],
    ['fff', 4.33, 2.63, "000006ed14c908fb00004d8f5daf6cae0000a596a5c8c4b50005e327e336e200005efedffddffd200008a109800a80000009600a600b5000000b300c300d2000200c001d202c0000e34ac24ce1690000c7c5c3b5c6d300004b607e905c500000"],
    ['fp', 2.92, 2.6, "000000017dfb10000000001bd7de20000000006e29c40000000015eb210220000001cffed76dcbd600000ae206ffb8ee00000bb000df208c00001e7004ffb8b401005f2009878720de10c9004d1000008c38e26dffd3000019eb306669710000"],
    ['fz', 2.7, 2.58, "0000000029efa10000000003eb7ee2000000001cb1dd50000000029f6212565300009fffff5dcfe8000017fb32137a20000006f5004b6630000008d105ea5e9000000c802a9dfd50bd205f3000002100ad13d900000000001aee810000000000"],
    ['sf', 2.65, 2.58, "000000000004bfe800000000006e98fd0000000003f83eb3003687114bf4110005e9ed2dffffd10008e85101af8310001147e500ae100000dc12d500da000000afdb5003f5000000014d9009c0000000002d806f400000000004dec500000000"],
    ['sfz', 3.1, 2.55, "0000000003bfc200000000003e9af50000000000d85e800000467118f301244207bce6ffffa6eee80ba5215f93133b40015b804f4006c530b808806f107e5ab0dfc9109b04bbff7013a800c70000330000a806c100000000002bda2000000000"],
    ['p', 1.52, 1.73, "000028af928bdc710001844ffea69ff80019309ffa100cfe006504fff4002eff00001cffc0005ffc00006fff9002cfb30001dffc99add7100007fff603531000002effc100000000007fff600000000003effb0000000000defffed500000000"],
    ['f', 1.8, 2.67, "000000000038a8b90000000018fc18fe00000000bfe306830000079bffd994000000014eff3221000000008ffc000000000000dff5000000000004ff9000000000000afe200000006b805fe400000000ef93ee30000000006cac820000000000"],
    ['ppp', 3.92, 1.73, "01a7b81b7b72c6c6047e8e68e8e59d9c048b0e7aa1f6b93f14b91f4d72f3e64f00e72f4f53f4f45d03f66c4f47a6f38906f9c47e9c39dac209c220ab220b93100c9000d8001e70001e7002f5004f40005f4006f3008f1000efb02efa03ef8000"],
    ['pp', 2.73, 1.73, "002ab4bb329d4bb30065fd7ea64fd7eb0358f70ae56f80af050cf30bd0bf40bf002fd00cc2ff20cd006fc04e56fd04e600afb9d80afc9d8001ee23301ef3330005fb00005fd0000008f700008f8000001df30001df400000dffd200cffd30000"],
    ['mp', 3.13, 1.73, "04d7bd5e703c89c4179d7f7d9068f9cc52c88e3f543ad07e71e5ba5f261ea08f05e3e78c155f80ac08b5f3c9538f71e70c88c1ea80ce9c900523308b23fb14000000000006f80000000000000af50000000000001de1000000000000affa0000"],
    ['mf', 3.02, 2.67, "000000000000298a000000000002c77d000000000009e26503976a48759fe940359c4f6ab17f821052e69d2e52af500007e3e78e27de10000b86d2bc85f900000000001417f300000000003b2ba000000000007e6e3000000000003bb4000000"],
    ['ff', 2.8, 2.67, "000000198c104a8a000002d95f35e59e00000bf2471ed07400069fe999bfd93000019f8222cf52000000cf4001fe10000001fe0005fa00000005f80009f500000009f2000ed00000890e91a53f600000ea7d13f6ba0000008ab200ba91000000"],
    ['fff', 3.63, 2.67, "00000799069905aa00006c5c5d5d3d4e0001d745c835b926005bfb9afb99fc70001ae228f327f410000cb00ad009e100001e800d900cb000004f403f602f7000007d006e105f200094a88599768b0000e6d2d7d2c7c300008b508b607b600000"],
    ['fp', 2.83, 2.67, "000000298a100000000002d86f30000000000be2560000000007afe9505a47940001af82153ed4ae0000cf40237f708f0003fc0001df31ca0006f80007fb7a81000ae2001cf30000882e80005fa00000e98c1005bea300008bb2000000000000"],
    ['fz', 2.55, 2.67, "00000003a8a100000000006e57f30000000003fd0660000000049cfd9407888800013ef5215b8cc500006fd0001397100000af80017a2b700001ee203acfed400005fa00000232008a1ae30000000000ec6e6000000000008bb5000000000000"],
    ['sf', 2, 2.67, "000000000006a8a90000000002cf45ee000000001df9049304a79889cffb95000ee33a23ffc2210005cfa208ff600000c806fa0dfd100000698a934ff6000000000000afc000000001ab12fe2000000005fd3ce40000000001abc92000000000"],
    ['sfz', 2.75, 2.67, "0000000079a500000000001ad3d800000000007f62820000078989efa80488883f5656fd210a8bd609e808f800027820d36f2cf3004a489078a83fb006befd6000006f600001320005a1bc10000000000bd6e4000000000005bb400000000000"]
  ];

  // The segno and coda signs, in the same way.
  const JUMP_SIGNS = [
    ['segno', 2.17, 3.13, "0169ba8300003da03db7cfff5003db10df303cec403da100efc5100004ea36406effeb856e91cff4018effffffa5243003426bffffffd8105ffb07e869cfffd405628f6000027dfd0008e505ced302ed009e4007fff937b307e4000038bb8400"],
    ['coda', 3.85, 4.22, "000000047000000000000028a300000000005c98a7c700000006f905805fa000002ef605802ff500559ff958a56ffb55448ff847a45ffb44002ef705803ff5000005fb05807f800000004ba9a9c5000000000017920000000000000470000000"],
    ['segno', 1.95, 2.77, "007cefe9200003b3079118ffb0005d500ac100462006c30007fc3000018b2131008ffa512b811dfc0004bffeec400252252004deeffc5000dfc019b215aff8001313c8000003cf60004c500364002da006c4000bff811c603a200002adfeb600"],
    ['coda', 1.82, 2.23, "00000009800000000000037dc73000000002ae9caaea2000002cf90a80afc100009ff30a804ff70056efd66cb67efd6556efd66cb67efd65009ff30a804ff700002cf90a80afc1000002ae9b9afa20000000038dc73000000000000980000000"],
    ['segno', 1.95, 2.8, "006cefd8200008b107a228ffb0019c200ab10058301ab10007fc400002c91241008ffb623c801efc0004bffeec200352363003cefffb4000dfd108c226cff80024219b200004cf60002b910374001ca002c8000bff822b601b7000029ceeb500"],
    ['coda', 1.85, 2.5, "0000000990000000000027adda8200000005ee5994ee5000005ef709906fe50001cfe209902efc1057ffd55bb55dff7557ffd55bb55dff7501cfe209902efc10005ef709906ff5000005ee6995ee5000000027adda7200000000000990000000"],
    ['segno', 2.63, 3.48, "02789bb830004d205c3006ffd104c300ea000037504d3000efa5100004c317715effeb734d307ff7015aeffffa4103303aa303befffea6205ed504d427beffe500004c4000015bfd0004d405730000bd004c401eff5004c402d400038bb98720"],
    ['coda', 2.98, 3.38, "00000007600000000000015ba410000000007b4864b81000000ae208601db100006f90086009f70044bfa4498449fc4455bfa55a955afc55006f90086009f700000ae208602ea10000007c5875b700000000014a941000000000000750000000"],
    ['segno', 3.2, 3.48, "00000000000000680000002786201970000006c9cfe4a30000005f10037910000000bf600887810000005ffbc72cc200007d72bcffb20000006b69803bfd10000003b40000cf3000005b267001b9000008802efedc6000009500014430000000"],
    ['coda', 5.5, 4.92, "0000000070000000000000008000000000000035b620000000002bfdddf700000001d820804d3000478ad888c99cb9a9666b8666a55b855400065000802c10000001c95295d60000000028dffc50000000000001700000000000000060000000"],
    ['segno', 2.08, 2.75, "05bb99b9300004d89f80006fe3005d50efa0007ed308c3009ffa3001119b200007effc742a915dc10028effffe502760179305effffd82001ac508c348dffe810001ab232005bff9002ca18ff5001bfd04d8007ff30009f85c500004aa99bb50"],
    ['coda', 2.17, 2.55, "00000005500000000000026aa62000000001ad3554e91000000bf705508fa000006ff305504ff60022aff426624ffa2233aff538836ffa33007ff405504ff700001cf705507fb1000002be4554da10000000036aa63000000000000550000000"],
    ['segno', 2.5, 3.4, "18deeb6000000000be844bf700000240f5000afd00005e60b80003960006f6003dc61000008f5371017ceb852ae606f80010259dffc5016401eb005ee78dc50001bb08fe30016d910000bfb2000031890000c7000003fc8f000000000000bfe9"],
    ['coda', 3.7, 5.05, "00000009000000000000000b00000000000006bfec5000000000bc4c36d800001227c22c324e3322efffffffffffffff444ad54e44bd44320001cb6e6cd30000000016bfb71000000000000c000000000000000c000000000000000900000000"],
    ['segno', 2.02, 3.58, "0017cefdb600000001cb32367400000004fb10000000000000afc300000000240019fe7100148a9688105dfd89973021430028eefc3004a7016984128ee600007840000003cf500000000000006f9000000006a856de4000000018deed930000"],
    ['coda', 2.42, 2.7, "0000000a500000000000000b600000000000005dcb94000000003dffcbffa0000003ed4b603ef500000af40b922af821cdeffedfecbffbbb1009f409905f90000002ce6ab9f80000000016add820000000000006b000000000000004c0000000"],
    ['segno', 1.65, 2.05, "004bdfd910002b9008d31aff8003ca103fb00289304d80002efb400005d6036305effd958d500bfd003afffffb500142241026dffffe7100efb007d56aeffc2036208d400016dfa00019c30485002eb002bb200bff616d4009a10003bffc9300"],
    ['coda', 2.15, 2.63, "00000008800000000000157cc85100000005dd4885dd4000004ef508806fe30000bff208803ffa0066eff76bb67ffe7667fff76bb67ffe7600bff208803ffb00004ef508806fe4000005dd4884dc40000000158cc74000000000000880000000"]
  ];

  // The separate shapes in one gap between staves, on the original ink (the
  // recognizer's own shapes can lose strokes that sit where a ledger line
  // would).
  function shapesIn(ctx, gap, maxH = 3.4) {
    const { bin, w, h, D } = ctx;
    const x0 = Math.max(0, Math.round(gap.x0)), x1 = Math.min(w - 1, Math.round(gap.x1));
    const ys = [];
    for (let x = x0; x <= x1; x++) ys.push([Math.max(0, Math.round(gap.top(x))), Math.min(h - 1, Math.round(gap.bottom(x)))]);
    const seen = new Set();
    const out = [];
    for (let x = x0; x <= x1; x++) for (let y = ys[x - x0][0]; y <= ys[x - x0][1]; y++) {
      const i0 = y * w + x;
      if (!bin[i0] || seen.has(i0)) continue;
      const stack = [i0], pixels = [];
      seen.add(i0);
      let minX = x, maxX = x, minY = y, maxY = y, cut = false;
      while (stack.length) {
        const i = stack.pop(), px = i % w, py = (i - px) / w;
        pixels.push(i);
        if (px < minX) minX = px; if (px > maxX) maxX = px;
        if (py < minY) minY = py; if (py > maxY) maxY = py;
        if (py <= ys[px - x0][0] || py >= ys[px - x0][1]) cut = true;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const nx = px + dx, ny = py + dy;
          if (nx < x0 || nx > x1 || ny < ys[nx - x0][0] || ny > ys[nx - x0][1]) continue;
          const j = ny * w + nx;
          if (bin[j] && !seen.has(j)) { seen.add(j); stack.push(j); }
        }
      }
      const s = { minX, maxX, minY, maxY, w: maxX - minX + 1, h: maxY - minY + 1, pixels, cut };
      if (!cut && s.w <= 6 * D && s.h <= maxH * D && pixels.length > 0.02 * D * D) out.push(s);
    }
    return out;
  }

  function readLetters(ctx, group, templates = LETTERS) {
    const { w, D } = ctx, GW = 16, GH = 12;
    const minX = Math.min(...group.map(s => s.minX)), maxX = Math.max(...group.map(s => s.maxX));
    const minY = Math.min(...group.map(s => s.minY)), maxY = Math.max(...group.map(s => s.maxY));
    const bw = maxX - minX + 1, bh = maxY - minY + 1;
    const ink = new Set();
    for (const s of group) for (const i of s.pixels) ink.add(i);
    const cells = new Float32Array(GW * GH);
    for (let gy = 0; gy < GH; gy++) for (let gx = 0; gx < GW; gx++) {
      let n = 0, k = 0;
      for (let y = Math.floor(minY + gy * bh / GH); y < Math.max(Math.floor(minY + gy * bh / GH) + 1, Math.ceil(minY + (gy + 1) * bh / GH)); y++)
        for (let x = Math.floor(minX + gx * bw / GW); x < Math.max(Math.floor(minX + gx * bw / GW) + 1, Math.ceil(minX + (gx + 1) * bw / GW)); x++) { n++; if (ink.has(y * w + x)) k++; }
      cells[gy * GW + gx] = 15 * k / n;
    }
    let best = null, second = null;
    for (const [text, tw, th, bits] of templates) {
      let e = 0;
      for (let i = 0; i < GW * GH; i++) e += Math.abs(cells[i] - parseInt(bits[i], 16));
      e = e / (GW * GH * 15) + 0.4 * Math.abs(Math.log(bw / bh * th / tw)) + 0.15 * Math.max(0, Math.abs(Math.log(bh / D / th)) - 0.15);
      if (!best || e < best.err) { if (best && best.text !== text) second = best; best = { text, err: e }; }
      else if (text !== best.text && (!second || e < second.err)) second = { text, err: e };
    }
    return { text: best.text, err: best.err, margin: second.err - best.err, x: (minX + maxX) / 2, y: (minY + maxY) / 2, minX, maxX, minY, maxY };
  }

  function lettersIn(ctx, gap, hairpins) {
    const { D } = ctx;
    const shapes = shapesIn(ctx, gap)
      .filter(s => !(s.w < 0.3 * D && s.h < 0.3 * D))
      .filter(s => !hairpins.some(f => s.minX > f.x0 - 0.3 * D && s.maxX < f.x1 + 0.3 * D && s.w > 1.5 * D && s.pixels.length < 0.35 * s.w * D))
      .sort((a, b) => a.minX - b.minX);
    const groups = [];
    for (const s of shapes) {
      const g = groups.find(g => g.some(o => s.minX - o.maxX <= 0.42 * D && o.minX - s.maxX <= 0.42 * D && Math.min(o.maxY, s.maxY) - Math.max(o.minY, s.minY) > 0.3 * Math.min(o.h, s.h)));
      if (g) g.push(s); else groups.push([s]);
    }
    const out = [];
    for (const g of groups) {
      const w = Math.max(...g.map(s => s.maxX)) - Math.min(...g.map(s => s.minX)) + 1;
      const h = Math.max(...g.map(s => s.maxY)) - Math.min(...g.map(s => s.minY)) + 1;
      if (w < 1.1 * D || w > 5.4 * D || h < 1.3 * D || h > 3.2 * D) continue;
      const r = readLetters(ctx, g);
      if (DEBUG) console.log('[marks] letters', r.text, r.err.toFixed(3), r.margin.toFixed(3), Math.round(r.x), Math.round(r.y), (w / D).toFixed(2), (h / D).toFixed(2));
      if (r.err > 0.26) continue;
      out.push(r);
    }
    return out;
  }

  // Segno and coda signs above a system, standing alone.
  function jumpSignsIn(ctx, gap) {
    const { D } = ctx;
    const shapes = shapesIn(ctx, gap, 5.4).filter(s => s.pixels.length > 0.04 * D * D);
    const out = [];
    for (const s of shapes) {
      // The dots and strokes of a broken print stand inside or close by.
      if (s.h < 1.4 * D || s.w < 1.2 * D) continue;
      const group = shapes.filter(o => o === s || (o.minX >= s.minX - 0.6 * D && o.maxX <= s.maxX + 0.6 * D && o.minY >= s.minY - 0.4 * D && o.maxY <= s.maxY + 0.4 * D));
      const r = readLetters(ctx, group, JUMP_SIGNS);
      const w = (r.maxX - r.minX + 1) / D, h = (r.maxY - r.minY + 1) / D;
      if (h < 1.7 || h > 5.3 || w < 1.4 || w > 5.4) continue;
      if (DEBUG) console.log('[marks] sign', r.text, r.err.toFixed(3), Math.round(r.x), Math.round(r.y), w.toFixed(2), h.toFixed(2));
      if (r.err > 0.24 || out.some(o => Math.abs(o.x - r.x) < D && Math.abs(o.y - r.y) < D)) continue;
      out.push(r);
    }
    return out;
  }

  // The spaces where marks are printed: under each staff down to the next
  // one, and above the first staff. `staff` is the staff they belong to.
  function gaps(ctx, result, posY) {
    const { D, staves, h } = ctx;
    const out = [];
    const sys = i => (result.staves[i] ? result.staves[i].system : null);
    for (let s = 0; s < staves.length; s++) {
      const st = staves[s], next = staves[s + 1];
      if (s === 0 || sys(s) !== sys(s - 1)) {
        const prev = staves[s - 1];
        const reach = x => Math.max(prev ? (posY(prev, x, 8) + posY(st, x, 0)) / 2 : 0, posY(st, x, 0) - 7 * D);
        // Segno and coda signs can stand higher, over other marks, and close
        // to the staff.
        const signs = {
          x0: st.left, x1: st.right + D, bottom: x => posY(st, x, 0) - 0.15 * D,
          top: x => Math.max(prev ? posY(prev, x, 8) + 1.5 * D : 0, posY(st, x, 0) - 12 * D)
        };
        out.push({ above: true, staff: s, both: false, x0: st.left, x1: st.right + D, base: x => posY(st, x, 0), top: reach, bottom: x => posY(st, x, 0) - 0.35 * D, signs });
      }
      const inside = next && sys(s) === sys(s + 1);
      const limit = x => (inside ? posY(next, x, 0) - 0.35 * D : Math.min(h - 1, posY(st, x, 8) + 7 * D, next ? (posY(st, x, 8) + posY(next, x, 0)) / 2 : Infinity));
      out.push({ above: false, staff: s, both: !!inside, x0: st.left, x1: st.right + D, base: x => posY(st, x, 8), top: x => posY(st, x, 8) + 0.35 * D, bottom: limit });
    }
    return out;
  }

  // ---------- signs at the notes ----------

  // What a small shape above or below a note is, or null.
  function signOf(ctx, c) {
    const { labels, w, D } = ctx;
    const sw = c.w / D, sh = c.h / D, solid = c.area / (c.w * c.h);
    if (sw >= 0.24 && sw <= 0.68 && sh >= 0.24 && sh <= 0.68 && Math.abs(c.w - c.h) <= Math.max(2, 0.22 * D) && solid >= 0.6) return 'dot';
    if (sw >= 0.7 && sw <= 1.7 && sh <= 0.36 && solid >= 0.7) return 'tenuto';
    const on = (x, y) => labels[y * w + x] === c.id;
    // Ink runs across the shape: a column of ">" has two strokes that meet
    // on the right, a row of "^" two strokes that meet at the top.
    const columnRuns = x => { let n = 0; for (let y = c.minY, p = false; y <= c.maxY; y++) { const v = on(x, y); if (v && !p) n++; p = v; } return n; };
    const rowRuns = y => { let n = 0; for (let x = c.minX, p = false; x <= c.maxX; x++) { const v = on(x, y); if (v && !p) n++; p = v; } return n; };
    const share = (f, a, b, k) => { let n = 0, t = 0; for (let v = Math.round(a); v <= Math.round(b); v++) { t++; if (f(v) === k) n++; } return t ? n / t : 0; };
    if (sw >= 0.8 && sw <= 2.1 && sh >= 0.45 && sh <= 1.35 && c.w >= 1.05 * c.h && solid < 0.62) {
      if (share(columnRuns, c.minX + 0.08 * c.w, c.minX + 0.45 * c.w, 2) >= 0.7 && share(columnRuns, c.maxX - 0.2 * c.w, c.maxX, 1) >= 0.7) {
        // The strokes meet half way up, not at a corner.
        let sy = 0, n = 0;
        for (let x = Math.round(c.maxX - 0.15 * c.w); x <= c.maxX; x++) for (let y = c.minY; y <= c.maxY; y++) if (on(x, y)) { sy += y; n++; }
        if (n && Math.abs(sy / n - (c.minY + c.maxY) / 2) < 0.22 * c.h) return 'accent';
      }
    }
    if (sw >= 0.5 && sw <= 1.4 && sh >= 0.6 && sh <= 1.6 && solid < 0.66) {
      if (share(rowRuns, c.minY, c.minY + 0.18 * c.h, 1) >= 0.7 && share(rowRuns, c.maxY - 0.4 * c.h, c.maxY - 0.08 * c.h, 2) >= 0.7) {
        let sx = 0, n = 0;
        for (let y = c.minY; y <= c.minY + 0.15 * c.h; y++) for (let x = c.minX; x <= c.maxX; x++) if (on(x, y)) { sx += x; n++; }
        if (n && Math.abs(sx / n - (c.minX + c.maxX) / 2) < 0.22 * c.w) return 'marcato';
      }
    }
    return null;
  }

  // A fermata's dot sits under a round bow (above one, upside down, when
  // printed below the note). Looked for in the original ink: the top of the bow can lie where
  // a ledger line would and be erased with those.
  function underBow(ctx, c, up, staff, posY) {
    const { bin, w, h, D } = ctx;
    // Never inside the staff, where the staff's lines would pass for it.
    if (up ? c.cy > posY(staff, c.cx, 0) - 0.2 * D : c.cy < posY(staff, c.cx, 8) + 0.2 * D) return false;
    const hit = deg => {
      const dx = Math.cos(deg * Math.PI / 180), dy = Math.sin(deg * Math.PI / 180) * (up ? -1 : 1);
      for (let r = Math.max(c.w, c.h) / 2 + 2; r <= 1.7 * D; r++) {
        const x = Math.round(c.cx + dx * r), y = Math.round(c.cy + dy * r);
        if (x >= 0 && x < w && y >= 0 && y < h && bin[y * w + x]) return r / D;
      }
      return null;
    };
    const right = hit(25), left = hit(155), top = hit(90);
    if ([right, left, top, hit(60), hit(120)].some(v => v == null)) return false;
    // Round (a slur or another line passing over it is flat).
    return right > 0.65 && left > 0.65 && right < 1.6 && left < 1.6 && Math.abs(right - left) < 0.5 && top > 0.3 && Math.max(right, left) < 2 * top;
  }

  function tenutoInk(ctx, ev, from, dir, posY) {
    const { bin, w, h, D, staves } = ctx;
    const st = staves[ev.staff];
    const ink = (x, y) => x >= 0 && x < w && y >= 0 && y < h && bin[y * w + x];
    const cx = Math.round(ev.x);
    // Between the staff and a head outside it are only ledger lines.
    if (dir < 0 ? from > posY(st, cx, 8) - 0.2 * D : from < posY(st, cx, 0) + 0.2 * D) return false;
    for (let d = Math.round(0.12 * D); d <= 1.5 * D; d++) {
      const y = Math.round(from + dir * d);
      if (!ink(cx, y)) continue;
      // Outside the staff only: inside it, the shape is its own.
      if (y > posY(st, cx, 0) - 0.4 * D && y < posY(st, cx, 8) + 0.4 * D) return false;
      let a = cx, b = cx;
      while (cx - a < 2 * D && ink(a - 1, y)) a--;
      while (b - cx < 2 * D && ink(b + 1, y)) b++;
      const len = b - a + 1;
      if (len < 0.8 * D || len > 1.75 * D || Math.abs((a + b) / 2 - cx) > 0.3 * D) return false;
      // A thin bar with clear paper on both sides.
      let t = 1;
      while (t < D && ink(cx, y + dir * t)) t++;
      if (t > 0.36 * D) return false;
      let n = 0;
      for (let x = a; x <= b; x++) { if (ink(x, Math.round(y + dir * (t + 0.12 * D)))) n++; if (ink(x, Math.round(y - dir * (1 + 0.1 * D)))) n++; }
      return n <= 0.15 * len;
    }
    return false;
  }

  // Signs sit in line with the notehead, just past the head or past the end
  // of the stem.
  function signsAtNotes(ctx, result, notesOf, posY, hairpins, letters) {
    const { comps, D, staves } = ctx;
    const taken = new Set(), dots = [];
    const small = comps.filter(c => c && c.id && (!c.role || c.role === 'dot-candidate') && c.w <= 3.4 * D && c.h <= 2 * D && c.area > 3 &&
      // Not a piece of a letter or a hairpin.
      !letters.some(l => c.cx > l.x0 - 0.2 * D && c.cx < l.x1 + 0.2 * D && c.cy > l.y0 - 0.2 * D && c.cy < l.y1 + 0.2 * D) &&
      !hairpins.some(f => c.cx > f.x0 - 0.2 * D && c.cx < f.x1 + 0.2 * D && Math.abs(c.cy - f.y(c.cx)) < 0.5 * f.openAt(c.cx) + 0.35 * D));
    for (const ev of result.events) {
      if (ev.type !== 'note') continue;
      const heads = notesOf(ev);
      const xs = heads.map(n => n.x), ys = heads.map(n => n.y);
      const headTop = Math.min(...ys) - 0.5 * D, headBottom = Math.max(...ys) + 0.5 * D;
      const stem = (heads.find(n => n.stem) || {}).stem;
      const cx = ev.x;
      const places = [
        { dir: -1, from: headTop, reach: 1.9 * D, x: cx }, { dir: 1, from: headBottom, reach: 1.9 * D, x: cx }
      ];
      if (stem) {
        const up = stem.tip < Math.min(...ys);
        const end = up ? Math.min(stem.tip, headTop) : Math.max(stem.tip, headBottom);
        places.push({ dir: up ? -1 : 1, from: end, reach: 2.4 * D, x: (cx + stem.x) / 2, slack: 0.45 * D });
      }
      const names = new Set();
      for (const pl of places) {
        // Going outwards: a dot can have an accent or a line beyond it.
        const near = small.filter(c => !taken.has(c) && Math.abs(c.cx - pl.x) <= 0.62 * D + (pl.slack || 0) &&
          (pl.dir < 0 ? c.maxY <= pl.from + 0.15 * D && pl.from - c.maxY <= pl.reach + 1.2 * D : c.minY >= pl.from - 0.15 * D && c.minY - pl.from <= pl.reach + 1.2 * D))
          .sort((a, b) => (pl.dir < 0 ? b.maxY - a.maxY : a.minY - b.minY));
        let edge = pl.from;
        for (const c of near) {
          const gap = pl.dir < 0 ? edge - c.maxY : c.minY - edge;
          if (gap > pl.reach) break;
          const sign = signOf(ctx, c);
          if (!sign) { if (c.w >= 0.7 * D && c.w <= 3.3 * D && c.area < 0.6 * c.w * c.h) continue; break; }
          // Not a staff line's remains, and no sign of the note in the
          // other hand (a head closer to it than this one).
          const own = pl.dir < 0 ? pl.from - c.cy : c.cy - pl.from;
          const closer = result.events.some(o => o !== ev && o.type === 'note' && Math.abs(o.x - c.cx) < 0.75 * D && notesOf(o).some(n => Math.abs(n.y - c.cy) - 0.5 * D < own - 0.3 * D && (n.y - c.cy) * pl.dir > 0));
          if (closer) break;
          if (sign === 'dot') {
            const bow = underBow(ctx, c, pl.dir < 0, staves[ev.staff], posY);
            if (!bow) dots.push({ ev, area: c.area });
            names.add(bow ? 'fermata' : 'staccato');
          } else {
            // A piece left of a staff line is no tenuto line.
            if (sign === 'tenuto' && [0, 2, 4, 6, 8].some(k => Math.abs(posY(staves[ev.staff], c.cx, k) - c.cy) < 0.16 * D)) break;
            names.add(sign);
          }
          taken.add(c);
          edge = pl.dir < 0 ? c.minY : c.maxY;
        }
      }
      // A tenuto line can sit where a ledger line would and be erased with
      // those: look for it in the original ink, next to the head.
      if (!names.has('tenuto') && (tenutoInk(ctx, ev, headTop, -1, posY) || tenutoInk(ctx, ev, headBottom, 1, posY))) names.add('tenuto');
      if (names.size) ev.art = [...names];
    }
    // The dots of one page are all about the same size; a much smaller one
    // is a speck or the end of a stroke.
    const areas = dots.map(d => d.area).sort((p, q) => p - q), usual = areas[areas.length >> 1];
    for (const ev of new Set(dots.map(d => d.ev))) {
      if (dots.some(d => d.ev === ev && d.area >= 0.55 * usual)) continue;
      ev.art = ev.art.filter(n => n !== 'staccato');
      if (!ev.art.length) delete ev.art;
    }
  }

  function find(ctx, result, posY) {
    const { D } = ctx;
    const marks = [], strokes = [];
    for (const gap of gaps(ctx, result, posY)) {
      const hairpins = hairpinsIn(ctx, gap.base, gap.x0, gap.x1, gap.top, gap.bottom);
      for (const l of lettersIn(ctx, gap, hairpins)) {
        marks.push({ kind: 'dynamic', text: l.text, x: l.x, y: l.y, x0: l.minX, x1: l.maxX, y0: l.minY, y1: l.maxY, staff: gap.staff, both: gap.both });
      }
      if (gap.signs) for (const s of jumpSignsIn(ctx, gap.signs)) {
        marks.push({ kind: 'sign', type: s.text, x0: s.minX, x1: s.maxX, y0: s.minY, y1: s.maxY, staff: gap.staff });
      }
      for (const f of hairpins) {
        const y = x => f.y(x) + gap.base(x);
        marks.push({ kind: 'hairpin', type: f.type, x0: f.x0, x1: f.x1, y0: y(f.x0), y1: y(f.x1), open: f.wide, staff: gap.staff, both: gap.both });
        const at = x => (x - f.x0) / Math.max(1, f.x1 - f.x0);
        strokes.push({ x0: f.x0, x1: f.x1, y, openAt: x => f.wide * Math.max(0, Math.min(1, f.type === 'cresc' ? at(x) : 1 - at(x))) });
      }
    }
    signsAtNotes(ctx, result, ev => ev.pitches.map(p => p.head || p), posY, strokes, marks.filter(m => m.kind !== 'hairpin'));
    return marks;
  }

  const api = { find };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.ScoreMarks = api;
})(typeof window !== 'undefined' ? window : this);
