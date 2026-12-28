/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs';
import { PassThrough } from 'node:stream';
import readline from 'node:readline';
import { ZipArchive } from 'archiver';
import {
  TURSO_EXPORT_MAP,
  type DatasetKey,
} from '../lib/types';
import { getDatasetFilePath, localStore } from './storage';

function nodeStreamToWebReadable(nodeStream: NodeJS.ReadableStream): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      nodeStream.on('data', (chunk: Buffer | string) => {
        if (typeof chunk === 'string') {
          controller.enqueue(new TextEncoder().encode(chunk));
        } else {
          controller.enqueue(new Uint8Array(chunk));
        }
      });
      nodeStream.on('end', () => controller.close());
      nodeStream.on('error', (err) => controller.error(err));
    },
    cancel() {
      if ('destroy' in nodeStream && typeof nodeStream.destroy === 'function') {
        nodeStream.destroy();
      }
    },
  });
}

/**
 * Streams NDJSON directly from disk/blobs with constant memory footprint.
 */
export async function createNdjsonResponse(key: DatasetKey): Promise<Response> {
  await localStore.ensureLoaded();
  await localStore.persistDatasets([key]);
  const filePath = getDatasetFilePath(key);
  const fileName = `${key}.ndjson`;

  if (!fs.existsSync(filePath)) {
    try {
      fs.writeFileSync(filePath, '', 'utf8');
    } catch {}
  }

  const stream = fs.createReadStream(filePath);
  return new Response(nodeStreamToWebReadable(stream), {
    status: 200,
    headers: {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Content-Disposition': `attachment; filename="${fileName}"`,
      'Cache-Control': 'no-store',
    },
  });
}

/**
 * Transforms an NDJSON file on disk into a valid JSON array stream line-by-line
 * without buffering the entire dataset in RAM.
 */
function createJsonArrayPassThrough(filePath: string): PassThrough {
  const pass = new PassThrough();

  void (async () => {
    try {
      pass.write('[\n');
      if (fs.existsSync(filePath)) {
        const input = fs.createReadStream(filePath, { encoding: 'utf8' });
        const rl = readline.createInterface({ input, crlfDelay: Infinity });
        let first = true;
        for await (const line of rl) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          if (!first) pass.write(',\n');
          first = false;
          if (!pass.write(trimmed)) {
            await new Promise<void>((res) => pass.once('drain', res));
          }
        }
      }
      pass.write('\n]\n');
      pass.end();
    } catch (err) {
      pass.destroy(err instanceof Error ? err : new Error('Erro ao gerar JSON'));
    }
  })();

  return pass;
}

export async function createJsonResponse(key: DatasetKey): Promise<Response> {
  await localStore.ensureLoaded();
  await localStore.persistDatasets([key]);
  const filePath = getDatasetFilePath(key);
  const fileName = `${key}.json`;

  if (key === 'public-read') {
    const snapshot = localStore.getPublicSnapshot();
    const json = JSON.stringify(snapshot, null, 2);
    return new Response(json, {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="${fileName}"`,
        'Cache-Control': 'no-store',
      },
    });
  }

  const pass = createJsonArrayPassThrough(filePath);
  return new Response(nodeStreamToWebReadable(pass), {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="${fileName}"`,
      'Cache-Control': 'no-store',
    },
  });
}

function buildManifestJson(): string {
  const quality = localStore.getQualityReport();
  const descriptors = localStore.getExportDescriptors();
  return JSON.stringify(
    {
      portal: 'Koma — Portal Independente de Animes',
      exportedAt: new Date().toISOString(),
      sources: {
        primary: 'Kitsu API (https://kitsu.io/api/edge)',
        complementaryCalendar: 'Taizen GraphQL API (https://taizen.moe/api/graphql)',
      },
      tursoDatabases: {
        'hikari-catalog-principal': {
          folder: '01-catalog-principal',
          files: descriptors.filter((d) => d.tursoDb === 'hikari-catalog-principal'),
        },
        'hikari-entities': {
          folder: '02-entities',
          files: descriptors.filter((d) => d.tursoDb === 'hikari-entities'),
        },
        'hikari-episodes': {
          folder: '03-episodes',
          files: descriptors.filter((d) => d.tursoDb === 'hikari-episodes'),
        },
        'hikari-public-read': {
          folder: '04-public-read',
          files: descriptors.filter((d) => d.tursoDb === 'hikari-public-read'),
        },
      },
      qualitySummary: {
        completenessStatus: quality.completenessStatus,
        catalogCoverage: quality.catalogCoverage,
        totals: quality.totals,
        duplicatesDetected: quality.duplicatesDetected,
        incompleteAnimes: quality.incompleteAnimes,
        kitsuCoverage: quality.kitsuCoverage,
        orphanChecks: quality.orphanChecks,
      },
      apiLimitationsNote: localStore.fullCatalogManifest.apiLimitationsNote,
    },
    null,
    2,
  );
}

function buildImportReadme(): string {
  return `# Pacote de Exportação — Koma -> Turso (Hikari)

Este pacote contém dados coletados do **Kitsu** (fonte principal) e **Taizen** (calendário e episódios de hoje), organizados nas quatro pastas correspondentes aos bancos Turso previstos:

1. \`01-catalog-principal/\` → **hikari-catalog-principal**
   - \`animes.ndjson\` / \`animes.json\` (chave primária: \`id\` do AniList; preserva \`idMal\`).
2. \`02-entities/\` → **hikari-entities**
   - \`personagens.ndjson\` / \`personagens.json\`
   - \`pessoas.ndjson\` / \`pessoas.json\`
   - \`dubladores.ndjson\` / \`dubladores.json\` (\`staffId\` aponta para \`pessoas.id\`)
   - \`estudios.ndjson\` / \`estudios.json\` (\`isAnimationStudio\` diferencia estúdios de produtoras)
   - \`relacoes.ndjson\` / \`relacoes.json\` (arestas N:N preservando vínculos e idiomas)
3. \`03-episodes/\` → **hikari-episodes**
   - \`temporadas.ndjson\` / \`temporadas.json\` (agrupamentos derivados de \`seasonYear\` + \`season\`)
   - \`episodios.ndjson\` / \`episodios.json\` (total, duração, \`nextAiringEpisode\`, \`streamingEpisodes\`)
   - \`calendario.ndjson\` / \`calendario.json\` (\`airingSchedules\` com timestamps Unix)
4. \`04-public-read/\` → **hikari-public-read**
   - \`public-read.ndjson\` / \`public-read.json\` / \`public-read-snapshot.json\`

## Ordem recomendada de importação
1. \`animes\` e \`estudios\`
2. \`personagens\`, \`pessoas\` e \`dubladores\`
3. \`relacoes\`
4. \`temporadas\`, \`episodios\` e \`calendario\`
5. \`public-read\`

Consulte \`manifest.json\` para contagens exatas, chaves estrangeiras e auditoria de qualidade.
`;
}

/**
 * Streams a complete ZIP archive directly to HTTP response using archiver v8 ZipArchive.
 */
export async function createTursoZipResponse(): Promise<Response> {
  await localStore.ensureLoaded();
  await localStore.persistDatasets();
  const stamp = new Date().toISOString().slice(0, 10);
  const fileName = `koma-turso-export-${stamp}.zip`;

  const pass = new PassThrough();
  const archive = new ZipArchive({ zlib: { level: 6 } });

  archive.on('error', (err) => {
    pass.destroy(err);
  });

  archive.pipe(pass);

  archive.append(buildManifestJson(), { name: 'manifest.json' });
  archive.append(buildImportReadme(), { name: 'README-IMPORTACAO-TURSO.md' });
  archive.append(JSON.stringify(localStore.getQualityReport(), null, 2), {
    name: 'quality-report.json',
  });
  archive.append(JSON.stringify(localStore.fullCatalogManifest, null, 2), {
    name: 'full-catalog-manifest.json',
  });

  for (const entry of TURSO_EXPORT_MAP) {
    const filePath = getDatasetFilePath(entry.key);
    const baseName = `${entry.tursoFolder}/${entry.fileName}`;

    if (fs.existsSync(filePath)) {
      archive.file(filePath, { name: `${baseName}.ndjson` });
    } else {
      archive.append('', { name: `${baseName}.ndjson` });
    }

    if (entry.key === 'public-read') {
      archive.append(JSON.stringify(localStore.getPublicSnapshot(), null, 2), {
        name: `${baseName}.json`,
      });
    } else {
      archive.append(createJsonArrayPassThrough(filePath), {
        name: `${baseName}.json`,
      });
    }
  }

  void archive.finalize();

  return new Response(nodeStreamToWebReadable(pass), {
    status: 200,
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="${fileName}"`,
      'Cache-Control': 'no-store',
    },
  });
}
