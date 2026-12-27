import { Link, createFileRoute } from '@tanstack/react-router';
import { ArrowLeft, Calendar, ExternalLink, Tv } from 'lucide-react';
import { EmptyState } from '../../components/EmptyState';
import { SafeImage } from '../../components/SafeImage';
import { AiringTimeText } from '../../components/AiringTimeText';
import {
  formatDateTimeFromUnix,
  formatFormatPt,
  formatFuzzyDate,
  formatIntPt,
  formatRelationTypePt,
  formatScore,
  formatSeasonPt,
  formatStatusPt,
  getDisplayTitle,
} from '../../lib/format';
import { fetchAnimeDetail } from '../../lib/portal-fns';

export const Route = createFileRoute('/anime/$id')({
  loader: ({ params }) => {
    const id = Number(params.id);
    if (!Number.isInteger(id) || id <= 0) return null;
    return fetchAnimeDetail({ data: { id } });
  },
  component: AnimeDetailPage,
});

function AnimeDetailPage() {
  const detail = Route.useLoaderData();

  if (!detail) {
    return (
      <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 py-16">
        <EmptyState
          title="Anime não encontrado no cache local"
          description="Este título ainda não foi coletado pela Central. Execute uma coleta do catálogo ou temporada para carregar seus detalhes reais."
          actionLabel="Ir para a Central"
          actionTo="/admin"
        />
      </div>
    );
  }

  const { anime, studios, characters, staff, episodes, schedules } = detail;
  const title = getDisplayTitle(anime.title);
  // Strictly Kitsu coverImage for detail page banner; never substitutes another API's catalog banner
  const kitsuBanner = anime.kitsuBanner?.original ?? anime.kitsuBanner?.large ?? null;
  const poster =
    anime.coverImage.extraLarge ?? anime.coverImage.large ?? anime.coverImage.medium;

  const animationStudios = studios.filter((s) => s.isAnimationStudio);
  const producers = studios.filter((s) => !s.isAnimationStudio);

  return (
    <div className="pb-16">
      {/* Kitsu Banner Hero (exclusive use of Kitsu coverImage) */}
      <div className="relative w-full h-[220px] sm:h-[300px] lg:h-[360px] bg-surface border-b border-hairline overflow-hidden">
        {kitsuBanner ? (
          <SafeImage
            src={kitsuBanner}
            alt={`Banner de ${title}`}
            aspect="banner"
            loading="eager"
            fallbackLabel={title}
            fallbackColor={anime.coverImage.color}
            className="w-full h-full object-cover object-center"
          />
        ) : (
          <div
            className="w-full h-full flex items-end justify-end p-6"
            style={{
              backgroundImage: `linear-gradient(135deg, ${
                anime.coverImage.color || '#242936'
              }38 0%, #14171e 55%, #0c0e12 100%)`,
            }}
          >
            <p className="text-xs font-mono text-ink-subtle">
              Banner Kitsu ainda não coletado ou indisponível para este título
            </p>
          </div>
        )}
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-canvas via-canvas/45 to-black/20" />
      </div>

      {/* Main Content Container */}
      <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8">
        <div className="-mt-20 sm:-mt-28 relative z-10 flex flex-col md:flex-row gap-8">
          {/* Poster Column */}
          <div className="w-40 sm:w-52 lg:w-60 shrink-0">
            <div className="aspect-[3/4] rounded-lg overflow-hidden border border-hairline bg-surface shadow-2xl">
              <SafeImage
                src={poster}
                alt={title}
                loading="eager"
                fallbackLabel={title}
                fallbackColor={anime.coverImage.color}
                className="w-full h-full object-cover"
              />
            </div>

            <div className="mt-5 space-y-2 text-xs font-mono text-ink-muted tabular-nums">
              <div className="flex justify-between py-1.5 border-b border-hairline">
                <span>AniList ID</span>
                <span className="text-ink">{anime.id}</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-hairline">
                <span>MAL ID</span>
                <span className="text-ink">{anime.idMal ?? '—'}</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-hairline">
                <span>Kitsu Banner</span>
                <span className="text-ink">
                  {kitsuBanner ? `ID ${anime.kitsuBanner?.kitsuId ?? 'ok'}` : 'Pendente'}
                </span>
              </div>
            </div>
          </div>

          {/* Info Column */}
          <div className="flex-1 min-w-0 pt-2 md:pt-28 space-y-6">
            <div>
              <Link
                to="/catalogo"
                className="inline-flex items-center gap-1.5 text-xs text-ink-muted hover:text-ink mb-3"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Voltar ao catálogo
              </Link>

              <h1 className="text-3xl sm:text-4xl lg:text-5xl font-bold tracking-tight text-ink">
                {title}
              </h1>

              <p className="text-sm text-ink-muted mt-2 space-x-2">
                {anime.title.romaji && anime.title.romaji !== title && (
                  <span>{anime.title.romaji}</span>
                )}
                {anime.title.native && (
                  <span className="text-ink-subtle">{anime.title.native}</span>
                )}
              </p>

              <p className="text-sm text-ink-muted mt-3 tabular-nums">
                {[
                  anime.format ? formatFormatPt(anime.format) : null,
                  anime.status ? formatStatusPt(anime.status) : null,
                  anime.season && anime.seasonYear
                    ? `${formatSeasonPt(anime.season)} ${anime.seasonYear}`
                    : null,
                  anime.episodes ? `${anime.episodes} episódios` : null,
                  anime.averageScore !== null ? `Nota ${formatScore(anime.averageScore)}` : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            </div>

            {anime.nextAiringEpisode && (
              <div className="inline-flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 rounded-md bg-surface border border-hairline text-sm">
                <Calendar className="w-4 h-4 text-accent shrink-0" />
                <span className="font-semibold text-ink tabular-nums">
                  Próximo episódio: Ep. {anime.nextAiringEpisode.episode}
                </span>
                <span className="text-ink-muted font-mono text-xs tabular-nums">
                  <AiringTimeText airingAt={anime.nextAiringEpisode.airingAt} showCountdown />
                </span>
              </div>
            )}

            {/* Synopsis */}
            <div className="max-w-3xl">
              <h2 className="text-lg font-semibold text-ink mb-2">Sinopse</h2>
              {anime.descriptionPlain ? (
                <p className="text-[15px] text-ink-muted leading-relaxed whitespace-pre-line">
                  {anime.descriptionPlain}
                </p>
              ) : (
                <p className="text-sm text-ink-subtle">
                  Sinopse não disponibilizada pelo AniList para este título.
                </p>
              )}
            </div>

            {/* Genres & Tags as clean unboxed typography */}
            {(anime.genres.length > 0 || anime.tags.length > 0) && (
              <div className="space-y-2">
                {anime.genres.length > 0 && (
                  <p className="text-sm text-ink-muted">
                    <span className="text-ink font-medium mr-2">Gêneros:</span>
                    {anime.genres.map((g, i) => (
                      <span key={g}>
                        {i > 0 && <span className="mx-1.5 text-ink-subtle">·</span>}
                        <Link
                          to="/generos/$genre"
                          params={{ genre: g }}
                          className="hover:text-accent transition-colors"
                        >
                          {g}
                        </Link>
                      </span>
                    ))}
                  </p>
                )}
                {anime.tags.length > 0 && (
                  <p className="text-xs text-ink-subtle leading-relaxed">
                    <span className="text-ink-muted font-medium mr-2">Tags:</span>
                    {anime.tags
                      .filter((t) => !t.isMediaSpoiler)
                      .slice(0, 14)
                      .map((t) => t.name)
                      .join(' · ')}
                  </p>
                )}
              </div>
            )}

            {/* Structured Accession-style Metadata Grid */}
            <dl className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-x-6 gap-y-4 pt-4 border-t border-hairline text-sm">
              <div>
                <dt className="text-xs text-ink-subtle">Início</dt>
                <dd className="text-ink font-mono text-xs mt-1 tabular-nums">
                  {formatFuzzyDate(anime.startDate)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-ink-subtle">Término</dt>
                <dd className="text-ink font-mono text-xs mt-1 tabular-nums">
                  {formatFuzzyDate(anime.endDate)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-ink-subtle">Duração</dt>
                <dd className="text-ink font-mono text-xs mt-1 tabular-nums">
                  {anime.duration ? `${anime.duration} min` : '—'}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-ink-subtle">Origem</dt>
                <dd className="text-ink text-xs mt-1">
                  {anime.sourceMaterial ? anime.sourceMaterial.replace(/_/g, ' ') : '—'}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-ink-subtle">Popularidade</dt>
                <dd className="text-ink font-mono text-xs mt-1 tabular-nums">
                  {formatIntPt(anime.popularity)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-ink-subtle">Favoritos</dt>
                <dd className="text-ink font-mono text-xs mt-1 tabular-nums">
                  {formatIntPt(anime.favourites)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-ink-subtle">Estúdios</dt>
                <dd className="text-ink text-xs mt-1">
                  {animationStudios.length > 0
                    ? animationStudios.map((s) => s.name).join(', ')
                    : '—'}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-ink-subtle">Empresas / Produtoras</dt>
                <dd className="text-ink text-xs mt-1">
                  {producers.length > 0 ? producers.map((s) => s.name).join(', ') : '—'}
                </dd>
              </div>
            </dl>
          </div>
        </div>

        {/* Lower Detail Sections */}
        <div className="mt-14 space-y-14">
          {/* Characters & Voice Actors */}
          <section>
            <div className="flex items-end justify-between mb-6 pb-3 border-b border-hairline">
              <h2 className="text-2xl font-bold text-ink">
                Personagens e dubladores
              </h2>
              <span className="text-xs font-mono text-ink-subtle tabular-nums">
                {characters.length} registrados
              </span>
            </div>

            {characters.length === 0 ? (
              <p className="text-sm text-ink-muted">
                Os personagens e dubladores deste título ainda não foram coletados. Use o escopo{' '}
                <Link to="/admin" className="text-accent hover:underline">
                  Personagens, dubladores e staff
                </Link>{' '}
                na Central.
              </p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {characters.map(({ character, role, voiceActors }) => {
                  const va = voiceActors[0];
                  return (
                    <div
                      key={character.id}
                      className="flex items-stretch justify-between gap-3 bg-surface border border-hairline rounded-md overflow-hidden"
                    >
                      <Link
                        to="/personagem/$id"
                        params={{ id: String(character.id) }}
                        className="flex items-center gap-3 flex-1 min-w-0 hover:bg-surface-elevated transition-colors"
                      >
                        <div className="w-16 h-20 shrink-0 bg-surface-elevated">
                          <SafeImage
                            src={character.image.large ?? character.image.medium}
                            alt={character.name.full || 'Personagem'}
                            className="w-full h-full object-cover"
                          />
                        </div>
                        <div className="min-w-0 py-2 pr-1">
                          <p className="text-sm font-semibold text-ink truncate">
                            {character.name.full}
                          </p>
                          <p className="text-xs text-ink-subtle mt-0.5">
                            {role === 'MAIN' ? 'Principal' : role === 'SUPPORTING' ? 'Coadjuvante' : role ?? 'Personagem'}
                          </p>
                        </div>
                      </Link>

                      {va && (
                        <div className="flex items-center gap-2.5 text-right shrink-0 pl-2">
                          <div className="py-2 min-w-0 max-w-[110px]">
                            <p className="text-xs font-medium text-ink truncate">
                              {va.nameFull}
                            </p>
                            <p className="text-[11px] text-ink-subtle mt-0.5">
                              {va.language ?? 'VA'}
                            </p>
                          </div>
                          <div className="w-14 h-20 shrink-0 bg-surface-elevated">
                            <SafeImage
                              src={va.imageLarge}
                              alt={va.nameFull || 'Dublador'}
                              className="w-full h-full object-cover"
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Staff */}
          {staff.length > 0 && (
            <section>
              <div className="flex items-end justify-between mb-6 pb-3 border-b border-hairline">
                <h2 className="text-2xl font-bold text-ink">Equipe técnica</h2>
                <span className="text-xs font-mono text-ink-subtle tabular-nums">
                  {staff.length} profissionais
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {staff.slice(0, 16).map(({ person, role }) => (
                  <div
                    key={`${person.id}-${role}`}
                    className="flex items-center gap-3 bg-surface border border-hairline rounded-md overflow-hidden"
                  >
                    <div className="w-14 h-16 shrink-0 bg-surface-elevated">
                      <SafeImage
                        src={person.image.large ?? person.image.medium}
                        alt={person.name.full || 'Staff'}
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <div className="min-w-0 pr-3 py-2">
                      <p className="text-sm font-medium text-ink truncate">
                        {person.name.full}
                      </p>
                      <p className="text-xs text-ink-subtle truncate mt-0.5">
                        {role ?? 'Equipe'}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Streaming Episodes & Schedules */}
          {((episodes?.streamingEpisodes?.length ?? 0) > 0 || schedules.length > 0) && (
            <section>
              <div className="flex items-end justify-between mb-6 pb-3 border-b border-hairline">
                <h2 className="text-2xl font-bold text-ink">
                  Episódios e agenda disponíveis
                </h2>
                <span className="text-xs font-mono text-ink-subtle">
                  Fonte: AniList streamingEpisodes / airingSchedules
                </span>
              </div>

              {schedules.length > 0 && (
                <div className="mb-6 flex flex-wrap gap-x-6 gap-y-2 text-xs font-mono text-ink-muted tabular-nums">
                  {schedules.slice(0, 8).map((s) => (
                    <span key={s.id}>
                      Ep. {s.episode}: {formatDateTimeFromUnix(s.airingAt, 'UTC')}
                    </span>
                  ))}
                </div>
              )}

              {episodes && episodes.streamingEpisodes.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  {episodes.streamingEpisodes.slice(0, 12).map((ep: any, idx: number) => (
                    <a
                      key={`${ep.url ?? ep.title ?? idx}`}
                      href={ep.url ?? '#'}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="group block bg-surface border border-hairline rounded-md overflow-hidden hover:border-ink-subtle/60 transition-colors"
                    >
                      <div className="aspect-video bg-surface-elevated overflow-hidden">
                        <SafeImage
                          src={ep.thumbnail}
                          alt={ep.title ?? `Episódio ${idx + 1}`}
                          aspect="banner"
                          className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-200"
                        />
                      </div>
                      <div className="p-3 space-y-1">
                        <p className="text-xs font-medium text-ink line-clamp-2 group-hover:text-accent transition-colors">
                          {ep.title ?? `Episódio ${idx + 1}`}
                        </p>
                        <p className="text-[11px] text-ink-subtle inline-flex items-center gap-1">
                          <Tv className="w-3 h-3" />
                          {ep.site ?? 'Link oficial'}
                        </p>
                      </div>
                    </a>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* Related Animes / Seasons */}
          {anime.relations.length > 0 && (
            <section>
              <h2 className="text-2xl font-bold text-ink mb-6 pb-3 border-b border-hairline">
                Temporadas e obras relacionadas
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {anime.relations.map((rel) => (
                  <Link
                    key={`${rel.relationType}-${rel.targetId}`}
                    to="/anime/$id"
                    params={{ id: String(rel.targetId) }}
                    className="group flex items-center gap-3 p-2.5 bg-surface border border-hairline rounded-md hover:border-ink-subtle/60 transition-colors"
                  >
                    <div className="w-12 h-16 shrink-0 rounded overflow-hidden bg-surface-elevated">
                      <SafeImage
                        src={rel.targetCoverLarge}
                        alt={rel.targetTitleEnglish || rel.targetTitleRomaji || 'Anime'}
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <div className="min-w-0">
                      <p className="text-[11px] text-ink-subtle">
                        {formatRelationTypePt(rel.relationType)}
                      </p>
                      <p className="text-sm font-medium text-ink line-clamp-2 group-hover:text-accent transition-colors">
                        {rel.targetTitleEnglish || rel.targetTitleRomaji || `ID #${rel.targetId}`}
                      </p>
                    </div>
                  </Link>
                ))}
              </div>
            </section>
          )}

          {/* External Official Links */}
          {anime.externalLinks.length > 0 && (
            <section className="pt-4 border-t border-hairline">
              <h2 className="text-sm font-semibold text-ink mb-3">Links oficiais disponíveis</h2>
              <div className="flex flex-wrap gap-x-5 gap-y-2 text-xs text-ink-muted">
                {anime.externalLinks
                  .filter((l) => l.url && /^https?:\/\//i.test(l.url))
                  .slice(0, 12)
                  .map((l) => (
                    <a
                      key={l.id}
                      href={l.url!}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 hover:text-accent transition-colors"
                    >
                      {l.site}
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  ))}
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
