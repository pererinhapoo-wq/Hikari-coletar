import { useState, type ReactNode } from 'react';
import { Link, useNavigate, useRouterState } from '@tanstack/react-router';
import { Menu, Search, X } from 'lucide-react';

const NAV_ITEMS = [
  { label: 'Catálogo', to: '/catalogo' },
  { label: 'Temporada', to: '/temporada' },
  { label: 'Calendário', to: '/calendario' },
  { label: 'Entidades', to: '/personagens' },
  { label: 'Central', to: '/admin' },
] as const;

export function PortalShell({ children }: { children: ReactNode }) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchText, setSearchText] = useState('');
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });

  const isEntidadesActive =
    pathname.startsWith('/personagens') ||
    pathname.startsWith('/personagem/') ||
    pathname.startsWith('/pessoas') ||
    pathname.startsWith('/estudios') ||
    pathname.startsWith('/generos');

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchText.trim();
    setSearchOpen(false);
    setMobileOpen(false);
    void navigate({ to: '/buscar', search: q ? { q } : {} });
  };

  return (
    <div className="min-h-screen flex flex-col bg-canvas text-ink">
      {/* Top Bar Contract: 3 zones — Wordmark, 5 nav links, 1 primary action */}
      <header className="sticky top-0 z-40 h-16 border-b border-hairline bg-canvas/90 backdrop-blur-md">
        <div className="max-w-[1360px] mx-auto h-full px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-8">
          <Link
            to="/"
            className="font-display text-xl font-bold tracking-tight text-ink whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded"
          >
            Koma
          </Link>

          <nav
            aria-label="Navegação principal"
            className="hidden md:flex items-center gap-7 text-sm font-medium"
          >
            {NAV_ITEMS.map((item) => {
              const active =
                item.to === '/personagens'
                  ? isEntidadesActive
                  : pathname === item.to || pathname.startsWith(`${item.to}/`);
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  className={`relative py-1 whitespace-nowrap shrink-0 transition-colors duration-150 ${
                    active ? 'text-ink' : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  {item.label}
                  {active && (
                    <span className="absolute inset-x-0 -bottom-[21px] h-[2px] bg-accent" />
                  )}
                </Link>
              );
            })}
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-ink bg-surface border border-hairline hover:border-ink-subtle rounded-md transition-colors duration-150 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent cursor-pointer"
            >
              <Search className="w-3.5 h-3.5" />
              <span>Buscar</span>
            </button>

            <button
              type="button"
              aria-label={mobileOpen ? 'Fechar menu' : 'Abrir menu'}
              onClick={() => setMobileOpen((prev) => !prev)}
              className="md:hidden inline-flex items-center justify-center w-10 h-10 rounded-md border border-hairline bg-surface text-ink"
            >
              {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {/* Mobile Drawer */}
        {mobileOpen && (
          <div className="md:hidden border-b border-hairline bg-surface px-4 py-4 space-y-1">
            {NAV_ITEMS.map((item) => (
              <Link
                key={item.to}
                to={item.to}
                onClick={() => setMobileOpen(false)}
                className="block py-2.5 px-3 text-sm font-medium text-ink-muted hover:text-ink hover:bg-surface-elevated rounded-md"
              >
                {item.label}
              </Link>
            ))}
            <div className="pt-2 mt-2 border-t border-hairline flex flex-wrap gap-x-4 gap-y-2 px-3 text-xs text-ink-subtle">
              <Link to="/hoje" onClick={() => setMobileOpen(false)} className="hover:text-ink">
                Episódios de hoje
              </Link>
              <Link to="/pessoas" onClick={() => setMobileOpen(false)} className="hover:text-ink">
                Pessoas e dubladores
              </Link>
              <Link to="/estudios" onClick={() => setMobileOpen(false)} className="hover:text-ink">
                Estúdios
              </Link>
              <Link to="/generos" onClick={() => setMobileOpen(false)} className="hover:text-ink">
                Gêneros
              </Link>
            </div>
          </div>
        )}
      </header>

      {/* Main Content */}
      <main className="flex-1 w-full">{children}</main>

      {/* Clean Minimalist Footer */}
      <footer className="border-t border-hairline bg-canvas mt-20">
        <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 py-10 flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="space-y-1">
            <p className="font-display text-base font-semibold text-ink">Koma</p>
            <p className="text-xs text-ink-muted">
              Portal independente de animes. Catálogo e entidades via Kitsu API · Calendário e episódios de hoje via Taizen.
            </p>
          </div>
          <nav className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-ink-muted">
            <Link to="/catalogo" className="hover:text-ink whitespace-nowrap">
              Catálogo
            </Link>
            <Link to="/temporada" className="hover:text-ink whitespace-nowrap">
              Temporada
            </Link>
            <Link to="/hoje" className="hover:text-ink whitespace-nowrap">
              Hoje
            </Link>
            <Link to="/calendario" className="hover:text-ink whitespace-nowrap">
              Calendário
            </Link>
            <Link to="/personagens" className="hover:text-ink whitespace-nowrap">
              Personagens
            </Link>
            <Link to="/pessoas" className="hover:text-ink whitespace-nowrap">
              Pessoas
            </Link>
            <Link to="/estudios" className="hover:text-ink whitespace-nowrap">
              Estúdios
            </Link>
            <Link to="/generos" className="hover:text-ink whitespace-nowrap">
              Gêneros
            </Link>
            <Link to="/admin" className="hover:text-ink whitespace-nowrap">
              Central de exportação
            </Link>
          </nav>
        </div>
      </footer>

      {/* Search Overlay */}
      {searchOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center bg-black/75 pt-20 px-4"
          onClick={() => setSearchOpen(false)}
        >
          <form
            onSubmit={handleSearchSubmit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xl bg-surface border border-hairline rounded-lg overflow-hidden shadow-2xl"
          >
            <div className="flex items-center gap-3 px-4 py-3.5 border-b border-hairline">
              <Search className="w-4 h-4 text-ink-muted shrink-0" />
              <input
                type="search"
                autoFocus
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                placeholder="Buscar animes, personagens, dubladores ou estúdios no cache..."
                className="flex-1 bg-transparent text-sm text-ink placeholder:text-ink-subtle focus:outline-none"
              />
              <button
                type="button"
                aria-label="Fechar busca"
                onClick={() => setSearchOpen(false)}
                className="text-ink-muted hover:text-ink p-1"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="px-4 py-3 flex items-center justify-between text-xs text-ink-muted bg-canvas/60">
              <span>Busca instantânea local (zero requisições externas)</span>
              <button
                type="submit"
                className="px-3.5 py-1.5 font-semibold text-white bg-accent hover:bg-accent-hover rounded transition-colors cursor-pointer"
              >
                Pesquisar
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
