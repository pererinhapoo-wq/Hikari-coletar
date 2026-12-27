import { Link, createFileRoute } from '@tanstack/react-router';
import { ArrowLeft } from 'lucide-react';
import { AnimeCard } from '../../components/AnimeCard';
import { EmptyState } from '../../components/EmptyState';
import { fetchCatalog } from '../../lib/portal-fns';

export const Route = createFileRoute('/generos/$genre')({
  loader: ({ params }) =>
    fetchCatalog({
      data: { genre: decodeURIComponent(params.genre), perPage: 48 },
    }),
  component: GenreDetailPage,
});

function GenreDetailPage() {
  const { genre } = Route.useParams();
  const decoded = decodeURIComponent(genre);
  const data = Route.useLoaderData();

  return (
    <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 py-10">
      <div className="pb-8 border-b border-hairline mb-8">
        <Link
          to="/generos"
          className="inline-flex items-center gap-1.5 text-xs text-ink-muted hover:text-ink mb-3"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Todos os gêneros
        </Link>
        <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-ink">
          {decoded}
        </h1>
        <p className="text-sm text-ink-muted mt-1.5 tabular-nums">
          {data.total} {data.total === 1 ? 'anime encontrado' : 'animes encontrados'}
        </p>
      </div>

      {data.items.length === 0 ? (
        <EmptyState
          title="Nenhum anime neste gênero"
          description="Colete mais páginas na Central para ampliar o acervo deste gênero."
          actionLabel="Abrir Central"
          actionTo="/admin"
        />
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-x-5 gap-y-8">
          {data.items.map((anime) => (
            <AnimeCard key={anime.id} anime={anime} />
          ))}
        </div>
      )}
    </div>
  );
}
