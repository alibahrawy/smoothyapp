import { createResolveReceiver } from './resolve/receiver';
/**
 * SmoothyEdit Electron App - Main Process
 */

import './development-profile';
import { createResolveHandoff, resolveScriptDirectory, sendToSmoothyScript } from './resolve/handoff';
import { app, BrowserWindow, ipcMain, shell, dialog, Menu, clipboard, session, nativeTheme } from 'electron';
import { autoUpdater } from 'electron-updater';
import './assets-image-ipc';
import { registerLocalAudio } from './local-audio-ipc';
import { registerAgentic } from './agent/agent-service';
import { getFFmpegPath, getFFprobePath } from './ffmpeg-path';
import { windowChromeOptions, setWindowTitlebarColor } from './window-chrome';
import { createUpdateService } from './update-service';
import Store from 'electron-store';
import { initTelemetry, trackEvent, trackTool, startHeartbeat, setToolRunListener } from './telemetry';
import { createNudges, type NudgeAction, type NudgeKind } from './nudges';
import { createProCheckout } from './pro-checkout';
import path from 'path';
import fs from 'fs';
import os from 'os';
import { execFileSync } from 'child_process';
import { randomBytes } from 'crypto';
import { loadAdmZip } from './lazy-deps';
import {
  startNLEServers,
  stopNLEServers,
  setCallbacks,
  requestSequenceInfo,
  runAutoCut,
  runSilenceRemoval,
  getConnectionStatus,
  getSequenceInfo,
  getActiveNLE,
  setActiveNLE,
  exportAudio,
  addMarkersToSequence,
  clearMarkersFromSequence,
  exportSubtitles,
  sendCaptionsToNLE,
  importImageToNLE,
  importStockFootageToNLE,
  importAudioLibraryToNLE,
  loadResolveTimeline,
  getResolveOutput,
  cancelResolveMulticam,
  cancelTimelineJob,
  configureResolveReceiver,
  prepareResolveAudio
} from './nle-router';
import {
  getConnectionStatus as getPremiereConnectionStatus,
  getPremiereBridgeMode,
  setPremiereBridgeMode,
  getPremiereBridgeRuntimeStatus,
  runPremiereCommand,
  setBridgeToken,
  getShortsCutsCatalog,
  applyShortsCut,
  captureShortsCutPreset,
  sendProCaptionsToPremiere,
  importXMLToPremiere,
  type PremiereBridgeMode
} from './websocket-server';
import { buildProCaptionPayload, freeProCaptionStyle, FREE_PRO_CAPTION_TEMPLATE, proCaptionTemplateOf, type ProCaptionStyle } from './captions/pro-captions';
import { ensureCaptionFonts } from './captions/caption-fonts';
import { createShortsCutsService } from './shortscuts/service';
import {
  createPremiereAdjustmentLayerViaMenu,
  openConfiguredApp,
  openConfiguredFolder,
  sendPremiereHistory,
} from './shortscuts/system-actions';
import { createCommunityService } from './community-service';
import { safeCommunityLink } from '../shared/community-links';
import { listPremierePresets, getPremierePreset } from './shortscuts/premiere-presets';
import {
  setWebsiteCallbacks,
  saveConnectionToken,
  getConnectionToken,
  connectToWebsite,
  disconnectFromWebsite,
  getWebsiteConnectionStatus,
  sendAudioToWebsite,
  sendToWebsite,
  fetchUserTheme,
  saveUserTheme,
  syncThemeFromWebsite
} from './website-connection';
import {
  initializeTrial,
  getAuthState,
  login,
  signup,
  getAuthProviders,
  loginWithGoogle,
  cancelGoogleSignIn,
  logout,
  refreshUserData,
  getApiBase,
  getSessionToken,
  updateDisplayName,
  changePassword,
  deleteAccount,
  getTrialStatus,
  canUseFeature,
  hasPro,
  setAuthChangeCallback,
  generateConnectionToken
} from './auth-service';
import {
  getAvailableModels,
  getModelsDir,
  getModelById,
  getDefaultModelId,
  isEnglishOnlyModel,
  isMoulsotModel,
  ensureModelDownloaded
} from './captions/model-manager';
import {
  WHISPER_LANGUAGES,
  DEFAULT_CAPTION_LANGUAGE,
  isSupportedLanguage,
  getLanguageName,
  getWhisperLanguageCode,
  getPreferredModelForLanguage,
  isDarijaModel
} from './captions/languages';
import {
  formatCaptions,
  toSRT,
  toVTT,
  CaptionSettings,
  FormattedCaption
} from './captions/caption-formatter';
import * as whisperService from './captions/whisper-service';
import { CAPTION_AUDIO_EXTENSIONS, CAPTION_VIDEO_EXTENSIONS, validateCaptionMediaPath } from './captions/media-input';
import { checkCancellation } from './captions/download-file';
import {
  stitchTimelineAudio,
  extractAudioTrack,
  cancelAudioExtraction,
  resetAudioExtractionCancel,
  cleanupTempFile,
  TimelineAudioClip
} from './autocut/audio-extractor';
import videoCompressor, {
  AUDIO_EXTENSIONS,
  CompressionSettings,
  EncoderMode,
  HardwareCodecTarget,
  MEDIA_EXTENSIONS,
  resolveMediaEncoderFeatureId,
  VIDEO_EXTENSIONS,
  VideoFile
} from './compressor/video-compressor';
import * as webApi from './web-api';
import type { StudioShort } from './web-api';
import { runShortsAnalysis, type ShortsAnalysisConfig } from './shorts-service';
import { registerStockFootage } from './stock-footage-ipc';
import { STOCK_USER_AGENT } from './stock-footage';
import { registerAudioLibrary } from './audio-library-ipc';
import { createLibraryService, createModelInstaller, createSpeechService, whisperEngineInfo } from './agent/edit-services';
import { registerPhotos } from './photo-ipc';
import { registerStudioTools } from './studio-ipc';
import { createStudioSourceService } from './studio-source-service';
import { registerChat } from './chat-ipc';
import { createAppPreferences, configureStudioPreference, assertStudioEnabled, studioPreferenceChanged, studioSignal } from './app-preferences';

function swallowStdIOMaybeEpipe() {
  const handle = (err: any) => {
    if (err && err.code === 'EPIPE') return;
  };
  try {
    if (process.stdout) process.stdout.on('error', handle);
    if (process.stderr) process.stderr.on('error', handle);
  } catch {
    // Ignore any failure to attach listeners
  }
}

swallowStdIOMaybeEpipe();

let mainWindow: BrowserWindow | null = null;
function sendToRenderer(channel: string, ...args: unknown[]) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, ...args);
  }
}
let resolveSourceIsPreparation=false;
const isMac = process.platform === 'darwin';
const isWindows = process.platform === 'win32';
const isLinux = process.platform === 'linux';
const store = new Store();
const shortsCuts = createShortsCutsService({
  store,
  applyToPremiere: async (item) => {
    const payload = {
      kind: item.kind,
      target: item.target,
      edge: item.edge,
      duration: item.duration,
      preset: item.preset,
    };
    const first = await applyShortsCut(payload);
    if (item.kind === 'adjustment-layer' && !first?.success && first?.code === 'NO_ADJUSTMENT_LAYER') {
      const created = await createPremiereAdjustmentLayerViaMenu();
      if (!created.success) return created;
      return applyShortsCut(payload);
    }
    return first;
  },
  openApp: openConfiguredApp,
  openFolder: openConfiguredFolder,
  sendHistory: sendPremiereHistory,
  readCatalog: getShortsCutsCatalog,
  capturePreset: captureShortsCutPreset,
  connected: () => getActiveNLE() !== 'resolve' && getPremiereConnectionStatus(),
  editor: () => getActiveNLE() || (getPremiereConnectionStatus() ? 'premiere' : 'none'),
  allowed: hasPro,
  track: trackTool,
  onState: (state) => sendToRenderer('shortscuts-state', state),
});
const community = createCommunityService({
  store,
  track: trackTool,
  onState: (state) => sendToRenderer('community-state', state),
  onProfiles: (profiles) => sendToRenderer('community-profiles', profiles),
});
const resolveHandoff = createResolveHandoff({
  directory: path.join(app.getPath('userData'), 'resolve-handoff'),
  scriptDirectory: resolveScriptDirectory(process.platform, app.getPath('appData'), os.homedir()),
  receive: (file, source) => {
    if (multicamRequestActive || captionsJobActive || shortsJobController || studioSourceService?.isBusy()) return false;
    loadResolveTimeline(file, source || 'script',!resolveSourceIsPreparation); return true;
  },
  changed: status => sendToRenderer('resolve-handoff-status', status)
});
const resolveReceive = createResolveReceiver({
  sourceScript:()=>sendToSmoothyScript(path.join(app.getPath('userData'),'resolve-handoff','timeline.xml')),
  scriptDirectory: resolveScriptDirectory(process.platform,app.getPath('appData'),os.homedir()),
  profiles: path.resolve(resolveScriptDirectory(process.platform,app.getPath('appData'),os.homedir()),'..','..','Profiles'),
  changed: value => sendToRenderer('resolve-receive-status', value)
});
configureResolveReceiver(job=>resolveReceive.send(job),()=>resolveReceive.isBusy());
ipcMain.handle('resolve-receive-status',()=>resolveReceive.snapshot());
ipcMain.handle('resolve-receive-cancel',()=>resolveReceive.cancel());
ipcMain.handle('resolve-receive-copy-command',()=>{const script=resolveReceive.snapshot().connectorPath;if(script)shell.showItemInFolder(script);return {success:!!script};});
ipcMain.handle('resolve-receive-show-file',()=>{const file=resolveReceive.snapshot().file;if(file && fs.existsSync(file))shell.showItemInFolder(file);return {success:!!file};});
ipcMain.handle('resolve-send-result',async()=>{const file=getResolveOutput();if(!file)return {success:false,error:'Export a Resolve timeline first.'};const result=await resolveReceive.send({kind:'timeline',file});if(result.success)trackTool('resolve_timeline_send');return result;});
app.on('before-quit', () => {
  resolveReceive.close();
  resolveHandoff.close();
  shortsCuts.dispose();
  community.dispose();
  disconnectFromWebsite();
  try { videoCompressor.stop(); } catch {}
  try { whisperService.cancelTranscription(); } catch {}
  try { cancelAudioExtraction(); } catch {}
});
const appPreferences = createAppPreferences(store, () => mainWindow?.webContents.send('app-preferences-changed', appPreferences.snapshot()), trackTool);
configureStudioPreference(() => appPreferences.snapshot().studioEnabled);
// Light, Dark or Match system: nativeTheme drives prefers-color-scheme in the renderer,
// native scrollbars/menus and the window background before the first paint.
const applyAppearance = () => { nativeTheme.themeSource = appPreferences.snapshot().appearance; };
applyAppearance();
let studioToolsService: ReturnType<typeof registerStudioTools> | null = null;
let chatService: ReturnType<typeof registerChat> | null = null;
ipcMain.handle('get-app-preferences', () => appPreferences.snapshot());

ipcMain.handle('shortscuts-state', () => shortsCuts.state());
// After any Upgrade click, re-check the plan each time SmoothyApp regains focus (for
// 30 minutes), so Pro unlocks when the user comes back from checkout instead of at
// the next launch or the 6-hour plan check.
let upgradeWatchUntil = 0;
let lastUpgradeCheck = 0;
function watchForUpgrade() { upgradeWatchUntil = Date.now() + 30 * 60 * 1000; }
function checkUpgradeOnFocus() {
  if (Date.now() > upgradeWatchUntil || hasPro() || !getAuthState().isLoggedIn) return;
  if (Date.now() - lastUpgradeCheck < 10_000) return;
  lastUpgradeCheck = Date.now();
  void refreshUserData().then(() => { if (hasPro()) upgradeWatchUntil = 0; }).catch(() => {});
}

// Every Upgrade button opens the Pro checkout in a SmoothyApp window, already
// signed in with the app's account (see pro-checkout.ts); signed out, it opens
// the website's pricing checkout in the browser.
const proCheckout = createProCheckout({
  apiBase: getApiBase,
  token: getSessionToken,
  isPro: hasPro,
  refresh: refreshUserData,
  parent: () => mainWindow,
  onUnlocked: () => {
    mainWindow?.webContents.send('pro-checkout-complete');
    if (mainWindow?.isMinimized()) mainWindow.restore();
    mainWindow?.focus();
  },
});
// Founder offer for the Pro reminder (public: spots left and current price). Old
// website deployments omit it; the reminder then keeps its built-in wording.
ipcMain.handle('pro-founder-offer', async () => {
  try {
    const response = await fetch(`${getApiBase()}/api/paddle/config`, { signal: AbortSignal.timeout(5000), redirect: 'error' });
    if (!response.ok) return null;
    const founder = (await response.json())?.founder;
    if (!founder || typeof founder.open !== 'boolean') return null;
    const num = (value: unknown) => (Number.isFinite(Number(value)) ? Number(value) : 0);
    return { open: founder.open, left: num(founder.left), limit: num(founder.limit), price: num(founder.price) };
  } catch { return null; }
});
ipcMain.handle('pro-checkout-open', async () => {
  watchForUpgrade();
  return proCheckout.open();
});

// An explicit click on a locked screen's Upgrade button (not merely opening the tab).
ipcMain.handle('pro-upgrade-click', (_, feature?: unknown) => {
  watchForUpgrade();
  if (feature === 'shortscuts' || feature === 'agent' || feature === 'pro_captions' || feature === 'silence_retakes') trackTool(`pro_upgrade_${feature}`);
  return { success: true };
});
// Pro and social reminders: counted on this device after finished tools (see nudges.ts).
const nudges = createNudges({
  store,
  isPro: hasPro,
  notify: payload => mainWindow?.webContents.send('nudge-show', payload),
  track: trackTool,
});
setToolRunListener(tool => nudges.recordRun(tool));
const nudgeKind = (value: unknown): NudgeKind | null => (value === 'pro' || value === 'social' ? value : null);
ipcMain.handle('nudge-shown', (_, kind?: unknown, preview?: unknown) => {
  const k = nudgeKind(kind); if (k) nudges.shown(k, preview === true); return { success: true };
});
ipcMain.handle('nudge-status', () => ({ ...nudges.status(), isPro: hasPro() }));
ipcMain.handle('nudge-dropped', (_, kind?: unknown) => {
  const k = nudgeKind(kind); if (k) nudges.dropped(k); return { success: true };
});
ipcMain.handle('nudge-action', (_, kind?: unknown, action?: unknown, preview?: unknown) => {
  const k = nudgeKind(kind); if (k && typeof action === 'string') nudges.action(k, action as NudgeAction, preview === true);
  if (k === 'pro' && action === 'upgrade') watchForUpgrade();
  return { success: true };
});
ipcMain.handle('community-state', () => community.state());
ipcMain.handle('community-connect', () => community.connect());
ipcMain.handle('community-send', (_, body) => community.send(body));
ipcMain.handle('community-disconnect', () => { community.disconnect(); return community.state(); });
ipcMain.handle('community-profiles', () => community.profiles());
ipcMain.handle('community-delete', (_, id) => community.deleteMessage(id));
ipcMain.handle('community-report', (_, id, reason) => community.reportMessage(id, reason));
ipcMain.handle('community-block', (_, id) => community.block(id));
ipcMain.handle('community-unblock', (_, id) => community.unblock(id));
ipcMain.handle('community-save-profile', (_, input) => community.saveProfile(input && typeof input === 'object' ? input : {}));
// Links in the lobby are checked again here: only the allow-listed https hosts open.
ipcMain.handle('community-open-link', async (_, url) => {
  const safe = safeCommunityLink(url);
  if (!safe) return { success: false, error: 'That link is not allowed.' };
  try { await shell.openExternal(safe); return { success: true }; }
  catch { return { success: false, error: 'Could not open that link.' }; }
});
ipcMain.handle('shortscuts-set-capturing', (_, value) => {
  try { return { success: true, state: shortsCuts.setCapturing(value) }; }
  catch (error) { return { success: false, error: error instanceof Error ? error.message : 'Could not pause shortcuts.' }; }
});
ipcMain.handle('shortscuts-save-deck', async (_, deck) => {
  try { return { success: true, state: await shortsCuts.saveDeck(deck) }; }
  catch (error) { return { success: false, error: error instanceof Error ? error.message : 'Could not save the ShortsCuts deck.' }; }
});
ipcMain.handle('shortscuts-set-server', async (_, value) => {
  try { return { success: true, state: await shortsCuts.setServer(value) }; }
  catch (error) { return { success: false, error: error instanceof Error ? error.message : 'Could not update the phone remote.' }; }
});
ipcMain.handle('shortscuts-rotate-token', async () => {
  try { return { success: true, state: await shortsCuts.rotateToken() }; }
  catch (error) { return { success: false, error: error instanceof Error ? error.message : 'Could not create a new code.' }; }
});
ipcMain.handle('shortscuts-catalog', async () => {
  try { return { success: true, catalog: await shortsCuts.catalog() }; }
  catch (error) { return { success: false, error: error instanceof Error ? error.message : 'Could not load Premiere effects.' }; }
});
ipcMain.handle('shortscuts-presets', (_, refresh?: unknown) => {
  try {
    const result = listPremierePresets(refresh === true);
    return { success: true, presets: result.presets, errors: result.errors };
  } catch (error) { return { success: false, error: error instanceof Error ? error.message : 'Could not read Premiere presets.' }; }
});
ipcMain.handle('shortscuts-preset', (_, id?: unknown) => {
  try {
    if (typeof id !== 'string' || !/^[a-f0-9]{20}$/.test(id)) return { success: false, error: 'Choose a Premiere preset again.' };
    const preset = getPremierePreset(id);
    if (!preset) return { success: false, error: 'That preset is no longer available. Refresh the list.' };
    return { success: true, preset: { name: preset.name, folder: preset.folder, mediaType: preset.preset.mediaType, components: preset.preset.components, animated: preset.preset.animated } };
  } catch (error) { return { success: false, error: error instanceof Error ? error.message : 'Could not read that Premiere preset.' }; }
});
ipcMain.handle('shortscuts-apply', async (_, id) => {
  try { return await shortsCuts.applyFromPanel(typeof id === 'string' ? id : ''); }
  catch (error) { return { success: false, error: error instanceof Error ? error.message : 'Could not apply that shortcut.' }; }
});
ipcMain.handle('shortscuts-history', async (_, action) => {
  try {
    if (action !== 'undo' && action !== 'redo') return { success: false, error: 'Choose undo or redo.' };
    return await shortsCuts.historyFromPanel(action);
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : 'Could not run undo/redo.' };
  }
});
ipcMain.handle('shortscuts-pick-app', async () => {
  const options: Electron.OpenDialogOptions = isMac
    ? {
        title: 'Choose an app',
        defaultPath: '/Applications',
        properties: ['openFile'],
        filters: [{ name: 'Applications', extensions: ['app'] }],
      }
    : isWindows
      ? {
          title: 'Choose an app',
          defaultPath: process.env.PROGRAMFILES || 'C:\\Program Files',
          properties: ['openFile'],
          filters: [
            { name: 'Applications', extensions: ['exe', 'lnk', 'bat', 'cmd', 'appref-ms'] },
            { name: 'All Files', extensions: ['*'] },
          ],
        }
      : {
          title: 'Choose an app',
          properties: ['openFile'],
        };
  const result = mainWindow
    ? await dialog.showOpenDialog(mainWindow, options)
    : await dialog.showOpenDialog(options);
  if (result.canceled || !result.filePaths.length) return { success: false, canceled: true };
  const picked = result.filePaths[0];
  const name = path.basename(picked.replace(/[\\/]+$/, '')).replace(/\.(app|exe|lnk|bat|cmd|appref-ms)$/i, '') || picked;
  return { success: true, path: picked, name };
});
ipcMain.handle('shortscuts-pick-folder', async () => {
  const options: Electron.OpenDialogOptions = {
    title: 'Choose a folder',
    properties: ['openDirectory'],
  };
  const result = mainWindow
    ? await dialog.showOpenDialog(mainWindow, options)
    : await dialog.showOpenDialog(options);
  if (result.canceled || !result.filePaths.length) return { success: false, canceled: true };
  const picked = result.filePaths[0];
  const name = path.basename(picked.replace(/[\\/]+$/, '')) || picked;
  return { success: true, path: picked, name };
});
ipcMain.handle('shortscuts-capture-preset', async () => {
  try { return { success: true, state: await shortsCuts.capturePreset() }; }
  catch (error) { return { success: false, error: error instanceof Error ? error.message : 'Could not capture that preset.' }; }
});
ipcMain.handle('shortscuts-open-remote', async () => {
  const url = shortsCuts.state().server.pageUrl;
  if (!url) return { success: false, error: 'Start the phone remote first.' };
  try { await shell.openExternal(url); return { success: true, url }; }
  catch (error) { return { success: false, error: error instanceof Error ? error.message : 'Could not open the remote URL.' }; }
});
ipcMain.handle('shortscuts-copy-remote', () => {
  const url = shortsCuts.state().server.pageUrl;
  if (!url) return { success: false, error: 'Start the phone remote first.' };
  clipboard.writeText(url);
  return { success: true, url };
});
for (const [channel, save] of [
  ['save-chat-writing-prompt', (value: unknown) => appPreferences.saveChatWritingPrompt(value)],
  ['reset-chat-writing-prompt', () => appPreferences.resetChatWritingPrompt()],
] as const) ipcMain.handle(channel, (_, value) => {
  try { return { success: true, ...save(value) }; }
  catch (error) { return { success: false, error: error instanceof Error ? error.message : 'Could not save writing preferences.' }; }
});
ipcMain.handle('set-appearance', (_, value) => {
  try {
    const result = appPreferences.setAppearance(value);
    applyAppearance();
    mainWindow?.setBackgroundColor(nativeTheme.shouldUseDarkColors ? '#121316' : '#FBFAF8');
    return { success: true, ...result };
  } catch (error) { return { success: false, error: error instanceof Error ? error.message : 'Could not save this preference.' }; }
});
ipcMain.handle('set-studio-enabled', (_, value) => {
  try {
    const before = appPreferences.snapshot().studioEnabled;
    const result = appPreferences.setStudioEnabled(value);
    if (before !== result.studioEnabled) studioPreferenceChanged();
    if (!result.studioEnabled) {
      cancelGoogleSignIn();
      studioToolsService?.cancel(); studioSourceService.cancel(); chatService?.reset(); shortsJobController?.abort(); disconnectFromWebsite();
    }
    return { success: true, ...result };
  } catch (error) { return { success: false, error: error instanceof Error ? error.message : 'Could not save preferences.' }; }
});
const liveEditorConnected = () => getActiveNLE() === 'resolve' || getConnectionStatus();
const stockHandles = registerStockFootage({ store, window: () => mainWindow, connected: liveEditorConnected, editor: getActiveNLE, importToPremiere: importStockFootageToNLE });
let compressorEventsBound = false;

let updateService: ReturnType<typeof createUpdateService> | null = null;

// Whether a caption/transcription job is currently running (for cancellation).
let captionsJobActive = false;
let audioLibraryHandles: Awaited<ReturnType<typeof registerAudioLibrary>> | null = null;
let captionJobController: AbortController | null = null;
let shortsJobController: AbortController | null = null;

/**
 * Fetch the release body for a specific version from the public releases repo.
 * Used to show "what's new" in the update modal.
 */
async function fetchUpdateNotes(version: string): Promise<string | null> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'SmoothyEdit'
  };
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  if (token) headers.Authorization = `Bearer ${token}`;

  try {
    const res = await fetch(`https://api.github.com/repos/alibahrawy/smoothyapp/releases/tags/${encodeURIComponent(`v${version.replace(/^v/, '')}`)}`, {
      headers, signal: AbortSignal.timeout(10000)
    });
    if (!res.ok) return null;
    const release = await res.json() as { body?: string };
    return release.body?.trim() || null;
  } catch (err) {
    console.warn('[Updater] Failed to fetch release notes:', err instanceof Error ? err.message : err);
    return null;
  }
}

function sendLog(level: string, message: string) {
  const timestamp = new Date().toLocaleTimeString();
  mainWindow?.webContents.send('log-message', { level, message, timestamp });
}

function bindCompressorEventForwarding() {
  if (compressorEventsBound) return;
  compressorEventsBound = true;

  videoCompressor.on('progress', (progress) => {
    mainWindow?.webContents.send('compressor-progress', progress);
  });

  videoCompressor.on('hardware-detected', (hardware) => {
    mainWindow?.webContents.send('compressor-hardware-detected', hardware);
  });

  videoCompressor.on('stats-update', (stats) => {
    mainWindow?.webContents.send('compressor-stats-update', stats);
  });

  videoCompressor.on('complete', (results) => {
    mainWindow?.webContents.send('compressor-complete', results);
  });
}

// ─── Windows GPU Optimization (NVIDIA, AMD, Intel) ─────────────────────────
// Must be set before app.whenReady()

if (isWindows) {
  // Prevent Chromium from blocking 3D APIs after GPU process crashes
  app.disableDomainBlockingFor3DAPIs();

  // Override the GPU blocklist to enable hardware acceleration on more hardware
  app.commandLine.appendSwitch('ignore-gpu-blocklist');

  // Enable GPU rasterization (GPU renders page content instead of CPU)
  app.commandLine.appendSwitch('enable-gpu-rasterization');

  // Use ANGLE D3D11 backend - most stable across NVIDIA, AMD, and Intel on Windows
  app.commandLine.appendSwitch('use-angle', 'd3d11');

  // Enable hardware-accelerated video decode (NVDEC/AMD VCN/Intel Quick Sync),
  // out-of-process canvas rasterization, and HEVC codec support
  app.commandLine.appendSwitch('enable-features', [
    'D3D11VideoDecoder',
    'CanvasOopRasterization',
    'PlatformHEVCDecoderSupport',
    'PlatformHEVCEncoderSupport'
  ].join(','));

  // Prevent CalculateNativeWinOcclusion from causing rendering issues
  app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
}

// ─── Premiere Bridge Installation ───────────────────────────────────────────

const CEP_PLUGIN_ID = 'com.smoothyedit.panel';
const CEP_EXTENSION_ID = 'com.smoothyedit.autocut.panel';

function getDefaultCepPath(): string {
  if (isMac) {
    return path.join(app.getPath('home'), 'Library', 'Application Support', 'Adobe', 'CEP', 'extensions');
  }
  return path.join(process.env.APPDATA || '', 'Adobe', 'CEP', 'extensions');
}

function getCepExtensionsPath(): string {
  const custom = store.get('cepExtensionsPath') as string | null;
  return custom || getDefaultCepPath();
}

function getCepPluginSource(): string {
  // In packaged app: resources/cep-plugin
  // In dev: ../smoothyapp-cep (relative to project)
  const resourcePath = path.join(process.resourcesPath, 'cep-plugin');
  if (fs.existsSync(resourcePath)) {
    return resourcePath;
  }
  // Fallback for dev
  return path.join(__dirname, '..', '..', '..', 'smoothyapp-cep');
}

function getInstalledPanelPath(): string {
  return path.join(getCepExtensionsPath(), CEP_PLUGIN_ID);
}

/**
 * The panel version is stored in the CEP manifest. Reading it lets us reinstall
 * the panel whenever the app ships a newer one — previously we only installed
 * when the panel was completely missing, so caption-import fixes from a later
 * app build never reached anyone who had an older panel on disk.
 */
function readPanelVersion(pluginDir: string): string | null {
  try {
    const manifestPath = path.join(pluginDir, 'CSXS', 'manifest.xml');
    if (!fs.existsSync(manifestPath)) return null;
    const xml = fs.readFileSync(manifestPath, 'utf-8');
    const match = xml.match(/ExtensionBundleVersion="([^"]+)"/);
    return match ? match[1] : '0.0.0';
  } catch {
    return null;
  }
}

function getBundledPanelVersion(): string | null {
  return readPanelVersion(getCepPluginSource());
}

function getInstalledPanelVersion(): string | null {
  return readPanelVersion(getInstalledPanelPath());
}

function isBridgeInstalled(): { installed: boolean; path: string } {
  return {
    installed: fs.existsSync(path.join(getInstalledPanelPath(), 'CSXS', 'manifest.xml')),
    path: getInstalledPanelPath()
  };
}

function copyDirSync(src: string, dest: string) {
  fs.mkdirSync(dest, { recursive: true });
  const entries = fs.readdirSync(src, { withFileTypes: true });
  for (const entry of entries) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirSync(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

/**
 * Write the `.debug` file Premiere looks for when loading an unsigned CEP
 * extension. Without it the (unsigned) panel never appears in
 * Window → Extensions.
 */
function writeCepDebugFile(pluginDir: string) {
  const debugXml = `<?xml version="1.0" encoding="UTF-8"?>
<ExtensionList>
  <Extension Id="${CEP_EXTENSION_ID}">
    <HostList>
      <Host Name="PPRO" Port="8088"/>
    </HostList>
  </Extension>
</ExtensionList>
`;
  fs.writeFileSync(path.join(pluginDir, '.debug'), debugXml, 'utf-8');
}

// CSXS versions Premiere Pro reads. 9–11 cover older releases; 12 and 13 are
// what current Premiere builds look at.
const CSXS_DEBUG_VERSIONS = ['9', '10', '11', '12', '13'];

/**
 * Enable PlayerDebugMode so Premiere loads the unsigned CEP panel. On Windows
 * that is a set of registry values; on macOS it is a `defaults` domain per CSXS
 * version. Both are best-effort — a failure here should not abort the install.
 */
function enableCepDebugMode() {
  if (isWindows) {
    for (const version of CSXS_DEBUG_VERSIONS) {
      try {
        execFileSync('reg', ['add', `HKCU\\Software\\Adobe\\CSXS.${version}`, '/v', 'PlayerDebugMode', '/t', 'REG_SZ', '/d', '1', '/f'], {
          stdio: 'ignore',
          windowsHide: true
        });
      } catch {
        // Registry entry not creatable (rare); the .debug file may still cover it.
      }
    }
    return;
  }

  if (isMac) {
    for (const version of CSXS_DEBUG_VERSIONS) {
      try {
        execFileSync('defaults', ['write', `com.adobe.CSXS.${version}`, 'PlayerDebugMode', '1'], { stdio: 'ignore' });
      } catch {
        // Missing domain is fine; `defaults write` normally creates it.
      }
    }
  }
}

/**
 * Install (or refresh) the bundled Premiere Pro CEP panel into the user's CEP
 * extensions folder. Safe to call on every launch: if the panel is missing or
 * a different version than the bundled one, it is replaced.
 */
function installBridge(): { success: boolean; path?: string; version?: string; error?: string } {
  try {
    const source = getCepPluginSource();
    if (!fs.existsSync(path.join(source, 'CSXS', 'manifest.xml'))) {
      return { success: false, error: `Bundled Premiere panel not found at ${source}` };
    }

    const extensionsPath = getCepExtensionsPath();
    const dest = getInstalledPanelPath();

    fs.mkdirSync(extensionsPath, { recursive: true });
    // Remove the old copy so renamed/removed files can't linger.
    fs.rmSync(dest, { recursive: true, force: true });
    copyDirSync(source, dest);
    writeCepDebugFile(dest);
    writeCepBridgeConfig(dest, getOrCreateBridgeToken());

    const version = getBundledPanelVersion() || undefined;

    clearSmoothyCepCaches();
    // Enable debug mode after clearing caches so Premiere reloads the new panel.
    enableCepDebugMode();

    console.log(`[CEP] Installed panel ${version || '?'} to ${dest}`);
    return { success: true, path: dest, version };
  } catch (error) {
    console.error('[CEP] installBridge failed:', error);
    return { success: false, error: error instanceof Error ? error.message : 'Failed to install the Premiere panel' };
  }
}

/**
 * Persistent shared secret for the local Premiere bridge. Generated once and
 * injected into the installed CEP panel so the WebSocket server can tell the
 * real panel apart from any other local client.
 */
function getOrCreateBridgeToken(): string {
  let token = store.get('bridgeToken') as string | null;
  if (!token) {
    token = randomBytes(24).toString('hex');
    store.set('bridgeToken', token);
  }
  return token;
}

/** Write the bridge secret next to the installed panel so `bridge.js` can read it. */
function writeCepBridgeConfig(pluginDir: string, token: string): void {
  try {
    if (!fs.existsSync(path.join(pluginDir, 'CSXS', 'manifest.xml'))) return;
    fs.writeFileSync(
      path.join(pluginDir, 'smoothy-config.json'),
      JSON.stringify({ bridgeToken: token }, null, 2),
      'utf-8'
    );
  } catch (error) {
    console.warn('[CEP] Failed to write bridge config:', error);
  }
}

const UXP_PLUGIN_ID = 'com.smoothyedit.uxp.bridge';
const UXP_PLUGIN_NAME = 'SmoothyEdit UXP';

function getUxpPluginSource(): string {
  const resourcePath = path.join(process.resourcesPath, 'uxp-plugin');
  if (fs.existsSync(resourcePath)) return resourcePath;
  return path.join(__dirname, '..', '..', '..', 'smoothyapp-uxp');
}

function getBundledUxpVersion(): string | null {
  try {
    const manifestPath = path.join(getUxpPluginSource(), 'manifest.json');
    if (!fs.existsSync(manifestPath)) return null;
    const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
    return typeof parsed?.version === 'string' ? parsed.version : '1.0.0';
  } catch {
    return null;
  }
}

function getAdobeUxpRootPath(): string {
  if (isMac) {
    return path.join(app.getPath('home'), 'Library', 'Application Support', 'Adobe', 'UXP');
  }
  return path.join(process.env.APPDATA || '', 'Adobe', 'UXP');
}

function getUxpExternalPluginsPath(): string {
  return path.join(getAdobeUxpRootPath(), 'Plugins', 'External');
}

function getUxpInstallPath(version = getBundledUxpVersion() || '1.0.0'): string {
  return path.join(getUxpExternalPluginsPath(), `${UXP_PLUGIN_ID}_${version}`);
}

function getUxpPremierePluginInfoPath(): string {
  return path.join(getAdobeUxpRootPath(), 'PluginsInfo', 'v1', 'premierepro.json');
}

function getUxpPackagePath(): string {
  return path.join(getAdobeUxpRootPath(), 'Installers', 'SmoothyEdit-UXP.ccx');
}

function writeUxpBridgeConfig(pluginDir: string, token: string): void {
  try {
    if (!fs.existsSync(path.join(pluginDir, 'manifest.json'))) return;
    const mogrtDir = path.join(getCepPluginSource(), 'mogrt');
    fs.writeFileSync(
      path.join(pluginDir, 'smoothy-config.json'),
      JSON.stringify({ bridgeToken: token, mogrtDir }, null, 2),
      'utf-8'
    );
  } catch (error) {
    console.warn('[UXP] Failed to write bridge config:', error);
  }
}

function writeUxpPremierePluginInfo(version: string): void {
  const pluginInfoPath = getUxpPremierePluginInfoPath();
  try {
    fs.mkdirSync(path.dirname(pluginInfoPath), { recursive: true });
    let data: { plugins: any[] } = { plugins: [] };
    if (fs.existsSync(pluginInfoPath)) {
      try {
        data = JSON.parse(fs.readFileSync(pluginInfoPath, 'utf-8'));
      } catch {
        data = { plugins: [] };
      }
    }
    const plugins = Array.isArray(data.plugins) ? data.plugins : [];
    const filtered = plugins.filter((plugin) => plugin?.pluginId !== UXP_PLUGIN_ID);
    filtered.push({
      hostMinVersion: '25.6.0',
      name: UXP_PLUGIN_NAME,
      path: `$localPlugins/External/${UXP_PLUGIN_ID}_${version}`,
      pluginId: UXP_PLUGIN_ID,
      status: 'enabled',
      type: 'uxp',
      versionString: version
    });
    fs.writeFileSync(pluginInfoPath, JSON.stringify({ plugins: filtered }, null, 2), 'utf-8');
  } catch (error) {
    console.warn('[UXP] Could not write Premiere plugin info:', error);
  }
}

function isUxpBridgeInstalled() {
  const sourcePath = getUxpPluginSource();
  const bundledVersion = getBundledUxpVersion() || '1.0.0';
  const installPath = getUxpInstallPath(bundledVersion);
  const manifestPath = path.join(installPath, 'manifest.json');
  let installedVersion: string | null = null;
  if (fs.existsSync(manifestPath)) {
    try {
      installedVersion = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'))?.version || bundledVersion;
    } catch {
      installedVersion = bundledVersion;
    }
  }
  return {
    installed: fs.existsSync(manifestPath),
    version: installedVersion,
    bundledVersion,
    sourcePath,
    installPath,
    packagePath: getUxpPackagePath()
  };
}

async function installUxpBridge(): Promise<{ success: boolean; path?: string; packagePath?: string; version?: string; error?: string }> {
  try {
    const source = getUxpPluginSource();
    if (!fs.existsSync(path.join(source, 'manifest.json'))) {
      return { success: false, error: `Bundled UXP plugin not found at ${source}` };
    }
    const version = getBundledUxpVersion() || '1.0.0';
    const dest = getUxpInstallPath(version);
    fs.mkdirSync(getUxpExternalPluginsPath(), { recursive: true });
    fs.rmSync(dest, { recursive: true, force: true });
    copyDirSync(source, dest);
    writeUxpBridgeConfig(dest, getOrCreateBridgeToken());
    writeUxpPremierePluginInfo(version);

    const packagePath = getUxpPackagePath();
    try {
      fs.mkdirSync(path.dirname(packagePath), { recursive: true });
      const AdmZip = await loadAdmZip();
      const zip = new AdmZip();
      zip.addLocalFolder(dest);
      zip.writeZip(packagePath);
    } catch (zipErr) {
      console.warn('[UXP] Could not write .ccx package:', zipErr);
    }

    console.log(`[UXP] Installed plugin ${version} to ${dest}`);
    return { success: true, path: dest, packagePath, version };
  } catch (error) {
    console.error('[UXP] installUxpBridge failed:', error);
    return { success: false, error: error instanceof Error ? error.message : 'Failed to install the Premiere UXP plugin' };
  }
}

function clearSmoothyCepCaches() {
  const cacheRoots = isMac
    ? [path.join(app.getPath('home'), 'Library', 'Caches', 'CSXS', 'cep_cache')]
    : [path.join(process.env.APPDATA || '', 'Adobe', 'CEP', 'cep_cache')];

  for (const cacheRoot of cacheRoots) {
    if (!fs.existsSync(cacheRoot)) continue;

    for (const entry of fs.readdirSync(cacheRoot, { withFileTypes: true })) {
      if (!entry.isDirectory() || !entry.name.includes('com.smoothyedit')) continue;
      fs.rmSync(path.join(cacheRoot, entry.name), { recursive: true, force: true });
    }
  }
}

function createWindow() {
  // Platform-specific window options
  const windowOptions: Electron.BrowserWindowConstructorOptions = {
    width: 900,
    height: 700,
    minWidth: 600,
    minHeight: 500,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false
    },
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#121316' : '#FBFAF8',
    icon: path.join(__dirname, '../../build/icon.png')
  };

  // One shared row with native window controls on macOS and Windows.
  Object.assign(windowOptions, windowChromeOptions(process.platform));

  mainWindow = new BrowserWindow(windowOptions);

  // Keep compact library columns in sync with the native window state.
  const sendPlatformInfo = () => mainWindow?.webContents.send('platform-info', {
    isMac, isWindows, isLinux, isExpanded: mainWindow.isFullScreen() || mainWindow.isMaximized()
  });
  mainWindow.webContents.on('did-finish-load', sendPlatformInfo);
  // Development only: SMOOTHY_NUDGE_PREVIEW=pro|social shows that reminder once, without changing its schedule.
  const nudgePreview = process.env.SMOOTHY_NUDGE_PREVIEW;
  if (!app.isPackaged && (nudgePreview === 'pro' || nudgePreview === 'social')) {
    mainWindow.webContents.once('did-finish-load', () => setTimeout(() => nudges.preview(nudgePreview), 1500));
  }
  for (const event of ['enter-full-screen', 'leave-full-screen', 'maximize', 'unmaximize'] as const) {
    (mainWindow as any).on(event, sendPlatformInfo);
  }

  // Load renderer
  if (process.env.NODE_ENV === 'development') {
    mainWindow.loadURL('http://127.0.0.1:5174');
  } else {
    mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'));
  }

  mainWindow.on('focus', checkUpgradeOnFocus);
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// GPU crash recovery for Windows
if (isWindows) {
  app.on('child-process-gone', (_event, details) => {
    if (details.type !== 'GPU') return;
    console.error('[GPU] GPU process crashed:', details.reason, 'exitCode:', details.exitCode);
    app.relaunch();
    app.exit(0);
  });
}

// Enforce single instance so Windows/Linux deep links (smoothyedit://) and
// second launches focus and message the running window instead of colliding on :3456.
const hasSingleInstanceLock = typeof app.requestSingleInstanceLock === 'function'
  ? app.requestSingleInstanceLock()
  : true;
if (!hasSingleInstanceLock) {
  app.quit();
}

app.whenReady().then(async () => {
  if (!hasSingleInstanceLock) return;
  // Wikimedia Commons blocks Electron's default User-Agent on media hosts with HTTP 429;
  // send SmoothyEdit's descriptive User-Agent for thumbnail and video previews too.
  session.defaultSession.webRequest.onBeforeSendHeaders(
    { urls: ['https://upload.wikimedia.org/*', 'https://thumb.wikimedia.org/*'] },
    (details, callback) => {
      details.requestHeaders['User-Agent'] = STOCK_USER_AGENT;
      callback({ requestHeaders: details.requestHeaders });
    }
  );
  // Register the media protocol before loading the renderer. A window loaded
  // earlier keeps a URL loader without this scheme and every preview fails.
  audioLibraryHandles = await registerAudioLibrary({ store, window: () => mainWindow, connected: liveEditorConnected, editor: getActiveNLE, importToPremiere: importAudioLibraryToNLE }).catch(error => { console.error('[Audio Library]', error); return null; });
  const localAudioService = registerLocalAudio(() => mainWindow);
  registerPhotos({ window: () => mainWindow, connected: liveEditorConnected, editor: getActiveNLE, importToPremiere: (file,editor) => importImageToNLE(file, 5,editor) });
  studioToolsService = registerStudioTools(() => mainWindow, () => appPreferences.snapshot().studioEnabled);
  chatService = registerChat(() => mainWindow, () => appPreferences.snapshot().studioEnabled, () => appPreferences.snapshot().chatWritingPrompt || undefined, store);
  console.log('[App] Starting SmoothyEdit...');

  // Remove the default menu bar on Windows and Linux (File, Edit, View, etc.)
  if (isWindows || isLinux) {
    Menu.setApplicationMenu(null);
  }

  // Trials removed — all local features free forever (no-op kept for compat)
  initializeTrial();

  // Anonymous usage telemetry (free app, no account). Best-effort only.
  initTelemetry(store);
  trackEvent('launch');
  startHeartbeat();

  // Set up auth state change callback
  let checkoutAccount = getAuthState().user?.id ?? null;
  setAuthChangeCallback((state) => {
    mainWindow?.webContents.send('auth-state-change', state);
    // Signed out or switched account: close any checkout opened for the previous account.
    const account = state.user?.id ?? null;
    if (account !== checkoutAccount) proCheckout.close();
    checkoutAccount = account;
    // A sign-in, upgrade or sign-out can change Pro access to ShortsCuts, Agent and Silence Retakes.
    shortsCuts.refreshEntitlement();
  });
  // Re-verify the plan at launch and every 6 hours so upgrades and cancellations are picked up.
  const verifyPlan = () => { if (getAuthState().isLoggedIn) void refreshUserData().catch(() => {}); };
  setTimeout(verifyPlan, 5_000).unref();
  setInterval(verifyPlan, 6 * 60 * 60 * 1000).unref();

  // Authenticate the local Premiere bridge with a per-install secret before
  // the server starts accepting connections.
  const bridgeToken = getOrCreateBridgeToken();
  setBridgeToken(bridgeToken);
  const savedBridgeMode: PremiereBridgeMode = store.get('premiereBridgeMode') === 'uxp' ? 'uxp' : 'cep';
  setPremiereBridgeMode(savedBridgeMode);

  // Start the Premiere WebSocket server
  startNLEServers();

  // Set up callbacks to send to renderer
  setCallbacks({
    onConnectionChange: (connected) => {
      const nle = getActiveNLE();
      sendLog('info', nle === 'resolve' ? `Resolve XML ${connected ? 'loaded' : 'not loaded'}` : `Premiere Pro bridge ${connected ? 'connected' : 'disconnected'}`);
      mainWindow?.webContents.send('connection-change', { connected, nle });
      shortsCuts.notify();
    },
    onSequenceInfo: (info) => {
      mainWindow?.webContents.send('sequence-info', info);
    },
    onProgress: (progress, message, cancelable) => {
      mainWindow?.webContents.send('progress', { progress, message, cancelable });
    },
    onResult: (result) => {
      sendLog(result.success ? 'success' : 'error', result.message || result.error || 'Operation complete');
      mainWindow?.webContents.send('autocut-result', result);
    }
  });

  // Set up website connection callbacks
  try { resolveReceive.install(); resolveHandoff.start(); } catch (error) { console.warn('[Resolve handoff] Could not watch the incoming timeline folder:', error); }
  setWebsiteCallbacks({
    onConnectionChange: (connected) => {
      sendLog('info', `Website ${connected ? 'connected' : 'disconnected'}`);
      mainWindow?.webContents.send('website-connection-change', { connected });
      // Sync theme when connected
      if (connected) {
        syncThemeFromWebsite();
      }
    },
    onThemeSync: (theme) => {
      sendLog('info', `Theme synced from website: ${theme}`);
      mainWindow?.webContents.send('theme-sync', { theme });
    },
    onMessage: async (data) => {
      if (!appPreferences.snapshot().studioEnabled) return;
      sendLog('info', `Website message: ${data.type}`);

      if (data.type === 'addMarkers' && data.markers) {
        sendLog('info', `Adding ${data.markers.length} markers from website...`);
        // Add markers to Premiere through the CEP bridge.
        const result = await addMarkersToSequence(data.markers);
        if (!result.success) {
          sendLog('error', `Failed to add markers: ${result.error || 'Unknown marker error'}`);
          if (result.debug) {
            console.warn('[Main] Marker debug:', JSON.stringify(result.debug, null, 2));
          }
        } else {
          sendLog('success', `Markers added: ${result.count} markers via ${result.pluginType || 'unknown'}`);
        }
        mainWindow?.webContents.send('website-message', {
          type: 'markersAdded',
          success: result.success,
          count: result.count ?? data.markers.length,
          error: result.error,
          debug: result.debug,
          bridgeVersion: result.bridgeVersion,
          pluginType: result.pluginType,
          attemptedTypes: result.attemptedTypes,
          fallbackMethod: result.fallbackMethod
        });

        // Send confirmation back to website
        sendToWebsite({
          type: 'markersAdded',
          success: result.success,
          count: result.count ?? data.markers.length,
          error: result.error,
          debug: result.debug,
          bridgeVersion: result.bridgeVersion,
          pluginType: result.pluginType,
          attemptedTypes: result.attemptedTypes,
          fallbackMethod: result.fallbackMethod
        });
      } else if (data.type === 'clearMarkers') {
        sendLog('info', 'Clearing markers from website request');
        const result = await clearMarkersFromSequence(data.scope === 'all' ? 'all' : 'smoothy', data.sequenceId);
        mainWindow?.webContents.send('website-message', {
          type: 'markersCleared',
          success: result.success,
          count: result.count
        });
        sendToWebsite({
          type: 'markersCleared',
          success: result.success,
          count: result.count
        });
      } else if (data.type === 'getStatus') {
        const seqInfo = getSequenceInfo();
        sendToWebsite({
          type: 'status',
          connected: getConnectionStatus(),
          sequenceName: seqInfo?.name || null,
          hasSequence: !!seqInfo?.hasSequence
        });
      } else {
        mainWindow?.webContents.send('website-message', data);
      }
    },
    onExportProgress: (progress, message) => {
      mainWindow?.webContents.send('export-progress', { progress, message });
    }
  });

  // Try to connect to website if token exists
  const token = getConnectionToken();
  if (token && appPreferences.snapshot().studioEnabled) {
    connectToWebsite();
  }

  registerAgentic({
    store,
    appVersion: app.getVersion(),
    userData: app.getPath('userData'),
    ffmpeg: getFFmpegPath(),
    ffprobe: getFFprobePath(),
    getSequenceInfo,
    requestSequenceInfo,
    getActiveNLE,
    isEditorConnected: getConnectionStatus,
    addMarkers: addMarkersToSequence,
    clearMarkers: clearMarkersFromSequence,
    audioService: localAudioService,
    window: () => mainWindow,
    trackTool,
    allowed: hasPro,
    getAuthToken: getSessionToken,
    importXml: file => importXMLToPremiere(file),
    engines: {
      whisper: whisperEngineInfo,
      installer: createModelInstaller(),
      sfxDir: [path.join(process.resourcesPath || '', 'sfx'), path.join(app.getAppPath(), 'resources', 'sfx')].find(dir => fs.existsSync(path.join(dir, 'library.json'))) || null,
      visionHelper: process.platform === 'darwin'
        ? [path.join(process.resourcesPath || '', 'vision', 'smoothy-vision'), path.join(app.getAppPath(), 'resources', 'vision', 'smoothy-vision')].find(file => fs.existsSync(file)) || null
        : null
    },
    edit: {
      speech: createSpeechService({ store, isBusy: () => captionsJobActive || whisperService.isTranscribing() }),
      library: audioLibraryHandles
        ? createLibraryService({ archive: audioLibraryHandles.archive, library: audioLibraryHandles.library, stock: stockHandles.service, stockFolder: stockHandles.folder, trackTool, libraryChanged: audioLibraryHandles.notify })
        : null
    },
    premiere: {
      getBridgeStatus: () => getPremiereBridgeRuntimeStatus(),
      getActiveNLE,
      runCommand: (command, params, timeoutMs) => runPremiereCommand(command, params, timeoutMs),
      getShortsCutsDeck: () => shortsCuts.state(),
      applyShortsCut: (cut) => applyShortsCut(cut),
      listUserPresets: () => listPremierePresets(),
      getUserPreset: (id) => getPremierePreset(id),
      sendProCaptions: async (payload) => {
        try {
          ensureCaptionFonts(proCaptionTemplateOf({ template: (payload.template || 'box-highlight') as any }), path.join(getCepPluginSource(), 'fonts'));
        } catch {}
        return sendProCaptionsToPremiere(payload);
      },
      hasPro
    }
  });

  createWindow();
  const coldDeepLink = process.argv.find((arg) => typeof arg === 'string' && arg.startsWith('smoothyedit://'));
  if (coldDeepLink) handleDeepLink(coldDeepLink);
  shortsCuts.init();

  // Keep the Premiere Pro CEP panel in sync with the app. On macOS the panel
  // only reaches users via this install path; on Windows the NSIS installer
  // also copies it, but this guarantees updates when the app updates.
  // Premiere Pro does not run on Linux, so skip the panel entirely there.
  if (isLinux) {
    console.log('[CEP] Skipping Premiere panel install: Premiere Pro is not available on Linux. Resolve Free is the supported editor.');
  } else {
    const bundledPanelVersion = getBundledPanelVersion();
    const installedPanelVersion = getInstalledPanelVersion();
    const panelNeedsInstall = !isBridgeInstalled().installed || installedPanelVersion !== bundledPanelVersion;

    if (panelNeedsInstall && process.env.SMOOTHY_RESOLVE_DEV !== '1') {
      console.log(
        `[CEP] Panel ${bundledPanelVersion || '?'} needed (installed: ${installedPanelVersion || 'none'}), installing...`
      );
      const result = installBridge();
      if (result.success) {
        console.log(`[CEP] Panel ${result.version || ''} installed at ${result.path}`);
      } else {
        console.warn('[CEP] Panel install failed:', result.error);
      }
    } else {
      console.log(`[CEP] Panel ${installedPanelVersion} is up to date at ${getInstalledPanelPath()}`);
    }

    // Make sure the installed panel can present the current bridge secret, even
    // when the panel itself did not need reinstalling.
    if (process.env.SMOOTHY_RESOLVE_DEV !== '1') {
      writeCepBridgeConfig(getInstalledPanelPath(), bridgeToken);
      const uxpStatus = isUxpBridgeInstalled();
      if (uxpStatus.installed) {
        writeUxpBridgeConfig(uxpStatus.installPath, bridgeToken);
      }
    }
  }

  autoUpdater.logger = {
    info: (msg?: any) => console.log('[Updater]', msg),
    warn: (msg?: any) => console.warn('[Updater]', msg),
    error: (msg?: any) => console.error('[Updater]', msg),
    debug: (msg?: any) => console.log('[Updater:debug]', msg)
  } as any;
  const updatesConfigured = app.isPackaged && fs.existsSync(path.join(process.resourcesPath, 'app-update.yml'));
  updateService = createUpdateService({
    updater: autoUpdater, store, packaged: app.isPackaged, configured: updatesConfigured, fetchNotes: fetchUpdateNotes,
    send: status => mainWindow?.webContents.send('update-status', status)
  });
  if (updatesConfigured) {
    setTimeout(() => void updateService?.check(), 3000).unref();
    setInterval(() => void updateService?.check(), 6 * 60 * 60 * 1000).unref();
  }

  console.log('[App] Ready! Listening on ws://localhost:3456');
});

app.on('window-all-closed', () => {
  resolveHandoff.close();
  stopNLEServers();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  if (mainWindow === null) {
    resolveHandoff.start();
    startNLEServers();
    createWindow();
  }
});

// Handle smoothyedit:// deep links (e.g. smoothyedit://refresh-plan from /subscription after checkout)
function handleDeepLink(rawUrl: string) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'smoothyedit:') return;
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
    if (parsed.hostname === 'refresh-plan' || parsed.pathname === '/refresh-plan') {
      if (getAuthState().isLoggedIn) {
        void refreshUserData().catch(() => {});
      }
    }
  } catch {
    // Ignore malformed deep links.
  }
}

if (app.isPackaged) {
  try { app.setAsDefaultProtocolClient('smoothyedit'); } catch {}
}
app.on('open-url', (event, url) => {
  event.preventDefault();
  handleDeepLink(url);
});
app.on('second-instance', (_event, argv) => {
  const link = argv.find((arg) => typeof arg === 'string' && arg.startsWith('smoothyedit://'));
  if (link) handleDeepLink(link);
  else if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
});

// IPC handlers
ipcMain.handle('set-window-titlebar-color', (event, color) => {
  if (event.sender !== mainWindow?.webContents) return false;
  return setWindowTitlebarColor(mainWindow, color);
});

ipcMain.handle('get-status', () => {
  return {
    connected: getConnectionStatus(),
    sequenceInfo: getSequenceInfo(),
    nle: getActiveNLE()
  };
});

ipcMain.handle('refresh-sequence', async () => {
  if(getActiveNLE()==='resolve')return loadCurrentResolveSource();
  requestSequenceInfo();
});

function resolveAutoDestination(tool:string){
  const folder=path.join(getAssetsOutputFolder(),'Resolve');fs.mkdirSync(folder,{recursive:true});
  return path.join(folder,tool+'-'+Date.now()+'-'+randomBytes(4).toString('hex')+'.xml');
}
let multicamRequestActive = false;
ipcMain.handle('start-autocut', async (_, config) => {
  if (multicamRequestActive) return { success: false, error: 'Multicam is already running.' };
  multicamRequestActive = true;
  try {
    const editor = getActiveNLE();
    let destination: string | undefined;
    if(editor==='resolve')destination=resolveAutoDestination('Multicam');
    if (getActiveNLE() !== editor) throw new Error('The selected editor changed. Run Multicam again.');
    return await runAutoCut(config, () => trackTool('multicam'), destination);
  } catch (error) {
    const result = { success: false, error: error instanceof Error ? error.message : 'Multicam failed.' };
    mainWindow?.webContents.send('autocut-result', result); return result;
  } finally { multicamRequestActive = false; }
});

let resolveSourceLoading=false;
let resolveSourceCancelRequested=false;
async function loadCurrentResolveSource(automatic=false) {
    if(resolveSourceLoading || resolveReceive.isBusy() || multicamRequestActive || captionsJobActive || shortsJobController || studioSourceService?.isBusy())return {success:false,error:'Finish or cancel the current job before loading a timeline.'};
    resolveSourceLoading=true;resolveSourceCancelRequested=false;resolveSourceIsPreparation=automatic;
    try {
      resolveHandoff.start();resolveHandoff.waitForHelper();
      const result=await resolveReceive.send({kind:'source'});
      if(!result.success)return result;
      const deadline=Date.now()+10000;
      while(Date.now()<deadline){
        const status=resolveHandoff.snapshot();
        if(status.error)return {success:false,error:status.error};
        if(status.phase==='received')return resolveSourceCancelRequested ? {success:false,canceled:true} : {success:true,sequenceInfo:getSequenceInfo()};
        await new Promise(resolve=>setTimeout(resolve,100));
      }
      return {success:false,error:'Resolve did not provide a fresh source timeline. Check the helper status or load a manual XML export.'};
    } catch(error){return {success:false,error:error instanceof Error?error.message:'Could not load the Resolve timeline.'};}
    finally {resolveSourceLoading=false;resolveSourceIsPreparation=false;}
}
ipcMain.handle('resolve-load-timeline', async (_, manual=false,automatic=false) => {
  if(!manual)return loadCurrentResolveSource(automatic);
  try {
    const picked = await dialog.showOpenDialog({ title: 'Load a Resolve timeline export', properties: ['openFile'],
      filters: [{ name: 'Final Cut Pro 7 XML', extensions: ['xml'] }] });
    if (picked.canceled || !picked.filePaths[0]) return { canceled: true };
    return { success: true, sequenceInfo: loadResolveTimeline(picked.filePaths[0]) };
  } catch (error) { return { success: false, error: error instanceof Error ? error.message : 'Could not load this timeline.' }; }
});
ipcMain.handle('resolve-cancel-multicam',cancelResolveApply);
ipcMain.handle('resolve-show-result', () => {
  const output = getResolveOutput();
  if (output && fs.existsSync(output)) { shell.showItemInFolder(output); return { success: true }; }
  return { success: false, error: 'Export a Resolve Multicam timeline first.' };
});
ipcMain.handle('resolve-handoff-status', () => resolveHandoff.snapshot());
ipcMain.handle('resolve-check-handoff', () => resolveHandoff.waitForHelper());
ipcMain.handle('resolve-install-handoff', () => {
  try { resolveHandoff.start(); resolveReceive.install(); return { success: true, ...resolveHandoff.install() }; }
  catch (error) { return { success: false, error: error instanceof Error ? error.message : 'Could not install the Resolve helper.' }; }
});
ipcMain.handle('resolve-copy-helper-command', () => {
  const status = resolveHandoff.snapshot();
  if (!status.installed) return { success: false, error: 'Install Send to Smoothy first.' };
  // Lua dofile is an alternative when Resolve has not refreshed its Scripts menu.
  const script = status.scriptPath.replace(/\\/g, '/');
  let delimiter = ''; while (script.includes(`]${delimiter}]`)) delimiter += '=';
  clipboard.writeText(`dofile([${delimiter}[${script}]${delimiter}])`);
  resolveHandoff.waitForHelper();
  return { success: true };
});

function cancelResolveApply(){
  if(resolveSourceLoading)resolveSourceCancelRequested=true;
  if(getActiveNLE()==='resolve' && resolveReceive.isBusy())return resolveReceive.cancel();
  return cancelTimelineJob();
}
async function transcribeAudioForRetakes(
  audioPath: string,
  onProgress?: (progress: { status: string; progress?: number }) => void,
  signal?: AbortSignal
) {
  if (captionsJobActive || whisperService.isTranscribing()) {
    throw new Error('Wait for Captions transcription to finish before removing repeated takes.');
  }
  const selectedModel = (store.get('captionModel') as string | null) || getDefaultModelId();
  if (!getModelById(selectedModel)) {
    throw new Error('Selected Whisper model is missing. Choose a model in Settings → Captions.');
  }
  const selectedLanguage = (store.get('captionLanguage') as string | null) || DEFAULT_CAPTION_LANGUAGE;
  if (isEnglishOnlyModel(selectedModel) && selectedLanguage !== 'auto' && selectedLanguage !== 'en') {
    throw new Error(`The selected model can only transcribe English. Choose a multilingual model in Settings → Captions to transcribe ${getLanguageName(selectedLanguage)}.`);
  }
  const effectiveLanguage = isEnglishOnlyModel(selectedModel)
    ? 'en'
    : getWhisperLanguageCode(selectedLanguage);

  whisperService.setEnginePreference((store.get('captionEngine') as 'auto' | 'cuda' | 'cpu') || 'auto');

  if (!whisperService.isModelLoaded() || whisperService.getCurrentModelId() !== selectedModel) {
    onProgress?.({ status: 'Preparing local Whisper model (first run downloads it once)…', progress: 0 });
    await whisperService.loadModel(selectedModel, (p) => {
      const pct = typeof p.progress === 'number' ? Math.round(p.progress) : undefined;
      let status = `Preparing local Whisper model: ${p.status}`;
      if (p.status === 'downloading-bin') {
        status = `${p.file || 'Downloading transcription engine (one-time setup)'}${pct != null ? ` — ${pct}%` : '…'}`;
      } else if (p.status === 'downloading') {
        status = `${p.file && isMoulsotModel(selectedModel) ? p.file : 'Downloading Whisper model (one-time setup)'}${pct != null ? ` — ${pct}%` : '…'}`;
      }
      onProgress?.({ status, progress: pct != null ? Math.round(pct * 0.25) : 5 });
    }, signal);
  }
  signal?.throwIfAborted();

  onProgress?.({
    status: selectedLanguage === 'auto'
      ? `Transcribing locally on ${whisperService.getActiveBackend().toUpperCase()}…`
      : `Transcribing ${getLanguageName(selectedLanguage)} locally on ${whisperService.getActiveBackend().toUpperCase()}…`,
    progress: 25
  });

  const transcribed = await whisperService.transcribe(audioPath, (p) => {
    const pct = typeof p.progress === 'number' ? Math.round(25 + p.progress * 0.75) : undefined;
    onProgress?.({ status: p.status || 'Transcribing locally…', progress: pct });
  }, selectedModel, effectiveLanguage, signal);

  return transcribed.chunks;
}

ipcMain.handle('cancel-timeline-job',cancelResolveApply);
ipcMain.handle('start-silence-removal', async (_, config) => {
  const wantsRetakes = !!config?.options?.removeRetakes;
  if (wantsRetakes && !hasPro()) {
    return {
      success: false,
      requiresPro: true,
      operation: 'silence',
      error: 'Removing repeated takes is part of Smoothy Pro. See smoothyedit.com/pricing.',
    };
  }
  let destination:string|undefined;
  if(getActiveNLE()==='resolve')destination=resolveAutoDestination(wantsRetakes ? 'Silence-Retakes-Removed' : 'Silence-Removed');
  const result=await runSilenceRemoval(
    config,
    ()=>{ trackTool('silence'); if(wantsRetakes) trackTool('silence_retakes'); },
    destination,
    wantsRetakes ? transcribeAudioForRetakes : undefined
  );
  if((result?.success || result?.exported) && result.nle==='resolve')trackTool('resolve_silence_export');
  return result;
});

// Website connection handlers
ipcMain.handle('save-connection-token', (_, token: string) => {
  saveConnectionToken(token);
  return { success: true };
});

ipcMain.handle('get-connection-token', () => {
  return getConnectionToken();
});

ipcMain.handle('connect-to-website', async () => {
  if (!appPreferences.snapshot().studioEnabled) return { success: false, error: 'Studio AI is turned off in Settings.' };
  return await connectToWebsite();
});

ipcMain.handle('disconnect-from-website', () => {
  disconnectFromWebsite();
  return { success: true };
});

ipcMain.handle('get-website-connection-status', () => {
  return getWebsiteConnectionStatus();
});

ipcMain.handle('export-audio-to-website', async () => {
  try {
    assertStudioEnabled();
    const signal = studioSignal();
    const seqInfo = getSequenceInfo();
    if (!seqInfo || !seqInfo.hasSequence) {
      return { success: false, error: 'No active sequence' };
    }

    // Export audio via CEP plugin
    const result = await exportAudio();
    if (!result.success) {
      return { success: false, error: result.error || 'Export failed' };
    }

    // Send to website
    signal.throwIfAborted();
    assertStudioEnabled();
    sendAudioToWebsite(result.audioBase64, seqInfo.name, seqInfo.duration);
    trackTool('studio_audio_export');

    return { success: true };
  } catch (error) {
    console.error('[Main] Export audio error:', error);
    return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
  }
});

ipcMain.handle('clear-markers', async (_, options = {}) => {
  try {
    const result = await clearMarkersFromSequence(options.scope === 'all' ? 'all' : 'smoothy', options.sequenceId);
    if (result.success) trackTool(result.nle==='resolve'?'resolve_markers_clear':'markers_clear');
    return result;
  } catch (error) {
    console.error('[Main] Clear markers error:', error);
    return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
  }
});

ipcMain.handle('export-subtitles', async () => {
  try {
    const result = await exportSubtitles();
    console.log('[Main] Subtitles exported:', result.success, 'count:', result.count);

    // Save SRT file to desktop if we have subtitles
    if (result.success && result.srt && result.count > 0) {
      const desktopPath = app.getPath('desktop');
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const safeName = String(result.sequenceName || 'subtitles')
        .replace(/[<>:"/\\|?*\x00-\x1f]+/g, '_')
        .replace(/^\.+|\.+$/g, '')
        .slice(0, 100) || 'subtitles';
      const fileName = `${safeName}_${timestamp}.srt`;
      const filePath = path.join(desktopPath, fileName);

      fs.writeFileSync(filePath, result.srt, 'utf-8');
      console.log('[Main] SRT saved to:', filePath);

      result.savedPath = filePath;
      trackTool('subtitles_export');
    }

    return result;
  } catch (error) {
    console.error('[Main] Export subtitles error:', error);
    return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
  }
});

// Auth handlers
ipcMain.handle('auth-get-providers', () => appPreferences.snapshot().studioEnabled ? getAuthProviders() : { google: false });
ipcMain.handle('auth-google-cancel', () => { cancelGoogleSignIn(); return { success: true }; });
ipcMain.handle('auth-google-login', async () => {
  if (!appPreferences.snapshot().studioEnabled) return { success: false, error: 'Studio AI is turned off in Settings.' };
  const result = await loginWithGoogle(url => shell.openExternal(url));
  if (result.success) {
    trackTool('auth_login');
    mainWindow?.show(); mainWindow?.focus();
    if (appPreferences.snapshot().studioEnabled) {
      const token = await generateConnectionToken();
      if (token && appPreferences.snapshot().studioEnabled) { saveConnectionToken(token); await connectToWebsite(); }
    }
  }
  return result;
});
ipcMain.handle('auth-login', async (_, { email, password, totpCode }) => {
  if (!appPreferences.snapshot().studioEnabled) return { success: false, error: 'Studio AI is turned off in Settings.' };
  const result = await login(email, password, totpCode);
  if (result.success) trackTool('auth_login');

  // If login successful, auto-generate connection token and connect to website
  if (result.success && appPreferences.snapshot().studioEnabled) {
    const token = await generateConnectionToken();
    if (token && appPreferences.snapshot().studioEnabled) {
      saveConnectionToken(token);
      await connectToWebsite();
    }
  }

  return result;
});

ipcMain.handle('auth-signup', async (_, input) => {
  if (!appPreferences.snapshot().studioEnabled) return { success: false, error: 'Studio AI is turned off in Settings.' };
  const result = await signup(input);
  if (result.accountCreated) trackTool('auth_signup');
  if (result.success && appPreferences.snapshot().studioEnabled) {
    const token = await generateConnectionToken();
    if (token && appPreferences.snapshot().studioEnabled) { saveConnectionToken(token); await connectToWebsite(); }
  }
  return result;
});

// Fixed inbox URLs: account addresses and credentials are never put in the URL.
ipcMain.handle('auth-open-inbox', async (_, provider: string) => {
  const inboxes: Record<string, string> = {
    gmail: 'https://mail.google.com/mail/u/0/#inbox',
    outlook: 'https://outlook.live.com/mail/0/inbox',
    office: 'https://outlook.office.com/mail/inbox',
    yahoo: 'https://mail.yahoo.com/',
    icloud: 'https://www.icloud.com/mail',
  };
  if (!Object.hasOwn(inboxes, provider)) return { success: false, error: 'Choose your email provider.' };
  try { await shell.openExternal(inboxes[provider]); trackTool('auth_open_inbox'); return { success: true }; }
  catch { return { success: false, error: 'Could not open your inbox. Open your email app to find the verification link.' }; }
});

ipcMain.handle('auth-logout', () => {
  chatService?.reset();
  logout();
  disconnectFromWebsite();
  community.disconnect();
  return { success: true };
});

ipcMain.handle('auth-get-state', () => {
  return getAuthState();
});

ipcMain.handle('auth-refresh', async () => {  return await refreshUserData();
});

ipcMain.handle('auth-update-name', async (_, name: unknown) => {
  const result = await updateDisplayName(typeof name === 'string' ? name : '');
  if (result.success) trackTool('profile_name_save');
  return result;
});

ipcMain.handle('auth-change-password', async (_, { currentPassword, newPassword }: { currentPassword?: unknown; newPassword?: unknown }) => {
  const result = await changePassword(
    typeof currentPassword === 'string' ? currentPassword : '',
    typeof newPassword === 'string' ? newPassword : '',
  );
  if (result.success) trackTool('account_password_change');
  return result;
});

ipcMain.handle('auth-delete-account', async (_, password: unknown) => {
  const result = await deleteAccount(typeof password === 'string' ? password : '');
  if (result.success) {
    trackTool('account_delete');
    chatService?.reset();
    disconnectFromWebsite();
    community.disconnect();
  }
  return result;
});

// Deprecated: trials removed, kept for renderer compat (always free-forever)
ipcMain.handle('get-trial-status', () => {
  return getTrialStatus();
});

ipcMain.handle('can-use-feature', (_, feature: string) => {
  return canUseFeature(feature);
});

// Open external links (restricted to safe web/email schemes)
ipcMain.handle('open-external', (_, url: unknown) => {
  if (typeof url !== 'string' || !url.trim()) return false;
  try {
    const parsed = new URL(url.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:' && parsed.protocol !== 'mailto:') {
      return false;
    }
    void shell.openExternal(parsed.toString());
    return true;
  } catch {
    return false;
  }
});

// Theme sync handlers
ipcMain.handle('sync-theme-from-website', async () => {
  const theme = await fetchUserTheme();
  return { theme };
});

ipcMain.handle('save-theme-to-website', async (_, theme: string) => {
  const success = await saveUserTheme(theme);
  return { success };
});

ipcMain.handle('save-theme-local', (_, theme: string) => {
  store.set('theme', theme);
  return { success: true };
});

// Preferences
ipcMain.handle('get-show-logs', () => !!store.get('showLogs'));
ipcMain.handle('set-show-logs', (_, value: boolean) => {
  store.set('showLogs', !!value);
  return { success: true };
});

// Window always on top
ipcMain.handle('toggle-always-on-top', () => {
  if (mainWindow) {
    const isOnTop = mainWindow.isAlwaysOnTop();
    mainWindow.setAlwaysOnTop(!isOnTop);
    return { alwaysOnTop: !isOnTop };
  }
  return { alwaysOnTop: false };
});

ipcMain.handle('get-always-on-top', () => {
  if (mainWindow) {
    return { alwaysOnTop: mainWindow.isAlwaysOnTop() };
  }
  return { alwaysOnTop: false };
});

// Caption generation handlers
ipcMain.handle('open-caption-models-folder', async () => {
  try {
    const folder = getModelsDir();
    const error = await shell.openPath(folder);
    if (error) return { success: false, error };
    return { success: true };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : 'Could not open models folder' };
  }
});

ipcMain.handle('get-caption-models', () => {
  try {
    const models = getAvailableModels();
    console.log('[Captions] Available models:', models.length);
    return models;
  } catch (error) {
    console.error('[Captions] Failed to get models:', error);
    throw new Error('Could not read the caption models folder. Check folder access and try again.');
  }
});

ipcMain.handle('get-caption-model-status', () => {
  return {
    loaded: whisperService.isModelLoaded(),
    currentModelId: whisperService.getCurrentModelId()
  };
});

ipcMain.handle('download-caption-model', async (_, modelId: string) => {
  if (captionsJobActive) return { success: false, error: 'Wait for the current transcription to finish.' };
  try {
    const model = getModelById(modelId);
    if (!model) {
      return { success: false, error: 'Model not found' };
    }

    const progressCallback = (progress: any) => {
      mainWindow?.webContents.send('caption-model-progress', {
        modelId,
        ...progress
      });
    };

    // Download GGML model file if needed
    await ensureModelDownloaded(modelId, progressCallback);

    // Load the model into whisper.cpp context
    await whisperService.loadModel(modelId, progressCallback);

    return { success: true };
  } catch (error) {
    console.error('[Main] Model download error:', error);
    return { success: false, error: error instanceof Error ? error.message : 'Download failed' };
  }
});

ipcMain.handle('reformat-captions', async (_, input) => {
  if (!Array.isArray(input?.chunks) || input.chunks.length > 200000 || input.chunks.some((chunk: any) =>
      typeof chunk.text !== 'string' || !Array.isArray(chunk.timestamp) || chunk.timestamp.length !== 2 ||
      !chunk.timestamp.every(Number.isFinite))) return { success: false, error: 'Invalid caption source.' };
  const settings = input.settings || {};
  if (![settings.maxCharsPerLine, settings.maxLines, settings.maxDurationSeconds].every(Number.isFinite) ||
      settings.maxCharsPerLine < 1 || settings.maxCharsPerLine > 120 || ![1, 2].includes(settings.maxLines) || settings.maxDurationSeconds <= 0 || settings.maxDurationSeconds > 30) return { success: false, error: 'Invalid caption settings.' };
  const captions = formatCaptions({ text: input.chunks.map((chunk: any) => chunk.text).join(' '), chunks: input.chunks, language: typeof input.language === 'string' ? input.language : 'auto' }, settings);
  trackTool('captions_reformat');
  return { success: true, captions };
});

ipcMain.handle('retry-shorts-history', async (_, payload) => {
  if (typeof payload?.text !== 'string' || payload.text.length > 2000000 || typeof payload.fileName !== 'string') return { success: false, error: 'Invalid history result.' };
  try {
    await webApi.saveShortsToHistory(payload.text, payload.fileName);
    return { success: true };
  } catch (error) { return studioErrorPayload(error); }
});

ipcMain.handle('generate-captions', async (_, config: {
  audioPath?: string;
  settings: Partial<CaptionSettings>;
  trackIndices?: number[];
}) => {
  if (captionsJobActive) {
    return { success: false, error: 'Wait for the current transcription to finish.' };
  }
  trackTool('captions');
  let tempAudioFiles: string[] = [];

  resetAudioExtractionCancel();
  captionsJobActive = true;
  const controller = new AbortController();
  captionJobController = controller;

  try {
    let audioPath = config.audioPath;

    // A local file (audio or video) was chosen directly — normalise it to a
    // 16 kHz mono WAV so non-WAV/MP3 sources work too.
    if (audioPath) {
      mainWindow?.webContents.send('caption-progress', {
        status: 'exporting',
        message: 'Preparing audio file...'
      });
      const normalized = await extractAudioTrack(audioPath, `caption_file_${Date.now()}`);
      tempAudioFiles.push(normalized);
      audioPath = normalized;
    }

    // If no audio path provided, extract from sequence using ffmpeg
    if (!audioPath) {
      mainWindow?.webContents.send('caption-progress', {
        status: 'exporting',
        message: 'Extracting audio from sequence...'
      });

      // Get sequence info to find audio tracks
      const seqInfo = getSequenceInfo();
      if (!seqInfo || !seqInfo.hasSequence) {
        return { success: false, error: 'No active sequence' };
      }

      if (!seqInfo.audioTracks || seqInfo.audioTracks.length === 0) {
        return { success: false, error: 'No audio tracks in sequence' };
      }

      // Build a timeline-accurate WAV from every clip on the selected audio
      // tracks. Only using the first clip and ignoring clip in/out + timeline
      // offsets silently truncated long sequences.
      const selectedTracks = Array.isArray(config.trackIndices) && config.trackIndices.length > 0
        ? new Set<number>(config.trackIndices)
        : null;

      const timelineClips: TimelineAudioClip[] = [];
      for (const track of seqInfo.audioTracks) {
        if (selectedTracks && !selectedTracks.has(track.index)) continue;
        for (const clip of track.clips || []) {
          if (!clip || !clip.path || clip.disabled) continue;
          timelineClips.push({
            path: clip.path,
            start: Number(clip.start) || 0,
            end: Number(clip.end) || 0,
            inPoint: clip.inPoint,
            outPoint: clip.outPoint
          });
        }
      }

      if (timelineClips.length === 0) {
        return { success: false, error: 'No audio clips found on the selected tracks' };
      }

      mainWindow?.webContents.send('caption-progress', {
        status: 'exporting',
        message: `Preparing timeline audio (${timelineClips.length} clip${timelineClips.length === 1 ? '' : 's'})...`
      });

      const stitched = getActiveNLE()==='resolve' ? await prepareResolveAudio(config.trackIndices,controller.signal) : await stitchTimelineAudio(timelineClips, `caption_timeline_${Date.now()}`);
      tempAudioFiles.push(stitched.path);
      audioPath = stitched.path;
      console.log(`[Captions] Timeline audio ready: ${stitched.durationSeconds.toFixed(1)}s from ${stitched.clipCount} clip(s)`);

      if (stitched.durationSeconds < 1) {
        return { success: false, error: 'Extracted audio is empty' };
      }
    }

    // Resolve the model: whatever the user picked in Settings, else the default.
    const selectedModel = (store.get('captionModel') as string | null) || getDefaultModelId();
    if (!getModelById(selectedModel)) {
      throw new Error('Selected model is missing or unsupported. Restore the file, refresh models, or select another model.');
    }

    // Resolve the language: stored preference, else auto-detect.
    const selectedLanguage = (store.get('captionLanguage') as string | null) || DEFAULT_CAPTION_LANGUAGE;

    // English-only (.en) models can't transcribe another language — fail with a
    // clear, actionable message instead of returning English gibberish.
    if (isEnglishOnlyModel(selectedModel) && selectedLanguage !== 'auto' && selectedLanguage !== 'en') {
      return {
        success: false,
        error: `The selected model can only transcribe English. Choose a multilingual model (e.g. Large v3 Turbo) to transcribe ${getLanguageName(selectedLanguage)}.`
      };
    }

    // An English-only model always transcribes English, so pin it rather than
    // asking whisper to auto-detect on a model that can't detect. Darija is an
    // Arabic dialect and maps to Whisper's `ar` token.
    const effectiveLanguage = isEnglishOnlyModel(selectedModel)
      ? 'en'
      : getWhisperLanguageCode(selectedLanguage);

    // Apply the user's engine choice (auto / cuda / cpu) before preparing the engine.
    whisperService.setEnginePreference((store.get('captionEngine') as 'auto' | 'cuda' | 'cpu') || 'auto');

    // Ensure the engine + model are ready (downloads on first use).
    if (!whisperService.isModelLoaded() || whisperService.getCurrentModelId() !== selectedModel) {
      mainWindow?.webContents.send('caption-progress', {
        status: 'loading-model',
        message: 'Preparing transcription engine (first run downloads it once)…'
      });

      await whisperService.loadModel(selectedModel, (progress) => {
        const isEngineDownload = progress.status === 'downloading-bin';
        const isModelDownload = progress.status === 'downloading';
        const pct = typeof progress.progress === 'number' ? Math.round(progress.progress) : undefined;
        let message: string;
        if (isEngineDownload) {
          message = `${progress.file || 'Downloading transcription engine (one-time setup)'}${pct != null ? ` — ${pct}%` : '…'}`;
        } else if (isModelDownload) {
          const label = isMoulsotModel(selectedModel) && progress.file
            ? progress.file
            : 'Downloading transcription model (one-time setup)';
          message = `${label}${pct != null ? ` — ${pct}%` : '…'}`;
        } else {
          message = `Preparing: ${progress.status}`;
        }

        mainWindow?.webContents.send('caption-progress', {
          status: 'loading-model',
          message,
          progress: (isEngineDownload || isModelDownload) ? (pct ?? 0) : undefined
        });
      }, controller.signal);
    }
    checkCancellation(controller.signal);

    // Transcribe
    mainWindow?.webContents.send('caption-progress', {
      status: 'transcribing',
      message: selectedLanguage === 'auto'
        ? `Detecting language and transcribing on ${whisperService.getActiveBackend().toUpperCase()}...`
        : `Transcribing ${getLanguageName(selectedLanguage)} on ${whisperService.getActiveBackend().toUpperCase()}...`
    });

    const transcriptionResult = await whisperService.transcribe(audioPath!, (progress) => {
      mainWindow?.webContents.send('caption-progress', {
        status: 'transcribing',
        message: progress.status,
        progress: progress.progress
      });
    }, selectedModel, effectiveLanguage, controller.signal);
    checkCancellation(controller.signal);

    // Format captions
    mainWindow?.webContents.send('caption-progress', {
      status: 'formatting',
      message: 'Formatting captions...'
    });

    const captions = formatCaptions(transcriptionResult, config.settings);

    if (captions.length === 0) {
      console.warn('[Captions] 0 captions generated. Transcription text:', JSON.stringify(transcriptionResult.text?.slice(0, 200)));
      console.warn('[Captions] Transcription chunks:', transcriptionResult.chunks?.length || 0);
    }

    const srt = toSRT(captions);
    const vtt = toVTT(captions);

    mainWindow?.webContents.send('caption-progress', {
      status: 'complete',
      message: captions.length > 0 ? 'Captions generated!' : 'No speech detected in audio'
    });

    // Cleanup temp files


    return {
      success: true,
      captions,
      srt,
      vtt,
      text: transcriptionResult.text,
      chunks: transcriptionResult.chunks
    };
  } catch (error) {

    const message = error instanceof Error ? error.message : 'Generation failed';

    if (controller.signal.aborted || message === 'TRANSCRIPTION_CANCELLED' || message === 'AUDIO_EXTRACTION_CANCELLED') {
      console.log('[Main] Caption generation cancelled by user');
      mainWindow?.webContents.send('caption-progress', { status: 'cancelled', message: 'Cancelled' });
      return { success: false, cancelled: true, error: 'Cancelled' };
    }

    console.error('[Main] Caption generation error:', error);
    return { success: false, error: message };
  } finally {
    tempAudioFiles.forEach(f => cleanupTempFile(f));
    captionsJobActive = false;
    captionJobController = null;
  }
});

ipcMain.handle('cancel-generate-captions', async () => {
  if (!captionJobController) return { success: true };
  captionJobController?.abort();
  await whisperService.cancelTranscription();
  cancelAudioExtraction();
  return { success: true };
});

ipcMain.handle('validate-caption-audio', async (_, input: unknown) => {
  try { return { success: true, path: await validateCaptionMediaPath(input) }; }
  catch (error) { return { success: false, error: error instanceof Error ? error.message : 'Could not read this file.' }; }
});

ipcMain.handle('select-caption-audio', async () => {
  if (!mainWindow) return { canceled: true };
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Choose an audio or video file',
    properties: ['openFile'],
    filters: [
      { name: 'Audio', extensions: CAPTION_AUDIO_EXTENSIONS },
      { name: 'Video', extensions: CAPTION_VIDEO_EXTENSIONS },
      { name: 'All Files', extensions: ['*'] }
    ]
  });
  if (result.canceled || !result.filePaths[0]) {
    return { canceled: true };
  }
  try { return { canceled: false, success: true, path: await validateCaptionMediaPath(result.filePaths[0]) }; }
  catch (error) { return { canceled: false, success: false, error: error instanceof Error ? error.message : 'Could not read this file.' }; }
});

ipcMain.handle('save-captions', async (_, { format, content, fileName }: {
  format: 'srt' | 'vtt' | 'txt';
  content: string;
  fileName?: string;
}) => {
  try {
    const extensions: Record<string, string[]> = {
      srt: ['srt'],
      vtt: ['vtt'],
      txt: ['txt']
    };

    const ext = extensions[format];
    if (!ext) {
      return { success: false, error: 'Unsupported caption format' };
    }

    const dialogOptions = {
      title: 'Save Captions',
      defaultPath: fileName || `captions.${format}`,
      filters: [
        { name: `${format.toUpperCase()} File`, extensions: ext }
      ]
    };
    const result = mainWindow && !mainWindow.isDestroyed()
      ? await dialog.showSaveDialog(mainWindow, dialogOptions)
      : await dialog.showSaveDialog(dialogOptions);

    if (result.canceled || !result.filePath) {
      return { success: false, canceled: true };
    }

    await fs.promises.writeFile(result.filePath, content, 'utf-8');
    trackTool('captions_export');
    return { success: true, path: result.filePath };
  } catch (error) {
    console.error('[Main] Save captions error:', error);
    return { success: false, error: error instanceof Error ? error.message : 'Save failed' };
  }
});

ipcMain.handle('import-captions-to-premiere', async (_, captions: FormattedCaption[]) => {
  try {
    if (!Array.isArray(captions) || captions.length === 0) {
      return { success: false, error: 'No captions to import' };
    }

    // Write the SRT on the Node side using the exact same bytes as "Save SRT".
    // The previous flow rebuilt the file inside ExtendScript, which broke on
    // Windows paths and produced files Premiere rejected as malformed.
    const seqInfo = getSequenceInfo();
    const safeName = (seqInfo?.name || 'captions').replace(/[\\/:*?"<>|]/g, '_');
    const folder=getActiveNLE()==='resolve'?path.join(app.getPath('documents'),'SmoothyEdit Resolve'):os.tmpdir();fs.mkdirSync(folder,{recursive:true});
    const srtPath = path.join(folder, `${safeName}_captions_${Date.now()}.srt`);
    fs.writeFileSync(srtPath, toSRT(captions), 'utf-8');

    const result = await sendCaptionsToNLE(srtPath);
    if (result.success) trackTool(result.nle==='resolve'?'captions_resolve':'captions_premiere');

    return result;
  } catch (error) {
    console.error('[Main] Import captions error:', error);
    return { success: false, error: error instanceof Error ? error.message : 'Import failed' };
  }
});

// Animated captions: Premiere only, one Motion Graphics Template clip per
// caption on a new top video track. Without Pro only the Outline style in its
// default look is placed (position on screen is kept; other custom values are
// dropped); other styles need Pro. Installs the style's font first (bundled with the panel). Counts one
// successful placement in total, per style (captions_pro_<style>) and, for
// free sends, captions_animated_free.
ipcMain.handle('import-pro-captions-to-premiere', async (_, captions: FormattedCaption[], style?: Partial<ProCaptionStyle>) => {
  try {
    const pro = hasPro();
    if (!pro && proCaptionTemplateOf(style) !== FREE_PRO_CAPTION_TEMPLATE) {
      return { success: false, requiresPro: true, error: 'Box, Rise and Slide are part of Smoothy Pro. The Outline style is free.' };
    }
    if (getActiveNLE() === 'resolve') return { success: false, error: 'Animated captions are available in Premiere Pro only.' };
    if (!getPremiereConnectionStatus()) return { success: false, error: 'Connect Premiere Pro first.' };
    const payload = buildProCaptionPayload(captions, pro ? style : freeProCaptionStyle(style));
    const fonts = ensureCaptionFonts(payload.template, path.join(getCepPluginSource(), 'fonts'));
    const sequenceId = getSequenceInfo()?.id;
    const result = await sendProCaptionsToPremiere({ ...payload, sequenceId: sequenceId ? String(sequenceId) : undefined });
    if (result?.success) {
      trackTool('captions_pro_premiere');
      trackTool(`captions_pro_${payload.template.replace(/-/g, '_')}`);
      if (!pro) trackTool('captions_animated_free');
      if (fonts.installed.length) result.message = `${result.message} Installed ${fonts.installed.join(', ')}: restart Premiere to see the font.`;
    }
    return result;
  } catch (error) {
    console.error('[Main] Pro captions error:', error);
    return { success: false, error: error instanceof Error ? error.message : 'Could not place animated captions.' };
  }
});

ipcMain.handle('unload-caption-model', async () => {
  await whisperService.unloadModel();
  return { success: true };
});

ipcMain.handle('get-caption-engine-info', () => {
  return {
    backend: whisperService.getActiveBackend(),
    ready: whisperService.isModelLoaded(),
    currentModelId: whisperService.getCurrentModelId(),
    enginePreference: (store.get('captionEngine') as string) || 'auto'
  };
});

ipcMain.handle('get-caption-engine', () => {
  return (store.get('captionEngine') as string) || 'auto';
});

ipcMain.handle('set-caption-engine', async (_, preference: string) => {
  const normalized = preference === 'cuda' || preference === 'cpu' ? preference : 'auto';
  store.set('captionEngine', normalized);
  // Force a reload on the next transcription so the new engine is used.
  await whisperService.unloadModel();
  return { success: true, engine: normalized };
});

ipcMain.handle('get-selected-caption-model', () => {
  return (store.get('captionModel') as string | null) || getDefaultModelId();
});

ipcMain.handle('set-selected-caption-model', async (_, modelId: string) => {
  const model = getModelById(modelId);
  if (!model) return { success: false, error: 'Model not found' };

  const currentModel = (store.get('captionModel') as string | null) || getDefaultModelId();
  if (isDarijaModel(modelId) && !isDarijaModel(currentModel)) {
    store.set('captionModelBeforeDarija', currentModel);
  }
  store.set('captionModel', modelId);

  // Both Darija fine-tunes select their language and share the previous-model
  // preference, so switching between them doesn't overwrite that preference.
  let language = (store.get('captionLanguage') as string | null) || DEFAULT_CAPTION_LANGUAGE;
  if (isDarijaModel(modelId)) {
    language = 'ary';
    store.set('captionLanguage', language);
  }

  // Force a reload on the next transcription so the new model is used.
  await whisperService.unloadModel();
  return { success: true, modelId, language };
});

ipcMain.handle('get-caption-languages', () => WHISPER_LANGUAGES);

ipcMain.handle('get-caption-language', () => {
  return (store.get('captionLanguage') as string | null) || DEFAULT_CAPTION_LANGUAGE;
});

ipcMain.handle('set-caption-language', async (_, code: string) => {
  const language = isSupportedLanguage(code) ? code : DEFAULT_CAPTION_LANGUAGE;
  const currentModel = (store.get('captionModel') as string | null) || getDefaultModelId();
  const preferred = getPreferredModelForLanguage(language);

  let modelId = currentModel;
  // A user-provided model applies to any language chosen by the user, including
  // languages with a builtin recommendation. Keep missing local selections
  // explicit too, so changing language cannot silently replace their model.
  if (preferred && !currentModel.startsWith('local:')) {
    if (!isDarijaModel(currentModel)) {
      store.set('captionModelBeforeDarija', currentModel);
    }
    modelId = isDarijaModel(currentModel) ? currentModel : preferred;
  } else if (isDarijaModel(currentModel)) {
    const previous = store.get('captionModelBeforeDarija') as string | null;
    modelId = previous && getModelById(previous) && !isDarijaModel(previous)
      ? previous
      : getDefaultModelId();
  }

  store.set('captionLanguage', language);
  const modelChanged = modelId !== currentModel;
  if (modelChanged) {
    store.set('captionModel', modelId);
    // A different engine/model must be prepared on the next run.
    await whisperService.unloadModel();
  }
  return { success: true, language, modelId, modelChanged };
});

// ─── Studio (cloud) handlers ────────────────────────────────────────────────
// Studio credits apply only here. Local tools (multicam, silence, captions,
// compressor) never call the web API and never spend credits.

function studioErrorPayload(error: unknown) {
  if (error instanceof webApi.NotSignedInError) {
    return { success: false, requiresLogin: true, error: error.message };
  }
  return { success: false, error: error instanceof Error ? error.message : 'Request failed' };
}

ipcMain.handle('get-studio-credits', async () => {
  try {
    const credits = await webApi.getCredits();
    return { success: true, credits };
  } catch (error) {
    return studioErrorPayload(error);
  }
});

ipcMain.handle('get-shorts-history', async (_, page = 1) => {
  try {
    const history = await webApi.listShortsHistory(page);
    return { success: true, ...history };
  } catch (error) {
    return studioErrorPayload(error);
  }
});

ipcMain.handle('add-shorts-markers', async (_, shorts: StudioShort[]) => {
  try {
    assertStudioEnabled();
    if (!Array.isArray(shorts) || shorts.length === 0) {
      return { success: false, error: 'No shorts to send' };
    }
    const markers = shorts.map((short, index) => ({
      time: short.startTime,
      endTime: short.endTime,
      name: short.title || `Short ${index + 1}`,
      comment: short.description || short.reason || ''
    }));
    const result = await addMarkersToSequence(markers);
    if (result.success) trackTool(result.nle==='resolve'?'resolve_shorts_markers':'shorts_markers');
    return result;
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : 'Failed to add markers' };
  }
});

ipcMain.handle('get-shorts-youtube-transcript', async (_, url: string) => {
  try {
    if (typeof url !== 'string' || url.length > 2048) throw new Error('Enter a valid YouTube URL.');
    return { success: true, ...await webApi.getYoutubeTranscript(url) };
  } catch (error) {
    return studioErrorPayload(error);
  }
});

ipcMain.handle('copy-shorts-text', (_, text: string) => {
  if (!appPreferences.snapshot().studioEnabled) return { success: false, error: 'Studio AI is turned off in Settings.' };
  if (typeof text !== 'string' || !text.trim() || text.length > 2_000_000) {
    return { success: false, error: 'Could not copy this text.' };
  }
  clipboard.writeText(text);
  trackTool('studio_copy');
  return { success: true };
});


async function prepareStudioAudio(input: ShortsAnalysisConfig, signal: AbortSignal, progress: (message: string) => void, tempAudioFiles: string[]) {
        let audioPath: string;
        let fileName: string;
        let duration: number | undefined;
        if (input.source === 'audio') {
          if (typeof input.audioPath !== 'string' || !path.isAbsolute(input.audioPath) || !fs.existsSync(input.audioPath) || !fs.statSync(input.audioPath).isFile()) {
            throw new Error('Choose an audio or video file first.');
          }
          fileName = path.basename(input.audioPath);
          progress('Preparing audio file…');
          audioPath = await extractAudioTrack(input.audioPath, `shorts_file_${Date.now()}`);
          tempAudioFiles.push(audioPath);
        } else {
          const seqInfo = getSequenceInfo();
          if (!seqInfo?.hasSequence) throw new Error('Load a sequence from the selected editor first.');
          const selectedTracks = Array.isArray(input.trackIndices) && input.trackIndices.length > 0
            ? new Set(input.trackIndices) : null;
          const clips: TimelineAudioClip[] = [];
          for (const track of seqInfo.audioTracks || []) {
            if (selectedTracks && !selectedTracks.has(track.index)) continue;
            for (const clip of track.clips || []) {
              if (!clip?.path || clip.disabled) continue;
              clips.push({ path: clip.path, start: Number(clip.start) || 0, end: Number(clip.end) || 0,
                inPoint: clip.inPoint, outPoint: clip.outPoint });
            }
          }
          if (!clips.length) throw new Error('No audio clips found on the selected tracks.');
          progress(`Preparing timeline audio (${clips.length} clips)…`);
          const stitched = getActiveNLE()==='resolve' ? await prepareResolveAudio(input.trackIndices,signal) : await stitchTimelineAudio(clips, `shorts_timeline_${Date.now()}`);
          audioPath = stitched.path;
          tempAudioFiles.push(audioPath);
          duration = stitched.durationSeconds;
          fileName = seqInfo.name || 'Premiere sequence';
        }

        const selectedModel = (store.get('captionModel') as string | null) || getDefaultModelId();
        const language = (store.get('captionLanguage') as string | null) || DEFAULT_CAPTION_LANGUAGE;
        if (isEnglishOnlyModel(selectedModel) && language !== 'auto' && language !== 'en') {
          throw new Error(`Choose a multilingual model in Settings to transcribe ${getLanguageName(language)}.`);
        }
        whisperService.setEnginePreference((store.get('captionEngine') as 'auto' | 'cuda' | 'cpu') || 'auto');
        if (!whisperService.isModelLoaded() || whisperService.getCurrentModelId() !== selectedModel) {
          progress('Preparing transcription engine…');
          await whisperService.loadModel(selectedModel, (p) => {
            const pct = typeof p.progress === 'number' ? Math.round(p.progress) : 0;
            if (p.status === 'downloading') {
              progress(`Downloading model${p.file ? ` (${p.file})` : ''}: ${pct}%`);
            } else if (p.status === 'downloading-bin') {
              progress(`${p.file || 'Downloading transcription engine'}${pct ? `: ${pct}%` : '…'}`);
            } else {
              progress(`Preparing: ${p.status}`);
            }
          }, signal);
        }
        checkCancellation(signal);
        const effectiveLanguage = isEnglishOnlyModel(selectedModel) ? 'en' : getWhisperLanguageCode(language);
        progress(language === 'auto' && !isEnglishOnlyModel(selectedModel)
          ? 'Detecting language and transcribing audio locally…'
          : `Transcribing ${getLanguageName(language)} locally…`);
        const transcription = await whisperService.transcribe(audioPath, (p) => progress(p.status),
          selectedModel, effectiveLanguage, signal);
        checkCancellation(signal);
        const subtitleText = toSRT(formatCaptions(transcription, {}));
        if (!duration) duration = Math.max(0, ...transcription.chunks.map(chunk => chunk.timestamp[1])) || undefined;
        return { subtitleText, fileName, duration };
}

const studioSourceService = createStudioSourceService({
  owner: () => getAuthState().user?.id || null,
  enabled: () => appPreferences.snapshot().studioEnabled,
  busy: () => captionsJobActive || shortsJobActive,
  pickTranscript: async () => {
    const result = await dialog.showOpenDialog({ properties: ['openFile'], filters: [{ name: 'Subtitles', extensions: ['txt', 'srt', 'vtt'] }] });
    return result.canceled ? null : result.filePaths[0] || null;
  },
  readTranscript: async file => {
    if (!/\.(txt|srt|vtt)$/i.test(file) || (await fs.promises.stat(file)).size > 5 * 1024 * 1024) throw new Error('Choose a TXT, SRT or VTT subtitle file smaller than 5 MB.');
    return { subtitleText: await fs.promises.readFile(file, 'utf8'), fileName: path.basename(file) };
  },
  prepareAudio: async (input, signal) => {
    captionsJobActive = true; resetAudioExtractionCancel();
    const files: string[] = [];
    try { return await prepareStudioAudio(input, signal, message => mainWindow?.webContents.send('studio-source-progress', { message }), files); }
    finally { files.forEach(file => cleanupTempFile(file)); captionsJobActive = false; }
  },
  stopAudio: async () => { cancelAudioExtraction(); await whisperService.cancelTranscription(); },
  track: trackTool,
});
ipcMain.handle('studio-source-import', async (_, input) => {
  try { return { success: true, ...await studioSourceService.importSource(input) }; }
  catch (error) { return studioErrorPayload(error); }
});
ipcMain.handle('studio-source-cancel', () => { studioSourceService.cancel(); return { success: true }; });

let shortsJobActive = false;
let shortsUsesAudio = false;
ipcMain.handle('analyze-shorts', async (_, config: ShortsAnalysisConfig = {}) => {
  if (!appPreferences.snapshot().studioEnabled) return { success: false, error: 'Studio AI is turned off in Settings.' };
  if (!config || typeof config !== 'object') return { success: false, error: 'Choose a Shorts source.' };
  if (!getAuthState().user) return studioErrorPayload(new webApi.NotSignedInError());
  const needsAudio = !config.source || config.source === 'sequence' || config.source === 'audio';
  if (shortsJobActive || studioSourceService.isBusy() || (needsAudio && captionsJobActive)) {
    return { success: false, error: 'Wait for the current analysis or transcription to finish.' };
  }
  trackTool('bestshorts');
  shortsJobActive = true;
  shortsUsesAudio = needsAudio;
  const controller = new AbortController();
  shortsJobController = controller;
  const tempAudioFiles: string[] = [];
  if (needsAudio) {
    resetAudioExtractionCancel();
    captionsJobActive = true;
  }
  const progress = (message: string) => mainWindow?.webContents.send('shorts-progress', { message });

  try {
    const result = await runShortsAnalysis(config, {
      progress,
      signal: controller.signal,
      analyze: webApi.analyzeShorts,
      saveHistory: webApi.saveShortsToHistory,
      getCredits: webApi.getCredits,
      prepareAudio: input => prepareStudioAudio(input, controller.signal, progress, tempAudioFiles)
    });
    return { success: true, ...result };
  } catch (error) {
    if (controller.signal.aborted) return { success: false, cancelled: true, error: 'Cancelled. If cloud analysis had started, credits may have been used.' };
    console.error('[Studio] analyze-shorts error:', error);
    return studioErrorPayload(error);
  } finally {
    tempAudioFiles.forEach(file => cleanupTempFile(file));
    if (needsAudio) captionsJobActive = false;
    shortsJobActive = false;
    shortsUsesAudio = false;
    shortsJobController = null;
  }
});

ipcMain.handle('cancel-analyze-shorts', async () => {
  shortsJobController?.abort();
  if (shortsJobActive && shortsUsesAudio) {
    await whisperService.cancelTranscription();
    cancelAudioExtraction();
  }
  return { success: true };
});

// Update actions are scoped to the release the user actually reviewed.
ipcMain.handle('install-update', (_event, version: unknown) => updateService?.install(version));
ipcMain.handle('skip-update', (_event, version: unknown) => updateService?.skip(version));
ipcMain.handle('get-update-state', () => updateService?.snapshot());
ipcMain.handle('check-for-updates', () => updateService?.check(true));
ipcMain.handle('set-auto-updates', (_event, value: unknown) => updateService?.setAutoUpdates(value) ?? { success: false, error: 'Updates are unavailable.' });

ipcMain.handle('get-app-version', () => app.getVersion());

// Count decoded image previews / actual playback once per selection.
ipcMain.handle('track-media-preview', (_, kind: unknown) => {
  if (kind !== 'audio' && kind !== 'stock' && kind !== 'assets' && kind !== 'sfx') return { success: false };
  trackTool(kind === 'audio' ? 'audio_preview' : kind === 'assets' ? 'assets_preview' : kind === 'sfx' ? 'sfx_preview' : 'stock_preview');
  return { success: true };
});

// Premiere Bridge handlers
ipcMain.handle('get-bridge-status', () => {
  const cepStatus = isBridgeInstalled();
  const uxpStatus = isUxpBridgeInstalled();
  return {
    mode: getPremiereBridgeMode(),
    runtime: getPremiereBridgeRuntimeStatus(),
    installed: cepStatus.installed,
    path: cepStatus.path,
    version: getInstalledPanelVersion(),
    bundledVersion: getBundledPanelVersion(),
    cep: cepStatus,
    uxp: uxpStatus,
    extensionsPath: getCepExtensionsPath(),
    defaultPath: getDefaultCepPath(),
    isCustomPath: !!store.get('cepExtensionsPath')
  };
});

ipcMain.handle('set-premiere-bridge-mode', (_event, mode: unknown) => {
  const next: PremiereBridgeMode = mode === 'uxp' ? 'uxp' : 'cep';
  store.set('premiereBridgeMode', next);
  setPremiereBridgeMode(next);
  return {
    success: true,
    mode: getPremiereBridgeMode(),
    runtime: getPremiereBridgeRuntimeStatus()
  };
});

ipcMain.handle('install-uxp-bridge', () => {
  return installUxpBridge();
});

ipcMain.handle('open-uxp-folder', () => {
  const status = isUxpBridgeInstalled();
  const target = status.installed ? status.installPath : status.sourcePath;
  shell.openPath(target);
  return { success: true, path: target };
});

ipcMain.handle('install-bridge', () => {
  return installBridge();
});

ipcMain.handle('install-legacy-cep-bridge', () => {
  return installBridge();
});

ipcMain.handle('set-cep-path', async (_, customPath?: string) => {
  if (customPath) {
    store.set('cepExtensionsPath', customPath);
  } else {
    store.delete('cepExtensionsPath');
  }
  return { success: true, path: getCepExtensionsPath() };
});

ipcMain.handle('browse-cep-path', async () => {
  if (!mainWindow) return { canceled: true };
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Select Adobe CEP Extensions Folder',
    defaultPath: getCepExtensionsPath(),
    properties: ['openDirectory']
  });
  if (result.canceled || !result.filePaths[0]) {
    return { canceled: true };
  }
  return { canceled: false, path: result.filePaths[0] };
});

// ─── Assets (SVG / image -> PNG) ────────────────────────────────────────────

function getDefaultAssetsOutputFolder(): string {
  try {
    return path.join(app.getPath('downloads'), 'SmoothyEdit Assets');
  } catch {
    return path.join(os.homedir(), 'Downloads', 'SmoothyEdit Assets');
  }
}

function getAssetsOutputFolder(): string {
  return (store.get('assetsOutputFolder') as string | null) || getDefaultAssetsOutputFolder();
}

function sanitizePngName(fileName?: string): string {
  const base = (fileName || 'asset').replace(/\.[^.]+$/, '') || 'asset';
  const safe = base.replace(/[\\/:*?"<>|]+/g, '_').replace(/\s+/g, ' ').trim() || 'asset';
  return `${safe}.png`;
}

/** Write a PNG into a folder, avoiding overwriting an existing file. */
function writePngFile(folder: string, fileName: string, bytes: Uint8Array): string {
  fs.mkdirSync(folder, { recursive: true });
  const ext = path.extname(fileName) || '.png';
  const base = fileName.slice(0, fileName.length - ext.length);
  let candidate = path.join(folder, fileName);
  let counter = 1;
  while (fs.existsSync(candidate)) {
    candidate = path.join(folder, `${base}-${counter}${ext}`);
    counter += 1;
  }
  fs.writeFileSync(candidate, Buffer.from(bytes));
  return candidate;
}

function extractImageUrl(text: string): string | null {
  if (!text) return null;
  const imgMatch = text.match(/<img[^>]+src=["']([^"']+)["']/i);
  if (imgMatch && /^https?:\/\//i.test(imgMatch[1])) return imgMatch[1];
  const trimmed = text.trim();
  if (/^https?:\/\/\S+/i.test(trimmed)) {
    return trimmed.split(/\s+/)[0];
  }
  return null;
}

function isPrivateOrLocalHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return true;
  if (host === '::1' || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80:')) return true;
  if (/^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host) || /^169\.254\./.test(host) || /^0\./.test(host)) return true;
  const m = /^172\.(\d+)\./.exec(host);
  if (m && Number(m[1]) >= 16 && Number(m[1]) <= 31) return true;
  return false;
}

async function fetchRemoteImage(url: string): Promise<{ name: string; mime?: string; base64?: string; svgText?: string } | null> {
  const MAX_BYTES = 25 * 1024 * 1024;
  try {
    const parsed = new URL(url);
    if ((parsed.protocol !== 'https:' && parsed.protocol !== 'http:') || isPrivateOrLocalHost(parsed.hostname)) {
      return null;
    }
    const res = await fetch(parsed.toString(), {
      headers: { 'User-Agent': 'SmoothyEdit' },
      redirect: 'follow',
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) return null;
    try {
      const finalParsed = new URL(res.url || parsed.toString());
      if (isPrivateOrLocalHost(finalParsed.hostname)) return null;
    } catch { return null; }
    const contentLength = Number(res.headers.get('content-length'));
    if (Number.isFinite(contentLength) && contentLength > MAX_BYTES) return null;
    const mime = (res.headers.get('content-type') || 'image/png').split(';')[0].trim();

    let buffer: Buffer;
    if (res.body) {
      const reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          total += value.byteLength;
          if (total > MAX_BYTES) {
            await reader.cancel().catch(() => {});
            return null;
          }
          chunks.push(value);
        }
      }
      buffer = Buffer.concat(chunks, total);
    } else {
      buffer = Buffer.from(await res.arrayBuffer());
    }
    if (buffer.length === 0 || buffer.length > MAX_BYTES) return null;

    const extByMime: Record<string, string> = {
      'image/png': 'png',
      'image/jpeg': 'jpg',
      'image/jpg': 'jpg',
      'image/webp': 'webp',
      'image/gif': 'gif',
      'image/avif': 'avif',
      'image/bmp': 'bmp',
      'image/svg+xml': 'svg'
    };
    const ext = extByMime[mime] || 'png';

    if (mime === 'image/svg+xml') {
      return { name: `clipboard.${ext}`, svgText: buffer.toString('utf-8') };
    }
    return { name: `clipboard.${ext}`, mime, base64: buffer.toString('base64') };
  } catch (error) {
    console.warn('[Assets] Remote image fetch failed:', error instanceof Error ? error.message : error);
    return null;
  }
}

ipcMain.handle('assets-get-output-folder', () => getAssetsOutputFolder());

ipcMain.handle('assets-select-output-folder', async (_, defaultPath?: string) => {
  if (!mainWindow) return { canceled: true };
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Choose where converted PNGs are saved',
    defaultPath: defaultPath || getAssetsOutputFolder(),
    properties: ['openDirectory', 'createDirectory']
  });
  if (result.canceled || !result.filePaths[0]) {
    return { canceled: true };
  }
  store.set('assetsOutputFolder', result.filePaths[0]);
  return { canceled: false, path: result.filePaths[0] };
});

ipcMain.handle('assets-save-png', async (_, options: { fileName: string; bytes: Uint8Array; saveAs?: boolean }) => {
  try {
    const bytes = options?.bytes;
    if (!bytes || !bytes.length) {
      return { success: false, error: 'No image data to save' };
    }
    const fileName = sanitizePngName(options.fileName);

    if (options.saveAs && mainWindow) {
      const result = await dialog.showSaveDialog(mainWindow, {
        title: 'Save PNG',
        defaultPath: path.join(getAssetsOutputFolder(), fileName),
        filters: [{ name: 'PNG Image', extensions: ['png'] }]
      });
      if (result.canceled || !result.filePath) {
        return { success: false, canceled: true };
      }
      fs.mkdirSync(path.dirname(result.filePath), { recursive: true });
      fs.writeFileSync(result.filePath, Buffer.from(bytes));
      trackTool('assets_export');
      return { success: true, path: result.filePath };
    }

    const filePath = writePngFile(getAssetsOutputFolder(), fileName, bytes);
    trackTool('assets_export');
    return { success: true, path: filePath };
  } catch (error) {
    console.error('[Assets] Save PNG failed:', error);
    return { success: false, error: error instanceof Error ? error.message : 'Save failed' };
  }
});

ipcMain.handle('assets-send-to-premiere', async (_, options: { fileName: string; bytes: Uint8Array; durationSeconds?: number; editor?:'premiere'|'resolve'|null }) => {
  try {
    const bytes = options?.bytes;
    if (!bytes || !bytes.length) {
      return { success: false, error: 'No image data to send' };
    }

    // Persist the PNG next to the other converted assets: Premiere links media
    // by reference, so the file must outlive the import.
    const fileName = sanitizePngName(options.fileName);
    const filePath = writePngFile(getAssetsOutputFolder(), fileName, bytes);

    const result = await importImageToNLE(filePath, options.durationSeconds || 5, options.editor==='resolve'||options.editor==='premiere'?options.editor:getActiveNLE());
    if(result.canceled)return result;
    if (!result.success) {
      return { success: false, error: result.error || 'The selected editor could not import the image' };
    }
    trackTool(result.nle==='resolve'?'assets_resolve':'assets_premiere');
    return { success: true, nle:result.nle, path: filePath };
  } catch (error) {
    console.error('[Assets] Send to Premiere failed:', error);
    return { success: false, error: error instanceof Error ? error.message : 'Send failed' };
  }
});

ipcMain.handle('assets-read-clipboard', async () => {
  try {
    const image = clipboard.readImage();
    if (image && !image.isEmpty()) {
      return {
        hasImage: true,
        name: 'clipboard.png',
        mime: 'image/png',
        base64: image.toPNG().toString('base64')
      };
    }

    const formats = clipboard.availableFormats();
    const svgFormat = formats.find((format) => /svg/i.test(format));
    if (svgFormat) {
      const svg = clipboard.read(svgFormat);
      if (svg && /<svg[\s>]/i.test(String(svg))) {
        return { hasImage: true, name: 'clipboard.svg', svgText: String(svg) };
      }
    }

    const html = clipboard.readHTML() || '';
    if (/<svg[\s>]/i.test(html)) {
      const match = html.match(/<svg[\s\S]*?<\/svg>/i);
      if (match) {
        return { hasImage: true, name: 'clipboard.svg', svgText: match[0] };
      }
    }

    const url = extractImageUrl(html) || extractImageUrl(clipboard.readText() || '');
    if (url) {
      const remote = await fetchRemoteImage(url);
      if (remote) {
        return { hasImage: true, ...remote };
      }
    }

    return { hasImage: false };
  } catch (error) {
    console.error('[Assets] Read clipboard failed:', error);
    return { hasImage: false, error: error instanceof Error ? error.message : 'Clipboard read failed' };
  }
});

// NLE switching handlers
ipcMain.handle('get-active-nle', () => {
  return {
    activeNLE: getActiveNLE(),
    premiereConnected: getPremiereConnectionStatus()
  };
});

ipcMain.handle('set-active-nle', (_, nle: 'premiere' | 'resolve' | null) => {
  try { if(resolveSourceLoading || captionsJobActive || shortsJobController || studioSourceService.isBusy())throw new Error('Wait for the source operation to finish before switching editors.');setActiveNLE(nle); shortsCuts.notify(); return { success: true, activeNLE: getActiveNLE() }; }
  catch (error) { return { success: false, error: error instanceof Error ? error.message : 'Could not switch editor.' }; }
});

// Video Compressor & Media Encoder Handlers
ipcMain.handle('compressor-check-ffmpeg', async () => {
  return await videoCompressor.checkFFmpeg();
});

ipcMain.handle('compressor-detect-hardware', async (_, target?: HardwareCodecTarget) => {
  return await videoCompressor.detectHardware(target);
});

ipcMain.handle('compressor-scan-directory', async (_, dirPath: string, mode?: EncoderMode) => {
  return videoCompressor.scanDirectory(dirPath, mode);
});

ipcMain.handle('compressor-scan-source', async (_, sourcePath: string, mode?: EncoderMode) => {
  return videoCompressor.scanSource(sourcePath, mode);
});

ipcMain.handle('compressor-scan-sources', async (_, sourcePaths: string[], mode?: EncoderMode) => {
  return videoCompressor.scanSources(sourcePaths, mode);
});

ipcMain.handle('compressor-probe-files', async (_, filePaths: string[]) => {
  return await videoCompressor.probeFiles(Array.isArray(filePaths) ? filePaths : []);
});

ipcMain.handle('compressor-open-output-folder', async (_, folderPath: string) => {
  if (!folderPath || typeof folderPath !== 'string' || !fs.existsSync(folderPath)) {
    return { success: false, error: 'Output folder does not exist.' };
  }
  const err = await shell.openPath(folderPath);
  return err ? { success: false, error: err } : { success: true };
});

ipcMain.handle('compressor-start', async (_, files: VideoFile[], settings: CompressionSettings) => {
  if (!Array.isArray(files) || files.length === 0) {
    return { success: false, error: 'No media files selected.' };
  }
  if (videoCompressor.isCompressing()) {
    return { success: false, error: 'Encoding already in progress.' };
  }

  trackTool(resolveMediaEncoderFeatureId(settings?.mode));
  bindCompressorEventForwarding();

  try {
    const result = await videoCompressor.compressBatch(files, settings);
    return { success: true, result };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
  }
});

ipcMain.handle('compressor-stop', () => {
  videoCompressor.stop();
  return { success: true };
});

ipcMain.handle('compressor-is-running', () => {
  return videoCompressor.isCompressing();
});

ipcMain.handle('compressor-get-stats', () => {
  return videoCompressor.getStats();
});

const stripDot = (ext: string) => ext.replace(/^\./, '');

ipcMain.handle('compressor-select-files', async (_, mode?: EncoderMode) => {
  if (!mainWindow) return { canceled: true };
  const allowAudio = mode === 'extract_audio';
  const filters = allowAudio
    ? [
        { name: 'Video & Audio Files', extensions: MEDIA_EXTENSIONS.map(stripDot) },
        { name: 'Videos', extensions: VIDEO_EXTENSIONS.map(stripDot) },
        { name: 'Audio', extensions: AUDIO_EXTENSIONS.map(stripDot) },
        { name: 'All Files', extensions: ['*'] }
      ]
    : [
        { name: 'Video Files', extensions: VIDEO_EXTENSIONS.map(stripDot) },
        { name: 'All Files', extensions: ['*'] }
      ];
  const result = await dialog.showOpenDialog(mainWindow, {
    title: allowAudio ? 'Select Video or Audio Files' : 'Select Video Files',
    properties: ['openFile', 'multiSelections'],
    filters
  });
  if (result.canceled || !result.filePaths.length) {
    return { canceled: true };
  }
  return { canceled: false, path: result.filePaths[0], paths: result.filePaths };
});

ipcMain.handle('compressor-select-folder', async () => {
  if (!mainWindow) return { canceled: true };
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Select Media Folder',
    properties: ['openDirectory']
  });
  if (result.canceled || !result.filePaths[0]) {
    return { canceled: true };
  }
  return { canceled: false, path: result.filePaths[0], paths: result.filePaths };
});

ipcMain.handle('compressor-select-source', async (_, mode?: EncoderMode) => {
  if (!mainWindow) return { canceled: true };
  const allowAudio = mode === 'extract_audio';
  const filters = allowAudio
    ? [
        { name: 'Video & Audio Files', extensions: MEDIA_EXTENSIONS.map(stripDot) },
        { name: 'All Files', extensions: ['*'] }
      ]
    : [
        { name: 'Video Files', extensions: VIDEO_EXTENSIONS.map(stripDot) },
        { name: 'All Files', extensions: ['*'] }
      ];
  const properties: Array<'openFile' | 'openDirectory' | 'multiSelections'> =
    process.platform === 'darwin'
      ? ['openFile', 'openDirectory', 'multiSelections']
      : ['openFile', 'multiSelections'];
  const result = await dialog.showOpenDialog(mainWindow, {
    title: allowAudio ? 'Select Media Files or Folder' : 'Select Videos or Folder',
    properties,
    filters
  });
  if (result.canceled || !result.filePaths.length) {
    return { canceled: true };
  }
  return { canceled: false, path: result.filePaths[0], paths: result.filePaths };
});

ipcMain.handle('compressor-select-output-folder', async (_, defaultPath?: string) => {
  if (!mainWindow) return { canceled: true };
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Select Output Folder',
    defaultPath: defaultPath || '',
    properties: ['openDirectory']
  });
  if (result.canceled || !result.filePaths[0]) {
    return { canceled: true };
  }
  return { canceled: false, path: result.filePaths[0] };
});
