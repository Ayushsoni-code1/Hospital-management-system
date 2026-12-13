import { useQuery } from '@tanstack/react-query';
import {
  BarChart3,
  Building2,
  ClipboardList,
  Images,
  IndianRupee,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  ShieldCheck,
  Stethoscope,
  Users,
} from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { apiFetch } from '../../lib/api';
import { cn } from '../../lib/cn';
import type { Role } from '../../types/auth';
import type { PatientSearchItem } from '../../types/patient';
import type { ClinicSettings } from '../../types/settings';
import { useAuth } from '../auth/authContextStore';

interface NavItem {
  to: string;
  labelKey: string;
  roles: readonly Role[];
  icon: typeof ClipboardList;
}

const NAV_ITEMS: NavItem[] = [
  {
    to: '/reception',
    labelKey: 'nav.reception',
    roles: ['receptionist', 'admin'],
    icon: ClipboardList,
  },
  {
    to: '/doctor',
    labelKey: 'nav.doctor',
    roles: ['doctor', 'admin'],
    icon: Stethoscope,
  },
  {
    to: '/showcase',
    labelKey: 'nav.showcase',
    roles: ['doctor', 'admin'],
    icon: Images,
  },
  {
    to: '/admin/services',
    labelKey: 'nav.adminServices',
    roles: ['admin'],
    icon: IndianRupee,
  },
  {
    to: '/admin/reports',
    labelKey: 'nav.adminReports',
    roles: ['admin'],
    icon: BarChart3,
  },
  {
    to: '/admin/settings',
    labelKey: 'nav.adminSettings',
    roles: ['admin'],
    icon: Building2,
  },
  {
    to: '/admin/users',
    labelKey: 'nav.adminUsers',
    roles: ['admin'],
    icon: Users,
  },
  {
    to: '/admin/audit',
    labelKey: 'nav.adminAudit',
    roles: ['admin'],
    icon: ShieldCheck,
  },
];

export function AppShell({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const { user, publicSettings, logout, hasAnyRole } = useAuth();
  const [collapsed, setCollapsed] = useState(false);
  const [globalQuery, setGlobalQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const debouncedGlobalQuery = useDebouncedValue(globalQuery.trim(), 250);
  const globalSearchRef = useRef<HTMLInputElement | null>(null);
  const searchContainerRef = useRef<HTMLDivElement | null>(null);

  const settingsQuery = useQuery({
    queryKey: ['settings', 'clinic'],
    queryFn: async () => {
      const res = await apiFetch<{ settings: ClinicSettings }>('/api/settings');
      return res.settings;
    },
    enabled: Boolean(user),
  });

  const globalSearchQuery = useQuery({
    queryKey: ['patients', 'global-search', debouncedGlobalQuery],
    queryFn: () =>
      apiFetch<{ items: PatientSearchItem[] }>(
        `/api/patients?q=${encodeURIComponent(debouncedGlobalQuery)}&limit=8`,
      ),
    enabled: Boolean(user) && debouncedGlobalQuery.length > 0,
  });

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (location.pathname === '/reception') return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) {
        return;
      }
      if (e.key === '/') {
        e.preventDefault();
        globalSearchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [location.pathname]);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (searchContainerRef.current && !searchContainerRef.current.contains(e.target as Node)) {
        setSearchOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleSelectGlobalPatient = (patientId: string) => {
    setSearchOpen(false);
    setGlobalQuery('');
    const targetRoute = hasAnyRole(['receptionist', 'admin']) ? '/reception' : '/doctor';
    navigate(`${targetRoute}?patientId=${patientId}&tab=profile`);
  };

  const clinicName = settingsQuery.data?.name ?? publicSettings?.name ?? t('app.defaultClinicName');
  const logoUrl = settingsQuery.data?.logoUrl ?? publicSettings?.logoUrl ?? null;

  const visibleNavItems = NAV_ITEMS.filter((item) => hasAnyRole(item.roles));

  const handleSignOut = async () => {
    await logout();
    toast.success(t('app.signedOut'));
    navigate('/login', { replace: true });
  };

  return (
    <div className="flex min-h-screen flex-col bg-slate-50 text-slate-900">
      {import.meta.env.DEV && (
        <div className="no-print border-b border-amber-300 bg-amber-50 px-4 py-1.5 text-center text-xs font-medium text-amber-950">
          {t('app.demoBanner')}
        </div>
      )}

      <div className="flex flex-1">
        <aside
          aria-label="Primary navigation"
          className={cn(
            'no-print flex flex-col border-r border-slate-200 bg-white transition-all duration-150',
            collapsed ? 'w-16' : 'w-60',
          )}
        >
          <div className="flex h-14 items-center justify-between border-b border-slate-200 px-3">
            {!collapsed && (
              <div className="flex min-w-0 items-center gap-2.5">
                {logoUrl ? (
                  <img
                    src={logoUrl}
                    alt={clinicName}
                    className="h-8 w-8 shrink-0 rounded object-contain"
                  />
                ) : (
                  <div
                    aria-hidden="true"
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded bg-teal-700 text-xs font-bold text-white"
                  >
                    {clinicName.slice(0, 2).toUpperCase()}
                  </div>
                )}
                <span className="truncate text-sm font-semibold text-slate-900">{clinicName}</span>
              </div>
            )}
            <Button
              variant="ghost"
              size="sm"
              aria-label={collapsed ? t('app.expandNav') : t('app.collapseNav')}
              onClick={() => setCollapsed((prev) => !prev)}
              className="px-2"
            >
              {collapsed ? (
                <PanelLeftOpen className="h-4 w-4" />
              ) : (
                <PanelLeftClose className="h-4 w-4" />
              )}
            </Button>
          </div>

          <nav className="flex-1 space-y-1 p-2">
            {visibleNavItems.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  className={({ isActive }) =>
                    cn(
                      'flex items-center gap-3 rounded-md px-3 py-2.5 text-sm font-medium transition-colors',
                      isActive
                        ? 'bg-teal-50 text-teal-800'
                        : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900',
                    )
                  }
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  {!collapsed && <span className="truncate">{t(item.labelKey)}</span>}
                </NavLink>
              );
            })}
          </nav>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="no-print flex h-14 items-center justify-between gap-4 border-b border-slate-200 bg-white px-4 lg:px-6">
            <div ref={searchContainerRef} className="relative hidden max-w-md flex-1 sm:block">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <Input
                ref={globalSearchRef}
                type="search"
                value={globalQuery}
                onFocus={() => setSearchOpen(true)}
                onChange={(e) => {
                  setGlobalQuery(e.target.value);
                  setSearchOpen(true);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setSearchOpen(false);
                  }
                }}
                aria-label={t('app.globalSearchPlaceholder')}
                placeholder={t('app.globalSearchPlaceholder')}
                className="pl-9"
              />
              {searchOpen && debouncedGlobalQuery.length > 0 && (
                <div className="absolute top-full right-0 left-0 z-30 mt-1 max-h-80 overflow-y-auto rounded-md border border-slate-200 bg-white p-1 shadow-lg">
                  {globalSearchQuery.isLoading ? (
                    <p className="px-3 py-2 text-xs text-slate-500">{t('app.loading')}</p>
                  ) : (globalSearchQuery.data?.items.length ?? 0) === 0 ? (
                    <p className="px-3 py-2 text-xs text-slate-500">{t('app.noSearchMatches')}</p>
                  ) : (
                    <ul>
                      {globalSearchQuery.data!.items.map((item) => (
                        <li key={item.id}>
                          <button
                            type="button"
                            onClick={() => handleSelectGlobalPatient(item.id)}
                            className="flex w-full items-center justify-between gap-2 rounded px-3 py-2 text-left text-sm hover:bg-slate-100"
                          >
                            <div className="min-w-0">
                              <p className="truncate font-medium text-slate-900">{item.name}</p>
                              <p className="text-xs text-slate-500">
                                {item.uhid} · {item.mobile}
                              </p>
                            </div>
                            <Badge variant={item.statusBadge === 'RETURNING' ? 'blue' : 'green'}>
                              {t(`patients.badges.${item.statusBadge}`)}
                            </Badge>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>

            <div className="ml-auto flex items-center gap-3">
              {user && (
                <div className="flex items-center gap-2">
                  <div className="text-right">
                    <p className="text-sm font-medium text-slate-900">{user.name}</p>
                    <div className="flex justify-end gap-1">
                      {user.roles.map((role) => (
                        <Badge key={role} variant="teal">
                          {t(`roles.${role}`)}
                        </Badge>
                      ))}
                    </div>
                  </div>
                </div>
              )}
              <Button variant="outline" size="sm" onClick={handleSignOut}>
                <LogOut className="h-4 w-4" />
                <span>{t('app.signOut')}</span>
              </Button>
            </div>
          </header>

          <main className="flex-1 p-4 lg:p-6">{children}</main>
        </div>
      </div>
    </div>
  );
}
