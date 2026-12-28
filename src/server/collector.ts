/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { formatSeasonPt, getDisplayTitle } from '../lib/format';
import {
  IDENTITY_PROVIDER,
  SCHEMA_VERSION,
  type CalendarScheduleRecord,
  type CheckpointState,
  type CollectorJobScope,
  type CollectorJobState,
  type CollectorLogEntry,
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
 * Ingests all castings pages for a single Kitsu anime ID into localStore.
 * Strictly separates voiceActor=true (creates VoiceActorRecord + character_voice_actor)
 * from non-voice castings (creates media_staff only).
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
      // Never confuse an error response with end-of-pagination
      break;
    }

    pageNum++;
    stats.pagesFetched++;

    const includedChars = new Map<number, any>();
    const includedPeople = new Map<number, any>();

    // First pass: upsert included characters & people so FKs always exist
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
        includedChars.set(charRecord.id, storedChar || charRecord);
        stats.charactersUpserted++;
      } else if (inc.type === 'people') {
        const personRecord = normalizeKitsuPerson(inc);
        personRecord.mediaIds = [animeId];
        localStore.upsertPerson(personRecord);
        const storedPerson = localStore.pessoas.get(personRecord.id);
        if (storedPerson && !storedPerson.mediaIds.includes(animeId)) {
          storedPerson.mediaIds.push(animeId);
        }
        includedPeople.set(personRecord.id, storedPerson || personRecord);
        stats.peopleUpserted++;
      }
    }

    // Second pass: construct relations from castings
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
 * Ingests all technical staff pages (/anime/{id}/staff) for a single Kitsu anime ID.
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

    // Track highest Kitsu ID seen
    if (
      !localStore.fullCatalogManifest.highestSeenKitsuId ||
      anime.id > localStore.fullCatalogManifest.highestSeenKitsuId
    ) {
      localStore.fullCatalogManifest.highestSeenKitsuId = anime.id;
    }

    // Anime -> Tag links (Kitsu Category IDs)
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

    // Anime -> Studio links (Kitsu Producer IDs)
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

    // Season grouping + anime-temporadas
    linkAnimeToSeason(anime);

    // Episode bundle metadata derived from Kitsu anime
    localStore.upsertEpisodeBundle(buildEpisodeBundleFromAnime(anime));

    // Direct Kitsu banner cache keyed by Kitsu Anime ID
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
  private abortController: AbortController | null = null;
  private activeJob: CollectorJobState | null = null;
  private pauseRequested = false;
  private cancelRequested = false;

  public async getStatus(): Promise<{
    job: CollectorJobState | null;
    checkpoints: Partial<Record<CollectorJobScope, CheckpointState>>;
    rateLimit: { limit: number; remaining: number; resetAt: number };
    isRunning: boolean;
    fullCatalogManifest: any;
    legacyDataDetected: boolean;
    legacySummary: typeof localStore.legacySummary;
    checkpointCompatibility: Record<string, boolean>;
  }> {
    await localStore.ensureLoaded();
    const job = this.activeJob ?? localStore.lastJobState;
    const checkpointCompatibility: Record<string, boolean> = {};
    for (const [scope, cp] of Object.entries(localStore.checkpoints)) {
      checkpointCompatibility[scope] = isCheckpointCompatible(cp);
    }
    return {
      job,
      checkpoints: localStore.checkpoints,
      rateLimit: { ...this.kitsu.lastRateLimit },
      isRunning: Boolean(this.activeJob && this.activeJob.status === 'running'),
      fullCatalogManifest: localStore.fullCatalogManifest,
      legacyDataDetected: localStore.legacyDataDetected,
      legacySummary: localStore.legacySummary,
      checkpointCompatibility,
    };
  }

  public pause(): boolean {
    if (!this.activeJob || this.activeJob.status !== 'running') return false;
    this.pauseRequested = true;
    this.addLog('warn', 'Pausa solicitada — salvando progresso.');
    return true;
  }

  public cancel(): boolean {
    if (!this.activeJob || this.activeJob.status !== 'running') return false;
    this.cancelRequested = true;
    this.abortController?.abort();
    this.addLog('warn', 'Cancelamento solicitado.');
    return true;
  }

  private addLog(level: CollectorLogEntry['level'], message: string): void {
    if (!this.activeJob) return;
    this.activeJob.logs.unshift({
      at: new Date().toISOString(),
      level,
      message,
    });
    if (this.activeJob.logs.length > 60) this.activeJob.logs.length = 60;
    this.activeJob.updatedAt = new Date().toISOString();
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

  public async startJob(opts: StartJobOptions): Promise<CollectorJobState> {
    await localStore.ensureLoaded();
    if (this.activeJob && this.activeJob.status === 'running') {
      throw new Error('Já existe uma coleta em andamento.');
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

    // Upgrade manifest metadata without deleting legacy records on disk
    localStore.fullCatalogManifest.schemaVersion = SCHEMA_VERSION;
    localStore.fullCatalogManifest.identityProvider = IDENTITY_PROVIDER;
    localStore.fullCatalogManifest.version = SCHEMA_VERSION;
    if (!localStore.fullCatalogManifest.startedAt) {
      localStore.fullCatalogManifest.startedAt = nowIso;
    }
    localStore.fullCatalogManifest.lastRunAt = nowIso;

    const job: CollectorJobState = {
      id: `job-${Date.now()}`,
      scope: opts.scope,
      status: 'running',
      startedAt: nowIso,
      updatedAt: nowIso,
      finishedAt: null,
      currentPage: checkpoint.currentPage,
      totalPages: checkpoint.lastPage,
      processedItems: checkpoint.processedItems,
      targetItems: opts.maxItems ?? null,
      requestsSent: 0,
      retries: 0,
      duplicatesMerged: 0,
      rateLimitRemaining: this.kitsu.lastRateLimit.remaining,
      rateLimitResetAt: this.kitsu.lastRateLimit.resetAt,
      lastError: null,
      message: `Iniciando coleta Kitsu (${opts.scope})...`,
      isCompleteResult: false,
      pendingSummary: null,
      checkpoint,
      logs: [],
    };

    this.activeJob = job;
    this.pauseRequested = false;
    this.cancelRequested = false;
    this.abortController = new AbortController();

    this.addLog('info', job.message);
    if (ignoredLegacyCp) {
      this.addLog(
        'warn',
        `Checkpoint legado incompatível para "${opts.scope}" ignorado. Iniciando novo checkpoint Kitsu v${SCHEMA_VERSION}.`,
      );
    }
    await localStore.persistCheckpointsAndJob(job);

    void this.executeJob(job, opts);
    return job;
  }

  private async executeJob(job: CollectorJobState, opts: StartJobOptions): Promise<void> {
    const signal = this.abortController!.signal;
    const statsStart = this.kitsu.getStats();
    let entityPendingReason: string | null = null;

    try {
      if (job.scope === 'full_catalog' || job.scope === 'catalog') {
        await this.runCatalogCollection(job, signal);
      } else if (job.scope === 'calendar') {
        await this.runCalendarCollection(job, signal);
      } else if (job.scope === 'entities') {
        entityPendingReason = await this.runEntitiesCollection(job, signal, opts);
      } else if (job.scope === 'studios') {
        await this.runStudiosCollection(job, signal);
      } else if (job.scope === 'current_season') {
        const filter: Record<string, string> = {};
        if (opts.season) filter.season = opts.season.toLowerCase();
        if (opts.seasonYear) filter.seasonYear = String(opts.seasonYear);
        await this.runCatalogCollection(job, signal, filter);
      } else {
        await this.runCatalogCollection(job, signal);
      }

      const failedPagesCount = job.checkpoint.failedPages.length;
      const failedCastingsCount = job.checkpoint.failedCastingsMediaIds?.length ?? 0;
      const failedStaffCount = job.checkpoint.failedStaffMediaIds?.length ?? 0;
      const reachedMaxPages = Boolean(
        job.checkpoint.maxPages &&
          job.currentPage >= job.checkpoint.maxPages &&
          job.totalPages &&
          job.checkpoint.maxPages < job.totalPages,
      );

      if (this.pauseRequested) {
        job.status = 'paused';
        job.isCompleteResult = false;
        job.pendingSummary = `Páginas com falha: ${failedPagesCount}. Próxima página: ${job.checkpoint.currentPage}.`;
        job.message = `Coleta pausada com checkpoint salvo. ${job.pendingSummary}`;
      } else if (
        failedPagesCount > 0 ||
        failedCastingsCount > 0 ||
        failedStaffCount > 0 ||
        reachedMaxPages ||
        Boolean(entityPendingReason)
      ) {
        job.status = 'partial';
        job.isCompleteResult = false;
        const parts: string[] = [];
        if (failedPagesCount > 0) parts.push(`páginas com falha: ${failedPagesCount}`);
        if (failedCastingsCount > 0) parts.push(`castings com falha: ${failedCastingsCount}`);
        if (failedStaffCount > 0) parts.push(`staff com falha: ${failedStaffCount}`);
        if (reachedMaxPages) parts.push(`limitado a ${job.checkpoint.maxPages} páginas`);
        if (entityPendingReason) parts.push(entityPendingReason);
        job.pendingSummary = parts.join(' · ');
        job.message = `Coleta parcial concluída. ${job.pendingSummary}`;
        if (job.scope === 'full_catalog') {
          localStore.fullCatalogManifest.completenessStatus =
            failedPagesCount > 0 ? 'incomplete_with_errors' : 'partial';
        }
      } else {
        job.status = 'completed';
        job.isCompleteResult = true;
        job.pendingSummary = null;
        job.message = 'Coleta concluída com sucesso.';
        if (job.scope === 'full_catalog') {
          localStore.fullCatalogManifest.completenessStatus = 'complete';
          localStore.fullCatalogManifest.completedAt = new Date().toISOString();
        }
      }
      this.addLog(job.status === 'completed' ? 'info' : 'warn', job.message);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro na execução';
      job.status = this.cancelRequested ? 'cancelled' : 'error';
      job.isCompleteResult = false;
      job.lastError = msg;
      job.message = `Erro: ${msg}`;
      if (job.scope === 'full_catalog' && !this.cancelRequested) {
        localStore.fullCatalogManifest.completenessStatus = 'incomplete_with_errors';
      }
      this.addLog('error', msg);
    } finally {
      const statsEnd = this.kitsu.getStats();
      job.requestsSent = statsEnd.totalRequests - statsStart.totalRequests;
      job.retries = statsEnd.totalRetries - statsStart.totalRetries;
      job.rateLimitRemaining = this.kitsu.lastRateLimit.remaining;
      job.rateLimitResetAt = this.kitsu.lastRateLimit.resetAt;
      job.finishedAt = job.status === 'paused' ? null : new Date().toISOString();

      localStore.fullCatalogManifest.totalUniqueCollected = localStore.animes.size;
      localStore.fullCatalogManifest.totalDuplicatesMerged = localStore.duplicatesDetected;
      localStore.fullCatalogManifest.totalFailures =
        job.checkpoint.failedPages.length +
        (job.checkpoint.failedCastingsMediaIds?.length ?? 0) +
        (job.checkpoint.failedStaffMediaIds?.length ?? 0);

      await localStore.persistDatasets();
      await localStore.persistCheckpointsAndJob(job);
      this.abortController = null;
    }
  }

  private async runCatalogCollection(
    job: CollectorJobState,
    signal: AbortSignal,
    filterParams?: Record<string, string>,
  ): Promise<void> {
    const limit = KITSU_MAX_PAGE_LIMIT;
    const maxPages = job.checkpoint.maxPages;
    const statsStart = this.kitsu.getStats();

    if (job.scope === 'full_catalog') {
      localStore.fullCatalogManifest.completenessStatus = 'in_progress';
    }

    const pendingRetryPages = Array.from(new Set(job.checkpoint.failedPages)).sort((a, b) => a - b);
    job.checkpoint.failedPages = [];

    const runBatch = async (pages: number[]): Promise<{ sawEnd: boolean }> => {
      const results = await Promise.all(
        pages.map(async (p) => {
          const offset = (p - 1) * limit;
          const res = await this.kitsu.fetchAnimePage(offset, limit, '-popularityRank', filterParams, signal);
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
          job.lastError = res.error || `Falha na página Kitsu ${page}`;
          this.addLog('warn', `Falha na página Kitsu ${page}: ${job.lastError} (registrada para retentativa).`);
          continue;
        }

        if (res.meta.count > 0) {
          const computedTotalPages = Math.ceil(res.meta.count / limit);
          job.totalPages = computedTotalPages;
          job.checkpoint.lastPage = computedTotalPages;
        }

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

      job.checkpoint.processedItems = job.processedItems;
      job.checkpoint.updatedAt = new Date().toISOString();
      const s = this.kitsu.getStats();
      job.requestsSent = s.totalRequests - statsStart.totalRequests;
      job.retries = s.totalRetries - statsStart.totalRetries;
      job.rateLimitRemaining = this.kitsu.lastRateLimit.remaining;

      this.addLog(
        batchFailed > 0 ? 'warn' : 'info',
        `Lote Kitsu [${pages[0]}–${pages[pages.length - 1]}] (conc=${s.effectiveConcurrency}): recebidos=${batchReceived}, novos=${batchNew}, duplicados=${batchDup}, falhas=${batchFailed}. Total único=${localStore.animes.size}`,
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

      return { sawEnd };
    };

    if (pendingRetryPages.length > 0 && !this.pauseRequested && !this.cancelRequested) {
      const batchSize = Math.max(1, this.kitsu.getConcurrency());
      for (let i = 0; i < pendingRetryPages.length && !this.pauseRequested && !this.cancelRequested; i += batchSize) {
        await runBatch(pendingRetryPages.slice(i, i + batchSize));
      }
    }

    let nextPage = Math.max(1, job.checkpoint.currentPage);
    let hasMore = true;

    while (hasMore && !this.pauseRequested && !this.cancelRequested) {
      if (maxPages && nextPage > maxPages) break;

      const batchSize = Math.max(1, this.kitsu.getConcurrency());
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

      if (sawEnd || (job.checkpoint.lastPage && nextPage > job.checkpoint.lastPage)) {
        hasMore = false;
      }
    }
  }

  private async runStudiosCollection(job: CollectorJobState, signal: AbortSignal): Promise<void> {
    const limit = KITSU_MAX_PAGE_LIMIT;
    const maxPages = job.checkpoint.maxPages;
    let studioPage = Math.max(1, job.checkpoint.studioPage ?? job.checkpoint.currentPage ?? 1);
    let totalPages: number | null = null;
    let hasMore = true;
    let received = 0;
    let inserted = 0;

    while (hasMore && !this.pauseRequested && !this.cancelRequested) {
      if (maxPages && studioPage > maxPages) break;
      const batchSize = Math.max(1, this.kitsu.getConcurrency());
      const pages: number[] = [];
      for (let i = 0; i < batchSize; i++) {
        const p = studioPage + i;
        if (maxPages && p > maxPages) break;
        if (totalPages && p > totalPages) break;
        pages.push(p);
      }
      if (pages.length === 0) break;

      const results = await Promise.all(
        pages.map(async (p) => ({
          page: p,
          res: await this.kitsu.fetchProducersPage((p - 1) * limit, limit, signal),
        })),
      );

      let sawEnd = false;
      for (const { page, res } of results) {
        if (!res.ok) {
          if (!job.checkpoint.failedPages.includes(page)) job.checkpoint.failedPages.push(page);
          job.lastError = res.error || `Falha em produtores pág. ${page}`;
          this.addLog('warn', job.lastError);
          continue;
        }
        if (res.meta.count > 0) {
          totalPages = Math.ceil(res.meta.count / limit);
          job.totalPages = totalPages;
          job.checkpoint.lastPage = totalPages;
        }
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
      job.currentPage = studioPage;
      job.checkpoint.currentPage = studioPage;
      job.checkpoint.studioPage = studioPage;
      job.checkpoint.updatedAt = new Date().toISOString();
      localStore.fullCatalogManifest.entityProgress.currentStudioPage = studioPage;
      await localStore.persistDatasets(['estudios']);
      await localStore.persistCheckpointsAndJob(job);

      if (sawEnd || (totalPages && studioPage > totalPages)) hasMore = false;
    }

    this.addLog('info', `Produtoras/Estúdios Kitsu: recebidos=${received}, novos=${inserted}.`);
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

      if (matchedAnime) {
        matchedCount++;
      } else {
        unmatchedCount++;
      }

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

    this.addLog(
      unmatchedCount > 0 ? 'warn' : 'info',
      `Calendário Taizen coletado: ${items.length} transmissões (vinculadas ao Kitsu via idMal=${matchedCount}, sem vínculo=${unmatchedCount}).`,
    );
    await localStore.persistDatasets(['calendario', 'episodios-hoje', 'episodios']);
  }

  /**
   * Collects global Kitsu entities sequentially by category AND traverses per-anime
   * castings (/castings?filter[media_type]=Anime&filter[media_id]=...) and staff (/anime/{id}/staff).
   * Returns a pending reason string if work remains incomplete.
   */
  private async runEntitiesCollection(
    job: CollectorJobState,
    signal: AbortSignal,
    opts: StartJobOptions,
  ): Promise<string | null> {
    const limit = KITSU_MAX_PAGE_LIMIT;
    const statsStart = this.kitsu.getStats();
    const ep = localStore.fullCatalogManifest.entityProgress;
    ep.mode = 'exhaustive';

    const paginateGlobal = async (
      label: string,
      startPage: number,
      fetchFn: (offset: number, lim: number, sig: AbortSignal) => Promise<any>,
      upsertFn: (raw: any) => boolean,
      persistKeys: Array<'personagens' | 'pessoas' | 'tags' | 'estudios'>,
      setPage: (p: number) => void,
    ): Promise<{ received: number; inserted: number; dups: number; failed: number }> => {
      let page = Math.max(1, startPage);
      let totalPages: number | null = null;
      let hasMore = true;
      let received = 0;
      let inserted = 0;
      let dups = 0;
      let failed = 0;

      while (hasMore && !this.pauseRequested && !this.cancelRequested) {
        const batchSize = Math.max(1, this.kitsu.getConcurrency());
        const pages: number[] = [];
        for (let i = 0; i < batchSize; i++) {
          const p = page + i;
          if (totalPages && p > totalPages) break;
          pages.push(p);
        }
        if (pages.length === 0) break;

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
            job.lastError = res.error || `Falha em ${label} pág. ${p}`;
            this.addLog('warn', `Falha em ${label} pág. ${p}: ${job.lastError}`);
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
        setPage(page);
        job.checkpoint.processedItems = job.processedItems;
        job.checkpoint.updatedAt = new Date().toISOString();
        ep.lastUpdatedAt = job.checkpoint.updatedAt;
        await localStore.persistDatasets(persistKeys);
        await localStore.persistCheckpointsAndJob(job);

        if (sawEnd || (totalPages && page > totalPages)) hasMore = false;
      }

      return { received, inserted, dups, failed };
    };

    // 1. Global Characters
    const charStats = await paginateGlobal(
      'personagens',
      job.checkpoint.charPage ?? ep.currentCharPage ?? 1,
      (offset, lim, sig) => this.kitsu.fetchCharactersPage(offset, lim, sig),
      (raw) => localStore.upsertCharacter(normalizeKitsuCharacter(raw)),
      ['personagens'],
      (p) => {
        job.checkpoint.charPage = p;
        ep.currentCharPage = p;
      },
    );

    // 2. Global People (never sets isVoiceActor=true here — only castings prove VA role)
    const peopleStats = await paginateGlobal(
      'pessoas',
      job.checkpoint.staffPage ?? ep.currentStaffPage ?? 1,
      (offset, lim, sig) => this.kitsu.fetchPeoplePage(offset, lim, sig),
      (raw) => localStore.upsertPerson(normalizeKitsuPerson(raw)),
      ['pessoas'],
      (p) => {
        job.checkpoint.staffPage = p;
        ep.currentStaffPage = p;
      },
    );

    // 3. Global Categories / Tags
    const tagStats = await paginateGlobal(
      'tags/categorias',
      job.checkpoint.tagPage ?? ep.currentTagPage ?? 1,
      (offset, lim, sig) => this.kitsu.fetchCategoriesPage(offset, lim, sig),
      (raw) => localStore.upsertTag(normalizeKitsuTag(raw)),
      ['tags'],
      (p) => {
        job.checkpoint.tagPage = p;
        ep.currentTagPage = p;
      },
    );

    // 4. Global Producers / Studios
    const studioStats = await paginateGlobal(
      'estúdios/produtoras',
      job.checkpoint.studioPage ?? ep.currentStudioPage ?? 1,
      (offset, lim, sig) => this.kitsu.fetchProducersPage(offset, lim, sig),
      (raw) => localStore.upsertStudio(normalizeKitsuStudio(raw)),
      ['estudios'],
      (p) => {
        job.checkpoint.studioPage = p;
        ep.currentStudioPage = p;
      },
    );

    // 5. Per-anime Castings & Staff (strictly Kitsu animes only)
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
      if (this.pauseRequested || this.cancelRequested) break;
      ep.currentMediaId = anime.id;

      if (!completedCastings.has(anime.id) || opts.retryFailed) {
        const cRes = await ingestCastingsForAnime(this.kitsu, anime.id, {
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
          ep.failedMedia.push({
            mediaId: anime.id,
            title: getDisplayTitle(anime.title),
            reason: `castings: ${cRes.error || 'falha'}`,
            at: new Date().toISOString(),
          });
        }
      }

      if (!completedStaff.has(anime.id) || opts.retryFailed) {
        const sRes = await ingestStaffForAnime(this.kitsu, anime.id, { signal });
        staffProcessed += sRes.staffReceived;
        if (sRes.ok) {
          completedStaff.add(anime.id);
          failedStaff.delete(anime.id);
        } else {
          failedStaff.add(anime.id);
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

      await localStore.persistDatasets(['personagens', 'pessoas', 'dubladores', 'relacoes']);
      await localStore.persistCheckpointsAndJob(job);
    }

    ep.currentMediaId = null;
    const statsEnd = this.kitsu.getStats();
    job.requestsSent = statsEnd.totalRequests - statsStart.totalRequests;
    job.retries = statsEnd.totalRetries - statsStart.totalRetries;

    const remainingPending = kitsuAnimes.filter(
      (a) => !completedCastings.has(a.id) || !completedStaff.has(a.id),
    ).length;

    this.addLog(
      failedCastings.size > 0 || failedStaff.size > 0 || charStats.failed > 0 || peopleStats.failed > 0
        ? 'warn'
        : 'info',
      `Entidades Kitsu (conc=${statsEnd.effectiveConcurrency}) — Personagens [Rec: ${charStats.received}, Novos: ${charStats.inserted}, Falhas: ${charStats.failed}], Pessoas [Rec: ${peopleStats.received}, Novos: ${peopleStats.inserted}, Falhas: ${peopleStats.failed}], Tags [Rec: ${tagStats.received}, Novos: ${tagStats.inserted}], Estúdios [Rec: ${studioStats.received}, Novos: ${studioStats.inserted}], Castings [Rec: ${castingsProcessed}, Dubladores vinculados: ${vaLinked}], Staff [Rec: ${staffProcessed}], Pendentes: ${remainingPending}.`,
    );

    if (kitsuAnimes.length === 0) {
      return 'nenhum anime Kitsu no acervo para coletar castings/staff';
    }
    if (remainingPending > 0 && !this.pauseRequested && !this.cancelRequested) {
      return `castings/staff pendentes para ${remainingPending} anime(s) (de ${totalPendingBeforeLimit} no lote inicial)`;
    }
    return null;
  }
}

export const collectorManager = new CollectorManager();
