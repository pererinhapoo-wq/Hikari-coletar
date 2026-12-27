import { createFileRoute } from '@tanstack/react-router';
import { getPortalBootstrap } from '../../../server/portal-queries';

export const Route = createFileRoute('/api/portal/bootstrap')({
  server: {
    handlers: {
      GET: async () => {
        const data = await getPortalBootstrap();
        return Response.json(data, {
          headers: {
            'Cache-Control': 'private, max-age=15',
          },
        });
      },
    },
  },
});
