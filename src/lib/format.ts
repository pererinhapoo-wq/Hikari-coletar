import type { FuzzyDate, MediaFormat, MediaSeason, MediaStatus } from './types';

export function getDisplayTitle(title: {
  romaji?: string | null;
  english?: string | null;
  native?: string | null;
  userPreferred?: string | null;
}): string {
  return (
    title.english ||
    title.romaji ||
    title.userPreferred ||
    title.native ||
    'Sem título'
  );
}

export function stripHtmlToPlain(input: string | null | undefined): string | null {
  if (!input) return null;
  const cleaned = input
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&apos;/g, "'")
    .replace(/&mdash;/g, '—')
    .replace(/&ndash;/g, '–')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return cleaned.length > 0 ? cleaned : null;
}

export function formatSeasonPt(season: MediaSeason | null | undefined): string {
  switch (season) {
    case 'WINTER':
      return 'Inverno';
    case 'SPRING':
      return 'Primavera';
    case 'SUMMER':
      return 'Verão';
    case 'FALL':
      return 'Outono';
    default:
      return 'Não definida';
  }
}

export function formatStatusPt(status: MediaStatus | null | undefined): string {
  switch (status) {
    case 'FINISHED':
      return 'Finalizado';
    case 'RELEASING':
      return 'Em exibição';
    case 'NOT_YET_RELEASED':
      return 'Estreia em breve';
    case 'CANCELLED':
      return 'Cancelado';
    case 'HIATUS':
      return 'Em hiato';
    default:
      return 'Desconhecido';
  }
}

export function formatFormatPt(format: MediaFormat | null | undefined): string {
  switch (format) {
    case 'TV':
      return 'Série TV';
    case 'TV_SHORT':
      return 'TV Curto';
    case 'MOVIE':
      return 'Filme';
    case 'SPECIAL':
      return 'Especial';
    case 'OVA':
      return 'OVA';
    case 'ONA':
      return 'ONA';
    case 'MUSIC':
      return 'Música';
    default:
      return 'Anime';
  }
}

export function formatRelationTypePt(rel: string | null | undefined): string {
  switch (rel) {
    case 'PREQUEL':
      return 'Temporada anterior';
    case 'SEQUEL':
      return 'Continuação';
    case 'SIDE_STORY':
      return 'História paralela';
    case 'PARENT':
      return 'Obra principal';
    case 'SPIN_OFF':
      return 'Spin-off';
    case 'SUMMARY':
      return 'Resumo';
    case 'ALTERNATIVE':
      return 'Versão alternativa';
    case 'ADAPTATION':
      return 'Adaptação';
    case 'CHARACTER':
      return 'Personagens em comum';
    default:
      return rel ? rel.replace(/_/g, ' ') : 'Relacionado';
  }
}

export function formatFuzzyDate(date: FuzzyDate | null | undefined): string {
  if (!date || (!date.year && !date.month && !date.day)) return 'Não informado';
  const parts: string[] = [];
  if (date.day) parts.push(String(date.day).padStart(2, '0'));
  if (date.month) parts.push(String(date.month).padStart(2, '0'));
  if (date.year) parts.push(String(date.year));
  return parts.join('/');
}

export function formatScore(score: number | null | undefined): string {
  if (score === null || score === undefined) return '—';
  return (score / 10).toFixed(1);
}

export function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatIntPt(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const sign = value < 0 ? '-' : '';
  const digits = String(Math.trunc(Math.abs(value)));
  return `${sign}${digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
}

export function formatAiringCountdown(
  airingAtSec: number,
  nowSec?: number,
): string {
  if (nowSec === undefined) {
    return formatDateTimeFromUnix(airingAtSec);
  }
  const diff = airingAtSec - nowSec;
  if (diff <= 0) return 'Já exibido';
  const days = Math.floor(diff / 86400);
  const hours = Math.floor((diff % 86400) / 3600);
  const mins = Math.floor((diff % 3600) / 60);
  if (days > 0) return `em ${days}d ${hours}h`;
  if (hours > 0) return `em ${hours}h ${mins}m`;
  return `em ${mins}m`;
}

export function formatTimeFromUnix(airingAtSec: number, timeZone: 'UTC' | 'local' = 'UTC'): string {
  const d = new Date(airingAtSec * 1000);
  if (timeZone === 'UTC') {
    const hh = String(d.getUTCHours()).padStart(2, '0');
    const mm = String(d.getUTCMinutes()).padStart(2, '0');
    return `${hh}:${mm} UTC`;
  }
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function formatDateTimeFromUnix(airingAtSec: number, timeZone: 'UTC' | 'local' = 'UTC'): string {
  const d = new Date(airingAtSec * 1000);
  const dd = String(timeZone === 'UTC' ? d.getUTCDate() : d.getDate()).padStart(2, '0');
  const mo = String((timeZone === 'UTC' ? d.getUTCMonth() : d.getMonth()) + 1).padStart(2, '0');
  const hh = String(timeZone === 'UTC' ? d.getUTCHours() : d.getHours()).padStart(2, '0');
  const mm = String(timeZone === 'UTC' ? d.getUTCMinutes() : d.getMinutes()).padStart(2, '0');
  return timeZone === 'UTC' ? `${dd}/${mo} ${hh}:${mm} UTC` : `${dd}/${mo} ${hh}:${mm}`;
}

const WEEKDAYS_PT = [
  'domingo',
  'segunda-feira',
  'terça-feira',
  'quarta-feira',
  'quinta-feira',
  'sexta-feira',
  'sábado',
];

const MONTHS_PT = [
  'janeiro',
  'fevereiro',
  'março',
  'abril',
  'maio',
  'junho',
  'julho',
  'agosto',
  'setembro',
  'outubro',
  'novembro',
  'dezembro',
];

export function formatDayHeadingFromUnix(airingAtSec: number): string {
  const d = new Date(airingAtSec * 1000);
  const weekday = WEEKDAYS_PT[d.getUTCDay()];
  const day = String(d.getUTCDate()).padStart(2, '0');
  const month = MONTHS_PT[d.getUTCMonth()];
  return `${weekday}, ${day} de ${month}`;
}

export function formatDateTimePt(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const mo = String(d.getUTCMonth() + 1).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${dd}/${mo}, ${hh}:${mm} UTC`;
}

export function formatLogTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  const ss = String(d.getUTCSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

export function getCurrentAnimeSeason(date = new Date()): {
  season: MediaSeason;
  year: number;
} {
  const month = date.getUTCMonth() + 1;
  const year = date.getUTCFullYear();
  if (month <= 3) return { season: 'WINTER', year };
  if (month <= 6) return { season: 'SPRING', year };
  if (month <= 9) return { season: 'SUMMER', year };
  return { season: 'FALL', year };
}
