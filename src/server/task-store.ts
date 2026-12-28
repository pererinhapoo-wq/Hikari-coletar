/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs';
import path from 'node:path';
import { getStore } from '@netlify/blobs';
import type {
  CollectorControlSignal,
  CollectorExecutionMode,
  CollectorJobState,
  CollectorLockRecord,
} from '../lib/types';

export const DEFAULT_LOCK_LEASE_MS = 120_000; // 2 minutes (renewed every batch)
const BLOB_STORE_NAME = 'koma-catalog';
const LOCK_KEY = 'collector-lock.json';
const INDEX_KEY = 'collector-tasks-index.json';
const TASK_PREFIX = 'collector-tasks/';

export interface TaskIndexRecord {
  activeTaskId: string | null;
  recentTaskIds: string[];
  updatedAt: string;
}

export type StorageBackendKind = 'netlify-blobs' | 'local-fallback';

interface LocalFallbackEntry {
  value: string;
  etag: string;
}

// Local dev/test fallback directory (NOT used as permanent storage on Netlify!)
const LOCAL_FALLBACK_DIR = path.resolve(process.cwd(), '.collector-state');
const localMemoryFallback = new Map<string, LocalFallbackEntry>();
let etagCounter = 1;

function nextEtag(): string {
  return `local-${process.pid}-${Date.now()}-${etagCounter++}`;
}

export function isNetlifyRuntime(): boolean {
  return Boolean(
    process.env.NETLIFY ||
      process.env.NETLIFY_LOCAL ||
      process.env.NETLIFY_SITE_ID ||
      process.env.NETLIFY_API_TOKEN ||
      (globalThis as Record<string, unknown>).netlifyBlobsContext,
  );
}

export function getExecutionMode(): CollectorExecutionMode {
  return isNetlifyRuntime() && Boolean(process.env.URL || process.env.DEPLOY_URL || process.env.NETLIFY)
    ? 'netlify-background'
    : 'local-worker';
}

export function getStorageBackend(): StorageBackendKind {
  return isNetlifyRuntime() ? 'netlify-blobs' : 'local-fallback';
}

function getBlobsStore() {
  if (!isNetlifyRuntime()) return null;
  try {
    return getStore({ name: BLOB_STORE_NAME, consistency: 'strong' });
  } catch {
    return null;
  }
}

function localFallbackPath(key: string): string {
  return path.join(LOCAL_FALLBACK_DIR, key.replace(/\//g, '__'));
}

function readLocalFallback(key: string): { text: string; etag: string } | null {
  const inMem = localMemoryFallback.get(key);
  if (inMem) return { text: inMem.value, etag: inMem.etag };
  try {
    const fp = localFallbackPath(key);
    if (fs.existsSync(fp)) {
      const text = fs.readFileSync(fp, 'utf8');
      const etag = nextEtag();
      localMemoryFallback.set(key, { value: text, etag });
      return { text, etag };
    }
  } catch {}
  return null;
}

function writeLocalFallback(
  key: string,
  value: string,
  opts?: { onlyIfNew?: boolean; onlyIfMatch?: string },
): { modified: boolean; etag: string } {
  const existing = readLocalFallback(key);
  if (opts?.onlyIfNew && existing !== null) {
    return { modified: false, etag: existing.etag };
  }
  if (opts?.onlyIfMatch && (!existing || existing.etag !== opts.onlyIfMatch)) {
    return { modified: false, etag: existing?.etag || '' };
  }
  const etag = nextEtag();
  localMemoryFallback.set(key, { value, etag });
  try {
    if (!fs.existsSync(LOCAL_FALLBACK_DIR)) {
      fs.mkdirSync(LOCAL_FALLBACK_DIR, { recursive: true });
    }
    const fp = localFallbackPath(key);
    const tmp = `${fp}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, value, 'utf8');
    fs.renameSync(tmp, fp);
  } catch {}
  return { modified: true, etag };
}

function deleteLocalFallback(key: string): void {
  localMemoryFallback.delete(key);
  try {
    const fp = localFallbackPath(key);
    if (fs.existsSync(fp)) fs.unlinkSync(fp);
  } catch {}
}

async function rawGetWithEtag(key: string): Promise<{ text: string; etag: string | null } | null> {
  const store = getBlobsStore();
  if (store) {
    try {
      const res = await store.getWithMetadata(key, { type: 'text' });
      if (!res || res.data === null || res.data === undefined) return null;
      return { text: res.data, etag: res.etag ?? null };
    } catch (err) {
      console.warn(`[TaskStore] Error reading ${key} from Netlify Blobs:`, err);
      return null;
    }
  }
  return readLocalFallback(key);
}

async function rawSet(
  key: string,
  value: string,
  opts?: { onlyIfNew?: boolean; onlyIfMatch?: string },
): Promise<{ modified: boolean }> {
  const store = getBlobsStore();
  if (store) {
    const res = await store.set(
      key,
      value,
      opts?.onlyIfNew
        ? { onlyIfNew: true }
        : opts?.onlyIfMatch
          ? { onlyIfMatch: opts.onlyIfMatch }
          : undefined,
    );
    return { modified: res.modified };
  }
  const res = writeLocalFallback(key, value, opts);
  return { modified: res.modified };
}

async function rawDelete(key: string): Promise<void> {
  const store = getBlobsStore();
  if (store) {
    try {
      await store.delete(key);
    } catch {}
    return;
  }
  deleteLocalFallback(key);
}

function taskKey(taskId: string): string {
  return `${TASK_PREFIX}${taskId}.json`;
}

export class CollectorTaskStore {
  public async getIndex(): Promise<TaskIndexRecord> {
    const raw = await rawGetWithEtag(INDEX_KEY);
    if (!raw) {
      return { activeTaskId: null, recentTaskIds: [], updatedAt: new Date().toISOString() };
    }
    try {
      const parsed = JSON.parse(raw.text) as Partial<TaskIndexRecord>;
      return {
        activeTaskId: parsed.activeTaskId ?? null,
        recentTaskIds: Array.isArray(parsed.recentTaskIds) ? parsed.recentTaskIds : [],
        updatedAt: parsed.updatedAt ?? new Date().toISOString(),
      };
    } catch {
      return { activeTaskId: null, recentTaskIds: [], updatedAt: new Date().toISOString() };
    }
  }

  private async saveIndex(index: TaskIndexRecord): Promise<void> {
    index.updatedAt = new Date().toISOString();
    if (index.recentTaskIds.length > 30) {
      index.recentTaskIds = index.recentTaskIds.slice(0, 30);
    }
    await rawSet(INDEX_KEY, JSON.stringify(index, null, 2));
  }

  public async saveTask(task: CollectorJobState): Promise<void> {
    task.updatedAt = new Date().toISOString();
    await rawSet(taskKey(task.id), JSON.stringify(task, null, 2));

    const index = await this.getIndex();
    index.recentTaskIds = [task.id, ...index.recentTaskIds.filter((id) => id !== task.id)].slice(0, 30);

    const isActive = task.status === 'queued' || task.status === 'running';
    if (isActive) {
      index.activeTaskId = task.id;
    } else if (index.activeTaskId === task.id) {
      index.activeTaskId = null;
    }
    await this.saveIndex(index);
  }

  public async getTask(taskId: string): Promise<CollectorJobState | null> {
    const raw = await rawGetWithEtag(taskKey(taskId));
    if (!raw) return null;
    try {
      return JSON.parse(raw.text) as CollectorJobState;
    } catch {
      return null;
    }
  }

  public async listTasks(limit = 15): Promise<CollectorJobState[]> {
    const index = await this.getIndex();
    const ids = index.recentTaskIds.slice(0, limit);
    const results = await Promise.all(ids.map((id) => this.getTask(id)));
    return results.filter((t): t is CollectorJobState => t !== null);
  }

  public async getActiveTask(): Promise<CollectorJobState | null> {
    const index = await this.getIndex();
    if (index.activeTaskId) {
      const task = await this.getTask(index.activeTaskId);
      if (task && (task.status === 'queued' || task.status === 'running')) {
        return task;
      }
    }
    const recent = await this.listTasks(10);
    return recent.find((t) => t.status === 'queued' || t.status === 'running') ?? null;
  }

  public async getLatestTask(): Promise<CollectorJobState | null> {
    const active = await this.getActiveTask();
    if (active) return active;
    const recent = await this.listTasks(1);
    return recent[0] ?? null;
  }

  public async setControlSignal(
    taskId: string,
    signal: CollectorControlSignal,
  ): Promise<CollectorJobState | null> {
    const task = await this.getTask(taskId);
    if (!task) return null;
    task.controlSignal = signal;
    if (signal === 'pause' && (task.status === 'queued' || task.status === 'running')) {
      task.message = 'Pausa solicitada — aguardando conclusão segura do lote atual.';
    } else if (signal === 'cancel' && (task.status === 'queued' || task.status === 'running')) {
      task.message = 'Cancelamento solicitado — encerrando após salvar progresso.';
    }
    await this.saveTask(task);
    return task;
  }

  public async getLock(): Promise<{ lock: CollectorLockRecord | null; isExpired: boolean; etag: string | null }> {
    const raw = await rawGetWithEtag(LOCK_KEY);
    if (!raw) return { lock: null, isExpired: false, etag: null };
    try {
      const lock = JSON.parse(raw.text) as CollectorLockRecord;
      const expiresAtMs = Date.parse(lock.leaseExpiresAt);
      const isExpired = !Number.isFinite(expiresAtMs) || expiresAtMs <= Date.now();
      return { lock, isExpired, etag: raw.etag };
    } catch {
      return { lock: null, isExpired: true, etag: raw.etag };
    }
  }

  /**
   * Acquires an atomic distributed lock using Netlify Blobs conditional writes (onlyIfNew / onlyIfMatch).
   * Prevents duplicate workers from executing concurrently across serverless instances.
   */
  public async acquireLock(
    taskId: string,
    workerId: string,
    executionMode: CollectorExecutionMode,
    leaseMs = DEFAULT_LOCK_LEASE_MS,
  ): Promise<{ acquired: boolean; holder?: CollectorLockRecord }> {
    const now = new Date();
    const lockPayload: CollectorLockRecord = {
      taskId,
      workerId,
      acquiredAt: now.toISOString(),
      heartbeatAt: now.toISOString(),
      leaseExpiresAt: new Date(now.getTime() + leaseMs).toISOString(),
      executionMode,
    };

    // Attempt atomic create first
    const createRes = await rawSet(LOCK_KEY, JSON.stringify(lockPayload), { onlyIfNew: true });
    if (createRes.modified) {
      return { acquired: true, holder: lockPayload };
    }

    // Lock already exists — inspect ownership & expiration
    const { lock, isExpired, etag } = await this.getLock();
    if (!lock) {
      const retryCreate = await rawSet(LOCK_KEY, JSON.stringify(lockPayload));
      return { acquired: retryCreate.modified, holder: lockPayload };
    }

    if (lock.taskId === taskId && lock.workerId === workerId) {
      const renewed = await this.renewLock(taskId, workerId, leaseMs);
      return { acquired: renewed, holder: renewed ? lockPayload : lock };
    }

    if (!isExpired) {
      return { acquired: false, holder: lock };
    }

    // Existing lock is stale (worker crashed / timed out) — atomically steal using ETag CAS
    if (etag) {
      const stealRes = await rawSet(LOCK_KEY, JSON.stringify(lockPayload), { onlyIfMatch: etag });
      if (stealRes.modified) {
        return { acquired: true, holder: lockPayload };
      }
      const after = await this.getLock();
      return { acquired: false, holder: after.lock ?? undefined };
    }

    await rawSet(LOCK_KEY, JSON.stringify(lockPayload));
    return { acquired: true, holder: lockPayload };
  }

  public async renewLock(
    taskId: string,
    workerId: string,
    leaseMs = DEFAULT_LOCK_LEASE_MS,
  ): Promise<boolean> {
    const { lock, etag } = await this.getLock();
    if (!lock || lock.taskId !== taskId || lock.workerId !== workerId) {
      return false;
    }
    const now = new Date();
    const updated: CollectorLockRecord = {
      ...lock,
      heartbeatAt: now.toISOString(),
      leaseExpiresAt: new Date(now.getTime() + leaseMs).toISOString(),
    };
    const res = await rawSet(LOCK_KEY, JSON.stringify(updated), etag ? { onlyIfMatch: etag } : undefined);
    return res.modified;
  }

  public async releaseLock(taskId?: string, workerId?: string): Promise<void> {
    if (taskId || workerId) {
      const { lock } = await this.getLock();
      if (!lock) return;
      if (taskId && lock.taskId !== taskId) return;
      if (workerId && lock.workerId !== workerId) return;
    }
    await rawDelete(LOCK_KEY);
  }

  public async findRecoverableTasks(): Promise<CollectorJobState[]> {
    const { lock, isExpired } = await this.getLock();
    const hasValidLock = Boolean(lock && !isExpired);
    const tasks = await this.listTasks(20);
    const nowMs = Date.now();

    return tasks.filter((t) => {
      if (t.controlSignal === 'pause' || t.controlSignal === 'cancel') return false;
      if (t.status === 'queued') {
        return !hasValidLock || lock?.taskId !== t.id;
      }
      if (t.status === 'running') {
        const leaseMs = t.leaseExpiresAt ? Date.parse(t.leaseExpiresAt) : 0;
        const leaseExpired = !Number.isFinite(leaseMs) || leaseMs <= nowMs;
        if (leaseExpired && (!hasValidLock || lock?.taskId !== t.id)) {
          return true;
        }
      }
      return false;
    });
  }

  public async clearAllTasks(): Promise<void> {
    const index = await this.getIndex();
    await Promise.all(index.recentTaskIds.map((id) => rawDelete(taskKey(id))));
    await rawDelete(INDEX_KEY);
    await rawDelete(LOCK_KEY);
  }
}

export const taskStore = new CollectorTaskStore();
