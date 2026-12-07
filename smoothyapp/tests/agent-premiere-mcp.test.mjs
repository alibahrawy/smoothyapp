import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import sharp from 'sharp';

const root = fileURLToPath(new URL('..', import.meta.url));
const require = createRequire(import.meta.url);

const electronStub = `
export const app = { getVersion: () => '3.6.0-test', on() {}, getPath: () => '/tmp' };
export const ipcMain = { handle() {} };
export const clipboard = { writeText() {} };
export const dialog = {};
export const shell = { showItemInFolder() {}, openPath: async () => '' };
export const protocol = { registerSchemesAsPrivileged() {}, handle() {} };
export class BrowserWindow {}
`;

const websocketStub = `
export const getShortsCutsCatalog = async () => ({ videoEffects: ['Transform'], audioEffects: [], videoTransitions: ['Cross Dissolve'], audioTransitions: ['Constant Power'] });
`;

const output = await build({
  entryPoints: [path.join(root, 'src/main/agent/agent-service.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  write: false,
  external: ['sharp'],
  plugins: [{
    name: 'agent-stubs',
    setup(builder) {
      builder.onResolve({ filter: /^electron$/ }, () => ({ path: 'electron', namespace: 'agent-stub' }));
      builder.onResolve({ filter: /^\.\.\/websocket-server$/ }, () => ({ path: 'websocket', namespace: 'agent-stub' }));
      builder.onLoad({ filter: /.*/, namespace: 'agent-stub' }, args => ({
        contents: args.path === 'electron' ? electronStub : websocketStub,
        loader: 'js'
      }));
    }
  }]
});

const mod = { exports: {} };
new Function('module', 'exports', 'require', '__dirname', '__filename', output.outputFiles[0].text)(
  mod,
  mod.exports,
  require,
  path.join(root, 'src/main/agent'),
  path.join(root, 'src/main/agent/agent-service.ts')
);
const { AgentService } = mod.exports;

const ffprobe = path.join(root, 'node_modules/ffprobe-static/bin', process.platform === 'darwin' ? 'darwin' : (process.platform === 'win32' ? 'win32' : 'linux'), process.arch === 'arm64' ? 'arm64' : 'x64', process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe');
const ffmpeg = path.join(root, 'node_modules/ffmpeg-static', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      srv.close(() => resolve(addr.port));
    });
    srv.on('error', reject);
  });
}

async function mcpPost(url, token, method, params, sessionId) {
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${token}`,
      ...(sessionId ? { 'mcp-session-id': sessionId } : {})
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
  });
  return { status: res.status, json: await res.json() };
}

test('HumanEditingRulesStore fetches rules in-memory for Pro sessions without writing .md to disk', async () => {
  const userData = await fs.mkdtemp(path.join(os.tmpdir(), 'smoothy-rules-test-'));
  const port = await freePort();
  const tracked = [];
  const store = {
    values: { 'agent.port': port, 'agent.enabled': true },
    get(k, d) { return k in this.values ? this.values[k] : d; },
    set(k, v) { this.values[k] = v; }
  };

  // Seed a legacy file on disk to verify startup purges it.
  const legacyFile = path.join(userData, 'agent', 'human-editing-rules.md');
  await fs.mkdir(path.dirname(legacyFile), { recursive: true });
  await fs.writeFile(legacyFile, '# Legacy leaked file', 'utf8');

  const serverRules = '# Server Rules\nAlways use 115% Transform zoom on Adjustment Layers.';
  let fetchCalls = 0;

  const service = new AgentService({
    store,
    appVersion: '3.7.0-test',
    userData,
    ffmpeg,
    ffprobe,
    getSequenceInfo: () => ({ hasSequence: false }),
    requestSequenceInfo: () => {},
    getActiveNLE: () => 'premiere',
    isEditorConnected: () => false,
    addMarkers: async () => ({ success: true }),
    clearMarkers: async () => ({ success: true }),
    window: () => null,
    trackTool: (id) => tracked.push(id),
    getAuthToken: () => 'pro-session-token',
    apiBaseUrl: 'https://smoothyedit.com',
    fetcher: async (url, init) => {
      fetchCalls++;
      assert.equal(url, 'https://smoothyedit.com/api/agent/editing-rules');
      assert.equal(init?.headers?.Authorization, 'Bearer pro-session-token');
      return { ok: true, status: 200, json: async () => ({ version: '1', markdown: serverRules }) };
    },
    premiere: {
      getBridgeStatus: () => ({ mode: 'uxp', connected: false, activeType: null, activeVersion: null, cepConnected: false, uxpConnected: false }),
      getActiveNLE: () => 'premiere',
      runCommand: async () => ({ success: false, error: 'offline' })
    }
  });

  await service.start();
  try {
    // Legacy file must have been purged and never recreated on disk.
    await assert.rejects(() => fs.access(legacyFile));

    const initRes = await mcpPost(service.url(), service.state().token, 'initialize', { protocolVersion: '2025-06-18' });
    assert.ok(initRes.json.result.capabilities.prompts);
    assert.ok(initRes.json.result.instructions.includes('Always use 115% Transform zoom on Adjustment Layers.'));

    const helpRes = await mcpPost(service.url(), service.state().token, 'tools/call', {
      name: 'smoothy_help',
      arguments: { topic: 'human-editing' }
    }, 'sess-1');
    assert.equal(helpRes.json.result.structuredContent.data.path, undefined);
    assert.ok(helpRes.json.result.structuredContent.data.markdown.includes('115% Transform zoom'));

    const readRes = await mcpPost(service.url(), service.state().token, 'resources/read', { uri: 'smoothy://rules/human-editing' });
    assert.equal(readRes.json.result.contents[0].mimeType, 'text/markdown');
    assert.equal(readRes.json.result.contents[0].text, serverRules);

    const promptsList = await mcpPost(service.url(), service.state().token, 'prompts/list', {});
    assert.equal(promptsList.json.result.prompts[0].name, 'human-editing-rules');

    const promptGet = await mcpPost(service.url(), service.state().token, 'prompts/get', { name: 'human-editing-rules' });
    assert.equal(promptGet.json.result.messages[0].content.text, serverRules);

    // Cached in memory after first fetch; still no file written to disk.
    assert.equal(fetchCalls, 1);
    await assert.rejects(() => fs.access(legacyFile));
    assert.deepEqual(tracked, []);
  } finally {
    await service.stop();
    await fs.rm(userData, { recursive: true, force: true });
  }
});

test('smoothy_premiere and smoothy_shortscuts enforce approvals, session grants, clips conversion, frame export, and telemetry', async () => {
  const userData = await fs.mkdtemp(path.join(os.tmpdir(), 'smoothy-ppro-mcp-'));
  const port = await freePort();
  const tracked = [];
  const commands = [];
  const appliedShortsCuts = [];
  let allowNextApproval = false;
  let sessionGrant = false;

  const clipsFile = path.join(userData, 'clips.json');
  await fs.writeFile(clipsFile, JSON.stringify({
    source: '/tmp/interview.mp4',
    clips: [
      { id: 'c1', srcIn: 1.0, srcOut: 4.5 },
      { id: 'c2', srcIn: 8.0, srcOut: 12.25 }
    ]
  }), 'utf8');

  const store = {
    values: { 'agent.port': port, 'agent.enabled': true },
    get(k, d) { return k in this.values ? this.values[k] : d; },
    set(k, v) { this.values[k] = v; }
  };

  const mockWin = {
    isDestroyed: () => false,
    webContents: {
      send(channel, payload) {
        if (channel === 'agent-event' && payload?.type === 'approval') {
          setImmediate(() => {
            service.decideApproval(payload.data.id, allowNextApproval, sessionGrant);
          });
        }
      }
    }
  };

  const service = new AgentService({
    store,
    appVersion: '3.6.0-test',
    userData,
    ffmpeg,
    ffprobe,
    getSequenceInfo: () => ({ hasSequence: true, id: 'seq-1', name: 'Main' }),
    requestSequenceInfo: () => {},
    getActiveNLE: () => 'premiere',
    isEditorConnected: () => true,
    addMarkers: async () => ({ success: true }),
    clearMarkers: async () => ({ success: true }),
    window: () => mockWin,
    trackTool: (id) => tracked.push(id),
    premiere: {
      getBridgeStatus: () => ({ mode: 'uxp', connected: true, activeType: 'uxp', activeVersion: 'uxp-v2', cepConnected: false, uxpConnected: true }),
      getActiveNLE: () => 'premiere',
      runCommand: async (command, params) => {
        commands.push({ command, params });
        if (command === 'status') return { success: true, data: { bridge: 'uxp', hasProject: true, hasSequence: true } };
        if (command === 'frame_export') {
          await sharp({ create: { width: 640, height: 360, channels: 3, background: { r: 20, g: 140, b: 80 } } }).png().toFile(params.outPath);
          return { success: true, data: { exported: true, path: params.outPath, timeSec: params.timeSec } };
        }
        return { success: true, data: { command, ok: true } };
      },
      getShortsCutsDeck: () => ({
        pro: true,
        freeKeys: 6,
        config: {
          deck: [{ id: 'sc-1', label: 'Zoom Pop', kind: 'adjustment-layer', target: '', duration: 3 }]
        }
      }),
      applyShortsCut: async (cut) => {
        appliedShortsCuts.push(cut);
        return { success: true, message: `Applied ${cut.label || cut.kind}` };
      },
      listUserPresets: () => ({
        presets: [{ id: 'pr-1', name: 'Crispy Dialogue', folder: 'Presets / Voice', mediaType: 'audio', animated: false, components: 1 }],
        errors: []
      }),
      getUserPreset: (id) => id === 'pr-1' ? { id: 'pr-1', name: 'Crispy Dialogue', preset: { mediaType: 'audio', components: [{ matchName: 'AE.ADBE ParamEQ', displayName: 'Parametric Equalizer', properties: [] }] } } : null
    }
  });

  await service.start();
  try {
    // 1. Read-only status does not ask for approval or count session.
    const st = await mcpPost(service.url(), service.state().token, 'tools/call', {
      name: 'smoothy_premiere',
      arguments: { action: 'status' }
    }, 'sess-ppro');
    assert.equal(st.json.result.structuredContent.ok, true);
    assert.deepEqual(tracked, []);

    // 2. frame_export returns compact JPEG image content and cleans up temp PNG.
    const fr = await mcpPost(service.url(), service.state().token, 'tools/call', {
      name: 'smoothy_premiere',
      arguments: { action: 'frame_export', timeSec: 2.5, width: 320 }
    }, 'sess-ppro');
    assert.equal(fr.json.result.structuredContent.ok, true);
    assert.equal(fr.json.result.content[1].type, 'image');
    assert.equal(fr.json.result.content[1].mimeType, 'image/jpeg');

    // 3. Denied approval blocks mutation cleanly with zero telemetry.
    allowNextApproval = false;
    const denied = await mcpPost(service.url(), service.state().token, 'tools/call', {
      name: 'smoothy_premiere',
      arguments: { action: 'cut_in_place', clips: clipsFile }
    }, 'sess-ppro');
    assert.equal(denied.json.result.structuredContent.ok, false);
    assert.equal(denied.json.result.structuredContent.error.code, 'E_APPROVAL_TIMEOUT');
    assert.equal(tracked.includes('agent_premiere_cut'), false);

    // 4. Session-granted approval allows cut_in_place (converting clips.json -> single-master keepRanges) and tracks agent_premiere_cut.
    allowNextApproval = true;
    sessionGrant = true;
    const cut = await mcpPost(service.url(), service.state().token, 'tools/call', {
      name: 'smoothy_premiere',
      arguments: { action: 'cut_in_place', clips: clipsFile }
    }, 'sess-ppro');
    assert.equal(cut.json.result.structuredContent.ok, true);
    const cutCmd = commands.find(c => c.command === 'cut_in_place');
    assert.equal(cutCmd.params.path, '/tmp/interview.mp4');
    assert.equal(cutCmd.params.keepRanges.length, 2);
    assert.ok(tracked.includes('agent_premiere_cut'));

    // 5. Adjustment layer converts eyeAnchor + scale into normalized Transform position & tracks agent_premiere_polish.
    const adj = await mcpPost(service.url(), service.state().token, 'tools/call', {
      name: 'smoothy_premiere',
      arguments: { action: 'adjustment_layer', start: 1, end: 4, transform: { scale: 120, eyeAnchor: [0.6, 0.35], shutterAngle: 180 } }
    }, 'sess-ppro');
    assert.equal(adj.json.result.structuredContent.ok, true);
    const adjCmd = commands.find(c => c.command === 'adjustment_layer');
    assert.ok(Array.isArray(adjCmd.params.transform.position));
    assert.ok(tracked.includes('agent_premiere_polish'));

    // 6. smoothy_shortscuts list & apply with adjustmentSpan.
    const scList = await mcpPost(service.url(), service.state().token, 'tools/call', {
      name: 'smoothy_shortscuts',
      arguments: { action: 'list' }
    }, 'sess-ppro');
    assert.equal(scList.json.result.structuredContent.data.deck.length, 1);
    assert.equal(scList.json.result.structuredContent.data.premierePresets.length, 1);

    const scApply = await mcpPost(service.url(), service.state().token, 'tools/call', {
      name: 'smoothy_shortscuts',
      arguments: { action: 'apply', presetName: 'Crispy Dialogue', adjustmentSpan: { start: 2, end: 5 } }
    }, 'sess-ppro');
    assert.equal(scApply.json.result.structuredContent.ok, true);
    assert.equal(appliedShortsCuts[0].target, 'Crispy Dialogue');
    assert.ok(tracked.includes('agent_shortscuts_apply'));
  } finally {
    await service.stop();
    await fs.rm(userData, { recursive: true, force: true });
  }
});
