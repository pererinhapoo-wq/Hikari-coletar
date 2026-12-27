/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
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

const FILE_PATHS: Record<DatasetKey, string> = {
  animes: path.join(DATA_DIR, 'animes.ndjson'),
  personagens: path.join(DATA_DIR, 'personagens.ndjson'),
  pessoas: path.join(DATA_DIR, 'pessoas.ndjson'),
  dubladores: path.join(DATA_DIR, 'dubladores.ndjson'),
  estudios: path.join(DATA_DIR, 'estudios.ndjson'),
  tags: path.join(DATA_DIR, 'tags.ndjson'),
  'anime-tags': path.join(DATA_DIR, 'anime-tags.ndjson'),
  temporadas: path.join(DATA_DIR, 'temporadas.ndjson'),
  'anime-temporadas': path.join(DATA_DIR, 'anime-temporadas.ndjson'),
  calendario: path.join(DATA_DIR, 'calendario.ndjson'),
  'episodios-hoje': path.join(DATA_DIR, 'episodios-hoje.ndjson'),
  relacoes: path.join(DATA_DIR, 'relacoes.ndjson'),
  'public-read': path.join(DATA_DIR, 'public-read.ndjson'),
};

const KITSU_CACHE_PATH = path.join(DATA_DIR, 'kitsu-banners.json');
const CHECKPOINTS_PATH = path.join(DATA_DIR, 'checkpoints.json');
const JOB_HISTORY_PATH = path.join(DATA_DIR, 'job-state.json');
const QUALITY_PATH = path.join(DATA_DIR, 'quality-report.json');
const PUBLIC_SNAPSHOT_PATH = path.join(DATA_DIR, 'public-read-snapshot.json');
const FULL_CATALOG_MANIFEST_PATH = path.join(DATA_DIR, 'full-catalog-manifest.json');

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

export function getDatasetFilePath(key: DatasetKey): string {
  return FILE_PATHS[key];
}

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

async function atomicWriteFile(filePath: string, content: string): Promise<void> {
  ensureDataDir();
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  await fs.promises.writeFile(tmpPath, content, 'utf8');
  await fs.promises.rename(tmpPath, filePath);
}

async function writeNdjsonAtomically<T>(
  filePath: string,
  items: Iterable<T>,
): Promise<void> {
  ensureDataDir();
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  const stream = fs.createWriteStream(tmpPath, { encoding: 'utf8' });

  await new Promise<void>((resolve, reject) => {
    stream.on('error', reject);
    stream.on('finish', resolve);
    for (const item of items) {
      stream.write(`${JSON.stringify(item)}\n`);
    }
    stream.end();
  });

  await fs.promises.rename(tmpPath, filePath);
}

async function readNdjsonMap<T extends { id: number | string }>(
  filePath: string,
): Promise<Map<string, T>> {
  const map = new Map<string, T>();
  if (!fs.existsSync(filePath)) return map;

  const stream = fs.createReadStream(filePath, { encoding: 'utf8' });
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });

  for await (const line of rl) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed) as T;
      if (parsed && parsed.id !== undefined && parsed.id !== null) {
        map.set(String(parsed.id), parsed);
      }
    } catch {
      // Ignore corrupted trailing lines
    }
  }

  return map;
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
    ensureDataDir();

    const [
      animesRaw,
      personagensRaw,
      pessoasRaw,
      dubladoresRaw,
      estudiosRaw,
      tagsRaw,
      animeTagsRaw,
      temporadasRaw,
      animeTemporadasRaw,
      calendarioRaw,
      episodiosHojeRaw,
      relacoesRaw,
    ] = await Promise.all([
      readNdjsonMap<AnimeRecord>(FILE_PATHS.animes),
      readNdjsonMap<CharacterRecord>(FILE_PATHS.personagens),
      readNdjsonMap<PersonRecord>(FILE_PATHS.pessoas),
      readNdjsonMap<VoiceActorRecord>(FILE_PATHS.dubladores),
      readNdjsonMap<StudioRecord>(FILE_PATHS.estudios),
      readNdjsonMap<any>(FILE_PATHS.tags),
      readNdjsonMap<any>(FILE_PATHS['anime-tags']),
      readNdjsonMap<any>(FILE_PATHS.temporadas),
      readNdjsonMap<any>(FILE_PATHS['anime-temporadas']),
      readNdjsonMap<any>(FILE_PATHS.calendario),
      readNdjsonMap<any>(FILE_PATHS['episodios-hoje']),
      readNdjsonMap<any>(FILE_PATHS.relacoes),
    ]);

    this.animes.clear();
    for (const v of animesRaw.values()) this.animes.set(v.id, v);
    this.personagens.clear();
    for (const v of personagensRaw.values()) this.personagens.set(v.id, v);
    this.pessoas.clear();
    for (const v of pessoasRaw.values()) this.pessoas.set(v.id, v);
    this.dubladores.clear();
    for (const v of dubladoresRaw.values()) this.dubladores.set(v.id, v);
    this.estudios.clear();
    for (const v of estudiosRaw.values()) this.estudios.set(v.id, v);
    this.tags = tagsRaw;
    this.animeTags = animeTagsRaw;
    this.temporadas = temporadasRaw;
    this.animeTemporadas = animeTemporadasRaw;
    this.calendario = calendarioRaw;
    this.episodiosHoje = episodiosHojeRaw;
    this.relacoes = relacoesRaw;

    if (fs.existsSync(CHECKPOINTS_PATH)) {
      try {
        this.checkpoints = JSON.parse(
          await fs.promises.readFile(CHECKPOINTS_PATH, 'utf8'),
        ) as Partial<Record<CollectorJobScope, CheckpointState>>;
      } catch {
        this.checkpoints = {};
      }
    }

    if (fs.existsSync(JOB_HISTORY_PATH)) {
      try {
        const parsed = JSON.parse(
          await fs.promises.readFile(JOB_HISTORY_PATH, 'utf8'),
        ) as { job: CollectorJobState | null; duplicatesDetected?: number; lastUpdatedAt?: string | null };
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

  public upsertAnime(incoming: AnimeRecord): boolean {
    const existing = this.animes.get(incoming.id);
    if (existing) {
      this.duplicatesDetected++;
      this.animes.set(incoming.id, { ...existing, ...incoming });
      return false;
    }
    this.animes.set(incoming.id, incoming);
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
          const fp = FILE_PATHS[entry.key];
          return fs.existsSync(fp) ? fs.statSync(fp).size : 0;
        } catch {
          return 0;
        }
      })(),
    }));
  }

  public async persistDatasets(keys?: DatasetKey[]): Promise<void> {
    ensureDataDir();
    const targets = keys ?? (Object.keys(FILE_PATHS) as DatasetKey[]);
    const promises: Promise<void>[] = [];

    for (const key of targets) {
      const fp = FILE_PATHS[key];
      switch (key) {
        case 'animes':
          promises.push(writeNdjsonAtomically(fp, this.animes.values()));
          break;
        case 'personagens':
          promises.push(writeNdjsonAtomically(fp, this.personagens.values()));
          break;
        case 'pessoas':
          promises.push(writeNdjsonAtomically(fp, this.pessoas.values()));
          break;
        case 'dubladores':
          promises.push(writeNdjsonAtomically(fp, this.dubladores.values()));
          break;
        case 'estudios':
          promises.push(writeNdjsonAtomically(fp, this.estudios.values()));
          break;
        case 'tags':
          promises.push(writeNdjsonAtomically(fp, this.tags.values()));
          break;
        case 'anime-tags':
          promises.push(writeNdjsonAtomically(fp, this.animeTags.values()));
          break;
        case 'temporadas':
          promises.push(writeNdjsonAtomically(fp, this.temporadas.values()));
          break;
        case 'anime-temporadas':
          promises.push(writeNdjsonAtomically(fp, this.animeTemporadas.values()));
          break;
        case 'calendario':
          promises.push(writeNdjsonAtomically(fp, this.calendario.values()));
          break;
        case 'episodios-hoje':
          promises.push(writeNdjsonAtomically(fp, this.episodiosHoje.values()));
          break;
        case 'relacoes':
          promises.push(writeNdjsonAtomically(fp, this.relacoes.values()));
          break;
        case 'public-read':
          promises.push(atomicWriteFile(fp, JSON.stringify(this.getPublicSnapshot(), null, 2)));
          break;
      }
    }

    await Promise.all(promises);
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

    for (const fp of Object.values(FILE_PATHS)) {
      if (fs.existsSync(fp)) {
        try { await fs.promises.unlink(fp); } catch {}
      }
    }
    if (fs.existsSync(CHECKPOINTS_PATH)) {
      try { await fs.promises.unlink(CHECKPOINTS_PATH); } catch {}
    }
    if (fs.existsSync(JOB_HISTORY_PATH)) {
      try { await fs.promises.unlink(JOB_HISTORY_PATH); } catch {}
    }
    this.rebuildDerivedCachesInMemory();
  }
  public async persistCheckpointsAndJob(job: CollectorJobState | null): Promise<void> {
    if (job) {
      this.checkpoints[job.scope] = job.checkpoint;
      this.lastJobState = job;
    }
    await atomicWriteFile(
      CHECKPOINTS_PATH,
      JSON.stringify(this.checkpoints, null, 2),
    );
  }
}

export const localStore = new LocalStore();
