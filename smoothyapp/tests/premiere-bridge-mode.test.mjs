import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import WebSocket from 'ws';

const root = fileURLToPath(new URL('..', import.meta.url));
const monorepoRoot = path.resolve(root, '..');
const require = createRequire(import.meta.url);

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

async function loadWebsocketServer() {
  const output = await build({
    entryPoints: [path.join(root, 'src/main/websocket-server.ts')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
    external: ['ws', 'electron', 'ffmpeg-static', 'ffprobe-static', 'onnxruntime-node']
  });
  const mod = { exports: {} };
  new Function('module', 'exports', 'require', '__dirname', '__filename', output.outputFiles[0].text)(
    mod,
    mod.exports,
    require,
    path.join(root, 'src/main'),
    path.join(root, 'src/main/websocket-server.ts')
  );
  return mod.exports;
}

function connectWs(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
  });
}

test('websocket-server strictly isolates CEP and UXP bridge modes', async () => {
  const wsServer = await loadWebsocketServer();
  const port = await freePort();
  const events = [];
  wsServer.setBridgeToken('secret-bridge-token');
  wsServer.setPremiereBridgeMode('cep');
  wsServer.setCallbacks({
    onConnectionChange: (connected) => events.push({ type: 'conn', connected }),
    onSequenceInfo: (info) => events.push({ type: 'seq', info })
  });
  wsServer.startWebSocketServer(port);

  const cepInbox = [];
  const uxpInbox = [];
  const cep = await connectWs(`ws://127.0.0.1:${port}?token=secret-bridge-token`);
  const uxp = await connectWs(`ws://127.0.0.1:${port}?token=secret-bridge-token`);

  try {
    cep.on('message', raw => {
      const msg = JSON.parse(raw.toString());
      cepInbox.push(msg);
      if (msg.type === 'premiereCommand') {
        cep.send(JSON.stringify({ type: 'premiereCommandResult', requestId: msg.requestId, success: true, data: { handledBy: 'cep', cmd: msg.command } }));
      }
    });
    uxp.on('message', raw => {
      const msg = JSON.parse(raw.toString());
      uxpInbox.push(msg);
      if (msg.type === 'premiereCommand') {
        uxp.send(JSON.stringify({ type: 'premiereCommandResult', requestId: msg.requestId, success: true, data: { handledBy: 'uxp', cmd: msg.command } }));
      }
    });

    cep.send(JSON.stringify({ type: 'pluginConnected', pluginType: 'cep', protocolVersion: 2, bridgeVersion: 'cep-test' }));
    uxp.send(JSON.stringify({ type: 'pluginConnected', pluginType: 'uxp', protocolVersion: 2, bridgeVersion: 'uxp-test' }));
    await new Promise(r => setTimeout(r, 80));

    // In CEP mode, UXP sequenceInfo must be ignored completely.
    uxp.send(JSON.stringify({ type: 'sequenceInfo', hasSequence: true, name: 'UXP Seq' }));
    cep.send(JSON.stringify({ type: 'sequenceInfo', hasSequence: true, name: 'CEP Seq' }));
    await new Promise(r => setTimeout(r, 60));

    assert.equal(wsServer.getSequenceInfo()?.name, 'CEP Seq');
    const cepRes = await wsServer.runPremiereCommand('status', {});
    assert.equal(cepRes.data.handledBy, 'cep');
    assert.equal(uxpInbox.filter(m => m.type === 'premiereCommand').length, 0);

    // Switch exclusively to UXP mode.
    wsServer.setPremiereBridgeMode('uxp');
    assert.equal(wsServer.getPremiereBridgeMode(), 'uxp');
    assert.equal(wsServer.getSequenceInfo(), null);

    // CEP sequenceInfo must now be ignored.
    cep.send(JSON.stringify({ type: 'sequenceInfo', hasSequence: true, name: 'CEP Ignored' }));
    uxp.send(JSON.stringify({ type: 'sequenceInfo', hasSequence: true, name: 'UXP Active' }));
    await new Promise(r => setTimeout(r, 60));
    assert.equal(wsServer.getSequenceInfo()?.name, 'UXP Active');

    const uxpRes = await wsServer.runPremiereCommand('sequence_inspect', {});
    assert.equal(uxpRes.data.handledBy, 'uxp');
    assert.equal(uxpRes.data.cmd, 'sequence_inspect');

    const status = wsServer.getPremiereBridgeRuntimeStatus();
    assert.equal(status.mode, 'uxp');
    assert.equal(status.activeType, 'uxp');
    assert.equal(status.cepConnected, true);
    assert.equal(status.uxpConnected, true);
  } finally {
    cep.close();
    uxp.close();
    wsServer.stopWebSocketServer();
  }
});

test('UXP premiere-ops executes transactions synchronously without await inside lockedAccess', async () => {
  const { createPremiereOps } = require(path.join(monorepoRoot, 'smoothyapp-uxp/premiere-ops.js'));

  const razorCalls = [];
  const addedEffects = [];
  const addedTransitions = [];
  const paramUpdates = [];
  const overwrites = [];
  const exportedFrames = [];
  let inLockedAccess = false;
  let hasAdjLayer = false;

  const makeParam = (displayName) => ({
    displayName,
    getStartValue: async () => 100,
    getValueAtTime: async () => 100,
    createKeyframe: (value) => ({ value, position: null }),
    createSetTimeVaryingAction: (v) => ({ type: 'setTimeVarying', displayName, v }),
    createAddKeyframeAction: (kf) => {
      assert.equal(inLockedAccess, true);
      paramUpdates.push({ displayName, value: kf.value });
      return { type: 'addKeyframe', displayName, kf };
    },
    createSetValueAction: (kf) => {
      assert.equal(inLockedAccess, true);
      paramUpdates.push({ displayName, value: kf.value });
      return { type: 'setValue', displayName, value: kf.value };
    }
  });

  const makeComponent = (matchName, displayName, params) => ({
    matchName,
    displayName,
    getMatchName: async () => matchName,
    getDisplayName: async () => displayName,
    getParamCount: async () => params.length,
    getParam: async (i) => params[i]
  });

  const makeClip = ({ name, start, end, path: mediaPath, selected = false, adj = false }) => {
    const components = [
      makeComponent('AE.ADBE Volume', 'Volume', [makeParam('Level')]),
      makeComponent('AE.ADBE Motion', 'Motion', [makeParam('Scale'), makeParam('Position')])
    ];
    return {
      name,
      nodeId: `node-${name}`,
      start: { seconds: start },
      end: { seconds: end },
      inPoint: { seconds: 0 },
      outPoint: { seconds: end - start },
      selected,
      disabled: false,
      isSelected: async () => selected,
      isAdjustmentLayer: async () => adj,
      getProjectItem: async () => ({
        getMediaPath: async () => mediaPath,
        castToClipProjectItem: async () => ({ getMediaFilePath: async () => mediaPath, createSetInOutPointsAction: (a, b) => ({ type: 'setInOut', a, b }) })
      }),
      getComponentChain: async () => ({
        getComponentCount: async () => components.length,
        getComponentAtIndex: async (i) => components[i],
        createAppendComponentAction: (comp) => {
          assert.equal(inLockedAccess, true);
          components.push(comp);
          addedEffects.push(comp.matchName);
          return { type: 'appendComponent', comp };
        }
      }),
      createSetEndAction: (t) => ({ type: 'setEnd', t }),
      createSetDisabledAction: (d) => ({ type: 'setDisabled', d }),
      createAddVideoTransitionAction: (tr, opts) => { addedTransitions.push({ kind: 'video', tr, opts }); return { type: 'addVideoTransition' }; },
      createAddAudioTransitionAction: (tr, opts) => { addedTransitions.push({ kind: 'audio', tr, opts }); return { type: 'addAudioTransition' }; }
    };
  };

  const masterClip = makeClip({ name: 'Master.mp4', start: 0, end: 60, path: '/tmp/master.mp4', selected: true });
  const musicClip = makeClip({ name: 'Music.wav', start: 0, end: 60, path: '/tmp/music.wav', selected: false });
  const vTracks = [{ name: 'V1', clips: [masterClip] }, { name: 'V2', clips: [] }];
  const aTracks = [{ name: 'A1', clips: [masterClip] }, { name: 'A2', clips: [musicClip] }];

  const rootItems = [
    {
      name: 'Master.mp4',
      nodeId: 'proj-master',
      getMediaPath: async () => '/tmp/master.mp4',
      isAdjustmentLayer: async () => false
    }
  ];

  const seq = {
    name: 'Interview',
    guid: 'seq-1',
    timebase: String(Math.round(254016000000 / 30)),
    getEndTime: async () => ({ seconds: 60 }),
    getPlayerPosition: async () => ({ seconds: 5 }),
    getFrameSize: async () => ({ width: 1920, height: 1080 }),
    getVideoTrackCount: async () => vTracks.length,
    getAudioTrackCount: async () => aTracks.length,
    getVideoTrack: async (i) => vTracks[i],
    getAudioTrack: async (i) => aTracks[i],
    clone: async () => ({ ...seq, name: 'Interview · Before Cut', setName: async function (n) { this.name = n; } }),
    getSelection: async () => ({ addItem() {} })
  };

  const editor = {
    createAddEditAction: (tick) => {
      assert.equal(inLockedAccess, true);
      razorCalls.push(tick.seconds);
      return { type: 'addEdit', sec: tick.seconds };
    },
    createRemoveItemsAction: (_sel, ripple) => ({ type: 'removeItems', ripple }),
    createOverwriteItemAction: (item, tick, vt) => {
      assert.equal(inLockedAccess, true);
      overwrites.push({ item: item.name, at: tick.seconds, vt });
      if (vt === 1 && item.isAdj) {
        vTracks[1].clips.push(makeClip({ name: 'Adjustment Layer', start: tick.seconds, end: tick.seconds + 3, path: '', adj: true }));
      }
      return { type: 'overwrite', vt };
    }
  };

  const project = {
    name: 'TestProject',
    path: '/tmp/test.prproj',
    getActiveSequence: async () => seq,
    setActiveSequence: async () => {},
    getRootItem: async () => ({ getItems: async () => rootItems }),
    getSequences: async () => [seq],
    lockedAccess: (fn) => {
      inLockedAccess = true;
      try {
        const res = fn();
        assert.equal(typeof res?.then, 'undefined', 'lockedAccess callback must be strictly synchronous');
      } finally {
        inLockedAccess = false;
      }
    },
    executeTransaction: (cb) => {
      const compound = { addAction() {} };
      const res = cb(compound);
      assert.equal(typeof res?.then, 'undefined', 'executeTransaction callback must be strictly synchronous');
      return true;
    }
  };

  const pproMock = {
    Project: { getActiveProject: async () => project },
    SequenceEditor: { getEditor: async () => editor },
    TickTime: { createWithSeconds: async (s) => ({ seconds: s }) },
    Constants: { TrackItemType: { CLIP: 1 }, MediaType: { ANY: 0 } },
    PointF: class { constructor(x, y) { this.x = x; this.y = y; } },
    Color: class { constructor(r, g, b, a) { this.r = r; this.g = g; this.b = b; this.a = a; } },
    AddTransitionOptions: class {},
    VideoFilterFactory: {
      getDisplayNames: async () => ['Transform', 'Gaussian Blur'],
      getMatchNames: async () => ['AE.ADBE Geometry2', 'AE.ADBE Gaussian Blur 2'],
      createComponent: async (name) => makeComponent(name, name === 'AE.ADBE Geometry2' ? 'Transform' : name, [
        makeParam('Scale'), makeParam('Position'), makeParam('Shutter Angle'), makeParam('Use Composition\'s Shutter Angle')
      ])
    },
    AudioFilterFactory: {
      getDisplayNames: async () => ['Parametric Equalizer'],
      createComponentByDisplayName: async (name) => makeComponent(name, name, [makeParam('Gain')])
    },
    TransitionFactory: {
      getVideoTransitionMatchNames: async () => ['Cross Dissolve'],
      getAudioTransitionMatchNames: async () => ['Constant Power'],
      createVideoTransition: async (name) => ({ name }),
      createAudioTransition: async (name) => ({ name })
    },
    Exporter: {
      exportSequenceFrame: async (_s, tick, outPath) => {
        exportedFrames.push({ sec: tick.seconds, outPath });
        return true;
      }
    }
  };

  const ops = createPremiereOps({ ppro: pproMock, readConfig: () => ({}), log: () => {} });

  // Descending cut_in_place removeRanges
  const cutRes = await ops.handlePremiereCommand('cut_in_place', {
    removeRanges: [{ start: 2, end: 4 }, { start: 10, end: 12 }],
    mode: 'ripple'
  });
  assert.equal(cutRes.rangesProcessed, 2);
  // First razor should be 12 (end of later segment), not 2!
  assert.equal(razorCalls[0], 12);
  assert.equal(razorCalls[1], 10);

  // Single-master keepRanges
  const keepRes = await ops.handlePremiereCommand('cut_in_place', {
    path: '/tmp/master.mp4',
    keepRanges: [{ srcIn: 1, srcOut: 4 }, { srcIn: 10, srcOut: 15 }]
  });
  assert.equal(keepRes.mode, 'keepRanges');
  assert.equal(keepRes.placedCount, 2);
  assert.equal(overwrites.length, 2);

  // Adjustment layer fails cleanly with NO_ADJUSTMENT_LAYER when missing
  await assert.rejects(
    () => ops.handlePremiereCommand('adjustment_layer', { start: 1, end: 4 }),
    err => err.code === 'NO_ADJUSTMENT_LAYER'
  );

  // Add Adjustment Layer item to project and verify placement + Transform
  hasAdjLayer = true;
  rootItems.push({
    name: 'Adjustment Layer',
    nodeId: 'proj-adj',
    isAdj: true,
    getMediaPath: async () => '',
    isAdjustmentLayer: async () => true
  });
  const adjRes = await ops.handlePremiereCommand('adjustment_layer', {
    start: 2,
    end: 5,
    trackIndex: 1,
    transform: { scale: 115, position: [0.5, 0.45], shutterAngle: 180 }
  });
  assert.equal(adjRes.placed, 1);
  assert.ok(addedEffects.includes('AE.ADBE Geometry2'));
  assert.ok(paramUpdates.some(u => u.displayName === 'Scale' && u.value === 115));

  // Transitions & Audio Ducking & Frame Export
  const trRes = await ops.handlePremiereCommand('transitions', { transition: 'Constant Power', trackType: 'audio', range: { trackIndex: 0 } });
  assert.equal(trRes.applied, 1);
  assert.equal(addedTransitions[0].kind, 'audio');

  const duckRes = await ops.handlePremiereCommand('audio_duck', { musicTrack: 1, windows: [{ from: 5, to: 10 }], baseDb: -12, duckDb: -24 });
  assert.equal(duckRes.keyframesWritten, 4);

  const frRes = await ops.handlePremiereCommand('frame_export', { timeSec: 3.5, outPath: '/tmp/frame.png' });
  assert.equal(frRes.exported, true);
  assert.equal(exportedFrames[0].sec, 3.5);
});

test('CEP host.jsx + premiere-mcp.jsx parse cleanly and execute smoothyPremiereCommand', async () => {
  const hostPath = path.join(monorepoRoot, 'smoothyapp-cep/jsx/host.jsx');
  const mcpPath = path.join(monorepoRoot, 'smoothyapp-cep/jsx/premiere-mcp.jsx');
  const hostCode = await fs.readFile(hostPath, 'utf8');
  const mcpCode = await fs.readFile(mcpPath, 'utf8');

  const sandbox = {
    $: {
      global: { SMOOTHY_CEP_JSX_DIR: path.dirname(mcpPath) },
      fileName: hostPath,
      evalFile: (p) => {
        if (String(p).endsWith('premiere-mcp.jsx')) {
          vm.runInContext(mcpCode, ctx);
        }
      }
    },
    File: class {
      constructor(p) { this.fsName = p; this.exists = p.endsWith('premiere-mcp.jsx'); }
      get parent() { return { fsName: path.dirname(this.fsName) }; }
    },
    ProjectItemType: { BIN: 2 },
    Time: class { constructor() { this.seconds = 0; this.ticks = '0'; } },
    app: {
      enableQE() {},
      project: {
        name: 'CepProj',
        path: '/tmp/cep.prproj',
        rootItem: { children: { numItems: 0 } },
        sequences: { numSequences: 1, 0: { name: 'Main', sequenceID: 'cep-seq-1' } },
        activeSequence: {
          name: 'Main',
          sequenceID: 'cep-seq-1',
          end: String(10 * 254016000000),
          getSettings: () => ({ videoFrameRate: { seconds: 1 / 30 }, videoFrameWidth: 1920, videoFrameHeight: 1080 }),
          getPlayerPosition: () => ({ seconds: 1.5 }),
          videoTracks: { numTracks: 0 },
          audioTracks: { numTracks: 0 }
        }
      }
    },
    qe: { project: { getActiveSequence: () => ({}) } }
  };
  const ctx = vm.createContext(sandbox);
  vm.runInContext(hostCode, ctx);

  assert.equal(ctx.getSmoothyCepHostVersion(), '20261201-premiere-mcp-v46');
  const status = JSON.parse(ctx.smoothyPremiereCommand(JSON.stringify({ command: 'status', params: {} })));
  assert.equal(status.success, true);
  assert.equal(status.data.bridge, 'cep');
  assert.equal(status.data.sequenceName, 'Main');

  const seq = JSON.parse(ctx.smoothyPremiereCommand(JSON.stringify({ command: 'sequence_inspect', params: {} })));
  assert.equal(seq.success, true);
  assert.equal(seq.data.width, 1920);
  assert.equal(seq.data.fps, 30);
});
