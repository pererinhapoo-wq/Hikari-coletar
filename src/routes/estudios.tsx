import { useState } from 'react';
import { Link, createFileRoute, useNavigate } from '@tanstack/react-router';
import { Search } from 'lucide-react';
import { z } from 'zod';
import { EmptyState } from '../components/EmptyState';
import { EntitiesNav } from '../components/EntitiesNav';
import { SafeImage } from '../components/SafeImage';
import { fetchStudios } from '../lib/portal-fns';

const SearchSchema = z.object({
  q: z.string().optional(),
  kind: z.enum(['all', 'animation', 'producer']).optional(),
});

export const Route = createFileRoute('/estudios')({
  validateSearch: (s) => SearchSchema.parse(s),
  loaderDeps: ({ search }) => search,
  loader: ({ deps }) => fetchStudios({ data: deps }),
  component: StudiosPage,
});

function StudiosPage() {
  const data = Route.useLoaderData();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: '/estudios' });
  const [term, setTerm] = useState(search.q ?? '');
  const activeKind = search.kind ?? 'all';

  return (
    <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 py-10">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-6">
        <div>
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-ink">
            Estúdios e empresas
          </h1>
          <p className="text-sm text-ink-muted mt-1.5 tabular-nums">
            {data.total} registros no cache local (estúdios de animação e produtoras)
          </p>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void navigate({
              search: (p) => ({ ...p, q: term.trim() || undefined }),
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
              placeholder="Buscar estúdio..."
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
            { key: 'animation', label: 'Estúdios de animação' },
            { key: 'producer', label: 'Empresas / Produtoras' },
          ] as const
        ).map((opt) => (
          <button
            key={opt.key}
            type="button"
            onClick={() =>
              void navigate({ search: (p) => ({ ...p, kind: opt.key }) })
            }
            className={`px-3.5 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
              activeKind === opt.key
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
          title="Nenhum estúdio coletado ainda"
          description="Execute a coleta de catálogo ou o escopo dedicado de estúdios na Central."
          actionLabel="Abrir Central"
          actionTo="/admin"
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {data.items.map((studio) => (
            <div
              key={studio.id}
              className="p-4 bg-surface border border-hairline rounded-md flex flex-col justify-between gap-4"
            >
              <div>
                <h2 className="text-base font-semibold text-ink">{studio.name}</h2>
                <p className="text-xs text-ink-muted mt-1 font-mono tabular-nums">
                  {studio.isAnimationStudio ? 'Estúdio de animação' : 'Produtora / Empresa'} · ID{' '}
                  {studio.id} · {studio.mediaIds.length} obra(s)
                </p>
              </div>

              {studio.sampleAnimes.length > 0 && (
                <div className="flex items-center gap-2">
                  {studio.sampleAnimes.map((a) => (
                    <Link
                      key={a.id}
                      to="/anime/$id"
                      params={{ id: String(a.id) }}
                      title={a.title}
                      className="w-11 h-16 rounded overflow-hidden border border-hairline shrink-0 hover:border-accent transition-colors"
                    >
                      <SafeImage
                        src={a.coverLarge}
                        alt={a.title}
                        className="w-full h-full object-cover"
                      />
                    </Link>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
