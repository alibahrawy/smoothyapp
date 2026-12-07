(function () {
  'use strict';

  var ppro = require('premierepro');
  var uxp = require('uxp');
  var opsFactory = (typeof SmoothyUxpOps !== 'undefined' && SmoothyUxpOps) || require('./premiere-ops.js');

  var STATE_PUSH_INTERVAL_MS = 500;
  var state = {
    socket: null,
    reconnectTimer: null,
    pollTimer: null,
    config: {},
    lastSignature: ''
  };

  var statusDot = document.getElementById('statusDot');
  var statusText = document.getElementById('statusText');
  var detailText = document.getElementById('detailText');
  var sequenceText = document.getElementById('sequenceText');
  var refreshButton = document.getElementById('refreshButton');
  var reconnectButton = document.getElementById('reconnectButton');
  var logPanel = document.getElementById('logPanel');

  function setStatus(connected, message, detail) {
    if (statusDot) statusDot.className = 'status-dot' + (connected ? ' connected' : '');
    if (statusText) statusText.textContent = message;
    if (detailText && detail !== undefined) detailText.textContent = detail;
  }

  function log(level, message) {
    if (logPanel) {
      var line = document.createElement('div');
      line.className = 'log-line log-' + level;
      line.textContent = '[' + new Date().toLocaleTimeString() + '] ' + message;
      logPanel.appendChild(line);
      while (logPanel.children.length > 120) logPanel.removeChild(logPanel.firstChild);
      logPanel.scrollTop = logPanel.scrollHeight;
    }
    console.log('[SmoothyUXP ' + level.toUpperCase() + '] ' + message);
  }

  async function loadConfig() {
    try {
      var fs = uxp && uxp.storage && uxp.storage.localFileSystem;
      if (!fs || typeof fs.getPluginFolder !== 'function') return {};
      var folder = await fs.getPluginFolder();
      var entry = await folder.getEntry('smoothy-config.json');
      if (!entry) return {};
      var text = await entry.read();
      var parsed = JSON.parse(text);
      state.config = parsed && typeof parsed === 'object' ? parsed : {};
    } catch (_err) {
      state.config = {};
    }
    return state.config;
  }

  function send(msg) {
    if (state.socket && state.socket.readyState === WebSocket.OPEN) {
      state.socket.send(JSON.stringify(msg));
      return true;
    }
    return false;
  }

  var ops = opsFactory.createPremiereOps({
    ppro: ppro,
    readConfig: function () { return state.config; },
    log: log
  });

  async function pushSequenceSummary(force) {
    try {
      var project = await ppro.Project.getActiveProject();
      var seq = project ? await project.getActiveSequence() : null;
      if (!seq) {
        if (sequenceText) sequenceText.textContent = 'No active sequence';
        if (force && state.lastSignature !== 'none') {
          state.lastSignature = 'none';
          send({ type: 'sequenceInfo', hasSequence: false, error: 'No active sequence' });
        }
        return;
      }
      var info = await ops.buildSequenceInfo(seq, false);
      if (sequenceText) {
        sequenceText.textContent = info.name + ' · ' + info.videoTracks.length + 'V / ' + info.audioTracks.length + 'A';
      }
      var sig = [info.id, info.duration, info.videoTracks.map(function (t) { return t.clips.length; }).join(','), info.audioTracks.map(function (t) { return t.clips.length; }).join(',')].join('|');
      if (force || sig !== state.lastSignature) {
        state.lastSignature = sig;
        send(Object.assign({ type: 'sequenceInfo' }, info));
      }
    } catch (err) {
      if (sequenceText) sequenceText.textContent = 'Waiting for Premiere sequence…';
      if (force) log('warn', 'Sequence read error: ' + err.message);
    }
  }

  function startStatePushLoop() {
    if (state.pollTimer) return;
    state.pollTimer = setInterval(function () {
      void pushSequenceSummary(false);
    }, STATE_PUSH_INTERVAL_MS);
  }

  function stopStatePushLoop() {
    if (!state.pollTimer) return;
    clearInterval(state.pollTimer);
    state.pollTimer = null;
  }

  function scheduleReconnect() {
    if (state.reconnectTimer) return;
    state.reconnectTimer = setInterval(function () {
      void connect();
    }, 3000);
  }

  async function connect() {
    if (state.socket && state.socket.readyState === WebSocket.OPEN) return;
    await loadConfig();
    var token = state.config && state.config.bridgeToken ? String(state.config.bridgeToken) : '';
    var wsUrl = 'ws://127.0.0.1:3456' + (token ? '?token=' + encodeURIComponent(token) : '');

    try {
      state.socket = new WebSocket(wsUrl);
      setStatus(false, 'Connecting…', 'Connecting to SmoothyApp on 127.0.0.1:3456');

      state.socket.onopen = async function () {
        if (state.reconnectTimer) {
          clearInterval(state.reconnectTimer);
          state.reconnectTimer = null;
        }
        setStatus(true, 'Connected to SmoothyEdit', 'UXP bridge active (' + ops.BRIDGE_VERSION + ')');
        log('success', 'Connected to SmoothyApp WebSocket');
        send({
          type: 'pluginConnected',
          pluginType: 'uxp',
          bridgeVersion: ops.BRIDGE_VERSION,
          protocolVersion: 2
        });
        await pushSequenceSummary(true);
        startStatePushLoop();
      };

      state.socket.onclose = function () {
        stopStatePushLoop();
        setStatus(false, 'Disconnected — reconnecting…', 'Open SmoothyApp and select UXP in Settings → Premiere & Resolve.');
        log('warn', 'Disconnected from SmoothyApp');
        scheduleReconnect();
      };

      state.socket.onerror = function () {
        setStatus(false, 'Connection failed', 'Waiting for SmoothyApp desktop bridge…');
      };

      state.socket.onmessage = async function (event) {
        try {
          var data = JSON.parse(event.data);
          if (data.type === 'welcome') return;
          log('info', 'RX ' + data.type + (data.command ? ' (' + data.command + ')' : ''));
          await ops.handleBridgeMessage(data, send);
          if (data.type === 'premiereCommand' || data.type === 'removeSilence' || data.type === 'applyShortsCut') {
            await pushSequenceSummary(true);
          }
        } catch (err) {
          log('error', 'Message error: ' + err.message);
        }
      };
    } catch (err) {
      setStatus(false, 'Failed to connect', err.message);
      scheduleReconnect();
    }
  }

  if (refreshButton) {
    refreshButton.addEventListener('click', function () {
      void pushSequenceSummary(true);
    });
  }
  if (reconnectButton) {
    reconnectButton.addEventListener('click', function () {
      if (state.socket) {
        try { state.socket.close(); } catch (_err) {}
        state.socket = null;
      }
      void connect();
    });
  }

  try {
    var entrypoints = uxp && uxp.entrypoints;
    if (entrypoints && typeof entrypoints.setup === 'function') {
      entrypoints.setup({
        commands: {
          refreshSequenceInfo: function () {
            return pushSequenceSummary(true);
          }
        }
      });
    }
  } catch (_epErr) {}

  void connect();
})();
