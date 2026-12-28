import { Link, createFileRoute } from '@tanstack/react-router';
import { ArrowRight, Calendar, Download, PlayCircle } from 'lucide-react';
import { AnimeCard } from '../components/AnimeCard';
import { EmptyState } from '../components/EmptyState';
import { SafeImage } from '../components/SafeImage';
import { AiringTimeText } from '../components/AiringTimeText';
import {
  formatFormatPt,
  formatScore,
  formatSeasonPt,
} from '../lib/format';
import { fetchPortalBootstrap } from '../lib/portal-fns';

export const Route = createFileRoute('/')({
  loader: () => fetchPortalBootstrap(),
  component: HomePage,
});

function HomePage() {
  const { hasData, snapshot } = Route.useLoaderData();

  if (!hasData) {
    return (
      <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 py-16 md:py-24">
        <div className="max-w-3xl mb-14 space-y-5">
          <p className="text-xs font-mono tracking-wide text-ink-muted">
            Portal independente · Kitsu API · Calendário Taizen
          </p>
          <h1 className="text-4xl sm:text-5xl lg:text-6xl font-bold tracking-tight leading-[1.06] text-ink">
            Catálogo completo de animes e central de exportação em um só lugar.
          </h1>
          <p className="text-base sm:text-lg text-ink-muted leading-relaxed max-w-2xl">
            Nenhum dado fictício é exibido aqui. Inicie a primeira coleta real diretamente na
            Central para popular catálogo, temporada atual, calendário, personagens, dubladores,
            estúdios e arquivos baixáveis em JSON, NDJSON e ZIP.
          </p>
        </div>

        <EmptyState
          title="O cache local ainda está vazio"
          description="Acesse a Central de Coleta para buscar os dados reais do Kitsu e o calendário do Taizen. Todo o portal passará a responder instantaneamente a partir do cache local."
          actionLabel="Iniciar primeira coleta"
          actionTo="/admin"
        />

        <div className="mt-16 pt-10 border-t border-hairline grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-8">
          <div>
            <p className="text-xs font-mono text-ink-subtle mb-2">01. Catálogo principal</p>
            <p className="text-sm text-ink-muted leading-relaxed">
              Títulos em múltiplos idiomas, sinopses, gêneros, tags, notas, status e IDs Kitsu/MAL.
            </p>
          </div>
          <div>
            <p className="text-xs font-mono text-ink-subtle mb-2">02. Entidades e relações</p>
            <p className="text-sm text-ink-muted leading-relaxed">
              Personagens, pessoas, dubladores, estúdios e produtoras com vínculos N:N preservados.
            </p>
          </div>
          <div>
            <p className="text-xs font-mono text-ink-subtle mb-2">03. Temporadas e agenda</p>
            <p className="text-sm text-ink-muted leading-relaxed">
              Animes da temporada, calendário semanal, episódios de hoje e links oficiais de streaming.
            </p>
          </div>
          <div>
            <p className="text-xs font-mono text-ink-subtle mb-2">04. Pacote para o Turso</p>
            <p className="text-sm text-ink-muted leading-relaxed">
              Downloads móveis em JSON, NDJSON streaming e ZIP organizado para os quatro bancos previstos.
            </p>
          </div>
        </div>
      </div>
    );
  }

  const lead = snapshot.featured[0] ?? snapshot.animeCards[0];
  const secondaryFeatured = snapshot.featured.slice(1, 5);

  return (
    <div className="pb-12">
      {/* Editorial Hero with Single Dominant Anchor */}
      {lead && (
        <section className="relative w-full border-b border-hairline overflow-hidden bg-surface">
          <div className="relative max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 py-12 md:py-16 lg:py-20">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-stretch">
              <div className="lg:col-span-7 flex flex-col justify-center space-y-5 z-10">
                <p className="text-xs font-mono text-ink-muted tabular-nums">
                  {[
                    lead.format ? formatFormatPt(lead.format) : null,
                    lead.season && lead.seasonYear
                      ? `${formatSeasonPt(lead.season)} ${lead.seasonYear}`
                      : lead.seasonYear
                        ? String(lead.seasonYear)
                        : null,
                    lead.mainStudio,
                    lead.averageScore !== null ? `Nota ${formatScore(lead.averageScore)}` : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>

                <h1 className="text-3xl sm:text-5xl lg:text-[52px] font-bold tracking-tight leading-[1.06] text-ink">
                  {lead.title}
                </h1>

                {lead.titleNative && (
                  <p className="text-sm text-ink-subtle">{lead.titleNative}</p>
                )}

                {lead.genres.length > 0 && (
                  <p className="text-sm text-ink-muted">
                    {lead.genres.slice(0, 4).join(' · ')}
                  </p>
                )}

                <div className="pt-2 flex flex-wrap items-center gap-3">
                  <Link
                    to="/anime/$id"
                    params={{ id: String(lead.id) }}
                    className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-accent hover:bg-accent-hover rounded-md transition-colors whitespace-nowrap"
                  >
                    Ver detalhes
                    <ArrowRight className="w-4 h-4" />
                  </Link>
                  <Link
                    to="/catalogo"
                    className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-ink bg-surface-elevated border border-hairline hover:border-ink-subtle rounded-md transition-colors whitespace-nowrap"
                  >
                    Explorar catálogo
                  </Link>
                </div>
              </div>

              <div className="lg:col-span-5 relative">
                <div className="relative aspect-[16/10] lg:aspect-auto lg:h-full min-h-[260px] w-full overflow-hidden rounded-lg border border-hairline bg-canvas">
                  <SafeImage
                    src={lead.kitsuBannerLarge ?? lead.coverLarge}
                    alt={lead.title}
                    aspect="banner"
                    loading="eager"
                    fallbackLabel={lead.title}
                    fallbackColor={lead.coverColor}
                    className="h-full w-full object-cover"
                  />
                  <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-canvas/60 via-transparent to-transparent" />
                </div>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Real Cache Summary Strip (full-width below hero) */}
      <section className="border-b border-hairline bg-canvas">
        <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 py-5 grid grid-cols-2 sm:grid-cols-4 gap-6">
          <div>
            <p className="text-xs text-ink-subtle">Animes catalogados</p>
            <p className="text-2xl font-mono font-semibold tabular-nums text-ink mt-0.5">
              {snapshot.totals.animes}
            </p>
          </div>
          <div>
            <p className="text-xs text-ink-subtle">Personagens e pessoas</p>
            <p className="text-2xl font-mono font-semibold tabular-nums text-ink mt-0.5">
              {snapshot.totals.personagens + snapshot.totals.pessoas}
            </p>
          </div>
          <div>
            <p className="text-xs text-ink-subtle">Estúdios e empresas</p>
            <p className="text-2xl font-mono font-semibold tabular-nums text-ink mt-0.5">
              {snapshot.totals.estudios}
            </p>
          </div>
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-xs text-ink-subtle">Agenda coletada</p>
              <p className="text-2xl font-mono font-semibold tabular-nums text-ink mt-0.5">
                {snapshot.totals.calendario}
              </p>
            </div>
            <Link
              to="/admin"
              className="hidden sm:inline-flex items-center gap-1.5 text-xs font-medium text-ink-muted hover:text-accent transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Exportar
            </Link>
          </div>
        </div>
      </section>

      <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 space-y-16 pt-12">
        {/* Today's Episodes */}
        <section>
          <div className="flex items-end justify-between gap-4 mb-6">
            <div>
              <h2 className="text-2xl font-bold tracking-tight text-ink">
                Episódios de hoje
              </h2>
              <p className="text-sm text-ink-muted mt-1">
                Transmissões agendadas para o dia atual segundo o calendário do Taizen.
              </p>
            </div>
            <Link
              to="/hoje"
              className="text-sm font-medium text-ink-muted hover:text-accent transition-colors inline-flex items-center gap-1 whitespace-nowrap"
            >
              Ver todos
              <ArrowRight className="w-4 h-4" />
            </Link>
          </div>

          {snapshot.todaySchedule.length > 0 ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {snapshot.todaySchedule.slice(0, 8).map((item) => {
                const inner = (
                  <>
                    <div className="w-12 h-16 rounded overflow-hidden shrink-0 bg-surface-elevated">
                      <SafeImage
                        src={item.coverLarge}
                        alt={item.titleEnglish || item.titleRomaji || 'Anime'}
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <div className="min-w-0 flex-1 space-y-1">
                      <p className="text-sm font-semibold text-ink line-clamp-1 group-hover:text-accent transition-colors">
                        {item.titleEnglish || item.titleRomaji}
                      </p>
                      <p className="text-xs font-mono tabular-nums text-ink-muted">
                        Ep. {item.episode} · <AiringTimeText airingAt={item.airingAt} />
                      </p>
                    </div>
                  </>
                );
                if (item.mediaId === null || item.mediaId === undefined) {
                  return (
                    <div
                      key={item.id}
                      className="flex items-center gap-3.5 p-3 rounded-md bg-surface border border-hairline"
                    >
                      {inner}
                    </div>
                  );
                }
                return (
                  <Link
                    key={item.id}
                    to="/anime/$id"
                    params={{ id: String(item.mediaId) }}
                    className="group flex items-center gap-3.5 p-3 rounded-md bg-surface border border-hairline hover:border-ink-subtle/60 transition-colors"
                  >
                    {inner}
                  </Link>
                );
              })}
            </div>
          ) : (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border border-hairline bg-surface rounded-md px-5 py-4 text-sm text-ink-muted">
              <span className="inline-flex items-center gap-2">
                <Calendar className="w-4 h-4 text-ink-subtle shrink-0" />
                Nenhum episódio de hoje coletado ainda no cache local.
              </span>
              <Link
                to="/calendario"
                className="text-xs font-semibold text-accent hover:underline whitespace-nowrap"
              >
                Abrir calendário
              </Link>
            </div>
          )}
        </section>

        {/* Secondary Featured Row */}
        {secondaryFeatured.length > 0 && (
          <section>
            <div className="flex items-end justify-between gap-4 mb-6">
              <h2 className="text-2xl font-bold tracking-tight text-ink">
                Em destaque no catálogo
              </h2>
              <Link
                to="/catalogo"
                className="text-sm font-medium text-ink-muted hover:text-accent transition-colors inline-flex items-center gap-1 whitespace-nowrap"
              >
                Ver catálogo
                <ArrowRight className="w-4 h-4" />
              </Link>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-5">
              {secondaryFeatured.map((anime) => (
                <AnimeCard key={anime.id} anime={anime} />
              ))}
            </div>
          </section>
        )}

        {/* Current Season */}
        {snapshot.currentSeason.items.length > 0 && (
          <section>
            <div className="flex items-end justify-between gap-4 mb-6">
              <div>
                <h2 className="text-2xl font-bold tracking-tight text-ink">
                  Temporada: {snapshot.currentSeason.labelPt}
                </h2>
                <p className="text-sm text-ink-muted mt-1">
                  Obras organizadas por ano e estação conforme o catálogo do Kitsu.
                </p>
              </div>
              <Link
                to="/temporada"
                className="text-sm font-medium text-ink-muted hover:text-accent transition-colors inline-flex items-center gap-1 whitespace-nowrap"
              >
                Explorar temporada
                <ArrowRight className="w-4 h-4" />
              </Link>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-5">
              {snapshot.currentSeason.items.slice(0, 12).map((anime) => (
                <AnimeCard key={anime.id} anime={anime} />
              ))}
            </div>
          </section>
        )}

        {/* Top Rated */}
        {snapshot.topRated.length > 0 && (
          <section>
            <div className="flex items-end justify-between gap-4 mb-6">
              <h2 className="text-2xl font-bold tracking-tight text-ink">
                Melhores avaliados
              </h2>
              <Link
                to="/catalogo"
                search={{ sort: 'score' }}
                className="text-sm font-medium text-ink-muted hover:text-accent transition-colors inline-flex items-center gap-1 whitespace-nowrap"
              >
                Ordenar por nota
                <ArrowRight className="w-4 h-4" />
              </Link>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-5">
              {snapshot.topRated.slice(0, 6).map((anime) => (
                <AnimeCard key={anime.id} anime={anime} />
              ))}
            </div>
          </section>
        )}

        {/* Genres Index */}
        {snapshot.genres.length > 0 && (
          <section className="pt-8 border-t border-hairline">
            <div className="flex items-end justify-between gap-4 mb-5">
              <h2 className="text-xl font-bold tracking-tight text-ink">
                Categorias e gêneros
              </h2>
              <Link
                to="/generos"
                className="text-sm font-medium text-ink-muted hover:text-accent transition-colors inline-flex items-center gap-1 whitespace-nowrap"
              >
                Ver todos
                <PlayCircle className="w-4 h-4" />
              </Link>
            </div>
            <div className="flex flex-wrap gap-x-6 gap-y-3 text-sm">
              {snapshot.genres.slice(0, 16).map((g) => (
                <Link
                  key={g.name}
                  to="/generos/$genre"
                  params={{ genre: g.name }}
                  className="text-ink-muted hover:text-ink transition-colors tabular-nums"
                >
                  {g.name} <span className="text-ink-subtle font-mono text-xs">({g.count})</span>
                </Link>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
