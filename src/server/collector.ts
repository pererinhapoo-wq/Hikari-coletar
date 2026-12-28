/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type {
  CollectorJobScope,
  CollectorJobState,
  CollectorLogEntry,
  CheckpointState,
} from '../lib/types';
import {
  KITSU_DEFAULT_CONCURRENCY,
  KITSU_MAX_PAGE_LIMIT,
  KitsuClient,
  normalizeKitsuAnime,
  normalizeKitsuCharacter,
  normalizeKitsuPerson,
} from './kitsu';
import { TaizenClient } from './taizen';
import { localStore } from './storage';

export interface StartJobOptions {
  scope: CollectorJobScope;
  maxPages?: number;
  perPage?: number;
  resume?: boolean;
  maxItems?: number;
}

class CollectorManager {
  private kitsu = new KitsuClient({ maxConcurrency: KITSU_DEFAULT_CONCURRENCY });
  private taizen = new TaizenClient();
  private abortController: AbortController | null = null;
  private activeJob: CollectorJobState | null = null;
  private pauseRequested = false;
  private cancelRequested = false;

  public async getStatus(): Promise<{
    job: CollectorJobState | null;
    checkpoints: Partial<Record<CollectorJobScope, CheckpointState>>;
    rateLimit: { limit: number; remaining: number; resetAt: number };
    isRunning: boolean;
    fullCatalogManifest: any;
  }> {
    await localStore.ensureLoaded();
    const job = this.activeJob ?? localStore.lastJobState;
    return {
      job,
      checkpoints: localStore.checkpoints,
      rateLimit: { ...this.kitsu.lastRateLimit },
      isRunning: Boolean(this.activeJob && this.activeJob.status === 'running'),
      fullCatalogManifest: localStore.fullCatalogManifest,
    };
  }

  public pause(): boolean {
    if (!this.activeJob || this.activeJob.status !== 'running') return false;
    this.pauseRequested = true;
    this.addLog('warn', 'Pausa solicitada — salvando progresso.');
    return true;
  }

  public cancel(): boolean {
    if (!this.activeJob || this.activeJob.status !== 'running') return false;
    this.cancelRequested = true;
    this.abortController?.abort();
    this.addLog('warn', 'Cancelamento solicitado.');
    return true;
  }

  private addLog(level: CollectorLogEntry['level'], message: string): void {
    if (!this.activeJob) return;
    this.activeJob.logs.unshift({
      at: new Date().toISOString(),
      level,
      message,
    });
    if (this.activeJob.logs.length > 50) this.activeJob.logs.length = 50;
    this.activeJob.updatedAt = new Date().toISOString();
  }

  public async startJob(opts: StartJobOptions): Promise<CollectorJobState> {
    await localStore.ensureLoaded();
    if (this.activeJob && this.activeJob.status === 'running') {
      throw new Error('Já existe uma coleta em andamento.');
    }

    const nowIso = new Date().toISOString();
    const existingCp = opts.resume ? localStore.checkpoints[opts.scope] : undefined;

    const checkpoint: CheckpointState = existingCp || {
      scope: opts.scope,
      currentPage: 1,
      lastPage: null,
      perPage: 20,
      maxPages: opts.maxPages ?? null,
      processedItems: 0,
      failedPages: [],
      cursorIds: [],
      cursorIndex: 0,
      charPage: 1,
      staffPage: 1,
      updatedAt: nowIso,
    };

    const job: CollectorJobState = {
      id: `job-${Date.now()}`,
      scope: opts.scope,
      status: 'running',
      startedAt: nowIso,
      updatedAt: nowIso,
      finishedAt: null,
      currentPage: checkpoint.currentPage,
      totalPages: checkpoint.lastPage,
      processedItems: checkpoint.processedItems,
      targetItems: opts.maxItems ?? null,
      requestsSent: 0,
      retries: 0,
      duplicatesMerged: 0,
      rateLimitRemaining: this.kitsu.lastRateLimit.remaining,
      rateLimitResetAt: this.kitsu.lastRateLimit.resetAt,
      lastError: null,
      message: `Iniciando coleta (${opts.scope})...`,
      isCompleteResult: false,
      pendingSummary: null,
      checkpoint,
      logs: [],
    };

    this.activeJob = job;
    this.pauseRequested = false;
    this.cancelRequested = false;
    this.abortController = new AbortController();

    this.addLog('info', job.message);
    await localStore.persistCheckpointsAndJob(job);

    void this.executeJob(job);
    return job;
  }

  private async executeJob(job: CollectorJobState): Promise<void> {
    const signal = this.abortController!.signal;
    const statsStart = this.kitsu.getStats();

    try {
      if (job.scope === 'full_catalog' || job.scope === 'catalog') {
        await this.runCatalogCollection(job, signal);
      } else if (job.scope === 'calendar') {
        await this.runCalendarCollection(job, signal);
      } else if (job.scope === 'entities') {
        await this.runEntitiesCollection(job, signal);
      } else {
        await this.runCatalogCollection(job, signal);
      }

      const failedCount = job.checkpoint.failedPages.length;
      const reachedMaxPages = Boolean(
        job.checkpoint.maxPages && job.currentPage >= job.checkpoint.maxPages && job.totalPages && job.checkpoint.maxPages < job.totalPages,
      );

      if (this.pauseRequested) {
        job.status = 'paused';
        job.isCompleteResult = false;
        job.pendingSummary = `Páginas com falha: ${failedCount}. Próxima página: ${job.checkpoint.currentPage}.`;
        job.message = `Coleta pausada com checkpoint salvo. ${job.pendingSummary}`;
      } else if (failedCount > 0 || reachedMaxPages) {
        job.status = 'partial';
        job.isCompleteResult = false;
        job.pendingSummary = `Páginas com falha: ${failedCount}${reachedMaxPages ? ` · limitado a ${job.checkpoint.maxPages} páginas` : ''}.`;
        job.message = `Coleta parcial concluída. ${job.pendingSummary}`;
      } else {
        job.status = 'completed';
        job.isCompleteResult = true;
        job.pendingSummary = null;
        job.message = 'Coleta concluída com sucesso.';
      }
      this.addLog(failedCount > 0 ? 'warn' : 'info', job.message);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro na execução';
      job.status = this.cancelRequested ? 'cancelled' : 'error';
      job.isCompleteResult = false;
      job.lastError = msg;
      job.message = `Erro: ${msg}`;
      this.addLog('error', msg);
    } finally {
      const statsEnd = this.kitsu.getStats();
      job.requestsSent = statsEnd.totalRequests - statsStart.totalRequests;
      job.retries = statsEnd.totalRetries - statsStart.totalRetries;
      job.rateLimitRemaining = this.kitsu.lastRateLimit.remaining;
      job.rateLimitResetAt = this.kitsu.lastRateLimit.resetAt;
      job.finishedAt = job.status === 'paused' ? null : new Date().toISOString();
      await localStore.persistDatasets();
      await localStore.persistCheckpointsAndJob(job);
      this.abortController = null;
    }
  }

  private async runCatalogCollection(job: CollectorJobState, signal: AbortSignal): Promise<void> {
    const limit = KITSU_MAX_PAGE_LIMIT; // Kitsu max limit is strictly 20
    const maxPages = job.checkpoint.maxPages;
    const statsStart = this.kitsu.getStats();

    // Retry previously failed pages first before advancing cursor
    const pendingRetryPages = Array.from(new Set(job.checkpoint.failedPages)).sort((a, b) => a - b);
    job.checkpoint.failedPages = [];

    const ingestAnimePage = (
      page: number,
      items: any[],
      included: any[],
    ): { newAnimes: number; dupAnimes: number } => {
      const includedMap = new Map<string, any>();
      for (const inc of included) {
        includedMap.set(`${inc.type}-${inc.id}`, inc);
        if (inc.type === 'categories' && inc.attributes?.title) {
          localStore.upsertTag({
            id: inc.id,
            name: inc.attributes.title,
            slug: inc.attributes.slug || String(inc.id),
            totalMediaCount: inc.attributes.totalMediaCount ?? 0,
            collectedAt: new Date().toISOString(),
          });
        }
        if (inc.type === 'producers' && inc.attributes?.name) {
          const studioId = parseInt(inc.id, 10);
          if (Number.isFinite(studioId)) {
            localStore.upsertStudio({
              id: studioId,
              source: 'anilist',
              name: inc.attributes.name,
              isAnimationStudio: true,
              siteUrl: `https://kitsu.io/producers/${inc.attributes.slug || inc.id}`,
              favourites: null,
              mediaIds: [],
              collectedAt: new Date().toISOString(),
            });
          }
        }
      }

      let newAnimes = 0;
      let dupAnimes = 0;

      for (const raw of items) {
        const anime = normalizeKitsuAnime(raw, includedMap);
        const inserted = localStore.upsertAnime(anime);
        if (inserted) {
          newAnimes++;
        } else {
          dupAnimes++;
          job.duplicatesMerged++;
        }

        // Preserve anime -> tag and anime -> studio relationships without extra requests
        const relCats = raw.relationships?.categories?.data || [];
        for (const catRef of relCats) {
          const relId = `${anime.id}-${catRef.id}`;
          if (!localStore.animeTags.has(relId)) {
            localStore.animeTags.set(relId, {
              id: relId,
              animeId: anime.id,
              tagId: catRef.id,
            });
          }
        }

        for (const studioId of anime.studioIds) {
          const existingStudio = localStore.estudios.get(studioId);
          if (existingStudio && !existingStudio.mediaIds.includes(anime.id)) {
            existingStudio.mediaIds.push(anime.id);
          }
          const relId = `ms-${anime.id}-${studioId}`;
          if (!localStore.relacoes.has(relId)) {
            localStore.relacoes.set(relId, {
              id: relId,
              kind: 'media_studio',
              mediaId: anime.id,
              characterId: null,
              staffId: null,
              studioId,
              targetMediaId: null,
              role: 'PRODUCER',
              language: null,
              isMain: anime.mainStudioIds.includes(studioId),
              relationType: null,
            });
          }
        }

        if (raw.attributes?.coverImage) {
          localStore.kitsuBanners.set(anime.id, {
            anilistId: anime.id,
            idMal: anime.idMal,
            kitsuId: raw.id,
            slug: raw.attributes?.slug ?? null,
            matchMethod: 'title_search',
            coverImage: {
              tiny: raw.attributes.coverImage.tiny ?? null,
              small: raw.attributes.coverImage.small ?? null,
              large: raw.attributes.coverImage.large ?? null,
              original: raw.attributes.coverImage.original ?? null,
            },
            checkedAt: new Date().toISOString(),
          });
        }

        job.processedItems++;
      }

      if (page > job.currentPage) job.currentPage = page;
      return { newAnimes, dupAnimes };
    };

    const runBatch = async (pages: number[]): Promise<{ sawEnd: boolean; totalCount: number | null }> => {
      const results = await Promise.all(
        pages.map(async (p) => {
          const offset = (p - 1) * limit;
          const res = await this.kitsu.fetchAnimePage(offset, limit, '-popularityRank', undefined, signal);
          return { page: p, res };
        }),
      );

      let sawEnd = false;
      let totalCount: number | null = null;
      let batchReceived = 0;
      let batchNew = 0;
      let batchDup = 0;
      let batchFailed = 0;

      for (const { page, res } of results) {
        if (!res.ok) {
          batchFailed++;
          if (!job.checkpoint.failedPages.includes(page)) {
            job.checkpoint.failedPages.push(page);
          }
          job.lastError = res.error || `Falha na página Kitsu ${page}`;
          this.addLog('warn', `Falha na página Kitsu ${page}: ${job.lastError} (registrada para retentativa).`);
          continue;
        }

        if (res.meta.count > 0) {
          totalCount = res.meta.count;
          const computedTotalPages = Math.ceil(res.meta.count / limit);
          job.totalPages = computedTotalPages;
          job.checkpoint.lastPage = computedTotalPages;
        }

        if (res.data.length === 0) {
          sawEnd = true;
          continue;
        }

        batchReceived += res.data.length;
        const { newAnimes, dupAnimes } = ingestAnimePage(page, res.data, res.included);
        batchNew += newAnimes;
        batchDup += dupAnimes;

        const offset = (page - 1) * limit;
        if (res.data.length < limit || (res.meta.count > 0 && offset + res.data.length >= res.meta.count)) {
          sawEnd = true;
        }
      }

      job.checkpoint.processedItems = job.processedItems;
      job.checkpoint.updatedAt = new Date().toISOString();
      const s = this.kitsu.getStats();
      job.requestsSent = s.totalRequests - statsStart.totalRequests;
      job.retries = s.totalRetries - statsStart.totalRetries;
      job.rateLimitRemaining = this.kitsu.lastRateLimit.remaining;

      this.addLog(
        batchFailed > 0 ? 'warn' : 'info',
        `Lote Kitsu [${pages[0]}–${pages[pages.length - 1]}] (conc=${s.effectiveConcurrency}): recebidos=${batchReceived}, novos=${batchNew}, duplicados=${batchDup}, falhas=${batchFailed}. Total único=${localStore.animes.size}`,
      );

      await localStore.persistDatasets(['animes', 'tags', 'anime-tags', 'estudios', 'relacoes']);
      await localStore.persistCheckpointsAndJob(job);

      return { sawEnd, totalCount };
    };

    // 1. Retry pending failed pages in bounded batches
    if (pendingRetryPages.length > 0 && !this.pauseRequested && !this.cancelRequested) {
      const batchSize = Math.max(1, this.kitsu.getConcurrency());
      for (let i = 0; i < pendingRetryPages.length && !this.pauseRequested && !this.cancelRequested; i += batchSize) {
        await runBatch(pendingRetryPages.slice(i, i + batchSize));
      }
    }

    // 2. Continue forward pagination with bounded concurrency
    let nextPage = Math.max(1, job.checkpoint.currentPage);
    let hasMore = true;

    while (hasMore && !this.pauseRequested && !this.cancelRequested) {
      if (maxPages && nextPage > maxPages) break;

      const batchSize = Math.max(1, this.kitsu.getConcurrency());
      const pages: number[] = [];
      for (let i = 0; i < batchSize; i++) {
        const candidate = nextPage + i;
        if (maxPages && candidate > maxPages) break;
        if (job.checkpoint.lastPage && candidate > job.checkpoint.lastPage) break;
        pages.push(candidate);
      }

      if (pages.length === 0) {
        hasMore = false;
        break;
      }

      const { sawEnd } = await runBatch(pages);
      nextPage = pages[pages.length - 1] + 1;
      job.checkpoint.currentPage = nextPage;
      await localStore.persistCheckpointsAndJob(job);

      if (sawEnd || (job.checkpoint.lastPage && nextPage > job.checkpoint.lastPage)) {
        hasMore = false;
      }
    }
  }

  private async runCalendarCollection(job: CollectorJobState, signal: AbortSignal): Promise<void> {
    const now = Math.floor(Date.now() / 1000);
    const windowSec = 86400 * 30;
    const items = await this.taizen.fetchAiringSchedule(now, now + windowSec, signal);

    for (const item of items) {
      const id = `${item.anime.id}-${item.airingAt}`;
      localStore.calendario.set(id, {
        id,
        animeId: Number(item.anime.id) || 0,
        airingAt: item.airingAt,
        episodeNumber: item.episode?.number ?? 1,
        episodeTitle: item.episode?.title?.romaji || item.episode?.title?.english || null,
        animeTitle: item.anime.title?.romaji || item.anime.title?.english || 'Anime',
        collectedAt: new Date().toISOString(),
      });
      job.processedItems++;
    }

    const todayStart = Math.floor(new Date().setHours(0,0,0,0) / 1000);
    const todayEnd = todayStart + 86400;
    const todayItems = items.filter(i => i.airingAt >= todayStart && i.airingAt <= todayEnd);
    for (const item of todayItems) {
      const id = `today-${item.anime.id}-${item.airingAt}`;
      localStore.episodiosHoje.set(id, {
        id,
        animeId: Number(item.anime.id) || 0,
        airingAt: item.airingAt,
        episodeNumber: item.episode?.number ?? 1,
        title: item.episode?.title?.romaji || null,
        animeTitle: item.anime.title?.romaji || 'Anime',
      });
    }

    this.addLog('info', `Calendário Taizen coletado: ${items.length} transmissões.`);
    await localStore.persistDatasets(['calendario', 'episodios-hoje']);
  }

  private async runEntitiesCollection(job: CollectorJobState, signal: AbortSignal): Promise<void> {
    const limit = KITSU_MAX_PAGE_LIMIT; // Kitsu max limit is strictly 20
    const statsStart = this.kitsu.getStats();

    let receivedChars = 0;
    let newChars = 0;
    let dupChars = 0;
    let failedCharPages = 0;

    let receivedPeople = 0;
    let newPeople = 0;
    let dupPeople = 0;
    let failedPeoplePages = 0;

    // 1. Characters (sequential by category to avoid cross-category overload)
    let charPage = Math.max(1, job.checkpoint.charPage ?? 1);
    let charTotalPages: number | null = null;
    let hasMoreChars = true;

    while (hasMoreChars && !this.pauseRequested && !this.cancelRequested) {
      const batchSize = Math.max(1, this.kitsu.getConcurrency());
      const pages: number[] = [];
      for (let i = 0; i < batchSize; i++) {
        const p = charPage + i;
        if (charTotalPages && p > charTotalPages) break;
        pages.push(p);
      }
      if (pages.length === 0) break;

      const results = await Promise.all(
        pages.map(async (p) => ({
          page: p,
          res: await this.kitsu.fetchCharactersPage((p - 1) * limit, limit, signal),
        })),
      );

      let sawEnd = false;
      for (const { page, res } of results) {
        if (!res.ok) {
          failedCharPages++;
          if (!job.checkpoint.failedPages.includes(page)) {
            job.checkpoint.failedPages.push(page);
          }
          job.lastError = res.error || `Falha em personagens página ${page}`;
          this.addLog('warn', `Falha em personagens pág. ${page}: ${job.lastError}`);
          continue;
        }
        if (res.meta.count > 0) {
          charTotalPages = Math.ceil(res.meta.count / limit);
        }
        if (res.data.length === 0) {
          sawEnd = true;
          continue;
        }
        receivedChars += res.data.length;
        for (const raw of res.data) {
          const c = normalizeKitsuCharacter(raw);
          const inserted = localStore.upsertCharacter(c);
          if (inserted) newChars++;
          else {
            dupChars++;
            job.duplicatesMerged++;
          }
          job.processedItems++;
        }
        const offset = (page - 1) * limit;
        if (res.data.length < limit || (res.meta.count > 0 && offset + res.data.length >= res.meta.count)) {
          sawEnd = true;
        }
      }

      charPage = pages[pages.length - 1] + 1;
      job.checkpoint.charPage = charPage;
      job.checkpoint.processedItems = job.processedItems;
      job.checkpoint.updatedAt = new Date().toISOString();
      await localStore.persistDatasets(['personagens']);
      await localStore.persistCheckpointsAndJob(job);

      if (sawEnd || (charTotalPages && charPage > charTotalPages)) {
        hasMoreChars = false;
      }
    }

    // 2. People (starts after characters completes/pauses check to avoid cross-category concurrency)
    let staffPage = Math.max(1, job.checkpoint.staffPage ?? 1);
    let peopleTotalPages: number | null = null;
    let hasMorePeople = true;

    while (hasMorePeople && !this.pauseRequested && !this.cancelRequested) {
      const batchSize = Math.max(1, this.kitsu.getConcurrency());
      const pages: number[] = [];
      for (let i = 0; i < batchSize; i++) {
        const p = staffPage + i;
        if (peopleTotalPages && p > peopleTotalPages) break;
        pages.push(p);
      }
      if (pages.length === 0) break;

      const results = await Promise.all(
        pages.map(async (p) => ({
          page: p,
          res: await this.kitsu.fetchPeoplePage((p - 1) * limit, limit, signal),
        })),
      );

      let sawEnd = false;
      for (const { page, res } of results) {
        if (!res.ok) {
          failedPeoplePages++;
          if (!job.checkpoint.failedPages.includes(page)) {
            job.checkpoint.failedPages.push(page);
          }
          job.lastError = res.error || `Falha em pessoas página ${page}`;
          this.addLog('warn', `Falha em pessoas pág. ${page}: ${job.lastError}`);
          continue;
        }
        if (res.meta.count > 0) {
          peopleTotalPages = Math.ceil(res.meta.count / limit);
        }
        if (res.data.length === 0) {
          sawEnd = true;
          continue;
        }
        receivedPeople += res.data.length;
        for (const raw of res.data) {
          const p = normalizeKitsuPerson(raw);
          const inserted = localStore.upsertPerson(p);
          if (inserted) newPeople++;
          else {
            dupPeople++;
            job.duplicatesMerged++;
          }
          job.processedItems++;
        }
        const offset = (page - 1) * limit;
        if (res.data.length < limit || (res.meta.count > 0 && offset + res.data.length >= res.meta.count)) {
          sawEnd = true;
        }
      }

      staffPage = pages[pages.length - 1] + 1;
      job.checkpoint.staffPage = staffPage;
      job.checkpoint.processedItems = job.processedItems;
      job.checkpoint.updatedAt = new Date().toISOString();
      await localStore.persistDatasets(['pessoas']);
      await localStore.persistCheckpointsAndJob(job);

      if (sawEnd || (peopleTotalPages && staffPage > peopleTotalPages)) {
        hasMorePeople = false;
      }
    }

    const statsEnd = this.kitsu.getStats();
    job.requestsSent = statsEnd.totalRequests - statsStart.totalRequests;
    job.retries = statsEnd.totalRetries - statsStart.totalRetries;

    if (receivedChars === 0 && receivedPeople === 0 && !this.pauseRequested && !this.cancelRequested) {
      throw new Error('A coleta de entidades Kitsu retornou zero registros da API.');
    }

    this.addLog(
      failedCharPages > 0 || failedPeoplePages > 0 ? 'warn' : 'info',
      `Entidades Kitsu (conc=${statsEnd.effectiveConcurrency}) — Personagens [Rec: ${receivedChars}, Novos: ${newChars}, Dup: ${dupChars}, Falhas: ${failedCharPages}], Pessoas [Rec: ${receivedPeople}, Novos: ${newPeople}, Dup: ${dupPeople}, Falhas: ${failedPeoplePages}].`,
    );
  }
}

export const collectorManager = new CollectorManager();
