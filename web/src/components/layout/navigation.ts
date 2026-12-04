import {
  Activity,
  BarChart3,
  CalendarClock,
  Cpu,
  Home,
  KeyRound,
  LayoutDashboard,
  Settings,
  WashingMachine,
  Zap,
  type LucideIcon,
} from 'lucide-react';

export type NavKey =
  | 'dashboard'
  | 'homes'
  | 'devices'
  | 'rules'
  | 'schedules'
  | 'applianceMonitors'
  | 'reports'
  | 'activity'
  | 'access'
  | 'settings';

export interface NavItem {
  key: NavKey;
  href: string;
  icon: LucideIcon;
}

export type NavGroupKey = 'home' | 'automation' | 'insights' | 'admin';

/** Sidebar sections; labels live in i18n under nav.<key> / nav.groups.<group>. */
export const NAV_GROUPS: readonly { key: NavGroupKey; items: NavItem[] }[] = [
  {
    key: 'home',
    items: [
      { key: 'dashboard', href: '/', icon: LayoutDashboard },
      { key: 'homes', href: '/homes', icon: Home },
      { key: 'devices', href: '/devices', icon: Cpu },
    ],
  },
  {
    key: 'automation',
    items: [
      { key: 'rules', href: '/rules', icon: Zap },
      { key: 'schedules', href: '/schedules', icon: CalendarClock },
      {
        key: 'applianceMonitors',
        href: '/appliance-monitors',
        icon: WashingMachine,
      },
    ],
  },
  {
    key: 'insights',
    items: [
      { key: 'reports', href: '/reports', icon: BarChart3 },
      { key: 'activity', href: '/activity', icon: Activity },
    ],
  },
  {
    key: 'admin',
    items: [
      { key: 'access', href: '/access', icon: KeyRound },
      { key: 'settings', href: '/settings', icon: Settings },
    ],
  },
];

/** Bottom tab bar on mobile (plus a "More" tab that opens the drawer). */
export const MOBILE_TABS: readonly NavKey[] = ['dashboard', 'devices', 'rules'];

export const NAV_ITEMS: readonly NavItem[] = NAV_GROUPS.flatMap((g) => g.items);

/** Whether `href` is the current section (the root only matches exactly). */
export function isNavActive(pathname: string, href: string): boolean {
  if (href === '/') return pathname === '/';
  return pathname === href || pathname.startsWith(href + '/');
}
