import { createFileRoute } from '@tanstack/react-router';
import type { DatasetKey } from '../../../../lib/types';
import { createJsonResponse, createNdjsonResponse } from '../../../../server/exporter';

const ALLOWED_DATASETS = new Set<DatasetKey>([
  'animes',
  'personagens',
  'pessoas',
  'dubladores',
  'estudios',
  'tags',
  'anime-tags',
  'temporadas',
  'anime-temporadas',
  'episodios',
  'calendario',
  'episodios-hoje',
  'relacoes',
  'public-read',
]);

export const Route = createFileRoute('/api/export/$format/$dataset')({
  server: {
    handlers: {
      GET: async ({ params }) => {
        const format = params.format;
        const dataset = params.dataset as DatasetKey;

        if (!ALLOWED_DATASETS.has(dataset)) {
          return Response.json({ error: 'Categoria de exportação inválida.' }, { status: 400 });
        }
        if (format === 'ndjson') {
          return createNdjsonResponse(dataset);
        }
        if (format === 'json') {
          return createJsonResponse(dataset);
        }
        return Response.json({ error: 'Formato inválido (use json ou ndjson).' }, { status: 400 });
      },
    },
  },
});
