/**
 * Audio Extraction Module - Extracts mono WAV from video files using ffmpeg
 */

import { spawn } from 'child_process';
import path from 'path';
import fs from 'fs';
import os from 'os';
import { getFFmpegPath } from '../ffmpeg-path';

const SAMPLE_RATE = 16000;

// Handles for running ffmpeg processes so extractions can be cancelled without
// overwriting another concurrent job's process handle.
const activeFFmpegs = new Set<import('child_process').ChildProcess>();
let cancelRequested = false;

/**
 * Kill in-flight ffmpeg extractions, if any. Pending promises reject with
 * AUDIO_EXTRACTION_CANCELLED.
 */
export function cancelAudioExtraction(): void {
  cancelRequested = true;
  for (const proc of activeFFmpegs) {
    if (!proc.killed) {
      console.log('[AudioExtractor] Cancelling ffmpeg...');
      try { proc.kill('SIGTERM'); } catch {}
    }
  }
}

export function resetAudioExtractionCancel(): void {
  cancelRequested = false;
}

function getTempDir(): string {
  const tempDir = path.join(os.tmpdir(), 'smoothyedit-temp');
  if (!fs.existsSync(tempDir)) {
    fs.mkdirSync(tempDir, { recursive: true });
  }
  return tempDir;
}

function runFFmpeg(args: string[]): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    if (cancelRequested) {
      reject(new Error('AUDIO_EXTRACTION_CANCELLED'));
      return;
    }
    const ffmpeg = spawn(getFFmpegPath(), args, { windowsHide: true });
    let stdout = '';
    let stderr = '';
    let cancelled = false;

    activeFFmpegs.add(ffmpeg);

    ffmpeg.stdout.on('data', (data) => { stdout += data.toString(); });
    ffmpeg.stderr.on('data', (data) => { stderr += data.toString(); });

    ffmpeg.on('close', (code) => {
      activeFFmpegs.delete(ffmpeg);
      if (cancelled || cancelRequested) {
        reject(new Error('AUDIO_EXTRACTION_CANCELLED'));
        return;
      }
      if (code === 0) {
        resolve({ stdout, stderr });
      } else {
        reject(new Error(`ffmpeg exited with code ${code}: ${stderr}`));
      }
    });

    ffmpeg.on('error', (err) => {
      activeFFmpegs.delete(ffmpeg);
      reject(new Error(`Failed to start ffmpeg: ${err.message}`));
    });

    // If a cancel came in just before the process was registered, kill it now.
    if (cancelRequested) {
      cancelled = true;
      try { ffmpeg.kill('SIGTERM'); } catch {}
    }
  });
}

export async function extractAudioTrack(
  inputPath: string,
  speakerId: string,
  trackIndex: number = 0
): Promise<string> {
  if (!fs.existsSync(inputPath)) {
    throw new Error(`Input file not found: ${inputPath}`);
  }

  const tempDir = getTempDir();
  const baseName = path.basename(inputPath, path.extname(inputPath));
  const outputPath = path.join(tempDir, `${baseName}_${speakerId}.wav`);

  const args = [
    '-y',
    '-i', inputPath,
    '-map', `0:a:${trackIndex}`,
    '-ac', '1',
    '-ar', SAMPLE_RATE.toString(),
    '-sample_fmt', 's16',
    '-f', 'wav',
    outputPath
  ];

  console.log(`Extracting track ${trackIndex} from ${path.basename(inputPath)}...`);
  try { await runFFmpeg(args); }
  catch (error) { cleanupTempFile(outputPath); throw error; }

  if (!fs.existsSync(outputPath)) {
    throw new Error(`Failed to create output file: ${outputPath}`);
  }

  console.log(`  -> ${outputPath}`);
  return outputPath;
}

export interface TimelineAudioClip {
  path: string;
  start: number;
  end: number;
  inPoint?: number | null;
  outPoint?: number | null;
}

export interface StitchedAudio {
  path: string;
  durationSeconds: number;
  clipCount: number;
}

/**
 * Build a single WAV that matches the sequence timeline by trimming every clip
 * to its source in/out range and placing it at its timeline offset, then mixing
 * all selected tracks. This replaces the old "first clip of each track" logic
 * that silently truncated long sequences (e.g. a 1 hour podcast to 14 minutes).
 */
export async function stitchTimelineAudio(
  clips: TimelineAudioClip[],
  outputName: string = 'caption_timeline'
): Promise<StitchedAudio> {
  const usable: { input: string; sourceStart: number; duration: number; delayMs: number }[] = [];
  const seen = new Set<string>();

  for (const clip of clips) {
    if (!clip || !clip.path) continue;

    if (!fs.existsSync(clip.path)) {
      console.warn(`[AudioExtractor] Skipping missing media: ${clip.path}`);
      continue;
    }

    const timelineStart = Math.max(0, Number(clip.start) || 0);
    const timelineEnd = Number(clip.end) || 0;
    let duration = timelineEnd - timelineStart;
    if (!(duration > 0.05)) continue;

    const sourceStart = Math.max(0, Number(clip.inPoint) || 0);
    const outPoint = Number(clip.outPoint) || 0;
    if (outPoint > sourceStart) {
      duration = Math.min(duration, outPoint - sourceStart);
    }
    if (!(duration > 0.05)) continue;

    const key = `${clip.path}|${sourceStart.toFixed(3)}|${duration.toFixed(3)}|${timelineStart.toFixed(3)}`;
    if (seen.has(key)) continue;
    seen.add(key);

    usable.push({
      input: clip.path,
      sourceStart,
      duration,
      delayMs: Math.round(timelineStart * 1000)
    });
  }

  if (usable.length === 0) {
    throw new Error('No usable audio clips found on the selected tracks');
  }

  const tempDir = getTempDir();
  const outputPath = path.join(tempDir, `${outputName}.wav`);
  const CHUNK_SIZE = 48;
  const tempFiles: string[] = [];

  async function renderBatch(
    batch: { input: string; sourceStart: number; duration: number; delayMs: number }[],
    destPath: string
  ): Promise<void> {
    const args = ['-y'];
    for (const clip of batch) {
      // Seek before -i so long source files don't decode from 0:00 for every cut.
      if (clip.sourceStart > 0) args.push('-ss', clip.sourceStart.toFixed(3));
      args.push('-t', clip.duration.toFixed(3), '-i', clip.input);
    }

    const filters = batch.map((clip, i) => {
      const parts = ['asetpts=PTS-STARTPTS'];
      if (clip.delayMs > 0) parts.push(`adelay=${clip.delayMs}:all=1`);
      return `[${i}:a]${parts.join(',')}[a${i}]`;
    });

    let outputLabel = '[a0]';
    if (batch.length > 1) {
      const refs = batch.map((_, i) => `[a${i}]`).join('');
      filters.push(`${refs}amix=inputs=${batch.length}:duration=longest:normalize=0[mix]`);
      outputLabel = '[mix]';
    }

    const graphPath = `${destPath}.filter.txt`;
    tempFiles.push(graphPath);
    fs.writeFileSync(graphPath, filters.join(';\n'), 'utf8');

    args.push(
      '-filter_complex_script', graphPath,
      '-map', outputLabel,
      '-ac', '1',
      '-ar', SAMPLE_RATE.toString(),
      '-sample_fmt', 's16',
      '-f', 'wav',
      destPath
    );

    await runFFmpeg(args);
  }

  console.log(`[AudioExtractor] Stitching ${usable.length} clip(s) into timeline audio...`);
  try {
    if (usable.length <= CHUNK_SIZE) {
      await renderBatch(usable, outputPath);
    } else {
      // Chunk large multi-cut timelines so we never hit OS FD limits or Windows cmd length caps.
      const chunkPaths: string[] = [];
      for (let start = 0; start < usable.length; start += CHUNK_SIZE) {
        const chunkPath = path.join(tempDir, `${outputName}_chunk_${chunkPaths.length}.wav`);
        tempFiles.push(chunkPath);
        await renderBatch(usable.slice(start, start + CHUNK_SIZE), chunkPath);
        chunkPaths.push(chunkPath);
      }

      const mixArgs = ['-y'];
      for (const chunkPath of chunkPaths) mixArgs.push('-i', chunkPath);
      const refs = chunkPaths.map((_, i) => `[${i}:a]`).join('');
      const graphPath = `${outputPath}.mix.filter.txt`;
      tempFiles.push(graphPath);
      fs.writeFileSync(graphPath, `${refs}amix=inputs=${chunkPaths.length}:duration=longest:normalize=0[mix]`, 'utf8');
      mixArgs.push(
        '-filter_complex_script', graphPath,
        '-map', '[mix]',
        '-ac', '1',
        '-ar', SAMPLE_RATE.toString(),
        '-sample_fmt', 's16',
        '-f', 'wav',
        outputPath
      );
      await runFFmpeg(mixArgs);
    }
  } catch (error) {
    cleanupTempFile(outputPath);
    throw error;
  } finally {
    for (const file of tempFiles) cleanupTempFile(file);
  }

  if (!fs.existsSync(outputPath)) {
    throw new Error(`Failed to create stitched audio: ${outputPath}`);
  }

  const durationSeconds = getWavDurationSeconds(outputPath);
  console.log(`[AudioExtractor] Stitched audio: ${outputPath} (${durationSeconds.toFixed(1)}s)`);

  return { path: outputPath, durationSeconds, clipCount: usable.length };
}

/**
 * Duration of a PCM 16-bit mono 16 kHz WAV, derived from file size.
 */
export function getWavDurationSeconds(filePath: string): number {
  try {
    const stats = fs.statSync(filePath);
    const audioBytes = Math.max(0, stats.size - 44);
    return audioBytes / (SAMPLE_RATE * 2);
  } catch {
    return 0;
  }
}

export function cleanupTempFile(filePath: string): void {
  try {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
      console.log(`Cleaned up: ${filePath}`);
    }
  } catch (err) {
    console.warn(`Failed to clean up ${filePath}`);
  }
}

export { getTempDir };
