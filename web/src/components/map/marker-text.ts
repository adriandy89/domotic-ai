import type { TFunction } from 'i18next';
import type { MarkerState } from '../../lib/map-markers';
import type { Device } from '../../store/useDevicesStore';
import { formatReading } from '../device/readings';

export interface MarkerText {
  name: string;
  /** "Off · 21.6 °C · low battery": what the halo and badges say. */
  status: string;
  /** Accessible name of the marker: name and status. */
  label: string;
  /** Live value under the icon; none for a plain switch (the halo says it). */
  chip: string | null;
}

export function markerText(
  t: TFunction,
  device: Device,
  state: MarkerState,
): MarkerText {
  const name = device.name || device.unique_id;
  const reading = state.reading ? formatReading(t, state.reading) : null;
  const parts: string[] = [];
  if (state.offline) parts.push(t('devices.card.offline'));
  if (state.toggle !== undefined)
    parts.push(
      state.toggle === null
        ? t('devices.card.unknownState')
        : t(state.toggle ? 'devices.reading.on' : 'devices.reading.off'),
    );
  if (reading) parts.push(reading.text);
  if (state.alert) parts.push(t('map.marker.alert'));
  if (state.lowBattery) parts.push(t('map.marker.lowBattery'));
  const status = parts.join(' · ');
  return {
    name,
    status,
    label: status ? `${name}: ${parts.join(', ')}` : name,
    chip: reading?.text ?? null,
  };
}
