import { useState } from 'react';
import { Link, createFileRoute, useNavigate } from '@tanstack/react-router';
import { ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { z } from 'zod';
import { EmptyState } from '../components/EmptyState';
import { EntitiesNav } from '../components/EntitiesNav';
import { SafeImage } from '../components/SafeImage';
import { fetchCharacters } from '../lib/portal-fns';

const SearchSchema = z.object({
  q: z.string().optional(),
  page: z.coerce.number().int().min(1).optional(),
});

export const Route = createFileRoute('/personagens')({
  validateSearch: (s) => SearchSchema.parse(s),
  loaderDeps: ({ search }) => search,
  loader: ({ deps }) => fetchCharacters({ data: deps }),
  component: CharactersPage,
});

function CharactersPage() {
  const data = Route.useLoaderData();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: '/personagens' });
  const [term, setTerm] = useState(search.q ?? '');

  return (
    <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 py-10">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-6">
        <div>
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-ink">
            Personagens
          </h1>
          <p className="text-sm text-ink-muted mt-1.5 tabular-nums">
            {data.total} personagens indexados no cache local
          </p>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void navigate({
              search: { q: term.trim() || undefined, page: 1 },
            });
          }}
          className="flex items-center gap-2 w-full md:w-auto"
        >
          <div className="relative flex-1 md:w-72">
            <Search className="w-4 h-4 text-ink-subtle absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={term}
              onChange={(e) => setTerm(e.target.value)}
              placeholder="Buscar personagem..."
              className="w-full h-10 pl-9 pr-3 text-sm bg-surface border border-hairline rounded-md text-ink placeholder:text-ink-subtle focus:outline-none focus:border-accent"
            />
          </div>
          <button
            type="submit"
            className="h-10 px-4 text-sm font-semibold text-white bg-accent hover:bg-accent-hover rounded-md cursor-pointer whitespace-nowrap"
          >
            Buscar
          </button>
        </form>
      </div>

      <EntitiesNav />

      {data.items.length === 0 ? (
        <EmptyState
          title="Nenhum personagem coletado ainda"
          description="Execute o escopo 'Personagens, dubladores e staff' na Central para importar personagens vinculados aos animes do catálogo."
          actionLabel="Abrir Central"
          actionTo="/admin"
        />
      ) : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-5">
            {data.items.map((char) => (
              <Link
                key={char.id}
                to="/personagem/$id"
                params={{ id: String(char.id) }}
                className="group block focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-md"
              >
                <div className="aspect-[3/4] rounded-md overflow-hidden bg-surface border border-hairline group-hover:border-ink-subtle/60 transition-colors">
                  <SafeImage
                    src={char.image.large ?? char.image.medium}
                    alt={char.name.full || 'Personagem'}
                    fallbackLabel={char.name.full || undefined}
                    className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-200"
                  />
                </div>
                <p className="mt-2 text-sm font-semibold text-ink line-clamp-1 group-hover:text-accent transition-colors">
                  {char.name.full || 'Sem nome'}
                </p>
                <p className="text-xs text-ink-subtle truncate">
                  {char.name.native || `${char.mediaIds.length} obra(s)`}
                </p>
              </Link>
            ))}
          </div>

          {data.totalPages > 1 && (
            <div className="mt-10 pt-6 border-t border-hairline flex items-center justify-between">
              <p className="text-xs font-mono text-ink-muted tabular-nums">
                Página {data.page} de {data.totalPages}
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={data.page <= 1}
                  onClick={() =>
                    void navigate({ search: (p) => ({ ...p, page: data.page - 1 }) })
                  }
                  className="inline-flex items-center gap-1 px-3.5 py-2 text-xs font-medium bg-surface border border-hairline rounded-md text-ink disabled:opacity-40 cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                  Anterior
                </button>
                <button
                  type="button"
                  disabled={data.page >= data.totalPages}
                  onClick={() =>
                    void navigate({ search: (p) => ({ ...p, page: data.page + 1 }) })
                  }
                  className="inline-flex items-center gap-1 px-3.5 py-2 text-xs font-medium bg-surface border border-hairline rounded-md text-ink disabled:opacity-40 cursor-pointer"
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
