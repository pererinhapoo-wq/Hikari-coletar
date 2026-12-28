/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import crypto from 'node:crypto';
import { formatSeasonPt, getDisplayTitle } from '../lib/format';
import {
  IDENTITY_PROVIDER,
  SCHEMA_VERSION,
  type CalendarScheduleRecord,
  type CheckpointState,
  type CollectorExecutionMode,
  type CollectorJobScope,
  type CollectorJobState,
  type CollectorLockRecord,
  type CollectorLogEntry,
  type CollectorTaskError,
  type EpisodeBundleRecord,
  type MediaSeason,
  type SeasonGroupRecord,
} from '../lib/types';
import {
  KITSU_DEFAULT_CONCURRENCY,
  KITSU_MAX_PAGE_LIMIT,
  KitsuClient,
  normalizeKitsuAnime,
  normalizeKitsuCharacter,
  normalizeKitsuPerson,
  normalizeKitsuStudio,
  normalizeKitsuTag,
} from './kitsu';
import { TaizenClient } from './taizen';
import { isCheckpointCompatible, localStore } from './storage';
import {
  DEFAULT_LOCK_LEASE_MS,
  getExecutionMode,
  getStorageBackend,
  taskStore,
  type StorageBackendKind,
} from './task-store';

export interface StartJobOptions {
  scope: CollectorJobScope;
  maxPages?: number;
  perPage?: number;
  resume?: boolean;
  maxItems?: number;
  allEntities?: boolean;
  retryFailed?: boolean;
  vaLanguage?: string | null;
  includeAdult?: boolean;
  season?: MediaSeason;
  seasonYear?: number;
}

export interface SliceExecutionOptions {
  maxSliceMs?: number;
  executionMode?: CollectorExecutionMode;
  chainNextSliceOnNetlify?: boolean;
  /** Optional hook to simulate interruption during automated tests */
  stopAfterBatches?: number;
  /** Override Kitsu client for controlled tests */
  kitsuOverride?: KitsuClient;
}

export interface SliceExecutionResult {
  ok: boolean;
  taskId: string;
  status?: CollectorJobState['status'];
  skipped?: boolean;
  reason?: string;
  chained?: boolean;
  batchesExecuted?: number;
  error?: string;
}

export interface CastingsIngestStats {
  animeId: number;
  ok: boolean;
  pagesFetched: number;
  castingsReceived: number;
  charactersUpserted: number;
  peopleUpserted: number;
  voiceActorsLinked: number;
  mediaCharacterEdges: number;
  characterVoiceActorEdges: number;
  mediaStaffEdges: number;
  failedPages: number;
  error?: string;
}

export interface StaffIngestStats {
  animeId: number;
  ok: boolean;
  pagesFetched: number;
  staffReceived: number;
  peopleUpserted: number;
  mediaStaffEdges: number;
  failedPages: number;
  error?: string;
}

const DEFAULT_MAX_ATTEMPTS = 5;
const DEFAULT_SLICE_BUDGET_MS = 12 * 60 * 1000; // 12 min (3 min buffer before Netlify's 15-min Background Function cap)

function slugifyKey(input: string | null | undefined): string {
  const clean = (input || 'default')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return clean || 'default';
}

function hasNextKitsuPage(
  offset: number,
  pageLength: number,
  limit: number,
  metaCount: number,
  linksNext?: string,
): boolean {
  if (linksNext) return true;
  if (metaCount > 0) return offset + pageLength < metaCount;
  return pageLength === limit;
}

function recordTaskError(task: CollectorJobState, message: string, page?: number): void {
  const entry: CollectorTaskError = {
    at: new Date().toISOString(),
    message,
    page,
    attempt: task.attempts ?? 1,
  };
  task.errors = [entry, ...(task.errors || [])].slice(0, 50);
  task.lastError = message;
}

function appendTaskLog(task: CollectorJobState, level: CollectorLogEntry['level'], message: string): void {
  task.logs.unshift({
    at: new Date().toISOString(),
    level,
    message,
  });
  if (task.logs.length > 60) task.logs.length = 60;
  task.updatedAt = new Date().toISOString();
}

function addUniqueNumber(list: number[] | undefined, value: number): number[] {
  const base = list || [];
  if (!base.includes(value)) base.push(value);
  return base;
}

function getNetlifySiteUrl(): string | null {
  const raw = process.env.URL || process.env.DEPLOY_PRIME_URL || process.env.DEPLOY_URL;
  if (!raw) return null;
  return raw.replace(/\/+$/, '');
}

export function normalizeSeasonId(year: number, season: MediaSeason): string {
  return `${year}-${season}`;
}

export function linkAnimeToSeason(anime: { id: number; season: MediaSeason | null; seasonYear: number | null }): void {
  if (!anime.season || !anime.seasonYear) return;
  const seasonId = normalizeSeasonId(anime.seasonYear, anime.season);
  const nowIso = new Date().toISOString();
  const existingSeason = localStore.temporadas.get(seasonId) as SeasonGroupRecord | undefined;
  if (existingSeason) {
    if (!existingSeason.animeIds.includes(anime.id)) {
      existingSeason.animeIds.push(anime.id);
      existingSeason.animeCount = existingSeason.animeIds.length;
    }
    existingSeason.updatedAt = nowIso;
  } else {
    const newSeason: SeasonGroupRecord = {
      id: seasonId,
      year: anime.seasonYear,
      season: anime.season,
      labelPt: `${formatSeasonPt(anime.season)} ${anime.seasonYear}`,
      animeCount: 1,
      animeIds: [anime.id],
      updatedAt: nowIso,
    };
    localStore.temporadas.set(seasonId, newSeason);
  }

  const linkId = `${anime.id}-${seasonId}`;
  if (!localStore.animeTemporadas.has(linkId)) {
    localStore.animeTemporadas.set(linkId, {
      id: linkId,
      animeId: anime.id,
      seasonId,
    });
  }
}

export function buildEpisodeBundleFromAnime(anime: {
  id: number;
  idMal: number | null;
  title: { romaji: string | null; english: string | null };
  format: EpisodeBundleRecord['format'];
  status: EpisodeBundleRecord['status'];
  episodes: number | null;
  duration: number | null;
  nextAiringEpisode: { id: number; episode: number; airingAt: number } | null;
}): EpisodeBundleRecord {
  return {
    id: `media-${anime.id}`,
    mediaId: anime.id,
    idMal: anime.idMal,
    titleRomaji: anime.title.romaji,
    titleEnglish: anime.title.english,
    format: anime.format,
    status: anime.status,
    totalEpisodes: anime.episodes,
    durationMinutes: anime.duration,
    nextAiringEpisode: anime.nextAiringEpisode
      ? {
          id: anime.nextAiringEpisode.id,
          episode: anime.nextAiringEpisode.episode,
          airingAt: anime.nextAiringEpisode.airingAt,
        }
      : null,
    streamingEpisodes: [],
    airingScheduleIds: [],
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Ingests castings pages for a single Kitsu anime ID into localStore.
 * Strictly separates voiceActor=true (VoiceActorRecord + character_voice_actor)
 * from non-voice castings (media_staff only).
 */
export async function ingestCastingsForAnime(
  kitsu: KitsuClient,
  animeId: number,
  options?: { signal?: AbortSignal; vaLanguage?: string | null; maxPages?: number },
): Promise<CastingsIngestStats> {
  const limit = KITSU_MAX_PAGE_LIMIT;
  const maxPages = options?.maxPages ?? Infinity;
  const vaFilter = options?.vaLanguage ? options.vaLanguage.toUpperCase() : null;

  const stats: CastingsIngestStats = {
    animeId,
    ok: true,
    pagesFetched: 0,
    castingsReceived: 0,
    charactersUpserted: 0,
    peopleUpserted: 0,
    voiceActorsLinked: 0,
    mediaCharacterEdges: 0,
    characterVoiceActorEdges: 0,
    mediaStaffEdges: 0,
    failedPages: 0,
  };

  let offset = 0;
  let pageNum = 0;

  while (pageNum < maxPages) {
    if (options?.signal?.aborted) {
      stats.ok = false;
      stats.error = 'Operação cancelada.';
      break;
    }

    const res = await kitsu.fetchCastingsForAnime(animeId, offset, limit, options?.signal);
    if (!res.ok) {
      stats.ok = false;
      stats.failedPages++;
      stats.error = res.error || `Falha ao buscar castings de anime #${animeId} (offset=${offset})`;
      break;
    }

    pageNum++;
    stats.pagesFetched++;

    for (const inc of res.included || []) {
      const incId = parseInt(String(inc.id ?? ''), 10);
      if (!Number.isFinite(incId) || incId <= 0) continue;

      if (inc.type === 'characters') {
        const charRecord = normalizeKitsuCharacter(inc);
        charRecord.mediaIds = [animeId];
        localStore.upsertCharacter(charRecord);
        const storedChar = localStore.personagens.get(charRecord.id);
        if (storedChar && !storedChar.mediaIds.includes(animeId)) {
          storedChar.mediaIds.push(animeId);
        }
        stats.charactersUpserted++;
      } else if (inc.type === 'people') {
        const personRecord = normalizeKitsuPerson(inc);
        personRecord.mediaIds = [animeId];
        localStore.upsertPerson(personRecord);
        const storedPerson = localStore.pessoas.get(personRecord.id);
        if (storedPerson && !storedPerson.mediaIds.includes(animeId)) {
          storedPerson.mediaIds.push(animeId);
        }
        stats.peopleUpserted++;
      }
    }

    for (const casting of res.castings) {
      stats.castingsReceived++;
      const attrs = casting.attributes || {};
      const rawCharId = casting.relationships?.character?.data?.id;
      const rawPersonId = casting.relationships?.person?.data?.id;
      const charId = rawCharId ? parseInt(String(rawCharId), 10) : NaN;
      const personId = rawPersonId ? parseInt(String(rawPersonId), 10) : NaN;
      const hasValidChar = Number.isFinite(charId) && charId > 0 && localStore.personagens.has(charId);
      const hasValidPerson = Number.isFinite(personId) && personId > 0 && localStore.pessoas.has(personId);

      const language = typeof attrs.language === 'string' && attrs.language.trim() ? attrs.language.trim() : null;
      const roleText = typeof attrs.role === 'string' && attrs.role.trim() ? attrs.role.trim() : null;
      const isFeatured = Boolean(attrs.featured);
      const isVoiceActor = attrs.voiceActor === true;

      if (hasValidChar) {
        const charObj = localStore.personagens.get(charId);
        if (charObj && !charObj.mediaIds.includes(animeId)) {
          charObj.mediaIds.push(animeId);
        }
        const mcId = `mc-${animeId}-${charId}`;
        if (!localStore.relacoes.has(mcId)) {
          localStore.relacoes.set(mcId, {
            id: mcId,
            kind: 'media_character',
            mediaId: animeId,
            characterId: charId,
            staffId: null,
            studioId: null,
            targetMediaId: null,
            role: isFeatured ? 'MAIN' : 'SUPPORTING',
            language: null,
            isMain: isFeatured,
            relationType: null,
          });
          stats.mediaCharacterEdges++;
        }
      }

      if (isVoiceActor && hasValidPerson) {
        if (vaFilter && (!language || language.toUpperCase() !== vaFilter)) {
          continue;
        }
        const personObj = localStore.pessoas.get(personId)!;
        personObj.isVoiceActor = true;
        if (!personObj.mediaIds.includes(animeId)) {
          personObj.mediaIds.push(animeId);
        }
        if (language && !personObj.languageV2) {
          personObj.languageV2 = language;
        }
        const vaRole = roleText || 'Voice Actor';
        if (!personObj.roles.includes(vaRole)) {
          personObj.roles.push(vaRole);
        }

        localStore.upsertVoiceActor({
          id: personObj.id,
          staffId: personObj.id,
          source: 'kitsu',
          siteUrl: personObj.siteUrl,
          nameFull: personObj.name.full,
          nameNative: personObj.name.native,
          languageV2: language,
          languages: language ? [language] : [],
          imageLarge: personObj.image.large,
          imageMedium: personObj.image.medium,
          favourites: personObj.favourites,
          characterIds: hasValidChar ? [charId] : [],
          mediaIds: [animeId],
          collectedAt: new Date().toISOString(),
        });
        stats.voiceActorsLinked++;

        if (hasValidChar) {
          const cvaId = `cva-${animeId}-${charId}-${personId}-${slugifyKey(language)}`;
          if (!localStore.relacoes.has(cvaId)) {
            localStore.relacoes.set(cvaId, {
              id: cvaId,
              kind: 'character_voice_actor',
              mediaId: animeId,
              characterId: charId,
              staffId: personId,
              studioId: null,
              targetMediaId: null,
              role: vaRole,
              language,
              isMain: isFeatured,
              relationType: null,
            });
            stats.characterVoiceActorEdges++;
          }
        }
      } else if (hasValidPerson) {
        const personObj = localStore.pessoas.get(personId)!;
        if (!personObj.mediaIds.includes(animeId)) {
          personObj.mediaIds.push(animeId);
        }
        const staffRole = roleText || 'Staff';
        if (!personObj.roles.includes(staffRole)) {
          personObj.roles.push(staffRole);
        }
        const msfId = `msf-${animeId}-${personId}-${slugifyKey(staffRole)}`;
        if (!localStore.relacoes.has(msfId)) {
          localStore.relacoes.set(msfId, {
            id: msfId,
            kind: 'media_staff',
            mediaId: animeId,
            characterId: null,
            staffId: personId,
            studioId: null,
            targetMediaId: null,
            role: staffRole,
            language,
            isMain: null,
            relationType: null,
          });
          stats.mediaStaffEdges++;
        }
      }
    }

    if (res.castings.length === 0) break;
    if (!hasNextKitsuPage(offset, res.castings.length, limit, res.meta.count, res.links?.next)) {
      break;
    }
    offset += res.castings.length;
  }

  return stats;
}

/**
 * Ingests technical staff pages (/anime/{id}/staff) for a single Kitsu anime ID.
 * Never marks people as voice actors here.
 */
export async function ingestStaffForAnime(
  kitsu: KitsuClient,
  animeId: number,
  options?: { signal?: AbortSignal; maxPages?: number },
): Promise<StaffIngestStats> {
  const limit = KITSU_MAX_PAGE_LIMIT;
  const maxPages = options?.maxPages ?? Infinity;

  const stats: StaffIngestStats = {
    animeId,
    ok: true,
    pagesFetched: 0,
    staffReceived: 0,
    peopleUpserted: 0,
    mediaStaffEdges: 0,
    failedPages: 0,
  };

  let offset = 0;
  let pageNum = 0;

  while (pageNum < maxPages) {
    if (options?.signal?.aborted) {
      stats.ok = false;
      stats.error = 'Operação cancelada.';
      break;
    }

    const res = await kitsu.fetchStaffForAnime(animeId, offset, limit, options?.signal);
    if (!res.ok) {
      stats.ok = false;
      stats.failedPages++;
      stats.error = res.error || `Falha ao buscar staff de anime #${animeId} (offset=${offset})`;
      break;
    }

    pageNum++;
    stats.pagesFetched++;

    for (const inc of res.included || []) {
      if (inc.type !== 'people') continue;
      const incId = parseInt(String(inc.id ?? ''), 10);
      if (!Number.isFinite(incId) || incId <= 0) continue;

      const personRecord = normalizeKitsuPerson(inc);
      personRecord.mediaIds = [animeId];
      localStore.upsertPerson(personRecord);
      const storedPerson = localStore.pessoas.get(personRecord.id);
      if (storedPerson && !storedPerson.mediaIds.includes(animeId)) {
        storedPerson.mediaIds.push(animeId);
      }
      stats.peopleUpserted++;
    }

    for (const staffItem of res.staff) {
      stats.staffReceived++;
      const attrs = staffItem.attributes || {};
      const rawPersonId = staffItem.relationships?.person?.data?.id;
      const personId = rawPersonId ? parseInt(String(rawPersonId), 10) : NaN;
      if (!Number.isFinite(personId) || personId <= 0 || !localStore.pessoas.has(personId)) {
        continue;
      }

      const roleText = typeof attrs.role === 'string' && attrs.role.trim() ? attrs.role.trim() : 'Staff';
      const personObj = localStore.pessoas.get(personId)!;
      if (!personObj.mediaIds.includes(animeId)) {
        personObj.mediaIds.push(animeId);
      }
      if (!personObj.roles.includes(roleText)) {
        personObj.roles.push(roleText);
      }

      const msfId = `msf-${animeId}-${personId}-${slugifyKey(roleText)}`;
      if (!localStore.relacoes.has(msfId)) {
        localStore.relacoes.set(msfId, {
          id: msfId,
          kind: 'media_staff',
          mediaId: animeId,
          characterId: null,
          staffId: personId,
          studioId: null,
          targetMediaId: null,
          role: roleText,
          language: null,
          isMain: null,
          relationType: null,
        });
        stats.mediaStaffEdges++;
      }
    }

    if (res.staff.length === 0) break;
    if (!hasNextKitsuPage(offset, res.staff.length, limit, res.meta.count, res.links?.next)) {
      break;
    }
    offset += res.staff.length;
  }

  return stats;
}

export function ingestAnimePageRecords(
  items: any[],
  included: any[],
): { newAnimes: number; dupAnimes: number; tagsAdded: number; studiosAdded: number } {
  const includedMap = new Map<string, any>();
  const producerRoles = new Map<number, string>();
  let tagsAdded = 0;
  let studiosAdded = 0;

  for (const inc of included) {
    includedMap.set(`${inc.type}-${inc.id}`, inc);
    if (inc.type === 'mediaProductions' || inc.type === 'productions') {
      const compId = parseInt(String(inc.relationships?.company?.data?.id ?? ''), 10);
      const role = typeof inc.attributes?.role === 'string' ? inc.attributes.role : null;
      if (Number.isFinite(compId) && role) {
        producerRoles.set(compId, role);
      }
    }
  }

  for (const inc of included) {
    if (inc.type === 'categories' && inc.attributes?.title) {
      if (localStore.upsertTag(normalizeKitsuTag(inc))) tagsAdded++;
    } else if (inc.type === 'producers' && inc.attributes?.name) {
      const pid = parseInt(String(inc.id ?? ''), 10);
      if (Number.isFinite(pid) && pid > 0) {
        const studio = normalizeKitsuStudio(inc, producerRoles.get(pid));
        if (localStore.upsertStudio(studio)) studiosAdded++;
      }
    }
  }

  let newAnimes = 0;
  let dupAnimes = 0;

  for (const raw of items) {
    const anime = normalizeKitsuAnime(raw, includedMap);
    const inserted = localStore.upsertAnime(anime);
    if (inserted) {
      newAnimes++;
    } else {
      dupAnimes++;
    }

    if (
      !localStore.fullCatalogManifest.highestSeenKitsuId ||
      anime.id > localStore.fullCatalogManifest.highestSeenKitsuId
    ) {
      localStore.fullCatalogManifest.highestSeenKitsuId = anime.id;
    }

    const relCats = raw.relationships?.categories?.data || [];
    for (const catRef of relCats) {
      const tagKey = String(catRef.id);
      if (!localStore.tags.has(tagKey)) continue;
      const relId = `${anime.id}-${tagKey}`;
      if (!localStore.animeTags.has(relId)) {
        localStore.animeTags.set(relId, {
          id: relId,
          animeId: anime.id,
          tagId: catRef.id,
        });
      }
    }

    for (const studioId of anime.studioIds) {
      const existingStudio = localStore.estudios.get(studioId);
      if (!existingStudio) continue;
      if (!existingStudio.mediaIds.includes(anime.id)) {
        existingStudio.mediaIds.push(anime.id);
      }
      const relId = `ms-${anime.id}-${studioId}`;
      if (!localStore.relacoes.has(relId)) {
        localStore.relacoes.set(relId, {
          id: relId,
          kind: 'media_studio',
          mediaId: anime.id,
          characterId: null,
          staffId: null,
          studioId,
          targetMediaId: null,
          role: existingStudio.isAnimationStudio ? 'STUDIO' : 'PRODUCER',
          language: null,
          isMain: anime.mainStudioIds.includes(studioId),
          relationType: null,
        });
      }
    }

    linkAnimeToSeason(anime);
    localStore.upsertEpisodeBundle(buildEpisodeBundleFromAnime(anime));

    if (raw.attributes?.coverImage) {
      localStore.kitsuBanners.set(anime.id, {
        kitsuAnimeId: anime.id,
        idMal: anime.idMal,
        kitsuId: String(raw.id),
        slug: raw.attributes?.slug ?? null,
        matchMethod: 'kitsu_direct',
        coverImage: {
          tiny: raw.attributes.coverImage.tiny ?? null,
          small: raw.attributes.coverImage.small ?? null,
          large: raw.attributes.coverImage.large ?? null,
          original: raw.attributes.coverImage.original ?? null,
        },
        checkedAt: new Date().toISOString(),
      });
    }
  }

  return { newAnimes, dupAnimes, tagsAdded, studiosAdded };
}

class CollectorManager {
  private kitsu = new KitsuClient({ maxConcurrency: KITSU_DEFAULT_CONCURRENCY });
  private taizen = new TaizenClient();
  // Local abort controllers map keyed by taskId (only used as fast-path inside same Node process;
  // authoritative pause/cancel signals always live in persistent taskStore!)
  private localAbortControllers = new Map<string, AbortController>();

  public async getStatus(taskId?: string): Promise<{
    job: CollectorJobState | null;
    activeTask: CollectorJobState | null;
    tasks: CollectorJobState[];
    lock: CollectorLockRecord | null;
    lockExpired: boolean;
    executionMode: CollectorExecutionMode;
    storageBackend: StorageBackendKind;
    checkpoints: Partial<Record<CollectorJobScope, CheckpointState>>;
    rateLimit: { limit: number; remaining: number; resetAt: number };
    isRunning: boolean;
    fullCatalogManifest: any;
    legacyDataDetected: boolean;
    legacySummary: typeof localStore.legacySummary;
    checkpointCompatibility: Record<string, boolean>;
  }> {
    await localStore.ensureLoaded();
    const [requestedTask, activeTask, tasks, lockInfo] = await Promise.all([
      taskId ? taskStore.getTask(taskId) : Promise.resolve(null),
      taskStore.getActiveTask(),
      taskStore.listTasks(10),
      taskStore.getLock(),
    ]);

    const job = requestedTask ?? activeTask ?? tasks[0] ?? localStore.lastJobState;
    const isRunning = Boolean(
      (activeTask && (activeTask.status === 'running' || activeTask.status === 'queued')) ||
        (lockInfo.lock && !lockInfo.isExpired),
    );

    const checkpointCompatibility: Record<string, boolean> = {};
    for (const [scope, cp] of Object.entries(localStore.checkpoints)) {
      checkpointCompatibility[scope] = isCheckpointCompatible(cp);
    }

    return {
      job,
      activeTask,
      tasks,
      lock: lockInfo.lock,
      lockExpired: lockInfo.isExpired,
      executionMode: getExecutionMode(),
      storageBackend: getStorageBackend(),
      checkpoints: localStore.checkpoints,
      rateLimit: { ...this.kitsu.lastRateLimit },
      isRunning,
      fullCatalogManifest: localStore.fullCatalogManifest,
      legacyDataDetected: localStore.legacyDataDetected,
      legacySummary: localStore.legacySummary,
      checkpointCompatibility,
    };
  }

  public async pause(taskId?: string): Promise<{ ok: boolean; task: CollectorJobState | null; message: string }> {
    const target = taskId ? await taskStore.getTask(taskId) : await taskStore.getActiveTask();
    if (!target || (target.status !== 'running' && target.status !== 'queued')) {
      return { ok: false, task: null, message: 'Nenhuma tarefa ativa para pausar.' };
    }
    const updated = await taskStore.setControlSignal(target.id, 'pause');
    if (updated && updated.status === 'queued') {
      updated.status = 'paused';
      updated.message = 'Tarefa pausada com checkpoint salvo.';
      await taskStore.saveTask(updated);
      await taskStore.releaseLock(updated.id);
      await localStore.persistCheckpointsAndJob(updated);
    }
    return {
      ok: true,
      task: updated,
      message: 'Pausa registrada no servidor. O worker encerrará após salvar o lote atual.',
    };
  }

  public async cancel(taskId?: string): Promise<{ ok: boolean; task: CollectorJobState | null; message: string }> {
    const target = taskId ? await taskStore.getTask(taskId) : await taskStore.getActiveTask();
    if (!target || (target.status !== 'running' && target.status !== 'queued' && target.status !== 'paused')) {
      return { ok: false, task: null, message: 'Nenhuma tarefa ativa para cancelar.' };
    }
    const updated = await taskStore.setControlSignal(target.id, 'cancel');
    this.localAbortControllers.get(target.id)?.abort();
    if (updated && (updated.status === 'queued' || updated.status === 'paused')) {
      updated.status = 'cancelled';
      updated.finishedAt = new Date().toISOString();
      updated.isCompleteResult = false;
      updated.message = 'Tarefa cancelada pelo usuário. Dados já coletados foram preservados.';
      await taskStore.saveTask(updated);
      await taskStore.releaseLock(updated.id);
      await localStore.persistCheckpointsAndJob(updated);
    }
    return {
      ok: true,
      task: updated,
      message: 'Cancelamento registrado no servidor. Dados já coletados serão preservados.',
    };
  }

  private createFreshCheckpoint(opts: StartJobOptions, nowIso: string): CheckpointState {
    return {
      scope: opts.scope,
      schemaVersion: SCHEMA_VERSION,
      identityProvider: IDENTITY_PROVIDER,
      currentPage: 1,
      lastPage: null,
      perPage: KITSU_MAX_PAGE_LIMIT,
      maxPages: opts.maxPages ?? null,
      processedItems: 0,
      failedPages: [],
      cursorIds: [],
      cursorIndex: 0,
      charPage: 1,
      staffPage: 1,
      tagPage: 1,
      studioPage: 1,
      castingsCursorIndex: 0,
      failedCastingsMediaIds: [],
      failedStaffMediaIds: [],
      season: opts.season,
      seasonYear: opts.seasonYear,
      vaLanguage: opts.vaLanguage ?? null,
      includeAdult: opts.includeAdult ?? true,
      updatedAt: nowIso,
    };
  }

  private async dispatchWorker(
    taskId: string,
    mode: CollectorExecutionMode,
  ): Promise<{ dispatched: boolean; method: CollectorExecutionMode; detail: string }> {
    if (mode === 'netlify-background') {
      const siteUrl = getNetlifySiteUrl();
      if (siteUrl) {
        try {
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), 5000);
          const res = await fetch(`${siteUrl}/.netlify/functions/collector-worker-background`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ taskId }),
            signal: ctrl.signal,
          });
          clearTimeout(timer);
          if (res.status === 202 || res.ok) {
            return {
              dispatched: true,
              method: 'netlify-background',
              detail: `Worker Netlify Background acionado (HTTP ${res.status}).`,
            };
          }
          return {
            dispatched: false,
            method: 'netlify-background',
            detail: `Trigger Netlify retornou HTTP ${res.status}; tarefa mantida em fila para recuperação.`,
          };
        } catch (err) {
          return {
            dispatched: false,
            method: 'netlify-background',
            detail: `Falha ao acionar Background Function (${err instanceof Error ? err.message : 'erro'}); tarefa mantida em fila para recuperação.`,
          };
        }
      }
    }

    // Detached local server worker (runs outside the HTTP request/response lifecycle;
    // closing the browser/tab or disconnecting does not affect it)
    setImmediate(() => {
      void this.executeTaskSlice(taskId, {
        maxSliceMs: DEFAULT_SLICE_BUDGET_MS,
        executionMode: 'local-worker',
      });
    });
    return {
      dispatched: true,
      method: 'local-worker',
      detail: 'Worker local desacoplado agendado no servidor.',
    };
  }

  /**
   * Creates a persistent task and returns immediately (HTTP 202).
   * Prevents duplicate concurrent tasks via active task + distributed lock inspection.
   */
  public async startJob(
    opts: StartJobOptions,
    dispatchOpts?: { skipAutoDispatch?: boolean },
  ): Promise<CollectorJobState> {
    await localStore.ensureLoaded();

    const [{ lock, isExpired }, activeTask] = await Promise.all([
      taskStore.getLock(),
      taskStore.getActiveTask(),
    ]);

    if (lock && !isExpired) {
      throw new Error(
        `Já existe uma coleta em andamento no servidor (tarefa ${lock.taskId}). Pause ou cancele antes de iniciar outra.`,
      );
    }

    if (activeTask && (activeTask.status === 'running' || activeTask.status === 'queued')) {
      const leaseMs = activeTask.leaseExpiresAt ? Date.parse(activeTask.leaseExpiresAt) : 0;
      const isFresh = Number.isFinite(leaseMs) && leaseMs > Date.now();
      if (isFresh || activeTask.status === 'queued') {
        throw new Error(
          `Já existe uma tarefa ativa ou na fila (${activeTask.id}, status: ${activeTask.status}). Retome ou cancele-a primeiro.`,
        );
      }
    }

    const nowIso = new Date().toISOString();
    const rawExistingCp = opts.resume ? localStore.checkpoints[opts.scope] : undefined;
    let ignoredLegacyCp = false;

    let checkpoint: CheckpointState;
    if (rawExistingCp && isCheckpointCompatible(rawExistingCp)) {
      checkpoint = {
        ...rawExistingCp,
        perPage: KITSU_MAX_PAGE_LIMIT,
        maxPages: opts.maxPages ?? rawExistingCp.maxPages ?? null,
        vaLanguage: opts.vaLanguage ?? rawExistingCp.vaLanguage ?? null,
        includeAdult: opts.includeAdult ?? rawExistingCp.includeAdult ?? true,
        updatedAt: nowIso,
      };
    } else {
      if (rawExistingCp && !isCheckpointCompatible(rawExistingCp)) {
        ignoredLegacyCp = true;
      }
      checkpoint = this.createFreshCheckpoint(opts, nowIso);
    }

    const executionMode = getExecutionMode();
    const taskId = `task-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;

    localStore.fullCatalogManifest.schemaVersion = SCHEMA_VERSION;
    localStore.fullCatalogManifest.identityProvider = IDENTITY_PROVIDER;
    localStore.fullCatalogManifest.version = SCHEMA_VERSION;
    if (!localStore.fullCatalogManifest.startedAt) {
      localStore.fullCatalogManifest.startedAt = nowIso;
    }
    localStore.fullCatalogManifest.lastRunAt = nowIso;

    const task: CollectorJobState = {
      id: taskId,
      scope: opts.scope,
      status: 'queued',
      controlSignal: 'run',
      executionMode,
      createdAt: nowIso,
      startedAt: nowIso,
      updatedAt: nowIso,
      finishedAt: null,
      heartbeatAt: nowIso,
      leaseExpiresAt: null,
      workerId: null,
      attempts: 0,
      maxAttempts: DEFAULT_MAX_ATTEMPTS,
      currentPage: checkpoint.currentPage,
      totalPages: checkpoint.lastPage,
      completedPages: [],
      pendingPages: [],
      processedItems: checkpoint.processedItems,
      targetItems: opts.maxItems ?? null,
      requestsSent: 0,
      retries: 0,
      duplicatesMerged: 0,
      rateLimitRemaining: this.kitsu.lastRateLimit.remaining,
      rateLimitResetAt: this.kitsu.lastRateLimit.resetAt,
      lastError: null,
      errors: [],
      message: `Tarefa ${taskId} criada e aguardando worker (${opts.scope}).`,
      isCompleteResult: false,
      pendingSummary: null,
      checkpoint,
      logs: [],
      options: {
        maxPages: opts.maxPages,
        perPage: KITSU_MAX_PAGE_LIMIT,
        maxItems: opts.maxItems,
        allEntities: opts.allEntities,
        retryFailed: opts.retryFailed,
        vaLanguage: opts.vaLanguage ?? null,
        includeAdult: opts.includeAdult ?? true,
        season: opts.season,
        seasonYear: opts.seasonYear,
      },
    };

    appendTaskLog(task, 'info', task.message);
    if (ignoredLegacyCp) {
      appendTaskLog(
        task,
        'warn',
        `Checkpoint legado incompatível para "${opts.scope}" ignorado. Iniciando novo checkpoint Kitsu v${SCHEMA_VERSION}.`,
      );
    }

    await taskStore.saveTask(task);
    await localStore.persistCheckpointsAndJob(task);

    if (!dispatchOpts?.skipAutoDispatch) {
      const dispatch = await this.dispatchWorker(taskId, executionMode);
      appendTaskLog(task, dispatch.dispatched ? 'info' : 'warn', dispatch.detail);
      await taskStore.saveTask(task);
    }

    return task;
  }

  /**
   * Resumes a paused, partial, errored, or queued task from its saved checkpoint.
   */
  public async resumeTask(
    taskId?: string,
    dispatchOpts?: { skipAutoDispatch?: boolean },
  ): Promise<{ ok: boolean; task: CollectorJobState | null; message: string }> {
    await localStore.ensureLoaded();
    const { lock, isExpired } = await taskStore.getLock();
    if (lock && !isExpired) {
      return {
        ok: false,
        task: null,
        message: `Já existe outra tarefa executando no servidor (${lock.taskId}).`,
      };
    }

    const target = taskId ? await taskStore.getTask(taskId) : await taskStore.getLatestTask();
    if (!target) {
      return { ok: false, task: null, message: 'Nenhuma tarefa encontrada para retomar.' };
    }
    if (target.status === 'completed') {
      return { ok: false, task: target, message: 'Esta tarefa já foi concluída integralmente.' };
    }
    if (!isCheckpointCompatible(target.checkpoint)) {
      return {
        ok: false,
        task: target,
        message: 'Checkpoint incompatível (legado). Inicie uma nova coleta Kitsu.',
      };
    }

    target.status = 'queued';
    target.controlSignal = 'run';
    target.finishedAt = null;
    target.message = `Retomada agendada a partir da página ${target.checkpoint.currentPage}.`;
    appendTaskLog(target, 'info', target.message);
    await taskStore.saveTask(target);
    await localStore.persistCheckpointsAndJob(target);

    if (!dispatchOpts?.skipAutoDispatch) {
      const mode = getExecutionMode();
      target.executionMode = mode;
      const dispatch = await this.dispatchWorker(target.id, mode);
      appendTaskLog(target, dispatch.dispatched ? 'info' : 'warn', dispatch.detail);
      await taskStore.saveTask(target);
    }

    return { ok: true, task: target, message: `Tarefa ${target.id} re-enfileirada para retomada.` };
  }

  /**
   * Finds queued or crashed (expired-lease) tasks and recovers them from their checkpoint.
   * NEVER starts a brand-new collection if no existing task needs recovery.
   */
  public async recoverStaleTasks(opts?: {
    dispatchWorker?: boolean;
  }): Promise<{ recoveredCount: number; recoveredIds: string[]; skippedReason?: string }> {
    await localStore.ensureLoaded();
    const candidates = await taskStore.findRecoverableTasks();
    if (candidates.length === 0) {
      return { recoveredCount: 0, recoveredIds: [], skippedReason: 'Nenhuma tarefa pendente ou interrompida.' };
    }

    const recoveredIds: string[] = [];
    // Recover only the most recent candidate to enforce single active collector
    const task = candidates[0];
    const attempts = task.attempts ?? 0;
    const maxAttempts = task.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;

    if (attempts >= maxAttempts) {
      task.status = 'error';
      task.finishedAt = new Date().toISOString();
      recordTaskError(task, `Limite de tentativas atingido (${maxAttempts}) durante recuperação automática.`);
      appendTaskLog(task, 'error', task.lastError!);
      await taskStore.saveTask(task);
      await taskStore.releaseLock(task.id);
      await localStore.persistCheckpointsAndJob(task);
      return { recoveredCount: 0, recoveredIds: [], skippedReason: 'Limite máximo de tentativas atingido.' };
    }

    await taskStore.releaseLock(task.id);
    task.status = 'queued';
    task.controlSignal = 'run';
    task.workerId = null;
    task.leaseExpiresAt = null;
    task.message = `Recuperada automaticamente pelo servidor (tentativa ${attempts + 1}/${maxAttempts}, retomando da pág. ${task.checkpoint.currentPage}).`;
    appendTaskLog(task, 'warn', task.message);
    await taskStore.saveTask(task);
    await localStore.persistCheckpointsAndJob(task);
    recoveredIds.push(task.id);

    if (opts?.dispatchWorker !== false) {
      const dispatch = await this.dispatchWorker(task.id, getExecutionMode());
      appendTaskLog(task, dispatch.dispatched ? 'info' : 'warn', dispatch.detail);
      await taskStore.saveTask(task);
    }

    return { recoveredCount: recoveredIds.length, recoveredIds };
  }

  /**
   * Executes a bounded, lock-protected, checkpoint-persisted slice of a task.
   * Called by Netlify Background Functions, local detached worker, or verification tests.
   */
  public async executeTaskSlice(
    taskId: string,
    sliceOpts?: SliceExecutionOptions,
  ): Promise<SliceExecutionResult> {
    await localStore.ensureLoaded();
    const executionMode = sliceOpts?.executionMode ?? getExecutionMode();
    const maxSliceMs = sliceOpts?.maxSliceMs ?? DEFAULT_SLICE_BUDGET_MS;
    const workerId = `worker-${process.pid}-${crypto.randomBytes(3).toString('hex')}`;
    const kitsuClient = sliceOpts?.kitsuOverride ?? this.kitsu;

    const lockAttempt = await taskStore.acquireLock(taskId, workerId, executionMode, DEFAULT_LOCK_LEASE_MS);
    if (!lockAttempt.acquired) {
      return {
        ok: false,
        taskId,
        skipped: true,
        reason: `Lock ocupado por outra execução (${lockAttempt.holder?.taskId ?? 'desconhecida'}).`,
      };
    }

    const abortController = new AbortController();
    this.localAbortControllers.set(taskId, abortController);
    const signal = abortController.signal;
    const statsStart = kitsuClient.getStats();
    const sliceDeadline = Date.now() + maxSliceMs;
    let task: CollectorJobState | null = null;
    let batchesExecuted = 0;
    let slicePausedForBudget = false;
    const controlState: { value: 'run' | 'pause' | 'cancel' } = { value: 'run' };
    let entityPendingReason: string | null = null;

    const checkControlAndRenew = async (): Promise<'continue' | 'pause' | 'cancel' | 'slice_end'> => {
      if (!task) return 'cancel';
      const latest = await taskStore.getTask(taskId);
      if (latest?.controlSignal === 'cancel') {
        controlState.value = 'cancel';
        abortController.abort();
        return 'cancel';
      }
      if (latest?.controlSignal === 'pause') {
        controlState.value = 'pause';
        return 'pause';
      }
      if (sliceOpts?.stopAfterBatches && batchesExecuted >= sliceOpts.stopAfterBatches) {
        slicePausedForBudget = true;
        return 'slice_end';
      }
      if (Date.now() >= sliceDeadline) {
        slicePausedForBudget = true;
        return 'slice_end';
      }
      const now = new Date();
      task.heartbeatAt = now.toISOString();
      task.leaseExpiresAt = new Date(now.getTime() + DEFAULT_LOCK_LEASE_MS).toISOString();
      await taskStore.renewLock(taskId, workerId, DEFAULT_LOCK_LEASE_MS);
      return 'continue';
    };

    try {
      task = await taskStore.getTask(taskId);
      if (!task) {
        return { ok: false, taskId, skipped: true, reason: 'Tarefa não encontrada no armazenamento persistente.' };
      }
      if (task.status === 'completed' || task.status === 'cancelled') {
        return { ok: true, taskId, status: task.status, skipped: true, reason: 'Tarefa já finalizada.' };
      }
      if (task.controlSignal === 'pause') {
        task.status = 'paused';
        task.message = 'Tarefa pausada com checkpoint salvo.';
        await taskStore.saveTask(task);
        return { ok: true, taskId, status: 'paused', skipped: true };
      }
      if (task.controlSignal === 'cancel') {
        task.status = 'cancelled';
        task.finishedAt = new Date().toISOString();
        task.message = 'Tarefa cancelada.';
        await taskStore.saveTask(task);
        return { ok: true, taskId, status: 'cancelled', skipped: true };
      }

      const now = new Date();
      task.status = 'running';
      task.executionMode = executionMode;
      task.workerId = workerId;
      task.attempts = (task.attempts ?? 0) + 1;
      task.heartbeatAt = now.toISOString();
      task.leaseExpiresAt = new Date(now.getTime() + DEFAULT_LOCK_LEASE_MS).toISOString();
      task.message = `Executando no servidor (${task.scope}) · tentativa ${task.attempts}/${task.maxAttempts ?? DEFAULT_MAX_ATTEMPTS}.`;
      appendTaskLog(task, 'info', task.message);
      await taskStore.saveTask(task);
      await localStore.persistCheckpointsAndJob(task);

      const opts: StartJobOptions = {
        scope: task.scope,
        ...(task.options || {}),
      };

      if (task.scope === 'full_catalog' || task.scope === 'catalog') {
        await this.runCatalogCollection(task, kitsuClient, signal, checkControlAndRenew, () => batchesExecuted++);
      } else if (task.scope === 'calendar') {
        await this.runCalendarCollection(task, signal);
        batchesExecuted++;
      } else if (task.scope === 'entities') {
        entityPendingReason = await this.runEntitiesCollection(
          task,
          kitsuClient,
          signal,
          opts,
          checkControlAndRenew,
          () => batchesExecuted++,
        );
      } else if (task.scope === 'studios') {
        await this.runStudiosCollection(task, kitsuClient, signal, checkControlAndRenew, () => batchesExecuted++);
      } else if (task.scope === 'current_season') {
        const filter: Record<string, string> = {};
        if (opts.season) filter.season = opts.season.toLowerCase();
        if (opts.seasonYear) filter.seasonYear = String(opts.seasonYear);
        await this.runCatalogCollection(task, kitsuClient, signal, checkControlAndRenew, () => batchesExecuted++, filter);
      } else {
        await this.runCatalogCollection(task, kitsuClient, signal, checkControlAndRenew, () => batchesExecuted++);
      }

      const failedPagesCount = task.checkpoint.failedPages.length;
      const failedCastingsCount = task.checkpoint.failedCastingsMediaIds?.length ?? 0;
      const failedStaffCount = task.checkpoint.failedStaffMediaIds?.length ?? 0;
      const reachedMaxPages = Boolean(
        task.checkpoint.maxPages &&
          task.currentPage >= task.checkpoint.maxPages &&
          task.totalPages &&
          task.checkpoint.maxPages < task.totalPages,
      );

      if (controlState.value === 'cancel') {
        task.status = 'cancelled';
        task.isCompleteResult = false;
        task.finishedAt = new Date().toISOString();
        task.message = 'Tarefa cancelada. Todos os registros já coletados foram preservados.';
      } else if (controlState.value === 'pause') {
        task.status = 'paused';
        task.isCompleteResult = false;
        task.pendingSummary = `Páginas com falha: ${failedPagesCount}. Próxima página: ${task.checkpoint.currentPage}.`;
        task.message = `Coleta pausada com checkpoint salvo. ${task.pendingSummary}`;
      } else if (slicePausedForBudget) {
        task.status = 'queued';
        task.isCompleteResult = false;
        task.pendingSummary = `Fatia concluída (${batchesExecuted} lote(s)). Retomará da pág. ${task.checkpoint.currentPage}.`;
        task.message = `Aguardando próximo worker para continuar da pág. ${task.checkpoint.currentPage}.`;
      } else if (
        failedPagesCount > 0 ||
        failedCastingsCount > 0 ||
        failedStaffCount > 0 ||
        reachedMaxPages ||
        Boolean(entityPendingReason)
      ) {
        task.status = 'partial';
        task.isCompleteResult = false;
        const parts: string[] = [];
        if (failedPagesCount > 0) parts.push(`páginas com falha: ${failedPagesCount}`);
        if (failedCastingsCount > 0) parts.push(`castings com falha: ${failedCastingsCount}`);
        if (failedStaffCount > 0) parts.push(`staff com falha: ${failedStaffCount}`);
        if (reachedMaxPages) parts.push(`limitado a ${task.checkpoint.maxPages} páginas`);
        if (entityPendingReason) parts.push(entityPendingReason);
        task.pendingSummary = parts.join(' · ');
        task.message = `Coleta parcial concluída. ${task.pendingSummary}`;
        if (task.scope === 'full_catalog') {
          localStore.fullCatalogManifest.completenessStatus =
            failedPagesCount > 0 ? 'incomplete_with_errors' : 'partial';
        }
      } else {
        task.status = 'completed';
        task.isCompleteResult = true;
        task.pendingSummary = null;
        task.pendingPages = [];
        task.message = 'Coleta concluída com sucesso.';
        if (task.scope === 'full_catalog') {
          localStore.fullCatalogManifest.completenessStatus = 'complete';
          localStore.fullCatalogManifest.completedAt = new Date().toISOString();
        }
      }

      appendTaskLog(task, task.status === 'completed' ? 'info' : 'warn', task.message);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro na execução';
      if (task) {
        if (controlState.value === 'cancel') {
          task.status = 'cancelled';
          task.message = 'Tarefa cancelada.';
        } else {
          task.status = 'error';
          recordTaskError(task, msg);
          task.message = `Erro: ${msg} (progresso preservado no checkpoint pág. ${task.checkpoint.currentPage}).`;
          if (task.scope === 'full_catalog') {
            localStore.fullCatalogManifest.completenessStatus = 'incomplete_with_errors';
          }
        }
        task.isCompleteResult = false;
        appendTaskLog(task, task.status === 'cancelled' ? 'warn' : 'error', task.message);
      }
    } finally {
      this.localAbortControllers.delete(taskId);
      let chained = false;
      if (task) {
        const statsEnd = kitsuClient.getStats();
        task.requestsSent = (task.requestsSent ?? 0) + (statsEnd.totalRequests - statsStart.totalRequests);
        task.retries = (task.retries ?? 0) + (statsEnd.totalRetries - statsStart.totalRetries);
        task.rateLimitRemaining = kitsuClient.lastRateLimit.remaining;
        task.rateLimitResetAt = kitsuClient.lastRateLimit.resetAt;
        task.leaseExpiresAt = null;
        if (task.status === 'completed' || task.status === 'cancelled' || task.status === 'error' || task.status === 'partial') {
          task.finishedAt = new Date().toISOString();
        }

        localStore.fullCatalogManifest.totalUniqueCollected = localStore.animes.size;
        localStore.fullCatalogManifest.totalDuplicatesMerged = localStore.duplicatesDetected;
        localStore.fullCatalogManifest.totalFailures =
          task.checkpoint.failedPages.length +
          (task.checkpoint.failedCastingsMediaIds?.length ?? 0) +
          (task.checkpoint.failedStaffMediaIds?.length ?? 0);

        await localStore.persistDatasets();
        await localStore.persistCheckpointsAndJob(task);
        await taskStore.saveTask(task);
        await taskStore.releaseLock(taskId, workerId);

        if (task.status === 'queued' && sliceOpts?.chainNextSliceOnNetlify && executionMode === 'netlify-background') {
          const next = await this.dispatchWorker(taskId, 'netlify-background');
          chained = next.dispatched;
          appendTaskLog(task, next.dispatched ? 'info' : 'warn', `Continuação automática: ${next.detail}`);
          await taskStore.saveTask(task);
        }
      } else {
        await taskStore.releaseLock(taskId, workerId);
      }

      return {
        ok: task ? task.status !== 'error' : false,
        taskId,
        status: task?.status,
        chained,
        batchesExecuted,
        error: task?.status === 'error' ? task.lastError ?? undefined : undefined,
      };
    }
  }

  private async runCatalogCollection(
    job: CollectorJobState,
    kitsu: KitsuClient,
    signal: AbortSignal,
    checkControl: () => Promise<'continue' | 'pause' | 'cancel' | 'slice_end'>,
    onBatchDone: () => void,
    filterParams?: Record<string, string>,
  ): Promise<void> {
    const limit = KITSU_MAX_PAGE_LIMIT;
    const maxPages = job.checkpoint.maxPages;

    if (job.scope === 'full_catalog') {
      localStore.fullCatalogManifest.completenessStatus = 'in_progress';
    }

    const pendingRetryPages = Array.from(new Set(job.checkpoint.failedPages)).sort((a, b) => a - b);
    job.checkpoint.failedPages = [];

    const runBatch = async (pages: number[]): Promise<{ sawEnd: boolean }> => {
      job.pendingPages = [...pages];
      await taskStore.saveTask(job);

      const results = await Promise.all(
        pages.map(async (p) => {
          const offset = (p - 1) * limit;
          const res = await kitsu.fetchAnimePage(offset, limit, '-popularityRank', filterParams, signal);
          return { page: p, res };
        }),
      );

      let sawEnd = false;
      let batchReceived = 0;
      let batchNew = 0;
      let batchDup = 0;
      let batchFailed = 0;

      for (const { page, res } of results) {
        if (!res.ok) {
          batchFailed++;
          if (!job.checkpoint.failedPages.includes(page)) {
            job.checkpoint.failedPages.push(page);
          }
          recordTaskError(job, res.error || `Falha na página Kitsu ${page}`, page);
          appendTaskLog(job, 'warn', `Falha na página Kitsu ${page}: ${job.lastError} (registrada para retentativa).`);
          continue;
        }

        if (res.meta.count > 0) {
          const computedTotalPages = Math.ceil(res.meta.count / limit);
          job.totalPages = computedTotalPages;
          job.checkpoint.lastPage = computedTotalPages;
        }

        job.completedPages = addUniqueNumber(job.completedPages, page);

        if (res.data.length === 0) {
          sawEnd = true;
          continue;
        }

        batchReceived += res.data.length;
        const { newAnimes, dupAnimes } = ingestAnimePageRecords(res.data, res.included);
        batchNew += newAnimes;
        batchDup += dupAnimes;
        job.duplicatesMerged += dupAnimes;
        job.processedItems += res.data.length;
        localStore.fullCatalogManifest.totalProcessed += res.data.length;
        if (page > job.currentPage) job.currentPage = page;

        const offset = (page - 1) * limit;
        if (!hasNextKitsuPage(offset, res.data.length, limit, res.meta.count, res.links?.next)) {
          sawEnd = true;
        }
      }

      job.pendingPages = [];
      job.checkpoint.processedItems = job.processedItems;
      job.checkpoint.updatedAt = new Date().toISOString();
      job.rateLimitRemaining = kitsu.lastRateLimit.remaining;
      onBatchDone();

      appendTaskLog(
        job,
        batchFailed > 0 ? 'warn' : 'info',
        `Lote Kitsu [${pages[0]}–${pages[pages.length - 1]}] (conc=${kitsu.getConcurrency()}): recebidos=${batchReceived}, novos=${batchNew}, duplicados=${batchDup}, falhas=${batchFailed}. Total único=${localStore.animes.size}`,
      );

      await localStore.persistDatasets([
        'animes',
        'tags',
        'anime-tags',
        'estudios',
        'temporadas',
        'anime-temporadas',
        'episodios',
        'relacoes',
      ]);
      await localStore.persistCheckpointsAndJob(job);
      await taskStore.saveTask(job);

      return { sawEnd };
    };

    if (pendingRetryPages.length > 0) {
      const batchSize = Math.max(1, kitsu.getConcurrency());
      for (let i = 0; i < pendingRetryPages.length; i += batchSize) {
        const ctrl = await checkControl();
        if (ctrl !== 'continue') return;
        await runBatch(pendingRetryPages.slice(i, i + batchSize));
      }
    }

    let nextPage = Math.max(1, job.checkpoint.currentPage);
    let hasMore = true;

    while (hasMore) {
      const ctrl = await checkControl();
      if (ctrl !== 'continue') return;
      if (maxPages && nextPage > maxPages) break;

      const batchSize = Math.max(1, kitsu.getConcurrency());
      const pages: number[] = [];
      for (let i = 0; i < batchSize; i++) {
        const candidate = nextPage + i;
        if (maxPages && candidate > maxPages) break;
        if (job.checkpoint.lastPage && candidate > job.checkpoint.lastPage) break;
        pages.push(candidate);
      }

      if (pages.length === 0) break;

      const { sawEnd } = await runBatch(pages);
      nextPage = pages[pages.length - 1] + 1;
      job.checkpoint.currentPage = nextPage;
      await localStore.persistCheckpointsAndJob(job);
      await taskStore.saveTask(job);

      if (sawEnd || (job.checkpoint.lastPage && nextPage > job.checkpoint.lastPage)) {
        hasMore = false;
      }
    }
  }

  private async runStudiosCollection(
    job: CollectorJobState,
    kitsu: KitsuClient,
    signal: AbortSignal,
    checkControl: () => Promise<'continue' | 'pause' | 'cancel' | 'slice_end'>,
    onBatchDone: () => void,
  ): Promise<void> {
    const limit = KITSU_MAX_PAGE_LIMIT;
    const maxPages = job.checkpoint.maxPages;
    let studioPage = Math.max(1, job.checkpoint.studioPage ?? job.checkpoint.currentPage ?? 1);
    let totalPages: number | null = null;
    let hasMore = true;
    let received = 0;
    let inserted = 0;

    while (hasMore) {
      const ctrl = await checkControl();
      if (ctrl !== 'continue') return;
      if (maxPages && studioPage > maxPages) break;
      const batchSize = Math.max(1, kitsu.getConcurrency());
      const pages: number[] = [];
      for (let i = 0; i < batchSize; i++) {
        const p = studioPage + i;
        if (maxPages && p > maxPages) break;
        if (totalPages && p > totalPages) break;
        pages.push(p);
      }
      if (pages.length === 0) break;

      job.pendingPages = [...pages];
      const results = await Promise.all(
        pages.map(async (p) => ({
          page: p,
          res: await kitsu.fetchProducersPage((p - 1) * limit, limit, signal),
        })),
      );

      let sawEnd = false;
      for (const { page, res } of results) {
        if (!res.ok) {
          if (!job.checkpoint.failedPages.includes(page)) job.checkpoint.failedPages.push(page);
          recordTaskError(job, res.error || `Falha em produtores pág. ${page}`, page);
          appendTaskLog(job, 'warn', job.lastError!);
          continue;
        }
        if (res.meta.count > 0) {
          totalPages = Math.ceil(res.meta.count / limit);
          job.totalPages = totalPages;
          job.checkpoint.lastPage = totalPages;
        }
        job.completedPages = addUniqueNumber(job.completedPages, page);
        if (res.data.length === 0) {
          sawEnd = true;
          continue;
        }
        received += res.data.length;
        for (const raw of res.data) {
          if (localStore.upsertStudio(normalizeKitsuStudio(raw))) inserted++;
          else job.duplicatesMerged++;
          job.processedItems++;
        }
        if (!hasNextKitsuPage((page - 1) * limit, res.data.length, limit, res.meta.count, res.links?.next)) {
          sawEnd = true;
        }
      }

      studioPage = pages[pages.length - 1] + 1;
      job.pendingPages = [];
      job.currentPage = studioPage;
      job.checkpoint.currentPage = studioPage;
      job.checkpoint.studioPage = studioPage;
      job.checkpoint.updatedAt = new Date().toISOString();
      onBatchDone();
      localStore.fullCatalogManifest.entityProgress.currentStudioPage = studioPage;
      await localStore.persistDatasets(['estudios']);
      await localStore.persistCheckpointsAndJob(job);
      await taskStore.saveTask(job);

      if (sawEnd || (totalPages && studioPage > totalPages)) hasMore = false;
    }

    appendTaskLog(job, 'info', `Produtoras/Estúdios Kitsu: recebidos=${received}, novos=${inserted}.`);
  }

  private async runCalendarCollection(job: CollectorJobState, signal: AbortSignal): Promise<void> {
    const now = Math.floor(Date.now() / 1000);
    const windowSec = 86400 * 30;
    const items = await this.taizen.fetchAiringSchedule(now, now + windowSec, signal);
    const nowIso = new Date().toISOString();

    const dayStartObj = new Date();
    dayStartObj.setHours(0, 0, 0, 0);
    const todayStart = Math.floor(dayStartObj.getTime() / 1000);
    const todayEnd = todayStart + 86400;

    localStore.episodiosHoje.clear();
    let matchedCount = 0;
    let unmatchedCount = 0;

    for (const item of items) {
      const id = `taizen-${item.anime.id}-${item.airingAt}`;
      const idMal =
        typeof item.anime.idMal === 'number' && Number.isFinite(item.anime.idMal) && item.anime.idMal > 0
          ? item.anime.idMal
          : null;
      const matchedAnime = localStore.findAnimeByMalId(idMal);

      if (matchedAnime) matchedCount++;
      else unmatchedCount++;

      const record: CalendarScheduleRecord = {
        id,
        source: 'taizen',
        taizenAnimeId: item.anime.id,
        idMal,
        mediaId: matchedAnime ? matchedAnime.id : null,
        matchMethod: matchedAnime ? 'mal_mapping' : 'unmatched',
        episode: item.episode?.number ?? 1,
        airingAt: item.airingAt,
        airingAtIso: new Date(item.airingAt * 1000).toISOString(),
        timeUntilAiring: item.airingAt - now,
        titleRomaji: item.anime.title?.romaji || null,
        titleEnglish: item.anime.title?.english || null,
        coverLarge: matchedAnime?.coverImage.large || matchedAnime?.coverImage.medium || null,
        format: matchedAnime?.format ?? null,
        isAdult: matchedAnime?.isAdult ?? false,
        genres: matchedAnime?.genres ?? [],
        averageScore: matchedAnime?.averageScore ?? null,
        collectedAt: nowIso,
      };

      localStore.calendario.set(id, record);

      if (matchedAnime) {
        const bundle = buildEpisodeBundleFromAnime(matchedAnime);
        bundle.airingScheduleIds = [id];
        localStore.upsertEpisodeBundle(bundle);
      }

      if (item.airingAt >= todayStart && item.airingAt < todayEnd) {
        localStore.episodiosHoje.set(`today-${id}`, record);
      }

      job.processedItems++;
    }

    appendTaskLog(
      job,
      unmatchedCount > 0 ? 'warn' : 'info',
      `Calendário Taizen coletado: ${items.length} transmissões (vinculadas ao Kitsu via idMal=${matchedCount}, sem vínculo=${unmatchedCount}).`,
    );
    await localStore.persistDatasets(['calendario', 'episodios-hoje', 'episodios']);
  }

  private async runEntitiesCollection(
    job: CollectorJobState,
    kitsu: KitsuClient,
    signal: AbortSignal,
    opts: StartJobOptions,
    checkControl: () => Promise<'continue' | 'pause' | 'cancel' | 'slice_end'>,
    onBatchDone: () => void,
  ): Promise<string | null> {
    const limit = KITSU_MAX_PAGE_LIMIT;
    const ep = localStore.fullCatalogManifest.entityProgress;
    ep.mode = 'exhaustive';

    const paginateGlobal = async (
      label: string,
      startPage: number,
      fetchFn: (offset: number, lim: number, sig: AbortSignal) => Promise<any>,
      upsertFn: (raw: any) => boolean,
      persistKeys: Array<'personagens' | 'pessoas' | 'tags' | 'estudios'>,
      setPage: (p: number) => void,
    ): Promise<{ received: number; inserted: number; dups: number; failed: number; stopped: boolean }> => {
      let page = Math.max(1, startPage);
      let totalPages: number | null = null;
      let hasMore = true;
      let received = 0;
      let inserted = 0;
      let dups = 0;
      let failed = 0;

      while (hasMore) {
        const ctrl = await checkControl();
        if (ctrl !== 'continue') {
          return { received, inserted, dups, failed, stopped: true };
        }
        const batchSize = Math.max(1, kitsu.getConcurrency());
        const pages: number[] = [];
        for (let i = 0; i < batchSize; i++) {
          const p = page + i;
          if (totalPages && p > totalPages) break;
          pages.push(p);
        }
        if (pages.length === 0) break;

        job.pendingPages = [...pages];
        const results = await Promise.all(
          pages.map(async (p) => ({
            page: p,
            res: await fetchFn((p - 1) * limit, limit, signal),
          })),
        );

        let sawEnd = false;
        for (const { page: p, res } of results) {
          if (!res.ok) {
            failed++;
            if (!job.checkpoint.failedPages.includes(p)) job.checkpoint.failedPages.push(p);
            recordTaskError(job, res.error || `Falha em ${label} pág. ${p}`, p);
            appendTaskLog(job, 'warn', `Falha em ${label} pág. ${p}: ${job.lastError}`);
            continue;
          }
          if (res.meta.count > 0) totalPages = Math.ceil(res.meta.count / limit);
          if (res.data.length === 0) {
            sawEnd = true;
            continue;
          }
          received += res.data.length;
          for (const raw of res.data) {
            if (upsertFn(raw)) inserted++;
            else {
              dups++;
              job.duplicatesMerged++;
            }
            job.processedItems++;
          }
          if (!hasNextKitsuPage((p - 1) * limit, res.data.length, limit, res.meta.count, res.links?.next)) {
            sawEnd = true;
          }
        }

        page = pages[pages.length - 1] + 1;
        job.pendingPages = [];
        setPage(page);
        job.checkpoint.processedItems = job.processedItems;
        job.checkpoint.updatedAt = new Date().toISOString();
        ep.lastUpdatedAt = job.checkpoint.updatedAt;
        onBatchDone();
        await localStore.persistDatasets(persistKeys);
        await localStore.persistCheckpointsAndJob(job);
        await taskStore.saveTask(job);

        if (sawEnd || (totalPages && page > totalPages)) hasMore = false;
      }

      return { received, inserted, dups, failed, stopped: false };
    };

    const charStats = await paginateGlobal(
      'personagens',
      job.checkpoint.charPage ?? ep.currentCharPage ?? 1,
      (offset, lim, sig) => kitsu.fetchCharactersPage(offset, lim, sig),
      (raw) => localStore.upsertCharacter(normalizeKitsuCharacter(raw)),
      ['personagens'],
      (p) => {
        job.checkpoint.charPage = p;
        ep.currentCharPage = p;
      },
    );
    if (charStats.stopped) return 'coleta interrompida durante personagens';

    const peopleStats = await paginateGlobal(
      'pessoas',
      job.checkpoint.staffPage ?? ep.currentStaffPage ?? 1,
      (offset, lim, sig) => kitsu.fetchPeoplePage(offset, lim, sig),
      (raw) => localStore.upsertPerson(normalizeKitsuPerson(raw)),
      ['pessoas'],
      (p) => {
        job.checkpoint.staffPage = p;
        ep.currentStaffPage = p;
      },
    );
    if (peopleStats.stopped) return 'coleta interrompida durante pessoas';

    const tagStats = await paginateGlobal(
      'tags/categorias',
      job.checkpoint.tagPage ?? ep.currentTagPage ?? 1,
      (offset, lim, sig) => kitsu.fetchCategoriesPage(offset, lim, sig),
      (raw) => localStore.upsertTag(normalizeKitsuTag(raw)),
      ['tags'],
      (p) => {
        job.checkpoint.tagPage = p;
        ep.currentTagPage = p;
      },
    );
    if (tagStats.stopped) return 'coleta interrompida durante tags';

    const studioStats = await paginateGlobal(
      'estúdios/produtoras',
      job.checkpoint.studioPage ?? ep.currentStudioPage ?? 1,
      (offset, lim, sig) => kitsu.fetchProducersPage(offset, lim, sig),
      (raw) => localStore.upsertStudio(normalizeKitsuStudio(raw)),
      ['estudios'],
      (p) => {
        job.checkpoint.studioPage = p;
        ep.currentStudioPage = p;
      },
    );
    if (studioStats.stopped) return 'coleta interrompida durante estúdios';

    const completedCastings = new Set<number>(ep.completedCastingsMediaIds || []);
    const completedStaff = new Set<number>(ep.completedStaffMediaIds || []);
    const failedCastings = new Set<number>(job.checkpoint.failedCastingsMediaIds || []);
    const failedStaff = new Set<number>(job.checkpoint.failedStaffMediaIds || []);

    const kitsuAnimes = Array.from(localStore.animes.values()).filter((a) => a.source === 'kitsu');
    let targetAnimes = opts.retryFailed
      ? kitsuAnimes.filter((a) => failedCastings.has(a.id) || failedStaff.has(a.id))
      : kitsuAnimes.filter((a) => !completedCastings.has(a.id) || !completedStaff.has(a.id));

    const totalPendingBeforeLimit = targetAnimes.length;
    if (!opts.allEntities && opts.maxItems && opts.maxItems > 0) {
      targetAnimes = targetAnimes.slice(0, opts.maxItems);
    }

    let castingsProcessed = 0;
    let staffProcessed = 0;
    let vaLinked = 0;

    for (const anime of targetAnimes) {
      const ctrl = await checkControl();
      if (ctrl !== 'continue') break;
      ep.currentMediaId = anime.id;

      if (!completedCastings.has(anime.id) || opts.retryFailed) {
        const cRes = await ingestCastingsForAnime(kitsu, anime.id, {
          signal,
          vaLanguage: opts.vaLanguage ?? job.checkpoint.vaLanguage ?? null,
        });
        castingsProcessed += cRes.castingsReceived;
        vaLinked += cRes.voiceActorsLinked;
        if (cRes.ok) {
          completedCastings.add(anime.id);
          failedCastings.delete(anime.id);
        } else {
          failedCastings.add(anime.id);
          recordTaskError(job, `castings anime #${anime.id}: ${cRes.error || 'falha'}`);
          ep.failedMedia.push({
            mediaId: anime.id,
            title: getDisplayTitle(anime.title),
            reason: `castings: ${cRes.error || 'falha'}`,
            at: new Date().toISOString(),
          });
        }
      }

      if (!completedStaff.has(anime.id) || opts.retryFailed) {
        const sRes = await ingestStaffForAnime(kitsu, anime.id, { signal });
        staffProcessed += sRes.staffReceived;
        if (sRes.ok) {
          completedStaff.add(anime.id);
          failedStaff.delete(anime.id);
        } else {
          failedStaff.add(anime.id);
          recordTaskError(job, `staff anime #${anime.id}: ${sRes.error || 'falha'}`);
          ep.failedMedia.push({
            mediaId: anime.id,
            title: getDisplayTitle(anime.title),
            reason: `staff: ${sRes.error || 'falha'}`,
            at: new Date().toISOString(),
          });
        }
      }

      if (completedCastings.has(anime.id) && completedStaff.has(anime.id)) {
        if (!ep.completedMediaIds.includes(anime.id)) {
          ep.completedMediaIds.push(anime.id);
        }
        ep.failedMedia = ep.failedMedia.filter((f) => f.mediaId !== anime.id);
      }

      ep.completedCastingsMediaIds = Array.from(completedCastings);
      ep.completedStaffMediaIds = Array.from(completedStaff);
      job.checkpoint.failedCastingsMediaIds = Array.from(failedCastings);
      job.checkpoint.failedStaffMediaIds = Array.from(failedStaff);
      ep.lastUpdatedAt = new Date().toISOString();
      onBatchDone();

      await localStore.persistDatasets(['personagens', 'pessoas', 'dubladores', 'relacoes']);
      await localStore.persistCheckpointsAndJob(job);
      await taskStore.saveTask(job);
    }

    ep.currentMediaId = null;
    const remainingPending = kitsuAnimes.filter(
      (a) => !completedCastings.has(a.id) || !completedStaff.has(a.id),
    ).length;

    appendTaskLog(
      job,
      failedCastings.size > 0 || failedStaff.size > 0 || charStats.failed > 0 || peopleStats.failed > 0
        ? 'warn'
        : 'info',
      `Entidades Kitsu (conc=${kitsu.getConcurrency()}) — Personagens [Rec: ${charStats.received}, Novos: ${charStats.inserted}, Falhas: ${charStats.failed}], Pessoas [Rec: ${peopleStats.received}, Novos: ${peopleStats.inserted}, Falhas: ${peopleStats.failed}], Tags [Rec: ${tagStats.received}, Novos: ${tagStats.inserted}], Estúdios [Rec: ${studioStats.received}, Novos: ${studioStats.inserted}], Castings [Rec: ${castingsProcessed}, Dubladores vinculados: ${vaLinked}], Staff [Rec: ${staffProcessed}], Pendentes: ${remainingPending}.`,
    );

    if (kitsuAnimes.length === 0) {
      return 'nenhum anime Kitsu no acervo para coletar castings/staff';
    }
    if (remainingPending > 0) {
      return `castings/staff pendentes para ${remainingPending} anime(s) (de ${totalPendingBeforeLimit} no lote inicial)`;
    }
    return null;
  }
}

export const collectorManager = new CollectorManager();
