/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type {
  AnimeRecord,
  AnimeRelationRef,
  AnimeTag,
  CharacterRecord,
  KitsuBannerRecord,
  PersonRecord,
  StudioRecord,
  TagRecord,
  VoiceActorRecord,
} from '../lib/types';

const KITSU_BASE = 'https://kitsu.io/api/edge';
export const KITSU_MAX_PAGE_LIMIT = 20;
export const KITSU_MAX_CONCURRENCY = 10;
export const KITSU_DEFAULT_CONCURRENCY = 10;
const DEFAULT_TIMEOUT_MS = 15000;
const DEFAULT_MAX_RETRIES = 4;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseRetryAfterMs(headerVal: string | null): number | null {
  if (!headerVal) return null;
  const trimmed = headerVal.trim();
  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.ceil(seconds * 1000);
  }
  const parsedDate = Date.parse(trimmed);
  if (Number.isFinite(parsedDate)) {
    return Math.max(0, parsedDate - Date.now());
  }
  return null;
}

function clampPageLimit(limit: number): number {
  if (!Number.isFinite(limit)) return KITSU_MAX_PAGE_LIMIT;
  return Math.max(1, Math.min(KITSU_MAX_PAGE_LIMIT, Math.floor(limit)));
}

export interface KitsuRateLimitSnapshot {
  limit: number;
  remaining: number;
  resetAt: number;
}

export interface KitsuPageResult<T = any> {
  ok: boolean;
  data: T[];
  included: any[];
  meta: { count: number };
  links?: { next?: string };
  error?: string;
  status?: number;
  notFound?: boolean;
}

interface KitsuFetchResult<T> {
  ok: boolean;
  data: T | null;
  status?: number;
  notFound?: boolean;
  error?: string;
}

export interface KitsuClientStats {
  totalRequests: number;
  totalRetries: number;
  total429: number;
  totalTimeouts: number;
  totalFailures: number;
  dedupedRequests: number;
  effectiveConcurrency: number;
  maxConcurrency: number;
  lastRetryAfterMs: number | null;
}

export class KitsuClient {
  private lastRequestAt = 0;
  private minIntervalMs = 0;
  private maxConcurrency: number;
  private effectiveConcurrency: number;
  private activeRequests = 0;
  private waitQueue: Array<() => void> = [];
  private cooldownUntil = 0;
  private consecutiveSuccesses = 0;
  private paceChain: Promise<void> = Promise.resolve();
  private inFlight = new Map<string, Promise<KitsuFetchResult<any>>>();

  public totalRequests = 0;
  public totalRetries = 0;
  public total429 = 0;
  public totalTimeouts = 0;
  public totalFailures = 0;
  public dedupedRequests = 0;
  public lastRetryAfterMs: number | null = null;
  public lastRateLimit: KitsuRateLimitSnapshot = {
    limit: 100,
    remaining: 99,
    resetAt: Date.now() + 60000,
  };

  constructor(options?: { maxConcurrency?: number; minIntervalMs?: number }) {
    const requested = options?.maxConcurrency ?? KITSU_DEFAULT_CONCURRENCY;
    this.maxConcurrency = Math.max(1, Math.min(KITSU_MAX_CONCURRENCY, Math.floor(requested)));
    this.effectiveConcurrency = this.maxConcurrency;
    this.minIntervalMs = Math.max(0, options?.minIntervalMs ?? 0);
  }

  public getConcurrency(): number {
    return this.effectiveConcurrency;
  }

  public getMaxConcurrency(): number {
    return this.maxConcurrency;
  }

  public getStats(): KitsuClientStats {
    return {
      totalRequests: this.totalRequests,
      totalRetries: this.totalRetries,
      total429: this.total429,
      totalTimeouts: this.totalTimeouts,
      totalFailures: this.totalFailures,
      dedupedRequests: this.dedupedRequests,
      effectiveConcurrency: this.effectiveConcurrency,
      maxConcurrency: this.maxConcurrency,
      lastRetryAfterMs: this.lastRetryAfterMs,
    };
  }

  private async acquireSlot(signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) throw new Error('Operação Kitsu interrompida.');
    if (this.activeRequests < this.effectiveConcurrency) {
      this.activeRequests++;
      return;
    }
    await new Promise<void>((resolve, reject) => {
      const onAbort = () => {
        const idx = this.waitQueue.indexOf(grant);
        if (idx >= 0) this.waitQueue.splice(idx, 1);
        reject(new Error('Operação Kitsu interrompida.'));
      };
      const grant = () => {
        signal?.removeEventListener('abort', onAbort);
        this.activeRequests++;
        resolve();
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      this.waitQueue.push(grant);
    });
  }

  private releaseSlot(): void {
    this.activeRequests = Math.max(0, this.activeRequests - 1);
    while (this.activeRequests < this.effectiveConcurrency && this.waitQueue.length > 0) {
      const next = this.waitQueue.shift();
      next?.();
    }
  }

  private async waitForCooldownAndPace(signal?: AbortSignal): Promise<void> {
    const turn = this.paceChain.then(async () => {
      while (true) {
        if (signal?.aborted) throw new Error('Operação Kitsu interrompida.');
        const now = Date.now();
        const cooldownWait = this.cooldownUntil - now;
        if (cooldownWait > 0) {
          await sleep(Math.min(cooldownWait, 500));
          continue;
        }
        const intervalWait = this.minIntervalMs - (now - this.lastRequestAt);
        if (intervalWait > 0) {
          await sleep(intervalWait);
        }
        this.lastRequestAt = Date.now();
        break;
      }
    });
    this.paceChain = turn.catch(() => {});
    return turn;
  }

  private stepDownConcurrency(): void {
    if (this.effectiveConcurrency > 5) {
      this.effectiveConcurrency = 5;
    } else if (this.effectiveConcurrency > 3) {
      this.effectiveConcurrency = 3;
    } else if (this.effectiveConcurrency > 1) {
      this.effectiveConcurrency = 1;
    }
    this.consecutiveSuccesses = 0;
  }

  private maybeRecoverConcurrency(): void {
    this.consecutiveSuccesses++;
    if (this.effectiveConcurrency < this.maxConcurrency && this.consecutiveSuccesses >= 40) {
      if (this.effectiveConcurrency < 3 && this.maxConcurrency >= 3) {
        this.effectiveConcurrency = 3;
      } else if (this.effectiveConcurrency < 5 && this.maxConcurrency >= 5) {
        this.effectiveConcurrency = 5;
      } else if (this.effectiveConcurrency < this.maxConcurrency) {
        this.effectiveConcurrency = this.maxConcurrency;
      }
      this.consecutiveSuccesses = 0;
    }
  }

  private async fetchJsonResult<T>(url: string, signal?: AbortSignal): Promise<KitsuFetchResult<T>> {
    const existing = this.inFlight.get(url);
    if (existing) {
      this.dedupedRequests++;
      return existing as Promise<KitsuFetchResult<T>>;
    }

    const requestPromise = (async (): Promise<KitsuFetchResult<T>> => {
      await this.acquireSlot(signal);
      try {
        let lastError = 'Falha desconhecida na API Kitsu.';
        let lastStatus: number | undefined;

        for (let attempt = 0; attempt < DEFAULT_MAX_RETRIES; attempt++) {
          if (signal?.aborted) throw new Error('Operação Kitsu interrompida.');
          await this.waitForCooldownAndPace(signal);
          this.totalRequests++;

          const timeoutCtrl = new AbortController();
          const timer = setTimeout(() => timeoutCtrl.abort(), DEFAULT_TIMEOUT_MS);
          const combinedSignal = signal
            ? AbortSignal.any([signal, timeoutCtrl.signal])
            : timeoutCtrl.signal;

          try {
            const res = await fetch(url, {
              headers: {
                Accept: 'application/vnd.api+json',
              },
              signal: combinedSignal,
            });
            clearTimeout(timer);
            lastStatus = res.status;

            const remainingHeader = res.headers.get('X-RateLimit-Remaining');
            if (remainingHeader) {
              const parsed = parseInt(remainingHeader, 10);
              if (Number.isFinite(parsed)) {
                this.lastRateLimit.remaining = parsed;
              }
            }
            const limitHeader = res.headers.get('X-RateLimit-Limit');
            if (limitHeader) {
              const parsed = parseInt(limitHeader, 10);
              if (Number.isFinite(parsed)) {
                this.lastRateLimit.limit = parsed;
              }
            }

            if (res.status === 429) {
              this.total429++;
              this.lastRateLimit.remaining = 0;
              const retryAfterMs = parseRetryAfterMs(res.headers.get('Retry-After'));
              this.lastRetryAfterMs = retryAfterMs;
              const jitter = Math.floor(Math.random() * 350);
              const backoffMs =
                retryAfterMs !== null
                  ? retryAfterMs + jitter
                  : Math.min(30000, 1500 * Math.pow(2, attempt)) + jitter;
              this.cooldownUntil = Math.max(this.cooldownUntil, Date.now() + backoffMs);
              this.lastRateLimit.resetAt = this.cooldownUntil;
              this.stepDownConcurrency();
              lastError = `HTTP 429 Rate Limit (backoff ${backoffMs}ms)`;
              if (attempt === DEFAULT_MAX_RETRIES - 1) {
                this.totalFailures++;
                return { ok: false, data: null, status: 429, error: lastError };
              }
              this.totalRetries++;
              await sleep(backoffMs);
              continue;
            }

            if (res.status === 404) {
              return { ok: true, data: null, status: 404, notFound: true };
            }

            if (!res.ok) {
              lastError = `HTTP ${res.status} em ${url}`;
              const isRetryable = res.status >= 500 || res.status === 408;
              if (!isRetryable || attempt === DEFAULT_MAX_RETRIES - 1) {
                this.totalFailures++;
                return { ok: false, data: null, status: res.status, error: lastError };
              }
              this.totalRetries++;
              const backoffMs = Math.min(15000, 1000 * Math.pow(2, attempt)) + Math.floor(Math.random() * 250);
              await sleep(backoffMs);
              continue;
            }

            const json = (await res.json()) as T;
            this.maybeRecoverConcurrency();
            return { ok: true, data: json, status: res.status };
          } catch (err) {
            clearTimeout(timer);
            if (signal?.aborted) throw err;
            const isTimeout = err instanceof Error && err.name === 'AbortError';
            if (isTimeout) {
              this.totalTimeouts++;
              lastError = `Timeout (${DEFAULT_TIMEOUT_MS}ms) em ${url}`;
            } else {
              lastError = err instanceof Error ? err.message : 'Erro de rede';
            }
            if (attempt === DEFAULT_MAX_RETRIES - 1) {
              this.totalFailures++;
              return { ok: false, data: null, status: lastStatus, error: lastError };
            }
            this.totalRetries++;
            const backoffMs = Math.min(15000, 1000 * Math.pow(2, attempt)) + Math.floor(Math.random() * 250);
            await sleep(backoffMs);
          }
        }

        this.totalFailures++;
        return { ok: false, data: null, status: lastStatus, error: lastError };
      } finally {
        this.releaseSlot();
      }
    })();

    this.inFlight.set(url, requestPromise);
    try {
      return await requestPromise;
    } finally {
      this.inFlight.delete(url);
    }
  }

  public async fetchAnimePage(
    offset = 0,
    limit = KITSU_MAX_PAGE_LIMIT,
    sort = '-popularityRank',
    filterParams?: Record<string, string>,
    signal?: AbortSignal,
  ): Promise<KitsuPageResult> {
    const safeLimit = clampPageLimit(limit);
    const safeOffset = Math.max(0, Math.floor(offset));
    let url = `${KITSU_BASE}/anime?page[limit]=${safeLimit}&page[offset]=${safeOffset}&sort=${encodeURIComponent(sort)}&include=categories,productions.company,mappings`;
    if (filterParams) {
      for (const [k, v] of Object.entries(filterParams)) {
        if (v) url += `&filter[${k}]=${encodeURIComponent(v)}`;
      }
    }
    const res = await this.fetchJsonResult<{
      data?: any[];
      meta?: { count: number };
      included?: any[];
      links?: { next?: string };
    }>(url, signal);

    return {
      ok: res.ok,
      data: res.data?.data ?? [],
      included: res.data?.included ?? [],
      meta: { count: res.data?.meta?.count ?? 0 },
      links: res.data?.links,
      error: res.error,
      status: res.status,
      notFound: res.notFound,
    };
  }

  public async fetchCharactersPage(
    offset = 0,
    limit = KITSU_MAX_PAGE_LIMIT,
    signal?: AbortSignal,
  ): Promise<KitsuPageResult> {
    const safeLimit = clampPageLimit(limit);
    const safeOffset = Math.max(0, Math.floor(offset));
    // Note: Kitsu API rejects sort=-favoritesCount on /characters with HTTP 400
    const url = `${KITSU_BASE}/characters?page[limit]=${safeLimit}&page[offset]=${safeOffset}`;
    const res = await this.fetchJsonResult<{ data?: any[]; meta?: { count: number }; links?: { next?: string } }>(url, signal);
    return {
      ok: res.ok,
      data: res.data?.data ?? [],
      included: [],
      meta: { count: res.data?.meta?.count ?? 0 },
      links: res.data?.links,
      error: res.error,
      status: res.status,
      notFound: res.notFound,
    };
  }

  public async fetchPeoplePage(
    offset = 0,
    limit = KITSU_MAX_PAGE_LIMIT,
    signal?: AbortSignal,
  ): Promise<KitsuPageResult> {
    const safeLimit = clampPageLimit(limit);
    const safeOffset = Math.max(0, Math.floor(offset));
    const url = `${KITSU_BASE}/people?page[limit]=${safeLimit}&page[offset]=${safeOffset}`;
    const res = await this.fetchJsonResult<{ data?: any[]; meta?: { count: number }; links?: { next?: string } }>(url, signal);
    return {
      ok: res.ok,
      data: res.data?.data ?? [],
      included: [],
      meta: { count: res.data?.meta?.count ?? 0 },
      links: res.data?.links,
      error: res.error,
      status: res.status,
      notFound: res.notFound,
    };
  }

  public async fetchCategoriesPage(
    offset = 0,
    limit = KITSU_MAX_PAGE_LIMIT,
    signal?: AbortSignal,
  ): Promise<KitsuPageResult> {
    const safeLimit = clampPageLimit(limit);
    const safeOffset = Math.max(0, Math.floor(offset));
    const url = `${KITSU_BASE}/categories?page[limit]=${safeLimit}&page[offset]=${safeOffset}`;
    const res = await this.fetchJsonResult<{ data?: any[]; meta?: { count: number }; links?: { next?: string } }>(url, signal);
    return {
      ok: res.ok,
      data: res.data?.data ?? [],
      included: [],
      meta: { count: res.data?.meta?.count ?? 0 },
      links: res.data?.links,
      error: res.error,
      status: res.status,
      notFound: res.notFound,
    };
  }

  public async fetchProducersPage(
    offset = 0,
    limit = KITSU_MAX_PAGE_LIMIT,
    signal?: AbortSignal,
  ): Promise<KitsuPageResult> {
    const safeLimit = clampPageLimit(limit);
    const safeOffset = Math.max(0, Math.floor(offset));
    const url = `${KITSU_BASE}/producers?page[limit]=${safeLimit}&page[offset]=${safeOffset}`;
    const res = await this.fetchJsonResult<{ data?: any[]; meta?: { count: number }; links?: { next?: string } }>(url, signal);
    return {
      ok: res.ok,
      data: res.data?.data ?? [],
      included: [],
      meta: { count: res.data?.meta?.count ?? 0 },
      links: res.data?.links,
      error: res.error,
      status: res.status,
      notFound: res.notFound,
    };
  }

  public async fetchCastingsForAnime(
    animeId: number | string,
    offset = 0,
    limit = KITSU_MAX_PAGE_LIMIT,
    signal?: AbortSignal,
  ): Promise<{ ok: boolean; castings: any[]; included: any[]; meta: { count: number }; links?: { next?: string }; error?: string }> {
    const safeLimit = clampPageLimit(limit);
    const safeOffset = Math.max(0, Math.floor(offset));
    // Note: Kitsu API requires filter[media_type]=Anime (filter[media]=anime returns HTTP 400)
    const url = `${KITSU_BASE}/castings?filter[media_type]=Anime&filter[media_id]=${encodeURIComponent(String(animeId))}&include=character,person&page[limit]=${safeLimit}&page[offset]=${safeOffset}`;
    const res = await this.fetchJsonResult<{ data?: any[]; included?: any[]; meta?: { count: number }; links?: { next?: string } }>(url, signal);
    return {
      ok: res.ok,
      castings: res.data?.data ?? [],
      included: res.data?.included ?? [],
      meta: { count: res.data?.meta?.count ?? 0 },
      links: res.data?.links,
      error: res.error,
    };
  }

  public async fetchStaffForAnime(
    animeId: number | string,
    offset = 0,
    limit = KITSU_MAX_PAGE_LIMIT,
    signal?: AbortSignal,
  ): Promise<{ ok: boolean; staff: any[]; included: any[]; meta: { count: number }; links?: { next?: string }; error?: string }> {
    const safeLimit = clampPageLimit(limit);
    const safeOffset = Math.max(0, Math.floor(offset));
    const url = `${KITSU_BASE}/anime/${encodeURIComponent(String(animeId))}/staff?include=person&page[limit]=${safeLimit}&page[offset]=${safeOffset}`;
    const res = await this.fetchJsonResult<{ data?: any[]; included?: any[]; meta?: { count: number }; links?: { next?: string } }>(url, signal);
    return {
      ok: res.ok,
      staff: res.data?.data ?? [],
      included: res.data?.included ?? [],
      meta: { count: res.data?.meta?.count ?? 0 },
      links: res.data?.links,
      error: res.error,
    };
  }
}

function parseKitsuNumericId(rawId: unknown): number {
  const n = parseInt(String(rawId ?? ''), 10);
  if (!Number.isFinite(n) || n <= 0) {
    throw new Error(`ID Kitsu inválido recebido da API: ${String(rawId)}`);
  }
  return n;
}

function inferSeasonFromDate(startDate?: string | null): 'WINTER' | 'SPRING' | 'SUMMER' | 'FALL' | null {
  if (!startDate) return null;
  const parts = startDate.split('-');
  const month = parts[1] ? parseInt(parts[1], 10) : NaN;
  if (!Number.isFinite(month)) return null;
  if (month >= 1 && month <= 3) return 'WINTER';
  if (month >= 4 && month <= 6) return 'SPRING';
  if (month >= 7 && month <= 9) return 'SUMMER';
  if (month >= 10 && month <= 12) return 'FALL';
  return null;
}

export function normalizeKitsuAnime(raw: any, includedMap?: Map<string, any>): AnimeRecord {
  const attrs = raw.attributes || {};
  const idNum = parseKitsuNumericId(raw.id);
  const titles = attrs.titles || {};
  const poster = attrs.posterImage || {};
  const cover = attrs.coverImage || {};

  const synopsis = attrs.synopsis || attrs.description || null;
  const statusMap: Record<string, AnimeRecord['status']> = {
    current: 'RELEASING',
    finished: 'FINISHED',
    tba: 'NOT_YET_RELEASED',
    unreleased: 'NOT_YET_RELEASED',
    upcoming: 'NOT_YET_RELEASED',
  };

  const subtypeMap: Record<string, AnimeRecord['format']> = {
    TV: 'TV',
    tv: 'TV',
    movie: 'MOVIE',
    OVA: 'OVA',
    ova: 'OVA',
    ONA: 'ONA',
    special: 'SPECIAL',
    music: 'MUSIC',
  };

  const startDateParts = attrs.startDate ? attrs.startDate.split('-') : [];
  const endDateParts = attrs.endDate ? attrs.endDate.split('-') : [];

  const genres: string[] = [];
  const studioIds: number[] = [];

  const relationships = raw.relationships || {};
  if (relationships.categories?.data && includedMap) {
    for (const catRef of relationships.categories.data) {
      const catObj =
        includedMap.get(`${catRef.type || 'categories'}-${catRef.id}`) ||
        includedMap.get(`categories-${catRef.id}`);
      if (catObj?.attributes?.title && !genres.includes(catObj.attributes.title)) {
        genres.push(catObj.attributes.title);
      }
    }
  }

  if (relationships.productions?.data && includedMap) {
    for (const prodRef of relationships.productions.data) {
      const prodObj =
        includedMap.get(`${prodRef.type || 'mediaProductions'}-${prodRef.id}`) ||
        includedMap.get(`mediaProductions-${prodRef.id}`) ||
        includedMap.get(`productions-${prodRef.id}`);
      const compId = prodObj?.relationships?.company?.data?.id;
      if (compId) {
        const parsedCompId = parseInt(compId, 10);
        if (Number.isFinite(parsedCompId) && !studioIds.includes(parsedCompId)) {
          studioIds.push(parsedCompId);
        }
      }
    }
  }

  let idMal: number | null = attrs.malId ? parseInt(String(attrs.malId), 10) : null;
  if ((!idMal || !Number.isFinite(idMal)) && relationships.mappings?.data && includedMap) {
    for (const mapRef of relationships.mappings.data) {
      const mapObj =
        includedMap.get(`${mapRef.type || 'mappings'}-${mapRef.id}`) ||
        includedMap.get(`mappings-${mapRef.id}`);
      if (mapObj?.attributes?.externalSite === 'myanimelist/anime' && mapObj.attributes.externalId) {
        const parsedMal = parseInt(String(mapObj.attributes.externalId), 10);
        if (Number.isFinite(parsedMal) && parsedMal > 0) {
          idMal = parsedMal;
          break;
        }
      }
    }
  }

  const tags: AnimeTag[] = [];
  if (relationships.categories?.data && includedMap) {
    for (const catRef of relationships.categories.data) {
      const catObj =
        includedMap.get(`${catRef.type || 'categories'}-${catRef.id}`) ||
        includedMap.get(`categories-${catRef.id}`);
      if (catObj?.attributes?.title) {
        const tagId = parseInt(String(catObj.id), 10);
        tags.push({
          id: Number.isFinite(tagId) ? tagId : String(catObj.id),
          name: catObj.attributes.title,
          category: 'Kitsu Category',
          rank: null,
          isMediaSpoiler: false,
          isAdult: Boolean(catObj.attributes.nsfw),
        });
      }
    }
  }

  const hasCover = Boolean(cover.tiny || cover.small || cover.large || cover.original);

  return {
    id: idNum,
    idMal: idMal && Number.isFinite(idMal) ? idMal : null,
    source: 'kitsu',
    siteUrl: `https://kitsu.io/anime/${attrs.slug || raw.id}`,
    title: {
      romaji: attrs.canonicalTitle || titles.en_jp || titles.en || null,
      english: titles.en || titles.en_jp || null,
      native: titles.ja_jp || null,
      userPreferred: attrs.canonicalTitle || null,
    },
    synonyms: attrs.abbreviatedTitles || [],
    description: synopsis,
    descriptionPlain: synopsis ? synopsis.replace(/<[^>]*>?/gm, '') : null,
    format: subtypeMap[attrs.subtype] || 'TV',
    status: statusMap[attrs.status] || 'FINISHED',
    season: attrs.season ? (attrs.season.toUpperCase() as any) : inferSeasonFromDate(attrs.startDate),
    seasonYear: attrs.seasonYear || (startDateParts[0] ? parseInt(startDateParts[0], 10) : null),
    episodes: attrs.episodeCount ?? null,
    duration: attrs.episodeLength ?? null,
    chapters: null,
    startDate: {
      year: startDateParts[0] ? parseInt(startDateParts[0], 10) : null,
      month: startDateParts[1] ? parseInt(startDateParts[1], 10) : null,
      day: startDateParts[2] ? parseInt(startDateParts[2], 10) : null,
    },
    endDate: {
      year: endDateParts[0] ? parseInt(endDateParts[0], 10) : null,
      month: endDateParts[1] ? parseInt(endDateParts[1], 10) : null,
      day: endDateParts[2] ? parseInt(endDateParts[2], 10) : null,
    },
    countryOfOrigin: 'JP',
    sourceMaterial: attrs.showType || attrs.subtype || null,
    isAdult: Boolean(attrs.nsfw),
    isLicensed: true,
    hashtag: null,
    genres,
    tags,
    averageScore: attrs.averageRating ? Math.round(parseFloat(attrs.averageRating) * 10) : null,
    meanScore: null,
    popularity: attrs.popularityRank ?? null,
    trending: attrs.ratingRank ?? null,
    favourites: attrs.favoritesCount ?? null,
    coverImage: {
      extraLarge: poster.original || poster.large || null,
      large: poster.large || poster.medium || null,
      medium: poster.medium || poster.small || null,
      color: null,
    },
    kitsuBanner: hasCover
      ? {
          kitsuId: String(raw.id),
          tiny: cover.tiny ?? null,
          small: cover.small ?? null,
          large: cover.large ?? null,
          original: cover.original ?? null,
          matchMethod: 'kitsu_direct',
        }
      : null,
    trailer: attrs.youtubeVideoId
      ? {
          id: attrs.youtubeVideoId,
          site: 'youtube',
          thumbnail: `https://img.youtube.com/vi/${attrs.youtubeVideoId}/hqdefault.jpg`,
        }
      : null,
    nextAiringEpisode: null,
    studioIds,
    mainStudioIds: studioIds.slice(0, 1),
    relations: [],
    externalLinks: [],
    updatedAt: attrs.updatedAt ? Math.floor(new Date(attrs.updatedAt).getTime() / 1000) : null,
    collectedAt: new Date().toISOString(),
  };
}

export function normalizeKitsuCharacter(raw: any): CharacterRecord {
  const attrs = raw.attributes || {};
  const idNum = parseKitsuNumericId(raw.id);
  const names = attrs.names || {};
  const img = attrs.image || {};
  const fullName = attrs.canonicalName || names.en || attrs.name || 'Unknown';
  const nameParts = fullName.split(' ');

  return {
    id: idNum,
    source: 'kitsu',
    siteUrl: `https://kitsu.io/characters/${attrs.slug || raw.id}`,
    name: {
      first: nameParts[0] || null,
      middle: null,
      last: nameParts.slice(1).join(' ') || null,
      full: fullName,
      native: names.ja_jp || null,
      alternative: Object.values(names).filter((v): v is string => typeof v === 'string'),
    },
    image: {
      large: img.original || img.large || null,
      medium: img.medium || img.small || null,
    },
    description: attrs.description || null,
    descriptionPlain: attrs.description ? attrs.description.replace(/<[^>]*>?/gm, '') : null,
    gender: attrs.gender || null,
    dateOfBirth: { year: null, month: null, day: null },
    age: null,
    bloodType: null,
    favourites: attrs.favoritesCount ?? null,
    mediaIds: [],
    collectedAt: new Date().toISOString(),
  };
}

export function normalizeKitsuPerson(raw: any): PersonRecord {
  const attrs = raw.attributes || {};
  const idNum = parseKitsuNumericId(raw.id);
  const names = attrs.names || {};
  const img = attrs.image || {};
  const fullName = attrs.canonicalName || attrs.name || names.en || 'Unknown';
  const nameParts = fullName.split(' ');

  return {
    id: idNum,
    source: 'kitsu',
    siteUrl: `https://kitsu.io/people/${attrs.slug || raw.id}`,
    name: {
      first: nameParts[0] || null,
      middle: null,
      last: nameParts.slice(1).join(' ') || null,
      full: fullName,
      native: names.ja_jp || null,
      alternative: Object.values(names).filter((v): v is string => typeof v === 'string'),
    },
    languageV2: null,
    image: {
      large: img.original || img.large || null,
      medium: img.medium || img.small || null,
    },
    description: attrs.description || null,
    descriptionPlain: attrs.description ? attrs.description.replace(/<[^>]*>?/gm, '') : null,
    primaryOccupations: [],
    gender: null,
    dateOfBirth: { year: null, month: null, day: null },
    dateOfDeath: { year: null, month: null, day: null },
    age: null,
    yearsActive: [],
    homeTown: null,
    bloodType: null,
    favourites: attrs.favoritesCount ?? null,
    isVoiceActor: false,
    mediaIds: [],
    roles: [],
    collectedAt: new Date().toISOString(),
  };
}

export function normalizeKitsuStudio(raw: any, role?: string | null): StudioRecord {
  const attrs = raw.attributes || {};
  const idNum = parseKitsuNumericId(raw.id);
  const isAnim = role ? role.toLowerCase().includes('studio') : true;
  return {
    id: idNum,
    source: 'kitsu',
    name: attrs.name || `Producer #${idNum}`,
    isAnimationStudio: isAnim,
    siteUrl: `https://kitsu.io/producers/${attrs.slug || raw.id}`,
    favourites: null,
    mediaIds: [],
    collectedAt: new Date().toISOString(),
  };
}

export function normalizeKitsuTag(raw: any): TagRecord {
  const attrs = raw.attributes || {};
  return {
    id: String(raw.id),
    source: 'kitsu',
    name: attrs.title || String(raw.id),
    slug: attrs.slug || String(raw.id),
    totalMediaCount: attrs.totalMediaCount ?? 0,
    collectedAt: new Date().toISOString(),
  };
}
