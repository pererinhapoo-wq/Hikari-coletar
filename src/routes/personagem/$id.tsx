import { Link, createFileRoute } from '@tanstack/react-router';
import { ArrowLeft } from 'lucide-react';
import { AnimeCard } from '../../components/AnimeCard';
import { EmptyState } from '../../components/EmptyState';
import { SafeImage } from '../../components/SafeImage';
import { formatFuzzyDate } from '../../lib/format';
import { fetchCharacterDetail } from '../../lib/portal-fns';

export const Route = createFileRoute('/personagem/$id')({
  loader: ({ params }) => {
    const id = Number(params.id);
    if (!Number.isInteger(id) || id <= 0) return null;
    return fetchCharacterDetail({ data: { id } });
  },
  component: CharacterDetailPage,
});

function CharacterDetailPage() {
  const detail = Route.useLoaderData();
  if (!detail) {
    return (
      <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 py-16">
        <EmptyState
          title="Personagem não encontrado"
          description="Este personagem não consta no cache local atual."
          actionLabel="Ver personagens"
          actionTo="/catalogo"
        />
      </div>
    );
  }

  const { character, animes, voiceActors } = detail;

  return (
    <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-14">
      <div className="flex flex-col md:flex-row gap-8">
        <div className="w-48 sm:w-56 shrink-0">
          <div className="aspect-[3/4] rounded-lg overflow-hidden border border-hairline bg-surface">
            <SafeImage
              src={character.image.large ?? character.image.medium}
              alt={character.name.full || 'Personagem'}
              loading="eager"
              className="w-full h-full object-cover"
            />
          </div>
          <div className="mt-4 text-xs font-mono text-ink-muted flex justify-between py-2 border-b border-hairline tabular-nums">
            <span>AniList ID</span>
            <span className="text-ink">{character.id}</span>
          </div>
        </div>

        <div className="flex-1 space-y-6">
          <div>
            <Link
              to="/personagens"
              className="inline-flex items-center gap-1.5 text-xs text-ink-muted hover:text-ink mb-3"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Voltar para personagens
            </Link>
            <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-ink">
              {character.name.full || 'Sem nome'}
            </h1>
            {character.name.native && (
              <p className="text-sm text-ink-subtle mt-1">{character.name.native}</p>
            )}
          </div>

          <dl className="grid grid-cols-2 sm:grid-cols-4 gap-4 py-4 border-y border-hairline text-sm">
            <div>
              <dt className="text-xs text-ink-subtle">Idade</dt>
              <dd className="text-ink mt-1">{character.age ?? '—'}</dd>
            </div>
            <div>
              <dt className="text-xs text-ink-subtle">Gênero</dt>
              <dd className="text-ink mt-1">{character.gender ?? '—'}</dd>
            </div>
            <div>
              <dt className="text-xs text-ink-subtle">Aniversário</dt>
              <dd className="text-ink font-mono text-xs mt-1 tabular-nums">
                {formatFuzzyDate(character.dateOfBirth)}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-ink-subtle">Tipo sanguíneo</dt>
              <dd className="text-ink mt-1">{character.bloodType ?? '—'}</dd>
            </div>
          </dl>

          <div className="max-w-3xl">
            <h2 className="text-lg font-semibold text-ink mb-2">Descrição</h2>
            <p className="text-sm text-ink-muted leading-relaxed whitespace-pre-line">
              {character.descriptionPlain ??
                'Biografia não disponibilizada pelo AniList para este personagem.'}
            </p>
          </div>
        </div>
      </div>

      {voiceActors.length > 0 && (
        <section>
          <h2 className="text-2xl font-bold text-ink mb-6 pb-3 border-b border-hairline">
            Dubladores registrados
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {voiceActors.map((va) => (
              <div
                key={`${va.id}-${va.animeTitle}`}
                className="flex items-center gap-3 bg-surface border border-hairline rounded-md overflow-hidden"
              >
                <div className="w-14 h-16 shrink-0 bg-surface-elevated">
                  <SafeImage
                    src={va.imageLarge ?? va.imageMedium}
                    alt={va.nameFull || 'Dublador'}
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="min-w-0 py-2 pr-3">
                  <p className="text-sm font-semibold text-ink truncate">{va.nameFull}</p>
                  <p className="text-xs text-ink-subtle truncate">
                    {va.languageV2 ?? 'VA'}
                    {va.animeTitle ? ` · ${va.animeTitle}` : ''}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {animes.length > 0 && (
        <section>
          <h2 className="text-2xl font-bold text-ink mb-6 pb-3 border-b border-hairline">
            Aparece em
          </h2>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-5">
            {animes.map((a) => (
              <AnimeCard key={a.id} anime={a} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
