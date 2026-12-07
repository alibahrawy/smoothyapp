/**
 * SmoothyEdit CEP Bridge
 *
 * Headless bridge between Electron app and Premiere Pro.
 * Shows connection status and relays commands.
 */

(function() {
  'use strict';

  const csInterface = new CSInterface();
  const HOST_SCRIPT_VERSION = '20261201-premiere-mcp-v46';
  const MARKER_PAYLOAD_CHUNK_SIZE = 8000;
  let ws = null;
  let isConnected = false;
  let reconnectTimer = null;
  let hostScriptLoaded = false;

  const statusDot = document.getElementById('statusDot');
  const statusText = document.getElementById('statusText');

  function updateStatus(connected, message) {
    isConnected = connected;
    statusDot.className = 'status-dot' + (connected ? ' connected' : '');
    statusText.textContent = message;
  }

  // The Electron app writes a per-install secret next to the panel. Presenting
  // it lets the local WebSocket server trust this panel over any other client.
  function getBridgeToken() {
    var configPath;
    try {
      var ext = csInterface.getSystemPath(SystemPath.EXTENSION).replace(/\\/g, '/');
      configPath = ext + '/smoothy-config.json';
    } catch (e) {
      return null;
    }

    // Preferred: Node's fs (available when the panel loads with --enable-nodejs).
    try {
      var nodeRequire = window.cep_node && window.cep_node.require;
      if (nodeRequire) {
        var fs = nodeRequire('fs');
        if (fs.existsSync(configPath)) {
          var parsed = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
          if (parsed && typeof parsed.bridgeToken === 'string') return parsed.bridgeToken;
        }
      }
    } catch (e) {
      // Fall through to the CEP fs bridge.
    }

    // Fallback: the built-in CEP fs API, which does not require Node.
    try {
      if (window.cep && window.cep.fs && window.cep.fs.readFile) {
        var result = window.cep.fs.readFile(configPath);
        if (result && result.err === 0 && result.data) {
          var parsedCep = JSON.parse(result.data);
          if (parsedCep && typeof parsedCep.bridgeToken === 'string') return parsedCep.bridgeToken;
        }
      }
    } catch (e) {
      // Ignore; treated as "no token".
    }

    return null;
  }

  function connect() {
    if (ws && ws.readyState === WebSocket.OPEN) return;

    try {
      // Loopback only — the server does not listen on the network.
      const token = getBridgeToken();
      const wsUrl = 'ws://127.0.0.1:3456' + (token ? '?token=' + encodeURIComponent(token) : '');
      ws = new WebSocket(wsUrl);

      ws.onopen = function() {
        updateStatus(true, 'Connected to SmoothyEdit');
        clearInterval(reconnectTimer);

        // Identify ourselves
        send({ type: 'pluginConnected', pluginType: 'cep', bridgeVersion: HOST_SCRIPT_VERSION, protocolVersion: 2 });

        // Send initial sequence info
        sendSequenceInfo();
      };

      ws.onclose = function() {
        updateStatus(false, 'Disconnected - Reconnecting...');
        startReconnect();
      };

      ws.onerror = function() {
        updateStatus(false, 'Connection failed');
      };

      ws.onmessage = function(event) {
        try {
          const data = JSON.parse(event.data);
          handleMessage(data);
        } catch (e) {
          console.error('Invalid message:', e);
        }
      };
    } catch (e) {
      updateStatus(false, 'Failed to connect');
      startReconnect();
    }
  }

  function startReconnect() {
    if (reconnectTimer) clearInterval(reconnectTimer);
    reconnectTimer = setInterval(connect, 3000);
  }

  function send(msg) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  }

  function getHostScriptPath() {
    return csInterface.getSystemPath(SystemPath.EXTENSION).replace(/\\/g, '/') + '/jsx/host.jsx';
  }

  function ensureHostScriptLoaded(callback) {
    // Re-read host.jsx before each call that needs it, so an edit is picked up
    // after the panel reloads once, without requiring a Premiere restart.
    const extDir = csInterface.getSystemPath(SystemPath.EXTENSION).replace(/\\/g, '/');
    const hostScriptPath = JSON.stringify(getHostScriptPath());
    const script = [
      'var __smoothyHostLoadResult = "";',
      'try {',
      '  $.global.SMOOTHY_CEP_JSX_DIR = ' + JSON.stringify(extDir + '/jsx') + ';',
      '  $.evalFile(' + hostScriptPath + ');',
      '  if (typeof getSmoothyCepHostVersion === "function") {',
      '    __smoothyHostLoadResult = getSmoothyCepHostVersion();',
      '  } else {',
      '    __smoothyHostLoadResult = "missing-host-version";',
      '  }',
      '} catch (e) {',
      '  __smoothyHostLoadResult = "HOST_LOAD_ERROR: " + e.message;',
      '}',
      '__smoothyHostLoadResult;'
    ].join('\n');

    csInterface.evalScript(script, function(result) {
      if (result === HOST_SCRIPT_VERSION) {
        hostScriptLoaded = true;
        callback({ success: true, version: result });
        return;
      }

      // A version that still loads but does not match means Premiere is running
      // an older copy of the panel.
      if (typeof result === 'string' && result.indexOf('HOST_LOAD_ERROR') !== 0 && result !== 'missing-host-version') {
        callback({
          success: false,
          stale: true,
          error: 'Close Window → Extensions → SmoothyEdit and open it again to load the updated Premiere bridge (' + result + ').'
        });
        return;
      }

      callback({
        success: false,
        error: 'Failed to load SmoothyEdit host script from ' + getHostScriptPath() + ' | Result: ' + result
      });
    });
  }

  function handleMessage(data) {
    console.log('[Bridge] Received:', data.type);

    switch (data.type) {
      case 'welcome':
        break;

      case 'getSequenceInfo':
        sendSequenceInfo();
        break;

      case 'prepareMulticam':
        runMulticamHostCommand('prepareMulticamTimeline', 'multicamPrepared', data);
        break;
      case 'exportMulticamTrack':
        runMulticamHostCommand('exportMulticamTimelineTrack', 'multicamTrackExported', data);
        break;
      case 'applyMulticamCuts':
        runMulticamHostCommand('applyMulticamTimelineCuts', 'multicamCutsApplied', data);
        break;
      case 'discardMulticam':
        runMulticamHostCommand('discardMulticamTimeline', 'multicamDiscarded', data);
        break;

      case 'importXML':
        importXML(data.xmlPath, data.requestId);
        break;

      case 'removeSilence':
        removeSilenceInPlace(data.silenceSegments, data.sequenceId, data.requestId);
        break;

      case 'exportAudio':
        exportAudioForWebsite(data.requestId);
        break;

      case 'addMarkers':
        addMarkersToSequence(data.markers, data.requestId);
        break;

      case 'clearMarkers':
        clearAllMarkers(data.scope, data.sequenceId, data.requestId);
        break;

      case 'cutMarkedShorts':
        cutMarkedShorts(data.options);
        break;

      case 'exportSubtitles':
        exportSubtitles(data.requestId);
        break;

      case 'importCaptions':
        importCaptions(data.srtPath, data.requestId);
        break;
      case 'importProCaptions':
        runStagedHostCommand('smoothyImportProCaptions', 'proCaptionsImported', Object.assign({}, data, {
          mogrtPath: csInterface.getSystemPath(SystemPath.EXTENSION).replace(/\\/g, '/') + '/mogrt/' +
            (PRO_CAPTION_TEMPLATE_FILES[data.template] || PRO_CAPTION_TEMPLATE_FILES['box-highlight'])
        }));
        break;

      case 'importImage':
        importImageToTimeline(data.imagePath, data.durationSeconds, data.requestId);
        break;
      case 'importAudioLibrary':
        importAudioLibrary(data.filePath, data.requestId);
        break;
      case 'importStockFootage':
        importStockFootage(data.filePath, data.requestId);
        break;

      case 'getShortsCutsCatalog':
        runShortsCutsHost('getShortsCutsCatalog', {}, 'shortsCutsCatalog', data.requestId);
        break;
      case 'applyShortsCut':
        runShortsCutsHost('applyShortsCut', data.cut || {}, 'shortsCutApplied', data.requestId);
        break;
      case 'captureShortsCutPreset':
        runShortsCutsHost('captureShortsCutPreset', {}, 'shortsCutPresetCaptured', data.requestId);
        break;
      case 'premiereCommand':
        runStagedHostCommand('smoothyPremiereCommand', 'premiereCommandResult', data);
        break;
    }
  }

  // Smoothy Pro caption templates shipped in mogrt/ (built by smoothyedit-app/scripts/pro-captions/build-mogrt.mjs).
  const PRO_CAPTION_TEMPLATE_FILES = {
    'box-highlight': 'smoothy-box-highlight.mogrt',
    'word-rise': 'smoothy-word-rise.mogrt',
    'word-slide': 'smoothy-word-slide.mogrt',
    'stroke-highlight': 'smoothy-outline.mogrt'
  };

  function runShortsCutsHost(hostFunction, payload, responseType, requestId) {
    const reply = result => send(Object.assign({}, result, { type: responseType, requestId: requestId }));
    let payloadJson = '{}';
    try {
      payloadJson = JSON.stringify(payload || {});
    } catch (e) {
      reply({ success: false, error: 'Could not prepare the ShortsCuts request.' });
      return;
    }
    ensureHostScriptLoaded(loadResult => {
      if (!loadResult.success) { reply({ success: false, error: loadResult.error }); return; }
      const guard = 'try { $.evalFile(' + JSON.stringify(getHostScriptPath()) + '); ' +
        'if (getSmoothyCepHostVersion() !== ' + JSON.stringify(HOST_SCRIPT_VERSION) + ') { JSON.stringify({success:false,error:"Reopen the updated SmoothyEdit panel."}); } else { ';
      const finish = ' } } catch(e) { (typeof JSON !== "undefined" ? JSON.stringify({success:false,error:e.message || String(e)}) : "{\\"success\\":false,\\"error\\":\\"Premiere host script failed.\\"}"); }';
      const finishReply = result => {
        try {
          const parsed = JSON.parse(result);
          reply(Object.assign({ success: false }, parsed));
        } catch (e) {
          reply({ success: false, error: 'Premiere did not return a valid ShortsCuts response.' });
        }
      };
      if (payloadJson.length <= 60000) {
        const encoded = encodeURIComponent(payloadJson).replace(/'/g, '%27');
        csInterface.evalScript(guard + hostFunction + "(decodeURIComponent('" + encoded + "'))" + finish, finishReply);
        return;
      }
      // Large captured presets are staged in small evalScript calls.
      csInterface.evalScript('$.global.SMOOTHY_SHORTSCUTS_PAYLOAD = ""; "OK";', function(resetResult) {
        if (resetResult !== '"OK"' && resetResult !== 'OK') { reply({ success: false, error: 'Could not stage the preset payload.' }); return; }
        const chunks = [];
        for (let i = 0; i < payloadJson.length; i += 8000) chunks.push(payloadJson.slice(i, i + 8000));
        function appendNext(index) {
          if (index >= chunks.length) {
            csInterface.evalScript(guard + hostFunction + '($.global.SMOOTHY_SHORTSCUTS_PAYLOAD)' + finish, finishReply);
            return;
          }
          csInterface.evalScript('$.global.SMOOTHY_SHORTSCUTS_PAYLOAD += ' + JSON.stringify(chunks[index]) + '; "OK";', function(chunkResult) {
            if (chunkResult !== '"OK"' && chunkResult !== 'OK') { reply({ success: false, error: 'Could not stage the preset payload.' }); return; }
            appendNext(index + 1);
          });
        }
        appendNext(0);
      });
    });
  }

  // Serialize staged host commands so concurrent requests cannot overwrite
  // $.global.SMOOTHY_STAGED_PAYLOAD mid-transfer.
  const stagedCommandQueue = [];
  let stagedCommandRunning = false;

  function drainStagedCommandQueue() {
    if (stagedCommandRunning || !stagedCommandQueue.length) return;
    stagedCommandRunning = true;
    const job = stagedCommandQueue.shift();
    const done = () => {
      stagedCommandRunning = false;
      drainStagedCommandQueue();
    };
    const reply = result => {
      try { send(Object.assign({}, result, { type: job.responseType, requestId: job.data.requestId })); }
      finally { done(); }
    };
    const isOk = value => value === 'OK' || value === '"OK"';
    ensureHostScriptLoaded(loadResult => {
      if (!loadResult.success) { reply({ success: false, error: loadResult.error }); return; }
      const encoded = encodeURIComponent(JSON.stringify(job.data));
      csInterface.evalScript('$.global.SMOOTHY_STAGED_PAYLOAD = ""; "OK";', result => {
        if (!isOk(result)) { reply({ success: false, error: 'Could not stage the Premiere request.' }); return; }
        let position = 0;
        function append() {
          if (position < encoded.length) {
            const chunk = encoded.slice(position, position + MARKER_PAYLOAD_CHUNK_SIZE);
            csInterface.evalScript('$.global.SMOOTHY_STAGED_PAYLOAD += ' + JSON.stringify(chunk) + '; "OK";', result => {
              if (!isOk(result)) { reply({ success: false, error: 'Could not send the complete request to Premiere.' }); return; }
              position += chunk.length;
              append();
            });
            return;
          }
          const script = 'try { $.evalFile(' + JSON.stringify(getHostScriptPath()) + '); ' +
            'if (getSmoothyCepHostVersion() !== ' + JSON.stringify(HOST_SCRIPT_VERSION) + ') { ' +
            '$.global.SMOOTHY_STAGED_PAYLOAD = ""; ' +
            'JSON.stringify({success:false,error:"Reopen the updated SmoothyEdit panel and try again."}); ' +
            '} else { var __payload = $.global.SMOOTHY_STAGED_PAYLOAD; $.global.SMOOTHY_STAGED_PAYLOAD = ""; ' +
            job.hostFunction + '(decodeURIComponent(__payload)); } ' +
            '} catch(e) { $.global.SMOOTHY_STAGED_PAYLOAD = ""; (typeof JSON !== "undefined" ? JSON.stringify({success:false,error:e.message || String(e)}) : "{\\"success\\":false,\\"error\\":\\"Premiere host script failed.\\"}"); }';
          csInterface.evalScript(script, result => {
            try { reply(JSON.parse(result)); }
            catch (error) { reply({ success: false, error: 'Premiere did not return a valid response. ' + String(result).slice(0, 200) }); }
          });
        }
        append();
      });
    });
  }

  // Stages a large JSON payload in small evalScript chunks, then reloads
  // host.jsx and calls hostFunction(payloadJSON) in the same evalScript.
  function runStagedHostCommand(hostFunction, responseType, data) {
    stagedCommandQueue.push({ hostFunction: hostFunction, responseType: responseType, data: data });
    drainStagedCommandQueue();
  }

  function runMulticamHostCommand(hostFunction, responseType, data) {
    const reply = result => send(Object.assign({}, result, { type: responseType, requestId: data.requestId }));
    ensureHostScriptLoaded(loadResult => {
      if (!loadResult.success) { reply({ success: false, error: loadResult.error }); return; }
      // Stage large shot lists in small chunks instead of truncating evalScript.
      const encoded = encodeURIComponent(JSON.stringify(data));
      csInterface.evalScript('$.global.SMOOTHY_MULTICAM_PAYLOAD = ""; "OK";', result => {
        if (result !== 'OK') { reply({ success: false, error: 'Could not stage the Premiere multicam request.' }); return; }
        let position = 0;
        function append() {
          if (position < encoded.length) {
            const chunk = encoded.slice(position, position + MARKER_PAYLOAD_CHUNK_SIZE);
            csInterface.evalScript('$.global.SMOOTHY_MULTICAM_PAYLOAD += ' + JSON.stringify(chunk) + '; "OK";', result => {
              if (result !== 'OK') { reply({ success: false, error: 'Could not send the complete multicam request to Premiere.' }); return; }
              position += chunk.length;
              append();
            });
            return;
          }
          // Premiere can re-evaluate a cached manifest ScriptPath between
          // evalScript calls. Reload in the same call that performs the edit.
          const script = '$.evalFile(' + JSON.stringify(getHostScriptPath()) + '); ' +
            'if (getSmoothyCepHostVersion() !== ' + JSON.stringify(HOST_SCRIPT_VERSION) + ') { ' +
            'JSON.stringify({success:false,error:"Reopen the updated SmoothyEdit panel before running Multicam."}); ' +
            '} else { ' + hostFunction + '(decodeURIComponent($.global.SMOOTHY_MULTICAM_PAYLOAD)); }';
          csInterface.evalScript(script, result => {
            try {
              reply(JSON.parse(result));
            }
            catch (error) { reply({ success: false, error: 'Premiere could not complete Multicam. Reopen the SmoothyEdit panel and try again. ' + String(result).slice(0, 200) }); }
            if (responseType === 'multicamCutsApplied') sendSequenceInfo();
          });
        }
        append();
      });
    });
  }

  function importStockFootage(filePath, requestId) {
    const reply = (result) => send(Object.assign({}, result, { type: 'stockFootageImported', requestId: requestId }));
    if (!filePath) { reply({ success: false, error: 'No video path provided' }); return; }
    ensureHostScriptLoaded(function(loadResult) {
      if (!loadResult.success) { reply({ success: false, error: loadResult.error }); return; }
      const escaped = String(filePath).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\r/g, '\\r').replace(/\n/g, '\\n');
      csInterface.evalScript("importStockFootageToProject('" + escaped + "')", function(result) {
        try { reply(JSON.parse(result)); }
        catch (error) { reply({ success: false, error: 'Premiere could not import the stock footage. Restart Premiere and reopen the SmoothyEdit panel.' }); }
      });
    });
  }

  function importAudioLibrary(filePath, requestId) {
    const reply = (result) => send(Object.assign({}, result, { type: 'audioLibraryImported', requestId: requestId }));
    if (!filePath) { reply({ success: false, error: 'No audio path provided' }); return; }
    ensureHostScriptLoaded(function(loadResult) {
      if (!loadResult.success) { reply({ success: false, error: loadResult.error }); return; }
      const escaped = String(filePath).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\r/g, '\\r').replace(/\n/g, '\\n');
      csInterface.evalScript("importAudioLibraryToProject('" + escaped + "')", function(result) {
        try { reply(JSON.parse(result)); }
        catch (error) { reply({ success: false, error: 'Premiere could not import the audio. Restart Premiere and reopen the SmoothyEdit panel.' }); }
      });
    });
  }

  function importImageToTimeline(imagePath, durationSeconds, requestId) {
    const reply = (message) => send(Object.assign({}, message, { requestId: requestId }));
    if (!imagePath) {
      reply({ type: 'imageImported', success: false, error: 'No image path provided' });
      return;
    }

    ensureHostScriptLoaded(function(loadResult) {
      if (!loadResult.success) {
        reply({ type: 'imageImported', success: false, error: loadResult.error });
        return;
      }

      const escaped = String(imagePath).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
      const duration = Number(durationSeconds) > 0 ? Number(durationSeconds) : 5;

      csInterface.evalScript("importImageToTimeline('" + escaped + "', " + duration + ")", function(result) {
        try {
          const res = JSON.parse(result);
          reply({
            type: 'imageImported',
            success: res.success,
            message: res.message,
            error: res.error
          });
        } catch (e) {
          const raw = typeof result === 'string' ? result.slice(0, 300) : String(result);
          reply({
            type: 'imageImported',
            success: false,
            error: 'Failed to import image: ' + e.message + ' | Premiere response: ' + raw
          });
        }
      });
    });
  }

  function importCaptions(srtPath, requestId) {
    const reply = (message) => send(Object.assign({}, message, { requestId: requestId }));
    if (!srtPath) {
      reply({ type: 'captionsImported', success: false, error: 'No caption file path provided' });
      return;
    }
    ensureHostScriptLoaded(function(loadResult) {
      if (!loadResult.success) {
        reply({ type: 'captionsImported', success: false, error: loadResult.error });
        return;
      }
      const escaped = String(srtPath).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
      csInterface.evalScript(`importCaptions('${escaped}')`, function(result) {
        try {
          const res = JSON.parse(result);
          reply({
            type: 'captionsImported',
            success: res.success,
            count: res.count,
            message: res.message,
            error: res.error
          });
        } catch (e) {
          const raw = typeof result === 'string' ? result.slice(0, 300) : String(result);
          reply({ type: 'captionsImported', success: false, error: 'Failed to import captions: ' + e.message + ' | Premiere response: ' + raw });
        }
      });
    });
  }

  function exportSubtitles(requestId) {
    const reply = (message) => send(Object.assign({}, message, { requestId: requestId }));
    ensureHostScriptLoaded(function(loadResult) {
      if (!loadResult.success) {
        reply({ type: 'subtitlesExported', success: false, error: loadResult.error });
        return;
      }
      csInterface.evalScript('exportSubtitles()', function(result) {
        try {
          var res = JSON.parse(result);
          reply({
            type: 'subtitlesExported',
            success: res.success,
            subtitles: res.subtitles,
            srt: res.srt,
            count: res.count,
            sequenceName: res.sequenceName,
            source: res.source,
            error: res.error
          });
        } catch (e) {
          reply({ type: 'subtitlesExported', success: false, error: 'Failed to export subtitles: ' + e.message });
        }
      });
    });
  }

  function clearAllMarkers(scope, sequenceId, requestId) {
    const reply = (message) => send(Object.assign({}, message, { requestId: requestId }));
    ensureHostScriptLoaded(function(loadResult) {
      if (!loadResult.success) {
        reply({ type: 'markersCleared', success: false, error: loadResult.error });
        return;
      }
      csInterface.evalScript('clearAllMarkers(' + JSON.stringify(scope || 'smoothy') + ', ' + JSON.stringify(sequenceId || '') + ')', function(result) {
        try {
          var res = JSON.parse(result);
          reply({
            type: 'markersCleared',
            success: res.success,
            count: res.count,
            message: res.message,
            error: res.error
          });
        } catch (e) {
          reply({ type: 'markersCleared', success: false, error: 'Failed to parse response: ' + result });
        }
      });
    });
  }

  function cutMarkedShorts(options) {
    var optionsStr = options ? JSON.stringify(options) : "{}";
    csInterface.evalScript('cutMarkedShorts(' + JSON.stringify(optionsStr) + ')', function(result) {
      try {
        var res = JSON.parse(result);
        send({
          type: 'markedShortsCut',
          success: res.success,
          message: res.message,
          error: res.error
        });
      } catch (e) {
        send({ type: 'markedShortsCut', success: false, error: 'Failed to parse response: ' + result });
      }
    });
  }

  function sendSequenceInfo() {
    const script = 'try { $.evalFile(' + JSON.stringify(getHostScriptPath()) + '); ' +
      'if (getSmoothyCepHostVersion() !== ' + JSON.stringify(HOST_SCRIPT_VERSION) + ') { ' +
      'JSON.stringify({hasSequence:false,error:"Reopen the updated SmoothyEdit panel."}); ' +
      '} else { getSequenceInfo(); } } catch(e) { JSON.stringify({hasSequence:false,error:e.message}); }';
    csInterface.evalScript(script, function(result) {
      try {
        const info = JSON.parse(result);
        send({
          type: 'sequenceInfo',
          ...info
        });
      } catch (e) {
        send({ type: 'sequenceInfo', error: 'Failed to get sequence' });
      }
    });
  }

  function importXML(xmlPath, requestId) {
    const reply = (message) => send(Object.assign({}, message, { requestId: requestId }));
    ensureHostScriptLoaded(function(loadResult) {
      if (!loadResult.success) {
        reply({ type: 'xmlImported', success: false, error: loadResult.error });
        return;
      }
      const escaped = xmlPath.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
      csInterface.evalScript(`importFCPXML('${escaped}')`, function(result) {
        try {
          const res = JSON.parse(result);
          reply({
            type: 'xmlImported',
            success: res.success,
            error: res.error
          });
        } catch (e) {
          reply({ type: 'xmlImported', success: false, error: 'Import failed' });
        }
      });
    });
  }

  function removeSilenceInPlace(silenceSegments, sequenceId, requestId) {
    // Stage in 8 KB chunks so long recordings with hundreds of silences never truncate evalScript.
    runStagedHostCommand('removeSilenceWithQE', 'silenceRemoved', {
      segments: silenceSegments,
      sequenceId: sequenceId,
      requestId: requestId
    });
  }

  function exportAudioForWebsite(requestId) {
    const reply = (message) => send(Object.assign({}, message, { requestId: requestId }));
    ensureHostScriptLoaded(function(loadResult) {
      if (!loadResult.success) {
        reply({ type: 'audioExported', success: false, error: loadResult.error });
        return;
      }
      csInterface.evalScript('exportSequenceAudio()', function(result) {
        try {
          const res = JSON.parse(result);
          if (!res.success || !res.filePath) {
            reply({ type: 'audioExported', success: false, error: res.error || 'Premiere did not create an audio file.' });
            return;
          }
          const nodeRequire = window.cep_node && window.cep_node.require;
          if (!nodeRequire) {
            reply({ type: 'audioExported', success: false, error: 'CEP Node access is unavailable, so the temporary audio file cannot be read.' });
            return;
          }
          const fs = nodeRequire('fs');
          fs.readFile(res.filePath, function(readError, buffer) {
            if (readError) {
              reply({ type: 'audioExported', success: false, error: 'Failed to read exported audio: ' + readError.message });
              return;
            }
            try { fs.unlinkSync(res.filePath); } catch (_) {}
            reply({
              type: 'audioExported',
              success: true,
              audioBase64: buffer.toString('base64'),
              fileName: res.fileName,
              fileSize: res.fileSize || buffer.length,
              duration: res.duration
            });
          });
        } catch (e) {
          reply({ type: 'audioExported', success: false, error: 'Export failed: ' + e.message });
        }
      });
    });
  }

  function stageEncodedMarkerPayload(encodedMarkers, callback) {
    const chunks = [];
    for (let i = 0; i < encodedMarkers.length; i += MARKER_PAYLOAD_CHUNK_SIZE) {
      chunks.push(encodedMarkers.slice(i, i + MARKER_PAYLOAD_CHUNK_SIZE));
    }

    csInterface.evalScript('$.global.SMOOTHY_MARKER_PAYLOAD_ENCODED = ""; "OK";', function(resetResult) {
      if (resetResult !== 'OK') {
        callback({
          success: false,
          error: 'Failed to initialize marker payload in Premiere: ' + resetResult
        });
        return;
      }

      let index = 0;
      function appendNextChunk() {
        if (index >= chunks.length) {
          callback({ success: true, chunks: chunks.length, bytes: encodedMarkers.length });
          return;
        }

        const chunk = chunks[index];
        const script = '$.global.SMOOTHY_MARKER_PAYLOAD_ENCODED += ' + JSON.stringify(chunk) + '; "OK";';
        csInterface.evalScript(script, function(chunkResult) {
          if (chunkResult !== 'OK') {
            callback({
              success: false,
              error: 'Failed to stage marker payload chunk ' + (index + 1) + '/' + chunks.length + ': ' + chunkResult
            });
            return;
          }

          index++;
          appendNextChunk();
        });
      }

      appendNextChunk();
    });
  }

  function evalMarkerResultScript(script, loadResult, stageResult, requestId) {
    const reply = (message) => send(Object.assign({}, message, { requestId: requestId }));
    csInterface.evalScript(script, function(result) {
      try {
        const res = JSON.parse(result);
        console.log('[Bridge] Markers result:', res);
        if (res.debug) {
          console.log('[Bridge] Debug:', res.debug);
        }
        reply({
          type: 'markersAdded',
          success: res.success,
          count: res.count,
          error: res.error,
          debug: res.debug
        });
      } catch (e) {
        const raw = typeof result === 'string' ? result.slice(0, 300) : String(result);
        console.error('[Bridge] Failed to parse marker result:', raw);
        const diagnosticsScript = [
          'var __smoothyDiag = "";',
          'try {',
          '  if (typeof getSmoothyMarkerDiagnostics === "function") {',
          '    __smoothyDiag = getSmoothyMarkerDiagnostics();',
          '  } else {',
          '    __smoothyDiag = "diagnostics unavailable";',
          '  }',
          '} catch (e) {',
          '  __smoothyDiag = "diagnostics failed: " + e.message;',
          '}',
          '__smoothyDiag;'
        ].join('\n');
        csInterface.evalScript(diagnosticsScript, function(diagnostics) {
          reply({
            type: 'markersAdded',
            success: false,
            error: 'Failed to add markers: ' + e.message + ' | Premiere response: ' + raw + ' | Host script: ' + loadResult.version + ' | Payload chunks: ' + stageResult.chunks + ' | Diagnostics: ' + diagnostics
          });
        });
      }
    });
  }

  function addMarkersToSequence(markers, requestId) {
    const reply = (message) => send(Object.assign({}, message, { requestId: requestId }));
    const markersJson = JSON.stringify(markers || []);
    const encodedMarkers = encodeURIComponent(markersJson);

    ensureHostScriptLoaded(function(loadResult) {
      if (!loadResult.success) {
        reply({
          type: 'markersAdded',
          success: false,
          error: loadResult.error
        });
        return;
      }

      if (encodedMarkers.length <= MARKER_PAYLOAD_CHUNK_SIZE) {
        const directScript = [
          'function __smoothyJsonEscape(value) {',
          '  return String(value).replace(/\\\\/g, "\\\\\\\\").replace(/"/g, "\\\\\\"").replace(/\\r/g, " ").replace(/\\n/g, " ");',
          '}',
          'var __smoothyMarkerResult = "";',
          'try {',
          '  __smoothyMarkerResult = addMarkersFromWebsiteEncoded(' + JSON.stringify(encodedMarkers) + ');',
          '} catch (e) {',
          '  __smoothyMarkerResult = "{\\"success\\":false,\\"error\\":\\"Marker eval failed: " + __smoothyJsonEscape(e.message) + "\\"}";',
          '}',
          '__smoothyMarkerResult;'
        ].join('\n');
        evalMarkerResultScript(directScript, loadResult, { chunks: 0, direct: true }, requestId);
        return;
      }

      stageEncodedMarkerPayload(encodedMarkers, function(stageResult) {
        if (!stageResult.success) {
          reply({
            type: 'markersAdded',
            success: false,
            error: stageResult.error + ' | Host script: ' + loadResult.version
          });
          return;
        }

        const script = [
          'var __smoothyMarkerResult = "";',
          'try {',
          '  __smoothyMarkerResult = addMarkersFromStagedWebsitePayload();',
          '} catch (e) {',
          '  __smoothyMarkerResult = JSON.stringify({ success: false, error: "Marker eval failed: " + e.message });',
          '}',
          '__smoothyMarkerResult;'
        ].join('\n');

        evalMarkerResultScript(script, loadResult, stageResult, requestId);
      });
    });
  }

  // Initialize
  updateStatus(false, 'Starting...');
  connect();

})();
