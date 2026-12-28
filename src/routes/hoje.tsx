import { Link, createFileRoute } from '@tanstack/react-router';
import { ArrowRight } from 'lucide-react';
import { EmptyState } from '../components/EmptyState';
import { SafeImage } from '../components/SafeImage';
import { AiringTimeText } from '../components/AiringTimeText';
import { formatScore } from '../lib/format';
import { fetchCalendar } from '../lib/portal-fns';

export const Route = createFileRoute('/hoje')({
  loader: () => fetchCalendar(),
  component: TodayPage,
});

function TodayPage() {
  const { today } = Route.useLoaderData();

  return (
    <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 py-10">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-8 border-b border-hairline mb-8">
        <div>
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-ink">
            Episódios de hoje
          </h1>
          <p className="text-sm text-ink-muted mt-1.5 tabular-nums">
            {today.length} {today.length === 1 ? 'lançamento previsto' : 'lançamentos previstos'} para hoje
          </p>
        </div>
        <Link
          to="/calendario"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-ink-muted hover:text-accent whitespace-nowrap"
        >
          Ver semana completa
          <ArrowRight className="w-4 h-4" />
        </Link>
      </div>

      {today.length === 0 ? (
        <EmptyState
          title="Nenhum episódio agendado para hoje no cache"
          description="Atualize o escopo 'Calendário e hoje' na Central para puxar os horários mais recentes do Taizen."
          actionLabel="Atualizar agenda"
          actionTo="/admin"
        />
      ) : (
        <div className="divide-y divide-hairline border border-hairline rounded-lg bg-surface overflow-hidden">
          {today.map((entry) => {
            const inner = (
              <>
                <div className="w-20 font-mono text-xs font-semibold text-ink tabular-nums shrink-0">
                  <AiringTimeText airingAt={entry.airingAt} />
                </div>
                <div className="w-12 h-16 shrink-0 rounded overflow-hidden bg-canvas">
                  <SafeImage
                    src={entry.coverLarge}
                    alt={entry.titleEnglish || entry.titleRomaji || 'Anime'}
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-base font-semibold text-ink truncate group-hover:text-accent transition-colors">
                    {entry.titleEnglish || entry.titleRomaji}
                  </p>
                  <p className="text-xs text-ink-muted mt-0.5 tabular-nums">
                    Episódio {entry.episode} · <AiringTimeText airingAt={entry.airingAt} showCountdown />
                    {entry.averageScore !== null ? ` · Nota ${formatScore(entry.averageScore)}` : ''}
                  </p>
                </div>
                {entry.mediaId !== null && entry.mediaId !== undefined && (
                  <ArrowRight className="w-4 h-4 text-ink-subtle group-hover:text-accent shrink-0" />
                )}
              </>
            );
            if (entry.mediaId === null || entry.mediaId === undefined) {
              return (
                <div key={entry.id} className="flex items-center gap-4 p-4">
                  {inner}
                </div>
              );
            }
            return (
              <Link
                key={entry.id}
                to="/anime/$id"
                params={{ id: String(entry.mediaId) }}
                className="group flex items-center gap-4 p-4 hover:bg-surface-elevated transition-colors"
              >
                {inner}
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
