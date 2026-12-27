import { useState } from 'react';
import { Film } from 'lucide-react';

interface SafeImageProps {
  src: string | null | undefined;
  alt: string;
  className?: string;
  fallbackLabel?: string;
  fallbackColor?: string | null;
  aspect?: 'poster' | 'banner' | 'avatar' | 'square';
  loading?: 'lazy' | 'eager';
}

export function SafeImage({
  src,
  alt,
  className = '',
  fallbackLabel,
  fallbackColor,
  aspect = 'poster',
  loading = 'lazy',
}: SafeImageProps) {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    const accent = fallbackColor || '#242936';
    return (
      <div
        role="img"
        aria-label={alt}
        className={`flex flex-col items-center justify-center bg-surface-elevated text-ink-subtle select-none overflow-hidden ${className}`}
        style={{
          backgroundImage: `linear-gradient(145deg, ${accent}33 0%, #14171e 65%, #0c0e12 100%)`,
        }}
      >
        <Film className={aspect === 'banner' ? 'w-8 h-8 opacity-40 mb-2' : 'w-6 h-6 opacity-35 mb-1.5'} />
        {fallbackLabel && (
          <span className="px-3 text-center text-xs text-ink-muted line-clamp-2 max-w-[90%]">
            {fallbackLabel}
          </span>
        )}
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      loading={loading}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
    />
  );
}
