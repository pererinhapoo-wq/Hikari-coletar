import { useEffect, useState } from 'react';
import {
  formatAiringCountdown,
  formatDateTimeFromUnix,
  formatTimeFromUnix,
} from '../lib/format';

export function AiringTimeText({
  airingAt,
  showCountdown = false,
}: {
  airingAt: number;
  showCountdown?: boolean;
}) {
  const [hydratedNow, setHydratedNow] = useState<number | null>(null);

  useEffect(() => {
    setHydratedNow(Math.floor(Date.now() / 1000));
    if (!showCountdown) return;
    const id = window.setInterval(() => {
      setHydratedNow(Math.floor(Date.now() / 1000));
    }, 60000);
    return () => window.clearInterval(id);
  }, [showCountdown]);

  if (hydratedNow === null) {
    return (
      <span>
        {showCountdown
          ? formatDateTimeFromUnix(airingAt, 'UTC')
          : formatTimeFromUnix(airingAt, 'UTC')}
      </span>
    );
  }

  return (
    <span>
      {showCountdown
        ? `${formatAiringCountdown(airingAt, hydratedNow)} (${formatTimeFromUnix(
            airingAt,
            'local',
          )})`
        : formatTimeFromUnix(airingAt, 'local')}
    </span>
  );
}
