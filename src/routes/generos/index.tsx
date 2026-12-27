import { Link, createFileRoute } from '@tanstack/react-router';
import { EmptyState } from '../../components/EmptyState';
import { EntitiesNav } from '../../components/EntitiesNav';
import { fetchGenresIndex } from '../../lib/portal-fns';

export const Route = createFileRoute('/generos/')({
  loader: () => fetchGenresIndex(),
  component: GenresIndexPage,
});

function GenresIndexPage() {
  const genres = Route.useLoaderData();

  return (
    <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 py-10">
      <div className="pb-6">
        <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-ink">
          Categorias e gêneros
        </h1>
        <p className="text-sm text-ink-muted mt-1.5 tabular-nums">
          {genres.length} gêneros derivados dos animes coletados
        </p>
      </div>

      <EntitiesNav />

      {genres.length === 0 ? (
        <EmptyState
          title="Nenhum gênero disponível ainda"
          description="Colete animes do catálogo ou temporada para indexar automaticamente todos os gêneros."
          actionLabel="Abrir Central"
          actionTo="/admin"
        />
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 border-t border-l border-hairline">
          {genres.map((g) => (
            <Link
              key={g.name}
              to="/generos/$genre"
              params={{ genre: g.name }}
              className="group flex items-center justify-between px-5 py-4 border-r border-b border-hairline bg-surface hover:bg-surface-elevated transition-colors"
            >
              <span className="text-sm font-medium text-ink group-hover:text-accent transition-colors">
                {g.name}
              </span>
              <span className="text-xs font-mono text-ink-subtle tabular-nums">
                {g.count}
              </span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
