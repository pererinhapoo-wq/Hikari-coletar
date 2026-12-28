import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';
import { collectorManager } from '../../../server/collector';

const StartSchema = z.object({
  scope: z.enum([
    'full_catalog',
    'incremental_sync',
    'catalog',
    'current_season',
    'calendar',
    'entities',
    'studios',
    'kitsu_banners',
    'refresh',
  ]),
  maxPages: z.number().int().min(1).max(100).optional(),
  perPage: z.number().int().min(5).max(50).optional(),
  season: z.enum(['WINTER', 'SPRING', 'SUMMER', 'FALL']).optional(),
  seasonYear: z.number().int().min(1940).max(2030).optional(),
  sort: z
    .enum(['ID', 'ID_DESC', 'POPULARITY_DESC', 'SCORE_DESC', 'TRENDING_DESC', 'START_DATE_DESC'])
    .optional(),
  vaLanguage: z
    .enum(['JAPANESE', 'ENGLISH', 'PORTUGUESE', 'SPANISH'])
    .nullable()
    .optional(),
  includeAdult: z.boolean().optional(),
  allEntities: z.boolean().optional(),
  retryFailed: z.boolean().optional(),
  resume: z.boolean().optional(),
  maxItems: z.number().int().min(1).max(500).optional(),
});

export const Route = createFileRoute('/api/collector/start')({
  server: {
    handlers: {
      POST: async ({ request }) => {
        try {
          const body = await request.json();
          const parsed = StartSchema.safeParse(body);
          if (!parsed.success) {
            return Response.json(
              { error: 'Parâmetros de coleta inválidos.', details: parsed.error.flatten() },
              { status: 400 },
            );
          }
          const job = await collectorManager.startJob(parsed.data);
          return Response.json(
            {
              ok: true,
              taskId: job.id,
              executionMode: job.executionMode ?? 'local-worker',
              job,
            },
            { status: 202 },
          );
        } catch (err) {
          const message = err instanceof Error ? err.message : 'Erro ao iniciar coleta.';
          return Response.json({ error: message }, { status: 409 });
        }
      },
    },
  },
});
