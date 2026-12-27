import { Link, useRouterState } from '@tanstack/react-router';

const TABS = [
  { label: 'Personagens', to: '/personagens' },
  { label: 'Pessoas e dubladores', to: '/pessoas' },
  { label: 'Estúdios e empresas', to: '/estudios' },
  { label: 'Gêneros', to: '/generos' },
] as const;

export function EntitiesNav() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });

  return (
    <div className="flex items-center gap-1 overflow-x-auto pb-1 border-b border-hairline mb-8">
      {TABS.map((tab) => {
        const active =
          pathname === tab.to ||
          pathname.startsWith(`${tab.to}/`) ||
          (tab.to === '/personagens' && pathname.startsWith('/personagem/'));
        return (
          <Link
            key={tab.to}
            to={tab.to}
            className={`px-4 py-2.5 text-sm font-medium whitespace-nowrap shrink-0 border-b-2 -mb-[5px] transition-colors duration-150 ${
              active
                ? 'border-accent text-ink'
                : 'border-transparent text-ink-muted hover:text-ink'
            }`}
          >
            {tab.label}
          </Link>
        );
      })}
    </div>
  );
}
