import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { z } from 'zod';
import { AnimeCard } from '../components/AnimeCard';
import { EmptyState } from '../components/EmptyState';
import { formatSeasonPt, getCurrentAnimeSeason } from '../lib/format';
import { fetchCatalog, fetchSeasons } from '../lib/portal-fns';
import type { MediaSeason } from '../lib/types';

const SearchSchema = z.object({
  year: z.coerce.number().int().optional(),
  season: z.enum(['WINTER', 'SPRING', 'SUMMER', 'FALL']).optional(),
});

export const Route = createFileRoute('/temporada')({
  validateSearch: (s) => SearchSchema.parse(s),
  loaderDeps: ({ search }) => search,
  loader: async ({ deps }) => {
    const seasons = await fetchSeasons();
    const fallback = seasons[0] ?? getCurrentAnimeSeason();
    const year = deps.year ?? fallback.year;
    const season = deps.season ?? fallback.season;
    const catalog = await fetchCatalog({
      data: { year, season, sort: 'popularity', perPage: 48 },
    });
    return { seasons, selectedYear: year, selectedSeason: season, catalog };
  },
  component: SeasonPage,
});

function SeasonPage() {
  const { seasons, selectedYear, selectedSeason, catalog } = Route.useLoaderData();
  const navigate = useNavigate({ from: '/temporada' });

  return (
    <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 py-10">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-8 border-b border-hairline mb-8">
        <div>
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-ink">
            Temporada: {formatSeasonPt(selectedSeason)} {selectedYear}
          </h1>
          <p className="text-sm text-ink-muted mt-1.5 tabular-nums">
            {catalog.total} animes encontrados nesta temporada no cache local
          </p>
        </div>

        <div className="flex items-center gap-2">
          <select
            aria-label="Selecionar estação"
            value={selectedSeason}
            onChange={(e) =>
              void navigate({
                search: {
                  year: selectedYear,
                  season: e.target.value as MediaSeason,
                },
              })
            }
            className="h-10 px-3 text-sm bg-surface border border-hairline rounded-md text-ink"
          >
            <option value="WINTER">Inverno</option>
            <option value="SPRING">Primavera</option>
            <option value="SUMMER">Verão</option>
            <option value="FALL">Outono</option>
          </select>

          <select
            aria-label="Selecionar ano"
            value={selectedYear}
            onChange={(e) =>
              void navigate({
                search: { year: Number(e.target.value), season: selectedSeason },
              })
            }
            className="h-10 px-3 text-sm bg-surface border border-hairline rounded-md text-ink tabular-nums"
          >
            {Array.from(new Set([selectedYear, ...seasons.map((s) => s.year)]))
              .sort((a, b) => b - a)
              .map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
          </select>
        </div>
      </div>

      {seasons.length > 0 && (
        <div className="flex items-center gap-2 overflow-x-auto pb-4 mb-6">
          {seasons.slice(0, 10).map((s) => {
            const active = s.year === selectedYear && s.season === selectedSeason;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() =>
                  void navigate({ search: { year: s.year, season: s.season } })
                }
                className={`px-3.5 py-2 text-xs font-medium rounded-md border whitespace-nowrap shrink-0 cursor-pointer transition-colors tabular-nums ${
                  active
                    ? 'bg-accent border-accent text-white'
                    : 'bg-surface border-hairline text-ink-muted hover:text-ink'
                }`}
              >
                {s.labelPt} ({s.animeCount})
              </button>
            );
          })}
        </div>
      )}

      {catalog.items.length === 0 ? (
        <EmptyState
          title="Nenhum anime coletado para esta temporada"
          description="Execute a coleta da temporada atual na Central para carregar os lançamentos reais diretamente do AniList."
          actionLabel="Coletar temporada"
          actionTo="/admin"
        />
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-x-5 gap-y-8">
          {catalog.items.map((anime) => (
            <AnimeCard key={anime.id} anime={anime} />
          ))}
        </div>
      )}
    </div>
  );
}
