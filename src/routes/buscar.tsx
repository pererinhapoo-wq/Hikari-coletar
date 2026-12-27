import { useState } from 'react';
import { Link, createFileRoute, useNavigate } from '@tanstack/react-router';
import { Search } from 'lucide-react';
import { z } from 'zod';
import { AnimeCard } from '../components/AnimeCard';
import { SafeImage } from '../components/SafeImage';
import { fetchUnifiedSearch } from '../lib/portal-fns';

const SearchSchema = z.object({
  q: z.string().optional(),
});

export const Route = createFileRoute('/buscar')({
  validateSearch: (s) => SearchSchema.parse(s),
  loaderDeps: ({ search }) => search,
  loader: ({ deps }) => fetchUnifiedSearch({ data: { q: deps.q ?? '' } }),
  component: SearchPage,
});

function SearchPage() {
  const results = Route.useLoaderData();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: '/buscar' });
  const [term, setTerm] = useState(search.q ?? '');

  const totalHits =
    results.animes.length +
    results.characters.length +
    results.people.length +
    results.studios.length;

  return (
    <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-12">
      <div className="pb-8 border-b border-hairline">
        <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-ink mb-4">
          Pesquisa unificada
        </h1>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void navigate({ search: term.trim() ? { q: term.trim() } : {} });
          }}
          className="flex items-center gap-2 max-w-2xl"
        >
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-ink-subtle absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={term}
              onChange={(e) => setTerm(e.target.value)}
              placeholder="Buscar animes, personagens, dubladores ou estúdios..."
              className="w-full h-11 pl-10 pr-4 text-sm bg-surface border border-hairline rounded-md text-ink placeholder:text-ink-subtle focus:outline-none focus:border-accent"
            />
          </div>
          <button
            type="submit"
            className="h-11 px-5 text-sm font-semibold text-white bg-accent hover:bg-accent-hover rounded-md cursor-pointer"
          >
            Pesquisar
          </button>
        </form>
        {search.q && (
          <p className="text-xs font-mono text-ink-muted mt-3 tabular-nums">
            {totalHits} resultado(s) local para "{search.q}"
          </p>
        )}
      </div>

      {!search.q ? (
        <p className="text-sm text-ink-muted">
          Digite um termo acima para pesquisar instantaneamente no cache local sem disparar chamadas externas.
        </p>
      ) : totalHits === 0 ? (
        <p className="text-sm text-ink-muted">
          Nenhum registro encontrado no cache local para "{search.q}".
        </p>
      ) : (
        <div className="space-y-12">
          {results.animes.length > 0 && (
            <section>
              <h2 className="text-xl font-bold text-ink mb-5 pb-2 border-b border-hairline">
                Animes ({results.animes.length})
              </h2>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-5">
                {results.animes.map((a) => (
                  <AnimeCard key={a.id} anime={a} />
                ))}
              </div>
            </section>
          )}

          {results.characters.length > 0 && (
            <section>
              <h2 className="text-xl font-bold text-ink mb-5 pb-2 border-b border-hairline">
                Personagens ({results.characters.length})
              </h2>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
                {results.characters.map((c) => (
                  <Link
                    key={c.id}
                    to="/personagem/$id"
                    params={{ id: String(c.id) }}
                    className="group block"
                  >
                    <div className="aspect-[3/4] rounded overflow-hidden border border-hairline bg-surface">
                      <SafeImage
                        src={c.image.large ?? c.image.medium}
                        alt={c.name.full || 'Personagem'}
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <p className="text-sm font-medium text-ink mt-2 truncate group-hover:text-accent">
                      {c.name.full}
                    </p>
                  </Link>
                ))}
              </div>
            </section>
          )}

          {results.people.length > 0 && (
            <section>
              <h2 className="text-xl font-bold text-ink mb-5 pb-2 border-b border-hairline">
                Pessoas e dubladores ({results.people.length})
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {results.people.map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center gap-3 bg-surface border border-hairline rounded-md p-2.5"
                  >
                    <div className="w-12 h-14 shrink-0 rounded overflow-hidden bg-surface-elevated">
                      <SafeImage
                        src={p.image.large ?? p.image.medium}
                        alt={p.name.full || 'Pessoa'}
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-ink truncate">{p.name.full}</p>
                      <p className="text-xs text-ink-subtle truncate">
                        {p.isVoiceActor ? 'Dublador' : p.roles[0] ?? 'Equipe'}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {results.studios.length > 0 && (
            <section>
              <h2 className="text-xl font-bold text-ink mb-5 pb-2 border-b border-hairline">
                Estúdios e empresas ({results.studios.length})
              </h2>
              <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-ink-muted">
                {results.studios.map((s) => (
                  <span key={s.id}>
                    {s.name}{' '}
                    <span className="text-xs font-mono text-ink-subtle">
                      ({s.isAnimationStudio ? 'Estúdio' : 'Empresa'})
                    </span>
                  </span>
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
