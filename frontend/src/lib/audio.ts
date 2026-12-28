import type { PresetMeta } from './templates';

// Original, royalty-free music beds synthesized in the browser with WebAudio. Each preset gets
// its own groove and arrangement; nothing is downloaded and no licensed audio is needed.

type Arrangement = {
  kick: number[]; softKick?: boolean;
  hat: number[]; hatGain: number;
  clap: number[];
  bass: (number | null)[]; bassType: OscillatorType; bassGain: number; bassDur: number; bassCutoff: number;
  pluck: (number | null)[]; pluckType: OscillatorType; pluckGain: number; pluckDecay: number;
  pads?: { notes: number[][]; gain: number; type: OscillatorType }[];
};

const ARRANGEMENTS: Record<PresetMeta['audioStyle'], Arrangement> = {
  pulse: {
    kick: [0, 2, 4, 6], hat: [1, 3, 5, 7], hatGain: 0.085, clap: [],
    bass: [33, 33, 36, 40, 33, 33, 38, 36], bassType: 'sawtooth', bassGain: 0.2, bassDur: 1.6, bassCutoff: 480,
    pluck: [69, null, 76, 72, 69, null, 79, 76, 72, null, 76, 72, 79, null, 76, 72], pluckType: 'triangle', pluckGain: 0.075, pluckDecay: 0.24,
  },
  warm: {
    kick: [0, 4], softKick: true, hat: [2, 6], hatGain: 0.035, clap: [],
    bass: [41, null, null, 41, 48, null, 45, null], bassType: 'triangle', bassGain: 0.17, bassDur: 2.6, bassCutoff: 320,
    pluck: [65, 69, 72, 76, null, 72, 69, null, 60, 64, 67, 72, null, 67, 64, null], pluckType: 'sine', pluckGain: 0.07, pluckDecay: 0.42,
    pads: [{ notes: [[53, 57, 60, 64], [48, 52, 55, 59]], gain: 0.035, type: 'triangle' }],
  },
  luxe: {
    kick: [0], softKick: true, hat: [2, 5, 7], hatGain: 0.04, clap: [],
    bass: [36, null, null, null, null, null, 36, null], bassType: 'sine', bassGain: 0.22, bassDur: 3.4, bassCutoff: 200,
    pluck: [72, null, null, 76, null, null, 79, null, null, 76, null, null, 72, null, null, 74], pluckType: 'sine', pluckGain: 0.08, pluckDecay: 0.75,
    pads: [{ notes: [[48, 55, 60, 64]], gain: 0.032, type: 'sine' }],
  },
  pop: {
    kick: [0, 2, 4, 6], hat: [1, 3, 5, 7], hatGain: 0.075, clap: [2, 6],
    bass: [36, 36, 43, 36, 41, 41, 48, 43], bassType: 'square', bassGain: 0.11, bassDur: 1.1, bassCutoff: 420,
    pluck: [72, null, 72, null, 76, null, 72, null, 74, null, 74, null, 79, null, 74, null], pluckType: 'triangle', pluckGain: 0.08, pluckDecay: 0.16,
  },
  minimal: {
    kick: [0], softKick: true, hat: [1, 3, 5, 7], hatGain: 0.028, clap: [],
    bass: [33, null, null, null, 33, null, null, null, 40, null, null, null, 33, null, null, null], bassType: 'sine', bassGain: 0.16, bassDur: 3.2, bassCutoff: 180,
    pluck: [76, null, null, null, 83, null, null, null, 79, null, null, null, 76, null, null, null], pluckType: 'sine', pluckGain: 0.075, pluckDecay: 0.7,
  },
};

const midiToHz = (note: number) => 440 * Math.pow(2, (note - 69) / 12);

function noiseBuffer(ctx: BaseAudioContext): AudioBuffer {
  const length = Math.floor(ctx.sampleRate * 0.4);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  let seed = 12345;
  for (let i = 0; i < length; i++) { seed = (seed * 1103515245 + 12345) & 0x7fffffff; data[i] = (seed / 0x7fffffff) * 2 - 1; }
  return buffer;
}

function playKick(ctx: BaseAudioContext, out: AudioNode, t: number, gain: number) {
  const osc = ctx.createOscillator(); const env = ctx.createGain();
  osc.type = 'sine'; osc.frequency.setValueAtTime(150, t); osc.frequency.exponentialRampToValueAtTime(46, t + 0.14);
  env.gain.setValueAtTime(0.0001, t); env.gain.exponentialRampToValueAtTime(gain, t + 0.005); env.gain.exponentialRampToValueAtTime(0.0001, t + 0.24);
  osc.connect(env); env.connect(out); osc.start(t); osc.stop(t + 0.28);
}

function playNoise(ctx: BaseAudioContext, out: AudioNode, buffer: AudioBuffer, t: number, gain: number, decay: number, filterType: BiquadFilterType, frequency: number) {
  const source = ctx.createBufferSource(); source.buffer = buffer;
  const filter = ctx.createBiquadFilter(); filter.type = filterType; filter.frequency.value = frequency; filter.Q.value = 0.9;
  const env = ctx.createGain();
  env.gain.setValueAtTime(0.0001, t); env.gain.exponentialRampToValueAtTime(gain, t + 0.004); env.gain.exponentialRampToValueAtTime(0.0001, t + decay);
  source.connect(filter); filter.connect(env); env.connect(out); source.start(t); source.stop(t + decay + 0.02);
}

function playBass(ctx: BaseAudioContext, out: AudioNode, t: number, note: number, dur: number, gain: number, type: OscillatorType, cutoff: number) {
  const osc = ctx.createOscillator(); osc.type = type; osc.frequency.value = midiToHz(note);
  const sub = ctx.createOscillator(); sub.type = 'sine'; sub.frequency.value = midiToHz(note - 12);
  const filter = ctx.createBiquadFilter(); filter.type = 'lowpass'; filter.frequency.value = cutoff; filter.Q.value = 1.4;
  filter.frequency.setValueAtTime(cutoff * 1.8, t); filter.frequency.exponentialRampToValueAtTime(Math.max(90, cutoff * 0.6), t + dur);
  const env = ctx.createGain();
  env.gain.setValueAtTime(0.0001, t); env.gain.exponentialRampToValueAtTime(gain, t + 0.018); env.gain.setValueAtTime(gain * 0.86, t + dur * 0.55); env.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  const subGain = ctx.createGain(); subGain.gain.value = 0.5;
  osc.connect(filter); sub.connect(subGain); subGain.connect(filter); filter.connect(env); env.connect(out);
  osc.start(t); sub.start(t); osc.stop(t + dur + 0.05); sub.stop(t + dur + 0.05);
}

function playPluck(ctx: BaseAudioContext, out: AudioNode, t: number, note: number, decay: number, gain: number, type: OscillatorType) {
  const osc = ctx.createOscillator(); osc.type = type; osc.frequency.value = midiToHz(note);
  const shimmer = ctx.createOscillator(); shimmer.type = 'sine'; shimmer.frequency.value = midiToHz(note + 12);
  const shimmerGain = ctx.createGain(); shimmerGain.gain.value = 0.32;
  const env = ctx.createGain();
  env.gain.setValueAtTime(0.0001, t); env.gain.exponentialRampToValueAtTime(gain, t + 0.008); env.gain.exponentialRampToValueAtTime(0.0001, t + decay);
  osc.connect(env); shimmer.connect(shimmerGain); shimmerGain.connect(env); env.connect(out);
  osc.start(t); shimmer.start(t); osc.stop(t + decay + 0.04); shimmer.stop(t + decay + 0.04);
}

function playPad(ctx: BaseAudioContext, out: AudioNode, t: number, notes: number[], dur: number, gain: number, type: OscillatorType) {
  const env = ctx.createGain();
  env.gain.setValueAtTime(0.0001, t); env.gain.linearRampToValueAtTime(gain, t + dur * 0.3); env.gain.setValueAtTime(gain, t + dur * 0.68); env.gain.linearRampToValueAtTime(0.0001, t + dur);
  const filter = ctx.createBiquadFilter(); filter.type = 'lowpass'; filter.frequency.value = 900;
  env.connect(filter); filter.connect(out);
  notes.forEach((note, index) => {
    for (const detune of [-6, 6]) {
      const osc = ctx.createOscillator(); osc.type = type; osc.frequency.value = midiToHz(note); osc.detune.value = detune + index;
      osc.connect(env); osc.start(t); osc.stop(t + dur + 0.05);
    }
  });
}

// Schedules a full arrangement on the given AudioContext and returns a handle that can be faded out.
export function scheduleMusicBed(ctx: BaseAudioContext, destination: AudioNode, style: PresetMeta['audioStyle'], bpm: number, duration: number): { stop: () => void } {
  const arrangement = ARRANGEMENTS[style] ?? ARRANGEMENTS.pulse;
  const master = ctx.createGain();
  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = -14; compressor.knee.value = 18; compressor.ratio.value = 3.5; compressor.attack.value = 0.005; compressor.release.value = 0.16;
  master.connect(compressor); compressor.connect(destination);
  const start = ctx.currentTime + 0.08;
  master.gain.setValueAtTime(0.0001, start); master.gain.linearRampToValueAtTime(0.82, start + 0.05);
  master.gain.setValueAtTime(0.82, start + Math.max(0.1, duration - 0.28)); master.gain.linearRampToValueAtTime(0.0001, start + duration);
  const stem = ctx.createGain(); stem.gain.value = 0.9; stem.connect(master);
  const noise = noiseBuffer(ctx);
  const stepDur = 60 / bpm / 2;
  const totalSteps = Math.ceil((duration + 0.2) / stepDur);
  let lastPadBar = -1;
  for (let step = 0; step < totalSteps; step++) {
    const t = start + step * stepDur;
    const slot = step % 8;
    if (arrangement.kick.includes(slot)) playKick(ctx, stem, t, arrangement.softKick ? 0.55 : 0.95);
    if (arrangement.hat.includes(slot)) playNoise(ctx, stem, noise, t, arrangement.hatGain, 0.035, 'highpass', 7600);
    if (arrangement.clap.includes(slot)) playNoise(ctx, stem, noise, t, 0.24, 0.13, 'bandpass', 1700);
    const bassNote = arrangement.bass[step % arrangement.bass.length];
    if (bassNote != null) playBass(ctx, stem, t, bassNote, arrangement.bassDur * stepDur, arrangement.bassGain, arrangement.bassType, arrangement.bassCutoff);
    const pluckStep = step % arrangement.pluck.length;
    if (pluckStep < arrangement.pluck.length) {
      const pluckNote = arrangement.pluck[pluckStep];
      if (pluckNote != null) playPluck(ctx, stem, t, pluckNote, arrangement.pluckDecay, arrangement.pluckGain, arrangement.pluckType);
    }
    if (arrangement.pads && step % 16 === 0) {
      const bar = Math.floor(step / 16);
      if (bar !== lastPadBar) {
        lastPadBar = bar;
        const chord = arrangement.pads[0].notes[bar % arrangement.pads[0].notes.length];
        playPad(ctx, stem, t, chord, stepDur * 16.5, arrangement.pads[0].gain, arrangement.pads[0].type);
      }
    }
  }
  return { stop: () => { try { const now = ctx.currentTime; master.gain.cancelScheduledValues(now); master.gain.setTargetAtTime(0.0001, now, 0.04); } catch { /* ignore */ } } };
}

// Renders the same arrangement offline into a PCM buffer for deterministic, faster-than-realtime encoding.
export async function renderMusicBed(style: PresetMeta['audioStyle'], bpm: number, duration: number, sampleRate = 48000): Promise<AudioBuffer | null> {
  if (typeof OfflineAudioContext === 'undefined') return null;
  const length = Math.max(1, Math.ceil(sampleRate * duration));
  const ctx = new OfflineAudioContext(2, length, sampleRate);
  scheduleMusicBed(ctx, ctx.destination, style, bpm, duration);
  return await ctx.startRendering();
}
