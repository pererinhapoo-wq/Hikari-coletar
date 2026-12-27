import {
  HeadContent,
  Outlet,
  Scripts,
  createRootRoute,
} from '@tanstack/react-router';
import { PortalShell } from '../components/PortalShell';
import appCss from '../index.css?url';

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1' },
      { title: 'Koma — Portal de Animes & Central de Exportação' },
      {
        name: 'description',
        content:
          'Portal independente de animes com catálogo, personagens, dubladores, estúdios, temporadas, calendário e central de coleta e exportação em JSON, NDJSON e ZIP.',
      },
      { property: 'og:title', content: 'Koma — Portal de Animes' },
      {
        property: 'og:description',
        content:
          'Catálogo independente alimentado pela API AniList com banners do Kitsu e exportação para JSON, NDJSON e ZIP.',
      },
      { property: 'og:type', content: 'website' },
    ],
    links: [
      { rel: 'stylesheet', href: appCss },
      { rel: 'preconnect', href: 'https://fonts.googleapis.com' },
      {
        rel: 'preconnect',
        href: 'https://fonts.gstatic.com',
        crossOrigin: 'anonymous',
      },
      {
        rel: 'stylesheet',
        href: 'https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,600;12..96,700&family=JetBrains+Mono:wght@400;500;600&family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap',
      },
    ],
  }),
  component: RootDocument,
});

function RootDocument() {
  return (
    <html lang="pt-BR" suppressHydrationWarning>
      <head>
        <HeadContent />
      </head>
      <body className="bg-canvas text-ink antialiased">
        <PortalShell>
          <Outlet />
        </PortalShell>
        <Scripts />
      </body>
    </html>
  );
}
