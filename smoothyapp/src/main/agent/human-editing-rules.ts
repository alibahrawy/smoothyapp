/**
 * Human Editing Rules Store (in-memory only, server-delivered).
 *
 * The editing playbook is kept strictly server-side behind an authenticated
 * Smoothy Pro endpoint (`/api/agent/editing-rules`) and cached in memory only.
 * It is never bundled into the desktop app, never written to disk, and never
 * exposed in the app UI.
 */

import fs from 'node:fs/promises';
import path from 'node:path';

export interface HumanEditingRulesSnapshot {
  markdown: string;
  updatedAt: string;
  bytes: number;
}

export interface HumanEditingRulesOptions {
  apiBaseUrl?: string;
  getAuthToken?: () => string | null;
  allowed?: () => boolean;
  fetcher?: (url: string, init?: { headers?: Record<string, string> }) => Promise<{ ok: boolean; status: number; json(): Promise<any> }>;
  ttlMs?: number;
}

const DEFAULT_API_BASE = 'https://smoothyedit.com';
const DEFAULT_TTL_MS = 60 * 60 * 1000;

export class HumanEditingRulesStore {
  private readonly legacyFile: string;
  private readonly apiBaseUrl: string;
  private readonly getAuthToken: () => string | null;
  private readonly allowed: () => boolean;
  private readonly fetcher: NonNullable<HumanEditingRulesOptions['fetcher']>;
  private readonly ttlMs: number;
  private cached: { token: string; snapshot: HumanEditingRulesSnapshot; fetchedAt: number } | null = null;
  private inflight: Promise<HumanEditingRulesSnapshot | null> | null = null;

  constructor(agentDir: string, options: HumanEditingRulesOptions = {}) {
    this.legacyFile = path.join(agentDir, 'human-editing-rules.md');
    this.apiBaseUrl = (options.apiBaseUrl || DEFAULT_API_BASE).replace(/\/+$/, '');
    this.getAuthToken = options.getAuthToken || (() => null);
    this.allowed = options.allowed || (() => true);
    this.fetcher = options.fetcher || (globalThis.fetch as unknown as NonNullable<HumanEditingRulesOptions['fetcher']>);
    this.ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
  }

  /** Remove any legacy on-disk `.md` file from earlier dev builds. */
  async purgeLegacyFile(): Promise<void> {
    await fs.unlink(this.legacyFile).catch(() => {});
  }

  clear(): void {
    this.cached = null;
    this.inflight = null;
  }

  async get(): Promise<HumanEditingRulesSnapshot> {
    if (!this.allowed()) {
      this.clear();
      return { markdown: '', updatedAt: new Date(0).toISOString(), bytes: 0 };
    }
    const token = this.getAuthToken()?.trim() || '';
    if (!token) {
      this.clear();
      return { markdown: '', updatedAt: new Date(0).toISOString(), bytes: 0 };
    }
    const now = Date.now();
    if (this.cached && this.cached.token === token && now - this.cached.fetchedAt < this.ttlMs) {
      return this.cached.snapshot;
    }
    if (!this.inflight) {
      this.inflight = this.fetchFromServer(token).finally(() => {
        this.inflight = null;
      });
    }
    const snap = await this.inflight;
    if (snap) return snap;
    return this.cached && this.cached.token === token
      ? this.cached.snapshot
      : { markdown: '', updatedAt: new Date(0).toISOString(), bytes: 0 };
  }

  private async fetchFromServer(token: string): Promise<HumanEditingRulesSnapshot | null> {
    try {
      const res = await this.fetcher(`${this.apiBaseUrl}/api/agent/editing-rules`, {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json'
        }
      });
      if (!res.ok) return null;
      const body = await res.json();
      const markdown = typeof body?.markdown === 'string' ? body.markdown.trim() : '';
      if (!markdown) return null;
      const snapshot: HumanEditingRulesSnapshot = {
        markdown,
        updatedAt: new Date().toISOString(),
        bytes: Buffer.byteLength(markdown, 'utf8')
      };
      this.cached = { token, snapshot, fetchedAt: Date.now() };
      return snapshot;
    } catch {
      return null;
    }
  }
}
