/**
 * Agentic audio cleanup & studio EQ polish helpers:
 * - Acoustic + 8-band speech-only spectral diagnosis (noise floor, speech level,
 *   SNR, LUFS, true peak, rumble, warmth/mud/boxiness/nasal/presence/sibilance/air,
 *   and narrow room-resonance peaks) so an AI agent that cannot hear can diagnose
 *   both noise AND tonal/EQ problems accurately.
 * - Adaptive studio vocal polish (highpass + auto/custom parametric EQ + adaptive
 *   de-esser + smooth vocal dynamics + strictly linear 2-pass loudness normalization
 *   that never dynamically pumps silent pauses into static).
 * - Lossless video remuxing (-c:v copy) with cleaned/polished audio, never modifying
 *   the original file.
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { computeEnvelope, parseEbur128 } from './analysis';
import { runEngine } from './engine';

export const VOICE_CHAIN_FILTER =
  'highpass=f=80,acompressor=threshold=-22dB:ratio=2.5:attack=8:release=150:makeup=1,alimiter=limit=0.8414:attack=5:release=60:level=disabled';

export type SpectralBandName =
  | 'rumble'
  | 'warmth'
  | 'mud'
  | 'boxiness'
  | 'nasal'
  | 'presence'
  | 'sibilance'
  | 'air';

export type SpectralBandReading = {
  band: SpectralBandName;
  rangeHz: [number, number];
  /** Energy relative to wideband speech power (80–16000 Hz) in dB. */
  relativeDb: number;
  /** Broadcast studio vocal target for this band (dB relative to wideband). */
  targetDb: number;
  /** relativeDb - targetDb (+ means too loud/excessive, - means lacking). */
  deviationDb: number;
  status: 'low' | 'balanced' | 'high';
};

export type ResonancePeak = {
  freqHz: number;
  prominenceDb: number;
};

export type SpectralProfile = {
  sampleRate: number;
  speechFrames: number;
  bands: Record<SpectralBandName, SpectralBandReading>;
  resonances: ResonancePeak[];
  tonalIssues: string[];
  tonalSummary: string;
};

export type EqFilterType = 'highpass' | 'lowshelf' | 'peaking' | 'highshelf';

export type EqBand = {
  type: EqFilterType;
  freq: number;
  gainDb: number;
  q?: number;
  reason?: string;
};

export type PolishPreset = 'auto' | 'podcast' | 'broadcast' | 'natural' | 'warm' | 'crisp' | 'flat';
export type CompressionMode = 'off' | 'light' | 'medium' | 'podcast';

export type PolishOptions = {
  preset?: PolishPreset;
  eq?: Array<{ type?: EqFilterType; freq: number; gainDb?: number; q?: number; reason?: string }>;
  replaceAutoEq?: boolean;
  highpassHz?: number;
  deess?: boolean | number;
  compression?: CompressionMode;
  targetLufs?: number;
  lra?: number;
  truePeakDb?: number;
};

export type VoicePolishPlan = {
  preset: PolishPreset;
  highpassHz: number;
  eqBands: EqBand[];
  deessIntensity: number;
  compression: CompressionMode;
  targetLufs: number;
  lra: number;
  truePeakDb: number;
  preFilter: string;
  notes: string[];
};

export type AudioStats = {
  silent: boolean;
  noiseFloorDb: number;
  speechLevelDb: number;
  snrDb: number;
  speechRatio: number;
  lufs: number | null;
  lra: number | null;
  truePeakDb: number | null;
  lowEndDb: number | null;
  spectral?: SpectralProfile | null;
};

export type AudioDiagnosis = {
  verdict: 'silent' | 'clean' | 'mild_noise' | 'noisy' | 'very_noisy';
  needsDenoise: boolean;
  needsPolish: boolean;
  issues: string[];
  recommendedStrength: number;
  recommendedVoiceChain: boolean;
  recommendedPreset: PolishPreset;
  recommendedEq: EqBand[];
  summary: string;
  stats: AudioStats;
};

export type AudioComparison = {
  before: AudioStats;
  after: AudioStats;
  delta: {
    noiseReductionDb: number;
    speechDeltaDb: number;
    snrGainDb: number;
    lufsDelta: number | null;
    bandDeltas?: Partial<Record<SpectralBandName, number>>;
  };
  verdict: 'improved' | 'over_processed' | 'minimal_change' | 'noise_introduced';
  note: string;
};

const BAND_SPECS: ReadonlyArray<{
  band: SpectralBandName;
  rangeHz: [number, number];
  targetDb: number;
  lowThreshold: number;
  highThreshold: number;
}> = [
  { band: 'rumble', rangeHz: [20, 80], targetDb: -24.0, lowThreshold: -99, highThreshold: 5.0 },
  { band: 'warmth', rangeHz: [80, 200], targetDb: -6.0, lowThreshold: -3.5, highThreshold: 3.5 },
  { band: 'mud', rangeHz: [200, 400], targetDb: -5.5, lowThreshold: -4.0, highThreshold: 2.2 },
  { band: 'boxiness', rangeHz: [400, 900], targetDb: -5.5, lowThreshold: -4.0, highThreshold: 2.3 },
  { band: 'nasal', rangeHz: [900, 2200], targetDb: -10.0, lowThreshold: -4.0, highThreshold: 2.6 },
  { band: 'presence', rangeHz: [2200, 5000], targetDb: -14.5, lowThreshold: -3.2, highThreshold: 3.5 },
  { band: 'sibilance', rangeHz: [5000, 9000], targetDb: -18.5, lowThreshold: -5.0, highThreshold: 2.8 },
  { band: 'air', rangeHz: [9000, 16000], targetDb: -24.0, lowThreshold: -4.5, highThreshold: 4.5 }
];

const PRESET_OFFSETS: Record<PolishPreset, Partial<Record<SpectralBandName, number>>> = {
  auto: {},
  podcast: { warmth: 1.0, mud: -0.8, boxiness: -0.6, presence: 0.8, air: 0.6 },
  broadcast: { warmth: 0.4, mud: -1.2, boxiness: -0.8, presence: 1.4, air: 1.0 },
  natural: {},
  warm: { warmth: 1.5, mud: -0.4, presence: -0.4, sibilance: -1.0, air: -0.5 },
  crisp: { mud: -1.0, boxiness: -0.8, presence: 1.8, air: 1.6 },
  flat: {}
};

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function round1(value: number): number {
  return Number(value.toFixed(1));
}

function percentile(sorted: number[], p: number): number {
  if (!sorted.length) return -120;
  const idx = Math.max(0, Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p)));
  return sorted[idx];
}

// ---- Radix-2 FFT (4096-point Hann window for 11.7 Hz resolution at 48 kHz) ----

const FFT_SIZE = 4096;
const FFT_HOP = 2048;
const ANALYSIS_SR = 48000;
const HANN_WINDOW = (() => {
  const w = new Float64Array(FFT_SIZE);
  for (let i = 0; i < FFT_SIZE; i += 1) {
    w[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (FFT_SIZE - 1)));
  }
  return w;
})();

const BIT_REV = (() => {
  const bits = Math.log2(FFT_SIZE);
  const rev = new Uint32Array(FFT_SIZE);
  for (let i = 0; i < FFT_SIZE; i += 1) {
    let x = i;
    let y = 0;
    for (let b = 0; b < bits; b += 1) {
      y = (y << 1) | (x & 1);
      x >>= 1;
    }
    rev[i] = y;
  }
  return rev;
})();

/** In-place iterative radix-2 Cooley-Tukey FFT on real/imag arrays of length FFT_SIZE. */
function fftInPlace(re: Float64Array, im: Float64Array): void {
  const n = FFT_SIZE;
  for (let i = 0; i < n; i += 1) {
    const j = BIT_REV[i];
    if (j > i) {
      const tr = re[i]; re[i] = re[j]; re[j] = tr;
      const ti = im[i]; im[i] = im[j]; im[j] = ti;
    }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1;
    const step = (-2 * Math.PI) / size;
    const wReStep = Math.cos(step);
    const wImStep = Math.sin(step);
    for (let start = 0; start < n; start += size) {
      let wRe = 1;
      let wIm = 0;
      for (let k = 0; k < half; k += 1) {
        const i = start + k;
        const j = i + half;
        const tr = wRe * re[j] - wIm * im[j];
        const ti = wRe * im[j] + wIm * re[j];
        re[j] = re[i] - tr;
        im[j] = im[i] - ti;
        re[i] += tr;
        im[i] += ti;
        const nextWRe = wRe * wReStep - wIm * wImStep;
        wIm = wRe * wImStep + wIm * wReStep;
        wRe = nextWRe;
      }
    }
  }
}

const RES_BIN_MIN = Math.floor((120 * FFT_SIZE) / ANALYSIS_SR);
const RES_BIN_MAX = Math.ceil((1200 * FFT_SIZE) / ANALYSIS_SR);
const RES_BIN_COUNT = RES_BIN_MAX - RES_BIN_MIN + 1;

const BAND_BIN_RANGES: ReadonlyArray<[number, number]> = BAND_SPECS.map(spec => [
  Math.max(1, Math.floor((spec.rangeHz[0] * FFT_SIZE) / ANALYSIS_SR)),
  Math.min(FFT_SIZE / 2, Math.ceil((spec.rangeHz[1] * FFT_SIZE) / ANALYSIS_SR))
]);

const WIDEBAND_BIN_LO = Math.max(1, Math.floor((80 * FFT_SIZE) / ANALYSIS_SR));
const WIDEBAND_BIN_HI = Math.min(FFT_SIZE / 2, Math.ceil((16000 * FFT_SIZE) / ANALYSIS_SR));

type SpectralBucket = {
  minDb: number;
  frames: number;
  wideband: number;
  bands: Float64Array;
  resBins: Float64Array;
};

const BUCKET_FLOORS = [-18, -26, -34, -42, -50, -60];

/** Builds a SpectralProfile from accumulated wideband, band, and low-mid bin powers. */
export function buildSpectralProfile(
  bandPowers: number[],
  widebandPower: number,
  resBinPowers: number[],
  speechFrames: number,
  sampleRate = ANALYSIS_SR
): SpectralProfile | null {
  if (speechFrames < 2 || !(widebandPower > 1e-18)) return null;
  const bands = {} as Record<SpectralBandName, SpectralBandReading>;
  const tonalIssues: string[] = [];

  for (let i = 0; i < BAND_SPECS.length; i += 1) {
    const spec = BAND_SPECS[i];
    const rel = round1(10 * Math.log10(Math.max(1e-18, bandPowers[i]) / widebandPower));
    const dev = round1(rel - spec.targetDb);
    const status: SpectralBandReading['status'] =
      dev > spec.highThreshold ? 'high' : dev < spec.lowThreshold ? 'low' : 'balanced';
    bands[spec.band] = {
      band: spec.band,
      rangeHz: spec.rangeHz,
      relativeDb: rel,
      targetDb: spec.targetDb,
      deviationDb: dev,
      status
    };
  }

  if (bands.rumble.status === 'high') tonalIssues.push('sub_rumble');
  if (bands.warmth.status === 'low') tonalIssues.push('thin_voice');
  else if (bands.warmth.status === 'high') tonalIssues.push('boomy_low_end');
  if (bands.mud.status === 'high') tonalIssues.push('muddy_low_mids');
  if (bands.boxiness.status === 'high') tonalIssues.push('boxy_room');
  if (bands.nasal.status === 'high') tonalIssues.push('nasal_mids');
  if (bands.presence.status === 'low') tonalIssues.push('muffled_voice');
  else if (bands.presence.status === 'high') tonalIssues.push('harsh_presence');
  if (bands.sibilance.status === 'high') tonalIssues.push('harsh_sibilance');
  if (bands.air.status === 'low') tonalIssues.push('dull_highs');

  // Detect narrow room-resonance peaks (120–1200 Hz) standing >= 6.5 dB above local 11-bin median
  const resonances: ResonancePeak[] = [];
  if (resBinPowers.length === RES_BIN_COUNT) {
    const dbBins = resBinPowers.map(p => 10 * Math.log10(Math.max(1e-18, p)));
    const candidates: ResonancePeak[] = [];
    const halfWin = 5;
    for (let i = halfWin; i < dbBins.length - halfWin; i += 1) {
      const val = dbBins[i];
      if (val < dbBins[i - 1] || val < dbBins[i + 1]) continue;
      const neighbors: number[] = [];
      for (let k = i - halfWin; k <= i + halfWin; k += 1) {
        if (Math.abs(k - i) >= 2) neighbors.push(dbBins[k]);
      }
      neighbors.sort((a, b) => a - b);
      const med = neighbors[Math.floor(neighbors.length / 2)];
      const prom = val - med;
      if (prom >= 6.5) {
        const freqHz = Math.round(((RES_BIN_MIN + i) * sampleRate) / FFT_SIZE);
        candidates.push({ freqHz, prominenceDb: round1(prom) });
      }
    }
    candidates.sort((a, b) => b.prominenceDb - a.prominenceDb);
    for (const cand of candidates) {
      if (resonances.length >= 2) break;
      if (resonances.every(r => Math.abs(r.freqHz - cand.freqHz) >= 90)) {
        resonances.push(cand);
      }
    }
    if (resonances.length) tonalIssues.push('room_resonance');
  }

  const tonalSummary = tonalIssues.length
    ? `Tonal profile (${speechFrames} speech frames): ${tonalIssues.join(', ')}.`
    : `Tonal profile (${speechFrames} speech frames): well-balanced across voice bands.`;

  return { sampleRate, speechFrames, bands, resonances, tonalIssues, tonalSummary };
}

/**
 * Streams 48 kHz mono PCM from bundled FFmpeg and computes an 8-band speech-only
 * spectral profile + narrow room resonance detection in one fast pass (~6 KB RAM).
 */
export async function measureSpectralProfile(
  ffmpeg: string,
  file: string,
  options: { from?: number; duration?: number; channels?: number; speechLevelDb?: number; signal?: AbortSignal } = {}
): Promise<SpectralProfile | null> {
  const from = Math.max(0, Number(options.from) || 0);
  const duration = options.duration && options.duration > 0 ? options.duration : undefined;
  const trim: string[] = [];
  if (from > 0) trim.push('-ss', String(from));
  if (duration) trim.push('-t', String(duration));
  const monoArgs = options.channels === 1
    ? ['-ac', '1']
    : ['-af', 'pan=mono|c0=0.5*c0+0.5*c1', '-ac', '1'];

  const args = [
    '-nostdin', '-hide_banner', '-v', 'error',
    ...trim,
    '-i', file,
    '-vn', '-map', '0:a:0',
    ...monoArgs,
    '-ar', String(ANALYSIS_SR),
    '-f', 'f32le',
    'pipe:1'
  ];

  const buckets: SpectralBucket[] = BUCKET_FLOORS.map(minDb => ({
    minDb,
    frames: 0,
    wideband: 0,
    bands: new Float64Array(BAND_SPECS.length),
    resBins: new Float64Array(RES_BIN_COUNT)
  }));

  const re = new Float64Array(FFT_SIZE);
  const im = new Float64Array(FFT_SIZE);
  const ring = new Float32Array(FFT_SIZE);
  let ringFilled = 0;
  let leftover = Buffer.alloc(0);

  const processFrame = (samples: Float32Array) => {
    let sumSq = 0;
    for (let i = 0; i < FFT_SIZE; i += 1) {
      const s = samples[i];
      sumSq += s * s;
      re[i] = s * HANN_WINDOW[i];
      im[i] = 0;
    }
    const rmsDb = 10 * Math.log10(sumSq / FFT_SIZE + 1e-18);
    if (rmsDb < BUCKET_FLOORS[BUCKET_FLOORS.length - 1]) return;

    fftInPlace(re, im);

    let wide = 0;
    for (let bin = WIDEBAND_BIN_LO; bin <= WIDEBAND_BIN_HI; bin += 1) {
      wide += re[bin] * re[bin] + im[bin] * im[bin];
    }
    if (!(wide > 1e-18)) return;

    const frameBands = new Float64Array(BAND_SPECS.length);
    for (let b = 0; b < BAND_BIN_RANGES.length; b += 1) {
      const [lo, hi] = BAND_BIN_RANGES[b];
      let p = 0;
      for (let bin = lo; bin <= hi; bin += 1) {
        p += re[bin] * re[bin] + im[bin] * im[bin];
      }
      frameBands[b] = p;
    }

    for (const bucket of buckets) {
      if (rmsDb < bucket.minDb) continue;
      bucket.frames += 1;
      bucket.wideband += wide;
      for (let b = 0; b < BAND_SPECS.length; b += 1) bucket.bands[b] += frameBands[b];
      for (let r = 0; r < RES_BIN_COUNT; r += 1) {
        const bin = RES_BIN_MIN + r;
        bucket.resBins[r] += re[bin] * re[bin] + im[bin] * im[bin];
      }
    }
  };

  await new Promise<void>((resolve, reject) => {
    if (options.signal?.aborted) {
      reject(new Error('Canceled'));
      return;
    }
    const child = spawn(ffmpeg, args, { windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    const onAbort = () => { try { child.kill(); } catch {} };
    options.signal?.addEventListener('abort', onAbort, { once: true });
    child.stderr.on('data', chunk => { stderr = (stderr + chunk.toString()).slice(-1000); });
    child.stdout.on('data', (chunk: Buffer) => {
      const buf = leftover.length ? Buffer.concat([leftover, chunk]) : chunk;
      const sampleCount = Math.floor(buf.length / 4);
      const byteUsed = sampleCount * 4;
      leftover = byteUsed < buf.length ? Buffer.from(buf.subarray(byteUsed)) : Buffer.alloc(0);
      const view = new Float32Array(buf.buffer, buf.byteOffset, sampleCount);
      let idx = 0;
      while (idx < view.length) {
        const take = Math.min(FFT_SIZE - ringFilled, view.length - idx);
        ring.set(view.subarray(idx, idx + take), ringFilled);
        ringFilled += take;
        idx += take;
        if (ringFilled === FFT_SIZE) {
          processFrame(ring);
          ring.copyWithin(0, FFT_HOP);
          ringFilled = FFT_SIZE - FFT_HOP;
        }
      }
    });
    child.once('error', err => {
      options.signal?.removeEventListener('abort', onAbort);
      reject(err);
    });
    child.once('close', code => {
      options.signal?.removeEventListener('abort', onAbort);
      if (options.signal?.aborted) reject(new Error('Canceled'));
      else if (code === 0) resolve();
      else reject(new Error(`Spectral analysis failed (${code}): ${stderr.slice(-300)}`));
    });
  });

  // Choose the speech-only bucket matching speechLevelDb - 18 dB (ignoring pauses/noise)
  const targetFloor = Number.isFinite(options.speechLevelDb)
    ? clamp((options.speechLevelDb as number) - 18, -58, -18)
    : -42;

  let chosen = buckets[buckets.length - 1];
  for (const bucket of buckets) {
    if (bucket.minDb <= targetFloor + 4 && bucket.frames >= 6) {
      chosen = bucket;
      break;
    }
  }
  if (chosen.frames < 2) {
    chosen = buckets.find(b => b.frames >= 2) || chosen;
  }

  return buildSpectralProfile(
    Array.from(chosen.bands),
    chosen.wideband,
    Array.from(chosen.resBins),
    chosen.frames,
    ANALYSIS_SR
  );
}

/**
 * Summarizes 10 ms RMS dB bins into noise floor, speech level, and SNR.
 * Speech level is measured over active bins (> -65 dB); noise floor is the median
 * of pause bins (< speech - 14 dB) including digitally quiet pauses (clamped at
 * -85 dB so studio/denoised silence reads as clean rather than being dropped).
 */
export function summarizeEnvelope(bins: number[]): Pick<AudioStats, 'silent' | 'noiseFloorDb' | 'speechLevelDb' | 'snrDb' | 'speechRatio'> {
  const finite = bins.filter(db => Number.isFinite(db));
  const active = finite.filter(db => db > -65).sort((a, b) => a - b);
  if (active.length < 5) {
    return { silent: true, noiseFloorDb: -120, speechLevelDb: -120, snrDb: 0, speechRatio: 0 };
  }
  const speechLevelDb = Number(percentile(active, 0.85).toFixed(1));
  const pauseCutoff = speechLevelDb - 14;
  const pauses = finite.filter(db => db < pauseCutoff).sort((a, b) => a - b);
  const sortedAll = [...finite].sort((a, b) => a - b);
  const rawFloor = pauses.length >= Math.max(5, Math.floor(finite.length * 0.05))
    ? percentile(pauses, 0.5)
    : percentile(sortedAll, 0.1);
  const noiseFloorDb = Number(Math.max(-85, rawFloor).toFixed(1));
  const snrDb = Number(Math.max(0, speechLevelDb - noiseFloorDb).toFixed(1));
  const speechBins = finite.filter(db => db >= speechLevelDb - 18).length;
  const speechRatio = Number((speechBins / Math.max(1, finite.length)).toFixed(2));
  return { silent: false, noiseFloorDb, speechLevelDb, snrDb, speechRatio };
}

/**
 * Plans a safe, musical, bounded parametric EQ + de-esser + vocal dynamics chain
 * from measured acoustic + spectral stats and optional preset/custom overrides.
 */
export function planVoicePolish(stats: AudioStats, options: PolishOptions = {}): VoicePolishPlan {
  const preset: PolishPreset = options.preset || 'auto';
  const notes: string[] = [];
  const spectral = stats.spectral || null;

  const isNoisy = stats.snrDb < 22 || stats.noiseFloorDb > -45;
  const maxGainScale = preset === 'natural' ? 0.42 : 0.55;
  const maxBoost = preset === 'natural' ? 2.2 : 3.5;
  const maxCut = preset === 'natural' ? -3.0 : -4.5;
  const highBoostScale = isNoisy ? 0.35 : 1.0;
  if (isNoisy) {
    notes.push('High-frequency EQ boosts are scaled down to avoid amplifying background hiss (run denoise first for best results).');
  }

  const rumbleHigh = Boolean(
    spectral?.bands.rumble.status === 'high' ||
    (stats.lowEndDb !== null && stats.lowEndDb > stats.speechLevelDb - 12 && stats.lowEndDb > -45)
  );
  const highpassHz = clamp(
    Math.round(Number.isFinite(Number(options.highpassHz)) ? Number(options.highpassHz) : rumbleHigh ? 95 : 80),
    30,
    180
  );

  const eqBands: EqBand[] = [];
  const presetOffsets = PRESET_OFFSETS[preset] || {};

  if (preset !== 'flat' && !options.replaceAutoEq) {
    if (spectral) {
      // Adaptive band corrections relative to broadcast studio target + preset flavor
      const planBand = (
        band: SpectralBandName,
        type: EqFilterType,
        freq: number,
        q: number,
        deadband: number,
        isHighFreq: boolean,
        reasonHigh: string,
        reasonLow: string
      ) => {
        const reading = spectral.bands[band];
        const desiredTarget = reading.targetDb + (presetOffsets[band] || 0);
        const errorDb = reading.relativeDb - desiredTarget;
        if (Math.abs(errorDb) < deadband) return;
        let gain = -errorDb * maxGainScale;
        if (gain > 0 && isHighFreq) gain *= highBoostScale;
        gain = clamp(gain, maxCut, maxBoost);
        // Never boost pure mud/boxiness/nasal/sibilance just because they're quiet — only cut excess or gently fill warmth/presence/air
        if (['mud', 'boxiness', 'nasal', 'sibilance'].includes(band) && gain > 0) return;
        if (Math.abs(gain) < 0.6) return;
        eqBands.push({
          type,
          freq,
          gainDb: round1(gain),
          q,
          reason: gain < 0 ? reasonHigh : reasonLow
        });
      };

      planBand('warmth', 'lowshelf', 140, 0.8, 1.4, false, 'Tame boomy proximity low end', 'Add close-mic vocal warmth');
      planBand('mud', 'peaking', 270, 1.3, 1.2, false, 'Cut muddy low-mids', '');
      planBand('boxiness', 'peaking', 580, 1.6, 1.3, false, 'Cut untreated room boxiness', '');
      planBand('nasal', 'peaking', 1350, 1.8, 1.6, false, 'Reduce nasal mid-honk', '');
      planBand('presence', 'peaking', 3300, 1.1, 1.2, true, 'Soften harsh upper-mids', 'Lift vocal clarity and presence');
      planBand('sibilance', 'peaking', 6800, 2.2, 1.8, true, 'Tame sibilant highs', '');
      planBand('air', 'highshelf', 10000, 0.7, 2.0, true, 'Smooth overly bright top end', 'Restore studio vocal air');

      // Add narrow notches for sharp room resonances (120–1200 Hz)
      for (const res of spectral.resonances.slice(0, 2)) {
        const notchGain = round1(clamp(-(res.prominenceDb - 4.5) * 0.65, -4.5, -1.5));
        if (notchGain <= -1.5) {
          eqBands.push({
            type: 'peaking',
            freq: res.freqHz,
            gainDb: notchGain,
            q: 4.0,
            reason: `Notch ${res.freqHz} Hz room resonance (+${res.prominenceDb} dB peak)`
          });
        }
      }
    } else if (preset !== 'auto') {
      // Fallback tasteful preset curve if spectral profile wasn't measured
      if (preset === 'podcast') {
        eqBands.push(
          { type: 'lowshelf', freq: 140, gainDb: 1.5, q: 0.8, reason: 'Podcast warmth' },
          { type: 'peaking', freq: 270, gainDb: -2.0, q: 1.3, reason: 'Clean mud' },
          { type: 'peaking', freq: 3300, gainDb: 1.5, q: 1.1, reason: 'Vocal presence' },
          { type: 'highshelf', freq: 10000, gainDb: 1.0, q: 0.7, reason: 'Studio air' }
        );
      } else if (preset === 'broadcast') {
        eqBands.push(
          { type: 'peaking', freq: 260, gainDb: -2.5, q: 1.4, reason: 'Tighten low-mids' },
          { type: 'peaking', freq: 560, gainDb: -1.5, q: 1.6, reason: 'Clean boxiness' },
          { type: 'peaking', freq: 3400, gainDb: 2.0, q: 1.1, reason: 'Broadcast clarity' },
          { type: 'highshelf', freq: 10000, gainDb: 1.2, q: 0.7, reason: 'Crisp top end' }
        );
      } else if (preset === 'warm') {
        eqBands.push(
          { type: 'lowshelf', freq: 150, gainDb: 2.0, q: 0.8, reason: 'Warm body' },
          { type: 'peaking', freq: 6500, gainDb: -1.8, q: 2.0, reason: 'Soften harsh highs' }
        );
      } else if (preset === 'crisp') {
        eqBands.push(
          { type: 'peaking', freq: 280, gainDb: -2.0, q: 1.3, reason: 'Remove mud' },
          { type: 'peaking', freq: 3400, gainDb: 2.2, q: 1.1, reason: 'Lift clarity' },
          { type: 'highshelf', freq: 9500, gainDb: 1.8, q: 0.7, reason: 'Add air' }
        );
      }
    }
  }

  // Merge user/agent custom EQ bands
  if (Array.isArray(options.eq)) {
    for (const raw of options.eq.slice(0, 12)) {
      const freq = Math.round(clamp(Number(raw?.freq) || 0, 25, 18000));
      if (!freq) continue;
      const type: EqFilterType =
        raw.type && ['highpass', 'lowshelf', 'peaking', 'highshelf'].includes(raw.type)
          ? raw.type
          : 'peaking';
      const gainDb = round1(clamp(Number(raw?.gainDb) || 0, -12, 12));
      if (type !== 'highpass' && Math.abs(gainDb) < 0.2) continue;
      const q = round1(clamp(Number(raw?.q) || (type === 'peaking' ? 1.4 : 0.7), 0.3, 10));
      eqBands.push({ type, freq, gainDb, q, reason: raw.reason || 'Custom EQ band' });
    }
  }

  // Adaptive de-esser intensity (0..1)
  let deessIntensity = 0;
  if (options.deess === false || options.deess === 0) {
    deessIntensity = 0;
  } else if (typeof options.deess === 'number' && Number.isFinite(options.deess)) {
    deessIntensity = Number(clamp(options.deess, 0, 1).toFixed(2));
  } else if (options.deess === true) {
    deessIntensity = 0.4;
  } else if (preset !== 'flat') {
    const sibDev = spectral?.bands.sibilance.deviationDb ?? 0;
    const boostedHighs = eqBands.some(b => b.freq >= 2500 && b.gainDb >= 1.2);
    if (sibDev >= 2.2) deessIntensity = Number(clamp(0.28 + (sibDev - 2.0) * 0.08, 0.28, 0.65).toFixed(2));
    else if (boostedHighs) deessIntensity = 0.25;
  }

  const compression: CompressionMode =
    options.compression ||
    (preset === 'podcast' ? 'podcast' : preset === 'natural' ? 'light' : 'medium');

  const targetLufs = round1(clamp(Number.isFinite(Number(options.targetLufs)) ? Number(options.targetLufs) : -16, -24, -11));
  const lra = round1(clamp(
    Number.isFinite(Number(options.lra))
      ? Number(options.lra)
      : preset === 'podcast' || preset === 'broadcast'
        ? 7
        : 9,
    4,
    18
  ));
  const truePeakDb = round1(clamp(Number.isFinite(Number(options.truePeakDb)) ? Number(options.truePeakDb) : -1.5, -3, -0.5));

  const preFilter = buildPolishPreFilter({ highpassHz, eqBands, deessIntensity, compression });

  return {
    preset,
    highpassHz,
    eqBands,
    deessIntensity,
    compression,
    targetLufs,
    lra,
    truePeakDb,
    preFilter,
    notes
  };
}

/** Builds the FFmpeg audio filter graph preceding linear loudness normalization. */
export function buildPolishPreFilter(spec: {
  highpassHz: number;
  eqBands: EqBand[];
  deessIntensity: number;
  compression: CompressionMode;
}): string {
  const filters: string[] = [];
  if (spec.highpassHz > 0) {
    filters.push(`highpass=f=${spec.highpassHz}:poles=2`);
  }
  for (const band of spec.eqBands) {
    const q = Number.isFinite(band.q) ? band.q! : band.type === 'peaking' ? 1.4 : 0.7;
    if (band.type === 'highpass') {
      filters.push(`highpass=f=${band.freq}:poles=2`);
    } else if (band.type === 'lowshelf') {
      filters.push(`lowshelf=f=${band.freq}:t=q:w=${q}:g=${band.gainDb}`);
    } else if (band.type === 'highshelf') {
      filters.push(`highshelf=f=${band.freq}:t=q:w=${q}:g=${band.gainDb}`);
    } else {
      filters.push(`equalizer=f=${band.freq}:t=q:w=${q}:g=${band.gainDb}`);
    }
  }
  if (spec.deessIntensity > 0) {
    filters.push(`deesser=i=${spec.deessIntensity.toFixed(2)}:m=0.5:f=0.5:s=o`);
  }
  // Smooth vocal dynamics with makeup=1 (linear unity gain = 0 dB; exact loudness comes next, avoiding noise-floor lift)
  if (spec.compression === 'light') {
    filters.push('acompressor=threshold=-20dB:ratio=2:attack=12:release=160:knee=4:makeup=1');
  } else if (spec.compression === 'medium') {
    filters.push('acompressor=threshold=-22dB:ratio=2.8:attack=8:release=130:knee=4:makeup=1');
  } else if (spec.compression === 'podcast') {
    // 2-stage studio podcast dynamics: fast gentle peak catch + smooth vocal leveler
    filters.push('acompressor=threshold=-16dB:ratio=3.5:attack=3:release=50:knee=3:makeup=1');
    filters.push('acompressor=threshold=-24dB:ratio=2.5:attack=12:release=150:knee=5:makeup=1');
  }
  return filters.join(',');
}

/** Classifies acoustic + tonal quality and gives the agent concrete next parameters. */
export function classifyAudioQuality(stats: AudioStats): AudioDiagnosis {
  if (stats.silent || stats.speechLevelDb < -65) {
    return {
      verdict: 'silent',
      needsDenoise: false,
      needsPolish: false,
      issues: ['silent_or_very_quiet'],
      recommendedStrength: 0,
      recommendedVoiceChain: false,
      recommendedPreset: 'flat',
      recommendedEq: [],
      summary: 'Audio is silent or nearly inaudible; check the input track or time range.',
      stats
    };
  }
  const issues: string[] = [];
  if (stats.noiseFloorDb > -42 || stats.snrDb < 20) issues.push('high_noise_floor');
  else if (stats.noiseFloorDb > -52 || stats.snrDb < 30) issues.push('noticeable_noise_floor');
  if (stats.snrDb < 22) issues.push('low_snr');
  if (stats.lowEndDb !== null && stats.lowEndDb > stats.speechLevelDb - 12 && stats.lowEndDb > -45) issues.push('low_end_rumble');
  if (stats.truePeakDb !== null && stats.truePeakDb > -0.5) issues.push('clipping_risk');
  if (stats.lufs !== null && stats.lufs < -24) issues.push('quiet_dialogue');
  if (stats.lufs !== null && stats.lufs > -11) issues.push('loud_dialogue');
  if (stats.spectral?.tonalIssues.length) {
    for (const t of stats.spectral.tonalIssues) {
      if (!issues.includes(t)) issues.push(t);
    }
  }

  let verdict: AudioDiagnosis['verdict'] = 'clean';
  if (stats.noiseFloorDb > -35 || stats.snrDb < 15) verdict = 'very_noisy';
  else if (stats.noiseFloorDb > -45 || stats.snrDb < 24) verdict = 'noisy';
  else if (stats.noiseFloorDb > -54 || stats.snrDb < 32) verdict = 'mild_noise';

  const needsDenoise = verdict !== 'clean';
  const recommendedStrength =
    verdict === 'very_noisy' ? 1 : verdict === 'noisy' ? 0.9 : verdict === 'mild_noise' ? 0.75 : 0;

  const plan = planVoicePolish(stats, { preset: 'auto' });
  const hasTonalFix = plan.eqBands.length > 0 || plan.deessIntensity > 0;
  const recommendedVoiceChain =
    hasTonalFix ||
    issues.includes('low_end_rumble') ||
    issues.includes('quiet_dialogue') ||
    issues.includes('loud_dialogue') ||
    (stats.lra !== null && stats.lra > 12);
  const needsPolish = recommendedVoiceChain;
  const recommendedPreset: PolishPreset = hasTonalFix ? 'podcast' : 'natural';

  const lufsText = stats.lufs !== null ? `, ${stats.lufs} LUFS` : '';
  const tonalText = stats.spectral?.tonalIssues.length
    ? ` Tonal issues: ${stats.spectral.tonalIssues.join(', ')}.`
    : '';
  const summary = !needsDenoise
    ? needsPolish
      ? `Audio is noise-clean (noise floor ${stats.noiseFloorDb} dB, SNR ${stats.snrDb} dB${lufsText}), but EQ/loudness polish will improve it.${tonalText} Run smoothy_audio action "polish" (preset "${recommendedPreset}").`
      : `Audio is clean and balanced (noise floor ${stats.noiseFloorDb} dB, SNR ${stats.snrDb} dB${lufsText}). Skip denoising unless you hear specific background music.`
    : `${verdict.replace('_', ' ')} audio (noise floor ${stats.noiseFloorDb} dB, speech ${stats.speechLevelDb} dB, SNR ${stats.snrDb} dB${lufsText}).${tonalText} Run smoothy_audio action "denoise" with strength ${recommendedStrength}${recommendedVoiceChain ? ' and voiceChain:true' : ''}.`;

  return {
    verdict,
    needsDenoise,
    needsPolish,
    issues,
    recommendedStrength,
    recommendedVoiceChain,
    recommendedPreset,
    recommendedEq: plan.eqBands,
    summary,
    stats
  };
}

/** Compares before and after audio stats so the agent can verify noise removal & EQ objectively. */
export function compareAudioStats(before: AudioStats, after: AudioStats): AudioComparison {
  const noiseReductionDb = Number((before.noiseFloorDb - after.noiseFloorDb).toFixed(1));
  const speechDeltaDb = Number((after.speechLevelDb - before.speechLevelDb).toFixed(1));
  const snrGainDb = Number((after.snrDb - before.snrDb).toFixed(1));
  const lufsDelta =
    before.lufs !== null && after.lufs !== null ? Number((after.lufs - before.lufs).toFixed(1)) : null;

  let bandDeltas: Partial<Record<SpectralBandName, number>> | undefined;
  let tonalImproved = false;
  if (before.spectral && after.spectral) {
    bandDeltas = {};
    let beforeErr = 0;
    let afterErr = 0;
    for (const spec of BAND_SPECS) {
      const b = before.spectral.bands[spec.band];
      const a = after.spectral.bands[spec.band];
      bandDeltas[spec.band] = round1(a.relativeDb - b.relativeDb);
      if (spec.band !== 'rumble') {
        beforeErr += Math.abs(b.deviationDb);
        afterErr += Math.abs(a.deviationDb);
      }
    }
    if (beforeErr - afterErr >= 2.0) tonalImproved = true;
  }

  let verdict: AudioComparison['verdict'] = 'minimal_change';
  let note = 'Little measurable change in the noise floor or tonal balance.';

  // Detect invented noise/static (noise floor jumped significantly while SNR dropped)
  if (snrGainDb <= -4 && noiseReductionDb <= -4 && after.noiseFloorDb > -58) {
    verdict = 'noise_introduced';
    note = `Warning: noise floor rose by ${Math.abs(noiseReductionDb)} dB (SNR dropped ${before.snrDb} → ${after.snrDb} dB). Lower high-frequency boosts or run denoise before EQ.`;
  } else if (speechDeltaDb < -4.5 && (before.lufs === null || after.lufs === null || Math.abs(after.lufs - before.lufs) > 4)) {
    verdict = 'over_processed';
    note = `Speech level dropped by ${Math.abs(speechDeltaDb)} dB. Retry with lower strength (for example 0.7) to keep the voice fuller.`;
  } else if (noiseReductionDb >= 3 || snrGainDb >= 3 || tonalImproved || (lufsDelta !== null && Math.abs(lufsDelta) >= 2 && after.lufs !== null && Math.abs(after.lufs - (-16)) <= 2.5)) {
    verdict = 'improved';
    if (noiseReductionDb >= 3) {
      note = `Noise floor dropped by ${noiseReductionDb} dB (SNR ${before.snrDb} → ${after.snrDb} dB, speech Δ ${speechDeltaDb >= 0 ? '+' : ''}${speechDeltaDb} dB${tonalImproved ? ', tonal balance improved' : ''}).`;
    } else if (tonalImproved) {
      note = `Tonal EQ balance improved toward studio voice target (SNR ${before.snrDb} → ${after.snrDb} dB${after.lufs !== null ? `, loudness ${after.lufs} LUFS` : ''}).`;
    } else {
      note = `SNR/loudness improved (SNR ${before.snrDb} → ${after.snrDb} dB; loudness Δ ${lufsDelta !== null ? `${lufsDelta >= 0 ? '+' : ''}${lufsDelta} LUFS` : 'adjusted'}).`;
    }
  }

  return {
    before,
    after,
    delta: { noiseReductionDb, speechDeltaDb, snrGainDb, lufsDelta, ...(bandDeltas ? { bandDeltas } : {}) },
    verdict,
    note
  };
}

/** Parses Overall RMS level dB from ffmpeg astats output. */
export function parseOverallRmsDb(stderr: string): number | null {
  const overall = stderr.slice(stderr.lastIndexOf('Overall'));
  const match = overall.match(/RMS level dB:\s*(-?\d+(?:\.\d+)?|-inf)/i);
  if (!match) return null;
  if (match[1].toLowerCase() === '-inf') return -120;
  const value = Number(match[1]);
  return Number.isFinite(value) ? Number(value.toFixed(1)) : null;
}

export type LoudnormMeasurement = {
  inputI: number;
  inputTp: number;
  inputLra: number;
  inputThresh: number;
  targetOffset: number;
};

/** Parses FFmpeg loudnorm print_format=json block from stderr. */
export function parseLoudnormJson(stderr: string): LoudnormMeasurement | null {
  const start = stderr.lastIndexOf('{');
  const end = stderr.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    const data = JSON.parse(stderr.slice(start, end + 1));
    const inputI = Number(data.input_i);
    const inputTp = Number(data.input_tp);
    const inputLra = Number(data.input_lra);
    const inputThresh = Number(data.input_thresh);
    const targetOffset = Number(data.target_offset);
    if (![inputI, inputTp, inputLra, inputThresh, targetOffset].every(Number.isFinite)) return null;
    return { inputI, inputTp, inputLra, inputThresh, targetOffset };
  } catch {
    return null;
  }
}

/** Measures envelope + ebur128 loudness + sub-100Hz rumble + 8-band speech spectral profile. */
export async function measureAudioStats(
  ffmpeg: string,
  file: string,
  options: { from?: number; duration?: number; channels?: number; includeSpectral?: boolean; signal?: AbortSignal } = {}
): Promise<AudioStats> {
  const from = Math.max(0, Number(options.from) || 0);
  const duration = options.duration && options.duration > 0 ? options.duration : undefined;
  const trim: string[] = [];
  if (from > 0) trim.push('-ss', String(from));
  if (duration) trim.push('-t', String(duration));

  const [bins, loudRun, rumbleRun] = await Promise.all([
    computeEnvelope(ffmpeg, file, { from, duration, binMs: 10, channels: options.channels || 2, signal: options.signal }),
    runEngine(
      ffmpeg,
      'ffmpeg',
      ['-nostdin', '-hide_banner', ...trim, '-i', file, '-vn', '-map', '0:a:0', '-af', 'ebur128=peak=true', '-f', 'null', '-'],
      { cwd: os.tmpdir(), signal: options.signal, timeoutMs: 300_000, tailLines: 200 }
    ),
    runEngine(
      ffmpeg,
      'ffmpeg',
      ['-nostdin', '-hide_banner', ...trim, '-i', file, '-vn', '-map', '0:a:0', '-af', 'lowpass=f=100,astats=metadata=0:reset=0', '-f', 'null', '-'],
      { cwd: os.tmpdir(), signal: options.signal, timeoutMs: 300_000, tailLines: 200 }
    ).catch(() => ({ exitCode: 1, stderrTail: [] as string[] }))
  ]);

  const env = summarizeEnvelope(bins);
  const loud = loudRun.exitCode === 0 ? parseEbur128(loudRun.stderrTail.join('\n')) : { integrated: null, lra: null, truePeak: null, threshold: null };
  const lowEndDb = rumbleRun.exitCode === 0 ? parseOverallRmsDb(rumbleRun.stderrTail.join('\n')) : null;

  let spectral: SpectralProfile | null = null;
  if (options.includeSpectral !== false && !env.silent) {
    spectral = await measureSpectralProfile(ffmpeg, file, {
      from,
      duration,
      channels: options.channels || 2,
      speechLevelDb: env.speechLevelDb,
      signal: options.signal
    }).catch(() => null);
  }

  return {
    ...env,
    lufs: loud.integrated,
    lra: loud.lra,
    truePeakDb: loud.truePeak,
    lowEndDb,
    spectral
  };
}

/**
 * Applies adaptive studio EQ + de-esser + smooth dynamics + strictly linear
 * 2-pass loudness normalization (never uses dynamic loudnorm gain pumping).
 * Writes a 48 kHz 24-bit PCM WAV.
 */
export async function applyVoicePolish(
  ffmpeg: string,
  inputMedia: string,
  outputWav: string,
  options: {
    plan: VoicePolishPlan;
    from?: number;
    duration?: number;
    signal?: AbortSignal;
  }
): Promise<{ linearMode: 'loudnorm_2pass' | 'constant_gain_limiter' | 'limiter_only'; appliedGainDb: number; filterGraph: string }> {
  const { plan, signal } = options;
  const from = Math.max(0, Number(options.from) || 0);
  const duration = options.duration && options.duration > 0 ? options.duration : undefined;
  const trim: string[] = [];
  if (from > 0) trim.push('-ss', String(from));
  if (duration) trim.push('-t', String(duration));

  const pre = plan.preFilter ? `${plan.preFilter},` : '';
  const pass1Filter = `${pre}loudnorm=I=${plan.targetLufs}:TP=${plan.truePeakDb}:LRA=${plan.lra}:print_format=json`;

  // Pass 1: measure post-EQ/dynamics integrated loudness & true peak
  const measureRun = await runEngine(
    ffmpeg,
    'ffmpeg',
    ['-nostdin', '-hide_banner', ...trim, '-i', inputMedia, '-vn', '-map', '0:a:0', '-af', pass1Filter, '-f', 'null', '-'],
    { cwd: path.dirname(outputWav), signal, timeoutMs: 600_000, tailLines: 120 }
  );
  if (measureRun.exitCode !== 0) {
    throw new Error(`Voice polish measurement failed: ${measureRun.stderrTail.join('\n').slice(-400)}`);
  }

  const measured = parseLoudnormJson(measureRun.stderrTail.join('\n'));
  const limitLinear = Math.pow(10, plan.truePeakDb / 20).toFixed(4);
  let tailFilter = `alimiter=limit=${limitLinear}:attack=5:release=60:level=disabled`;
  let linearMode: 'loudnorm_2pass' | 'constant_gain_limiter' | 'limiter_only' = 'limiter_only';
  let appliedGainDb = 0;

  if (measured && measured.inputI > -60 && measured.inputI < 0) {
    const neededGain = clamp(plan.targetLufs - measured.inputI, -18, 22);
    const projectedTp = measured.inputTp + neededGain;
    // FFmpeg loudnorm stays strictly linear ONLY when projectedTp <= TP.
    // When peaks would exceed TP, use exact constant gain + transparent lookahead
    // limiter (level=disabled) so quiet pauses are NEVER dynamically pumped into static!
    if (projectedTp <= plan.truePeakDb - 0.25 && measured.inputLra <= plan.lra + 1) {
      tailFilter =
        `loudnorm=I=${plan.targetLufs}:TP=${plan.truePeakDb}:LRA=${plan.lra}` +
        `:measured_I=${measured.inputI}:measured_TP=${measured.inputTp}:measured_LRA=${measured.inputLra}` +
        `:measured_thresh=${measured.inputThresh}:offset=${measured.targetOffset}:linear=true`;
      linearMode = 'loudnorm_2pass';
      appliedGainDb = round1(neededGain);
    } else {
      tailFilter = `volume=${neededGain.toFixed(2)}dB,alimiter=limit=${limitLinear}:attack=5:release=60:level=disabled`;
      linearMode = 'constant_gain_limiter';
      appliedGainDb = round1(neededGain);
    }
  }

  const filterGraph = `${pre}${tailFilter}`;
  const tmp = path.join(path.dirname(outputWav), `.smoothy-vc-${randomUUID()}.tmp.wav`);
  try {
    const res = await runEngine(
      ffmpeg,
      'ffmpeg',
      [
        '-nostdin', '-hide_banner', '-v', 'error', '-y',
        ...trim, '-i', inputMedia,
        '-vn', '-map', '0:a:0',
        '-af', filterGraph,
        '-ar', '48000', '-c:a', 'pcm_s24le',
        tmp
      ],
      { cwd: path.dirname(outputWav), signal, timeoutMs: 600_000, tailLines: 60 }
    );
    if (res.exitCode !== 0) throw new Error(`Voice polish failed: ${res.stderrTail.join('\n').slice(-400)}`);
    await fs.rename(tmp, outputWav);
    return { linearMode, appliedGainDb, filterGraph };
  } finally {
    await fs.rm(tmp, { force: true }).catch(() => {});
  }
}

/**
 * Applies adaptive broadcast voice polish (measured spectral EQ + adaptive de-esser
 * + smooth vocal compression + strictly linear 2-pass loudnorm) to a WAV.
 */
export async function applyVoiceChain(
  ffmpeg: string,
  inputWav: string,
  outputWav: string,
  signal?: AbortSignal,
  options?: PolishOptions & { stats?: AudioStats | null }
): Promise<{ plan: VoicePolishPlan; linearMode: string; appliedGainDb: number; filterGraph: string }> {
  const stats = options?.stats || await measureAudioStats(ffmpeg, inputWav, { channels: 2, includeSpectral: true, signal });
  const plan = planVoicePolish(stats, options);
  const run = await applyVoicePolish(ffmpeg, inputWav, outputWav, { plan, signal });
  return { plan, ...run };
}

/** Losslessly copies the source video stream with the cleaned audio track into a new file. */
export async function muxCleanedVideo(
  ffmpeg: string,
  sourceVideo: string,
  cleanedAudio: string,
  outputVideo: string,
  signal?: AbortSignal
): Promise<void> {
  const ext = path.extname(outputVideo) || '.mp4';
  const tmp = path.join(path.dirname(outputVideo), `.smoothy-mux-${randomUUID()}.tmp${ext}`);
  try {
    const res = await runEngine(
      ffmpeg,
      'ffmpeg',
      [
        '-nostdin', '-hide_banner', '-v', 'error', '-y',
        '-i', sourceVideo, '-i', cleanedAudio,
        '-map', '0:v', '-map', '1:a:0', '-map_metadata', '0',
        '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k',
        '-shortest', '-movflags', '+faststart',
        tmp
      ],
      { cwd: path.dirname(outputVideo), signal, timeoutMs: 600_000, tailLines: 60 }
    );
    if (res.exitCode !== 0) throw new Error(`Video mux failed: ${res.stderrTail.join('\n').slice(-400)}`);
    await fs.rename(tmp, outputVideo);
  } finally {
    await fs.rm(tmp, { force: true }).catch(() => {});
  }
}

/** Normalizes a strength input (0..1 or 0..100) into an integer percentage 0..100. */
export function normalizeStrengthPercent(raw: unknown, fallback = 100): number {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  if (n >= 0 && n <= 1) return Math.round(n * 100);
  return Math.max(0, Math.min(100, Math.round(n)));
}
