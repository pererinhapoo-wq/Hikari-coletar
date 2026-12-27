import { useState } from 'react';
import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { z } from 'zod';
import { EmptyState } from '../components/EmptyState';
import { EntitiesNav } from '../components/EntitiesNav';
import { SafeImage } from '../components/SafeImage';
import { fetchPeople } from '../lib/portal-fns';

const SearchSchema = z.object({
  q: z.string().optional(),
  filter: z.enum(['all', 'voice', 'staff']).optional(),
  page: z.coerce.number().int().min(1).optional(),
});

export const Route = createFileRoute('/pessoas')({
  validateSearch: (s) => SearchSchema.parse(s),
  loaderDeps: ({ search }) => search,
  loader: ({ deps }) => fetchPeople({ data: deps }),
  component: PeoplePage,
});

function PeoplePage() {
  const data = Route.useLoaderData();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: '/pessoas' });
  const [term, setTerm] = useState(search.q ?? '');
  const activeFilter = search.filter ?? 'all';

  return (
    <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 py-10">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-6">
        <div>
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-ink">
            Pessoas e dubladores
          </h1>
          <p className="text-sm text-ink-muted mt-1.5 tabular-nums">
            {data.total} profissionais e artistas no cache local
          </p>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void navigate({
              search: (p) => ({ ...p, q: term.trim() || undefined, page: 1 }),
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
              placeholder="Buscar nome ou função..."
              className="w-full h-10 pl-9 pr-3 text-sm bg-surface border border-hairline rounded-md text-ink placeholder:text-ink-subtle focus:outline-none focus:border-accent"
            />
          </div>
          <button
            type="submit"
            className="h-10 px-4 text-sm font-semibold text-white bg-accent hover:bg-accent-hover rounded-md cursor-pointer"
          >
            Buscar
          </button>
        </form>
      </div>

      <EntitiesNav />

      <div className="flex items-center gap-1 p-1 bg-surface border border-hairline rounded-md w-fit mb-8">
        {(
          [
            { key: 'all', label: 'Todos' },
            { key: 'voice', label: 'Dubladores' },
            { key: 'staff', label: 'Equipe técnica' },
          ] as const
        ).map((opt) => (
          <button
            key={opt.key}
            type="button"
            onClick={() =>
              void navigate({
                search: (p) => ({ ...p, filter: opt.key, page: 1 }),
              })
            }
            className={`px-3.5 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
              activeFilter === opt.key
                ? 'bg-surface-elevated text-ink'
                : 'text-ink-muted hover:text-ink'
            }`}
          >
            {opt.label}
          </button>
        ))}
      </div>

      {data.items.length === 0 ? (
        <EmptyState
          title="Nenhuma pessoa coletada ainda"
          description="Use a Central de Coleta para importar personagens, dubladores e equipe técnica diretamente do AniList."
          actionLabel="Abrir Central"
          actionTo="/admin"
        />
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {data.items.map((person) => (
              <div
                key={person.id}
                className="flex items-center gap-3.5 bg-surface border border-hairline rounded-md overflow-hidden"
              >
                <div className="w-16 h-20 shrink-0 bg-surface-elevated">
                  <SafeImage
                    src={person.image.large ?? person.image.medium}
                    alt={person.name.full || 'Profissional'}
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="min-w-0 py-2.5 pr-3 space-y-0.5">
                  <p className="text-sm font-semibold text-ink truncate">
                    {person.name.full || 'Sem nome'}
                  </p>
                  <p className="text-xs text-ink-muted truncate">
                    {person.isVoiceActor
                      ? `Dublador · ${person.languageV2 ?? 'N/D'}`
                      : person.roles[0] || person.primaryOccupations[0] || 'Equipe técnica'}
                  </p>
                  <p className="text-[11px] font-mono text-ink-subtle tabular-nums">
                    ID {person.id} · {person.mediaIds.length} obra(s)
                  </p>
                </div>
              </div>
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
