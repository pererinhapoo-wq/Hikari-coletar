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
} from '../lib/types';

const KITSU_BASE = 'https://kitsu.io/api/edge';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface KitsuRateLimitSnapshot {
  limit: number;
  remaining: number;
  resetAt: number;
}

export class KitsuClient {
  private lastRequestAt = 0;
  private minIntervalMs = 250;
  public totalRequests = 0;
  public totalRetries = 0;
  public lastRateLimit: KitsuRateLimitSnapshot = {
    limit: 100,
    remaining: 99,
    resetAt: Date.now() + 60000,
  };

  private async fetchJson<T>(url: string, signal?: AbortSignal): Promise<T | null> {
    const elapsed = Date.now() - this.lastRequestAt;
    if (elapsed < this.minIntervalMs) {
      await sleep(this.minIntervalMs - elapsed);
    }
    this.lastRequestAt = Date.now();
    this.totalRequests++;

    for (let attempt = 0; attempt < 3; attempt++) {
      if (signal?.aborted) throw new Error('Operação Kitsu interrompida.');
      try {
        const res = await fetch(url, {
          headers: {
            Accept: 'application/vnd.api+json',
          },
          signal,
        });

        const remainingHeader = res.headers.get('X-RateLimit-Remaining');
        if (remainingHeader) {
          this.lastRateLimit.remaining = parseInt(remainingHeader, 10) || 99;
        }

        if (res.status === 429) {
          this.totalRetries++;
          await sleep(2000 * (attempt + 1));
          continue;
        }
        if (res.status === 404) return null;
        if (!res.ok) {
          if (attempt === 2) return null;
          this.totalRetries++;
          await sleep(1000 * (attempt + 1));
          continue;
        }
        return (await res.json()) as T;
      } catch (err) {
        if (signal?.aborted) throw err;
        if (attempt === 2) return null;
        this.totalRetries++;
        await sleep(1000 * (attempt + 1));
      }
    }
    return null;
  }

  public async fetchAnimePage(
    offset = 0,
    limit = 20,
    sort = '-popularityRank',
    filterParams?: Record<string, string>,
    signal?: AbortSignal,
  ): Promise<{ data: any[]; meta: { count: number }; links?: { next?: string } }> {
    let url = `${KITSU_BASE}/anime?page[limit]=${limit}&page[offset]=${offset}&sort=${sort}&include=categories,productions.company`;
    if (filterParams) {
      for (const [k, v] of Object.entries(filterParams)) {
        if (v) url += `&filter[${k}]=${encodeURIComponent(v)}`;
      }
    }
    const json = await this.fetchJson<{
      data?: any[];
      meta?: { count: number };
      included?: any[];
      links?: { next?: string };
    }>(url, signal);

    return {
      data: json?.data ?? [],
      meta: { count: json?.meta?.count ?? 0 },
      links: json?.links,
    };
  }

  public async fetchCategories(offset = 0, limit = 100, signal?: AbortSignal): Promise<any[]> {
    const url = `${KITSU_BASE}/categories?page[limit]=${limit}&page[offset]=${offset}`;
    const json = await this.fetchJson<{ data?: any[] }>(url, signal);
    return json?.data ?? [];
  }

  public async fetchCharacters(offset = 0, limit = 20, signal?: AbortSignal): Promise<any[]> {
    const url = `${KITSU_BASE}/characters?page[limit]=${limit}&page[offset]=${offset}&sort=-favoritesCount`;
    const json = await this.fetchJson<{ data?: any[] }>(url, signal);
    return json?.data ?? [];
  }

  public async fetchPeople(offset = 0, limit = 20, signal?: AbortSignal): Promise<any[]> {
    const url = `${KITSU_BASE}/people?page[limit]=${limit}&page[offset]=${offset}`;
    const json = await this.fetchJson<{ data?: any[] }>(url, signal);
    return json?.data ?? [];
  }

  public async fetchCastingsForAnime(animeId: string, signal?: AbortSignal): Promise<any[]> {
    const url = `${KITSU_BASE}/castings?filter[media]=anime&filter[media_id]=${animeId}&include=character,person&page[limit]=50`;
    const json = await this.fetchJson<{ data?: any[]; included?: any[] }>(url, signal);
    const data = json?.data ?? [];
    const included = json?.included ?? [];
    // Map included items for easy reference
    return data.map((casting) => {
      const charRel = casting.relationships?.character?.data;
      const personRel = casting.relationships?.person?.data;
      const character = charRel ? included.find((i) => i.type === 'characters' && i.id === charRel.id) : null;
      const person = personRel ? included.find((i) => i.type === 'people' && i.id === personRel.id) : null;
      return {
        ...casting,
        character,
        person,
      };
    });
  }

  public async fetchBannerForAnime(
    anime: Pick<AnimeRecord, 'id' | 'title'>,
    signal?: AbortSignal,
  ): Promise<KitsuBannerRecord> {
    const checkedAt = new Date().toISOString();
    const searchTitle = anime.title.romaji || anime.title.english;
    if (!searchTitle) {
      return {
        anilistId: anime.id,
        idMal: null,
        kitsuId: null,
        slug: null,
        matchMethod: 'none',
        coverImage: null,
        checkedAt,
      };
    }

    const url = `${KITSU_BASE}/anime?filter[text]=${encodeURIComponent(searchTitle)}&page[limit]=3&fields[anime]=slug,coverImage,canonicalTitle`;
    const json = await this.fetchJson<{ data?: any[] }>(url, signal);
    const candidate = json?.data?.[0];
    if (candidate) {
      const cover = candidate.attributes?.coverImage;
      return {
        anilistId: anime.id,
        idMal: null,
        kitsuId: candidate.id,
        slug: candidate.attributes?.slug ?? null,
        matchMethod: 'title_search',
        coverImage: cover
          ? {
              tiny: cover.tiny ?? null,
              small: cover.small ?? null,
              large: cover.large ?? null,
              original: cover.original ?? null,
            }
          : null,
        checkedAt,
      };
    }

    return {
      anilistId: anime.id,
      idMal: null,
      kitsuId: null,
      slug: null,
      matchMethod: 'none',
      coverImage: null,
      checkedAt,
    };
  }
}

export function normalizeKitsuAnime(raw: any): AnimeRecord {
  const attrs = raw.attributes || {};
  const idNum = parseInt(raw.id, 10) || Math.floor(Math.random() * 1000000);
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

  return {
    id: idNum,
    idMal: attrs.malId ? parseInt(attrs.malId, 10) : null,
    source: 'anilist', // We keep the property name for schema compatibility with UI cards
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
    season: attrs.season ? (attrs.season.toUpperCase() as any) : null,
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
    sourceMaterial: attrs.source || null,
    isAdult: Boolean(attrs.nsfw),
    isLicensed: true,
    hashtag: null,
    genres: [],
    tags: [],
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
    kitsuBanner: {
      kitsuId: raw.id,
      tiny: cover.tiny ?? null,
      small: cover.small ?? null,
      large: cover.large ?? null,
      original: cover.original ?? null,
      matchMethod: 'title_search',
    },
    trailer: attrs.youtubeVideoId
      ? {
          id: attrs.youtubeVideoId,
          site: 'youtube',
          thumbnail: `https://img.youtube.com/vi/${attrs.youtubeVideoId}/hqdefault.jpg`,
        }
      : null,
    nextAiringEpisode: null,
    studioIds: [],
    mainStudioIds: [],
    relations: [],
    externalLinks: [],
    updatedAt: attrs.updatedAt ? Math.floor(new Date(attrs.updatedAt).getTime() / 1000) : null,
    collectedAt: new Date().toISOString(),
  };
}

export function normalizeKitsuCharacter(raw: any): CharacterRecord {
  const attrs = raw.attributes || {};
  const idNum = parseInt(raw.id, 10) || Math.floor(Math.random() * 1000000);
  const names = attrs.names || {};
  const img = attrs.image || {};
  const fullName = attrs.canonicalName || names.en || 'Unknown';
  const nameParts = fullName.split(' ');

  return {
    id: idNum,
    source: 'anilist',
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
  const idNum = parseInt(raw.id, 10) || Math.floor(Math.random() * 1000000);
  const names = attrs.names || {};
  const img = attrs.image || {};
  const fullName = attrs.canonicalName || names.en || 'Unknown';
  const nameParts = fullName.split(' ');

  return {
    id: idNum,
    source: 'anilist',
    siteUrl: `https://kitsu.io/people/${attrs.slug || raw.id}`,
    name: {
      first: nameParts[0] || null,
      middle: null,
      last: nameParts.slice(1).join(' ') || null,
      full: fullName,
      native: names.ja_jp || null,
      alternative: Object.values(names).filter((v): v is string => typeof v === 'string'),
    },
    languageV2: 'Japanese',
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
