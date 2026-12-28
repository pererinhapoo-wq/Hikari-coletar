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
  IDENTITY_PROVIDER,
  SCHEMA_VERSION,
  TURSO_EXPORT_MAP,
  type AnimeRecord,
  type CatalogPartitionState,
  type CharacterRecord,
  type CheckpointState,
  type CollectorJobScope,
  type CollectorJobState,
  type DatasetKey,
  type EpisodeBundleRecord,
  type ExportFileDescriptor,
  type FullCatalogManifest,
  type KitsuBannerRecord,
  type PersonRecord,
  type PublicReadAnimeCard,
  type PublicReadSnapshot,
  type QualityReport,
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
  episodios: 'episodios.ndjson',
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
    version: SCHEMA_VERSION,
    schemaVersion: SCHEMA_VERSION,
    identityProvider: IDENTITY_PROVIDER,
    completenessStatus: 'not_started',
    startedAt: null,
    lastRunAt: null,
    completedAt: null,
    includeAdult,
    highestSeenKitsuId: null,
    lastSyncedUpdatedAt: null,
    totalProcessed: 0,
    totalUniqueCollected: 0,
    totalDuplicatesMerged: 0,
    totalFailures: 0,
    partitions: [],
    entityProgress: {
      mode: 'idle',
      completedMediaIds: [],
      completedCastingsMediaIds: [],
      completedStaffMediaIds: [],
      failedMedia: [],
      currentMediaId: null,
      currentCharPage: 1,
      currentStaffPage: 1,
      currentTagPage: 1,
      currentStudioPage: 1,
      lastUpdatedAt: null,
    },
    apiLimitationsNote: KITSU_API_LIMITATIONS,
    legacyMigrationNotice: null,
  };
}

export function isCheckpointCompatible(cp?: CheckpointState | null): boolean {
  if (!cp) return false;
  return cp.schemaVersion === SCHEMA_VERSION && cp.identityProvider === IDENTITY_PROVIDER;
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
  public episodios = new Map<string, EpisodeBundleRecord>();
  public calendario = new Map<string, any>();
  public episodiosHoje = new Map<string, any>();
  public relacoes = new Map<string, any>();
  public kitsuBanners = new Map<number, KitsuBannerRecord>();
  public checkpoints: Partial<Record<CollectorJobScope, CheckpointState>> = {};
  public lastJobState: CollectorJobState | null = null;
  public fullCatalogManifest: FullCatalogManifest = createEmptyManifest(true);
  public duplicatesDetected = 0;
  public lastUpdatedAt: string | null = null;
  public legacyDataDetected = false;
  public legacySummary: {
    legacyAnimes: number;
    legacyCharacters: number;
    legacyPeople: number;
    legacyVoiceActors: number;
    legacyStudios: number;
    incompatibleCheckpoints: string[];
    legacyManifestDetected: boolean;
  } = {
    legacyAnimes: 0,
    legacyCharacters: 0,
    legacyPeople: 0,
    legacyVoiceActors: 0,
    legacyStudios: 0,
    incompatibleCheckpoints: [],
    legacyManifestDetected: false,
  };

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
      episodiosText,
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
      loadFileContent(FILE_KEYS.episodios, path.join(DATA_DIR, 'episodios.ndjson')),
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
    this.episodios = parseNdjsonMap<EpisodeBundleRecord>(episodiosText || '', false);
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
        const rawManifest = JSON.parse(manifestText) as Record<string, any>;
        const isLegacyManifest =
          rawManifest.identityProvider !== IDENTITY_PROVIDER ||
          rawManifest.schemaVersion !== SCHEMA_VERSION ||
          'highestSeenAniListId' in rawManifest;
        this.legacySummary.legacyManifestDetected = isLegacyManifest;
        this.fullCatalogManifest = {
          ...createEmptyManifest(rawManifest.includeAdult ?? true),
          ...rawManifest,
          schemaVersion: rawManifest.schemaVersion ?? rawManifest.version ?? 1,
          identityProvider: rawManifest.identityProvider,
          highestSeenKitsuId: rawManifest.highestSeenKitsuId ?? null,
          entityProgress: {
            ...createEmptyManifest(true).entityProgress,
            ...(rawManifest.entityProgress || {}),
          },
          apiLimitationsNote: KITSU_API_LIMITATIONS,
        };
      } catch {}
    }

    // Detect legacy non-Kitsu records safely WITHOUT deleting any persisted data
    const countLegacy = (iter: Iterable<any>) => {
      let c = 0;
      for (const item of iter) {
        if (item && item.source !== 'kitsu') c++;
      }
      return c;
    };
    this.legacySummary.legacyAnimes = countLegacy(this.animes.values());
    this.legacySummary.legacyCharacters = countLegacy(this.personagens.values());
    this.legacySummary.legacyPeople = countLegacy(this.pessoas.values());
    this.legacySummary.legacyVoiceActors = countLegacy(this.dubladores.values());
    this.legacySummary.legacyStudios = countLegacy(this.estudios.values());
    this.legacySummary.incompatibleCheckpoints = Object.entries(this.checkpoints)
      .filter(([, cp]) => !isCheckpointCompatible(cp))
      .map(([scope]) => scope);

    this.legacyDataDetected =
      this.legacySummary.legacyAnimes > 0 ||
      this.legacySummary.legacyCharacters > 0 ||
      this.legacySummary.legacyPeople > 0 ||
      this.legacySummary.legacyVoiceActors > 0 ||
      this.legacySummary.legacyStudios > 0 ||
      this.legacySummary.incompatibleCheckpoints.length > 0 ||
      this.legacySummary.legacyManifestDetected;

    if (this.legacyDataDetected) {
      this.fullCatalogManifest.legacyMigrationNotice =
        `Dados legados detectados (animes=${this.legacySummary.legacyAnimes}, personagens=${this.legacySummary.legacyCharacters}, pessoas=${this.legacySummary.legacyPeople}, dubladores=${this.legacySummary.legacyVoiceActors}, estudios=${this.legacySummary.legacyStudios}, checkpoints incompatíveis=[${this.legacySummary.incompatibleCheckpoints.join(', ')}]). Nenhum arquivo foi apagado automaticamente; checkpoints incompatíveis não serão retomados em coletas Kitsu.`;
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
      episodios: this.episodios.size,
      calendario: this.calendario.size,
      'episodios-hoje': this.episodiosHoje.size,
      relacoes: this.relacoes.size,
      'public-read': this.animes.size,
    };
  }

  public findAnimeByMalId(idMal: number | null | undefined): AnimeRecord | undefined {
    if (!idMal || !Number.isFinite(idMal) || idMal <= 0) return undefined;
    for (const anime of this.animes.values()) {
      if (anime.source === 'kitsu' && anime.idMal === idMal) {
        return anime;
      }
    }
    return undefined;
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

  public upsertTag(incoming: { id: string | number; source?: 'kitsu'; name: string; slug: string; totalMediaCount: number; collectedAt: string }): boolean {
    const key = String(incoming.id);
    const existing = this.tags.get(key);
    if (existing) {
      this.tags.set(key, this.mergeRecordPreservingExisting(existing, incoming));
      return false;
    }
    this.tags.set(key, incoming);
    return true;
  }

  public upsertVoiceActor(incoming: VoiceActorRecord): boolean {
    const existing = this.dubladores.get(incoming.id);
    if (existing) {
      const mergedLangs = Array.from(new Set([...(existing.languages || []), ...(incoming.languages || [])]));
      const mergedChars = Array.from(new Set([...(existing.characterIds || []), ...(incoming.characterIds || [])]));
      const mergedMedia = Array.from(new Set([...(existing.mediaIds || []), ...(incoming.mediaIds || [])]));
      this.dubladores.set(incoming.id, {
        ...this.mergeRecordPreservingExisting(existing, incoming),
        languages: mergedLangs,
        languageV2: existing.languageV2 || incoming.languageV2 || mergedLangs[0] || null,
        characterIds: mergedChars,
        mediaIds: mergedMedia,
      });
      return false;
    }
    this.dubladores.set(incoming.id, incoming);
    return true;
  }

  public upsertEpisodeBundle(incoming: EpisodeBundleRecord): boolean {
    const existing = this.episodios.get(incoming.id);
    if (existing) {
      const mergedSchedules = Array.from(
        new Set([...(existing.airingScheduleIds || []), ...(incoming.airingScheduleIds || [])]),
      );
      this.episodios.set(incoming.id, {
        ...this.mergeRecordPreservingExisting(existing, incoming),
        airingScheduleIds: mergedSchedules,
      });
      return false;
    }
    this.episodios.set(incoming.id, incoming);
    return true;
  }

  public rebuildDerivedCachesInMemory(): void {
    const nowIso = new Date().toISOString();
    const totals = this.getTotals();

    const genreCounts = new Map<string, number>();
    let missingDescription = 0;
    let missingIdMal = 0;
    let missingCover = 0;
    let missingKitsuBanner = 0;
    let missingEpisodes = 0;
    let missingGenres = 0;
    let missingScore = 0;
    let withBanner = 0;

    const missingDescriptionSamples: Array<{ id: number; label: string; issue: string }> = [];
    const missingIdMalSamples: Array<{ id: number; label: string; issue: string }> = [];
    const missingKitsuBannerSamples: Array<{ id: number; label: string; issue: string }> = [];

    for (const a of this.animes.values()) {
      const label = getDisplayTitle(a.title);
      if (!a.descriptionPlain) {
        missingDescription++;
        if (missingDescriptionSamples.length < 15) missingDescriptionSamples.push({ id: a.id, label, issue: 'Sinopse ausente' });
      }
      if (!a.idMal) {
        missingIdMal++;
        if (missingIdMalSamples.length < 15) missingIdMalSamples.push({ id: a.id, label, issue: 'Sem idMal mapeado no Kitsu' });
      }
      if (!a.coverImage.large && !a.coverImage.medium && !a.coverImage.extraLarge) {
        missingCover++;
      }
      const hasBanner = Boolean(a.kitsuBanner?.original || a.kitsuBanner?.large || a.kitsuBanner?.small);
      if (hasBanner) {
        withBanner++;
      } else {
        missingKitsuBanner++;
        if (missingKitsuBannerSamples.length < 15) missingKitsuBannerSamples.push({ id: a.id, label, issue: 'Banner Kitsu indisponível' });
      }
      if (a.episodes === null || a.episodes === undefined) missingEpisodes++;
      if (!a.genres || a.genres.length === 0) missingGenres++;
      if (a.averageScore === null || a.averageScore === undefined) missingScore++;
      for (const g of a.genres || []) {
        genreCounts.set(g, (genreCounts.get(g) ?? 0) + 1);
      }
    }

    const genres = Array.from(genreCounts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

    let relationsMissingMedia = 0;
    let relationsMissingCharacter = 0;
    let relationsMissingPerson = 0;
    let relationsMissingStudio = 0;
    for (const rel of this.relacoes.values()) {
      if (rel.mediaId !== null && rel.mediaId !== undefined && !this.animes.has(Number(rel.mediaId))) {
        relationsMissingMedia++;
      }
      if (rel.characterId !== null && rel.characterId !== undefined && !this.personagens.has(Number(rel.characterId))) {
        relationsMissingCharacter++;
      }
      if (rel.staffId !== null && rel.staffId !== undefined && !this.pessoas.has(Number(rel.staffId))) {
        relationsMissingPerson++;
      }
      if (rel.studioId !== null && rel.studioId !== undefined && !this.estudios.has(Number(rel.studioId))) {
        relationsMissingStudio++;
      }
    }

    let animeTagsMissingMedia = 0;
    let animeTagsMissingTag = 0;
    for (const at of this.animeTags.values()) {
      if (!this.animes.has(Number(at.animeId))) animeTagsMissingMedia++;
      if (!this.tags.has(String(at.tagId))) animeTagsMissingTag++;
    }

    let calendarMissingMedia = 0;
    let calendarUnmatched = 0;
    for (const cal of this.calendario.values()) {
      if (cal.mediaId === null || cal.mediaId === undefined) {
        calendarUnmatched++;
      } else if (!this.animes.has(Number(cal.mediaId))) {
        calendarMissingMedia++;
      }
    }

    const completedEntitiesSet = new Set([
      ...(this.fullCatalogManifest.entityProgress.completedCastingsMediaIds || []),
      ...(this.fullCatalogManifest.entityProgress.completedMediaIds || []),
    ]);
    let animesPendingEntities = 0;
    for (const id of this.animes.keys()) {
      if (!completedEntitiesSet.has(id)) animesPendingEntities++;
    }

    const animeCards: PublicReadAnimeCard[] = Array.from(this.animes.values()).map((a) => {
      const mainStudioId = a.mainStudioIds?.[0] ?? a.studioIds?.[0];
      const mainStudio = mainStudioId ? (this.estudios.get(mainStudioId)?.name ?? null) : null;
      return {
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
        mainStudio,
        nextEpisode: a.nextAiringEpisode?.episode ?? null,
        nextAiringAt: a.nextAiringEpisode?.airingAt ?? null,
      };
    });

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
      genres,
      animeCards,
    };

    const partitions = this.fullCatalogManifest.partitions || [];
    const partitionsCompleted = partitions.filter((p) => p.status === 'completed').length;
    const partitionsFailed = partitions.filter((p) => p.status === 'error').length;
    const partitionsPending = partitions.filter((p) => p.status === 'pending' || p.status === 'partial' || p.status === 'running').length;
    const partitionsSubdivided = partitions.filter((p) => p.status === 'subdivided').length;

    this.cachedQuality = {
      generatedAt: nowIso,
      totals,
      completenessStatus: this.fullCatalogManifest.completenessStatus,
      duplicatesDetected: this.duplicatesDetected,
      catalogCoverage: {
        partitionsTotal: Math.max(partitions.length, 1),
        partitionsCompleted: partitions.length > 0 ? partitionsCompleted : (this.fullCatalogManifest.completenessStatus === 'complete' ? 1 : 0),
        partitionsSubdivided,
        partitionsPending,
        partitionsFailed,
        totalProcessedIncludingRevisits: Math.max(this.fullCatalogManifest.totalProcessed, this.animes.size),
        totalUniqueAnimes: this.animes.size,
        animesPendingEntities,
        animesFailedEntities: this.fullCatalogManifest.entityProgress.failedMedia.length,
        animesPendingKitsuBanner: missingKitsuBanner,
        lastSyncedUpdatedAt: this.fullCatalogManifest.lastSyncedUpdatedAt,
      },
      incompleteAnimes: {
        missingDescription,
        missingIdMal,
        missingCover,
        missingKitsuBanner,
        missingEpisodes,
        missingGenres,
        missingScore,
      },
      kitsuCoverage: {
        checked: this.animes.size,
        matched: this.animes.size,
        withBanner,
        missing: missingKitsuBanner,
      },
      orphanChecks: {
        relationsMissingMedia,
        relationsMissingCharacter,
        relationsMissingPerson,
        relationsMissingStudio,
        animeTagsMissingMedia,
        animeTagsMissingTag,
        calendarMissingMedia,
        calendarUnmatched,
      },
      samples: {
        missingDescription: missingDescriptionSamples,
        missingIdMal: missingIdMalSamples,
        missingKitsuBanner: missingKitsuBannerSamples,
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
        case 'episodios':
          content = Array.from(this.episodios.values()).map(i => JSON.stringify(i)).join('\n') + (this.episodios.size > 0 ? '\n' : '');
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
    this.episodios.clear();
    this.calendario.clear();
    this.episodiosHoje.clear();
    this.relacoes.clear();
    this.kitsuBanners.clear();
    this.checkpoints = {};
    this.lastJobState = null;
    this.fullCatalogManifest = createEmptyManifest(true);
    this.duplicatesDetected = 0;
    this.lastUpdatedAt = null;
    this.legacyDataDetected = false;
    this.legacySummary = {
      legacyAnimes: 0,
      legacyCharacters: 0,
      legacyPeople: 0,
      legacyVoiceActors: 0,
      legacyStudios: 0,
      incompatibleCheckpoints: [],
      legacyManifestDetected: false,
    };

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
