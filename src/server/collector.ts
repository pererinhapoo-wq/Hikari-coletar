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
import { KitsuClient, normalizeKitsuAnime, normalizeKitsuCharacter, normalizeKitsuPerson } from './kitsu';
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
  private kitsu = new KitsuClient();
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
      perPage: 50,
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
      message: `Iniciando coleta otimizada (${opts.scope})...`,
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
    const reqStart = this.kitsu.totalRequests;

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

      job.status = this.pauseRequested ? 'paused' : 'completed';
      job.finishedAt = new Date().toISOString();
      job.message = job.status === 'paused' ? 'Coleta pausada com sucesso.' : 'Coleta concluída com sucesso.';
      this.addLog('info', job.message);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro na execução';
      job.status = this.cancelRequested ? 'cancelled' : 'error';
      job.lastError = msg;
      job.message = `Erro: ${msg}`;
      this.addLog('error', msg);
    } finally {
      job.requestsSent = this.kitsu.totalRequests - reqStart;
      await localStore.persistDatasets();
      await localStore.persistCheckpointsAndJob(job);
      this.abortController = null;
    }
  }

  private async runCatalogCollection(job: CollectorJobState, signal: AbortSignal): Promise<void> {
    let page = job.checkpoint.currentPage;
    const limit = 50;
    let hasMore = true;

    while (hasMore && !this.pauseRequested && !this.cancelRequested) {
      if (job.checkpoint.maxPages && page > job.checkpoint.maxPages) break;
      const offset = (page - 1) * limit;

      const res = await this.kitsu.fetchAnimePage(offset, limit, '-popularityRank', undefined, signal);
      const items = res.data;
      if (items.length === 0) {
        hasMore = false;
        break;
      }

      const includedMap = new Map<string, any>();
      for (const inc of res.included) {
        includedMap.set(`${inc.type}-${inc.id}`, inc);
      }

      for (const raw of items) {
        const anime = normalizeKitsuAnime(raw, includedMap);
        localStore.upsertAnime(anime);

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

      job.currentPage = page;
      job.checkpoint.currentPage = page + 1;
      job.checkpoint.processedItems = job.processedItems;
      this.addLog('info', `Página Kitsu ${page} coletada em lote (${items.length} animes). Total único: ${localStore.animes.size}`);

      await localStore.persistDatasets(['animes']);
      await localStore.persistCheckpointsAndJob(job);

      page++;
      if (items.length < limit) hasMore = false;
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
    let receivedChars = 0;
    let newChars = 0;
    let dupChars = 0;

    let receivedPeople = 0;
    let newPeople = 0;
    let dupPeople = 0;

    let charOffset = 0;
    let hasMoreChars = true;
    while (hasMoreChars && !this.pauseRequested && !this.cancelRequested) {
      const res = await this.kitsu.fetchCharactersPage(charOffset, 50, signal);
      const items = res.data;
      receivedChars += items.length;
      if (items.length === 0) {
        hasMoreChars = false;
        break;
      }
      for (const raw of items) {
        const c = normalizeKitsuCharacter(raw);
        if (localStore.personagens.has(c.id)) {
          dupChars++;
          localStore.personagens.set(c.id, { ...localStore.personagens.get(c.id)!, ...c });
        } else {
          newChars++;
          localStore.personagens.set(c.id, c);
        }
        job.processedItems++;
      }
      charOffset += items.length;
      if (items.length < 50 || charOffset >= res.meta.count) {
        hasMoreChars = false;
      }
    }

    let peopleOffset = 0;
    let hasMorePeople = true;
    while (hasMorePeople && !this.pauseRequested && !this.cancelRequested) {
      const res = await this.kitsu.fetchPeoplePage(peopleOffset, 50, signal);
      const items = res.data;
      receivedPeople += items.length;
      if (items.length === 0) {
        hasMorePeople = false;
        break;
      }
      for (const raw of items) {
        const p = normalizeKitsuPerson(raw);
        if (localStore.pessoas.has(p.id)) {
          dupPeople++;
          localStore.pessoas.set(p.id, { ...localStore.pessoas.get(p.id)!, ...p });
        } else {
          newPeople++;
          localStore.pessoas.set(p.id, p);
        }
        job.processedItems++;
      }
      peopleOffset += items.length;
      if (items.length < 50 || peopleOffset >= res.meta.count) {
        hasMorePeople = false;
      }
    }

    // Also collect character and person castings for top animes
    const animeIds = Array.from(localStore.animes.keys()).slice(0, 50); // Top 50 animes for castings
    for (const animeId of animeIds) {
      if (this.pauseRequested || this.cancelRequested) break;
      const castingRes = await this.kitsu.fetchCastingsForAnime(animeId, signal);
      for (const inc of castingRes.included) {
        if (inc.type === 'characters') {
          receivedChars++;
          const c = normalizeKitsuCharacter(inc);
          if (localStore.personagens.has(c.id)) {
            dupChars++;
          } else {
            newChars++;
            localStore.personagens.set(c.id, c);
          }
        } else if (inc.type === 'people') {
          receivedPeople++;
          const p = normalizeKitsuPerson(inc);
          if (localStore.pessoas.has(p.id)) {
            dupPeople++;
          } else {
            newPeople++;
            localStore.pessoas.set(p.id, p);
          }
        }
      }
    }

    if (receivedChars === 0 && receivedPeople === 0 && localStore.animes.size > 0) {
      throw new Error('A coleta de entidades Kitsu retornou zero registros inesperadamente da API.');
    }

    this.addLog(
      'info',
      `Entidades Kitsu coletadas — Personagens [Recebidos: ${receivedChars}, Novos: ${newChars}, Duplicados: ${dupChars}], Pessoas [Recebidos: ${receivedPeople}, Novos: ${newPeople}, Duplicados: ${dupPeople}].`,
    );

    await localStore.persistDatasets(['personagens', 'pessoas']);
  }
}

export const collectorManager = new CollectorManager();
