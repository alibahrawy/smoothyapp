/**
 * SmoothyEdit Premiere Pro UXP Operations
 *
 * Implements SmoothyApp's standard Premiere bridge protocol (protocolVersion 2)
 * plus the rich `premiereCommand` suite for human-like in-place Premiere editing.
 *
 * Critical Adobe UXP rule (Premiere 25.6 / 26.3+):
 * Never `await` inside `project.lockedAccess(...)` or `project.executeTransaction(...)`.
 * Resolve all async Premiere DOM objects and TickTimes beforehand, then build
 * and add transaction actions synchronously.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.SmoothyUxpOps = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var TICKS_PER_SECOND = 254016000000;
  var BRIDGE_VERSION = 'uxp-20261201-v2';

  function createPremiereOps(deps) {
    var ppro = deps && deps.ppro;
    var readConfig = (deps && deps.readConfig) || function () { return {}; };
    var log = (deps && deps.log) || function () {};
    var timelineRevision = 1;

    function bumpRevision() {
      timelineRevision += 1;
      return timelineRevision;
    }

    async function readValue(obj, prop, fallback) {
      if (!obj) return fallback;
      try {
        var val = obj[prop];
        if (typeof val === 'function') val = val.call(obj);
        val = await Promise.resolve(val);
        return val === undefined || val === null ? fallback : val;
      } catch (_err) {
        return fallback;
      }
    }

    async function safeCall(obj, method) {
      if (!obj || typeof obj[method] !== 'function') return null;
      var args = Array.prototype.slice.call(arguments, 2);
      try {
        return await Promise.resolve(obj[method].apply(obj, args));
      } catch (_err) {
        return null;
      }
    }

    function normalizeCollection(col) {
      if (!col) return [];
      if (Array.isArray(col)) return col;
      if (typeof col.length === 'number') {
        var out = [];
        for (var i = 0; i < col.length; i++) out.push(col[i]);
        return out;
      }
      if (typeof col.numItems === 'number') {
        var list = [];
        for (var j = 0; j < col.numItems; j++) list.push(col[j]);
        return list;
      }
      return [];
    }

    async function secondsFromTime(timeObj, fallback) {
      var def = fallback === undefined ? 0 : fallback;
      if (timeObj === null || timeObj === undefined) return def;
      if (typeof timeObj === 'number' && Number.isFinite(timeObj)) return timeObj;
      try {
        var sec = await readValue(timeObj, 'seconds', null);
        if (typeof sec === 'number' && Number.isFinite(sec)) return sec;
        var ticks = await readValue(timeObj, 'ticks', null);
        if (ticks !== null && ticks !== undefined) {
          var n = Number(ticks);
          if (Number.isFinite(n)) return n / TICKS_PER_SECOND;
        }
      } catch (_err) {}
      return def;
    }

    async function makeTickTime(sec) {
      var s = Math.max(0, Number(sec) || 0);
      if (ppro && ppro.TickTime) {
        if (typeof ppro.TickTime.createWithSeconds === 'function') {
          return await Promise.resolve(ppro.TickTime.createWithSeconds(s));
        }
        if (typeof ppro.TickTime.createWithTicks === 'function') {
          return await Promise.resolve(ppro.TickTime.createWithTicks(String(Math.round(s * TICKS_PER_SECOND))));
        }
      }
      return { seconds: s, ticks: String(Math.round(s * TICKS_PER_SECOND)) };
    }

    async function runTransaction(project, label, buildActionsSync) {
      if (!project || typeof project.executeTransaction !== 'function') {
        throw new Error('Premiere project does not expose executeTransaction.');
      }
      var ok = false;
      var run = function () {
        ok = project.executeTransaction(function (compound) {
          var actions = buildActionsSync(compound);
          if (Array.isArray(actions)) {
            for (var i = 0; i < actions.length; i++) {
              if (actions[i]) compound.addAction(actions[i]);
            }
          }
        }, label || 'SmoothyEdit');
      };
      if (typeof project.lockedAccess === 'function') {
        await Promise.resolve(project.lockedAccess(run));
      } else {
        run();
      }
      if (ok) bumpRevision();
      return Boolean(ok);
    }

    async function getActiveProject(requireSequence) {
      if (!ppro || !ppro.Project) {
        return { error: 'Premiere Pro UXP API is unavailable.' };
      }
      var project = await Promise.resolve(ppro.Project.getActiveProject());
      if (!project) return { error: 'No Premiere Pro project is open.' };
      var sequence = await safeCall(project, 'getActiveSequence');
      if (requireSequence && !sequence) {
        return { project: project, error: 'Open a sequence in Premiere Pro first.' };
      }
      return { project: project, sequence: sequence || null };
    }

    async function getTrackCount(sequence, kind) {
      var method = kind === 'audio' ? 'getAudioTrackCount' : 'getVideoTrackCount';
      var count = await safeCall(sequence, method);
      if (typeof count === 'number') return count;
      var col = await readValue(sequence, kind === 'audio' ? 'audioTracks' : 'videoTracks', null);
      return normalizeCollection(col).length;
    }

    async function getTrack(sequence, kind, index) {
      var method = kind === 'audio' ? 'getAudioTrack' : 'getVideoTrack';
      var track = await safeCall(sequence, method, index);
      if (track) return track;
      var col = await readValue(sequence, kind === 'audio' ? 'audioTracks' : 'videoTracks', null);
      return normalizeCollection(col)[index] || null;
    }

    async function getTrackItems(track) {
      var mediaType = (ppro && ppro.Constants && ppro.Constants.TrackItemType && ppro.Constants.TrackItemType.CLIP) || 1;
      var items = await safeCall(track, 'getTrackItems', mediaType, false);
      if (!items) items = await safeCall(track, 'getTrackItems', 1, false);
      if (!items) items = await readValue(track, 'clips', null);
      return normalizeCollection(items);
    }

    async function getSequenceFps(sequence) {
      var settings = await safeCall(sequence, 'getSettings');
      var tb = await readValue(sequence, 'timebase', null);
      if (tb !== null && Number(tb) > 0) {
        return Number((TICKS_PER_SECOND / Number(tb)).toFixed(4));
      }
      var frameRate = (settings && (settings.videoFrameRate || await readValue(settings, 'videoFrameRate', null)))
        || await readValue(sequence, 'videoFrameRate', null);
      var sec = await secondsFromTime(frameRate, 0);
      if (sec > 0) return Number((1 / sec).toFixed(4));
      return 30;
    }

    async function getSequenceDimensions(sequence) {
      var frameSize = await safeCall(sequence, 'getFrameSize');
      if (frameSize) {
        var w = Number(frameSize.width || frameSize.horizontal || 0);
        var h = Number(frameSize.height || frameSize.vertical || 0);
        if (w > 0 && h > 0) return { width: w, height: h };
      }
      var settings = await safeCall(sequence, 'getSettings');
      if (settings) {
        var sw = Number(settings.videoFrameWidth || 0);
        var sh = Number(settings.videoFrameHeight || 0);
        if (sw > 0 && sh > 0) return { width: sw, height: sh };
      }
      return { width: 1920, height: 1080 };
    }

    async function readProjectItemMediaPath(projectItem) {
      if (!projectItem) return '';
      var p = await safeCall(projectItem, 'getMediaPath');
      if (p) return String(p);
      var clipItem = await safeCall(projectItem, 'castToClipProjectItem');
      if (clipItem) {
        p = await safeCall(clipItem, 'getMediaFilePath');
        if (p) return String(p);
      }
      p = await readValue(projectItem, 'mediaPath', '');
      return p ? String(p) : '';
    }

    async function readClipSummary(item, index, includeEffects) {
      var start = await secondsFromTime(await safeCall(item, 'getStartTime') || await readValue(item, 'start', null), 0);
      var end = await secondsFromTime(await safeCall(item, 'getEndTime') || await readValue(item, 'end', null), 0);
      var inPoint = await secondsFromTime(await safeCall(item, 'getInPoint') || await readValue(item, 'inPoint', null), 0);
      var outPoint = await secondsFromTime(await safeCall(item, 'getOutPoint') || await readValue(item, 'outPoint', null), Math.max(0, end - start));
      var name = String(await safeCall(item, 'getName') || await readValue(item, 'name', 'Clip ' + (index + 1)));
      var projectItem = await safeCall(item, 'getProjectItem') || await readValue(item, 'projectItem', null);
      var path = await readProjectItemMediaPath(projectItem);
      var nodeId = String(await readValue(item, 'nodeId', '') || await readValue(item, 'id', '') || '');
      var disabled = Boolean(await safeCall(item, 'isDisabled') || await readValue(item, 'disabled', false));
      var selected = Boolean(await safeCall(item, 'isSelected') || await readValue(item, 'selected', false));
      var speed = Number(await safeCall(item, 'getSpeed') || await readValue(item, 'speed', 1) || 1);
      var reversed = Boolean(await safeCall(item, 'isSpeedReversed') || speed < 0);
      var isAdjustmentLayer = Boolean(await safeCall(item, 'isAdjustmentLayer'));

      var out = {
        index: index,
        nodeId: nodeId || undefined,
        name: name,
        path: path,
        start: Number(start.toFixed(4)),
        end: Number(end.toFixed(4)),
        inPoint: Number(inPoint.toFixed(4)),
        outPoint: Number(outPoint.toFixed(4)),
        disabled: disabled,
        selected: selected,
        reversed: reversed,
        isAdjustmentLayer: isAdjustmentLayer || undefined
      };

      if (includeEffects) {
        out.effects = await readClipEffects(item);
      }
      return out;
    }

    async function getComponentChain(item) {
      return await safeCall(item, 'getComponentChain') || await readValue(item, 'components', null);
    }

    async function readChainComponents(chain) {
      if (!chain) return [];
      var count = await safeCall(chain, 'getComponentCount');
      if (typeof count === 'number') {
        var list = [];
        for (var i = 0; i < count; i++) {
          var comp = await safeCall(chain, 'getComponentAtIndex', i);
          if (comp) list.push(comp);
        }
        return list;
      }
      return normalizeCollection(chain);
    }

    async function readComponentParams(comp) {
      var count = await safeCall(comp, 'getParamCount');
      if (typeof count === 'number') {
        var list = [];
        for (var i = 0; i < count; i++) {
          var param = await safeCall(comp, 'getParam', i);
          if (param) list.push(param);
        }
        return list;
      }
      var props = await readValue(comp, 'properties', null);
      return normalizeCollection(props);
    }

    async function readClipEffects(item) {
      var chain = await getComponentChain(item);
      var comps = await readChainComponents(chain);
      var effects = [];
      for (var i = 0; i < comps.length; i++) {
        var comp = comps[i];
        var matchName = String(await safeCall(comp, 'getMatchName') || await readValue(comp, 'matchName', ''));
        var displayName = String(await safeCall(comp, 'getDisplayName') || await readValue(comp, 'displayName', matchName));
        var params = await readComponentParams(comp);
        var propSummary = [];
        for (var j = 0; j < params.length && j < 40; j++) {
          var p = params[j];
          var pname = String(await readValue(p, 'displayName', '') || await readValue(p, 'name', '') || ('Param ' + j));
          var val = await safeCall(p, 'getValueAtTime', await makeTickTime(0));
          if (val === null || val === undefined) val = await safeCall(p, 'getStartValue');
          propSummary.push({ name: pname, value: val });
        }
        effects.push({ matchName: matchName, displayName: displayName, properties: propSummary });
      }
      return effects;
    }

    async function buildSequenceInfo(sequence, includeEffects) {
      var dims = await getSequenceDimensions(sequence);
      var fps = await getSequenceFps(sequence);
      var duration = await secondsFromTime(await safeCall(sequence, 'getEndTime'), 0);
      var playhead = await secondsFromTime(await safeCall(sequence, 'getPlayerPosition'), 0);
      var seqName = String(await readValue(sequence, 'name', 'Active Sequence'));
      var seqId = String(await readValue(sequence, 'guid', '') || await readValue(sequence, 'sequenceID', '') || seqName);

      var videoTracks = [];
      var vCount = await getTrackCount(sequence, 'video');
      for (var v = 0; v < vCount; v++) {
        var vTrack = await getTrack(sequence, 'video', v);
        if (!vTrack) continue;
        var vItems = await getTrackItems(vTrack);
        var vClips = [];
        for (var vi = 0; vi < vItems.length; vi++) {
          vClips.push(await readClipSummary(vItems[vi], vi, includeEffects));
        }
        videoTracks.push({
          index: v,
          name: String(await readValue(vTrack, 'name', 'V' + (v + 1))),
          clips: vClips
        });
      }

      var audioTracks = [];
      var aCount = await getTrackCount(sequence, 'audio');
      for (var a = 0; a < aCount; a++) {
        var aTrack = await getTrack(sequence, 'audio', a);
        if (!aTrack) continue;
        var aItems = await getTrackItems(aTrack);
        var aClips = [];
        for (var ai = 0; ai < aItems.length; ai++) {
          aClips.push(await readClipSummary(aItems[ai], ai, includeEffects));
        }
        audioTracks.push({
          index: a,
          name: String(await readValue(aTrack, 'name', 'A' + (a + 1))),
          clips: aClips
        });
      }

      var markerCount = 0;
      try {
        var markersObj = ppro.Markers && typeof ppro.Markers.getMarkers === 'function'
          ? await Promise.resolve(ppro.Markers.getMarkers(sequence))
          : await safeCall(sequence, 'getMarkers');
        if (markersObj) {
          var markerList = await safeCall(markersObj, 'getMarkers') || markersObj;
          markerCount = normalizeCollection(markerList).length;
        }
      } catch (_mErr) {}

      return {
        hasSequence: true,
        bridge: 'uxp',
        bridgeVersion: BRIDGE_VERSION,
        multicamTimelineVersion: 7,
        timelineRevision: timelineRevision,
        name: seqName,
        id: seqId,
        duration: Number(duration.toFixed(4)),
        fps: fps,
        width: dims.width,
        height: dims.height,
        playhead: Number(playhead.toFixed(4)),
        markerCount: markerCount,
        videoTracks: videoTracks,
        audioTracks: audioTracks
      };
    }

    async function walkProjectItems(folder, binPath, out) {
      var children = await safeCall(folder, 'getItems') || await readValue(folder, 'children', null);
      var items = normalizeCollection(children);
      for (var i = 0; i < items.length; i++) {
        var item = items[i];
        var name = String(await readValue(item, 'name', '') || await safeCall(item, 'getName') || 'Item');
        var nodeId = String(await readValue(item, 'nodeId', '') || await readValue(item, 'id', '') || '');
        var folderCast = await safeCall(item, 'castToFolderItem');
        var itemType = await readValue(item, 'type', null);
        if (folderCast || itemType === 2) {
          var nextBin = binPath ? binPath + '/' + name : name;
          out.bins.push({ name: name, path: nextBin, nodeId: nodeId, ref: item });
          await walkProjectItems(folderCast || item, nextBin, out);
          continue;
        }
        var mediaPath = await readProjectItemMediaPath(item);
        var isAdj = Boolean(await safeCall(item, 'isAdjustmentLayer'));
        var offline = Boolean(await safeCall(item, 'isOffline'));
        out.items.push({
          name: name,
          nodeId: nodeId,
          bin: binPath || 'Root',
          path: mediaPath,
          isAdjustmentLayer: isAdj || undefined,
          offline: offline || undefined,
          ref: item
        });
      }
    }

    async function collectProjectTree(project) {
      var root = await safeCall(project, 'getRootItem');
      var tree = { bins: [], items: [] };
      if (root) {
        await walkProjectItems(root, '', tree);
      }
      var sequences = [];
      var seqList = normalizeCollection(await safeCall(project, 'getSequences'));
      for (var i = 0; i < seqList.length; i++) {
        var seq = seqList[i];
        sequences.push({
          name: String(await readValue(seq, 'name', 'Sequence ' + (i + 1))),
          id: String(await readValue(seq, 'guid', '') || await readValue(seq, 'sequenceID', '') || ''),
          ref: seq
        });
      }
      return { root: root, bins: tree.bins, items: tree.items, sequences: sequences };
    }

    async function findOrImportMediaItem(project, filePath, targetBin) {
      var tree = await collectProjectTree(project);
      var normalized = String(filePath || '');
      for (var i = 0; i < tree.items.length; i++) {
        if (tree.items[i].path && tree.items[i].path === normalized) {
          return tree.items[i].ref;
        }
      }
      var destBin = targetBin || tree.root;
      await safeCall(project, 'importFiles', [normalized], true, destBin, false);
      var refreshed = await collectProjectTree(project);
      for (var j = 0; j < refreshed.items.length; j++) {
        if (refreshed.items[j].path === normalized) return refreshed.items[j].ref;
      }
      return refreshed.items.length ? refreshed.items[refreshed.items.length - 1].ref : null;
    }

    async function cloneSequenceWithName(project, sequence, newName) {
      var cloned = null;
      if (typeof sequence.clone === 'function') {
        cloned = await Promise.resolve(sequence.clone());
      } else if (typeof project.cloneSequence === 'function') {
        cloned = await Promise.resolve(project.cloneSequence(sequence, newName));
      }
      if (!cloned) throw new Error('Sequence cloning is unavailable in this Premiere build.');
      if (newName && typeof cloned.setName === 'function') {
        await Promise.resolve(cloned.setName(newName));
      }
      if (typeof project.setActiveSequence === 'function') {
        await Promise.resolve(project.setActiveSequence(cloned));
      }
      bumpRevision();
      return cloned;
    }

    async function getEffectsCatalog() {
      var videoEffects = [];
      var audioEffects = [];
      var videoTransitions = [];
      var audioTransitions = [];
      try {
        if (ppro.VideoFilterFactory) {
          var vNames = await safeCall(ppro.VideoFilterFactory, 'getDisplayNames')
            || await safeCall(ppro.VideoFilterFactory, 'getMatchNames');
          videoEffects = normalizeCollection(vNames).map(String);
        }
      } catch (_e1) {}
      try {
        if (ppro.AudioFilterFactory) {
          var aNames = await safeCall(ppro.AudioFilterFactory, 'getDisplayNames')
            || await safeCall(ppro.AudioFilterFactory, 'getMatchNames');
          audioEffects = normalizeCollection(aNames).map(String);
        }
      } catch (_e2) {}
      try {
        if (ppro.TransitionFactory) {
          var vt = await safeCall(ppro.TransitionFactory, 'getVideoTransitionMatchNames')
            || await safeCall(ppro.TransitionFactory, 'getVideoTransitionDisplayNames');
          videoTransitions = normalizeCollection(vt).map(String);
          var at = await safeCall(ppro.TransitionFactory, 'getAudioTransitionMatchNames')
            || await safeCall(ppro.TransitionFactory, 'getAudioTransitionDisplayNames');
          audioTransitions = normalizeCollection(at).map(String);
        }
      } catch (_e3) {}
      return {
        videoEffects: videoEffects,
        audioEffects: audioEffects,
        videoTransitions: videoTransitions,
        audioTransitions: audioTransitions
      };
    }

    function matchCatalogName(list, wanted) {
      var q = String(wanted || '').trim().toLowerCase();
      if (!q || !list.length) return wanted;
      for (var i = 0; i < list.length; i++) {
        if (String(list[i]).toLowerCase() === q) return list[i];
      }
      for (var j = 0; j < list.length; j++) {
        if (String(list[j]).toLowerCase().indexOf(q) >= 0) return list[j];
      }
      return wanted;
    }

    async function resolveSelectedTrackItems(sequence, mediaKind) {
      var count = await getTrackCount(sequence, mediaKind);
      var out = [];
      for (var t = 0; t < count; t++) {
        var track = await getTrack(sequence, mediaKind, t);
        if (!track) continue;
        var items = await getTrackItems(track);
        for (var i = 0; i < items.length; i++) {
          var item = items[i];
          var selected = Boolean(await safeCall(item, 'isSelected') || await readValue(item, 'selected', false));
          if (selected) out.push({ trackIndex: t, clipIndex: i, track: track, item: item });
        }
      }
      return out;
    }

    async function resolveTargetTrackItems(sequence, targets, defaultMediaKind) {
      if (!Array.isArray(targets) || !targets.length) {
        return await resolveSelectedTrackItems(sequence, defaultMediaKind || 'video');
      }
      var resolved = [];
      for (var k = 0; k < targets.length; k++) {
        var target = targets[k] || {};
        var kind = target.trackType === 'audio' ? 'audio' : (target.trackType === 'video' ? 'video' : (defaultMediaKind || 'video'));
        var trackIndex = Number(target.trackIndex || 0);
        var track = await getTrack(sequence, kind, trackIndex);
        if (!track) continue;
        var items = await getTrackItems(track);
        if (typeof target.clipIndex === 'number' && items[target.clipIndex]) {
          resolved.push({ trackIndex: trackIndex, clipIndex: target.clipIndex, track: track, item: items[target.clipIndex] });
          continue;
        }
        for (var i = 0; i < items.length; i++) {
          var item = items[i];
          var nodeId = String(await readValue(item, 'nodeId', '') || await readValue(item, 'id', '') || '');
          if (target.nodeId && nodeId === String(target.nodeId)) {
            resolved.push({ trackIndex: trackIndex, clipIndex: i, track: track, item: item });
            continue;
          }
          if (typeof target.atTime === 'number') {
            var s = await secondsFromTime(await safeCall(item, 'getStartTime') || await readValue(item, 'start', null), 0);
            var e = await secondsFromTime(await safeCall(item, 'getEndTime') || await readValue(item, 'end', null), 0);
            if (target.atTime >= s - 0.01 && target.atTime <= e + 0.01) {
              resolved.push({ trackIndex: trackIndex, clipIndex: i, track: track, item: item });
            }
          }
        }
      }
      return resolved;
    }

    function normalizeValueForParam(paramName, rawValue, seqDims) {
      var lname = String(paramName || '').toLowerCase();
      if (Array.isArray(rawValue) && rawValue.length >= 2 && ppro && ppro.PointF) {
        var x = Number(rawValue[0]);
        var y = Number(rawValue[1]);
        if (lname.indexOf('position') >= 0 || lname.indexOf('anchor') >= 0) {
          if (x > 2 || y > 2) {
            x = x / (seqDims.width || 1920);
            y = y / (seqDims.height || 1080);
          }
        }
        return new ppro.PointF(x, y);
      }
      if (Array.isArray(rawValue) && rawValue.length >= 3 && ppro && ppro.Color && lname.indexOf('color') >= 0) {
        return new ppro.Color(Number(rawValue[0]) || 0, Number(rawValue[1]) || 0, Number(rawValue[2]) || 0, rawValue.length >= 4 ? Number(rawValue[3]) : 255);
      }
      return rawValue;
    }

    async function setComponentProperties(project, sequence, item, componentMatchOrDisplay, properties) {
      if (!Array.isArray(properties) || !properties.length) return 0;
      var seqDims = await getSequenceDimensions(sequence);
      var chain = await getComponentChain(item);
      var comps = await readChainComponents(chain);
      var wanted = String(componentMatchOrDisplay || '').toLowerCase();
      var targetComp = null;
      for (var i = 0; i < comps.length; i++) {
        var mn = String(await safeCall(comps[i], 'getMatchName') || await readValue(comps[i], 'matchName', '')).toLowerCase();
        var dn = String(await safeCall(comps[i], 'getDisplayName') || await readValue(comps[i], 'displayName', '')).toLowerCase();
        if (mn === wanted || dn === wanted || mn.indexOf(wanted) >= 0 || dn.indexOf(wanted) >= 0) {
          targetComp = comps[i];
          break;
        }
      }
      if (!targetComp) return 0;
      var params = await readComponentParams(targetComp);
      var prepared = [];
      for (var p = 0; p < properties.length; p++) {
        var spec = properties[p];
        var specName = String(spec.name || '').toLowerCase();
        var matchedParam = null;
        for (var j = 0; j < params.length; j++) {
          var pn = String(await readValue(params[j], 'displayName', '') || await readValue(params[j], 'name', '')).toLowerCase();
          if (pn === specName || pn.indexOf(specName) >= 0) {
            matchedParam = params[j];
            break;
          }
        }
        if (!matchedParam) continue;
        if (Array.isArray(spec.keyframes) && spec.keyframes.length > 0) {
          var kfs = [];
          for (var ki = 0; ki < spec.keyframes.length; ki++) {
            var kf = spec.keyframes[ki];
            var tick = await makeTickTime(Number(kf.timeSec !== undefined ? kf.timeSec : (Number(kf.time || 0) / TICKS_PER_SECOND)));
            var valObj = normalizeValueForParam(spec.name, kf.value, seqDims);
            kfs.push({ tick: tick, value: valObj });
          }
          prepared.push({ param: matchedParam, keyframes: kfs });
        } else if (spec.value !== undefined) {
          prepared.push({ param: matchedParam, value: normalizeValueForParam(spec.name, spec.value, seqDims) });
        }
      }
      if (!prepared.length) return 0;
      var applied = 0;
      await runTransaction(project, 'SmoothyEdit · Set effect parameters', function () {
        var actions = [];
        for (var i = 0; i < prepared.length; i++) {
          var entry = prepared[i];
          if (entry.keyframes) {
            if (typeof entry.param.createSetTimeVaryingAction === 'function') {
              actions.push(entry.param.createSetTimeVaryingAction(true));
            }
            for (var k = 0; k < entry.keyframes.length; k++) {
              var kfSpec = entry.keyframes[k];
              if (typeof entry.param.createKeyframe === 'function' && typeof entry.param.createAddKeyframeAction === 'function') {
                var kfObj = entry.param.createKeyframe(kfSpec.value);
                if (kfObj && kfObj.position !== undefined) kfObj.position = kfSpec.tick;
                actions.push(entry.param.createAddKeyframeAction(kfObj));
                applied++;
              }
            }
          } else if (typeof entry.param.createKeyframe === 'function' && typeof entry.param.createSetValueAction === 'function') {
            var staticKf = entry.param.createKeyframe(entry.value);
            actions.push(entry.param.createSetValueAction(staticKf, true));
            applied++;
          } else if (typeof entry.param.createSetValueAction === 'function') {
            actions.push(entry.param.createSetValueAction(entry.value, true));
            applied++;
          }
        }
        return actions;
      });
      return applied;
    }

    async function appendEffectToItem(project, item, mediaKind, effectName) {
      var chain = await getComponentChain(item);
      if (!chain || typeof chain.createAppendComponentAction !== 'function') {
        throw new Error('Clip component chain is unavailable in this Premiere build.');
      }
      var catalog = await getEffectsCatalog();
      var resolvedName = mediaKind === 'audio'
        ? matchCatalogName(catalog.audioEffects, effectName)
        : matchCatalogName(catalog.videoEffects, effectName);
      var component = mediaKind === 'audio'
        ? await safeCall(ppro.AudioFilterFactory, 'createComponentByDisplayName', resolvedName, item)
        : (await safeCall(ppro.VideoFilterFactory, 'createComponent', resolvedName)
          || await safeCall(ppro.VideoFilterFactory, 'createComponentByMatchName', resolvedName));
      if (!component) throw new Error('Effect "' + effectName + '" could not be created.');
      var ok = await runTransaction(project, 'SmoothyEdit · Add ' + effectName, function () {
        return [chain.createAppendComponentAction(component)];
      });
      if (!ok) throw new Error('Premiere rejected adding effect "' + effectName + '".');
      return resolvedName;
    }

    async function findAdjustmentLayerItem(project, sequence) {
      if (sequence) {
        var vCount = await getTrackCount(sequence, 'video');
        for (var v = vCount - 1; v >= 0; v--) {
          var track = await getTrack(sequence, 'video', v);
          if (!track) continue;
          var items = await getTrackItems(track);
          for (var i = 0; i < items.length; i++) {
            var isAdj = Boolean(await safeCall(items[i], 'isAdjustmentLayer'));
            if (isAdj) {
              var pItem = await safeCall(items[i], 'getProjectItem') || await readValue(items[i], 'projectItem', null);
              if (pItem) return pItem;
            }
          }
        }
      }
      var tree = await collectProjectTree(project);
      for (var k = 0; k < tree.items.length; k++) {
        var entry = tree.items[k];
        if (entry.isAdjustmentLayer || /adjustment\s*layer/i.test(entry.name)) {
          return entry.ref;
        }
      }
      return null;
    }

    function mergeRanges(ranges) {
      var list = [];
      for (var i = 0; i < (ranges || []).length; i++) {
        var r = ranges[i];
        var s = Math.max(0, Number(r.start !== undefined ? r.start : r.startSec));
        var e = Number(r.end !== undefined ? r.end : r.endSec);
        if (Number.isFinite(s) && Number.isFinite(e) && e > s) {
          list.push({ start: s, end: e });
        }
      }
      list.sort(function (a, b) { return a.start - b.start; });
      var merged = [];
      for (var j = 0; j < list.length; j++) {
        var cur = list[j];
        var prev = merged[merged.length - 1];
        if (prev && cur.start <= prev.end + 0.0005) {
          prev.end = Math.max(prev.end, cur.end);
        } else {
          merged.push({ start: cur.start, end: cur.end });
        }
      }
      return merged;
    }

    async function cutInPlace(project, sequence, params) {
      var editor = await safeCall(ppro.SequenceEditor, 'getEditor', sequence) || await safeCall(sequence, 'getEditor');
      if (!editor) throw new Error('SequenceEditor is unavailable in this Premiere build.');
      var fps = await getSequenceFps(sequence);
      var snapFrame = function (sec) {
        return Math.round(Math.max(0, Number(sec) || 0) * fps) / fps;
      };

      // Mode B: keepRanges on a single continuous master ProjectItem (preserves full source handles)
      if (Array.isArray(params.keepRanges) && params.keepRanges.length > 0) {
        var masterItem = null;
        if (params.path) masterItem = await findOrImportMediaItem(project, params.path);
        else if (params.itemId) {
          var tree = await collectProjectTree(project);
          for (var ti = 0; ti < tree.items.length; ti++) {
            if (tree.items[ti].nodeId === String(params.itemId)) { masterItem = tree.items[ti].ref; break; }
          }
        }
        if (!masterItem) throw new Error('Provide path or itemId for keepRanges.');
        var vTrackIdx = Number.isFinite(Number(params.videoTrack)) ? Number(params.videoTrack) : 0;
        var aTrackIdx = Number.isFinite(Number(params.audioTrack)) ? Number(params.audioTrack) : 0;
        var cursor = Number(params.startAt) || 0;
        var placed = [];
        for (var ki = 0; ki < params.keepRanges.length; ki++) {
          var seg = params.keepRanges[ki];
          var srcIn = snapFrame(seg.srcIn !== undefined ? seg.srcIn : seg.in);
          var srcOut = snapFrame(seg.srcOut !== undefined ? seg.srcOut : seg.out);
          var dur = srcOut - srcIn;
          if (dur <= 0) continue;
          var placeTick = await makeTickTime(cursor);
          var inTick = await makeTickTime(srcIn);
          var outTick = await makeTickTime(srcOut);
          var clipItem = await safeCall(masterItem, 'castToClipProjectItem');
          if (clipItem && typeof clipItem.createSetInOutPointsAction === 'function') {
            await runTransaction(project, 'SmoothyEdit · Set master range', function () {
              return [clipItem.createSetInOutPointsAction(inTick, outTick)];
            });
          } else if (typeof masterItem.setInPoint === 'function' && typeof masterItem.setOutPoint === 'function') {
            await safeCall(masterItem, 'setInPoint', inTick, 4);
            await safeCall(masterItem, 'setOutPoint', outTick, 4);
          }
          var insertOk = await runTransaction(project, 'SmoothyEdit · Place cut segment ' + (ki + 1), function () {
            var act = typeof editor.createOverwriteItemAction === 'function'
              ? editor.createOverwriteItemAction(masterItem, placeTick, vTrackIdx, aTrackIdx)
              : editor.createInsertProjectItemAction(masterItem, placeTick, vTrackIdx, aTrackIdx, false);
            return [act];
          });
          if (!insertOk) throw new Error('Premiere rejected placing keepRange segment ' + (ki + 1));
          placed.push({
            index: ki,
            name: seg.name || ('Cut ' + (ki + 1)),
            start: Number(cursor.toFixed(4)),
            end: Number((cursor + dur).toFixed(4)),
            srcIn: srcIn,
            srcOut: srcOut,
            jCutSec: Number(seg.jCutSec || 0),
            lCutSec: Number(seg.lCutSec || 0)
          });
          cursor += dur;
        }
        return { mode: 'keepRanges', placedCount: placed.length, duration: Number(cursor.toFixed(4)), clips: placed };
      }

      // Mode C: razorAt timestamps only
      var vCount = await getTrackCount(sequence, 'video');
      var aCount = await getTrackCount(sequence, 'audio');
      var vIndices = Array.isArray(params.videoTracks) ? params.videoTracks : [];
      if (!vIndices.length) for (var vi = 0; vi < vCount; vi++) vIndices.push(vi);
      var aIndices = Array.isArray(params.audioTracks) ? params.audioTracks : [];
      if (!aIndices.length) for (var ai = 0; ai < aCount; ai++) aIndices.push(ai);

      if (Array.isArray(params.razorAt) && params.razorAt.length > 0 && (!params.removeRanges || !params.removeRanges.length)) {
        var cutTicks = [];
        var uniqueTimes = Array.from(new Set(params.razorAt.map(snapFrame))).sort(function (a, b) { return b - a; });
        for (var rt = 0; rt < uniqueTimes.length; rt++) cutTicks.push(await makeTickTime(uniqueTimes[rt]));
        var razorMethod = typeof editor.createAddEditAction === 'function' ? 'createAddEditAction' : 'createInsertEditAction';
        var razored = await runTransaction(project, 'SmoothyEdit · Razor cuts', function () {
          var actions = [];
          for (var i = 0; i < cutTicks.length; i++) actions.push(editor[razorMethod](cutTicks[i], vIndices, aIndices));
          return actions;
        });
        if (!razored) throw new Error('Premiere rejected razor transaction.');
        return { mode: 'razorAt', cuts: uniqueTimes.length };
      }

      // Mode A: removeRanges descending (ripple | lift | disable)
      var removeMode = params.mode === 'lift' || params.mode === 'disable' ? params.mode : 'ripple';
      var ranges = mergeRanges(params.removeRanges || params.segments || []);
      if (!ranges.length) throw new Error('Provide removeRanges, keepRanges, or razorAt.');

      var backupName = null;
      if (params.backup !== false) {
        var origName = String(await readValue(sequence, 'name', 'Sequence'));
        var cloned = await cloneSequenceWithName(project, sequence, origName + ' · Before Cut');
        backupName = origName;
        sequence = cloned;
        editor = await safeCall(ppro.SequenceEditor, 'getEditor', sequence) || await safeCall(sequence, 'getEditor');
      }

      // Sort descending so earlier timeline coordinates never drift when rippling!
      var descending = ranges.slice().sort(function (a, b) { return b.start - a.start; });
      var razorName = typeof editor.createAddEditAction === 'function' ? 'createAddEditAction' : 'createInsertEditAction';
      var cutTimesDesc = [];
      for (var d = 0; d < descending.length; d++) {
        cutTimesDesc.push(snapFrame(descending[d].end));
        cutTimesDesc.push(snapFrame(descending[d].start));
      }
      var tickList = [];
      for (var tIdx = 0; tIdx < cutTimesDesc.length; tIdx++) {
        tickList.push(await makeTickTime(cutTimesDesc[tIdx]));
      }
      var razorOk = await runTransaction(project, 'SmoothyEdit · Razor segments', function () {
        var actions = [];
        for (var i = 0; i < tickList.length; i++) {
          actions.push(editor[razorName](tickList[i], vIndices, aIndices));
        }
        return actions;
      });
      if (!razorOk) throw new Error('Premiere rejected razor step during cut_in_place.');

      var removedCount = 0;
      for (var rIdx = 0; rIdx < descending.length; rIdx++) {
        var spanStart = snapFrame(descending[rIdx].start);
        var spanEnd = snapFrame(descending[rIdx].end);
        var spanItems = [];
        for (var vt = 0; vt < vIndices.length; vt++) {
          var vTr = await getTrack(sequence, 'video', vIndices[vt]);
          if (!vTr) continue;
          var vClips = await getTrackItems(vTr);
          for (var vc = 0; vc < vClips.length; vc++) {
            var vs = await secondsFromTime(await safeCall(vClips[vc], 'getStartTime') || await readValue(vClips[vc], 'start', null), 0);
            var ve = await secondsFromTime(await safeCall(vClips[vc], 'getEndTime') || await readValue(vClips[vc], 'end', null), 0);
            var vmid = (vs + ve) / 2;
            if (vmid >= spanStart - 0.001 && vmid <= spanEnd + 0.001) spanItems.push(vClips[vc]);
          }
        }
        for (var at = 0; at < aIndices.length; at++) {
          var aTr = await getTrack(sequence, 'audio', aIndices[at]);
          if (!aTr) continue;
          var aClips = await getTrackItems(aTr);
          for (var ac = 0; ac < aClips.length; ac++) {
            var as = await secondsFromTime(await safeCall(aClips[ac], 'getStartTime') || await readValue(aClips[ac], 'start', null), 0);
            var ae = await secondsFromTime(await safeCall(aClips[ac], 'getEndTime') || await readValue(aClips[ac], 'end', null), 0);
            var amid = (as + ae) / 2;
            if (amid >= spanStart - 0.001 && amid <= spanEnd + 0.001) spanItems.push(aClips[ac]);
          }
        }
        if (!spanItems.length) continue;

        if (removeMode === 'disable') {
          await runTransaction(project, 'SmoothyEdit · Disable cut range', function () {
            var actions = [];
            for (var s = 0; s < spanItems.length; s++) {
              if (typeof spanItems[s].createSetDisabledAction === 'function') {
                actions.push(spanItems[s].createSetDisabledAction(true));
              }
            }
            return actions;
          });
          removedCount += spanItems.length;
        } else if (typeof editor.createRemoveItemsAction === 'function') {
          var selection = await safeCall(sequence, 'getSelection');
          var ripple = removeMode === 'ripple';
          var mediaType = (ppro.Constants && ppro.Constants.MediaType && ppro.Constants.MediaType.ANY) || 0;
          await runTransaction(project, 'SmoothyEdit · Remove cut range', function () {
            if (selection && typeof selection.addItem === 'function') {
              for (var s = 0; s < spanItems.length; s++) selection.addItem(spanItems[s], true);
              return [editor.createRemoveItemsAction(selection, ripple, mediaType, ripple)];
            }
            return [editor.createRemoveItemsAction(spanItems, ripple, mediaType, ripple)];
          });
          removedCount += spanItems.length;
        }
      }

      return {
        mode: removeMode,
        rangesProcessed: descending.length,
        itemsAffected: removedCount,
        backupSequenceName: backupName
      };
    }

    async function applyTransitions(project, sequence, params) {
      var transitionName = String(params.transition || 'Cross Dissolve');
      var isAudio = params.trackType === 'audio';
      var durationSec = Number(params.durationSec) > 0 ? Number(params.durationSec) : (isAudio ? 0.08 : 0.35);
      var edge = params.edge === 'start' || params.edge === 'both' ? params.edge : 'end';
      var targets = await resolveTargetTrackItems(sequence, params.targets, isAudio ? 'audio' : 'video');

      if (!targets.length && params.range) {
        var rTrackIdx = Number(params.range.trackIndex || 0);
        var tr = await getTrack(sequence, isAudio ? 'audio' : 'video', rTrackIdx);
        if (tr) {
          var clips = await getTrackItems(tr);
          var fromSec = Number(params.range.from) || 0;
          var toSec = params.range.to !== undefined ? Number(params.range.to) : Infinity;
          for (var i = 0; i < clips.length; i++) {
            var s = await secondsFromTime(await safeCall(clips[i], 'getStartTime') || await readValue(clips[i], 'start', null), 0);
            var e = await secondsFromTime(await safeCall(clips[i], 'getEndTime') || await readValue(clips[i], 'end', null), 0);
            if (e >= fromSec && s <= toSec) {
              targets.push({ trackIndex: rTrackIdx, clipIndex: i, track: tr, item: clips[i] });
            }
          }
        }
      }
      if (!targets.length) throw new Error('No clips selected or matched for transitions.');

      var catalog = await getEffectsCatalog();
      var resolvedName = isAudio
        ? matchCatalogName(catalog.audioTransitions, transitionName)
        : matchCatalogName(catalog.videoTransitions, transitionName);
      var durTick = await makeTickTime(durationSec);
      var transitionObj = isAudio
        ? await safeCall(ppro.TransitionFactory, 'createAudioTransition', resolvedName)
        : await safeCall(ppro.TransitionFactory, 'createVideoTransition', resolvedName);
      if (!transitionObj) throw new Error('Transition "' + transitionName + '" could not be created.');

      var applied = 0;
      await runTransaction(project, 'SmoothyEdit · Add ' + resolvedName, function () {
        var actions = [];
        var edges = edge === 'both' ? [false, true] : [edge === 'start' ? false : true];
        for (var i = 0; i < targets.length; i++) {
          var clip = targets[i].item;
          for (var eIdx = 0; eIdx < edges.length; eIdx++) {
            var atEnd = edges[eIdx];
            var opts = ppro.AddTransitionOptions ? new ppro.AddTransitionOptions() : {};
            opts.setDuration = durTick;
            opts.duration = durTick;
            opts.isStart = !atEnd;
            opts.applyToStart = !atEnd;
            var act = isAudio
              ? (typeof clip.createAddAudioTransitionAction === 'function' ? clip.createAddAudioTransitionAction(transitionObj, opts) : null)
              : (typeof clip.createAddVideoTransitionAction === 'function' ? clip.createAddVideoTransitionAction(transitionObj, opts) : null);
            if (act) {
              actions.push(act);
              applied++;
            }
          }
        }
        return actions;
      });
      return { transition: resolvedName, applied: applied, targets: targets.length };
    }

    async function applyAdjustmentLayers(project, sequence, params) {
      var adjItem = await findAdjustmentLayerItem(project, sequence);
      if (!adjItem) {
        var err = new Error('No Adjustment Layer exists in this Premiere project yet. Create one once (Project panel → New Item → Adjustment Layer) so Smoothy can place and reuse it.');
        err.code = 'NO_ADJUSTMENT_LAYER';
        throw err;
      }
      var editor = await safeCall(ppro.SequenceEditor, 'getEditor', sequence) || await safeCall(sequence, 'getEditor');
      if (!editor) throw new Error('SequenceEditor is unavailable.');

      var spans = Array.isArray(params.spans) && params.spans.length
        ? params.spans
        : [{
            start: Number(params.start) || 0,
            end: Number(params.end) || ((Number(params.start) || 0) + (Number(params.duration) || 5)),
            name: params.name,
            trackIndex: params.trackIndex,
            transform: params.transform,
            effects: params.effects
          }];

      var vCount = await getTrackCount(sequence, 'video');
      var placedResults = [];
      for (var i = 0; i < spans.length; i++) {
        var span = spans[i];
        var startSec = Math.max(0, Number(span.start) || 0);
        var endSec = Math.max(startSec + 0.04, Number(span.end) || (startSec + 5));
        var targetTrack = Number.isFinite(Number(span.trackIndex)) ? Number(span.trackIndex) : Math.max(1, vCount - 1);
        var startTick = await makeTickTime(startSec);
        var endTick = await makeTickTime(endSec);

        var ok = await runTransaction(project, 'SmoothyEdit · Add Adjustment Layer', function () {
          return [editor.createOverwriteItemAction(adjItem, startTick, targetTrack, -1)];
        });
        if (!ok) throw new Error('Could not place Adjustment Layer on V' + (targetTrack + 1));

        var track = await getTrack(sequence, 'video', targetTrack);
        var items = track ? await getTrackItems(track) : [];
        var placedItem = null;
        for (var ci = items.length - 1; ci >= 0; ci--) {
          var cs = await secondsFromTime(await safeCall(items[ci], 'getStartTime') || await readValue(items[ci], 'start', null), 0);
          if (Math.abs(cs - startSec) < 0.05) { placedItem = items[ci]; break; }
        }
        if (placedItem) {
          if (typeof placedItem.createSetEndAction === 'function') {
            await runTransaction(project, 'SmoothyEdit · Trim Adjustment Layer', function () {
              return [placedItem.createSetEndAction(endTick)];
            });
          }
          var tSpec = span.transform || params.transform;
          if (tSpec) {
            await appendEffectToItem(project, placedItem, 'video', 'AE.ADBE Geometry2');
            var props = [];
            if (tSpec.scale !== undefined) props.push({ name: 'Scale', value: Number(tSpec.scale) });
            if (tSpec.position !== undefined) props.push({ name: 'Position', value: tSpec.position });
            if (tSpec.anchor !== undefined) props.push({ name: 'Anchor Point', value: tSpec.anchor });
            if (tSpec.rotation !== undefined) props.push({ name: 'Rotation', value: Number(tSpec.rotation) });
            if (tSpec.opacity !== undefined) props.push({ name: 'Opacity', value: Number(tSpec.opacity) });
            if (tSpec.shutterAngle !== undefined) {
              props.push({ name: 'Use Composition\'s Shutter Angle', value: false });
              props.push({ name: 'Shutter Angle', value: Number(tSpec.shutterAngle) });
            }
            if (Array.isArray(tSpec.keyframes) && tSpec.keyframes.length) {
              for (var kf = 0; kf < tSpec.keyframes.length; kf++) props.push(tSpec.keyframes[kf]);
            }
            await setComponentProperties(project, sequence, placedItem, 'AE.ADBE Geometry2', props);
          }
          var effList = span.effects || params.effects || [];
          for (var ei = 0; ei < effList.length; ei++) {
            var eff = effList[ei];
            var addedName = await appendEffectToItem(project, placedItem, 'video', eff.matchName || eff.name || eff.displayName);
            if (Array.isArray(eff.properties) && eff.properties.length) {
              await setComponentProperties(project, sequence, placedItem, addedName, eff.properties);
            }
          }
        }
        placedResults.push({ track: 'V' + (targetTrack + 1), start: startSec, end: endSec, name: span.name || 'Adjustment Layer' });
      }
      return { placed: placedResults.length, layers: placedResults };
    }

    async function applyAudioDucking(project, sequence, params) {
      var musicTrackIdx = Number.isFinite(Number(params.musicTrack)) ? Number(params.musicTrack) : 1;
      var dialogueTrackIdx = Number.isFinite(Number(params.dialogueTrack)) ? Number(params.dialogueTrack) : 0;
      var baseDb = Number.isFinite(Number(params.baseDb)) ? Number(params.baseDb) : -14;
      var duckDb = Number.isFinite(Number(params.duckDb)) ? Number(params.duckDb) : -26;
      var fadeSec = Number(params.fadeSec) > 0 ? Number(params.fadeSec) : 0.35;

      var windows = Array.isArray(params.windows) ? params.windows : [];
      if (!windows.length) {
        var dTrack = await getTrack(sequence, 'audio', dialogueTrackIdx);
        var dItems = dTrack ? await getTrackItems(dTrack) : [];
        for (var i = 0; i < dItems.length; i++) {
          var ds = await secondsFromTime(await safeCall(dItems[i], 'getStartTime') || await readValue(dItems[i], 'start', null), 0);
          var de = await secondsFromTime(await safeCall(dItems[i], 'getEndTime') || await readValue(dItems[i], 'end', null), 0);
          if (de > ds) windows.push({ from: ds, to: de });
        }
      }
      var merged = mergeRanges(windows.map(function (w) { return { start: w.from, end: w.to }; }));
      var mTrack = await getTrack(sequence, 'audio', musicTrackIdx);
      if (!mTrack) throw new Error('Music track A' + (musicTrackIdx + 1) + ' was not found.');
      var mItems = await getTrackItems(mTrack);
      if (!mItems.length) throw new Error('No clips found on music track A' + (musicTrackIdx + 1) + '.');

      var totalKeyframes = 0;
      for (var mi = 0; mi < mItems.length; mi++) {
        var clip = mItems[mi];
        var ms = await secondsFromTime(await safeCall(clip, 'getStartTime') || await readValue(clip, 'start', null), 0);
        var me = await secondsFromTime(await safeCall(clip, 'getEndTime') || await readValue(clip, 'end', null), 0);
        var kfs = [];
        for (var wi = 0; wi < merged.length; wi++) {
          var w = merged[wi];
          if (w.end < ms || w.start > me) continue;
          var enter = Math.max(ms, w.start - fadeSec);
          var holdIn = Math.max(ms, w.start);
          var holdOut = Math.min(me, w.end);
          var exit = Math.min(me, w.end + fadeSec);
          kfs.push({ timeSec: enter, value: baseDb });
          kfs.push({ timeSec: holdIn, value: duckDb });
          kfs.push({ timeSec: holdOut, value: duckDb });
          kfs.push({ timeSec: exit, value: baseDb });
        }
        if (kfs.length) {
          totalKeyframes += await setComponentProperties(project, sequence, clip, 'AE.ADBE Volume', [{ name: 'Level', keyframes: kfs }]);
        }
      }
      return { musicTrack: 'A' + (musicTrackIdx + 1), speechWindows: merged.length, keyframesWritten: totalKeyframes, baseDb: baseDb, duckDb: duckDb };
    }

    async function handlePremiereCommand(command, params) {
      var p = params || {};
      if (command === 'status') {
        var st = await getActiveProject(false);
        return {
          bridge: 'uxp',
          bridgeVersion: BRIDGE_VERSION,
          hasProject: Boolean(st.project),
          projectName: st.project ? String(await readValue(st.project, 'name', 'Project')) : null,
          projectPath: st.project ? String(await readValue(st.project, 'path', '')) : null,
          hasSequence: Boolean(st.sequence),
          sequenceName: st.sequence ? String(await readValue(st.sequence, 'name', '')) : null,
          sequenceId: st.sequence ? String(await readValue(st.sequence, 'guid', '') || await readValue(st.sequence, 'sequenceID', '')) : null
        };
      }

      if (command === 'effects_list') {
        return await getEffectsCatalog();
      }

      if (command === 'project_inspect') {
        var pr = await getActiveProject(false);
        if (pr.error) throw new Error(pr.error);
        var tree = await collectProjectTree(pr.project);
        return {
          name: String(await readValue(pr.project, 'name', 'Project')),
          path: String(await readValue(pr.project, 'path', '')),
          bins: tree.bins.map(function (b) { return { name: b.name, path: b.path, nodeId: b.nodeId }; }),
          items: tree.items.map(function (it) {
            return { name: it.name, nodeId: it.nodeId, bin: it.bin, path: it.path, isAdjustmentLayer: it.isAdjustmentLayer, offline: it.offline };
          }),
          sequences: tree.sequences.map(function (s) { return { name: s.name, id: s.id }; })
        };
      }

      if (command === 'project_organize') {
        var po = await getActiveProject(false);
        if (po.error) throw new Error(po.error);
        var root = await safeCall(po.project, 'getRootItem');
        var createdBins = [];
        if (Array.isArray(p.createBins) && root) {
          for (var bi = 0; bi < p.createBins.length; bi++) {
            var binName = String(p.createBins[bi] || '').trim();
            if (!binName) continue;
            if (typeof root.createBinAction === 'function') {
              await runTransaction(po.project, 'SmoothyEdit · Create bin ' + binName, function () {
                return [root.createBinAction(binName, true)];
              });
            } else if (typeof root.createBin === 'function') {
              await safeCall(root, 'createBin', binName);
            }
            createdBins.push(binName);
          }
        }
        var importedPaths = [];
        if (p.importFiles && Array.isArray(p.importFiles.paths) && p.importFiles.paths.length) {
          var existingTree = await collectProjectTree(po.project);
          var existingSet = {};
          for (var ei = 0; ei < existingTree.items.length; ei++) {
            if (existingTree.items[ei].path) existingSet[existingTree.items[ei].path] = true;
          }
          var toImport = p.importFiles.paths.filter(function (fp) {
            return p.importFiles.allowDuplicate ? true : !existingSet[String(fp)];
          });
          if (toImport.length) {
            await safeCall(po.project, 'importFiles', toImport, true, root, false);
            importedPaths = toImport;
          }
        }
        return { createdBins: createdBins, imported: importedPaths };
      }

      var ctx = await getActiveProject(true);
      if (ctx.error) throw new Error(ctx.error);
      var project = ctx.project;
      var sequence = ctx.sequence;

      if (command === 'sequence_inspect') {
        return await buildSequenceInfo(sequence, Boolean(p.includeEffects));
      }

      if (command === 'sequence_duplicate') {
        var curName = String(await readValue(sequence, 'name', 'Sequence'));
        var targetName = String(p.name || (curName + ' · Edit'));
        var dup = await cloneSequenceWithName(project, sequence, targetName);
        return {
          name: String(await readValue(dup, 'name', targetName)),
          id: String(await readValue(dup, 'guid', '') || await readValue(dup, 'sequenceID', '')),
          sourceSequence: curName
        };
      }

      if (command === 'sequence_open') {
        var sTree = await collectProjectTree(project);
        var wanted = String(p.id || p.name || '').toLowerCase();
        var matchSeq = sTree.sequences.find(function (s) {
          return s.id.toLowerCase() === wanted || s.name.toLowerCase() === wanted;
        });
        if (!matchSeq) throw new Error('Sequence not found: ' + (p.name || p.id));
        await safeCall(project, 'setActiveSequence', matchSeq.ref);
        return { name: matchSeq.name, id: matchSeq.id };
      }

      if (command === 'place_master') {
        var master = await findOrImportMediaItem(project, p.path);
        if (!master) throw new Error('Could not find or import media: ' + p.path);
        var ed = await safeCall(ppro.SequenceEditor, 'getEditor', sequence) || await safeCall(sequence, 'getEditor');
        var tickAt = await makeTickTime(Number(p.at) || 0);
        var vt = Number.isFinite(Number(p.videoTrack)) ? Number(p.videoTrack) : 0;
        var at = Number.isFinite(Number(p.audioTrack)) ? Number(p.audioTrack) : 0;
        var placedOk = await runTransaction(project, 'SmoothyEdit · Place master clip', function () {
          var act = typeof ed.createOverwriteItemAction === 'function'
            ? ed.createOverwriteItemAction(master, tickAt, vt, at)
            : ed.createInsertProjectItemAction(master, tickAt, vt, at, false);
          return [act];
        });
        if (!placedOk) throw new Error('Premiere rejected placing master clip.');
        return { placed: true, path: p.path, at: Number(p.at) || 0, videoTrack: vt, audioTrack: at };
      }

      if (command === 'cut_in_place') {
        return await cutInPlace(project, sequence, p);
      }

      if (command === 'trim_roll') {
        var edits = Array.isArray(p.edits) ? p.edits : [];
        if (!edits.length) throw new Error('Provide edits[] for trim_roll.');
        var adjusted = 0;
        for (var ti = 0; ti < edits.length; ti++) {
          var edSpec = edits[ti];
          var resolved = await resolveTargetTrackItems(sequence, [edSpec], edSpec.trackType || 'video');
          for (var ri = 0; ri < resolved.length; ri++) {
            var item = resolved[ri].item;
            var curStart = await secondsFromTime(await safeCall(item, 'getStartTime') || await readValue(item, 'start', null), 0);
            var curEnd = await secondsFromTime(await safeCall(item, 'getEndTime') || await readValue(item, 'end', null), 0);
            var newStart = edSpec.startSec !== undefined ? Number(edSpec.startSec) : curStart + (Number(edSpec.inDeltaSec) || 0);
            var newEnd = edSpec.endSec !== undefined ? Number(edSpec.endSec) : curEnd + (Number(edSpec.outDeltaSec) || 0);
            var sTick = await makeTickTime(newStart);
            var eTick = await makeTickTime(newEnd);
            await runTransaction(project, 'SmoothyEdit · Trim/roll clip', function () {
              var acts = [];
              if (typeof item.createSetStartAction === 'function') acts.push(item.createSetStartAction(sTick));
              if (typeof item.createSetEndAction === 'function') acts.push(item.createSetEndAction(eTick));
              return acts;
            });
            adjusted++;
          }
        }
        return { adjusted: adjusted };
      }

      if (command === 'clip_ops') {
        var ops = Array.isArray(p.ops) ? p.ops : [];
        var appliedOps = 0;
        for (var oi = 0; oi < ops.length; oi++) {
          var op = ops[oi];
          var targets = await resolveTargetTrackItems(sequence, op.targets || (op.target ? [op.target] : []), op.trackType || 'video');
          if (!targets.length) continue;
          await runTransaction(project, 'SmoothyEdit · Clip op ' + op.op, function () {
            var acts = [];
            for (var ti = 0; ti < targets.length; ti++) {
              var it = targets[ti].item;
              if (op.op === 'enable' || op.op === 'disable') {
                if (typeof it.createSetDisabledAction === 'function') {
                  acts.push(it.createSetDisabledAction(op.op === 'disable'));
                }
              } else if (op.op === 'select' && typeof it.setSelected === 'function') {
                it.setSelected(op.selected !== false, true);
              } else if (op.op === 'rename' && op.name && typeof it.createSetNameAction === 'function') {
                acts.push(it.createSetNameAction(String(op.name)));
              }
            }
            return acts;
          });
          appliedOps++;
        }
        return { appliedOps: appliedOps };
      }

      if (command === 'transitions') {
        return await applyTransitions(project, sequence, p);
      }

      if (command === 'adjustment_layer') {
        return await applyAdjustmentLayers(project, sequence, p);
      }

      if (command === 'effects') {
        var effTargets = await resolveTargetTrackItems(sequence, p.targets, p.trackType === 'audio' ? 'audio' : 'video');
        if (!effTargets.length) throw new Error('No clips selected or matched for effects.');
        var mediaKind = p.trackType === 'audio' ? 'audio' : 'video';
        var changed = 0;
        for (var eti = 0; eti < effTargets.length; eti++) {
          var clipItem = effTargets[eti].item;
          var effectsList = Array.isArray(p.effects) ? p.effects : [{ name: p.effect || p.matchName, properties: p.properties }];
          for (var efi = 0; efi < effectsList.length; efi++) {
            var effSpec = effectsList[efi];
            var targetEffect = effSpec.matchName || effSpec.name;
            if (effSpec.add !== false && targetEffect && !/^AE\.ADBE (Motion|Opacity|Volume)$/i.test(targetEffect)) {
              targetEffect = await appendEffectToItem(project, clipItem, mediaKind, targetEffect);
            }
            if (Array.isArray(effSpec.properties) && effSpec.properties.length) {
              changed += await setComponentProperties(project, sequence, clipItem, targetEffect, effSpec.properties);
            } else {
              changed += 1;
            }
          }
        }
        return { clipsUpdated: effTargets.length, changes: changed };
      }

      if (command === 'audio_duck') {
        return await applyAudioDucking(project, sequence, p);
      }

      if (command === 'frame_export') {
        var outPath = String(p.outPath || '');
        if (!outPath) throw new Error('Provide outPath for frame_export.');
        var frameTick = await makeTickTime(Number(p.timeSec) || 0);
        if (!ppro.Exporter || typeof ppro.Exporter.exportSequenceFrame !== 'function') {
          throw new Error('Exporter.exportSequenceFrame is unavailable in this Premiere build.');
        }
        var exported = await Promise.resolve(ppro.Exporter.exportSequenceFrame(sequence, frameTick, outPath));
        if (!exported) throw new Error('Premiere could not export sequence frame.');
        return { exported: true, path: outPath, timeSec: Number(p.timeSec) || 0 };
      }

      if (command === 'playhead') {
        if (p.timeSec !== undefined) {
          var posTick = await makeTickTime(Number(p.timeSec) || 0);
          await safeCall(sequence, 'setPlayerPosition', posTick);
        }
        var nowSec = await secondsFromTime(await safeCall(sequence, 'getPlayerPosition'), 0);
        return { timeSec: Number(nowSec.toFixed(4)) };
      }

      if (command === 'history') {
        var dir = p.action === 'redo' ? 'redo' : 'undo';
        var fnName = dir === 'redo' ? 'redo' : 'undo';
        if (typeof project[fnName] === 'function') {
          await safeCall(project, fnName);
          return { action: dir, ok: true };
        }
        throw new Error('History ' + dir + ' is not exposed in UXP yet.');
      }

      throw new Error('Unknown premiereCommand: ' + command);
    }

    async function handleBridgeMessage(data, replyFn) {
      var send = replyFn;
      var requestId = data && data.requestId;

      if (data.type === 'getSequenceInfo') {
        var infoCtx = await getActiveProject(true);
        if (infoCtx.error) {
          send({ type: 'sequenceInfo', requestId: requestId, hasSequence: false, error: infoCtx.error });
          return;
        }
        var seqInfo = await buildSequenceInfo(infoCtx.sequence, false);
        send(Object.assign({ type: 'sequenceInfo', requestId: requestId }, seqInfo));
        return;
      }

      if (data.type === 'premiereCommand') {
        try {
          var result = await handlePremiereCommand(data.command, data.params || {});
          send({ type: 'premiereCommandResult', requestId: requestId, success: true, data: result });
        } catch (err) {
          send({
            type: 'premiereCommandResult',
            requestId: requestId,
            success: false,
            code: err && err.code ? err.code : 'E_PREMIERE_UXP',
            error: err && err.message ? err.message : String(err)
          });
        }
        return;
      }

      if (data.type === 'importXML') {
        try {
          var xmlCtx = await getActiveProject(false);
          if (xmlCtx.error) throw new Error(xmlCtx.error);
          var root = await safeCall(xmlCtx.project, 'getRootItem');
          var ok = await safeCall(xmlCtx.project, 'importFiles', [data.xmlPath], true, root, false);
          send({ type: 'xmlImported', requestId: requestId, success: Boolean(ok), error: ok ? undefined : 'Premiere rejected XML import.' });
        } catch (err) {
          send({ type: 'xmlImported', requestId: requestId, success: false, error: err.message });
        }
        return;
      }

      if (data.type === 'removeSilence') {
        try {
          var rsCtx = await getActiveProject(true);
          if (rsCtx.error) throw new Error(rsCtx.error);
          var cutRes = await cutInPlace(rsCtx.project, rsCtx.sequence, {
            removeRanges: data.silenceSegments || data.segments || [],
            mode: data.mode || 'ripple',
            backup: true
          });
          send({ type: 'silenceRemoved', requestId: requestId, success: true, count: cutRes.rangesProcessed, backupSequenceName: cutRes.backupSequenceName });
        } catch (err) {
          send({ type: 'silenceRemoved', requestId: requestId, success: false, error: err.message });
        }
        return;
      }

      if (data.type === 'addMarkers' || data.type === 'clearMarkers') {
        try {
          var mCtx = await getActiveProject(true);
          if (mCtx.error) throw new Error(mCtx.error);
          var seqMarkers = ppro.Markers && typeof ppro.Markers.getMarkers === 'function'
            ? await Promise.resolve(ppro.Markers.getMarkers(mCtx.sequence))
            : await safeCall(mCtx.sequence, 'getMarkers');
          if (!seqMarkers) throw new Error('Markers API is unavailable in this Premiere build.');
          if (data.type === 'addMarkers') {
            var list = Array.isArray(data.markers) ? data.markers : [];
            var markerItems = [];
            for (var mi = 0; mi < list.length; mi++) {
              var m = list[mi];
              var tick = await makeTickTime(Number(m.time || m.start || 0));
              var durTick = await makeTickTime(Math.max(0, Number(m.endTime || 0) - Number(m.time || 0)));
              markerItems.push({ tick: tick, durTick: durTick, name: String(m.name || 'Marker'), comment: String(m.comment || '') });
            }
            var mOk = await runTransaction(mCtx.project, 'SmoothyEdit · Add markers', function () {
              var acts = [];
              for (var i = 0; i < markerItems.length; i++) {
                var item = markerItems[i];
                if (typeof seqMarkers.createAddMarkerAction === 'function') {
                  acts.push(seqMarkers.createAddMarkerAction(item.name, 'Comment', item.tick, item.durTick, item.comment));
                }
              }
              return acts;
            });
            send({ type: 'markersAdded', requestId: requestId, success: mOk, count: markerItems.length });
          } else {
            var existing = normalizeCollection(await safeCall(seqMarkers, 'getMarkers') || seqMarkers);
            var scope = data.scope === 'all' ? 'all' : 'smoothy';
            var toRemove = [];
            for (var xi = 0; xi < existing.length; xi++) {
              var cm = String(await safeCall(existing[xi], 'getComments') || await readValue(existing[xi], 'comments', ''));
              if (scope === 'all' || cm.indexOf('Smoothy') >= 0) toRemove.push(existing[xi]);
            }
            var cOk = await runTransaction(mCtx.project, 'SmoothyEdit · Clear markers', function () {
              var acts = [];
              for (var i = 0; i < toRemove.length; i++) {
                if (typeof seqMarkers.createRemoveMarkerAction === 'function') acts.push(seqMarkers.createRemoveMarkerAction(toRemove[i]));
              }
              return acts;
            });
            send({ type: 'markersCleared', requestId: requestId, success: cOk, removed: toRemove.length });
          }
        } catch (err) {
          send({ type: data.type === 'addMarkers' ? 'markersAdded' : 'markersCleared', requestId: requestId, success: false, error: err.message });
        }
        return;
      }

      if (data.type === 'importImage' || data.type === 'importStockFootage' || data.type === 'importAudioLibrary' || data.type === 'importCaptions') {
        var replyType = data.type === 'importImage' ? 'imageImported'
          : data.type === 'importStockFootage' ? 'stockFootageImported'
            : data.type === 'importAudioLibrary' ? 'audioLibraryImported'
              : 'captionsImported';
        try {
          var impCtx = await getActiveProject(true);
          if (impCtx.error) throw new Error(impCtx.error);
          var file = data.imagePath || data.filePath || data.srtPath;
          var item = await findOrImportMediaItem(impCtx.project, file);
          if (!item) throw new Error('Premiere could not import ' + file);
          if (data.type === 'importImage' && data.atPlayhead) {
            var ed = await safeCall(ppro.SequenceEditor, 'getEditor', impCtx.sequence) || await safeCall(impCtx.sequence, 'getEditor');
            var pos = await safeCall(impCtx.sequence, 'getPlayerPosition') || await makeTickTime(0);
            var vTop = Math.max(0, (await getTrackCount(impCtx.sequence, 'video')) - 1);
            await runTransaction(impCtx.project, 'SmoothyEdit · Insert image', function () {
              return [ed.createOverwriteItemAction(item, pos, vTop, -1)];
            });
          }
          send({ type: replyType, requestId: requestId, success: true });
        } catch (err) {
          send({ type: replyType, requestId: requestId, success: false, error: err.message });
        }
        return;
      }

      if (data.type === 'importProCaptions') {
        try {
          var capCtx = await getActiveProject(true);
          if (capCtx.error) throw new Error(capCtx.error);
          var cfg = readConfig() || {};
          var templateMap = {
            'box-highlight': 'smoothy-box-highlight.mogrt',
            'word-rise': 'smoothy-word-rise.mogrt',
            'word-slide': 'smoothy-word-slide.mogrt',
            'outline': 'smoothy-outline.mogrt'
          };
          var mogrtFile = templateMap[data.template] || templateMap['box-highlight'];
          var mogrtPath = data.mogrtPath || (cfg.mogrtDir ? (cfg.mogrtDir.replace(/\/$/, '') + '/' + mogrtFile) : '');
          if (!mogrtPath) throw new Error('MOGRT directory is not configured in UXP bridge.');
          var capEd = await safeCall(ppro.SequenceEditor, 'getEditor', capCtx.sequence) || await safeCall(capCtx.sequence, 'getEditor');
          if (!capEd || typeof capEd.insertMogrtFromPath !== 'function') {
            throw new Error('insertMogrtFromPath is unavailable in this Premiere UXP build.');
          }
          var vTrack = await getTrackCount(capCtx.sequence, 'video');
          var captions = Array.isArray(data.captions) ? data.captions : [];
          var placed = 0;
          for (var ci = 0; ci < captions.length; ci++) {
            var cap = captions[ci];
            var capTick = await makeTickTime(Number(cap.start) || 0);
            var inserted = await safeCall(capEd, 'insertMogrtFromPath', mogrtPath, capTick, vTrack, -1);
            var items = normalizeCollection(inserted);
            if (items[0]) {
              var textVal = ppro.MogrtText ? new ppro.MogrtText(String(cap.text || '')) : String(cap.text || '');
              await setComponentProperties(capCtx.project, capCtx.sequence, items[0], 'Graphic Parameters', [
                { name: 'Text', value: textVal },
                { name: 'Word Timings', value: String(cap.timings || '') }
              ]);
              placed++;
            }
          }
          send({ type: 'proCaptionsImported', requestId: requestId, success: true, count: placed });
        } catch (err) {
          send({ type: 'proCaptionsImported', requestId: requestId, success: false, error: err.message });
        }
        return;
      }

      if (data.type === 'getShortsCutsCatalog') {
        try {
          var cat = await getEffectsCatalog();
          send(Object.assign({ type: 'shortsCutsCatalog', requestId: requestId, success: true }, cat));
        } catch (err) {
          send({ type: 'shortsCutsCatalog', requestId: requestId, success: false, error: err.message });
        }
        return;
      }

      if (data.type === 'applyShortsCut') {
        try {
          var scCtx = await getActiveProject(true);
          if (scCtx.error) throw new Error(scCtx.error);
          var cut = data.cut || {};
          var scRes = null;
          if (cut.kind === 'adjustment-layer') {
            scRes = await applyAdjustmentLayers(scCtx.project, scCtx.sequence, { duration: cut.duration || 5 });
          } else if (cut.kind === 'video-transition' || cut.kind === 'audio-transition') {
            scRes = await applyTransitions(scCtx.project, scCtx.sequence, {
              transition: cut.target || '',
              trackType: cut.kind === 'audio-transition' ? 'audio' : 'video',
              edge: cut.edge || 'end',
              durationSec: cut.duration
            });
          } else if (cut.kind === 'video-effect' || cut.kind === 'audio-effect') {
            var effTargets = await resolveSelectedTrackItems(scCtx.sequence, cut.kind === 'audio-effect' ? 'audio' : 'video');
            if (!effTargets.length) throw new Error('Select at least one clip in Premiere first.');
            for (var si = 0; si < effTargets.length; si++) {
              await appendEffectToItem(scCtx.project, effTargets[si].item, cut.kind === 'audio-effect' ? 'audio' : 'video', cut.target || '');
            }
            scRes = { applied: effTargets.length };
          } else if (cut.kind === 'preset' && cut.preset && Array.isArray(cut.preset.components)) {
            var presetKind = cut.preset.mediaType === 'audio' ? 'audio' : 'video';
            var pTargets = await resolveSelectedTrackItems(scCtx.sequence, presetKind);
            if (!pTargets.length) throw new Error('Select at least one clip in Premiere first.');
            for (var pti = 0; pti < pTargets.length; pti++) {
              for (var pci = 0; pci < cut.preset.components.length; pci++) {
                var comp = cut.preset.components[pci];
                var mn = comp.matchName || comp.displayName;
                if (!/^AE\.ADBE (Motion|Opacity|Volume)$/i.test(mn)) {
                  await appendEffectToItem(scCtx.project, pTargets[pti].item, presetKind, mn);
                }
                await setComponentProperties(scCtx.project, scCtx.sequence, pTargets[pti].item, mn, comp.properties || []);
              }
            }
            scRes = { applied: pTargets.length };
          } else {
            throw new Error('ShortsCut kind "' + cut.kind + '" is currently CEP-only or requires a selected clip.');
          }
          send({ type: 'shortsCutApplied', requestId: requestId, success: true, message: 'Applied ShortsCut via UXP.', data: scRes });
        } catch (err) {
          send({ type: 'shortsCutApplied', requestId: requestId, success: false, code: err && err.code, error: err.message });
        }
        return;
      }

      if (data.type === 'captureShortsCutPreset') {
        try {
          var capSC = await getActiveProject(true);
          if (capSC.error) throw new Error(capSC.error);
          var selV = await resolveSelectedTrackItems(capSC.sequence, 'video');
          var selA = selV.length ? [] : await resolveSelectedTrackItems(capSC.sequence, 'audio');
          var pick = selV[0] || selA[0];
          if (!pick) throw new Error('Select a clip with effects first.');
          var components = await readClipEffects(pick.item);
          send({
            type: 'shortsCutPresetCaptured',
            requestId: requestId,
            success: true,
            name: String(await readValue(pick.item, 'name', 'Selected clip')),
            mediaType: selV.length ? 'video' : 'audio',
            components: components
          });
        } catch (err) {
          send({ type: 'shortsCutPresetCaptured', requestId: requestId, success: false, error: err.message });
        }
        return;
      }

      if (data.type === 'exportAudio' || data.type === 'exportSubtitles') {
        var rType = data.type === 'exportAudio' ? 'audioExported' : 'subtitlesExported';
        send({
          type: rType,
          requestId: requestId,
          success: false,
          error: 'Direct ' + data.type + ' is handled natively in SmoothyApp when using UXP, or switch to CEP in Settings.'
        });
        return;
      }

      log('warn', 'Unhandled UXP message type: ' + data.type);
    }

    return {
      BRIDGE_VERSION: BRIDGE_VERSION,
      buildSequenceInfo: buildSequenceInfo,
      handlePremiereCommand: handlePremiereCommand,
      handleBridgeMessage: handleBridgeMessage
    };
  }

  return { createPremiereOps: createPremiereOps };
});
