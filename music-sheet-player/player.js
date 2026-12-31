// Piano playback for recognized scores, using the bundled Salamander Grand
// Piano samples (piano-samples.js). Notes are pitch-shifted from the nearest
// sample and scheduled on the Web Audio clock, so timing stays exact.
(function (global) {
  'use strict';

  // Taken from piano-samples.js at the first load(): that file is big and
  // may arrive after this one.
  let samples = {}; // midi -> base64 MP3
  let sampleMidis = [];

  let ctx = null;
  let output = null;
  let worn = false; // the page was hidden while this context played
  const buffers = new Map(); // midi -> AudioBuffer | Promise
  const begins = new Map(); // midi -> seconds of silence before its sound
  let active = [];

  function nearestSample(midi) {
    let best = sampleMidis[0];
    for (const m of sampleMidis) if (Math.abs(m - midi) < Math.abs(best - midi)) best = m;
    return best;
  }

  function base64ToArrayBuffer(base64) {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes.buffer;
  }

  function decode(data) {
    // The callback form also works on older Safari.
    return new Promise((resolve, reject) => {
      const p = ctx.decodeAudioData(data, resolve, reject);
      if (p && p.then) p.then(resolve, reject);
    });
  }

  // How long the sample is silent at its beginning: 10 to 30 ms, more where
  // the browser keeps the MP3 encoder's padding. A short note would lose
  // much of its sound to it, and a chord would not sound together.
  function silenceBefore(buf) {
    const d = buf.getChannelData(0), n = Math.min(d.length, buf.sampleRate);
    let peak = 0;
    for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(d[i]));
    let i = 0;
    while (i < n && Math.abs(d[i]) < peak * 0.05) i++;
    return i < n ? Math.max(0, i / buf.sampleRate - 0.002) : 0;
  }

  // What the page plays as. "playback": also with the iPhone's silent
  // switch on. "auto" gives the sound back to the phone.
  function session(type) {
    try { if (navigator.audioSession) navigator.audioSession.type = type; } catch (e) { /* optional API */ }
  }

  // Lets go of the sound; the next unlock() starts afresh. On an iPhone the
  // photo picker, the camera, another app or the lock screen take the sound
  // from the page. A context that lived through that can stay silent for
  // good, even while it says "running" (WebKit bug 276016), and so can a new
  // one unless the session is given back in between. So none is kept.
  function release() {
    stopAll();
    session('auto');
    if (ctx) {
      try { Promise.resolve(ctx.close()).catch(() => {}); } catch (e) { /* already closed */ }
    }
    ctx = output = null;
    worn = false;
  }
  if (global.document) global.document.addEventListener('visibilitychange', () => {
    if (!ctx || !global.document.hidden) return;
    // Playing goes on in a hidden tab of a computer.
    if (active.length) worn = true;
    else release();
  });

  // Must run inside a click/tap handler so browsers allow audio output.
  function unlock() {
    const Ctor = global.AudioContext || global.webkitAudioContext;
    if (!Ctor) throw new Error('This browser cannot play Web Audio.');
    // A context that is not running by now was paused by the system; its
    // resume() can wait forever. Decoded samples are kept: they work in any
    // context.
    if (ctx && (worn || ctx.state !== 'running')) release();
    if (!ctx) {
      session('playback');
      ctx = new Ctor();
    }
    // Never wait more than 3 s for the sound to start.
    const resumed = ctx.state !== 'running'
      ? Promise.race([ctx.resume(), new Promise((_, no) => setTimeout(() => no(new Error('the sound did not start. Tap Play again.')), 3000))])
      : Promise.resolve();
    // A one-sample buffer started inside the gesture unlocks iOS Safari.
    try {
      const src = ctx.createBufferSource();
      src.buffer = ctx.createBuffer(1, 1, ctx.sampleRate || 44100);
      src.connect(ctx.destination);
      src.start(0);
    } catch (e) { /* best effort */ }
    return resumed;
  }

  function getOutput() {
    if (output) return output;
    const input = ctx.createGain();
    const dry = ctx.createGain();
    const wet = ctx.createGain();
    const reverb = ctx.createConvolver();
    const comp = ctx.createDynamicsCompressor();
    dry.gain.value = 0.9;
    wet.gain.value = 0.2;
    const len = Math.floor(ctx.sampleRate * 2.2);
    const ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2);
    }
    reverb.buffer = ir;
    // Only the loudest chords are held back, so that soft and loud stay
    // apart.
    comp.threshold.value = -6;
    comp.knee.value = 6;
    comp.ratio.value = 12;
    comp.attack.value = 0.002;
    input.connect(dry);
    input.connect(reverb);
    reverb.connect(wet);
    dry.connect(comp);
    wet.connect(comp);
    comp.connect(ctx.destination);
    output = input;
    return output;
  }

  // Decodes the samples needed for these MIDI notes (awaiting decodes that
  // are already in flight too).
  async function load(midis) {
    if (!sampleMidis.length) {
      samples = global.PIANO_SAMPLES || {};
      sampleMidis = Object.keys(samples).map(Number).sort((a, b) => a - b);
    }
    if (!sampleMidis.length) throw new Error('Piano samples are missing.');
    const wanted = [...new Set(midis.map(nearestSample))];
    await Promise.all(wanted.map(m => {
      if (buffers.has(m)) return buffers.get(m);
      const p = decode(base64ToArrayBuffer(samples[m])).then(buf => { begins.set(m, silenceBefore(buf)); buffers.set(m, buf); return buf; },
        err => { buffers.delete(m); throw err; }); // try again next time
      buffers.set(m, p);
      return p;
    }));
  }

  // seconds: how long the key is held. velocity: loudness as an amplitude.
  // options.damp: how fast the sound stops after that (seconds; a staccato
  // note stops at once), options.db: how hard the key is struck against mf
  // (a soft note is also darker).
  function playNote(midi, when, seconds, velocity = 0.9, options = {}) {
    midi = Math.max(21, Math.min(108, midi));
    const sm = nearestSample(midi);
    const buf = buffers.get(sm);
    if (!(buf instanceof AudioBuffer)) return null;
    const start = Math.max(ctx.currentTime + 0.01, when);
    // Damper: the note rings a little past its written length.
    const release = options.damp != null ? options.damp : midi > 84 ? 0.3 : midi > 60 ? 0.5 : 0.75;
    const stopAt = Math.min(start + buf.duration, start + Math.max(options.damp != null ? 0.05 : 0.12, seconds) + release);
    const src = ctx.createBufferSource();
    const gain = ctx.createGain();
    src.buffer = buf;
    src.playbackRate.value = Math.pow(2, (midi - sm) / 12);
    gain.gain.setValueAtTime(velocity, start);
    gain.gain.setValueAtTime(velocity, Math.max(start, stopAt - release));
    gain.gain.exponentialRampToValueAtTime(0.0001, stopAt);
    let filter = null;
    if (options.db != null && options.db < -2.5) {
      filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.Q.value = 0.5;
      const pitch = 440 * Math.pow(2, (midi - 69) / 12);
      filter.frequency.value = Math.min(ctx.sampleRate * 0.45, Math.max(4 * pitch, 14000 * Math.pow(2, options.db / 5)));
      src.connect(filter);
      filter.connect(gain);
    } else src.connect(gain);
    gain.connect(getOutput());
    src.start(start, begins.get(sm) || 0);
    src.stop(stopAt + 0.05);
    active.push(src);
    src.onended = () => {
      active = active.filter(s => s !== src);
      src.disconnect();
      if (filter) filter.disconnect();
      gain.disconnect();
    };
    return src;
  }

  function stopAll() {
    for (const s of active) {
      try { s.stop(0); } catch (e) { /* already stopped */ }
    }
    active = [];
  }

  global.PianoPlayer = {
    unlock,
    release,
    load,
    playNote,
    stopAll,
    get context() { return ctx; }
  };
})(typeof window !== 'undefined' ? window : this);
