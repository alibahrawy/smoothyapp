/**
 * VAD Runner - Pure JavaScript energy-based voice activity detection
 * Tuned to match node-vad output as closely as possible
 */

import { calculateRMS, readWavFile } from './wav-utils';

export interface SpeechSegment {
  start: number;
  end: number;
  speaker: string;
  rms?: number;
}

interface AudioSource {
  path: string;
  speaker: string;
}

const FRAME_SIZE = 480; // 30ms at 16kHz
const SAMPLE_RATE = 16000;

// Tuned settings to match node-vad behavior
const MIN_SPEECH_DURATION_MS = 100;   // Match node-vad default
const MAX_SILENCE_BRIDGE_MS = 300;    // Match node-vad default
const POST_MERGE_GAP_MS = 500;        // Additional merging pass

/**
 * Compute per-frame RMS energies once and derive an adaptive speech threshold
 * (noise floor + dynamic range analysis).
 */
async function analyzeFramesAndThreshold(
  samples: Int16Array,
  aggressiveness: number,
  signal?: AbortSignal
): Promise<{ threshold: number; frameEnergies: Float32Array }> {
  const frameCount = Math.ceil(samples.length / FRAME_SIZE);
  const frameEnergies = new Float32Array(frameCount);

  for (let frameIdx = 0, i = 0; i < samples.length; frameIdx++, i += FRAME_SIZE) {
    if (frameIdx % 1024 === 0) { await new Promise<void>(resolve => setImmediate(resolve)); signal?.throwIfAborted(); }
    frameEnergies[frameIdx] = calculateRMS(samples, i, FRAME_SIZE);
  }

  const sorted = Float32Array.from(frameEnergies).sort();

  // Get noise floor (10th percentile) and speech level estimate (70th percentile)
  const noiseFloorIdx = Math.floor(sorted.length * 0.1);
  const speechLevelIdx = Math.floor(sorted.length * 0.7);

  const noiseFloor = sorted[noiseFloorIdx] || 0.001;
  const speechLevel = sorted[speechLevelIdx] || 0.01;

  // Calculate threshold as a point between noise and speech
  // Aggressiveness 0-3: less aggressive = lower threshold (more sensitive)
  // Multipliers: [1.5, 2.0, 2.5, 3.0] of noise floor, capped below speech level
  const multipliers = [1.5, 2.0, 2.5, 3.0];
  const multiplier = multipliers[Math.min(aggressiveness, 3)];

  let threshold = noiseFloor * multiplier;

  // Ensure threshold is well below speech level
  const maxThreshold = noiseFloor + (speechLevel - noiseFloor) * 0.3;
  threshold = Math.min(threshold, maxThreshold);

  // Absolute minimum/maximum bounds
  threshold = Math.max(threshold, 0.005);  // Don't go below absolute minimum
  threshold = Math.min(threshold, 0.03);   // Don't go above absolute maximum

  return { threshold, frameEnergies };
}

async function detectSpeech(
  samples: Int16Array,
  speaker: string,
  aggressiveness: number = 3,
  signal?: AbortSignal
): Promise<SpeechSegment[]> {
  // Compute frame energies once and reuse them for speech segmentation.
  const { threshold, frameEnergies } = await analyzeFramesAndThreshold(samples, aggressiveness, signal);
  console.log(`    Adaptive threshold: ${threshold.toFixed(4)}`);

  const segments: SpeechSegment[] = [];

  let inSpeech = false;
  let speechStart = 0;
  let silenceFrames = 0;
  let speechRmsSum = 0;
  let speechFrameCount = 0;

  // Calculate frame counts from millisecond settings
  const frameDurationMs = (FRAME_SIZE / SAMPLE_RATE) * 1000;
  const maxSilenceFrames = Math.ceil(MAX_SILENCE_BRIDGE_MS / frameDurationMs);

  for (let frameIdx = 0, i = 0; i < samples.length; frameIdx++, i += FRAME_SIZE) {
    if (frameIdx % 4096 === 0) { await new Promise<void>(resolve => setImmediate(resolve)); signal?.throwIfAborted(); }
    const rms = frameEnergies[frameIdx];
    const isSpeech = rms > threshold;

    if (isSpeech) {
      silenceFrames = 0;
      if (!inSpeech) {
        inSpeech = true;
        speechStart = i;
        speechRmsSum = rms;
        speechFrameCount = 1;
      } else {
        speechRmsSum += rms;
        speechFrameCount++;
      }
    } else {
      if (inSpeech) {
        silenceFrames++;
        if (silenceFrames >= maxSilenceFrames) {
          const startTime = speechStart / SAMPLE_RATE;
          const endTime = (i - (maxSilenceFrames - 1) * FRAME_SIZE) / SAMPLE_RATE;
          const duration = endTime - startTime;

          if (duration >= (MIN_SPEECH_DURATION_MS / 1000)) {
            const avgRms = speechFrameCount > 0 ? speechRmsSum / speechFrameCount : 0;
            segments.push({
              start: startTime,
              end: endTime,
              speaker,
              rms: avgRms
            });
          }

          inSpeech = false;
          silenceFrames = 0;
          speechRmsSum = 0;
          speechFrameCount = 0;
        }
      }
    }
  }

  // Handle speech at end of file
  if (inSpeech) {
    const startTime = speechStart / SAMPLE_RATE;
    const endTime = samples.length / SAMPLE_RATE;
    const duration = endTime - startTime;

    if (duration >= (MIN_SPEECH_DURATION_MS / 1000)) {
      const avgRms = speechFrameCount > 0 ? speechRmsSum / speechFrameCount : 0;
      segments.push({
        start: startTime,
        end: endTime,
        speaker,
        rms: avgRms
      });
    }
  }

  // Post-process: merge segments that are close together
  return mergeCloseSegments(segments, POST_MERGE_GAP_MS / 1000);
}

/**
 * Merge segments from the same speaker that are close together
 */
function mergeCloseSegments(segments: SpeechSegment[], maxGap: number): SpeechSegment[] {
  if (segments.length === 0) return [];

  const merged: SpeechSegment[] = [];
  let current = { ...segments[0] };

  for (let i = 1; i < segments.length; i++) {
    const next = segments[i];
    // Same speaker and gap is small enough to bridge
    if (next.speaker === current.speaker && (next.start - current.end) <= maxGap) {
      // Extend and average RMS
      const totalDuration = (current.end - current.start) + (next.end - next.start);
      const currentWeight = (current.end - current.start) / totalDuration;
      const nextWeight = (next.end - next.start) / totalDuration;
      current.rms = (current.rms || 0) * currentWeight + (next.rms || 0) * nextWeight;
      current.end = next.end;
    } else {
      merged.push(current);
      current = { ...next };
    }
  }

  merged.push(current);
  return merged;
}

export async function runVad(
  sources: AudioSource[],
  aggressiveness: number = 3,
  failOnError: boolean = false,
  signal?: AbortSignal
): Promise<SpeechSegment[]> {
  console.log('Running VAD analysis (Adaptive energy-based)...');
  console.log(`  Tracks: ${sources.length}`);
  console.log(`  Aggressiveness: ${aggressiveness}`);

  const allSegments: SpeechSegment[] = [];

  for (const source of sources) {
    console.log(`  Processing ${source.speaker}: ${source.path}`);

    try {
      signal?.throwIfAborted();
      const samples = readWavFile(source.path);
      const segments = await detectSpeech(samples, source.speaker, aggressiveness, signal);

      console.log(`    Found ${segments.length} speech segments`);
      allSegments.push(...segments);
    } catch (err) {
      console.error(`    Error processing ${source.speaker}:`, err);
      signal?.throwIfAborted();
      if (failOnError) throw new Error(`Could not analyse ${source.speaker}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // Sort by start time
  allSegments.sort((a, b) => a.start - b.start);

  console.log(`VAD complete: ${allSegments.length} total segments detected`);
  return allSegments;
}
