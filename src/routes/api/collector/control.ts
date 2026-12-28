import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';
import { collectorManager } from '../../../server/collector';
import { localStore } from '../../../server/storage';
import { taskStore } from '../../../server/task-store';

const ControlSchema = z.object({
  action: z.enum(['pause', 'cancel', 'resume', 'recover', 'reset']),
  taskId: z.string().min(1).optional(),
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

          const { action, taskId } = parsed.data;

          if (action === 'pause') {
            const res = await collectorManager.pause(taskId);
            return Response.json({ ok: res.ok, task: res.task, message: res.message }, { status: res.ok ? 200 : 409 });
          }
          if (action === 'cancel') {
            const res = await collectorManager.cancel(taskId);
            return Response.json({ ok: res.ok, task: res.task, message: res.message }, { status: res.ok ? 200 : 409 });
          }
          if (action === 'resume') {
            const res = await collectorManager.resumeTask(taskId);
            return Response.json(
              { ok: res.ok, taskId: res.task?.id, task: res.task, message: res.message },
              { status: res.ok ? 202 : 409 },
            );
          }
          if (action === 'recover') {
            const res = await collectorManager.recoverStaleTasks({ dispatchWorker: true });
            return Response.json({
              ok: res.recoveredCount > 0,
              ...res,
              message:
                res.recoveredCount > 0
                  ? `Tarefa(s) recuperada(s): ${res.recoveredIds.join(', ')}.`
                  : res.skippedReason || 'Nenhuma tarefa interrompida encontrada.',
            });
          }

          const status = await collectorManager.getStatus();
          if (status.isRunning) {
            return Response.json(
              { error: 'Cancele ou pause a coleta ativa antes de limpar o cache.' },
              { status: 409 },
            );
          }
          await taskStore.clearAllTasks();
          await localStore.resetAllData();
          return Response.json({ ok: true, message: 'Cache local e fila de tarefas limpos com sucesso.' });
        } catch (err) {
          const message = err instanceof Error ? err.message : 'Erro ao controlar coleta.';
          return Response.json({ error: message }, { status: 500 });
        }
      },
    },
  },
});
