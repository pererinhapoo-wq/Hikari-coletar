import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';

export const fetchPortalBootstrap = createServerFn({ method: 'GET' }).handler(
  async () => {
    const { getPortalBootstrap } = await import('../server/portal-queries');
    return getPortalBootstrap();
  },
);

const CatalogSchema = z.object({
  q: z.string().optional(),
  genre: z.string().optional(),
  season: z.enum(['WINTER', 'SPRING', 'SUMMER', 'FALL']).optional(),
  year: z.number().int().optional(),
  format: z
    .enum(['TV', 'TV_SHORT', 'MOVIE', 'SPECIAL', 'OVA', 'ONA', 'MUSIC'])
    .optional(),
  status: z
    .enum(['FINISHED', 'RELEASING', 'NOT_YET_RELEASED', 'CANCELLED', 'HIATUS'])
    .optional(),
  sort: z.enum(['popularity', 'score', 'year', 'title']).optional(),
  page: z.number().int().min(1).optional(),
  perPage: z.number().int().min(12).max(60).optional(),
});

export const fetchCatalog = createServerFn({ method: 'GET' })
  .validator((data: unknown) => CatalogSchema.parse(data ?? {}))
  .handler(async ({ data }) => {
    const { queryCatalog } = await import('../server/portal-queries');
    const { localStore } = await import('../server/storage');
    await localStore.ensureLoaded();
    const result = await queryCatalog(data);
    const snapshot = localStore.getPublicSnapshot();
    const years = Array.from(
      new Set(
        snapshot.animeCards
          .map((a) => a.seasonYear)
          .filter((y): y is number => typeof y === 'number'),
      ),
    ).sort((a, b) => b - a);
    return {
      ...result,
      genres: snapshot.genres,
      years,
    };
  });

export const fetchAnimeDetail = createServerFn({ method: 'GET' })
  .validator((data: unknown) => z.object({ id: z.number().int().positive() }).parse(data))
  .handler(async ({ data }) => {
    const { getAnimeDetail } = await import('../server/portal-queries');
    return getAnimeDetail(data.id);
  });

export const fetchCharacters = createServerFn({ method: 'GET' })
  .validator((data: unknown) =>
    z
      .object({
        q: z.string().optional(),
        page: z.number().int().min(1).optional(),
      })
      .parse(data ?? {}),
  )
  .handler(async ({ data }) => {
    const { queryCharacters } = await import('../server/portal-queries');
    return queryCharacters({ q: data.q, page: data.page, perPage: 24 });
  });

export const fetchCharacterDetail = createServerFn({ method: 'GET' })
  .validator((data: unknown) => z.object({ id: z.number().int().positive() }).parse(data))
  .handler(async ({ data }) => {
    const { getCharacterDetail } = await import('../server/portal-queries');
    return getCharacterDetail(data.id);
  });

export const fetchPeople = createServerFn({ method: 'GET' })
  .validator((data: unknown) =>
    z
      .object({
        q: z.string().optional(),
        filter: z.enum(['all', 'voice', 'staff']).optional(),
        page: z.number().int().min(1).optional(),
      })
      .parse(data ?? {}),
  )
  .handler(async ({ data }) => {
    const { queryPeople } = await import('../server/portal-queries');
    return queryPeople({
      q: data.q,
      filter: data.filter,
      page: data.page,
      perPage: 24,
    });
  });

export const fetchStudios = createServerFn({ method: 'GET' })
  .validator((data: unknown) =>
    z
      .object({
        q: z.string().optional(),
        kind: z.enum(['all', 'animation', 'producer']).optional(),
      })
      .parse(data ?? {}),
  )
  .handler(async ({ data }) => {
    const { queryStudios } = await import('../server/portal-queries');
    return queryStudios({ q: data.q, kind: data.kind });
  });

export const fetchCalendar = createServerFn({ method: 'GET' }).handler(async () => {
  const { getCalendarGrouped } = await import('../server/portal-queries');
  return getCalendarGrouped();
});

export const fetchSeasons = createServerFn({ method: 'GET' }).handler(async () => {
  const { getAvailableSeasons } = await import('../server/portal-queries');
  return getAvailableSeasons();
});

export const fetchGenresIndex = createServerFn({ method: 'GET' }).handler(async () => {
  const { getPortalBootstrap } = await import('../server/portal-queries');
  const boot = await getPortalBootstrap();
  return boot.snapshot.genres;
});

export const fetchUnifiedSearch = createServerFn({ method: 'GET' })
  .validator((data: unknown) => z.object({ q: z.string().default('') }).parse(data ?? {}))
  .handler(async ({ data }) => {
    const { unifiedLocalSearch } = await import('../server/portal-queries');
    return unifiedLocalSearch(data.q);
  });

export const fetchAdminOverview = createServerFn({ method: 'GET' }).handler(async () => {
  const { collectorManager } = await import('../server/collector');
  const { localStore } = await import('../server/storage');
  await localStore.ensureLoaded();
  const status = await collectorManager.getStatus();
  return {
    ...status,
    totals: localStore.getTotals(),
    quality: localStore.getQualityReport(),
    exports: localStore.getExportDescriptors(),
    lastUpdatedAt: localStore.lastUpdatedAt,
  };
});
