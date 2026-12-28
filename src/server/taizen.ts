/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

const TAIZEN_GRAPHQL = 'https://taizen.moe/api/graphql';

export interface TaizenScheduleItem {
  airingAt: number;
  episode: {
    number: number;
    title: {
      romaji?: string | null;
      english?: string | null;
      native?: string | null;
    } | null;
  };
  anime: {
    id: string | number;
    idMal?: number | null;
    title: {
      romaji?: string | null;
      english?: string | null;
      native?: string | null;
    } | null;
  };
}

export class TaizenClient {
  public async fetchAiringSchedule(from: number, to: number, signal?: AbortSignal): Promise<TaizenScheduleItem[]> {
    const query = `
      query GetSchedule($from: Int!, $to: Int!) {
        airingSchedule(from: $from, to: $to, page: 1, perPage: 100) {
          items {
            airingAt
            episode {
              number
              title {
                romaji
                english
                native
              }
            }
            anime {
              id
              idMal
              title {
                romaji
                english
                native
              }
            }
          }
        }
      }
    `;

    try {
      const res = await fetch(TAIZEN_GRAPHQL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'Mozilla/5.0 (KomaAnimePortal/1.0)',
        },
        body: JSON.stringify({
          query,
          variables: { from, to },
        }),
        signal,
      });

      if (!res.ok) return [];
      const json = (await res.json()) as {
        data?: {
          airingSchedule?: {
            items?: TaizenScheduleItem[];
          };
        };
      };
      return json?.data?.airingSchedule?.items ?? [];
    } catch {
      return [];
    }
  }
}
