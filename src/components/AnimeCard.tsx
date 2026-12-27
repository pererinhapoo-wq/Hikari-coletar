import { Link } from '@tanstack/react-router';
import { formatFormatPt, formatScore } from '../lib/format';
import type { PublicReadAnimeCard } from '../lib/types';
import { SafeImage } from './SafeImage';

interface AnimeCardProps {
  anime: PublicReadAnimeCard;
}

export function AnimeCard({ anime }: AnimeCardProps) {
  const metaParts: string[] = [];
  if (anime.format) metaParts.push(formatFormatPt(anime.format));
  if (anime.seasonYear) metaParts.push(String(anime.seasonYear));
  if (anime.averageScore !== null) metaParts.push(`Nota ${formatScore(anime.averageScore)}`);

  return (
    <Link
      to="/anime/$id"
      params={{ id: String(anime.id) }}
      className="group block focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-md"
    >
      <div className="relative aspect-[3/4] w-full overflow-hidden rounded-md bg-surface border border-hairline transition-colors duration-200 group-hover:border-ink-subtle/60">
        <SafeImage
          src={anime.coverLarge}
          alt={anime.title}
          fallbackLabel={anime.title}
          fallbackColor={anime.coverColor}
          className="h-full w-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.03]"
        />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-black/75 via-black/25 to-transparent" />
        {anime.nextEpisode !== null && (
          <span className="absolute bottom-2.5 left-2.5 text-xs font-mono tabular-nums text-white/95 drop-shadow">
            Ep. {anime.nextEpisode}
          </span>
        )}
        {anime.averageScore !== null && (
          <span className="absolute bottom-2.5 right-2.5 text-xs font-mono font-semibold tabular-nums text-white drop-shadow">
            {formatScore(anime.averageScore)}
          </span>
        )}
      </div>

      <div className="pt-2.5 space-y-1">
        <h3 className="font-sans text-[14px] font-semibold leading-snug text-ink line-clamp-2 group-hover:text-accent transition-colors duration-150">
          {anime.title}
        </h3>
        <p className="text-xs text-ink-muted tabular-nums truncate">
          {metaParts.join(' · ')}
        </p>
        {anime.genres.length > 0 && (
          <p className="text-xs text-ink-subtle truncate">
            {anime.genres.slice(0, 2).join(' · ')}
          </p>
        )}
      </div>
    </Link>
  );
}
