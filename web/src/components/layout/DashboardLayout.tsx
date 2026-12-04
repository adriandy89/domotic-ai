import * as DialogPrimitive from '@radix-ui/react-dialog';
import {
  ChevronsLeft,
  ChevronsRight,
  LogOut,
  Menu,
  MoreHorizontal,
  Palette,
  Settings,
  X,
} from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { sseService } from '../../lib/sse';
import { cn } from '../../lib/utils';
import { useActivityStore } from '../../store/useActivityStore';
import { useAuthStore } from '../../store/useAuthStore';
import { useLayoutEditorStore } from '../../store/useLayoutEditorStore';
import { usePageChromeStore } from '../../store/usePageChromeStore';
import AIChatbox from '../ai/AIChatbox';
import { ErrorBoundary } from '../ErrorBoundary';
import { Avatar } from '../ui/avatar';
import { Button } from '../ui/button';
import {
  DropdownMenu,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from '../ui/dropdown-menu';
import { ThemeToggle } from '../ui/theme-toggle';
import { Tooltip } from '../ui/tooltip';
import {
  MOBILE_TABS,
  NAV_GROUPS,
  NAV_ITEMS,
  isNavActive,
  type NavItem,
} from './navigation';

const COLLAPSED_KEY = 'sidebar-collapsed';

function readCollapsed(): boolean {
  try {
    return localStorage.getItem(COLLAPSED_KEY) === '1';
  } catch {
    return false;
  }
}

export default function DashboardLayout() {
  const { t } = useTranslation();
  const location = useLocation();
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isCollapsed, setIsCollapsed] = useState(readCollapsed);
  const { addEvent } = useActivityStore();
  const editorOnScreen = useLayoutEditorStore((s) => s.onScreen !== null);
  // A page in full screen (the home's plan or 3D) shows alone.
  const immersive = usePageChromeStore((s) => s.immersive);

  useEffect(() => {
    try {
      localStorage.setItem(COLLAPSED_KEY, isCollapsed ? '1' : '0');
    } catch {
      // Storage unavailable (private mode): the choice lasts for this visit.
    }
  }, [isCollapsed]);

  // Close the drawer on every navigation (state adjusted during render,
  // React's pattern for resetting state on a prop change). The location key
  // changes even when only the query does (/settings → ?tab=appearance).
  const [drawerLocation, setDrawerLocation] = useState(location.key);
  if (drawerLocation !== location.key) {
    setDrawerLocation(location.key);
    setIsMobileMenuOpen(false);
  }
  // The drawer is mobile-only: widening the window past `md` must close it,
  // or its hidden modal layer keeps the desktop layout inert.
  const isDesktop = useMediaQuery('(min-width: 768px)');
  if (isDesktop && isMobileMenuOpen) setIsMobileMenuOpen(false);

  // No Radix Trigger opens the drawer (hamburger or bottom-nav "More"), so
  // focus goes back to whichever button did.
  const drawerOpener = useRef<HTMLElement | null>(null);
  const openDrawer = (event: React.MouseEvent<HTMLElement>) => {
    drawerOpener.current = event.currentTarget;
    setIsMobileMenuOpen(true);
  };

  useEffect(() => {
    const unsubSensor = sseService.on('sensor.data', (payload) => {
      addEvent('sensor.data', payload);
    });
    const unsubHome = sseService.on('home.status', (payload) => {
      addEvent('home.status', payload);
    });
    const unsubNotif = sseService.on('user.sensor-notification', (payload) => {
      addEvent('user.sensor-notification', payload);
    });
    const unsubAttrs = sseService.on('user.attributes.updated', (payload) => {
      addEvent('user.attributes.updated', payload);
    });
    return () => {
      unsubSensor();
      unsubHome();
      unsubNotif();
      unsubAttrs();
    };
  }, [addEvent]);

  return (
    <div className="flex h-screen overflow-hidden text-foreground">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[300] focus:rounded-md focus:bg-primary focus:px-4 focus:py-2 focus:text-primary-foreground"
      >
        {t('nav.skipToContent')}
      </a>

      {/* Sidebar (desktop) */}
      {!immersive && (
        <aside
          aria-label={t('nav.mainNavigation')}
          className={cn(
            'hidden shrink-0 flex-col border-r border-border bg-sidebar/80 text-sidebar-foreground backdrop-blur-xl transition-[width] duration-300 md:flex',
            isCollapsed ? 'w-[76px]' : 'w-64',
          )}
        >
          <div
            className={cn(
              'flex h-16 items-center gap-2 border-b border-border/60 px-4',
              isCollapsed && 'justify-center px-2',
            )}
          >
            {!isCollapsed && <BrandLink />}
            <Tooltip
              content={isCollapsed ? t('nav.expand') : t('nav.collapse')}
              side="right"
            >
              <Button
                variant="ghost"
                size="icon"
                onClick={() => setIsCollapsed((c) => !c)}
                aria-label={isCollapsed ? t('nav.expand') : t('nav.collapse')}
                aria-expanded={!isCollapsed}
                className={cn('h-9 w-9', !isCollapsed && 'ml-auto')}
              >
                {isCollapsed ? (
                  <ChevronsRight className="h-5 w-5" />
                ) : (
                  <ChevronsLeft className="h-5 w-5" />
                )}
              </Button>
            </Tooltip>
          </div>

          <nav className="custom-scrollbar flex-1 overflow-y-auto px-3 py-4">
            <NavGroups collapsed={isCollapsed} pathname={location.pathname} />
          </nav>

          <div className="border-t border-border/60 p-3">
            <UserBlock collapsed={isCollapsed} />
          </div>
        </aside>
      )}

      {/* Drawer (mobile): Radix dialog = focus trap, Escape and backdrop close. */}
      <DialogPrimitive.Root
        open={isMobileMenuOpen}
        onOpenChange={setIsMobileMenuOpen}
      >
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="fixed inset-0 z-[90] bg-black/50 backdrop-blur-sm md:hidden data-[state=open]:animate-in data-[state=open]:fade-in-0" />
          <DialogPrimitive.Content
            aria-describedby={undefined}
            onCloseAutoFocus={(event) => {
              const opener = drawerOpener.current;
              if (!opener?.isConnected) return;
              event.preventDefault();
              opener.focus();
            }}
            className="fixed inset-y-0 left-0 z-[90] flex w-72 max-w-[85vw] flex-col border-r border-border bg-sidebar text-sidebar-foreground shadow-xl focus:outline-none md:hidden data-[state=open]:animate-in data-[state=open]:slide-in-from-left"
          >
            <div className="flex h-16 items-center gap-2 border-b border-border/60 px-4">
              <DialogPrimitive.Title className="sr-only">
                {t('nav.mainNavigation')}
              </DialogPrimitive.Title>
              <BrandLink />
              <DialogPrimitive.Close asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="ml-auto h-9 w-9"
                  aria-label={t('nav.closeMenu')}
                >
                  <X className="h-5 w-5" />
                </Button>
              </DialogPrimitive.Close>
            </div>
            <nav
              aria-label={t('nav.mainNavigation')}
              className="custom-scrollbar flex-1 overflow-y-auto px-3 py-4"
            >
              <NavGroups collapsed={false} pathname={location.pathname} />
            </nav>
            <div className="border-t border-border/60 p-3">
              <UserBlock collapsed={false} />
            </div>
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>

      {/* Main content */}
      <main
        id="main-content"
        tabIndex={-1}
        className="relative flex-1 overflow-auto focus:outline-none"
      >
        {/* Mobile header */}
        {!immersive && (
          <div className="sticky top-0 z-40 flex h-14 items-center justify-between border-b border-border bg-background/80 px-3 backdrop-blur-xl md:hidden">
            <div className="flex items-center gap-2">
              <Button
                variant="ghost"
                size="icon"
                onClick={openDrawer}
                aria-label={t('nav.openMenu')}
                aria-expanded={isMobileMenuOpen}
              >
                <Menu className="h-6 w-6" />
              </Button>
              <BrandLink />
            </div>
            <ThemeToggle />
          </div>
        )}

        {/* --page-fill-h: the height a page may fill without scrolling,
            from lg up (no mobile bars there): the window minus this
            padding. */}
        <div
          className={
            immersive
              ? 'p-3 sm:p-4 [--page-fill-h:calc(100vh-2rem)]'
              : 'mx-auto max-w-[1600px] p-4 pb-28 sm:p-6 md:p-8 md:pb-8 [--page-fill-h:calc(100vh-4rem)]'
          }
        >
          <ErrorBoundary resetKey={location.pathname}>
            <Outlet />
          </ErrorBoundary>
        </div>
      </main>

      {!immersive && (
        <MobileTabBar pathname={location.pathname} onMore={openDrawer} />
      )}

      {/* The 3D editor has its own design assistant: one at a time. */}
      {!editorOnScreen && <AIChatbox />}
    </div>
  );
}

function BrandLink() {
  const { t } = useTranslation();
  return (
    <Link
      to="/"
      aria-label={t('nav.goHome')}
      className="flex min-w-0 items-center gap-2 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <img src="/logo.svg" alt="" className="h-7 w-7 shrink-0" />
      <span className="truncate font-display text-lg font-bold text-brand">
        {t('common.appName')}
      </span>
    </Link>
  );
}

function NavGroups({
  collapsed,
  pathname,
}: {
  collapsed: boolean;
  pathname: string;
}) {
  const { t } = useTranslation();
  // The sidebar and the drawer both render the groups: ids must differ.
  const idPrefix = useId();
  return (
    <div className="space-y-4">
      {NAV_GROUPS.map((group, i) => (
        <div
          key={group.key}
          role="group"
          aria-labelledby={`${idPrefix}-${group.key}`}
        >
          <p
            id={`${idPrefix}-${group.key}`}
            className={cn(
              'mb-1 px-3 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground/80',
              collapsed && 'sr-only',
            )}
          >
            {t(`nav.groups.${group.key}`)}
          </p>
          {collapsed && i > 0 && (
            <div className="mx-3 mb-2 h-px bg-border" aria-hidden="true" />
          )}
          <ul className="space-y-1">
            {group.items.map((item) => (
              <li key={item.href}>
                <NavLink
                  item={item}
                  collapsed={collapsed}
                  active={isNavActive(pathname, item.href)}
                />
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

function NavLink({
  item,
  collapsed,
  active,
}: {
  item: NavItem;
  collapsed: boolean;
  active: boolean;
}) {
  const { t } = useTranslation();
  const Icon = item.icon;
  const label = t(`nav.${item.key}`);
  return (
    <Tooltip content={label} side="right" enabled={collapsed}>
      <Link
        to={item.href}
        aria-current={active ? 'page' : undefined}
        aria-label={collapsed ? label : undefined}
        className={cn(
          'group flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          collapsed && 'justify-center px-0',
          active
            ? 'bg-primary/10 text-primary shadow-glow'
            : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground',
        )}
      >
        <Icon
          className={cn(
            'h-5 w-5 shrink-0',
            active ? 'text-primary' : 'group-hover:text-foreground',
          )}
          aria-hidden="true"
        />
        {!collapsed && <span className="truncate">{label}</span>}
      </Link>
    </Tooltip>
  );
}

function UserBlock({ collapsed }: { collapsed: boolean }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { user, logout } = useAuthStore();
  const [open, setOpen] = useState(false);
  const name = user?.name || t('common.user');

  return (
    <div
      className={cn('flex items-center gap-2', collapsed && 'flex-col gap-3')}
    >
      <DropdownMenu
        open={open}
        onOpenChange={setOpen}
        side="top"
        align="left"
        aria-label={t('nav.userMenu')}
        className="min-w-[220px]"
        trigger={
          <button
            type="button"
            aria-label={t('nav.userMenu')}
            className={cn(
              'flex min-w-0 flex-1 items-center gap-3 rounded-lg p-1.5 text-left transition-colors hover:bg-accent/60',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              collapsed && 'flex-none justify-center',
            )}
          >
            <Avatar name={user?.name || user?.email} size="md" />
            {!collapsed && (
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium">
                  {name}
                </span>
                <span className="block truncate text-xs text-muted-foreground">
                  {user?.email}
                </span>
              </span>
            )}
          </button>
        }
      >
        <DropdownMenuLabel className="truncate">
          {user?.email}
        </DropdownMenuLabel>
        <DropdownMenuItem onSelect={() => navigate('/settings')}>
          <Settings className="h-4 w-4 text-muted-foreground" />
          {t('nav.profile')}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => navigate('/settings?tab=appearance')}>
          <Palette className="h-4 w-4 text-muted-foreground" />
          {t('nav.appearance')}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onSelect={() => logout()}>
          <LogOut className="h-4 w-4" />
          {t('common.logout')}
        </DropdownMenuItem>
      </DropdownMenu>
      <ThemeToggle side="top" align={collapsed ? 'left' : 'right'} />
    </div>
  );
}

function MobileTabBar({
  pathname,
  onMore,
}: {
  pathname: string;
  onMore: (event: React.MouseEvent<HTMLElement>) => void;
}) {
  const { t } = useTranslation();
  const tabs = MOBILE_TABS.map((key) =>
    NAV_ITEMS.find((item) => item.key === key)!,
  );
  const moreActive = !tabs.some((tab) => isNavActive(pathname, tab.href));

  const tabClass = (active: boolean) =>
    cn(
      'flex flex-1 flex-col items-center justify-center gap-1 py-2 text-[11px] font-medium transition-colors',
      'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
      active ? 'text-primary' : 'text-muted-foreground',
    );

  return (
    <nav
      aria-label={t('nav.mobileNavigation')}
      className="fixed inset-x-0 bottom-0 z-40 flex border-t border-border bg-background/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl md:hidden"
    >
      {tabs.map((tab) => {
        const Icon = tab.icon;
        const active = isNavActive(pathname, tab.href);
        return (
          <Link
            key={tab.href}
            to={tab.href}
            aria-current={active ? 'page' : undefined}
            className={tabClass(active)}
          >
            <Icon className="h-5 w-5" aria-hidden="true" />
            {t(`nav.${tab.key}`)}
          </Link>
        );
      })}
      <button type="button" onClick={onMore} className={tabClass(moreActive)}>
        <MoreHorizontal className="h-5 w-5" aria-hidden="true" />
        {t('nav.more')}
      </button>
    </nav>
  );
}
