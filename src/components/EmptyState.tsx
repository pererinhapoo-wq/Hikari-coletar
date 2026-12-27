import { Link } from '@tanstack/react-router';
import { Database, ArrowRight } from 'lucide-react';

interface EmptyStateProps {
  title: string;
  description: string;
  actionLabel?: string;
  actionTo?: '/admin' | '/catalogo' | '/temporada' | '/calendario';
}

export function EmptyState({
  title,
  description,
  actionLabel = 'Abrir Central de Coleta',
  actionTo = '/admin',
}: EmptyStateProps) {
  return (
    <div className="border border-hairline bg-surface rounded-lg px-6 py-12 text-center max-w-xl mx-auto">
      <div className="inline-flex items-center justify-center w-10 h-10 rounded-md bg-surface-elevated border border-hairline text-accent mb-4">
        <Database className="w-5 h-5" />
      </div>
      <h2 className="text-xl font-semibold text-ink mb-2">{title}</h2>
      <p className="text-sm text-ink-muted leading-relaxed mb-6">{description}</p>
      <Link
        to={actionTo}
        className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-accent hover:bg-accent-hover rounded-md transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-canvas whitespace-nowrap"
      >
        {actionLabel}
        <ArrowRight className="w-4 h-4" />
      </Link>
    </div>
  );
}
