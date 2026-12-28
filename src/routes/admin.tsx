import { useCallback, useEffect, useState } from 'react';
import { createFileRoute } from '@tanstack/react-router';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Database,
  Download,
  FileJson,
  Info,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Square,
  Trash2,
} from 'lucide-react';
import {
  formatBytes,
  formatDateTimePt,
  formatLogTime,
  formatSeasonPt,
  getCurrentAnimeSeason,
} from '../lib/format';
import { fetchAdminOverview } from '../lib/portal-fns';
import type {
  CheckpointState,
  CollectorJobScope,
  CollectorJobState,
  CompletenessStatus,
  ExportFileDescriptor,
  FullCatalogManifest,
  QualityReport,
} from '../lib/types';

interface AdminStatusPayload {
  job: CollectorJobState | null;
  activeTask?: CollectorJobState | null;
  tasks?: CollectorJobState[];
  lockExpired?: boolean;
  executionMode?: 'netlify-background' | 'local-worker';
  storageBackend?: 'netlify-blobs' | 'local-fallback';
  checkpoints: Partial<Record<CollectorJobScope, CheckpointState>>;
  rateLimit: { limit: number | null; remaining: number | null; resetAt: number | null };
  isRunning: boolean;
  fullCatalogManifest: FullCatalogManifest;
  totals: Record<string, number>;
  quality: QualityReport;
  exports: ExportFileDescriptor[];
  lastUpdatedAt: string | null;
  legacyDataDetected?: boolean;
  legacySummary?: {
    legacyAnimes: number;
    legacyCharacters: number;
    legacyPeople: number;
    legacyVoiceActors: number;
    legacyStudios: number;
    incompatibleCheckpoints: string[];
    legacyManifestDetected: boolean;
  };
}

export const Route = createFileRoute('/admin')({
  loader: () => fetchAdminOverview(),
  component: AdminPage,
});

const AUX_SCOPE_ITEMS: Array<{
  scope: CollectorJobScope;
  title: string;
  description: string;
  usesPages?: boolean;
  usesItems?: boolean;
  defaultLimit: number;
  sourceLabel: string;
}> = [
  {
    scope: 'entities',
    title: 'Personagens, dubladores e equipe (paginação total)',
    description:
      'Coleta personagens, pessoas, tags, produtoras e percorre castings e staff de cada anime Kitsu preservando relações N:N e idiomas de voz.',
    usesItems: true,
    defaultLimit: 25,
    sourceLabel: 'Kitsu',
  },
  {
    scope: 'calendar',
    title: 'Calendário e episódios de hoje',
    description:
      'Importa agendamentos do Taizen (vinculando ao Kitsu via idMal quando disponível) para o calendário e a página de hoje.',
    usesPages: true,
    defaultLimit: 5,
    sourceLabel: 'Taizen',
  },
  {
    scope: 'current_season',
    title: 'Atualizar animes da temporada atual',
    description:
      'Operação auxiliar da estação atual (não define nem limita o catálogo completo).',
    usesPages: true,
    defaultLimit: 4,
    sourceLabel: 'Kitsu',
  },
  {
    scope: 'studios',
    title: 'Estúdios e empresas',
    description:
      'Amplia a base de estúdios de animação (isAnimationStudio) e produtoras via Kitsu.',
    usesPages: true,
    defaultLimit: 5,
    sourceLabel: 'Kitsu',
  },
  {
    scope: 'kitsu_banners',
    title: 'Banners horizontais (Kitsu)',
    description:
      'Obtém coverImage diretamente do catálogo Kitsu para exibir como banner na página de detalhes.',
    usesItems: true,
    defaultLimit: 30,
    sourceLabel: 'Kitsu',
  },
  {
    scope: 'refresh',
    title: 'Revalidar registros existentes por ID',
    description:
      'Reconsulta metadados, notas, status e mapeamentos dos animes Kitsu já armazenados.',
    usesItems: true,
    defaultLimit: 40,
    sourceLabel: 'Kitsu',
  },
];

function getCompletenessDisplay(status: CompletenessStatus): {
  label: string;
  colorClass: string;
  description: string;
} {
  switch (status) {
    case 'complete':
      return {
        label: 'Completa (todas as partições esgotadas)',
        colorClass: 'text-status-ok',
        description:
          'Todas as partições de catálogo encerraram com hasNextPage = false e sem falhas pendentes.',
      };
    case 'in_progress':
      return {
        label: 'Coleta completa em andamento',
        colorClass: 'text-accent',
        description:
          'Percorrendo páginas sequenciais do Kitsu com checkpoints gravados após cada lote.',
      };
    case 'incomplete_with_errors':
      return {
        label: 'Incompleta (existem falhas ou bloqueios)',
        colorClass: 'text-status-err',
        description:
          'Uma ou mais partições falharam ou atingiram limite da API. Revise os itens abaixo e retome a coleta.',
      };
    case 'partial':
      return {
        label: 'Parcial (ainda há páginas ou partições pendentes)',
        colorClass: 'text-status-warn',
        description:
          'Este cache contém apenas parte do acervo do Kitsu. Não trate a exportação atual como catálogo completo.',
      };
    default:
      return {
        label: 'Coleta completa ainda não iniciada',
        colorClass: 'text-ink-muted',
        description:
          'Inicie a coleta completa para percorrer todo o acervo disponível no Kitsu sem filtros restritivos.',
      };
  }
}

function getJobStatusLabel(status: CollectorJobState['status']): {
  label: string;
  colorClass: string;
} {
  switch (status) {
    case 'queued':
      return { label: 'Aguardando worker', colorClass: 'text-status-warn' };
    case 'running':
      return { label: 'Executando no servidor', colorClass: 'text-accent' };
    case 'completed':
      return { label: 'Concluída', colorClass: 'text-status-ok' };
    case 'partial':
      return { label: 'Parcialmente concluída', colorClass: 'text-status-warn' };
    case 'paused':
      return { label: 'Pausada (checkpoint salvo)', colorClass: 'text-status-warn' };
    case 'error':
      return { label: 'Com erro (dados preservados)', colorClass: 'text-status-err' };
    case 'cancelled':
      return { label: 'Cancelada', colorClass: 'text-ink-muted' };
    default:
      return { label: 'Aguardando', colorClass: 'text-ink-muted' };
  }
}

function AdminPage() {
  const initialData = Route.useLoaderData() as AdminStatusPayload;
  const [data, setData] = useState<AdminStatusPayload>(initialData);
  const [limits, setLimits] = useState<Record<string, number>>({
    entities: 25,
    calendar: 5,
    current_season: 4,
    studios: 5,
    kitsu_banners: 30,
    refresh: 40,
  });
  const [includeAdult, setIncludeAdult] = useState(
    initialData.fullCatalogManifest?.includeAdult ?? true,
  );
  const [allEntitiesMode, setAllEntitiesMode] = useState(true);
  const [vaLanguage, setVaLanguage] = useState<
    'ALL' | 'JAPANESE' | 'ENGLISH' | 'PORTUGUESE' | 'SPANISH'
  >('ALL');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [busy, setBusy] = useState(false);
  const [activeTab, setActiveTab] = useState<'coleta' | 'integridade' | 'exportar'>('coleta');

  const currentSeason = getCurrentAnimeSeason();

  const refreshStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/collector/status', { cache: 'no-store' });
      if (!res.ok) return;
      const json = (await res.json()) as AdminStatusPayload;
      setData(json);
    } catch {
      // Transient polling failure ignored silently
    }
  }, []);

  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus]);

  useEffect(() => {
    const intervalMs = data.isRunning ? 1500 : 10000;
    const id = window.setInterval(() => {
      void refreshStatus();
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [data.isRunning, refreshStatus]);

  const startJob = async (payload: Record<string, unknown>, label: string) => {
    setErrorMsg(null);
    setActionMsg(null);
    setBusy(true);
    try {
      const res = await fetch('/api/collector/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        setErrorMsg(json.error || 'Não foi possível iniciar a operação.');
      } else {
        setActionMsg(`${label} iniciada.`);
        await refreshStatus();
      }
    } catch {
      setErrorMsg('Falha de conexão ao iniciar a coleta.');
    } finally {
      setBusy(false);
    }
  };

  const sendControl = async (
    action: 'pause' | 'cancel' | 'resume' | 'recover' | 'reset',
    taskId?: string,
  ) => {
    setErrorMsg(null);
    setActionMsg(null);
    setBusy(true);
    try {
      const res = await fetch('/api/collector/control', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, taskId }),
      });
      const json = (await res.json()) as { message?: string; error?: string };
      if (!res.ok) {
        setErrorMsg(json.error || 'Falha ao executar comando.');
      } else {
        setActionMsg(json.message || 'Comando executado.');
        setConfirmReset(false);
        await refreshStatus();
      }
    } catch {
      setErrorMsg('Falha de comunicação com o servidor.');
    } finally {
      setBusy(false);
    }
  };

  const manifest = data.fullCatalogManifest;
  const coverage = data.quality.catalogCoverage;
  const completenessDisplay = getCompletenessDisplay(data.quality.completenessStatus);
  const job = data.job;
  const jobStatusInfo = job ? getJobStatusLabel(job.status) : null;

  const partitionPct =
    coverage.partitionsTotal > 0
      ? Math.round((coverage.partitionsCompleted / coverage.partitionsTotal) * 100)
      : 0;

  const hasExistingFullRun = manifest.partitions.length > 0;
  const failedPartitions = manifest.partitions.filter((p) => p.status === 'error');
  const pendingPartitionsCount = coverage.partitionsPending;

  const groupedExports = [
    {
      db: 'hikari-catalog-principal',
      folder: '01-catalog-principal',
      label: 'Banco 1 — hikari-catalog-principal',
    },
    {
      db: 'hikari-entities',
      folder: '02-entities',
      label: 'Banco 2 — hikari-entities',
    },
    {
      db: 'hikari-episodes',
      folder: '03-episodes',
      label: 'Banco 3 — hikari-episodes',
    },
    {
      db: 'hikari-public-read',
      folder: '04-public-read',
      label: 'Banco 4 — hikari-public-read',
    },
  ].map((group) => ({
    ...group,
    files: data.exports.filter((f) => f.tursoDb === group.db),
  }));

  return (
    <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-8">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-6 border-b border-hairline">
        <div>
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-ink">
            Central de coleta e exportação
          </h1>
          <p className="text-sm text-ink-muted mt-1.5">
            Operação independente do portal público: colete todo o acervo disponível no Kitsu com checkpoints, calendário via Taizen, acompanhe pendências reais e exporte para o Turso.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => void refreshStatus()}
            className="inline-flex items-center gap-2 h-11 px-4 text-xs font-medium bg-surface border border-hairline hover:border-ink-subtle rounded-md text-ink cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Atualizar
          </button>

          <a
            href="/api/export/zip"
            download
            className="inline-flex items-center gap-2 h-11 px-5 text-sm font-semibold bg-accent hover:bg-accent-hover text-white rounded-md transition-colors whitespace-nowrap"
          >
            <Archive className="w-4 h-4" />
            Baixar ZIP
          </a>
        </div>
      </div>

      {/* Feedback Messages */}
      {errorMsg && (
        <div className="flex items-center gap-2.5 px-4 py-3 text-sm text-status-err bg-surface border border-status-err/40 rounded-md">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}
      {actionMsg && !errorMsg && (
        <div className="flex items-center gap-2.5 px-4 py-3 text-sm text-status-ok bg-surface border border-status-ok/35 rounded-md">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{actionMsg}</span>
        </div>
      )}

      {/* Legacy Migration Notice (if non-Kitsu snapshot detected) */}
      {data.legacyDataDetected && manifest.legacyMigrationNotice && (
        <div className="flex items-start gap-2.5 px-4 py-3 text-xs text-status-warn bg-surface border border-status-warn/40 rounded-md">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{manifest.legacyMigrationNotice}</span>
        </div>
      )}

      {/* Honest Completeness Banner */}
      <section className="bg-surface border border-hairline rounded-lg p-5 sm:p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
          <div className="space-y-1.5 max-w-3xl">
            <div className="flex items-center gap-2">
              <Database className="w-4 h-4 text-accent shrink-0" />
              <h2 className="text-lg font-semibold text-ink">
                Catálogo completo do Kitsu (sem limites fixos)
              </h2>
            </div>
            <p className={`text-sm font-semibold ${completenessDisplay.colorClass}`}>
              Status real: {completenessDisplay.label}
            </p>
            <p className="text-xs text-ink-muted leading-relaxed">
              {completenessDisplay.description}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {hasExistingFullRun && pendingPartitionsCount > 0 && (
              <button
                type="button"
                disabled={data.isRunning || busy}
                onClick={() =>
                  void startJob(
                    { scope: 'full_catalog', resume: true, includeAdult },
                    'Retomada da coleta completa',
                  )
                }
                className="inline-flex items-center gap-2 h-11 px-4 text-xs font-semibold bg-accent hover:bg-accent-hover text-white rounded-md disabled:opacity-40 cursor-pointer whitespace-nowrap"
              >
                <Play className="w-3.5 h-3.5" />
                Retomar coleta completa
              </button>
            )}

            {failedPartitions.length > 0 && (
              <button
                type="button"
                disabled={data.isRunning || busy}
                onClick={() =>
                  void startJob(
                    {
                      scope: 'full_catalog',
                      resume: true,
                      retryFailed: true,
                      includeAdult,
                    },
                    'Retentativa de partições com falha',
                  )
                }
                className="inline-flex items-center gap-2 h-11 px-4 text-xs font-semibold bg-surface-elevated border border-status-err/50 hover:border-status-err text-status-err rounded-md disabled:opacity-40 cursor-pointer whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Retentar falhas ({failedPartitions.length})
              </button>
            )}

            <button
              type="button"
              disabled={data.isRunning || busy}
              onClick={() =>
                void startJob(
                  { scope: 'full_catalog', resume: false, includeAdult },
                  'Coleta completa do acervo',
                )
              }
              className="inline-flex items-center gap-2 h-11 px-4 text-xs font-semibold bg-surface-elevated border border-hairline hover:border-ink-subtle text-ink rounded-md disabled:opacity-40 cursor-pointer whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5" />
              {hasExistingFullRun ? 'Reiniciar partições' : 'Iniciar coleta completa'}
            </button>

            <button
              type="button"
              disabled={data.isRunning || busy}
              onClick={() =>
                void startJob(
                  { scope: 'incremental_sync', includeAdult },
                  'Atualização incremental (UPDATED_AT_DESC)',
                )
              }
              className="inline-flex items-center gap-2 h-11 px-4 text-xs font-medium bg-canvas border border-hairline hover:border-ink-subtle text-ink rounded-md disabled:opacity-40 cursor-pointer whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Atualizar novidades
            </button>
          </div>
        </div>

        {/* Full Catalog Options & Progress */}
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-ink-muted pt-1">
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={includeAdult}
              onChange={(e) => setIncludeAdult(e.target.checked)}
              className="accent-accent w-4 h-4"
            />
            <span>Incluir registros adultos (nsfw: true) — cobertura integral do Kitsu</span>
          </label>
          {manifest.highestSeenKitsuId && (
            <span className="font-mono text-ink-subtle tabular-nums">
              Maior ID visto no Kitsu: #{manifest.highestSeenKitsuId}
            </span>
          )}
          {manifest.lastSyncedUpdatedAt && (
            <span className="font-mono text-ink-subtle tabular-nums">
              Último updatedAt sincronizado:{' '}
              {formatDateTimePt(new Date(manifest.lastSyncedUpdatedAt * 1000).toISOString())}
            </span>
          )}
        </div>

        {hasExistingFullRun && (
          <div className="space-y-2">
            <div className="flex justify-between text-xs font-mono text-ink-muted tabular-nums">
              <span>
                Partições concluídas: {coverage.partitionsCompleted} / {coverage.partitionsTotal}{' '}
                ({partitionPct}%)
                {coverage.partitionsSubdivided > 0
                  ? ` · subdivididas: ${coverage.partitionsSubdivided}`
                  : ''}
              </span>
              <span>
                Pendentes: {coverage.partitionsPending} · Falhas: {coverage.partitionsFailed}
              </span>
            </div>
            <div className="w-full h-2.5 bg-canvas rounded-full overflow-hidden">
              <div
                className={`h-full transition-all duration-300 ${
                  coverage.partitionsFailed > 0
                    ? 'bg-status-warn'
                    : coverage.partitionsPending === 0 && coverage.partitionsTotal > 0
                      ? 'bg-status-ok'
                      : 'bg-accent'
                }`}
                style={{ width: `${Math.max(hasExistingFullRun ? 2 : 0, partitionPct)}%` }}
              />
            </div>
          </div>
        )}
      </section>

      {/* Key Counters Row */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-px bg-hairline border border-hairline rounded-lg overflow-hidden">
        {(
          [
            ['Animes únicos', data.totals.animes],
            ['Personagens', data.totals.personagens],
            ['Pessoas', data.totals.pessoas],
            ['Dubladores', data.totals.dubladores],
            ['Estúdios', data.totals.estudios],
            ['Relações N:N', data.totals.relacoes],
          ] as const
        ).map(([label, val]) => (
          <div key={label} className="bg-surface px-4 py-3.5">
            <p className="text-xs text-ink-subtle">{label}</p>
            <p className="text-xl font-mono font-semibold text-ink tabular-nums mt-0.5">
              {val ?? 0}
            </p>
          </div>
        ))}
      </div>

      {/* Active / Last Job Progress */}
      {job && jobStatusInfo && (
        <section className="bg-surface border border-hairline rounded-lg p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <p className="text-xs font-mono text-ink-subtle">
                Tarefa: {job.id} · escopo: {job.scope} · execução:{' '}
                {job.executionMode ?? data.executionMode ?? 'local-worker'} · persistência:{' '}
                {data.storageBackend === 'netlify-blobs' ? 'Netlify Blobs' : 'local'} ·{' '}
                {formatDateTimePt(job.updatedAt)}
              </p>
              <p className={`text-sm font-semibold mt-0.5 ${jobStatusInfo.colorClass}`}>
                {jobStatusInfo.label} — {job.message}
              </p>
              <p className="text-xs text-ink-muted mt-0.5">
                A coleta executa no servidor em segundo plano — fechar esta aba ou desligar o celular não interrompe o processo.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {(data.isRunning || job.status === 'running' || job.status === 'queued') && (
                <>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void sendControl('pause', job.id)}
                    className="inline-flex items-center gap-1.5 h-10 px-3.5 text-xs font-medium bg-surface-elevated border border-hairline hover:border-status-warn rounded-md text-ink cursor-pointer"
                  >
                    <Pause className="w-3.5 h-3.5" />
                    Pausar
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void sendControl('cancel', job.id)}
                    className="inline-flex items-center gap-1.5 h-10 px-3.5 text-xs font-medium bg-surface-elevated border border-hairline hover:border-status-err rounded-md text-status-err cursor-pointer"
                  >
                    <Square className="w-3.5 h-3.5" />
                    Cancelar
                  </button>
                </>
              )}

              {!data.isRunning && (job.status === 'paused' || job.status === 'partial' || job.status === 'error') && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void sendControl('resume', job.id)}
                  className="inline-flex items-center gap-1.5 h-10 px-3.5 text-xs font-semibold bg-accent hover:bg-accent-hover text-white rounded-md cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5" />
                  Retomar tarefa
                </button>
              )}

              {(data.lockExpired || job.status === 'queued' || job.status === 'error') && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void sendControl('recover')}
                  className="inline-flex items-center gap-1.5 h-10 px-3.5 text-xs font-medium bg-surface-elevated border border-status-warn/50 hover:border-status-warn text-status-warn rounded-md cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Recuperar interrompida
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-6 gap-4 text-xs font-mono text-ink-muted tabular-nums">
            <div>
              <span className="text-ink-subtle block">Processados</span>
              <span className="text-ink">{job.processedItems}</span>
            </div>
            <div>
              <span className="text-ink-subtle block">Páginas (ok / pend / falha)</span>
              <span className="text-ink">
                {job.completedPages?.length ?? 0} / {job.pendingPages?.length ?? 0} /{' '}
                {job.checkpoint?.failedPages?.length ?? 0}
              </span>
            </div>
            <div>
              <span className="text-ink-subtle block">Tentativas</span>
              <span className="text-ink">
                {job.attempts ?? 1} / {job.maxAttempts ?? 5}
              </span>
            </div>
            <div>
              <span className="text-ink-subtle block">Requisições / Retries</span>
              <span className="text-ink">
                {job.requestsSent} / {job.retries}
              </span>
            </div>
            <div>
              <span className="text-ink-subtle block">Duplicados mesclados</span>
              <span className="text-ink">{job.duplicatesMerged}</span>
            </div>
            <div>
              <span className="text-ink-subtle block">Limite Kitsu restante</span>
              <span className="text-ink">
                {data.rateLimit.remaining ?? '—'} / {data.rateLimit.limit ?? 100}
              </span>
            </div>
          </div>

          {job.logs.length > 0 && (
            <div className="pt-3 border-t border-hairline max-h-44 overflow-y-auto space-y-1">
              {job.logs.slice(0, 16).map((log, i) => (
                <p
                  key={`${log.at}-${i}`}
                  className={`text-xs font-mono tabular-nums ${
                    log.level === 'error'
                      ? 'text-status-err'
                      : log.level === 'warn'
                        ? 'text-status-warn'
                        : 'text-ink-muted'
                  }`}
                >
                  [{formatLogTime(log.at)}] {log.message}
                </p>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Workspace Tabs */}
      <div className="flex items-center gap-1 border-b border-hairline overflow-x-auto">
        {(
          [
            { key: 'coleta', label: 'Operações auxiliares e entidades' },
            { key: 'integridade', label: 'Relatório de completude e falhas' },
            { key: 'exportar', label: 'Downloads (JSON / NDJSON / ZIP)' },
          ] as const
        ).map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setActiveTab(t.key)}
            className={`px-4 py-3 text-sm font-medium whitespace-nowrap border-b-2 -mb-px transition-colors cursor-pointer ${
              activeTab === t.key
                ? 'border-accent text-ink'
                : 'border-transparent text-ink-muted hover:text-ink'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* TAB: Operações auxiliares */}
      {activeTab === 'coleta' && (
        <div className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-ink-muted">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={allEntitiesMode}
                onChange={(e) => setAllEntitiesMode(e.target.checked)}
                className="accent-accent w-4 h-4"
              />
              <span>
                Coletar entidades de <strong>todos os animes pendentes</strong> (sem limite fixo)
              </span>
            </label>

            <label className="inline-flex items-center gap-2">
              <span>Idioma de dubladores:</span>
              <select
                value={vaLanguage}
                onChange={(e) =>
                  setVaLanguage(
                    e.target.value as
                      | 'ALL'
                      | 'JAPANESE'
                      | 'ENGLISH'
                      | 'PORTUGUESE'
                      | 'SPANISH',
                  )
                }
                className="h-9 px-2.5 text-xs bg-surface border border-hairline rounded text-ink"
              >
                <option value="ALL">Todos os idiomas disponíveis</option>
                <option value="JAPANESE">Apenas Japonês</option>
                <option value="ENGLISH">Apenas Inglês</option>
                <option value="PORTUGUESE">Apenas Português</option>
                <option value="SPANISH">Apenas Espanhol</option>
              </select>
            </label>
          </div>

          <div className="divide-y divide-hairline border border-hairline rounded-lg bg-surface overflow-hidden">
            {AUX_SCOPE_ITEMS.map((item) => {
              const cp = data.checkpoints[item.scope];
              const pendingEntities = coverage.animesPendingEntities;
              return (
                <div
                  key={item.scope}
                  className="p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                >
                  <div className="space-y-1 max-w-2xl">
                    <div className="flex flex-wrap items-baseline gap-2">
                      <h3 className="text-base font-semibold text-ink">{item.title}</h3>
                      <span className="text-xs font-mono text-ink-subtle">
                        Fonte: {item.sourceLabel}
                      </span>
                    </div>
                    <p className="text-sm text-ink-muted">{item.description}</p>
                    {item.scope === 'entities' && (
                      <p className="text-xs font-mono text-ink-subtle tabular-nums">
                        Pendentes: {pendingEntities} anime(s) · Falhas: {coverage.animesFailedEntities}
                      </p>
                    )}
                    {item.scope === 'kitsu_banners' && (
                      <p className="text-xs font-mono text-ink-subtle tabular-nums">
                        Pendentes / sem banner: {coverage.animesPendingKitsuBanner} anime(s)
                      </p>
                    )}
                    {item.scope === 'current_season' && (
                      <p className="text-xs font-mono text-ink-subtle">
                        Temporada detectada: {formatSeasonPt(currentSeason.season)} {currentSeason.year}
                      </p>
                    )}
                    {cp && item.scope !== 'entities' && (
                      <p className="text-xs font-mono text-ink-subtle tabular-nums">
                        Checkpoint: {cp.processedItems} processados · pág. {cp.currentPage}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                    {item.scope === 'entities' ? (
                      <>
                        {!allEntitiesMode && (
                          <label className="inline-flex items-center gap-2 text-xs text-ink-muted">
                            <span>Lote</span>
                            <input
                              type="number"
                              min={1}
                              max={500}
                              value={limits.entities}
                              onChange={(e) =>
                                setLimits((prev) => ({
                                  ...prev,
                                  entities: Math.max(1, Number(e.target.value) || 1),
                                }))
                              }
                              className="w-20 h-11 px-2.5 text-sm font-mono tabular-nums bg-canvas border border-hairline rounded-md text-ink"
                            />
                          </label>
                        )}
                        {coverage.animesFailedEntities > 0 && (
                          <button
                            type="button"
                            disabled={data.isRunning || busy}
                            onClick={() =>
                              void startJob(
                                {
                                  scope: 'entities',
                                  allEntities: true,
                                  retryFailed: true,
                                  vaLanguage: vaLanguage === 'ALL' ? null : vaLanguage,
                                },
                                'Retentativa de entidades',
                              )
                            }
                            className="inline-flex items-center gap-1.5 h-11 px-4 text-xs font-semibold bg-surface-elevated border border-status-err/50 text-status-err rounded-md cursor-pointer"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            Retentar falhas
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={data.isRunning || busy}
                          onClick={() =>
                            void startJob(
                              {
                                scope: 'entities',
                                allEntities: allEntitiesMode,
                                maxItems: allEntitiesMode ? undefined : limits.entities,
                                vaLanguage: vaLanguage === 'ALL' ? null : vaLanguage,
                              },
                              'Coleta de entidades',
                            )
                          }
                          className="inline-flex items-center gap-1.5 h-11 px-4 text-xs font-semibold bg-accent hover:bg-accent-hover text-white rounded-md disabled:opacity-40 cursor-pointer whitespace-nowrap"
                        >
                          <Play className="w-3.5 h-3.5" />
                          {allEntitiesMode ? 'Coletar todos pendentes' : 'Coletar lote'}
                        </button>
                      </>
                    ) : (
                      <>
                        {(item.usesPages || item.usesItems) && (
                          <label className="inline-flex items-center gap-2 text-xs text-ink-muted">
                            <span>{item.usesPages ? 'Páginas' : 'Qtd.'}</span>
                            <input
                              type="number"
                              min={1}
                              max={item.usesPages ? 100 : 500}
                              value={limits[item.scope] ?? item.defaultLimit}
                              onChange={(e) =>
                                setLimits((prev) => ({
                                  ...prev,
                                  [item.scope]: Math.max(1, Number(e.target.value) || 1),
                                }))
                              }
                              className="w-20 h-11 px-2.5 text-sm font-mono tabular-nums bg-canvas border border-hairline rounded-md text-ink"
                            />
                          </label>
                        )}
                        <button
                          type="button"
                          disabled={data.isRunning || busy}
                          onClick={() =>
                            void startJob(
                              {
                                scope: item.scope,
                                perPage: 20,
                                maxPages: item.usesPages ? limits[item.scope] : undefined,
                                maxItems: item.usesItems ? limits[item.scope] : undefined,
                                season:
                                  item.scope === 'current_season'
                                    ? currentSeason.season
                                    : undefined,
                                seasonYear:
                                  item.scope === 'current_season'
                                    ? currentSeason.year
                                    : undefined,
                              },
                              item.title,
                            )
                          }
                          className="inline-flex items-center gap-1.5 h-11 px-4 text-xs font-semibold bg-accent hover:bg-accent-hover text-white rounded-md disabled:opacity-40 cursor-pointer whitespace-nowrap"
                        >
                          <Play className="w-3.5 h-3.5" />
                          Iniciar
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB: Relatório de Completude e Falhas */}
      {activeTab === 'integridade' && (
        <div className="space-y-8">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="p-5 bg-surface border border-hairline rounded-lg space-y-1.5">
              <p className="text-xs text-ink-subtle">Total coletado (únicos)</p>
              <p className="text-3xl font-mono font-semibold text-ink tabular-nums">
                {coverage.totalUniqueAnimes}
              </p>
              <p className="text-xs text-ink-muted tabular-nums">
                Total processado: {coverage.totalProcessedIncludingRevisits}
              </p>
            </div>
            <div className="p-5 bg-surface border border-hairline rounded-lg space-y-1.5">
              <p className="text-xs text-ink-subtle">Duplicações mescladas</p>
              <p className="text-3xl font-mono font-semibold text-ink tabular-nums">
                {data.quality.duplicatesDetected}
              </p>
              <p className="text-xs text-ink-muted">Deduplicado por ID original do Kitsu</p>
            </div>
            <div className="p-5 bg-surface border border-hairline rounded-lg space-y-1.5">
              <p className="text-xs text-ink-subtle">Partições pendentes / falhas</p>
              <p className="text-3xl font-mono font-semibold text-status-warn tabular-nums">
                {coverage.partitionsPending} / {coverage.partitionsFailed}
              </p>
              <p className="text-xs text-ink-muted tabular-nums">
                {coverage.partitionsCompleted} concluídas de {coverage.partitionsTotal}
              </p>
            </div>
            <div className="p-5 bg-surface border border-hairline rounded-lg space-y-1.5">
              <p className="text-xs text-ink-subtle">Entidades pendentes</p>
              <p className="text-3xl font-mono font-semibold text-ink tabular-nums">
                {coverage.animesPendingEntities}
              </p>
              <p className="text-xs text-ink-muted tabular-nums">
                Falhas em entidades: {coverage.animesFailedEntities}
              </p>
            </div>
          </div>

          {/* Transparent API Limitations */}
          <section className="p-5 bg-surface border border-hairline rounded-lg space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-ink">
              <Info className="w-4 h-4 text-accent shrink-0" />
              <span>Limitações reais das APIs Kitsu e Taizen monitoradas</span>
            </div>
            <ul className="space-y-2 text-xs text-ink-muted leading-relaxed list-disc pl-5">
              {manifest.apiLimitationsNote.map((note, idx) => (
                <li key={idx}>{note}</li>
              ))}
            </ul>
          </section>

          {/* Partitions Table */}
          {manifest.partitions.length > 0 && (
            <section className="space-y-3">
              <h3 className="text-sm font-semibold text-ink">
                Partições da coleta completa ({manifest.partitions.length})
              </h3>
              <div className="overflow-x-auto border border-hairline rounded-lg bg-surface">
                <table className="w-full text-xs text-left">
                  <thead className="border-b border-hairline text-ink-subtle bg-canvas/50">
                    <tr>
                      <th className="py-2.5 px-3 font-medium">Partição</th>
                      <th className="py-2.5 px-3 font-medium">Status</th>
                      <th className="py-2.5 px-3 font-medium text-right">Páginas</th>
                      <th className="py-2.5 px-3 font-medium text-right">Vistos</th>
                      <th className="py-2.5 px-3 font-medium text-right">Novos</th>
                      <th className="py-2.5 px-3 font-medium text-right">Dupl.</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-hairline font-mono tabular-nums">
                    {manifest.partitions.slice(0, 80).map((p) => (
                      <tr key={p.id} className="hover:bg-surface-elevated/50">
                        <td className="py-2 px-3 font-sans text-ink">
                          {p.label}
                          {p.errorMessage && (
                            <span className="block text-[11px] text-status-err mt-0.5">
                              {p.errorMessage}
                            </span>
                          )}
                        </td>
                        <td
                          className={`py-2 px-3 whitespace-nowrap ${
                            p.status === 'completed'
                              ? 'text-status-ok'
                              : p.status === 'error'
                                ? 'text-status-err'
                                : p.status === 'subdivided'
                                  ? 'text-ink-subtle'
                                  : 'text-status-warn'
                          }`}
                        >
                          {p.status}
                        </td>
                        <td className="py-2 px-3 text-right text-ink-muted">{p.pagesFetched}</td>
                        <td className="py-2 px-3 text-right text-ink-muted">{p.itemsSeen}</td>
                        <td className="py-2 px-3 text-right text-ink">{p.uniqueAdded}</td>
                        <td className="py-2 px-3 text-right text-ink-subtle">
                          {p.duplicatesMerged}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* Incomplete Fields Audit */}
          <section className="bg-surface border border-hairline rounded-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-hairline">
              <h3 className="text-base font-semibold text-ink">
                Campos incompletos em animes (dados reais do Kitsu)
              </h3>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 divide-y sm:divide-y-0 sm:divide-x divide-hairline text-xs">
              {(
                [
                  ['Sem sinopse', data.quality.incompleteAnimes.missingDescription],
                  ['Sem idMal', data.quality.incompleteAnimes.missingIdMal],
                  ['Sem capa', data.quality.incompleteAnimes.missingCover],
                  ['Sem banner Kitsu', data.quality.incompleteAnimes.missingKitsuBanner],
                  ['Sem episódios', data.quality.incompleteAnimes.missingEpisodes],
                  ['Sem gêneros', data.quality.incompleteAnimes.missingGenres],
                  ['Sem nota', data.quality.incompleteAnimes.missingScore],
                ] as const
              ).map(([label, count]) => (
                <div key={label} className="p-4">
                  <span className="text-ink-subtle block">{label}</span>
                  <span
                    className={`text-lg font-mono font-semibold tabular-nums mt-1 block ${
                      count > 0 ? 'text-status-warn' : 'text-status-ok'
                    }`}
                  >
                    {count}
                  </span>
                </div>
              ))}
            </div>
          </section>

          {/* Reset Cache */}
          <div className="pt-6 border-t border-hairline flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="text-xs text-ink-muted">
              Limpar cache remove todos os arquivos locais em{' '}
              <code className="font-mono text-ink">data/</code>, checkpoints e partições salvas.
            </div>
            {confirmReset ? (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmReset(false)}
                  className="h-10 px-4 text-xs font-medium bg-surface border border-hairline rounded-md text-ink cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void sendControl('reset')}
                  className="h-10 px-4 text-xs font-semibold bg-status-err text-white rounded-md cursor-pointer"
                >
                  Confirmar limpeza
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={data.isRunning || busy}
                onClick={() => setConfirmReset(true)}
                className="inline-flex items-center gap-1.5 h-10 px-4 text-xs font-medium bg-surface border border-hairline hover:border-status-err text-ink-muted hover:text-status-err rounded-md cursor-pointer disabled:opacity-40"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Limpar cache local
              </button>
            )}
          </div>
        </div>
      )}

      {/* TAB: Exportar (Mobile Friendly!) */}
      {activeTab === 'exportar' && (
        <div className="space-y-8">
          <div className="p-5 bg-surface border border-hairline rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <h2 className="text-lg font-semibold text-ink">
                Pacote ZIP completo para os 4 bancos Turso
              </h2>
              <p className="text-sm text-ink-muted">
                Inclui status honesto de completude ({completenessDisplay.label}),{' '}
                <code className="font-mono text-ink">full-catalog-manifest.json</code>,{' '}
                <code className="font-mono text-ink">manifest.json</code>, arquivos JSON e NDJSON streaming otimizados para celular.
              </p>
            </div>
            <a
              href="/api/export/zip"
              download
              className="inline-flex items-center justify-center gap-2 h-12 px-6 text-sm font-semibold bg-accent hover:bg-accent-hover text-white rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <Archive className="w-4 h-4" />
              Baixar ZIP agora
            </a>
          </div>

          <div className="space-y-8">
            {groupedExports.map((group) => (
              <section key={group.db} className="space-y-3">
                <div className="flex items-baseline justify-between">
                  <h3 className="text-base font-semibold text-ink">{group.label}</h3>
                  <span className="text-xs font-mono text-ink-subtle">
                    pasta: {group.folder}/
                  </span>
                </div>

                <div className="divide-y divide-hairline border border-hairline rounded-lg bg-surface overflow-hidden">
                  {group.files.map((file) => (
                    <div
                      key={file.key}
                      className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-4"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-baseline gap-2.5">
                          <span className="font-mono text-sm font-semibold text-ink">
                            {file.fileName}
                          </span>
                          <span className="text-xs font-mono text-ink-muted tabular-nums">
                            {file.recordCount} registros · {formatBytes(file.sizeBytesNdjson)}
                          </span>
                        </div>
                        <p className="text-xs text-ink-muted">{file.description}</p>
                        <p className="text-[11px] font-mono text-ink-subtle">
                          PK: {file.primaryKey} · FK: {file.foreignKeys.join(', ')}
                        </p>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <a
                          href={`/api/export/json/${file.key}`}
                          download
                          className="inline-flex items-center justify-center gap-1.5 h-11 px-4 text-xs font-medium bg-canvas border border-hairline hover:border-ink-subtle rounded-md text-ink whitespace-nowrap"
                        >
                          <FileJson className="w-3.5 h-3.5" />
                          JSON
                        </a>
                        <a
                          href={`/api/export/ndjson/${file.key}`}
                          download
                          className="inline-flex items-center justify-center gap-1.5 h-11 px-4 text-xs font-medium bg-surface-elevated border border-hairline hover:border-ink-subtle rounded-md text-ink whitespace-nowrap"
                        >
                          <Download className="w-3.5 h-3.5" />
                          NDJSON
                        </a>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
