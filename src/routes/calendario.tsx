import { Link, createFileRoute } from '@tanstack/react-router';
import { ArrowRight } from 'lucide-react';
import { EmptyState } from '../components/EmptyState';
import { SafeImage } from '../components/SafeImage';
import { AiringTimeText } from '../components/AiringTimeText';
import {
  formatDayHeadingFromUnix,
  formatFormatPt,
} from '../lib/format';
import { fetchCalendar } from '../lib/portal-fns';
import type { CalendarScheduleRecord } from '../lib/types';

export const Route = createFileRoute('/calendario')({
  loader: () => fetchCalendar(),
  component: CalendarPage,
});

function CalendarPage() {
  const { all } = Route.useLoaderData();

  const grouped = new Map<string, CalendarScheduleRecord[]>();
  for (const item of all) {
    const dayKey = formatDayHeadingFromUnix(item.airingAt);
    const list = grouped.get(dayKey) ?? [];
    list.push(item);
    grouped.set(dayKey, list);
  }

  return (
    <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 py-10">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-8 border-b border-hairline mb-10">
        <div>
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-ink">
            Calendário de lançamentos
          </h1>
          <p className="text-sm text-ink-muted mt-1.5 tabular-nums">
            {all.length} episódios agendados no cache local (fonte: Taizen)
          </p>
        </div>
        <Link
          to="/hoje"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-accent hover:underline whitespace-nowrap"
        >
          Ver apenas hoje
          <ArrowRight className="w-4 h-4" />
        </Link>
      </div>

      {all.length === 0 ? (
        <EmptyState
          title="Calendário ainda vazio"
          description="Execute a coleta de 'Calendário e hoje' na Central para importar a grade real do Taizen."
          actionLabel="Coletar calendário"
          actionTo="/admin"
        />
      ) : (
        <div className="space-y-12">
          {Array.from(grouped.entries()).map(([dayLabel, entries]) => (
            <section key={dayLabel}>
              <div className="flex items-baseline justify-between pb-3 mb-4 border-b border-hairline">
                <h2 className="text-xl font-semibold text-ink capitalize">
                  {dayLabel}
                </h2>
                <span className="text-xs font-mono text-ink-subtle tabular-nums">
                  {entries.length} episódio(s)
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {entries.map((entry) => {
                  const inner = (
                    <>
                      <div className="w-12 h-16 shrink-0 rounded overflow-hidden bg-surface-elevated">
                        <SafeImage
                          src={entry.coverLarge}
                          alt={entry.titleEnglish || entry.titleRomaji || 'Anime'}
                          className="w-full h-full object-cover"
                        />
                      </div>
                      <div className="min-w-0 flex-1 space-y-1">
                        <p className="text-sm font-semibold text-ink line-clamp-1 group-hover:text-accent transition-colors">
                          {entry.titleEnglish || entry.titleRomaji || (entry.mediaId ? `ID #${entry.mediaId}` : 'Anime sem vínculo Kitsu')}
                        </p>
                        <p className="text-xs font-mono text-ink-muted tabular-nums">
                          Ep. {entry.episode} · <AiringTimeText airingAt={entry.airingAt} showCountdown />
                        </p>
                        <p className="text-[11px] text-ink-subtle truncate">
                          {[entry.format ? formatFormatPt(entry.format) : null, ...entry.genres.slice(0, 2)]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      </div>
                    </>
                  );
                  if (entry.mediaId === null || entry.mediaId === undefined) {
                    return (
                      <div
                        key={entry.id}
                        className="flex items-center gap-3.5 p-3 bg-surface border border-hairline rounded-md"
                      >
                        {inner}
                      </div>
                    );
                  }
                  return (
                    <Link
                      key={entry.id}
                      to="/anime/$id"
                      params={{ id: String(entry.mediaId) }}
                      className="group flex items-center gap-3.5 p-3 bg-surface border border-hairline rounded-md hover:border-ink-subtle/60 transition-colors"
                    >
                      {inner}
                    </Link>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
