/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Netlify Background Function (execução assíncrona independente do navegador).
 * - Retorna HTTP 202 Accepted imediatamente ao chamador.
 * - Executa por até 15 minutos (900s) no servidor Netlify.
 * - Trabalha em fatias de 12 min (margem de segurança de 3 min) e auto-reenfileira
 *   o próximo worker se ainda houver páginas ou entidades pendentes.
 * - Idempotente contra retentativas automáticas do Netlify (1 min / 2 min) via lock em Netlify Blobs.
 */

import { collectorManager } from '../../src/server/collector';

// Margem de 3 minutos antes do teto de 15 min das Background Functions do Netlify
const NETLIFY_SLICE_BUDGET_MS = 12 * 60 * 1000;

export default async function handler(req: Request): Promise<Response> {
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Use POST com { taskId }.' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  let taskId: string | undefined;
  try {
    const body = (await req.json()) as { taskId?: string };
    taskId = typeof body?.taskId === 'string' && body.taskId.trim() ? body.taskId.trim() : undefined;
  } catch {
    taskId = undefined;
  }

  if (!taskId) {
    return new Response(JSON.stringify({ error: 'taskId obrigatório.' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const result = await collectorManager.executeTaskSlice(taskId, {
    maxSliceMs: NETLIFY_SLICE_BUDGET_MS,
    executionMode: 'netlify-background',
    chainNextSliceOnNetlify: true,
  });

  return new Response(JSON.stringify(result), {
    status: 202,
    headers: { 'Content-Type': 'application/json' },
  });
}

export const config = {
  background: true,
};
