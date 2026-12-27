import { createFileRoute } from '@tanstack/react-router';
import { collectorManager } from '../../../server/collector';
import { localStore } from '../../../server/storage';

export const Route = createFileRoute('/api/collector/status')({
  server: {
    handlers: {
      GET: async () => {
        await localStore.ensureLoaded();
        const status = await collectorManager.getStatus();
        return Response.json({
          ...status,
          totals: localStore.getTotals(),
          quality: localStore.getQualityReport(),
          exports: localStore.getExportDescriptors(),
          lastUpdatedAt: localStore.lastUpdatedAt,
        });
      },
    },
  },
});
