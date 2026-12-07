/**
 * Lazy loaders for heavy native and document-parsing dependencies.
 *
 * Keeping sharp (libvips), mammoth (DOCX), unpdf (PDF.js) and adm-zip out of
 * module top-level imports avoids loading tens of megabytes of native libraries
 * and parsers on every cold Electron launch.
 */

type SharpFn = typeof import('sharp');
type MammothMod = typeof import('mammoth');
type UnpdfMod = typeof import('unpdf');
type AdmZipCtor = typeof import('adm-zip');

let sharpPromise: Promise<SharpFn> | null = null;
let mammothPromise: Promise<MammothMod> | null = null;
let unpdfPromise: Promise<UnpdfMod> | null = null;
let admZipPromise: Promise<AdmZipCtor> | null = null;

export function loadSharp(): Promise<SharpFn> {
  if (!sharpPromise) {
    sharpPromise = import('sharp').then((mod) => ((mod as any).default ?? mod) as SharpFn);
  }
  return sharpPromise;
}

export function loadMammoth(): Promise<MammothMod> {
  if (!mammothPromise) {
    mammothPromise = import('mammoth').then((mod) => ((mod as any).default ?? mod) as MammothMod);
  }
  return mammothPromise;
}

export function loadUnpdf(): Promise<UnpdfMod> {
  if (!unpdfPromise) {
    unpdfPromise = import('unpdf');
  }
  return unpdfPromise;
}

export function loadAdmZip(): Promise<AdmZipCtor> {
  if (!admZipPromise) {
    admZipPromise = import('adm-zip').then((mod) => ((mod as any).default ?? mod) as AdmZipCtor);
  }
  return admZipPromise;
}
