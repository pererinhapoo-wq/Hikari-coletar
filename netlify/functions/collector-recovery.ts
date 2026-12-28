/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Netlify Scheduled Function de recuperação automática.
 * - Executa a cada 5 minutos em deploys de produção.
 * - NÃO inicia novas coletas integrais sozinha: apenas recupera tarefas
 *   que já foram iniciadas pelo usuário e ficaram com status "queued" ou
 *   "running" com lease expirado (falha/timeout/reinicialização).
 */

import { collectorManager } from '../../src/server/collector';

export default async function handler(): Promise<Response> {
  const recovery = await collectorManager.recoverStaleTasks({
    dispatchWorker: true,
  });
  return new Response(JSON.stringify(recovery), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

export const config = {
  schedule: '*/5 * * * *',
};
