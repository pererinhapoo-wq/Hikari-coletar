import { useState } from 'react';
import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { ChevronLeft, ChevronRight, Search, SlidersHorizontal, X } from 'lucide-react';
import { z } from 'zod';
import { AnimeCard } from '../components/AnimeCard';
import { EmptyState } from '../components/EmptyState';
import { fetchCatalog } from '../lib/portal-fns';
import type { MediaFormat, MediaSeason, MediaStatus } from '../lib/types';

const SearchSchema = z.object({
  q: z.string().optional(),
  genre: z.string().optional(),
  season: z.enum(['WINTER', 'SPRING', 'SUMMER', 'FALL']).optional(),
  year: z.coerce.number().int().optional(),
  format: z
    .enum(['TV', 'TV_SHORT', 'MOVIE', 'SPECIAL', 'OVA', 'ONA', 'MUSIC'])
    .optional(),
  status: z
    .enum(['FINISHED', 'RELEASING', 'NOT_YET_RELEASED', 'CANCELLED', 'HIATUS'])
    .optional(),
  sort: z.enum(['popularity', 'score', 'year', 'title']).optional(),
  page: z.coerce.number().int().min(1).optional(),
});

export const Route = createFileRoute('/catalogo')({
  validateSearch: (search) => SearchSchema.parse(search),
  loaderDeps: ({ search }) => search,
  loader: ({ deps }) => fetchCatalog({ data: deps }),
  component: CatalogPage,
});

function CatalogPage() {
  const data = Route.useLoaderData();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: '/catalogo' });
  const [term, setTerm] = useState(search.q ?? '');

  const updateFilter = (patch: Partial<z.infer<typeof SearchSchema>>) => {
    void navigate({
      search: (prev) => ({
        ...prev,
        ...patch,
        page: patch.page ?? 1,
      }),
    });
  };

  const clearFilters = () => {
    setTerm('');
    void navigate({ search: {} });
  };

  const hasFilters = Boolean(
    search.q || search.genre || search.season || search.year || search.format || search.status,
  );

  return (
    <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 py-10">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-8 border-b border-hairline">
        <div>
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-ink">
            Catálogo de animes
          </h1>
          <p className="text-sm text-ink-muted mt-1.5 tabular-nums">
            {data.total} {data.total === 1 ? 'registro encontrado' : 'registros encontrados'} no cache local
          </p>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            updateFilter({ q: term.trim() || undefined });
          }}
          className="flex items-center gap-2 w-full md:w-auto"
        >
          <div className="relative flex-1 md:w-72">
            <Search className="w-4 h-4 text-ink-subtle absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={term}
              onChange={(e) => setTerm(e.target.value)}
              placeholder="Filtrar por título ou gênero..."
              className="w-full h-10 pl-9 pr-3 text-sm bg-surface border border-hairline rounded-md text-ink placeholder:text-ink-subtle focus:outline-none focus:border-accent"
            />
          </div>
          <button
            type="submit"
            className="h-10 px-4 text-sm font-semibold text-white bg-accent hover:bg-accent-hover rounded-md transition-colors whitespace-nowrap cursor-pointer"
          >
            Filtrar
          </button>
        </form>
      </div>

      {/* Filters Bar */}
      <div className="py-5 flex flex-wrap items-center gap-3 border-b border-hairline mb-8">
        <span className="inline-flex items-center gap-1.5 text-xs text-ink-subtle mr-1">
          <SlidersHorizontal className="w-3.5 h-3.5" />
          Filtros
        </span>

        <select
          aria-label="Filtrar por gênero"
          value={search.genre ?? ''}
          onChange={(e) => updateFilter({ genre: e.target.value || undefined })}
          className="h-9 px-3 text-xs bg-surface border border-hairline rounded-md text-ink focus:outline-none focus:border-accent"
        >
          <option value="">Todos os gêneros</option>
          {data.genres.map((g) => (
            <option key={g.name} value={g.name}>
              {g.name} ({g.count})
            </option>
          ))}
        </select>

        <select
          aria-label="Filtrar por temporada"
          value={search.season ?? ''}
          onChange={(e) =>
            updateFilter({
              season: (e.target.value || undefined) as MediaSeason | undefined,
            })
          }
          className="h-9 px-3 text-xs bg-surface border border-hairline rounded-md text-ink focus:outline-none focus:border-accent"
        >
          <option value="">Todas as estações</option>
          <option value="WINTER">Inverno</option>
          <option value="SPRING">Primavera</option>
          <option value="SUMMER">Verão</option>
          <option value="FALL">Outono</option>
        </select>

        <select
          aria-label="Filtrar por ano"
          value={search.year ?? ''}
          onChange={(e) =>
            updateFilter({
              year: e.target.value ? Number(e.target.value) : undefined,
            })
          }
          className="h-9 px-3 text-xs bg-surface border border-hairline rounded-md text-ink focus:outline-none focus:border-accent tabular-nums"
        >
          <option value="">Todos os anos</option>
          {data.years.map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
        </select>

        <select
          aria-label="Filtrar por formato"
          value={search.format ?? ''}
          onChange={(e) =>
            updateFilter({
              format: (e.target.value || undefined) as MediaFormat | undefined,
            })
          }
          className="h-9 px-3 text-xs bg-surface border border-hairline rounded-md text-ink focus:outline-none focus:border-accent"
        >
          <option value="">Todos os formatos</option>
          <option value="TV">Série TV</option>
          <option value="MOVIE">Filme</option>
          <option value="OVA">OVA</option>
          <option value="ONA">ONA</option>
          <option value="SPECIAL">Especial</option>
        </select>

        <select
          aria-label="Filtrar por status"
          value={search.status ?? ''}
          onChange={(e) =>
            updateFilter({
              status: (e.target.value || undefined) as MediaStatus | undefined,
            })
          }
          className="h-9 px-3 text-xs bg-surface border border-hairline rounded-md text-ink focus:outline-none focus:border-accent"
        >
          <option value="">Qualquer status</option>
          <option value="RELEASING">Em exibição</option>
          <option value="FINISHED">Finalizado</option>
          <option value="NOT_YET_RELEASED">Estreia em breve</option>
          <option value="HIATUS">Em hiato</option>
        </select>

        <select
          aria-label="Ordenar resultados"
          value={search.sort ?? 'popularity'}
          onChange={(e) =>
            updateFilter({
              sort: e.target.value as 'popularity' | 'score' | 'year' | 'title',
            })
          }
          className="h-9 px-3 text-xs bg-surface border border-hairline rounded-md text-ink focus:outline-none focus:border-accent md:ml-auto"
        >
          <option value="popularity">Mais populares</option>
          <option value="score">Maior nota</option>
          <option value="year">Mais recentes</option>
          <option value="title">Ordem alfabética</option>
        </select>

        {hasFilters && (
          <button
            type="button"
            onClick={clearFilters}
            className="h-9 px-3 text-xs text-ink-muted hover:text-ink inline-flex items-center gap-1 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
            Limpar
          </button>
        )}
      </div>

      {/* Results */}
      {data.items.length === 0 ? (
        <EmptyState
          title={hasFilters ? 'Nenhum anime corresponde aos filtros' : 'Catálogo ainda vazio'}
          description={
            hasFilters
              ? 'Tente remover algum filtro ou coletar mais páginas na Central.'
              : 'Execute a coleta de catálogo ou da temporada atual na Central para exibir os registros reais do AniList.'
          }
          actionLabel={hasFilters ? 'Limpar e ver todos' : 'Abrir Central'}
          actionTo={hasFilters ? '/catalogo' : '/admin'}
        />
      ) : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-x-5 gap-y-8">
            {data.items.map((anime) => (
              <AnimeCard key={anime.id} anime={anime} />
            ))}
          </div>

          {data.totalPages > 1 && (
            <div className="mt-12 pt-6 border-t border-hairline flex items-center justify-between">
              <p className="text-xs font-mono text-ink-muted tabular-nums">
                Página {data.page} de {data.totalPages}
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={data.page <= 1}
                  onClick={() => updateFilter({ page: data.page - 1 })}
                  className="inline-flex items-center gap-1 px-3.5 py-2 text-xs font-medium bg-surface border border-hairline rounded-md text-ink disabled:opacity-40 hover:border-ink-subtle cursor-pointer disabled:cursor-not-allowed"
                >
                  <ChevronLeft className="w-4 h-4" />
                  Anterior
                </button>
                <button
                  type="button"
                  disabled={data.page >= data.totalPages}
                  onClick={() => updateFilter({ page: data.page + 1 })}
                  className="inline-flex items-center gap-1 px-3.5 py-2 text-xs font-medium bg-surface border border-hairline rounded-md text-ink disabled:opacity-40 hover:border-ink-subtle cursor-pointer disabled:cursor-not-allowed"
                >
                  Próxima
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
