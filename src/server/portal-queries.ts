import { getDisplayTitle } from '../lib/format';
import type {
  AnimeRecord,
  CalendarScheduleRecord,
  CharacterRecord,
  MediaFormat,
  MediaSeason,
  MediaStatus,
  PaginatedResult,
  PersonRecord,
  PortalBootstrapResponse,
  PublicReadAnimeCard,
  StudioRecord,
  VoiceActorRecord,
} from '../lib/types';
import { localStore } from './storage';

export async function getPortalBootstrap(): Promise<PortalBootstrapResponse> {
  await localStore.ensureLoaded();
  return {
    hasData: localStore.animes.size > 0,
    snapshot: localStore.getPublicSnapshot(),
    lastUpdatedAt: localStore.lastUpdatedAt,
  };
}

export async function queryCatalog(params: {
  q?: string;
  genre?: string;
  season?: MediaSeason;
  year?: number;
  format?: MediaFormat;
  status?: MediaStatus;
  sort?: 'popularity' | 'score' | 'year' | 'title';
  page?: number;
  perPage?: number;
}): Promise<PaginatedResult<PublicReadAnimeCard>> {
  await localStore.ensureLoaded();
  const snapshot = localStore.getPublicSnapshot();
  let items = snapshot.animeCards;

  if (params.q?.trim()) {
    const q = params.q.trim().toLowerCase();
    items = items.filter(
      (a) =>
        a.title.toLowerCase().includes(q) ||
        (a.titleEnglish?.toLowerCase().includes(q) ?? false) ||
        (a.titleNative?.toLowerCase().includes(q) ?? false) ||
        a.genres.some((g) => g.toLowerCase().includes(q)),
    );
  }
  if (params.genre) {
    const g = params.genre.toLowerCase();
    items = items.filter((a) => a.genres.some((x) => x.toLowerCase() === g));
  }
  if (params.season) {
    items = items.filter((a) => a.season === params.season);
  }
  if (params.year) {
    items = items.filter((a) => a.seasonYear === params.year);
  }
  if (params.format) {
    items = items.filter((a) => a.format === params.format);
  }
  if (params.status) {
    items = items.filter((a) => a.status === params.status);
  }

  const sorted = [...items];
  switch (params.sort) {
    case 'score':
      sorted.sort((a, b) => (b.averageScore ?? 0) - (a.averageScore ?? 0));
      break;
    case 'year':
      sorted.sort((a, b) => (b.seasonYear ?? 0) - (a.seasonYear ?? 0));
      break;
    case 'title':
      sorted.sort((a, b) => a.title.localeCompare(b.title));
      break;
    default:
      sorted.sort((a, b) => (b.popularity ?? 0) - (a.popularity ?? 0));
  }

  const perPage = Math.max(12, Math.min(60, params.perPage ?? 24));
  const page = Math.max(1, params.page ?? 1);
  const total = sorted.length;
  const totalPages = Math.max(1, Math.ceil(total / perPage));
  const start = (Math.min(page, totalPages) - 1) * perPage;

  return {
    items: sorted.slice(start, start + perPage),
    total,
    page: Math.min(page, totalPages),
    perPage,
    totalPages,
  };
}

export interface AnimeDetailPayload {
  anime: AnimeRecord;
  studios: Array<{ id: number; name: string; isAnimationStudio: boolean; isMain: boolean }>;
  characters: Array<{
    character: CharacterRecord;
    role: string | null;
    voiceActors: Array<{ id: number; nameFull: string | null; language: string | null; imageLarge: string | null }>;
  }>;
  staff: Array<{
    person: PersonRecord;
    role: string | null;
  }>;
  episodes: any | null;
  schedules: CalendarScheduleRecord[];
}

export async function getAnimeDetail(id: number): Promise<AnimeDetailPayload | null> {
  await localStore.ensureLoaded();
  const anime = localStore.animes.get(id);
  if (!anime) return null;

  const mainSet = new Set(anime.mainStudioIds);
  const studios = anime.studioIds
    .map((sid) => {
      const s = localStore.estudios.get(sid);
      if (!s) return null;
      return {
        id: s.id,
        name: s.name,
        isAnimationStudio: s.isAnimationStudio,
        isMain: mainSet.has(s.id),
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .sort((a, b) => Number(b.isMain) - Number(a.isMain));

  const charEdges = Array.from(localStore.relacoes.values()).filter(
    (r) => r.kind === 'media_character' && r.mediaId === id && r.characterId !== null,
  );
  const vaEdgesByChar = new Map<number, Array<{ id: number; nameFull: string | null; language: string | null; imageLarge: string | null }>>();
  for (const r of localStore.relacoes.values()) {
    if (r.kind === 'character_voice_actor' && r.mediaId === id && r.characterId !== null && r.staffId !== null) {
      const va = localStore.dubladores.get(r.staffId);
      const person = localStore.pessoas.get(r.staffId);
      if (!va && !person) continue;
      const list = vaEdgesByChar.get(r.characterId) ?? [];
      list.push({
        id: r.staffId,
        nameFull: va?.nameFull ?? person?.name.full ?? null,
        language: r.language ?? va?.languageV2 ?? null,
        imageLarge: va?.imageLarge ?? person?.image.large ?? null,
      });
      vaEdgesByChar.set(r.characterId, list);
    }
  }

  const characters = charEdges
    .map((edge) => {
      const char = localStore.personagens.get(edge.characterId!);
      if (!char) return null;
      return {
        character: char,
        role: edge.role,
        voiceActors: vaEdgesByChar.get(char.id) ?? [],
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .sort((a, b) => {
      const rank = (r: string | null) => (r === 'MAIN' ? 0 : r === 'SUPPORTING' ? 1 : 2);
      return rank(a.role) - rank(b.role);
    });

  const staffSeen = new Set<number>();
  const staff = Array.from(localStore.relacoes.values())
    .filter((r) => r.kind === 'media_staff' && r.mediaId === id && r.staffId !== null)
    .map((r) => {
      if (staffSeen.has(r.staffId!)) return null;
      staffSeen.add(r.staffId!);
      const person = localStore.pessoas.get(r.staffId!);
      if (!person) return null;
      return { person, role: r.role };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  const schedules = Array.from(localStore.calendario.values())
    .filter((s) => s.mediaId === id)
    .sort((a, b) => a.airingAt - b.airingAt);

  return {
    anime,
    studios,
    characters,
    staff,
    episodes: localStore.episodiosHoje.get(`media-${id}`) ?? null,
    schedules,
  };
}

export async function queryCharacters(params: {
  q?: string;
  page?: number;
  perPage?: number;
}): Promise<PaginatedResult<CharacterRecord>> {
  await localStore.ensureLoaded();
  let list = Array.from(localStore.personagens.values());
  if (params.q?.trim()) {
    const q = params.q.trim().toLowerCase();
    list = list.filter(
      (c) =>
        (c.name.full?.toLowerCase().includes(q) ?? false) ||
        (c.name.native?.toLowerCase().includes(q) ?? false),
    );
  }
  list.sort((a, b) => (b.favourites ?? 0) - (a.favourites ?? 0));
  const perPage = Math.max(12, Math.min(60, params.perPage ?? 24));
  const page = Math.max(1, params.page ?? 1);
  const total = list.length;
  const totalPages = Math.max(1, Math.ceil(total / perPage));
  const start = (Math.min(page, totalPages) - 1) * perPage;
  return {
    items: list.slice(start, start + perPage),
    total,
    page: Math.min(page, totalPages),
    perPage,
    totalPages,
  };
}

export async function getCharacterDetail(id: number): Promise<{
  character: CharacterRecord;
  animes: PublicReadAnimeCard[];
  voiceActors: Array<VoiceActorRecord & { animeTitle: string | null }>;
} | null> {
  await localStore.ensureLoaded();
  const character = localStore.personagens.get(id);
  if (!character) return null;

  const cardMap = new Map(localStore.getPublicSnapshot().animeCards.map((c) => [c.id, c]));
  const animes = character.mediaIds
    .map((mid) => cardMap.get(mid))
    .filter((c): c is PublicReadAnimeCard => Boolean(c));

  const seenVa = new Set<string>();
  const voiceActors: Array<VoiceActorRecord & { animeTitle: string | null }> = [];
  for (const r of localStore.relacoes.values()) {
    if (r.kind === 'character_voice_actor' && r.characterId === id && r.staffId !== null) {
      const va = localStore.dubladores.get(r.staffId);
      if (!va) continue;
      const key = `${va.id}-${r.mediaId}`;
      if (seenVa.has(key)) continue;
      seenVa.add(key);
      const anime = r.mediaId ? localStore.animes.get(r.mediaId) : undefined;
      voiceActors.push({
        ...va,
        animeTitle: anime ? getDisplayTitle(anime.title) : null,
      });
    }
  }

  return { character, animes, voiceActors };
}

export async function queryPeople(params: {
  q?: string;
  filter?: 'all' | 'voice' | 'staff';
  page?: number;
  perPage?: number;
}): Promise<PaginatedResult<PersonRecord>> {
  await localStore.ensureLoaded();
  let list = Array.from(localStore.pessoas.values());
  if (params.filter === 'voice') list = list.filter((p) => p.isVoiceActor);
  if (params.filter === 'staff') list = list.filter((p) => !p.isVoiceActor);
  if (params.q?.trim()) {
    const q = params.q.trim().toLowerCase();
    list = list.filter(
      (p) =>
        (p.name.full?.toLowerCase().includes(q) ?? false) ||
        (p.name.native?.toLowerCase().includes(q) ?? false) ||
        p.roles.some((r) => r.toLowerCase().includes(q)),
    );
  }
  list.sort((a, b) => (b.favourites ?? 0) - (a.favourites ?? 0));
  const perPage = Math.max(12, Math.min(60, params.perPage ?? 24));
  const page = Math.max(1, params.page ?? 1);
  const total = list.length;
  const totalPages = Math.max(1, Math.ceil(total / perPage));
  const start = (Math.min(page, totalPages) - 1) * perPage;
  return {
    items: list.slice(start, start + perPage),
    total,
    page: Math.min(page, totalPages),
    totalPages,
    perPage,
  };
}

export async function queryStudios(params: {
  q?: string;
  kind?: 'all' | 'animation' | 'producer';
}): Promise<{
  items: Array<StudioRecord & { sampleAnimes: PublicReadAnimeCard[] }>;
  total: number;
}> {
  await localStore.ensureLoaded();
  const cardMap = new Map(localStore.getPublicSnapshot().animeCards.map((c) => [c.id, c]));
  let list = Array.from(localStore.estudios.values());
  if (params.kind === 'animation') list = list.filter((s) => s.isAnimationStudio);
  if (params.kind === 'producer') list = list.filter((s) => !s.isAnimationStudio);
  if (params.q?.trim()) {
    const q = params.q.trim().toLowerCase();
    list = list.filter((s) => s.name.toLowerCase().includes(q));
  }
  list.sort((a, b) => (b.favourites ?? 0) - (a.favourites ?? 0));

  return {
    total: list.length,
    items: list.slice(0, 120).map((s) => ({
      ...s,
      sampleAnimes: s.mediaIds
        .map((mid) => cardMap.get(mid))
        .filter((c): c is PublicReadAnimeCard => Boolean(c))
        .slice(0, 4),
    })),
  };
}

export async function getCalendarGrouped(): Promise<{
  all: CalendarScheduleRecord[];
  today: CalendarScheduleRecord[];
}> {
  await localStore.ensureLoaded();
  const all = Array.from(localStore.calendario.values()).sort(
    (a, b) => a.airingAt - b.airingAt,
  );
  const now = new Date();
  const startOfDay =
    new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() / 1000;
  const endOfDay = startOfDay + 86400;
  const today = all.filter((s) => s.airingAt >= startOfDay && s.airingAt < endOfDay);
  return { all, today };
}

export async function getAvailableSeasons(): Promise<
  Array<{ id: string; year: number; season: MediaSeason; labelPt: string; animeCount: number }>
> {
  await localStore.ensureLoaded();
  const order: Record<string, number> = { FALL: 4, SUMMER: 3, SPRING: 2, WINTER: 1 };
  return Array.from(localStore.temporadas.values())
    .sort((a, b) => b.year - a.year || (order[b.season] ?? 0) - (order[a.season] ?? 0))
    .map(({ id, year, season, labelPt, animeCount }) => ({
      id,
      year,
      season,
      labelPt,
      animeCount,
    }));
}

export async function unifiedLocalSearch(q: string) {
  await localStore.ensureLoaded();
  const term = q.trim().toLowerCase();
  if (!term) {
    return { animes: [], characters: [], people: [], studios: [] };
  }
  const snapshot = localStore.getPublicSnapshot();
  const animes = snapshot.animeCards
    .filter(
      (a) =>
        a.title.toLowerCase().includes(term) ||
        (a.titleEnglish?.toLowerCase().includes(term) ?? false) ||
        (a.titleNative?.toLowerCase().includes(term) ?? false),
    )
    .slice(0, 12);
  const characters = Array.from(localStore.personagens.values())
    .filter(
      (c) =>
        (c.name.full?.toLowerCase().includes(term) ?? false) ||
        (c.name.native?.toLowerCase().includes(term) ?? false),
    )
    .slice(0, 12);
  const people = Array.from(localStore.pessoas.values())
    .filter(
      (p) =>
        (p.name.full?.toLowerCase().includes(term) ?? false) ||
        (p.name.native?.toLowerCase().includes(term) ?? false),
    )
    .slice(0, 12);
  const studios = Array.from(localStore.estudios.values())
    .filter((s) => s.name.toLowerCase().includes(term))
    .slice(0, 12);
  return { animes, characters, people, studios };
}
