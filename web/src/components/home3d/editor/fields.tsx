import { Check } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { PAINT_SWATCHES } from '../../../lib/home3d/colors';
import { parseDecimal } from '../../../lib/home3d/measure';
import { cn } from '../../../lib/utils';
import { Input } from '../../ui/input';
import { Label } from '../../ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../ui/select';

/** A titled block of the editor's side panel. */
export function PanelSection({
  title,
  children,
  action,
}: {
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <section className="space-y-2 rounded-lg border border-border bg-background/60 p-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

/**
 * A number in meters, applied when it loses focus or on Enter (one op, one
 * undo step, not one per keystroke). Something that is not a number goes
 * back to the current value; `allowEmpty` lets an empty box mean "default".
 */
type NumberFieldProps = {
  label: string;
  value: number | null;
  onCommit: (value: number | null) => void;
  /** Advisory: the engine enforces the real limits and says why. */
  step?: number;
  min?: number;
  max?: number;
  hint?: string;
  allowEmpty?: boolean;
};

export function NumberField(props: NumberFieldProps) {
  // A new value from outside (undo, another edit) starts the box afresh.
  return <NumberInput key={String(props.value)} {...props} />;
}

function NumberInput({
  label,
  value,
  onCommit,
  hint,
  allowEmpty = false,
}: NumberFieldProps) {
  const id = useId();
  const hintId = useId();
  const shown = value === null ? '' : String(value);
  const [text, setText] = useState(shown);

  const commit = () => {
    if (text.trim() === '' && allowEmpty) {
      if (value !== null) onCommit(null);
      return;
    }
    const v = parseDecimal(text);
    if (v === null || v === value) {
      setText(shown);
      return;
    }
    onCommit(v);
  };

  return (
    <div className="space-y-1">
      <Label htmlFor={id} className="text-xs text-muted-foreground">
        {label}
      </Label>
      {/* Text, not type="number": a number input hands over '' for
          anything it cannot read ("2,5" in some locales, "1e"), which
          would read as "empty". parseDecimal takes both separators. */}
      <Input
        id={id}
        inputMode="decimal"
        autoComplete="off"
        value={text}
        aria-describedby={hint ? hintId : undefined}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
          if (e.key === 'Escape') setText(shown);
        }}
        className="h-8"
      />
      {hint && (
        <p id={hintId} className="text-xs text-muted-foreground">
          {hint}
        </p>
      )}
    </div>
  );
}

type TextFieldProps = {
  label: string;
  value: string;
  maxLength: number;
  onCommit: (value: string) => void;
};

/** A name, applied when it loses focus or on Enter. */
export function TextField(props: TextFieldProps) {
  return <TextInput key={props.value} {...props} />;
}

function TextInput({ label, value, maxLength, onCommit }: TextFieldProps) {
  const id = useId();
  const [text, setText] = useState(value);
  const commit = () => {
    const v = text.trim();
    if (!v || v === value) setText(value);
    else onCommit(v);
  };
  return (
    <div className="space-y-1">
      <Label htmlFor={id} className="text-xs text-muted-foreground">
        {label}
      </Label>
      <Input
        id={id}
        value={text}
        maxLength={maxLength}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
          if (e.key === 'Escape') setText(value);
        }}
        className="h-8"
      />
    </div>
  );
}

/** One of a few named options. */
export function ChoiceField<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  const id = useId();
  return (
    <div className="space-y-1">
      <Label htmlFor={id} className="text-xs text-muted-foreground">
        {label}
      </Label>
      <Select value={value} onValueChange={(v) => onChange(v as T)}>
        <SelectTrigger id={id} className="h-8">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

export function ColorSwatches({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string | undefined;
  onChange: (color: string | null) => void;
}) {
  const { t } = useTranslation();
  const labelId = useId();
  const current = value?.toLowerCase();
  return (
    <div className="space-y-1">
      <p id={labelId} className="text-xs text-muted-foreground">
        {label}
      </p>
      <div
        role="group"
        aria-labelledby={labelId}
        className="flex flex-wrap gap-1.5"
      >
        <button
          type="button"
          aria-pressed={!current}
          aria-label={t('home3d.edit.colorDefault')}
          title={t('home3d.edit.colorDefault')}
          onClick={() => current && onChange(null)}
          className={cn(
            'flex h-7 w-7 items-center justify-center rounded-full border border-dashed border-border text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            !current && 'ring-2 ring-primary',
          )}
        >
          {!current && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
        </button>
        {PAINT_SWATCHES.map((c) => (
          <button
            key={c}
            type="button"
            aria-pressed={current === c}
            aria-label={t('home3d.edit.colorName', { color: c })}
            title={c}
            onClick={() => current !== c && onChange(c)}
            style={{ backgroundColor: c }}
            className={cn(
              'h-7 w-7 rounded-full border border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              current === c && 'ring-2 ring-primary ring-offset-1',
            )}
          />
        ))}
      </div>
    </div>
  );
}
