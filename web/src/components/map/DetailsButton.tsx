import { ChevronRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '../ui/button';
import { Tooltip } from '../ui/tooltip';
import { DETAILS_BUTTON_ATTR } from './useDeviceListLinks';

/**
 * The › at the end of a device list's row: opens the device's details in
 * the side panel. Focus comes back here when they close.
 */
export function DetailsButton({
  id,
  name,
  onDetails,
}: {
  id: string;
  name: string;
  onDetails: (id: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <Tooltip content={t('map.marker.details')} side="left">
      <Button
        variant="ghost"
        size="icon"
        className="h-8 w-8 shrink-0 text-muted-foreground hover:text-foreground"
        aria-label={t('map.list.details', { name })}
        {...{ [DETAILS_BUTTON_ATTR]: id }}
        onClick={() => onDetails(id)}
      >
        <ChevronRight className="h-4 w-4" />
      </Button>
    </Tooltip>
  );
}
