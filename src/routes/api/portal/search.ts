import { createFileRoute } from '@tanstack/react-router';
import { unifiedLocalSearch } from '../../../server/portal-queries';

export const Route = createFileRoute('/api/portal/search')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const q = url.searchParams.get('q') ?? '';
        const result = await unifiedLocalSearch(q);
        return Response.json(result);
      },
    },
  },
});
