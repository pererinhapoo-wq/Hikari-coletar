import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';
import { collectorManager } from '../../../server/collector';
import { localStore } from '../../../server/storage';

const ControlSchema = z.object({
  action: z.enum(['pause', 'cancel', 'reset']),
});

export const Route = createFileRoute('/api/collector/control')({
  server: {
    handlers: {
      POST: async ({ request }) => {
        try {
          const body = await request.json();
          const parsed = ControlSchema.safeParse(body);
          if (!parsed.success) {
            return Response.json({ error: 'Ação inválida.' }, { status: 400 });
          }

          if (parsed.data.action === 'pause') {
            const ok = collectorManager.pause();
            return Response.json({ ok, message: ok ? 'Pausa solicitada.' : 'Nenhum job ativo.' });
          }
          if (parsed.data.action === 'cancel') {
            const ok = collectorManager.cancel();
            return Response.json({ ok, message: ok ? 'Cancelamento solicitado.' : 'Nenhum job ativo.' });
          }

          const status = await collectorManager.getStatus();
          if (status.isRunning) {
            return Response.json(
              { error: 'Cancele ou pause a coleta ativa antes de limpar o cache.' },
              { status: 409 },
            );
          }
          await localStore.resetAllData();
          return Response.json({ ok: true, message: 'Cache local limpo com sucesso.' });
        } catch (err) {
          const message = err instanceof Error ? err.message : 'Erro ao controlar coleta.';
          return Response.json({ error: message }, { status: 500 });
        }
      },
    },
  },
});
