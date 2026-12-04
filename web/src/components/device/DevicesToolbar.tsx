import { LayoutGrid, List, Search, X } from 'lucide-react';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import {
  DEVICE_CATEGORIES,
  DEVICE_STATUSES,
  MAX_SEARCH_LENGTH,
  NO_FILTERS,
  activeFilterCount,
  type DeviceFilters,
} from '../../lib/device-filter';
import type { Home } from '../../store/useHomesStore';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { SegmentedControl } from '../ui/segmented-control';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../ui/select';

export type DevicesView = 'grid' | 'list';

interface DevicesToolbarProps {
  filters: DeviceFilters;
  onFiltersChange: (filters: DeviceFilters) => void;
  homes: Home[];
  view: DevicesView;
  onViewChange: (view: DevicesView) => void;
  shown: number;
  total: number;
}

export function DevicesToolbar({
  filters,
  onFiltersChange,
  homes,
  view,
  onViewChange,
  shown,
  total,
}: DevicesToolbarProps) {
  const { t } = useTranslation();
  const searchId = useId();
  const set = (patch: Partial<DeviceFilters>) =>
    onFiltersChange({ ...filters, ...patch });
  const active = activeFilterCount(filters);

  return (
    <div className="space-y-3 rounded-xl border border-border bg-card/40 p-3">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
        <div className="relative flex-1">
          <label htmlFor={searchId} className="sr-only">
            {t('devices.toolbar.searchLabel')}
          </label>
          <Search
            className="pointer-events-none absolute left-3 top-1/2 z-10 h-4 w-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            id={searchId}
            type="search"
            value={filters.query}
            maxLength={MAX_SEARCH_LENGTH}
            onChange={(e) => set({ query: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && filters.query) {
                e.preventDefault();
                set({ query: '' });
              }
            }}
            placeholder={t('devices.toolbar.search')}
            className="h-9 pl-9 pr-9 [&::-webkit-search-cancel-button]:hidden"
          />
          {filters.query && (
            <button
              type="button"
              onClick={() => set({ query: '' })}
              aria-label={t('devices.toolbar.clearSearch')}
              className="absolute right-2 top-1/2 z-10 -translate-y-1/2 rounded-sm p-1 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {homes.length > 1 && (
            <Select
              value={filters.homeId}
              onValueChange={(homeId) => set({ homeId })}
            >
              <SelectTrigger
                className="h-9 w-auto min-w-[9rem]"
                aria-label={t('devices.toolbar.home')}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="w-auto min-w-[var(--radix-select-trigger-width)]">
                <SelectItem value="all">
                  {t('devices.toolbar.allHomes')}
                </SelectItem>
                {homes.map((home) => (
                  <SelectItem key={home.id} value={home.id}>
                    {home.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}

          <Select
            value={filters.category}
            onValueChange={(category) =>
              set({ category: category as DeviceFilters['category'] })
            }
          >
            <SelectTrigger
              className="h-9 w-auto min-w-[9rem]"
              aria-label={t('devices.toolbar.category')}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="w-auto min-w-[var(--radix-select-trigger-width)]">
              <SelectItem value="all">
                {t('devices.toolbar.allCategories')}
              </SelectItem>
              {DEVICE_CATEGORIES.map((category) => (
                <SelectItem key={category} value={category}>
                  {t(`devices.category.${category}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select
            value={filters.status}
            onValueChange={(status) =>
              set({ status: status as DeviceFilters['status'] })
            }
          >
            <SelectTrigger
              className="h-9 w-auto min-w-[9rem]"
              aria-label={t('devices.toolbar.status')}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="w-auto min-w-[var(--radix-select-trigger-width)]">
              <SelectItem value="all">
                {t('devices.toolbar.allStatuses')}
              </SelectItem>
              {DEVICE_STATUSES.map((status) => (
                <SelectItem key={status} value={status}>
                  {t(`devices.status.${status}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <SegmentedControl
            size="sm"
            aria-label={t('devices.toolbar.view')}
            value={view}
            onValueChange={onViewChange}
            className="ml-auto lg:ml-0"
            options={[
              {
                value: 'grid',
                label: (
                  <span className="sr-only">{t('devices.toolbar.grid')}</span>
                ),
                icon: <LayoutGrid className="h-4 w-4" aria-hidden="true" />,
              },
              {
                value: 'list',
                label: (
                  <span className="sr-only">{t('devices.toolbar.list')}</span>
                ),
                icon: <List className="h-4 w-4" aria-hidden="true" />,
              },
            ]}
          />
        </div>
      </div>

      <div className="flex min-h-6 items-center justify-between gap-2 text-xs text-muted-foreground">
        <span aria-live="polite">
          {t('devices.toolbar.results', { count: shown, total })}
        </span>
        {active > 0 && (
          <Button
            variant="ghost"
            size="sm"
            className="h-6 px-2 text-xs"
            onClick={() => onFiltersChange(NO_FILTERS)}
          >
            <X className="mr-1 h-3 w-3" aria-hidden="true" />
            {t('devices.toolbar.clear')}
          </Button>
        )}
      </div>
    </div>
  );
}
