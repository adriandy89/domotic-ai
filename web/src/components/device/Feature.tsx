import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import convert from 'color-convert';
import type { DeviceExpose } from '../../store/useDevicesStore';
import { ScheduleFeature } from './ScheduleFeature';
import { enumValueLabel } from '../../lib/enum-label';
import { Slider } from '../ui/slider';
import { SegmentedControl } from '../ui/segmented-control';
import { formatWithUnit } from '../../lib/format';
import { binaryState } from '../../lib/device-primary';
import { BinaryToggle } from './BinaryToggle';
import { TONE_TEXT, binaryReadingLabels } from './readings';

// Feature access modes (bitmask)
const FeatureAccessMode = {
  STATE: 1, // Can read
  SET: 2, // Can write
  GET: 4, // Can request value
} as const;

interface FeatureProps {
  expose: DeviceExpose;
  value: unknown;
  onChange: (property: string, value: unknown) => void;
  data?: Record<string, unknown>; // Full device data for composite features
}

// Binary toggle (ON/OFF, true/false)
export function BinaryFeature({ expose, value, onChange }: FeatureProps) {
  const { t } = useTranslation();
  const canSet = (expose.access & FeatureAccessMode.SET) !== 0;
  const valueOn = expose.value_on ?? true;
  const valueOff = expose.value_off ?? false;
  // Trust the expose definition strictly. The previous fallback
  // (`|| value === true`) corrupted exposes whose `value_on` is `false`
  // (e.g. zigbee2mqtt's `contact`: value_on=false, value_off=true), making
  // both `true` and `false` resolve to isOn=true — that's why the card kept
  // showing "Closed" regardless of the door's real state.
  const isOn =
    expose.value_on !== undefined
      ? value === expose.value_on
      : value === true || value === 'ON';

  // Known sensors read as what they mean (contact: open/closed, occupancy:
  // detected/clear…). zigbee2mqtt's contact convention is ON = open, so the
  // labels follow isOn, not the raw value.
  const semantic =
    binaryReadingLabels(expose.name) ?? binaryReadingLabels(expose.property);
  const displayOn = t(semantic?.on ?? 'devices.reading.on');
  const displayOff = t(semantic?.off ?? 'devices.reading.off');

  if (!canSet) {
    // A known sensor in its alert state (open door, leak) takes the alert
    // tone; its idle state is green. A generic binary: green when on.
    const stateColor = semantic
      ? isOn
        ? TONE_TEXT[semantic.activeTone]
        : 'text-success'
      : isOn
        ? 'text-success'
        : 'text-muted-foreground';
    return (
      <div className="flex items-center justify-between py-1 px-2 bg-background/30 rounded">
        <span className="text-xs text-muted-foreground">
          {expose.label || expose.name}
        </span>
        <span className={`text-xs font-medium ${stateColor}`}>
          {value === undefined ? t('common.na') : isOn ? displayOn : displayOff}
        </span>
      </div>
    );
  }

  const state = binaryState(expose, value);
  return (
    <div className="flex items-center justify-between gap-2 rounded-md bg-background/30 px-2 py-1.5 transition-colors hover:bg-background/50">
      <span className="text-xs text-muted-foreground">
        {expose.label || expose.name}
      </span>
      <div className="flex items-center gap-2">
        <span
          className={`text-xs font-medium ${state ? 'text-primary' : 'text-muted-foreground'}`}
          aria-hidden="true"
        >
          {state === null ? t('common.na') : state ? displayOn : displayOff}
        </span>
        <BinaryToggle
          isOn={state}
          label={expose.label || expose.name}
          onSet={(on) => onChange(expose.property, on ? valueOn : valueOff)}
        />
      </div>
    </div>
  );
}

// Numeric slider + input
export function NumericFeature({ expose, value, onChange }: FeatureProps) {
  const { t } = useTranslation();
  const canSet = (expose.access & FeatureAccessMode.SET) !== 0;
  const numValue = typeof value === 'number' ? value : 0;
  const min = expose.value_min ?? 0;
  const max = expose.value_max ?? 100;
  const step = expose.value_step ?? 1;
  const unit = expose.unit || '';

  // Use local state to avoid sending commands while dragging
  const [currentValue, setCurrentValue] = useState(numValue);
  // The last value sent, until the device reports: Enter then blur (or a
  // second Enter) must not send it twice.
  const lastSent = useRef<number | null>(null);

  // Update local state when prop value changes
  useEffect(() => {
    setCurrentValue(numValue);
    lastSent.current = null;
  }, [numValue]);

  const commit = (v: number) => {
    // An emptied field goes back to the device's value.
    if (!Number.isFinite(v)) {
      setCurrentValue(numValue);
      return;
    }
    if (v === numValue || v === lastSent.current) return;
    lastSent.current = v;
    onChange(expose.property, v);
  };

  if (!canSet) {
    return (
      <div className="flex items-center justify-between py-1 px-2 bg-background/30 rounded">
        <span className="text-xs text-muted-foreground">
          {expose.label || expose.name}
        </span>
        <span className="text-xs font-medium text-foreground tabular-nums">
          {value === undefined
            ? t('common.na')
            : formatWithUnit(numValue, unit || undefined)}
        </span>
      </div>
    );
  }

  const label = expose.label || expose.name;
  return (
    <div className="space-y-1 rounded-md bg-background/30 px-2 py-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-muted-foreground">{label}</span>
        <div className="flex items-center gap-1">
          <input
            type="number"
            value={Number.isFinite(currentValue) ? currentValue : ''}
            min={min}
            max={max}
            step={step}
            aria-label={label}
            onChange={(e) => setCurrentValue(parseFloat(e.target.value))}
            onBlur={() => commit(currentValue)}
            // Enter commits through blur, so it sends once.
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            className="h-6 w-16 rounded border border-border bg-background px-1 text-right text-xs tabular-nums focus:outline-none focus:ring-1 focus:ring-primary"
          />
          {unit && <span className="text-xs text-muted-foreground">{unit}</span>}
        </div>
      </div>
      <Slider
        value={[Number.isFinite(currentValue) ? currentValue : min]}
        min={min}
        max={max}
        step={step}
        thumbLabel={label}
        onValueChange={([v]) => setCurrentValue(v)}
        onValueCommit={([v]) => commit(v)}
      />
    </div>
  );
}

// Enum dropdown/buttons
export function EnumFeature({ expose, value, onChange }: FeatureProps) {
  const { t } = useTranslation();
  const canSet = (expose.access & FeatureAccessMode.SET) !== 0;
  const values = expose.values || [];
  const currentValue = value as string | undefined;

  if (!canSet) {
    return (
      <div className="flex items-center justify-between py-1 px-2 bg-background/30 rounded">
        <span className="text-xs text-muted-foreground">
          {expose.label || expose.name}
        </span>
        <span className="text-xs font-medium text-foreground">
          {currentValue != null ? enumValueLabel(t, currentValue) : t('common.na')}
        </span>
      </div>
    );
  }

  // Segmented control for small enums, dropdown for larger. Values can be
  // numbers at runtime: compare and key by their string form, but send the
  // original value back.
  if (values.length > 0 && values.length <= 4) {
    const label = expose.label || expose.name;
    return (
      <div className="space-y-1 rounded-md bg-background/30 px-2 py-1.5">
        <span className="block text-xs text-muted-foreground">{label}</span>
        <SegmentedControl
          size="sm"
          aria-label={label}
          className="flex w-full"
          // Each pick is a device command: arrows must not send one per step.
          activation="manual"
          value={currentValue == null ? '' : String(currentValue)}
          onValueChange={(v) =>
            onChange(
              expose.property,
              values.find((val) => String(val) === v) ?? v,
            )
          }
          options={values.map((val) => ({
            value: String(val),
            label: enumValueLabel(t, val),
          }))}
        />
      </div>
    );
  }

  return (
    <div className="flex items-center justify-between py-1 px-2 bg-background/30 rounded">
      <span className="text-xs text-muted-foreground">
        {expose.label || expose.name}
      </span>
      <select
        value={currentValue == null ? '' : String(currentValue)}
        aria-label={expose.label || expose.name}
        onChange={(e) =>
          onChange(
            expose.property,
            values.find((val) => String(val) === e.target.value) ??
              e.target.value,
          )
        }
        className="h-7 max-w-[60%] rounded-md border border-border bg-background px-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-primary"
      >
        <option value="" disabled>
          {t('devices.features.select')}
        </option>
        {values.map((val) => (
          <option key={String(val)} value={String(val)}>
            {enumValueLabel(t, val)}
          </option>
        ))}
      </select>
    </div>
  );
}

// Text input
export function TextFeature({ expose, value, onChange }: FeatureProps) {
  const { t } = useTranslation();
  const canSet = (expose.access & FeatureAccessMode.SET) !== 0;
  const textValue = typeof value === 'string' ? value : '';

  // Use local state to avoid sending commands on every keystroke
  const [currentText, setCurrentText] = useState(textValue);

  useEffect(() => {
    setCurrentText(textValue);
  }, [textValue]);

  const handleCommit = () => {
    if (currentText !== textValue) {
      onChange(expose.property, currentText);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      handleCommit();
      (e.target as HTMLInputElement).blur();
    }
  };

  if (!canSet) {
    return (
      <div className="flex items-center justify-between py-1 px-2 bg-background/30 rounded">
        <span className="text-xs text-muted-foreground">
          {expose.label || expose.name}
        </span>
        <span
          className="text-xs font-medium text-foreground truncate max-w-[120px]"
          title={textValue}
        >
          {textValue || t('common.na')}
        </span>
      </div>
    );
  }

  return (
    <div className="flex items-center justify-between py-1 px-2 bg-background/30 rounded">
      <span className="text-xs text-muted-foreground">
        {expose.label || expose.name}
      </span>
      <input
        type="text"
        value={currentText}
        onChange={(e) => setCurrentText(e.target.value)}
        onBlur={handleCommit}
        onKeyDown={handleKeyDown}
        className="w-24 h-5 text-xs bg-background border border-border rounded px-1 focus:outline-none focus:ring-1 focus:ring-primary"
      />
    </div>
  );
}

// Generic value display for read-only or unknown types
export function ValueDisplay({
  expose,
  value,
}: {
  expose: DeviceExpose;
  value: unknown;
}) {
  const { t } = useTranslation();
  let displayValue: string;

  if (value === undefined || value === null) {
    displayValue = t('common.na');
  } else if (typeof value === 'boolean') {
    displayValue = value ? 'ON' : 'OFF';
  } else if (typeof value === 'number') {
    displayValue = expose.unit ? `${value}${expose.unit}` : String(value);
  } else if (Array.isArray(value)) {
    // String(array) would render object items as "[object Object],…".
    const allPrimitive = value.every(
      (v) => v === null || typeof v !== 'object',
    );
    displayValue = allPrimitive
      ? value.join(', ')
      : t('devices.features.items', { count: value.length });
  } else if (typeof value === 'object') {
    displayValue = JSON.stringify(value);
  } else {
    displayValue = String(value);
  }

  const isStructured = typeof value === 'object' && value !== null;

  return (
    <div className="flex items-center justify-between py-1 px-2 bg-background/30 rounded">
      <span className="text-xs text-muted-foreground">
        {expose.label || expose.name}
      </span>
      <span
        className="text-xs font-medium text-foreground truncate max-w-[140px]"
        title={isStructured ? JSON.stringify(value, null, 2) : undefined}
      >
        {displayValue}
      </span>
    </div>
  );
}

// Color conversion helpers
type AnyColor = { x?: number; y?: number; hue?: number; saturation?: number; r?: number; g?: number; b?: number };
type ColorFormat = 'color_xy' | 'color_hs' | 'color_rgb';

const toRGB = (source: AnyColor, sourceFormat: ColorFormat): string => {
  switch (sourceFormat) {
    case 'color_xy': {
      const { x = 0, y = 0 } = source;
      const z = 1.0 - x - y;
      const Y = 1;
      const X = (Y / y) * x;
      const Z = (Y / y) * z;
      return '#' + convert.xyz.hex([X * 100.0, Y * 100.0, Z * 100.0]);
    }
    case 'color_hs': {
      const { hue = 0, saturation = 0 } = source;
      return '#' + convert.hsv.hex([hue, saturation, 100]);
    }
    case 'color_rgb': {
      const { r = 0, g = 0, b = 0 } = source;
      return '#' + convert.rgb.hex([r, g, b]);
    }
    default:
      return '#FFFFFF';
  }
};

const pridePalette = ['#FF0018', '#FFA52C', '#FFFF41', '#008018', '#0000F9', '#86007D'];
const whitePalette = ['#FFFFFF', '#FDF4DC', '#F4FDFF'];

// Color feature for lights with color_xy, color_hs, color_rgb
export function ColorFeature({ expose, onChange, data }: FeatureProps) {
  const { t } = useTranslation();
  const features = expose.features || [];
  const format = expose.name as ColorFormat;

  // Build current color value from sub-features
  // Use innerFeature.name as key (e.g., "x", "y") not property
  const value: AnyColor = {};
  for (const innerFeature of features) {
    const val = data?.[innerFeature.property];
    if (val !== undefined) {
      value[innerFeature.name as keyof AnyColor] = val as number;
    }
  }

  const [currentColor, setCurrentColor] = useState<string>(toRGB(value, format));

  // Update currentColor when device color changes
  // Use JSON.stringify to properly detect object changes
  useEffect(() => {
    const newColor = toRGB(value, format);
    setCurrentColor(newColor);
  }, [JSON.stringify(value), format]);

  // Just sends the command
  const sendColorCommand = (hexColor: string) => {
    // Send hex directly - backend will convert to the appropriate format
    // This matches old frontend behavior where ColorEditor sends { hex: color }
    console.log('Color change - sending hex:', expose.property, { hex: hexColor });
    onChange(expose.property, { hex: hexColor });
  };

  // Updates local state + sends command (for palette buttons)
  const handlePaletteClick = (hexColor: string) => {
    setCurrentColor(hexColor);
    sendColorCommand(hexColor);
  };

  // Only updates local state (for picker dragging)
  const handlePickerChange = (hexColor: string) => {
    setCurrentColor(hexColor);
  };

  // Commits the current local state (for picker blur/close)
  const handlePickerCommit = () => {
    sendColorCommand(currentColor);
  };

  return (
    <div className="py-2 px-2 bg-background/30 rounded space-y-2">
      <span className="text-xs text-muted-foreground font-medium">{expose.label || t('devices.features.color')}</span>

      {/* Color palettes */}
      <div className="flex gap-1 flex-wrap">
        {pridePalette.map((color) => (
          <button
            key={color}
            onClick={() => handlePaletteClick(color)}
            className="w-8 h-8 rounded border-2 border-border hover:scale-110 transition-transform cursor-pointer"
            style={{ backgroundColor: color }}
            title={color}
          />
        ))}
      </div>
      <div className="flex gap-1 flex-wrap">
        {whitePalette.map((color) => (
          <button
            key={color}
            onClick={() => handlePaletteClick(color)}
            className="w-8 h-8 rounded border-2 border-border hover:scale-110 transition-transform cursor-pointer"
            style={{ backgroundColor: color }}
            title={color}
          />
        ))}
      </div>

      {/* Color picker - click to open browser's native color selector */}
      <div className="flex items-center gap-3 pt-1">
        <div className="relative w-12 h-12">
          <input
            type="color"
            className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
            value={currentColor}
            onChange={(e) => handlePickerChange(e.target.value)}
            onBlur={handlePickerCommit}
            title={t('devices.features.colorPicker')}
          />
          <div
            className="w-full h-full rounded-full border-4 border-border shadow-lg cursor-pointer hover:scale-105 transition-transform"
            style={{ backgroundColor: currentColor }}
          />
        </div>
        <div className="flex-1">
          <div className="text-xs text-muted-foreground">{t('devices.features.currentColor')}</div>
          <div className="text-xs font-mono font-bold text-foreground">{currentColor.toUpperCase()}</div>
        </div>
      </div>
    </div>
  );
}

// Generic `composite` expose (e.g. the siren's `warning`). zigbee2mqtt sets a
// composite as ONE nested object under its property — publishing the sub-values
// individually does nothing. So sub-features here only edit local state; the
// whole composite is published once via the "Apply" button as
// `{ [property]: { ...subValues } }`. Mirrors web-zigbee2mqtt's FeatureSubFeatures.
export function CommandCompositeFeature({ expose, onChange, data }: FeatureProps) {
  const { t } = useTranslation();
  const features = expose.features || [];

  // Color composites keep their dedicated picker.
  const isColorFeature =
    expose.name === 'color_xy' ||
    expose.name === 'color_hs' ||
    expose.name === 'color_rgb';

  // Current device-reported values for this composite (usually empty for
  // write-only command composites like `warning`).
  const baseData =
    expose.property && data?.[expose.property]
      ? (data[expose.property] as Record<string, unknown>)
      : {};

  // Pending, not-yet-applied sub-feature edits. Resets on its own when the
  // device changes: DeviceCard is keyed by device id, so this remounts.
  const [edits, setEdits] = useState<Record<string, unknown>>({});

  if (isColorFeature) {
    const colorData =
      expose.property && data?.[expose.property]
        ? (data[expose.property] as Record<string, unknown>)
        : data;
    return (
      <ColorFeature
        expose={expose}
        value={data?.[expose.property]}
        onChange={onChange}
        data={colorData}
      />
    );
  }

  if (features.length === 0) {
    return <ValueDisplay expose={expose} value={data?.[expose.property]} />;
  }

  const combined = { ...baseData, ...edits };

  return (
    <div className="py-1 px-2 bg-background/30 rounded space-y-1">
      <span className="text-xs text-muted-foreground font-medium">
        {expose.label || expose.name}
      </span>
      <div className="space-y-0.5">
        {features.map((subExpose, i) => (
          <Feature
            key={subExpose.property || subExpose.name || `${subExpose.type}-${i}`}
            expose={subExpose}
            value={combined[subExpose.property]}
            // Accumulate locally; do not publish until Apply.
            onChange={(property, value) =>
              setEdits((prev) => ({ ...prev, [property]: value }))
            }
            data={combined}
          />
        ))}
      </div>
      <div className="flex justify-end pt-1">
        <button
          onClick={() => onChange(expose.property, combined)}
          className="text-xs font-medium px-2.5 py-1 rounded bg-primary text-primary-foreground hover:bg-primary/90 transition-colors"
        >
          {t('devices.features.apply')}
        </button>
      </div>
    </div>
  );
}

// Wrapper feature with sub-features (switch, light, cover, lock, climate, fan).
// Unlike a generic composite, these sub-features ARE settable at the top level,
// so each one publishes independently as it changes.
export function CompositeFeature({ expose, onChange, data }: FeatureProps) {
  const features = expose.features || [];

  // For composite features with a property, check if data is nested under that property
  // This is needed for types like 'light' where the composite has a property name
  // and sub-features (state, brightness, etc.) are nested under it
  const featureData = expose.property && data?.[expose.property]
    ? data[expose.property] as Record<string, unknown>
    : data;

  if (features.length === 0) {
    return <ValueDisplay expose={expose} value={data?.[expose.property]} />;
  }

  return (
    <div className="space-y-0.5">
      {features.map((subExpose, i) => (
        <Feature
          key={subExpose.property || subExpose.name || `${subExpose.type}-${i}`}
          expose={subExpose}
          value={featureData?.[subExpose.property]}
          onChange={onChange}
          data={featureData}
        />
      ))}
    </div>
  );
}

// Main Feature renderer that picks the right component
export function Feature({ expose, value, onChange, data }: FeatureProps) {
  // Get label with fallback to name
  const label = expose.label || expose.name || expose.property;
  const exposeWithLabel = { ...expose, label };

  switch (expose.type) {
    case 'binary':
      return (
        <BinaryFeature
          expose={exposeWithLabel}
          value={value}
          onChange={onChange}
        />
      );
    case 'numeric':
      return (
        <NumericFeature
          expose={exposeWithLabel}
          value={value}
          onChange={onChange}
        />
      );
    case 'enum':
      return (
        <EnumFeature
          expose={exposeWithLabel}
          value={value}
          onChange={onChange}
        />
      );
    case 'text':
      return (
        <TextFeature
          expose={exposeWithLabel}
          value={value}
          onChange={onChange}
        />
      );

    // Generic read-only value (e.g. unit-less HA sensors): renders numbers and
    // strings faithfully via ValueDisplay.
    case 'value':
      return <ValueDisplay expose={exposeWithLabel} value={value} />;

    // On-device scheduler arrays (e.g. the ESP32 relay firmware): read-only
    // summary with an inline editor that replaces the whole schedule.
    case 'schedule':
      return (
        <ScheduleFeature
          expose={exposeWithLabel}
          value={value}
          onChange={onChange}
        />
      );

    // Generic composite (e.g. siren `warning`): accumulate sub-values and publish
    // once as a nested object. color_xy/hs/rgb are delegated to ColorFeature inside.
    case 'composite':
      return (
        <CommandCompositeFeature
          expose={exposeWithLabel}
          value={value}
          onChange={onChange}
          data={data}
        />
      );

    // Wrapper types whose sub-features are settable at the top level.
    case 'switch':
    case 'light':
    case 'cover':
    case 'lock':
    case 'climate':
    case 'fan':
      return (
        <CompositeFeature
          expose={exposeWithLabel}
          value={value}
          onChange={onChange}
          data={data}
        />
      );

    default:
      return <ValueDisplay expose={exposeWithLabel} value={value} />;
  }
}
