import { createFileRoute } from '@tanstack/react-router';
import { createTursoZipResponse } from '../../../server/exporter';

export const Route = createFileRoute('/api/export/zip')({
  server: {
    handlers: {
      GET: async () => {
        return createTursoZipResponse();
      },
    },
  },
});
