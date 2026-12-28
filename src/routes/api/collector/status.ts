import { createFileRoute } from '@tanstack/react-router';
import { collectorManager } from '../../../server/collector';
import { localStore } from '../../../server/storage';

export const Route = createFileRoute('/api/collector/status')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        await localStore.ensureLoaded();
        const url = new URL(request.url);
        const taskId = url.searchParams.get('taskId') || undefined;
        const status = await collectorManager.getStatus(taskId);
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
