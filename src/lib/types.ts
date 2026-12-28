export const SCHEMA_VERSION = 2;
export const IDENTITY_PROVIDER = 'kitsu' as const;

export type MediaSeason = 'WINTER' | 'SPRING' | 'SUMMER' | 'FALL';

export type MediaFormat =
  | 'TV'
  | 'TV_SHORT'
  | 'MOVIE'
  | 'SPECIAL'
  | 'OVA'
  | 'ONA'
  | 'MUSIC';

export type MediaStatus =
  | 'FINISHED'
  | 'RELEASING'
  | 'NOT_YET_RELEASED'
  | 'CANCELLED'
  | 'HIATUS';

export type DatasetKey =
  | 'animes'
  | 'personagens'
  | 'pessoas'
  | 'dubladores'
  | 'estudios'
  | 'tags'
  | 'anime-tags'
  | 'temporadas'
  | 'anime-temporadas'
  | 'episodios'
  | 'calendario'
  | 'episodios-hoje'
  | 'relacoes'
  | 'public-read';

export type TursoTargetDb =
  | 'hikari-catalog-principal'
  | 'hikari-entities'
  | 'hikari-episodes'
  | 'hikari-public-read';

export interface FuzzyDate {
  year: number | null;
  month: number | null;
  day: number | null;
}

export interface KitsuBannerRecord {
  kitsuAnimeId: number;
  idMal: number | null;
  kitsuId: string | null;
  slug: string | null;
  matchMethod: 'kitsu_direct' | 'mal_mapping' | 'title_search' | 'none';
  coverImage: {
    tiny: string | null;
    small: string | null;
    large: string | null;
    original: string | null;
  } | null;
  checkedAt: string;
}

export interface AnimeTag {
  id: string | number;
  name: string;
  category: string | null;
  rank: number | null;
  isMediaSpoiler: boolean;
  isAdult: boolean;
}

export interface TagRecord {
  id: string | number;
  source?: 'kitsu';
  name: string;
  slug: string;
  totalMediaCount: number;
  collectedAt: string;
}

export interface AnimeTagRecord {
  id: string;
  animeId: number; // Kitsu Anime ID
  tagId: string | number; // Kitsu Category ID
}

export interface AnimeRelationRef {
  relationType: string | null;
  targetId: number; // Kitsu Anime ID
  targetType: string | null;
  targetFormat: string | null;
  targetTitleRomaji: string | null;
  targetTitleEnglish: string | null;
  targetSeason: MediaSeason | null;
  targetSeasonYear: number | null;
  targetCoverLarge: string | null;
}

export interface AnimeTrailer {
  id: string | null;
  site: string | null;
  thumbnail: string | null;
}

export interface AnimeRecord {
  id: number; // Kitsu Anime ID (Primary Key)
  idMal: number | null; // Secondary external ID from Kitsu mappings (myanimelist/anime)
  source: 'kitsu';
  siteUrl: string | null;
  title: {
    romaji: string | null;
    english: string | null;
    native: string | null;
    userPreferred: string | null;
  };
  synonyms: string[];
  description: string | null;
  descriptionPlain: string | null;
  format: MediaFormat | null;
  status: MediaStatus | null;
  season: MediaSeason | null;
  seasonYear: number | null;
  episodes: number | null;
  duration: number | null;
  chapters: number | null;
  startDate: FuzzyDate;
  endDate: FuzzyDate;
  countryOfOrigin: string | null;
  sourceMaterial: string | null;
  isAdult: boolean;
  isLicensed: boolean | null;
  hashtag: string | null;
  genres: string[];
  tags: AnimeTag[];
  averageScore: number | null;
  meanScore: number | null;
  popularity: number | null;
  trending: number | null;
  favourites: number | null;
  coverImage: {
    extraLarge: string | null;
    large: string | null;
    medium: string | null;
    color: string | null;
  };
  kitsuBanner: {
    kitsuId: string | null;
    tiny: string | null;
    small: string | null;
    large: string | null;
    original: string | null;
    matchMethod: KitsuBannerRecord['matchMethod'];
  } | null;
  trailer: AnimeTrailer | null;
  nextAiringEpisode: {
    id: number;
    episode: number;
    airingAt: number;
    timeUntilAiring: number;
  } | null;
  studioIds: number[];
  mainStudioIds: number[];
  relations: AnimeRelationRef[];
  externalLinks: Array<{
    id: number;
    site: string;
    url: string | null;
    type: string | null;
    language: string | null;
  }>;
  updatedAt: number | null;
  collectedAt: string;
}

export interface CharacterRecord {
  id: number; // Kitsu Character ID (Primary Key)
  source: 'kitsu';
  siteUrl: string | null;
  name: {
    first: string | null;
    middle: string | null;
    last: string | null;
    full: string | null;
    native: string | null;
    alternative: string[];
  };
  image: {
    large: string | null;
    medium: string | null;
  };
  description: string | null;
  descriptionPlain: string | null;
  gender: string | null;
  dateOfBirth: FuzzyDate;
  age: string | null;
  bloodType: string | null;
  favourites: number | null;
  mediaIds: number[]; // Kitsu Anime IDs
  collectedAt: string;
}

export interface PersonRecord {
  id: number; // Kitsu Person ID (Primary Key)
  source: 'kitsu';
  siteUrl: string | null;
  name: {
    first: string | null;
    middle: string | null;
    last: string | null;
    full: string | null;
    native: string | null;
    alternative: string[];
  };
  languageV2: string | null;
  image: {
    large: string | null;
    medium: string | null;
  };
  description: string | null;
  descriptionPlain: string | null;
  primaryOccupations: string[];
  gender: string | null;
  dateOfBirth: FuzzyDate;
  dateOfDeath: FuzzyDate;
  age: number | null;
  yearsActive: number[];
  homeTown: string | null;
  bloodType: string | null;
  favourites: number | null;
  isVoiceActor: boolean;
  mediaIds: number[]; // Kitsu Anime IDs
  roles: string[];
  collectedAt: string;
}

export interface VoiceActorRecord {
  id: number; // Same Kitsu Person ID — only created when a casting confirms voiceActor=true
  staffId: number; // FK -> pessoas.id (Kitsu Person ID)
  source: 'kitsu';
  siteUrl: string | null;
  nameFull: string | null;
  nameNative: string | null;
  languageV2: string | null;
  languages: string[];
  imageLarge: string | null;
  imageMedium: string | null;
  favourites: number | null;
  characterIds: number[]; // Kitsu Character IDs
  mediaIds: number[]; // Kitsu Anime IDs
  collectedAt: string;
}

export interface StudioRecord {
  id: number; // Kitsu Producer ID (Primary Key)
  source: 'kitsu';
  name: string;
  isAnimationStudio: boolean;
  siteUrl: string | null;
  favourites: number | null;
  mediaIds: number[]; // Kitsu Anime IDs
  collectedAt: string;
}

export interface SeasonGroupRecord {
  id: string; // e.g. "2026-SPRING"
  year: number;
  season: MediaSeason;
  labelPt: string;
  animeCount: number;
  animeIds: number[];
  updatedAt: string;
}

export interface StreamingEpisodeRef {
  title: string | null;
  thumbnail: string | null;
  url: string | null;
  site: string | null;
}

export interface EpisodeBundleRecord {
  id: string; // "media-{kitsuAnimeId}"
  mediaId: number; // Kitsu Anime ID
  idMal: number | null;
  titleRomaji: string | null;
  titleEnglish: string | null;
  format: MediaFormat | null;
  status: MediaStatus | null;
  totalEpisodes: number | null;
  durationMinutes: number | null;
  nextAiringEpisode: {
    id: string | number;
    episode: number;
    airingAt: number;
  } | null;
  streamingEpisodes: StreamingEpisodeRef[];
  airingScheduleIds: Array<string | number>;
  updatedAt: string;
}

export interface CalendarScheduleRecord {
  id: string | number; // Deterministic schedule ID (Taizen anime ID + airingAt)
  source?: 'taizen';
  mediaId: number | null; // Kitsu Anime ID when matched deterministically via idMal; null if unmatched
  taizenAnimeId?: string | number | null;
  idMal?: number | null;
  matchMethod?: 'mal_mapping' | 'unmatched';
  episode: number;
  airingAt: number; // Unix seconds
  airingAtIso: string;
  timeUntilAiring: number | null;
  titleRomaji: string | null;
  titleEnglish: string | null;
  coverLarge: string | null;
  format: MediaFormat | null;
  isAdult: boolean;
  genres: string[];
  averageScore: number | null;
  collectedAt: string;
}

export type RelationEdgeKind =
  | 'media_character'
  | 'character_voice_actor'
  | 'media_staff'
  | 'media_studio'
  | 'media_relation';

export interface RelationRecord {
  id: string; // Deterministic composite key for deduplication
  kind: RelationEdgeKind;
  mediaId: number | null;
  characterId: number | null;
  staffId: number | null;
  studioId: number | null;
  targetMediaId: number | null;
  role: string | null;
  language: string | null;
  isMain: boolean | null;
  relationType: string | null;
}

export interface PublicReadAnimeCard {
  id: number;
  idMal: number | null;
  title: string;
  titleEnglish: string | null;
  titleNative: string | null;
  format: MediaFormat | null;
  status: MediaStatus | null;
  season: MediaSeason | null;
  seasonYear: number | null;
  episodes: number | null;
  averageScore: number | null;
  popularity: number | null;
  genres: string[];
  coverLarge: string | null;
  coverColor: string | null;
  kitsuBannerLarge: string | null;
  mainStudio: string | null;
  nextEpisode: number | null;
  nextAiringAt: number | null;
}

export interface PublicReadSnapshot {
  generatedAt: string;
  totals: Record<DatasetKey, number>;
  featured: PublicReadAnimeCard[];
  currentSeason: {
    year: number;
    season: MediaSeason;
    labelPt: string;
    items: PublicReadAnimeCard[];
  };
  todaySchedule: CalendarScheduleRecord[];
  topRated: PublicReadAnimeCard[];
  genres: Array<{ name: string; count: number }>;
  animeCards: PublicReadAnimeCard[];
}

export type CollectorJobScope =
  | 'full_catalog'
  | 'incremental_sync'
  | 'catalog'
  | 'current_season'
  | 'calendar'
  | 'entities'
  | 'studios'
  | 'kitsu_banners'
  | 'refresh';

export type CollectorJobStatus =
  | 'idle'
  | 'queued'
  | 'running'
  | 'paused'
  | 'completed'
  | 'partial'
  | 'error'
  | 'cancelled';

export type CollectorControlSignal = 'run' | 'pause' | 'cancel';

export type CollectorExecutionMode = 'netlify-background' | 'local-worker';

export interface CollectorTaskError {
  at: string;
  message: string;
  page?: number;
  attempt: number;
}

export interface CollectorLockRecord {
  taskId: string;
  workerId: string;
  acquiredAt: string;
  heartbeatAt: string;
  leaseExpiresAt: string;
  executionMode: CollectorExecutionMode;
}

export type CompletenessStatus = 'not_started' | 'in_progress' | 'partial' | 'incomplete_with_errors' | 'complete';

export type PartitionStatus =
  | 'pending'
  | 'running'
  | 'completed'
  | 'subdivided'
  | 'partial'
  | 'error';

export interface CatalogPartitionState {
  id: string;
  label: string;
  kind: 'pre_1970' | 'year' | 'not_yet_released' | 'undated_status_sweep' | 'subdivision';
  startDateGreater?: number;
  startDateLesser?: number;
  isAdult?: boolean;
  formatIn?: MediaFormat[];
  statusIn?: MediaStatus[];
  sort: 'ID' | 'ID_DESC';
  status: PartitionStatus;
  nextPage: number;
  lastPageSeen: number | null;
  hasMore: boolean;
  pagesFetched: number;
  itemsSeen: number;
  uniqueAdded: number;
  duplicatesMerged: number;
  failedPages: number[];
  errorMessage: string | null;
  updatedAt: string;
}

export interface EntityFailureRecord {
  mediaId: number;
  title: string;
  reason: string;
  at: string;
}

export interface FullCatalogManifest {
  version: number;
  schemaVersion?: number;
  identityProvider?: 'kitsu';
  completenessStatus: CompletenessStatus;
  startedAt: string | null;
  lastRunAt: string | null;
  completedAt: string | null;
  includeAdult: boolean;
  highestSeenKitsuId: number | null;
  lastSyncedUpdatedAt: number | null;
  totalProcessed: number;
  totalUniqueCollected: number;
  totalDuplicatesMerged: number;
  totalFailures: number;
  partitions: CatalogPartitionState[];
  entityProgress: {
    mode: 'exhaustive' | 'idle';
    completedMediaIds: number[];
    completedCastingsMediaIds?: number[];
    completedStaffMediaIds?: number[];
    failedMedia: EntityFailureRecord[];
    currentMediaId: number | null;
    currentCharPage: number;
    currentStaffPage: number;
    currentTagPage?: number;
    currentStudioPage?: number;
    lastUpdatedAt: string | null;
  };
  apiLimitationsNote: string[];
  legacyMigrationNotice?: string | null;
}

export interface CheckpointState {
  scope: CollectorJobScope;
  schemaVersion?: number;
  identityProvider?: 'kitsu';
  currentPage: number;
  lastPage: number | null;
  perPage: number;
  maxPages: number | null; // null = unlimited (full catalog)
  processedItems: number;
  failedPages: number[];
  cursorIds: number[];
  cursorIndex: number;
  charPage?: number;
  staffPage?: number;
  tagPage?: number;
  studioPage?: number;
  castingsCursorIndex?: number;
  failedCastingsMediaIds?: number[];
  failedStaffMediaIds?: number[];
  season?: MediaSeason;
  seasonYear?: number;
  sort?: string;
  vaLanguage?: string | null;
  includeAdult?: boolean;
  updatedAt: string;
}

export interface CollectorLogEntry {
  at: string;
  level: 'info' | 'warn' | 'error';
  message: string;
}

export interface CollectorJobState {
  id: string;
  scope: CollectorJobScope;
  status: CollectorJobStatus;
  controlSignal?: CollectorControlSignal;
  executionMode?: CollectorExecutionMode;
  createdAt?: string;
  startedAt: string;
  updatedAt: string;
  finishedAt: string | null;
  heartbeatAt?: string | null;
  leaseExpiresAt?: string | null;
  workerId?: string | null;
  attempts?: number;
  maxAttempts?: number;
  currentPage: number;
  totalPages: number | null;
  completedPages?: number[];
  pendingPages?: number[];
  processedItems: number;
  targetItems: number | null;
  requestsSent: number;
  retries: number;
  duplicatesMerged: number;
  rateLimitRemaining: number | null;
  rateLimitResetAt: number | null;
  lastError: string | null;
  errors?: CollectorTaskError[];
  message: string;
  isCompleteResult: boolean;
  pendingSummary: string | null;
  checkpoint: CheckpointState;
  logs: CollectorLogEntry[];
  options?: {
    maxPages?: number;
    perPage?: number;
    maxItems?: number;
    allEntities?: boolean;
    retryFailed?: boolean;
    vaLanguage?: string | null;
    includeAdult?: boolean;
    season?: MediaSeason;
    seasonYear?: number;
  };
}

export interface QualityIssueSample {
  id: number | string;
  label: string;
  issue: string;
}

export interface QualityReport {
  generatedAt: string;
  totals: Record<DatasetKey, number>;
  completenessStatus: CompletenessStatus;
  duplicatesDetected: number;
  catalogCoverage: {
    partitionsTotal: number;
    partitionsCompleted: number;
    partitionsSubdivided: number;
    partitionsPending: number;
    partitionsFailed: number;
    totalProcessedIncludingRevisits: number;
    totalUniqueAnimes: number;
    animesPendingEntities: number;
    animesFailedEntities: number;
    animesPendingKitsuBanner: number;
    lastSyncedUpdatedAt: number | null;
  };
  incompleteAnimes: {
    missingDescription: number;
    missingIdMal: number;
    missingCover: number;
    missingKitsuBanner: number;
    missingEpisodes: number;
    missingGenres: number;
    missingScore: number;
  };
  kitsuCoverage: {
    checked: number;
    matched: number;
    withBanner: number;
    missing: number;
  };
  orphanChecks: {
    relationsMissingMedia: number;
    relationsMissingCharacter?: number;
    relationsMissingPerson?: number;
    relationsMissingStudio?: number;
    animeTagsMissingMedia?: number;
    animeTagsMissingTag?: number;
    calendarMissingMedia: number;
    calendarUnmatched?: number;
  };
  samples: {
    missingDescription: QualityIssueSample[];
    missingIdMal: QualityIssueSample[];
    missingKitsuBanner: QualityIssueSample[];
  };
}

export interface ExportFileDescriptor {
  key: DatasetKey;
  fileName: string;
  tursoDb: TursoTargetDb;
  tursoFolder: string;
  description: string;
  recordCount: number;
  sizeBytesNdjson: number;
  primaryKey: string;
  foreignKeys: string[];
}

export const TURSO_EXPORT_MAP: Array<{
  key: DatasetKey;
  fileName: string;
  tursoDb: TursoTargetDb;
  tursoFolder: string;
  description: string;
  primaryKey: string;
  foreignKeys: string[];
}> = [
  {
    key: 'animes',
    fileName: 'animes',
    tursoDb: 'hikari-catalog-principal',
    tursoFolder: '01-catalog-principal',
    description: 'Catálogo principal de animes (fonte exclusiva: Kitsu), títulos, sinopses, idMal secundário, notas, capas e banners.',
    primaryKey: 'id (Kitsu Anime ID)',
    foreignKeys: ['studioIds -> estudios.id'],
  },
  {
    key: 'tags',
    fileName: 'tags',
    tursoDb: 'hikari-catalog-principal',
    tursoFolder: '01-catalog-principal',
    description: 'Todas as tags e categorias/gêneros disponíveis no Kitsu.',
    primaryKey: 'id (Kitsu Category ID)',
    foreignKeys: [],
  },
  {
    key: 'anime-tags',
    fileName: 'anime-tags',
    tursoDb: 'hikari-catalog-principal',
    tursoFolder: '01-catalog-principal',
    description: 'Relação N:N entre animes (Kitsu) e tags/categorias (Kitsu).',
    primaryKey: 'id',
    foreignKeys: ['animeId -> animes.id', 'tagId -> tags.id'],
  },
  {
    key: 'temporadas',
    fileName: 'temporadas',
    tursoDb: 'hikari-catalog-principal',
    tursoFolder: '01-catalog-principal',
    description: 'Temporadas de animes derivadas de seasonYear e season do Kitsu.',
    primaryKey: 'id',
    foreignKeys: [],
  },
  {
    key: 'anime-temporadas',
    fileName: 'anime-temporadas',
    tursoDb: 'hikari-catalog-principal',
    tursoFolder: '01-catalog-principal',
    description: 'Relação N:N entre animes (Kitsu) e temporadas.',
    primaryKey: 'id',
    foreignKeys: ['animeId -> animes.id', 'seasonId -> temporadas.id'],
  },
  {
    key: 'personagens',
    fileName: 'personagens',
    tursoDb: 'hikari-entities',
    tursoFolder: '02-entities',
    description: 'Personagens com nomes, descrições e imagens do Kitsu.',
    primaryKey: 'id (Kitsu Character ID)',
    foreignKeys: [],
  },
  {
    key: 'pessoas',
    fileName: 'pessoas',
    tursoDb: 'hikari-entities',
    tursoFolder: '02-entities',
    description: 'Pessoas, equipe técnica e atores de voz do Kitsu.',
    primaryKey: 'id (Kitsu Person ID)',
    foreignKeys: [],
  },
  {
    key: 'dubladores',
    fileName: 'dubladores',
    tursoDb: 'hikari-entities',
    tursoFolder: '02-entities',
    description: 'Dubladores comprovados via castings do Kitsu (voiceActor=true), com idiomas preservados.',
    primaryKey: 'id (Kitsu Person ID)',
    foreignKeys: ['staffId -> pessoas.id', 'characterIds -> personagens.id', 'mediaIds -> animes.id'],
  },
  {
    key: 'estudios',
    fileName: 'estudios',
    tursoDb: 'hikari-entities',
    tursoFolder: '02-entities',
    description: 'Estúdios de animação e produtoras (producers) do Kitsu.',
    primaryKey: 'id (Kitsu Producer ID)',
    foreignKeys: [],
  },
  {
    key: 'relacoes',
    fileName: 'relacoes',
    tursoDb: 'hikari-entities',
    tursoFolder: '02-entities',
    description: 'Vínculos relacionais N:N entre animes, personagens, dubladores, equipe técnica e estúdios (IDs Kitsu).',
    primaryKey: 'id',
    foreignKeys: ['mediaId -> animes.id', 'characterId -> personagens.id', 'staffId -> pessoas.id', 'studioId -> estudios.id'],
  },
  {
    key: 'episodios',
    fileName: 'episodios',
    tursoDb: 'hikari-episodes',
    tursoFolder: '03-episodes',
    description: 'Metadados de episódios derivados do catálogo Kitsu (total, duração e agenda vinculada).',
    primaryKey: 'id',
    foreignKeys: ['mediaId -> animes.id'],
  },
  {
    key: 'calendario',
    fileName: 'calendario',
    tursoDb: 'hikari-episodes',
    tursoFolder: '03-episodes',
    description: 'Calendário de lançamentos fornecido exclusivamente pelo Taizen (vinculado ao Kitsu via idMal quando disponível).',
    primaryKey: 'id',
    foreignKeys: ['mediaId -> animes.id (nullable se sem idMal correspondente)'],
  },
  {
    key: 'episodios-hoje',
    fileName: 'episodios-hoje',
    tursoDb: 'hikari-episodes',
    tursoFolder: '03-episodes',
    description: 'Episódios programados para hoje fornecidos exclusivamente pelo Taizen.',
    primaryKey: 'id',
    foreignKeys: ['mediaId -> animes.id (nullable se sem idMal correspondente)'],
  },
  {
    key: 'public-read',
    fileName: 'public-read',
    tursoDb: 'hikari-public-read',
    tursoFolder: '04-public-read',
    description: 'Projeções denormalizadas para leitura rápida no portal público (IDs Kitsu).',
    primaryKey: 'id (Kitsu Anime ID)',
    foreignKeys: ['id -> animes.id'],
  },
];

export interface PortalBootstrapResponse {
  hasData: boolean;
  snapshot: PublicReadSnapshot;
  lastUpdatedAt: string | null;
}

export interface PaginatedResult<T> {
  items: T[];
  total: number;
  page: number;
  perPage: number;
  totalPages: number;
}
