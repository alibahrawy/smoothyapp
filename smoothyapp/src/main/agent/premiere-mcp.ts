/**
 * Premiere Pro MCP Engine (`smoothy_premiere` and `smoothy_shortscuts`).
 *
 * Gives external coding agents human-style in-place editing inside the live
 * Premiere Pro timeline (via whichever bridge mode—CEP or UXP—the user chose
 * in Settings), plus full access to the user's ShortsCuts deck and `.prfpset`
 * presets.
 *
 * All bridge/Premiere dependencies are injected via `PremiereBridgeDeps` so
 * existing agent unit tests remain isolated from Electron and WebSocket state.
 */

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { loadSharp } from '../lazy-deps';
import {
  buildProCaptionPayload,
  freeProCaptionStyle,
  FREE_PRO_CAPTION_TEMPLATE,
  proCaptionTemplateOf,
  type ProCaptionStyle
} from '../captions/pro-captions';
import type { AgentResult } from './types';

export interface PremiereBridgeDeps {
  getBridgeStatus: () => {
    mode: 'cep' | 'uxp';
    connected: boolean;
    activeType: string | null;
    activeVersion: string | null;
    cepConnected: boolean;
    uxpConnected: boolean;
  };
  getActiveNLE: () => 'premiere' | 'resolve' | null;
  runCommand: (command: string, params?: Record<string, unknown>, timeoutMs?: number) => Promise<any>;
  getShortsCutsDeck?: () => {
    config?: { deck?: any[] };
    pro?: boolean;
    freeKeys?: number;
  };
  applyShortsCut?: (cut: any) => Promise<any>;
  listUserPresets?: () => { presets: any[]; errors: string[] };
  getUserPreset?: (id: string) => any;
  sendProCaptions?: (payload: { sequenceId?: string; template?: string; captions: unknown[]; style: unknown }) => Promise<any>;
  hasPro?: () => boolean;
}

export interface PremiereMcpDeps {
  premiere?: PremiereBridgeDeps | null;
  readRoots: () => string[];
  within: (file: string, roots: string[]) => boolean;
  requestApproval: (tool: string, args: Record<string, unknown>) => Promise<boolean>;
  trackTool?: (id: string) => void;
  getSequenceInfo?: () => any;
}

const ok = (data: unknown): AgentResult => ({ ok: true, data });
const fail = (code: any, message: string, next?: string): AgentResult => ({ ok: false, error: { code, message, next } });

const CUT_ACTIONS = new Set(['place_master', 'cut_in_place', 'trim_roll', 'clip_ops']);
const POLISH_ACTIONS = new Set(['transitions', 'adjustment_layer', 'effects', 'audio_duck', 'captions_animated']);
const READONLY_PREMIERE_ACTIONS = new Set(['status', 'project_inspect', 'sequence_inspect', 'effects_list', 'frame_export']);

function computeEyeAnchoredTransform(span: any): any {
  const t = span?.transform ? { ...span.transform } : null;
  if (!t) return null;
  const anchor = Array.isArray(t.eyeAnchor) ? t.eyeAnchor : (Array.isArray(span?.eyeAnchor) ? span.eyeAnchor : null);
  if (anchor && anchor.length >= 2 && t.position === undefined) {
    const ex = Math.min(1, Math.max(0, Number(anchor[0]) || 0.5));
    const ey = Math.min(1, Math.max(0, Number(anchor[1]) || 0.44));
    const scalePct = Number(t.scale) || 100;
    const zoom = Math.max(1, scalePct / 100);
    // Keep the eye point centered/upper-third inside Premiere's normalized Transform space.
    const posX = Number((0.5 + (zoom - 1) * (0.5 - ex) / zoom).toFixed(4));
    const posY = Number((0.5 + (zoom - 1) * (0.44 - ey) / zoom).toFixed(4));
    t.position = [posX, posY];
  }
  return t;
}

export class PremiereMcpEngine {
  constructor(private readonly deps: PremiereMcpDeps) {}

  private requireBridge(requireConnected = true): PremiereBridgeDeps {
    if (!this.deps.premiere) {
      throw Object.assign(new Error('Premiere Pro bridge is not configured.'), { code: 'E_EDITOR_OFFLINE' });
    }
    if (this.deps.premiere.getActiveNLE() === 'resolve') {
      throw Object.assign(new Error('Active editor is set to Resolve Free. Switch to Premiere Pro in Settings → Premiere & Resolve.'), { code: 'E_EDITOR_OFFLINE' });
    }
    const status = this.deps.premiere.getBridgeStatus();
    if (requireConnected && !status.connected) {
      const hint = status.mode === 'uxp'
        ? 'Open Plugins → SmoothyEdit UXP inside Premiere Pro.'
        : 'Open Window → Extensions → SmoothyEdit inside Premiere Pro.';
      throw Object.assign(new Error(`Premiere Pro (${status.mode.toUpperCase()} bridge) is not connected. ${hint}`), { code: 'E_EDITOR_OFFLINE' });
    }
    return this.deps.premiere;
  }

  private async runBridgeCommand(command: string, params: Record<string, unknown> = {}, timeoutMs = 60000): Promise<any> {
    const bridge = this.requireBridge(true);
    const res = await bridge.runCommand(command, params, timeoutMs);
    if (!res?.success) {
      const errCode = res?.code === 'NO_ADJUSTMENT_LAYER' ? 'E_BAD_REQUEST' : (res?.code || 'E_PREMIERE');
      throw Object.assign(new Error(res?.error || `Premiere command "${command}" failed.`), { code: errCode });
    }
    return res.data !== undefined ? res.data : res;
  }

  private async readClipsInput(clipsInput: unknown): Promise<{ source?: string; keepRanges: any[] }> {
    let raw: any = clipsInput;
    if (typeof clipsInput === 'string') {
      const real = await fs.realpath(path.resolve(clipsInput)).catch(() => '');
      if (!real) throw Object.assign(new Error(`clips file not found: ${clipsInput}`), { code: 'E_NOT_FOUND' });
      if (!this.deps.within(real, this.deps.readRoots())) {
        throw Object.assign(new Error('clips file is outside readable folders.'), { code: 'E_PATH_DENIED' });
      }
      raw = JSON.parse(await fs.readFile(real, 'utf8'));
    }
    const list = Array.isArray(raw) ? raw : raw?.clips;
    if (!Array.isArray(list) || !list.length) {
      throw Object.assign(new Error('clips must be a non-empty clip array or clips.json path.'), { code: 'E_BAD_REQUEST' });
    }
    const source = raw?.source || list[0]?.source || list[0]?.path;
    const keepRanges = list
      .map((c: any, idx: number) => ({
        name: String(c?.id || c?.name || `Cut ${idx + 1}`),
        srcIn: Number(c?.srcIn ?? c?.in ?? 0),
        srcOut: Number(c?.srcOut ?? c?.out ?? 0),
        jCutSec: Number(c?.jCutSec || 0),
        lCutSec: Number(c?.lCutSec || 0)
      }))
      .filter((c: any) => Number.isFinite(c.srcIn) && Number.isFinite(c.srcOut) && c.srcOut > c.srcIn);
    if (!keepRanges.length) {
      throw Object.assign(new Error('No valid positive-duration clips found in clips list.'), { code: 'E_BAD_REQUEST' });
    }
    return { source: source ? String(source) : undefined, keepRanges };
  }

  async runPremiere(input: any): Promise<AgentResult> {
    const action = String(input?.action || '');
    if (!action) {
      return fail('E_BAD_REQUEST', 'Provide an action for smoothy_premiere.', 'Call status, project_inspect, sequence_inspect, cut_in_place, adjustment_layer, transitions, effects, or audio_duck.');
    }

    try {
      if (action === 'status') {
        const bridge = this.requireBridge(false);
        const runtime = bridge.getBridgeStatus();
        if (!runtime.connected) {
          return ok({
            mode: runtime.mode,
            connected: false,
            activeNLE: bridge.getActiveNLE(),
            cepConnected: runtime.cepConnected,
            uxpConnected: runtime.uxpConnected,
            next: runtime.mode === 'uxp'
              ? 'Open Plugins → SmoothyEdit UXP in Premiere Pro.'
              : 'Open Window → Extensions → SmoothyEdit in Premiere Pro.'
          });
        }
        const hostStatus = await this.runBridgeCommand('status', {}, 15000);
        return ok({ ...runtime, ...hostStatus });
      }

      if (action === 'project_inspect' || action === 'sequence_inspect' || action === 'effects_list') {
        const data = await this.runBridgeCommand(action, {
          includeEffects: Boolean(input?.includeEffects),
          query: input?.query
        }, 30000);
        return ok(data);
      }

      if (action === 'frame_export') {
        const timeSec = Math.max(0, Number(input?.timeSec ?? input?.time ?? 0) || 0);
        const width = Math.min(1920, Math.max(160, Number(input?.width) || 960));
        const tmpPng = path.join(os.tmpdir(), `smoothy-ppro-frame-${process.pid}-${Date.now()}.png`);
        try {
          await this.runBridgeCommand('frame_export', { timeSec, outPath: tmpPng }, 30000);
          const sharp = await loadSharp();
          const buf = await sharp(tmpPng).resize({ width, withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer();
          return {
            ok: true,
            data: { timeSec, width, exported: true },
            imageDataUrl: `data:image/jpeg;base64,${buf.toString('base64')}`
          };
        } finally {
          await fs.unlink(tmpPng).catch(() => {});
        }
      }

      if (!READONLY_PREMIERE_ACTIONS.has(action)) {
        const validMutating = new Set([
          'sequence_duplicate', 'sequence_open', 'project_organize', 'place_master',
          'cut_in_place', 'trim_roll', 'clip_ops', 'transitions',
          'adjustment_layer', 'effects', 'audio_duck', 'captions_animated',
          'playhead', 'history'
        ]);
        if (!validMutating.has(action)) {
          return fail('E_BAD_REQUEST', `Unknown smoothy_premiere action: ${action}`);
        }
        const bridge = this.requireBridge(true);
        const approved = await this.deps.requestApproval('smoothy_premiere.edit', {
          action,
          bridge: bridge.getBridgeStatus().mode,
          summary: `Premiere Pro: ${action}`
        });
        if (!approved) {
          return fail('E_APPROVAL_TIMEOUT', 'The editor did not approve this Premiere timeline edit.', 'Approve in the Smoothy window (or allow for this session).');
        }
      }

      if (action === 'captions_animated') {
        const bridge = this.requireBridge(true);
        if (!bridge.sendProCaptions) {
          return fail('E_INTERNAL', 'Animated captions sender is unavailable.');
        }
        const rawCaptions = Array.isArray(input?.captions) ? input.captions : [];
        if (!rawCaptions.length) {
          return fail('E_BAD_REQUEST', 'Provide captions: [{startTime, endTime, text, words?}].');
        }
        const formatted = rawCaptions.map((c: any) => ({
          startTime: Number(c?.startTime ?? c?.start ?? 0),
          endTime: Number(c?.endTime ?? c?.end ?? 0),
          text: String(c?.text ?? ''),
          words: Array.isArray(c?.words) ? c.words : undefined
        }));
        const proAllowed = bridge.hasPro ? bridge.hasPro() : true;
        const requestedStyle: Partial<ProCaptionStyle> = input?.style && typeof input.style === 'object' ? input.style : {};
        const effectiveStyle: Partial<ProCaptionStyle> = proAllowed
          ? requestedStyle
          : { ...freeProCaptionStyle(requestedStyle), template: FREE_PRO_CAPTION_TEMPLATE };
        const requestedTemplate = proCaptionTemplateOf(requestedStyle);
        if (!proAllowed && requestedStyle.template && requestedTemplate !== FREE_PRO_CAPTION_TEMPLATE) {
          return fail('E_PRO_REQUIRED', `Caption style "${requestedTemplate}" requires Smoothy Pro. Use Outline ("stroke-highlight") on the free plan.`);
        }
        const payload = buildProCaptionPayload(formatted, effectiveStyle);
        const seqInfo = this.deps.getSequenceInfo?.();
        const res = await bridge.sendProCaptions({
          sequenceId: input?.sequenceId || seqInfo?.id,
          ...payload
        });
        if (!res?.success) {
          return fail('E_PREMIERE', res?.error || 'Premiere could not place animated captions.');
        }
        this.deps.trackTool?.('agent_premiere_polish');
        return ok(res);
      }

      let params: Record<string, unknown> = { ...(input || {}) };
      delete params.action;

      if (action === 'cut_in_place' && input?.clips) {
        const parsed = await this.readClipsInput(input.clips);
        params = {
          ...params,
          path: input?.path || parsed.source,
          keepRanges: parsed.keepRanges
        };
        delete params.clips;
      }

      if (action === 'adjustment_layer') {
        const spans = Array.isArray(input?.spans) && input.spans.length
          ? input.spans.map((sp: any) => ({ ...sp, transform: computeEyeAnchoredTransform(sp) || sp.transform }))
          : undefined;
        const topTransform = computeEyeAnchoredTransform(input);
        params = {
          ...params,
          ...(spans ? { spans } : {}),
          ...(topTransform ? { transform: topTransform } : {})
        };
      }

      const data = await this.runBridgeCommand(action, params, action === 'cut_in_place' ? 180000 : 60000);
      if (CUT_ACTIONS.has(action)) this.deps.trackTool?.('agent_premiere_cut');
      else if (POLISH_ACTIONS.has(action)) this.deps.trackTool?.('agent_premiere_polish');
      return ok(data);
    } catch (error: any) {
      if (typeof error?.code === 'string' && error.code.startsWith('E_')) {
        return fail(error.code, error.message);
      }
      return fail('E_INTERNAL', error instanceof Error ? error.message : 'Premiere command failed.');
    }
  }

  async runShortsCuts(input: any): Promise<AgentResult> {
    const action = String(input?.action || '');
    if (!action) {
      return fail('E_BAD_REQUEST', 'Provide an action for smoothy_shortscuts: list | inspect_preset | apply.');
    }
    try {
      const bridge = this.requireBridge(action === 'apply');
      const deckState = bridge.getShortsCutsDeck?.() || { config: { deck: [] }, pro: true, freeKeys: 6 };
      const deck = Array.isArray(deckState.config?.deck) ? deckState.config!.deck : [];
      const isPro = deckState.pro !== false;
      const freeLimit = Number(deckState.freeKeys) || 6;
      const presetCatalog = bridge.listUserPresets?.() || { presets: [], errors: [] };

      if (action === 'list') {
        const q = String(input?.query || '').trim().toLowerCase();
        const mappedDeck = deck
          .map((item: any, idx: number) => ({
            id: item.id,
            label: item.label,
            kind: item.kind,
            target: item.target,
            edge: item.edge,
            duration: item.duration,
            proLocked: !isPro && (idx >= freeLimit || item.kind === 'unnest' || item.kind === 'motion-to-transform')
          }))
          .filter((it: any) => !q || `${it.label} ${it.kind} ${it.target}`.toLowerCase().includes(q));
        const mappedPresets = (presetCatalog.presets || [])
          .filter((p: any) => !q || `${p.name} ${p.folder}`.toLowerCase().includes(q));
        return ok({
          deck: mappedDeck,
          premierePresets: mappedPresets,
          errors: presetCatalog.errors?.length ? presetCatalog.errors : undefined
        });
      }

      if (action === 'inspect_preset') {
        const wanted = String(input?.id || input?.premierePresetId || input?.name || '').trim();
        if (!wanted) return fail('E_BAD_REQUEST', 'Provide id or name for inspect_preset.');
        const deckItem = deck.find((d: any) => d.id === wanted || String(d.label || '').toLowerCase() === wanted.toLowerCase());
        if (deckItem) return ok({ source: 'deck', item: deckItem });
        const byId = bridge.getUserPreset?.(wanted);
        if (byId) return ok({ source: 'premiere', preset: byId });
        const byName = (presetCatalog.presets || []).find((p: any) => String(p.name || '').toLowerCase() === wanted.toLowerCase());
        if (byName) return ok({ source: 'premiere', preset: bridge.getUserPreset?.(byName.id) || byName });
        return fail('E_NOT_FOUND', `Preset or ShortsCut "${wanted}" was not found.`);
      }

      if (action === 'apply') {
        let cut: any = null;
        if (input?.id || input?.label) {
          const needle = String(input.id || input.label).toLowerCase();
          const idx = deck.findIndex((d: any) => String(d.id || '').toLowerCase() === needle || String(d.label || '').toLowerCase() === needle);
          if (idx < 0) return fail('E_NOT_FOUND', `ShortsCut "${input.id || input.label}" was not found in the deck.`);
          const item = deck[idx];
          if (!isPro && (idx >= freeLimit || item.kind === 'unnest' || item.kind === 'motion-to-transform')) {
            return fail('E_PRO_REQUIRED', `ShortsCut "${item.label}" requires Smoothy Pro.`);
          }
          cut = { kind: item.kind, target: item.target, edge: item.edge, duration: item.duration, preset: item.preset, label: item.label };
        } else if (input?.premierePresetId || input?.presetName) {
          const needle = String(input.premierePresetId || input.presetName);
          let found = bridge.getUserPreset?.(needle);
          if (!found) {
            const match = (presetCatalog.presets || []).find((p: any) => String(p.name || '').toLowerCase() === needle.toLowerCase());
            if (match) found = bridge.getUserPreset?.(match.id);
          }
          if (!found) return fail('E_NOT_FOUND', `Premiere preset "${needle}" was not found.`);
          cut = { kind: 'preset', target: found.name, preset: found.preset, label: found.name };
        } else if (input?.kind) {
          if (!isPro && (input.kind === 'unnest' || input.kind === 'motion-to-transform')) {
            return fail('E_PRO_REQUIRED', `ShortsCut kind "${input.kind}" requires Smoothy Pro.`);
          }
          cut = {
            kind: input.kind,
            target: input.target || '',
            edge: input.edge,
            duration: input.duration,
            preset: input.preset
          };
        } else {
          return fail('E_BAD_REQUEST', 'Provide id/label, premierePresetId/presetName, or kind/target for smoothy_shortscuts apply.');
        }

        const approved = await this.deps.requestApproval('smoothy_premiere.edit', {
          action: 'apply_shortscut',
          label: cut.label || cut.target || cut.kind
        });
        if (!approved) return fail('E_APPROVAL_TIMEOUT', 'The editor did not approve applying this ShortsCut.');

        if (input?.adjustmentSpan && typeof input.adjustmentSpan === 'object') {
          await this.runBridgeCommand('adjustment_layer', {
            start: Number(input.adjustmentSpan.start) || 0,
            end: Number(input.adjustmentSpan.end) || ((Number(input.adjustmentSpan.start) || 0) + 5),
            trackIndex: input.adjustmentSpan.trackIndex
          });
        } else if (Array.isArray(input?.targets) && input.targets.length) {
          await this.runBridgeCommand('clip_ops', {
            ops: [{ op: 'select', targets: input.targets, selected: true }]
          });
        }

        if (!bridge.applyShortsCut) return fail('E_INTERNAL', 'applyShortsCut handler is unavailable.');
        const res = await bridge.applyShortsCut(cut);
        if (!res?.success) return fail('E_PREMIERE', res?.error || 'Premiere could not apply the ShortsCut.');
        this.deps.trackTool?.('agent_shortscuts_apply');
        return ok(res);
      }

      return fail('E_BAD_REQUEST', `Unknown smoothy_shortscuts action: ${action}`);
    } catch (error: any) {
      if (typeof error?.code === 'string' && error.code.startsWith('E_')) {
        return fail(error.code, error.message);
      }
      return fail('E_INTERNAL', error instanceof Error ? error.message : 'ShortsCuts action failed.');
    }
  }
}
