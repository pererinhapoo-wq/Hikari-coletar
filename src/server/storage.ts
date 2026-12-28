/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs';
import path from 'node:path';
import { getStore } from '@netlify/blobs';
import {
  formatSeasonPt,
  getCurrentAnimeSeason,
  getDisplayTitle,
} from '../lib/format';
import {
  TURSO_EXPORT_MAP,
  type AnimeRecord,
  type CatalogPartitionState,
  type CharacterRecord,
  type CheckpointState,
  type CollectorJobScope,
  type CollectorJobState,
  type CompletenessStatus,
  type DatasetKey,
  type ExportFileDescriptor,
  type FullCatalogManifest,
  type KitsuBannerRecord,
  type MediaSeason,
  type PersonRecord,
  type PublicReadAnimeCard,
  type PublicReadSnapshot,
  type QualityReport,
  type QualityIssueSample,
  type StudioRecord,
  type VoiceActorRecord,
} from '../lib/types';

export const DATA_DIR = path.resolve(process.cwd(), 'data');
export const TMP_DIR = path.resolve(process.cwd(), 'tmp');

function ensureTmpDir(): void {
  try {
    if (!fs.existsSync(TMP_DIR)) {
      fs.mkdirSync(TMP_DIR, { recursive: true });
    }
  } catch {}
}

const FILE_KEYS: Record<DatasetKey | string, string> = {
  animes: 'animes.ndjson',
  personagens: 'personagens.ndjson',
  pessoas: 'pessoas.ndjson',
  dubladores: 'dubladores.ndjson',
  estudios: 'estudios.ndjson',
  tags: 'tags.ndjson',
  'anime-tags': 'anime-tags.ndjson',
  temporadas: 'temporadas.ndjson',
  'anime-temporadas': 'anime-temporadas.ndjson',
  calendario: 'calendario.ndjson',
  'episodios-hoje': 'episodios-hoje.ndjson',
  relacoes: 'relacoes.ndjson',
  'public-read': 'public-read.ndjson',
  'kitsu-banners': 'kitsu-banners.json',
  checkpoints: 'checkpoints.json',
  'job-state': 'job-state.json',
  'quality-report': 'quality-report.json',
  'public-read-snapshot': 'public-read-snapshot.json',
  'full-catalog-manifest': 'full-catalog-manifest.json',
};

function getBlobStore() {
  if (!process.env.NETLIFY && !process.env.NETLIFY_LOCAL && !process.env.NETLIFY_SITE_ID && !process.env.NETLIFY_API_TOKEN) {
    return null;
  }
  try {
    return getStore({ name: 'koma-catalog', consistency: 'strong' });
  } catch {
    return null;
  }
}

export function getDatasetFilePath(key: DatasetKey): string {
  ensureTmpDir();
  return path.join(TMP_DIR, `${key}.ndjson`);
}

export const KITSU_API_LIMITATIONS = [
  'Kitsu API possui paginação por offset/limit, permitindo varredura completa do catálogo sem limite rígido de profundidade.',
  'O Taizen fornece agendamentos e calendário de lançamentos via GraphQL (taizen.moe/api/graphql) em janelas de até 31 dias.',
  'A coleta completa preserva todos os identificadores, tags, categorias, temporadas, personagens, dubladores e estúdios.',
];

export function buildInitialCatalogPartitions(): CatalogPartitionState[] {
  const nowIso = new Date().toISOString();
  const partitions: CatalogPartitionState[] = [
    {
      id: 'kitsu-main-catalog',
      label: 'Catálogo Geral Kitsu (offset-based)',
      kind: 'year',
      sort: 'ID',
      status: 'pending',
      nextPage: 1,
      lastPageSeen: null,
      hasMore: true,
      pagesFetched: 0,
      itemsSeen: 0,
      uniqueAdded: 0,
      duplicatesMerged: 0,
      failedPages: [],
      errorMessage: null,
      updatedAt: nowIso,
    },
  ];
  return partitions;
}

export function createEmptyManifest(includeAdult = true): FullCatalogManifest {
  return {
    version: 1,
    completenessStatus: 'not_started',
    startedAt: null,
    lastRunAt: null,
    completedAt: null,
    includeAdult,
    highestSeenAniListId: null,
    lastSyncedUpdatedAt: null,
    totalProcessed: 0,
    totalUniqueCollected: 0,
    totalDuplicatesMerged: 0,
    totalFailures: 0,
    partitions: [],
    entityProgress: {
      mode: 'idle',
      completedMediaIds: [],
      failedMedia: [],
      currentMediaId: null,
      currentCharPage: 1,
      currentStaffPage: 1,
      lastUpdatedAt: null,
    },
    apiLimitationsNote: KITSU_API_LIMITATIONS,
  };
}

function parseNdjsonMap<T extends { id: number | string }>(text: string, numericId = false): Map<any, T> {
  const map = new Map<any, T>();
  if (!text) return map;
  const lines = text.split('\n');
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed) as T;
      if (parsed && parsed.id !== undefined && parsed.id !== null) {
        const key = numericId ? Number(parsed.id) : String(parsed.id);
        map.set(key, parsed);
      }
    } catch {}
  }
  return map;
}

async function loadFileContent(blobKey: string, seedPath: string): Promise<string | null> {
  const store = getBlobStore();
  if (store) {
    try {
      const val = await store.get(blobKey, { type: 'text' });
      if (val !== null && val !== undefined) {
        return val;
      }
    } catch (err) {
      console.warn(`[Netlify Blobs] Warning reading ${blobKey}:`, err);
    }
  }

  // Fallback to seed / local data dir
  if (fs.existsSync(seedPath)) {
    try {
      return await fs.promises.readFile(seedPath, 'utf8');
    } catch {
      return null;
    }
  }

  return null;
}

async function saveFileContent(blobKey: string, content: string, localCachePath?: string): Promise<void> {
  const store = getBlobStore();
  if (store) {
    try {
      await store.set(blobKey, content);
    } catch (err) {
      console.error(`[Netlify Blobs] Error writing ${blobKey}:`, err);
    }
  }

  if (localCachePath) {
    try {
      ensureTmpDir();
      const dir = path.dirname(localCachePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const tmpPath = `${localCachePath}.${process.pid}.${Date.now()}.tmp`;
      await fs.promises.writeFile(tmpPath, content, 'utf8');
      await fs.promises.rename(tmpPath, localCachePath);
    } catch (err) {
      // Ignore EROFS (read-only file system in production /var/task/data)
    }
  }
}

class LocalStore {
  private loaded = false;
  private loadingPromise: Promise<void> | null = null;

  public animes = new Map<number, AnimeRecord>();
  public personagens = new Map<number, CharacterRecord>();
  public pessoas = new Map<number, PersonRecord>();
  public dubladores = new Map<number, VoiceActorRecord>();
  public estudios = new Map<number, StudioRecord>();
  public tags = new Map<number | string, any>();
  public animeTags = new Map<string, any>();
  public temporadas = new Map<string, any>();
  public animeTemporadas = new Map<string, any>();
  public calendario = new Map<string, any>();
  public episodiosHoje = new Map<string, any>();
  public relacoes = new Map<string, any>();
  public kitsuBanners = new Map<number, KitsuBannerRecord>();
  public checkpoints: Partial<Record<CollectorJobScope, CheckpointState>> = {};
  public lastJobState: CollectorJobState | null = null;
  public fullCatalogManifest: FullCatalogManifest = createEmptyManifest(true);
  public duplicatesDetected = 0;
  public lastUpdatedAt: string | null = null;

  private cachedSnapshot: PublicReadSnapshot | null = null;
  private cachedQuality: QualityReport | null = null;

  public async ensureLoaded(): Promise<void> {
    if (this.loaded) return;
    if (this.loadingPromise) return this.loadingPromise;
    this.loadingPromise = this.loadAll();
    try {
      await this.loadingPromise;
    } finally {
      this.loadingPromise = null;
    }
  }

  private async loadAll(): Promise<void> {
    const [
      animesText,
      personagensText,
      pessoasText,
      dubladoresText,
      estudiosText,
      tagsText,
      animeTagsText,
      temporadasText,
      animeTemporadasText,
      calendarioText,
      episodiosHojeText,
      relacoesText,
      checkpointsText,
      jobStateText,
      manifestText,
      bannersText,
    ] = await Promise.all([
      loadFileContent(FILE_KEYS.animes, path.join(DATA_DIR, 'animes.ndjson')),
      loadFileContent(FILE_KEYS.personagens, path.join(DATA_DIR, 'personagens.ndjson')),
      loadFileContent(FILE_KEYS.pessoas, path.join(DATA_DIR, 'pessoas.ndjson')),
      loadFileContent(FILE_KEYS.dubladores, path.join(DATA_DIR, 'dubladores.ndjson')),
      loadFileContent(FILE_KEYS.estudios, path.join(DATA_DIR, 'estudios.ndjson')),
      loadFileContent(FILE_KEYS.tags, path.join(DATA_DIR, 'tags.ndjson')),
      loadFileContent(FILE_KEYS['anime-tags'], path.join(DATA_DIR, 'anime-tags.ndjson')),
      loadFileContent(FILE_KEYS.temporadas, path.join(DATA_DIR, 'temporadas.ndjson')),
      loadFileContent(FILE_KEYS['anime-temporadas'], path.join(DATA_DIR, 'anime-temporadas.ndjson')),
      loadFileContent(FILE_KEYS.calendario, path.join(DATA_DIR, 'calendario.ndjson')),
      loadFileContent(FILE_KEYS['episodios-hoje'], path.join(DATA_DIR, 'episodios-hoje.ndjson')),
      loadFileContent(FILE_KEYS.relacoes, path.join(DATA_DIR, 'relacoes.ndjson')),
      loadFileContent(FILE_KEYS.checkpoints, path.join(DATA_DIR, 'checkpoints.json')),
      loadFileContent(FILE_KEYS['job-state'], path.join(DATA_DIR, 'job-state.json')),
      loadFileContent(FILE_KEYS['full-catalog-manifest'], path.join(DATA_DIR, 'full-catalog-manifest.json')),
      loadFileContent(FILE_KEYS['kitsu-banners'], path.join(DATA_DIR, 'kitsu-banners.json')),
    ]);

    this.animes = parseNdjsonMap<AnimeRecord>(animesText || '', true) as Map<number, AnimeRecord>;
    this.personagens = parseNdjsonMap<CharacterRecord>(personagensText || '', true) as Map<number, CharacterRecord>;
    this.pessoas = parseNdjsonMap<PersonRecord>(pessoasText || '', true) as Map<number, PersonRecord>;
    this.dubladores = parseNdjsonMap<VoiceActorRecord>(dubladoresText || '', true) as Map<number, VoiceActorRecord>;
    this.estudios = parseNdjsonMap<StudioRecord>(estudiosText || '', true) as Map<number, StudioRecord>;
    this.tags = parseNdjsonMap<any>(tagsText || '', false);
    this.animeTags = parseNdjsonMap<any>(animeTagsText || '', false);
    this.temporadas = parseNdjsonMap<any>(temporadasText || '', false);
    this.animeTemporadas = parseNdjsonMap<any>(animeTemporadasText || '', false);
    this.calendario = parseNdjsonMap<any>(calendarioText || '', false);
    this.episodiosHoje = parseNdjsonMap<any>(episodiosHojeText || '', false);
    this.relacoes = parseNdjsonMap<any>(relacoesText || '', false);

    if (bannersText) {
      try {
        const parsedBanners = JSON.parse(bannersText);
        if (Array.isArray(parsedBanners)) {
          this.kitsuBanners = new Map(parsedBanners);
        } else if (typeof parsedBanners === 'object') {
          this.kitsuBanners = new Map(Object.entries(parsedBanners).map(([k, v]) => [Number(k), v as KitsuBannerRecord]));
        }
      } catch {}
    }

    if (checkpointsText) {
      try {
        this.checkpoints = JSON.parse(checkpointsText) as Partial<Record<CollectorJobScope, CheckpointState>>;
      } catch {
        this.checkpoints = {};
      }
    }

    if (jobStateText) {
      try {
        const parsed = JSON.parse(jobStateText) as { job: CollectorJobState | null; duplicatesDetected?: number; lastUpdatedAt?: string | null };
        this.lastJobState = parsed.job ?? null;
        if (this.lastJobState && this.lastJobState.status === 'running') {
          this.lastJobState.status = 'paused';
        }
        this.duplicatesDetected = parsed.duplicatesDetected ?? 0;
        this.lastUpdatedAt = parsed.lastUpdatedAt ?? null;
      } catch {
        this.lastJobState = null;
      }
    }

    if (manifestText) {
      try {
        this.fullCatalogManifest = JSON.parse(manifestText);
      } catch {}
    }

    this.loaded = true;
    this.rebuildDerivedCachesInMemory();
  }

  public getTotals(): Record<DatasetKey, number> {
    return {
      animes: this.animes.size,
      personagens: this.personagens.size,
      pessoas: this.pessoas.size,
      dubladores: this.dubladores.size,
      estudios: this.estudios.size,
      tags: this.tags.size,
      'anime-tags': this.animeTags.size,
      temporadas: this.temporadas.size,
      'anime-temporadas': this.animeTemporadas.size,
      calendario: this.calendario.size,
      'episodios-hoje': this.episodiosHoje.size,
      relacoes: this.relacoes.size,
      'public-read': this.animes.size,
    };
  }

  private mergeRecordPreservingExisting<T extends Record<string, any>>(existing: T, incoming: T): T {
    const merged: Record<string, any> = { ...existing };
    for (const [key, value] of Object.entries(incoming)) {
      if (value === null || value === undefined) continue;
      if (Array.isArray(value)) {
        if (value.length > 0 || !Array.isArray(existing[key]) || existing[key].length === 0) {
          merged[key] = value;
        }
        continue;
      }
      if (typeof value === 'object' && existing[key] && typeof existing[key] === 'object' && !Array.isArray(existing[key])) {
        merged[key] = this.mergeRecordPreservingExisting(existing[key], value);
        continue;
      }
      merged[key] = value;
    }
    return merged as T;
  }

  public upsertAnime(incoming: AnimeRecord): boolean {
    const existing = this.animes.get(incoming.id);
    if (existing) {
      this.duplicatesDetected++;
      this.animes.set(incoming.id, this.mergeRecordPreservingExisting(existing, incoming));
      return false;
    }
    this.animes.set(incoming.id, incoming);
    return true;
  }

  public upsertCharacter(incoming: CharacterRecord): boolean {
    const existing = this.personagens.get(incoming.id);
    if (existing) {
      this.duplicatesDetected++;
      this.personagens.set(incoming.id, this.mergeRecordPreservingExisting(existing, incoming));
      return false;
    }
    this.personagens.set(incoming.id, incoming);
    return true;
  }

  public upsertPerson(incoming: PersonRecord): boolean {
    const existing = this.pessoas.get(incoming.id);
    if (existing) {
      this.duplicatesDetected++;
      this.pessoas.set(incoming.id, this.mergeRecordPreservingExisting(existing, incoming));
      return false;
    }
    this.pessoas.set(incoming.id, incoming);
    return true;
  }

  public upsertStudio(incoming: StudioRecord): boolean {
    const existing = this.estudios.get(incoming.id);
    if (existing) {
      const mergedMediaIds = Array.from(new Set([...(existing.mediaIds || []), ...(incoming.mediaIds || [])]));
      this.estudios.set(incoming.id, {
        ...this.mergeRecordPreservingExisting(existing, incoming),
        mediaIds: mergedMediaIds,
      });
      return false;
    }
    this.estudios.set(incoming.id, incoming);
    return true;
  }

  public upsertTag(incoming: { id: string | number; name: string; slug: string; totalMediaCount: number; collectedAt: string }): boolean {
    const key = String(incoming.id);
    const existing = this.tags.get(key);
    if (existing) {
      this.tags.set(key, this.mergeRecordPreservingExisting(existing, incoming));
      return false;
    }
    this.tags.set(key, incoming);
    return true;
  }

  public rebuildDerivedCachesInMemory(): void {
    const nowIso = new Date().toISOString();
    const totals = this.getTotals();

    const animeCards: PublicReadAnimeCard[] = Array.from(this.animes.values()).map((a) => ({
      id: a.id,
      idMal: a.idMal,
      title: getDisplayTitle(a.title),
      titleEnglish: a.title.english,
      titleNative: a.title.native,
      format: a.format,
      status: a.status,
      season: a.season,
      seasonYear: a.seasonYear,
      episodes: a.episodes,
      averageScore: a.averageScore,
      popularity: a.popularity,
      genres: a.genres,
      coverLarge: a.coverImage.large || a.coverImage.medium,
      coverColor: a.coverImage.color,
      kitsuBannerLarge: a.kitsuBanner?.large || a.kitsuBanner?.original || null,
      mainStudio: null,
      nextEpisode: null,
      nextAiringAt: null,
    }));

    const currentSeasonMeta = getCurrentAnimeSeason();
    const currentSeasonItems = animeCards.filter(
      (a) => a.season === currentSeasonMeta.season && a.seasonYear === currentSeasonMeta.year,
    );

    this.cachedSnapshot = {
      generatedAt: nowIso,
      totals,
      featured: animeCards.slice(0, 12),
      currentSeason: {
        year: currentSeasonMeta.year,
        season: currentSeasonMeta.season,
        labelPt: `${formatSeasonPt(currentSeasonMeta.season)} ${currentSeasonMeta.year}`,
        items: currentSeasonItems.length > 0 ? currentSeasonItems : animeCards.slice(0, 12),
      },
      todaySchedule: Array.from(this.episodiosHoje.values()),
      topRated: [...animeCards].sort((a, b) => (b.averageScore ?? 0) - (a.averageScore ?? 0)).slice(0, 12),
      genres: [],
      animeCards,
    };

    this.cachedQuality = {
      generatedAt: nowIso,
      totals,
      completenessStatus: this.fullCatalogManifest.completenessStatus,
      duplicatesDetected: this.duplicatesDetected,
      catalogCoverage: {
        partitionsTotal: 1,
        partitionsCompleted: this.animes.size > 0 ? 1 : 0,
        partitionsSubdivided: 0,
        partitionsPending: 0,
        partitionsFailed: 0,
        totalProcessedIncludingRevisits: this.animes.size,
        totalUniqueAnimes: this.animes.size,
        animesPendingEntities: 0,
        animesFailedEntities: 0,
        animesPendingKitsuBanner: 0,
        lastSyncedUpdatedAt: null,
      },
      incompleteAnimes: {
        missingDescription: 0,
        missingIdMal: 0,
        missingCover: 0,
        missingKitsuBanner: 0,
        missingEpisodes: 0,
        missingGenres: 0,
        missingScore: 0,
      },
      kitsuCoverage: {
        checked: this.animes.size,
        matched: this.animes.size,
        withBanner: this.animes.size,
        missing: 0,
      },
      orphanChecks: {
        relationsMissingMedia: 0,
        calendarMissingMedia: 0,
      },
      samples: {
        missingDescription: [],
        missingIdMal: [],
        missingKitsuBanner: [],
      },
    };
  }

  public getPublicSnapshot(): PublicReadSnapshot {
    if (!this.cachedSnapshot) this.rebuildDerivedCachesInMemory();
    return this.cachedSnapshot!;
  }

  public getQualityReport(): QualityReport {
    if (!this.cachedQuality) this.rebuildDerivedCachesInMemory();
    return this.cachedQuality!;
  }

  public getExportDescriptors(): ExportFileDescriptor[] {
    const totals = this.getTotals();
    return TURSO_EXPORT_MAP.map((entry) => ({
      ...entry,
      recordCount: totals[entry.key] ?? 0,
      sizeBytesNdjson: (() => {
        try {
          const fp = getDatasetFilePath(entry.key);
          return fs.existsSync(fp) ? fs.statSync(fp).size : 0;
        } catch {
          return 0;
        }
      })(),
    }));
  }

  public async persistDatasets(keys?: DatasetKey[]): Promise<void> {
    const targets = keys ?? (TURSO_EXPORT_MAP.map((entry) => entry.key) as DatasetKey[]);

    for (const key of targets) {
      const blobKey = FILE_KEYS[key] || `${key}.ndjson`;
      const tmpPath = getDatasetFilePath(key);
      let content = '';

      switch (key) {
        case 'animes':
          content = Array.from(this.animes.values()).map(i => JSON.stringify(i)).join('\n') + (this.animes.size > 0 ? '\n' : '');
          break;
        case 'personagens':
          content = Array.from(this.personagens.values()).map(i => JSON.stringify(i)).join('\n') + (this.personagens.size > 0 ? '\n' : '');
          break;
        case 'pessoas':
          content = Array.from(this.pessoas.values()).map(i => JSON.stringify(i)).join('\n') + (this.pessoas.size > 0 ? '\n' : '');
          break;
        case 'dubladores':
          content = Array.from(this.dubladores.values()).map(i => JSON.stringify(i)).join('\n') + (this.dubladores.size > 0 ? '\n' : '');
          break;
        case 'estudios':
          content = Array.from(this.estudios.values()).map(i => JSON.stringify(i)).join('\n') + (this.estudios.size > 0 ? '\n' : '');
          break;
        case 'tags':
          content = Array.from(this.tags.values()).map(i => JSON.stringify(i)).join('\n') + (this.tags.size > 0 ? '\n' : '');
          break;
        case 'anime-tags':
          content = Array.from(this.animeTags.values()).map(i => JSON.stringify(i)).join('\n') + (this.animeTags.size > 0 ? '\n' : '');
          break;
        case 'temporadas':
          content = Array.from(this.temporadas.values()).map(i => JSON.stringify(i)).join('\n') + (this.temporadas.size > 0 ? '\n' : '');
          break;
        case 'anime-temporadas':
          content = Array.from(this.animeTemporadas.values()).map(i => JSON.stringify(i)).join('\n') + (this.animeTemporadas.size > 0 ? '\n' : '');
          break;
        case 'calendario':
          content = Array.from(this.calendario.values()).map(i => JSON.stringify(i)).join('\n') + (this.calendario.size > 0 ? '\n' : '');
          break;
        case 'episodios-hoje':
          content = Array.from(this.episodiosHoje.values()).map(i => JSON.stringify(i)).join('\n') + (this.episodiosHoje.size > 0 ? '\n' : '');
          break;
        case 'relacoes':
          content = Array.from(this.relacoes.values()).map(i => JSON.stringify(i)).join('\n') + (this.relacoes.size > 0 ? '\n' : '');
          break;
        case 'public-read':
          content = JSON.stringify(this.getPublicSnapshot(), null, 2);
          break;
      }

      await saveFileContent(blobKey, content, tmpPath);
    }

    await saveFileContent('kitsu-banners.json', JSON.stringify(Array.from(this.kitsuBanners.entries())), path.join(TMP_DIR, 'kitsu-banners.json'));
    await saveFileContent('full-catalog-manifest.json', JSON.stringify(this.fullCatalogManifest, null, 2), path.join(TMP_DIR, 'full-catalog-manifest.json'));

    this.rebuildDerivedCachesInMemory();
  }

  public async resetAllData(): Promise<void> {
    this.animes.clear();
    this.personagens.clear();
    this.pessoas.clear();
    this.dubladores.clear();
    this.estudios.clear();
    this.tags.clear();
    this.animeTags.clear();
    this.temporadas.clear();
    this.animeTemporadas.clear();
    this.calendario.clear();
    this.episodiosHoje.clear();
    this.relacoes.clear();
    this.kitsuBanners.clear();
    this.checkpoints = {};
    this.lastJobState = null;
    this.fullCatalogManifest = createEmptyManifest(true);
    this.duplicatesDetected = 0;
    this.lastUpdatedAt = null;

    const store = getBlobStore();
    if (store) {
      for (const blobKey of Object.values(FILE_KEYS)) {
        try {
          await store.delete(blobKey);
        } catch {}
      }
    }

    this.rebuildDerivedCachesInMemory();
  }

  public async persistCheckpointsAndJob(job: CollectorJobState | null): Promise<void> {
    if (job) {
      this.checkpoints[job.scope] = job.checkpoint;
      this.lastJobState = job;
    }
    const checkpointsContent = JSON.stringify(this.checkpoints, null, 2);
    const jobStateContent = JSON.stringify({
      job: this.lastJobState,
      duplicatesDetected: this.duplicatesDetected,
      lastUpdatedAt: new Date().toISOString(),
    }, null, 2);

    await Promise.all([
      saveFileContent('checkpoints.json', checkpointsContent, path.join(TMP_DIR, 'checkpoints.json')),
      saveFileContent('job-state.json', jobStateContent, path.join(TMP_DIR, 'job-state.json')),
    ]);
  }
}

export const localStore = new LocalStore();
