/**
 * SmoothyEdit CEP ExtendScript handler for `smoothyPremiereCommand`.
 *
 * Mirrors the Premiere UXP `premiereCommand` surface so users who select
 * CEP (Classic) in Settings get the exact same human-editing MCP tools.
 * Evaluated by `host.jsx` via `$.evalFile`.
 */

function smoothyMcpTimeFromSeconds(sec) {
  var t = new Time();
  t.seconds = Math.max(0, Number(sec) || 0);
  return t;
}

function smoothyMcpFps(seq) {
  try {
    var s = seq.getSettings().videoFrameRate.seconds;
    if (s > 0) return 1 / s;
  } catch (e) {}
  return 30;
}

function smoothyMcpSnapSec(sec, fps) {
  return Math.round(Math.max(0, Number(sec) || 0) * fps) / fps;
}

function smoothyMcpWalkBin(bin, binPath, out) {
  if (!bin || !bin.children) return;
  for (var i = 0; i < bin.children.numItems; i++) {
    var child = bin.children[i];
    if (!child) continue;
    if (child.type === ProjectItemType.BIN) {
      var nextBin = binPath ? binPath + "/" + child.name : child.name;
      out.bins.push({ name: child.name, path: nextBin, nodeId: String(child.nodeId || "") });
      smoothyMcpWalkBin(child, nextBin, out);
    } else {
      var mediaPath = "";
      try { mediaPath = String(child.getMediaPath() || ""); } catch (e) {}
      var isAdj = false;
      try { isAdj = typeof child.isAdjustmentLayer === "function" && child.isAdjustmentLayer(); } catch (e2) {}
      var offline = false;
      try { offline = typeof child.isOffline === "function" && child.isOffline(); } catch (e3) {}
      out.items.push({
        name: String(child.name || ""),
        nodeId: String(child.nodeId || ""),
        bin: binPath || "Root",
        path: mediaPath,
        isAdjustmentLayer: isAdj || undefined,
        offline: offline || undefined,
        ref: child
      });
    }
  }
}

function smoothyMcpFindOrImportItem(filePath, targetBin) {
  var tree = { bins: [], items: [] };
  smoothyMcpWalkBin(app.project.rootItem, "", tree);
  var target = String(filePath || "");
  for (var i = 0; i < tree.items.length; i++) {
    if (tree.items[i].path && tree.items[i].path === target) return tree.items[i].ref;
  }
  app.project.importFiles([target], true, targetBin || app.project.rootItem, false);
  var after = { bins: [], items: [] };
  smoothyMcpWalkBin(app.project.rootItem, "", after);
  for (var j = 0; j < after.items.length; j++) {
    if (after.items[j].path === target) return after.items[j].ref;
  }
  return after.items.length ? after.items[after.items.length - 1].ref : null;
}

function smoothyMcpFindBinByPath(root, binPath) {
  if (!binPath) return root;
  var parts = String(binPath).split("/");
  var cur = root;
  for (var i = 0; i < parts.length; i++) {
    var seg = parts[i];
    if (!seg) continue;
    var found = null;
    for (var c = 0; c < cur.children.numItems; c++) {
      var ch = cur.children[c];
      if (ch.type === ProjectItemType.BIN && ch.name === seg) { found = ch; break; }
    }
    if (!found) found = cur.createBin(seg);
    cur = found;
  }
  return cur;
}

function smoothyMcpReadSequence(seq, includeEffects) {
  var fps = smoothyMcpFps(seq);
  var width = 1920, height = 1080;
  try {
    var st = seq.getSettings();
    if (st.videoFrameWidth) width = Number(st.videoFrameWidth);
    if (st.videoFrameHeight) height = Number(st.videoFrameHeight);
  } catch (e) {}

  function readTracks(trackList, prefix) {
    var list = [];
    for (var t = 0; t < trackList.numTracks; t++) {
      var tr = trackList[t];
      var clips = [];
      for (var c = 0; c < tr.clips.numItems; c++) {
        var cl = tr.clips[c];
        var path = "";
        try { path = cl.projectItem ? String(cl.projectItem.getMediaPath() || "") : ""; } catch (e1) {}
        var entry = {
          index: c,
          nodeId: String(cl.nodeId || ""),
          name: String(cl.name || ""),
          path: path,
          start: Number(Number(cl.start.seconds || 0).toFixed(4)),
          end: Number(Number(cl.end.seconds || 0).toFixed(4)),
          inPoint: Number(Number(cl.inPoint.seconds || 0).toFixed(4)),
          outPoint: Number(Number(cl.outPoint.seconds || 0).toFixed(4)),
          disabled: Boolean(cl.disabled),
          selected: Boolean(typeof cl.isSelected === "function" ? cl.isSelected() : false)
        };
        if (includeEffects && cl.components) {
          var effs = [];
          for (var ei = 0; ei < cl.components.numItems; ei++) {
            var comp = cl.components[ei];
            var props = [];
            if (comp.properties) {
              for (var pi = 0; pi < comp.properties.numItems && pi < 40; pi++) {
                var pr = comp.properties[pi];
                var pv = null;
                try { pv = smoothyShortsCutsValue(pr.getValue()); } catch (e2) {}
                props.push({ name: String(pr.displayName || ""), value: pv });
              }
            }
            effs.push({
              matchName: String(comp.matchName || ""),
              displayName: String(comp.displayName || comp.matchName || ""),
              properties: props
            });
          }
          entry.effects = effs;
        }
        clips.push(entry);
      }
      list.push({ index: t, name: String(tr.name || (prefix + (t + 1))), clips: clips });
    }
    return list;
  }

  var playhead = 0;
  try { playhead = Number(seq.getPlayerPosition().seconds || 0); } catch (e3) {}
  return {
    hasSequence: true,
    bridge: "cep",
    bridgeVersion: SMOOTHY_CEP_HOST_VERSION,
    name: String(seq.name || "Active Sequence"),
    id: String(seq.sequenceID || ""),
    duration: Number(Number(seq.end || 0) / 254016000000),
    fps: Number(fps.toFixed(4)),
    width: width,
    height: height,
    playhead: Number(playhead.toFixed(4)),
    videoTracks: readTracks(seq.videoTracks, "V"),
    audioTracks: readTracks(seq.audioTracks, "A")
  };
}

function smoothyMcpResolveTargets(seq, targets, defaultType) {
  var out = [];
  if (!targets || !targets.length) {
    var list = defaultType === "audio" ? seq.audioTracks : seq.videoTracks;
    for (var t = 0; t < list.numTracks; t++) {
      for (var c = 0; c < list[t].clips.numItems; c++) {
        var cl = list[t].clips[c];
        if (typeof cl.isSelected === "function" && cl.isSelected()) {
          out.push({ trackType: defaultType, track: t, index: c, clip: cl });
        }
      }
    }
    return out;
  }
  for (var i = 0; i < targets.length; i++) {
    var spec = targets[i] || {};
    var kind = spec.trackType === "audio" ? "audio" : (spec.trackType === "video" ? "video" : (defaultType || "video"));
    var trackIdx = Number(spec.trackIndex || 0);
    var tracks = kind === "audio" ? seq.audioTracks : seq.videoTracks;
    if (trackIdx < 0 || trackIdx >= tracks.numTracks) continue;
    var tr = tracks[trackIdx];
    if (typeof spec.clipIndex === "number" && spec.clipIndex >= 0 && spec.clipIndex < tr.clips.numItems) {
      out.push({ trackType: kind, track: trackIdx, index: spec.clipIndex, clip: tr.clips[spec.clipIndex] });
      continue;
    }
    for (var ci = 0; ci < tr.clips.numItems; ci++) {
      var candidate = tr.clips[ci];
      if (spec.nodeId && String(candidate.nodeId || "") === String(spec.nodeId)) {
        out.push({ trackType: kind, track: trackIdx, index: ci, clip: candidate });
      } else if (typeof spec.atTime === "number") {
        var s = Number(candidate.start.seconds || 0);
        var e = Number(candidate.end.seconds || 0);
        if (spec.atTime >= s - 0.01 && spec.atTime <= e + 0.01) {
          out.push({ trackType: kind, track: trackIdx, index: ci, clip: candidate });
        }
      }
    }
  }
  return out;
}

function smoothyMcpMergeRanges(ranges) {
  var arr = [];
  for (var i = 0; i < (ranges || []).length; i++) {
    var r = ranges[i];
    var s = Math.max(0, Number(r.start !== undefined ? r.start : r.startSec));
    var e = Number(r.end !== undefined ? r.end : r.endSec);
    if (!isNaN(s) && !isNaN(e) && e > s) arr.push({ start: s, end: e });
  }
  arr.sort(function (a, b) { return a.start - b.start; });
  var merged = [];
  for (var j = 0; j < arr.length; j++) {
    var prev = merged.length ? merged[merged.length - 1] : null;
    if (prev && arr[j].start <= prev.end + 0.0005) {
      prev.end = Math.max(prev.end, arr[j].end);
    } else {
      merged.push({ start: arr[j].start, end: arr[j].end });
    }
  }
  return merged;
}

function smoothyMcpCutInPlace(seq, p) {
  var fps = smoothyMcpFps(seq);
  app.enableQE();
  var qeSeq = qe.project.getActiveSequence();

  if (p.keepRanges && p.keepRanges.length) {
    var masterItem = p.path ? smoothyMcpFindOrImportItem(p.path) : null;
    if (!masterItem) throw new Error("Provide path for keepRanges.");
    var vIdx = isFinite(Number(p.videoTrack)) ? Number(p.videoTrack) : 0;
    var aIdx = isFinite(Number(p.audioTrack)) ? Number(p.audioTrack) : 0;
    var vTrack = seq.videoTracks[vIdx];
    var aTrack = seq.audioTracks[aIdx];
    var cursor = Number(p.startAt) || 0;
    var placed = [];
    for (var i = 0; i < p.keepRanges.length; i++) {
      var seg = p.keepRanges[i];
      var sIn = smoothyMcpSnapSec(seg.srcIn !== undefined ? seg.srcIn : seg.in, fps);
      var sOut = smoothyMcpSnapSec(seg.srcOut !== undefined ? seg.srcOut : seg.out, fps);
      var dur = sOut - sIn;
      if (dur <= 0) continue;
      masterItem.setInPoint(String(Math.round(sIn * 254016000000)), 4);
      masterItem.setOutPoint(String(Math.round(sOut * 254016000000)), 4);
      var placeTime = smoothyMcpTimeFromSeconds(cursor);
      if (vTrack) vTrack.overwriteClip(masterItem, placeTime);
      if (aTrack && !vTrack) aTrack.overwriteClip(masterItem, placeTime);
      placed.push({ index: i, name: seg.name || ("Cut " + (i + 1)), start: Number(cursor.toFixed(4)), end: Number((cursor + dur).toFixed(4)), srcIn: sIn, srcOut: sOut });
      cursor += dur;
    }
    return { mode: "keepRanges", placedCount: placed.length, duration: Number(cursor.toFixed(4)), clips: placed };
  }

  if (p.razorAt && p.razorAt.length && (!p.removeRanges || !p.removeRanges.length)) {
    var times = p.razorAt.slice().sort(function (a, b) { return Number(b) - Number(a); });
    for (var r = 0; r < times.length; r++) {
      var tc = smoothySecondsToTimecode(smoothyMcpSnapSec(times[r], fps), fps);
      qeSeq.razor(tc);
    }
    return { mode: "razorAt", cuts: times.length };
  }

  var ranges = smoothyMcpMergeRanges(p.removeRanges || p.segments || []);
  if (!ranges.length) throw new Error("Provide removeRanges, keepRanges, or razorAt.");

  var backupName = null;
  if (p.backup !== false) {
    backupName = String(seq.name || "Sequence");
    seq.clone();
    seq = app.project.activeSequence;
    seq.name = backupName + " · Before Cut";
    qeSeq = qe.project.getActiveSequence();
  }

  var mode = p.mode === "lift" || p.mode === "disable" ? p.mode : "ripple";
  var desc = ranges.slice().sort(function (a, b) { return b.start - a.start; });
  for (var di = 0; di < desc.length; di++) {
    var sSec = smoothyMcpSnapSec(desc[di].start, fps);
    var eSec = smoothyMcpSnapSec(desc[di].end, fps);
    qeSeq.razor(smoothySecondsToTimecode(eSec, fps));
    qeSeq.razor(smoothySecondsToTimecode(sSec, fps));
    var removeTargets = [];
    for (var vt = 0; vt < seq.videoTracks.numTracks; vt++) {
      for (var vc = seq.videoTracks[vt].clips.numItems - 1; vc >= 0; vc--) {
        var vcl = seq.videoTracks[vt].clips[vc];
        var vmid = (Number(vcl.start.seconds) + Number(vcl.end.seconds)) / 2;
        if (vmid >= sSec - 0.001 && vmid <= eSec + 0.001) removeTargets.push(vcl);
      }
    }
    for (var at = 0; at < seq.audioTracks.numTracks; at++) {
      for (var ac = seq.audioTracks[at].clips.numItems - 1; ac >= 0; ac--) {
        var acl = seq.audioTracks[at].clips[ac];
        var amid = (Number(acl.start.seconds) + Number(acl.end.seconds)) / 2;
        if (amid >= sSec - 0.001 && amid <= eSec + 0.001) removeTargets.push(acl);
      }
    }
    for (var rm = 0; rm < removeTargets.length; rm++) {
      if (mode === "disable") removeTargets[rm].disabled = true;
      else removeTargets[rm].remove(mode === "ripple", true);
    }
  }
  return { mode: mode, rangesProcessed: desc.length, backupSequenceName: backupName };
}

function smoothyMcpAudioDuck(seq, p) {
  var musicTrackIdx = isFinite(Number(p.musicTrack)) ? Number(p.musicTrack) : 1;
  var dialogueTrackIdx = isFinite(Number(p.dialogueTrack)) ? Number(p.dialogueTrack) : 0;
  var baseDb = isFinite(Number(p.baseDb)) ? Number(p.baseDb) : -14;
  var duckDb = isFinite(Number(p.duckDb)) ? Number(p.duckDb) : -26;
  var fadeSec = Number(p.fadeSec) > 0 ? Number(p.fadeSec) : 0.35;
  var windows = p.windows && p.windows.length ? p.windows : [];
  if (!windows.length && dialogueTrackIdx < seq.audioTracks.numTracks) {
    var dTrack = seq.audioTracks[dialogueTrackIdx];
    for (var i = 0; i < dTrack.clips.numItems; i++) {
      var dClip = dTrack.clips[i];
      windows.push({ from: Number(dClip.start.seconds || 0), to: Number(dClip.end.seconds || 0) });
    }
  }
  var merged = smoothyMcpMergeRanges(windows.map(function (w) { return { start: w.from, end: w.to }; }));
  if (musicTrackIdx >= seq.audioTracks.numTracks) throw new Error("Music track A" + (musicTrackIdx + 1) + " not found.");
  var mTrack = seq.audioTracks[musicTrackIdx];
  var written = 0;
  for (var mi = 0; mi < mTrack.clips.numItems; mi++) {
    var clip = mTrack.clips[mi];
    var volComp = smoothyShortsCutsComponent(clip, "AE.ADBE Volume");
    if (!volComp) continue;
    var levelParam = smoothyShortsCutsFindParam(volComp, ["Level"], 1);
    if (!levelParam) continue;
    levelParam.setTimeVarying(true);
    var ms = Number(clip.start.seconds || 0);
    var me = Number(clip.end.seconds || 0);
    var inOff = Number(clip.inPoint.seconds || 0);
    for (var wi = 0; wi < merged.length; wi++) {
      var w = merged[wi];
      if (w.end < ms || w.start > me) continue;
      var pts = [
        [Math.max(ms, w.start - fadeSec), baseDb],
        [Math.max(ms, w.start), duckDb],
        [Math.min(me, w.end), duckDb],
        [Math.min(me, w.end + fadeSec), baseDb]
      ];
      for (var pi = 0; pi < pts.length; pi++) {
        var clipSec = inOff + (pts[pi][0] - ms);
        var kfTime = smoothyMcpTimeFromSeconds(clipSec);
        levelParam.addKey(kfTime);
        levelParam.setValueAtKey(kfTime, smoothyShortsCutsConvertValue("Level", pts[pi][1], seq), true);
        written++;
      }
    }
  }
  return { musicTrack: "A" + (musicTrackIdx + 1), speechWindows: merged.length, keyframesWritten: written, baseDb: baseDb, duckDb: duckDb };
}

function smoothyPremiereCommand(payloadJSON) {
  try {
    var payload = JSON.parse(payloadJSON);
    var command = String(payload.command || "");
    var p = payload.params || {};

    if (command === "status") {
      var hasProj = Boolean(app.project);
      var hasSeq = Boolean(hasProj && app.project.activeSequence);
      return JSON.stringify({
        success: true,
        data: {
          bridge: "cep",
          bridgeVersion: SMOOTHY_CEP_HOST_VERSION,
          hasProject: hasProj,
          projectName: hasProj ? String(app.project.name || "") : null,
          projectPath: hasProj ? String(app.project.path || "") : null,
          hasSequence: hasSeq,
          sequenceName: hasSeq ? String(app.project.activeSequence.name || "") : null,
          sequenceId: hasSeq ? String(app.project.activeSequence.sequenceID || "") : null
        }
      });
    }

    if (command === "effects_list") {
      return getShortsCutsCatalog();
    }

    if (!app.project) return JSON.stringify({ success: false, error: "No Premiere Pro project is open." });

    if (command === "project_inspect") {
      var tree = { bins: [], items: [] };
      smoothyMcpWalkBin(app.project.rootItem, "", tree);
      var seqs = [];
      for (var si = 0; si < app.project.sequences.numSequences; si++) {
        var sq = app.project.sequences[si];
        seqs.push({ name: String(sq.name || ""), id: String(sq.sequenceID || "") });
      }
      return JSON.stringify({
        success: true,
        data: {
          name: String(app.project.name || ""),
          path: String(app.project.path || ""),
          bins: tree.bins,
          items: tree.items.map(function (it) {
            return { name: it.name, nodeId: it.nodeId, bin: it.bin, path: it.path, isAdjustmentLayer: it.isAdjustmentLayer, offline: it.offline };
          }),
          sequences: seqs
        }
      });
    }

    if (command === "project_organize") {
      var createdBins = [];
      if (p.createBins && p.createBins.length) {
        for (var bi = 0; bi < p.createBins.length; bi++) {
          smoothyMcpFindBinByPath(app.project.rootItem, p.createBins[bi]);
          createdBins.push(p.createBins[bi]);
        }
      }
      var imported = [];
      if (p.importFiles && p.importFiles.paths && p.importFiles.paths.length) {
        var destBin = p.importFiles.bin ? smoothyMcpFindBinByPath(app.project.rootItem, p.importFiles.bin) : app.project.rootItem;
        var existingTree = { bins: [], items: [] };
        smoothyMcpWalkBin(app.project.rootItem, "", existingTree);
        var seen = {};
        for (var xi = 0; xi < existingTree.items.length; xi++) {
          if (existingTree.items[xi].path) seen[existingTree.items[xi].path] = true;
        }
        var toAdd = [];
        for (var pi = 0; pi < p.importFiles.paths.length; pi++) {
          var fp = String(p.importFiles.paths[pi]);
          if (p.importFiles.allowDuplicate || !seen[fp]) toAdd.push(fp);
        }
        if (toAdd.length) {
          app.project.importFiles(toAdd, true, destBin, false);
          imported = toAdd;
        }
      }
      return JSON.stringify({ success: true, data: { createdBins: createdBins, imported: imported } });
    }

    var seq = app.project.activeSequence;
    if (!seq) return JSON.stringify({ success: false, error: "Open a sequence in Premiere Pro first." });

    if (command === "sequence_inspect") {
      return JSON.stringify({ success: true, data: smoothyMcpReadSequence(seq, Boolean(p.includeEffects)) });
    }

    if (command === "sequence_duplicate") {
      var orig = String(seq.name || "Sequence");
      seq.clone();
      var dup = app.project.activeSequence;
      if (p.name) dup.name = String(p.name);
      return JSON.stringify({ success: true, data: { name: String(dup.name), id: String(dup.sequenceID), sourceSequence: orig } });
    }

    if (command === "sequence_open") {
      var wanted = String(p.id || p.name || "").toLowerCase();
      for (var oi = 0; oi < app.project.sequences.numSequences; oi++) {
        var cand = app.project.sequences[oi];
        if (String(cand.sequenceID || "").toLowerCase() === wanted || String(cand.name || "").toLowerCase() === wanted) {
          app.project.activeSequence = cand;
          return JSON.stringify({ success: true, data: { name: String(cand.name), id: String(cand.sequenceID) } });
        }
      }
      return JSON.stringify({ success: false, error: "Sequence not found." });
    }

    if (command === "place_master") {
      var item = smoothyMcpFindOrImportItem(p.path);
      if (!item) return JSON.stringify({ success: false, error: "Could not find or import media." });
      var vt = isFinite(Number(p.videoTrack)) ? Number(p.videoTrack) : 0;
      if (vt < seq.videoTracks.numTracks) {
        seq.videoTracks[vt].overwriteClip(item, smoothyMcpTimeFromSeconds(Number(p.at) || 0));
      }
      return JSON.stringify({ success: true, data: { placed: true, path: p.path, at: Number(p.at) || 0, videoTrack: vt } });
    }

    if (command === "cut_in_place") {
      return JSON.stringify({ success: true, data: smoothyMcpCutInPlace(seq, p) });
    }

    if (command === "trim_roll") {
      var edits = p.edits || [];
      var adjusted = 0;
      for (var ti = 0; ti < edits.length; ti++) {
        var ed = edits[ti];
        var res = smoothyMcpResolveTargets(seq, [ed], ed.trackType || "video");
        for (var ri = 0; ri < res.length; ri++) {
          var cl = res[ri].clip;
          if (ed.startSec !== undefined) cl.start = smoothyMcpTimeFromSeconds(ed.startSec);
          else if (ed.inDeltaSec) cl.start = smoothyMcpTimeFromSeconds(Number(cl.start.seconds || 0) + Number(ed.inDeltaSec));
          if (ed.endSec !== undefined) cl.end = smoothyMcpTimeFromSeconds(ed.endSec);
          else if (ed.outDeltaSec) cl.end = smoothyMcpTimeFromSeconds(Number(cl.end.seconds || 0) + Number(ed.outDeltaSec));
          adjusted++;
        }
      }
      return JSON.stringify({ success: true, data: { adjusted: adjusted } });
    }

    if (command === "clip_ops") {
      var ops = p.ops || [];
      var count = 0;
      for (var ci = 0; ci < ops.length; ci++) {
        var op = ops[ci];
        var targets = smoothyMcpResolveTargets(seq, op.targets || (op.target ? [op.target] : []), op.trackType || "video");
        for (var tIdx = 0; tIdx < targets.length; tIdx++) {
          var tcl = targets[tIdx].clip;
          if (op.op === "enable") tcl.disabled = false;
          else if (op.op === "disable") tcl.disabled = true;
          else if (op.op === "delete") tcl.remove(Boolean(op.ripple), true);
          else if (op.op === "select") tcl.setSelected(op.selected !== false, false);
          else if (op.op === "rename" && op.name) tcl.name = String(op.name);
          count++;
        }
      }
      return JSON.stringify({ success: true, data: { appliedOps: count } });
    }

    if (command === "transitions") {
      app.enableQE();
      var qeSeqTr = qe.project.getActiveSequence();
      var isAudio = p.trackType === "audio";
      var tTargets = smoothyMcpResolveTargets(seq, p.targets, isAudio ? "audio" : "video");
      if (!tTargets.length && p.range) {
        var trIdx = Number(p.range.trackIndex || 0);
        var tList = isAudio ? seq.audioTracks : seq.videoTracks;
        if (trIdx < tList.numTracks) {
          var tr = tList[trIdx];
          var fromSec = Number(p.range.from) || 0;
          var toSec = p.range.to !== undefined ? Number(p.range.to) : 9999999;
          for (var li = 0; li < tr.clips.numItems; li++) {
            var lcl = tr.clips[li];
            if (Number(lcl.end.seconds) >= fromSec && Number(lcl.start.seconds) <= toSec) {
              tTargets.push({ trackType: isAudio ? "audio" : "video", track: trIdx, index: li, clip: lcl });
            }
          }
        }
      }
      var fpsTr = smoothyMcpFps(seq);
      var edges = p.edge === "both" ? [false, true] : [p.edge === "start" ? false : true];
      var trApplied = 0;
      for (var k = 0; k < tTargets.length; k++) {
        var pair = tTargets[k];
        var qeClip = smoothyShortsCutsQeClip(seq, qeSeqTr, !isAudio, pair.track, pair.index);
        if (!qeClip) continue;
        for (var eIdx = 0; eIdx < edges.length; eIdx++) {
          smoothyShortsCutsAddTransition(qeClip, !isAudio, p.transition || "", edges[eIdx], p.durationSec, fpsTr);
          trApplied++;
        }
      }
      return JSON.stringify({ success: trApplied > 0, data: { transition: p.transition || "default", applied: trApplied } });
    }

    if (command === "adjustment_layer") {
      app.enableQE();
      var qeSeqAdj = qe.project.getActiveSequence();
      var spans = p.spans && p.spans.length ? p.spans : [{ start: p.start || 0, end: p.end || ((p.start || 0) + (p.duration || 5)), transform: p.transform, effects: p.effects }];
      var placedLayers = [];
      for (var ai = 0; ai < spans.length; ai++) {
        var sp = spans[ai];
        seq.setInPoint(Number(sp.start) || 0);
        seq.setOutPoint(Number(sp.end) || ((Number(sp.start) || 0) + 5));
        for (var dt = 0; dt < seq.videoTracks.numTracks; dt++) {
          for (var dc = 0; dc < seq.videoTracks[dt].clips.numItems; dc++) {
            try { seq.videoTracks[dt].clips[dc].setSelected(false, false); } catch (dsErr) {}
          }
        }
        var addRes = JSON.parse(smoothyShortsCutsAddAdjustmentLayer(seq, qeSeqAdj, { duration: (Number(sp.end) - Number(sp.start)) || 5 }));
        if (!addRes.success) return JSON.stringify(addRes);
        var selAdj = smoothyMcpResolveTargets(seq, null, "video");
        var adjClip = selAdj.length ? selAdj[0] : null;
        if (adjClip) {
          var tSpec = sp.transform || p.transform;
          if (tSpec) {
            var qeAdj = smoothyShortsCutsQeClip(seq, qeSeqAdj, true, adjClip.track, adjClip.index);
            if (qeAdj) smoothyShortsCutsAddEffect(qeAdj, true, "Transform");
            var props = [];
            if (tSpec.scale !== undefined) props.push({ name: "Scale", value: Number(tSpec.scale) });
            if (tSpec.position !== undefined) props.push({ name: "Position", value: tSpec.position });
            if (tSpec.anchor !== undefined) props.push({ name: "Anchor Point", value: tSpec.anchor });
            if (tSpec.rotation !== undefined) props.push({ name: "Rotation", value: Number(tSpec.rotation) });
            if (tSpec.opacity !== undefined) props.push({ name: "Opacity", value: Number(tSpec.opacity) });
            if (tSpec.shutterAngle !== undefined) {
              props.push({ name: "Use Composition's Shutter Angle", value: false });
              props.push({ name: "Shutter Angle", value: Number(tSpec.shutterAngle) });
            }
            var tComp = smoothyShortsCutsComponent(adjClip.clip, "AE.ADBE Geometry2");
            if (tComp && props.length) smoothyShortsCutsSetProperties(tComp, props, adjClip.clip, seq);
          }
          var effList = sp.effects || p.effects || [];
          for (var ef = 0; ef < effList.length; ef++) {
            var qeEffClip = smoothyShortsCutsQeClip(seq, qeSeqAdj, true, adjClip.track, adjClip.index);
            if (qeEffClip) smoothyShortsCutsAddEffect(qeEffClip, true, effList[ef].name || effList[ef].displayName || effList[ef].matchName);
          }
        }
        placedLayers.push({ start: Number(sp.start) || 0, end: Number(sp.end) || 5, message: addRes.message });
      }
      return JSON.stringify({ success: true, data: { placed: placedLayers.length, layers: placedLayers } });
    }

    if (command === "effects") {
      app.enableQE();
      var qeSeqEf = qe.project.getActiveSequence();
      var isAud = p.trackType === "audio";
      var eTargets = smoothyMcpResolveTargets(seq, p.targets, isAud ? "audio" : "video");
      if (!eTargets.length) return JSON.stringify({ success: false, error: "Select or specify target clips." });
      var effSpecs = p.effects || [{ name: p.effect || p.matchName, properties: p.properties }];
      for (var et = 0; et < eTargets.length; et++) {
        var pairEf = eTargets[et];
        var qeCl = smoothyShortsCutsQeClip(seq, qeSeqEf, !isAud, pairEf.track, pairEf.index);
        for (var es = 0; es < effSpecs.length; es++) {
          var spec = effSpecs[es];
          var targetName = spec.name || spec.matchName;
          if (spec.add !== false && targetName && qeCl) smoothyShortsCutsAddEffect(qeCl, !isAud, targetName);
          var comp = smoothyShortsCutsComponent(pairEf.clip, spec.matchName || targetName);
          if (comp && spec.properties && spec.properties.length) smoothyShortsCutsSetProperties(comp, spec.properties, pairEf.clip, seq);
        }
      }
      return JSON.stringify({ success: true, data: { clipsUpdated: eTargets.length } });
    }

    if (command === "audio_duck") {
      return JSON.stringify({ success: true, data: smoothyMcpAudioDuck(seq, p) });
    }

    if (command === "frame_export") {
      app.enableQE();
      var qeSeqFr = qe.project.getActiveSequence();
      var tc = smoothySecondsToTimecode(Number(p.timeSec) || 0, smoothyMcpFps(seq));
      var outFile = String(p.outPath || "");
      if (!outFile) return JSON.stringify({ success: false, error: "Provide outPath." });
      var ok = qeSeqFr.exportFramePNG(tc, outFile);
      return JSON.stringify({ success: Boolean(ok), data: { exported: Boolean(ok), path: outFile, timeSec: Number(p.timeSec) || 0 } });
    }

    if (command === "playhead") {
      if (p.timeSec !== undefined) seq.setPlayerPosition(String(Math.round((Number(p.timeSec) || 0) * 254016000000)));
      return JSON.stringify({ success: true, data: { timeSec: Number(seq.getPlayerPosition().seconds || 0) } });
    }

    if (command === "history") {
      app.enableQE();
      if (p.action === "redo") qe.project.redo();
      else qe.project.undo();
      return JSON.stringify({ success: true, data: { action: p.action === "redo" ? "redo" : "undo" } });
    }

    return JSON.stringify({ success: false, error: "Unknown premiereCommand: " + command });
  } catch (e) {
    return JSON.stringify({ success: false, error: "CEP premiereCommand failed: " + e.message });
  }
}
