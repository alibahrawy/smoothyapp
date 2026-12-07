/**
 * electron-builder afterPack hook: removes foreign-OS and foreign-architecture
 * native binaries from unpacked ffprobe-static and onnxruntime-node folders.
 *
 * Without this, every platform installer ships ~260+ MB of unusable binaries
 * (e.g., Linux/Windows/x64 builds inside an Apple Silicon macOS bundle).
 */
const fs = require('fs');
const path = require('path');

const ARCH_NAMES = {
  0: 'ia32',
  1: 'x64',
  2: 'armv7l',
  3: 'arm64',
  4: 'universal',
};

function dirSize(dir) {
  let total = 0;
  try {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) total += dirSize(full);
      else if (entry.isFile()) total += fs.statSync(full).size;
    }
  } catch {}
  return total;
}

function prunePlatformArchTree(root, keepPlatform, keepArch) {
  if (!fs.existsSync(root)) return 0;
  let removed = 0;
  for (const platEntry of fs.readdirSync(root, { withFileTypes: true })) {
    if (!platEntry.isDirectory()) continue;
    const platDir = path.join(root, platEntry.name);
    if (platEntry.name !== keepPlatform) {
      removed += dirSize(platDir);
      fs.rmSync(platDir, { recursive: true, force: true });
      continue;
    }
    if (keepArch === 'universal') continue;
    for (const archEntry of fs.readdirSync(platDir, { withFileTypes: true })) {
      if (!archEntry.isDirectory()) continue;
      if (archEntry.name !== keepArch) {
        const archDir = path.join(platDir, archEntry.name);
        removed += dirSize(archDir);
        fs.rmSync(archDir, { recursive: true, force: true });
      }
    }
  }
  return removed;
}

exports.default = async function afterPack(context) {
  const platform = context.electronPlatformName; // 'darwin' | 'win32' | 'linux'
  const arch = typeof context.arch === 'string' ? context.arch : ARCH_NAMES[context.arch];
  if (!platform || !arch) return;

  const productFilename = context.packager.appInfo.productFilename;
  const resourcesDir = platform === 'darwin'
    ? path.join(context.appOutDir, `${productFilename}.app`, 'Contents', 'Resources')
    : path.join(context.appOutDir, 'resources');
  const unpackedModules = path.join(resourcesDir, 'app.asar.unpacked', 'node_modules');
  if (!fs.existsSync(unpackedModules)) return;

  let savedBytes = 0;
  savedBytes += prunePlatformArchTree(path.join(unpackedModules, 'ffprobe-static', 'bin'), platform, arch);

  const ortBin = path.join(unpackedModules, 'onnxruntime-node', 'bin');
  if (fs.existsSync(ortBin)) {
    for (const napiEntry of fs.readdirSync(ortBin, { withFileTypes: true })) {
      if (napiEntry.isDirectory()) {
        savedBytes += prunePlatformArchTree(path.join(ortBin, napiEntry.name), platform, arch);
      }
    }
  }

  if (savedBytes > 0) {
    console.log(`[afterPack] Pruned ${(savedBytes / (1024 * 1024)).toFixed(1)} MB of foreign native binaries for ${platform}/${arch}`);
  }
};
