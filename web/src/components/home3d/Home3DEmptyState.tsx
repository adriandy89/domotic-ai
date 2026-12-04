import {
  Box,
  LayoutTemplate,
  PencilRuler,
  Sparkles,
  type LucideIcon,
} from 'lucide-react';
import { lazy, Suspense, useId, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { layoutFromTemplate } from '../../lib/home3d/from-template';
import { saveErrorMessage, templateLabels } from '../../lib/home3d/messages';
import { planPermissions } from '../../lib/plan-permissions';
import { useAuthStore } from '../../store/useAuthStore';
import { useDevicesStore, type Device } from '../../store/useDevicesStore';
import { useHomeLayoutStore } from '../../store/useHomeLayoutStore';
import type { Home } from '../../store/useHomesStore';
import { TEMPLATE_IDS } from '../../vendor/home-layout';
import type { TemplateId } from '../../vendor/home-layout';
import { Button } from '../ui/button';
import { SegmentedControl } from '../ui/segmented-control';
import { Home3DLoading } from './Home3DTab';

const Home3DViewer = lazy(() => import('./Home3DViewer'));

function OptionCard({
  icon: Icon,
  title,
  description,
  action,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 text-left">
      <div className="flex items-start justify-between gap-2">
        <div className="rounded-lg bg-primary/10 p-2 text-primary">
          <Icon className="h-5 w-5" aria-hidden="true" />
        </div>
      </div>
      <div className="space-y-1">
        <p className="font-display font-semibold text-foreground">{title}</p>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
      {action && <div className="mt-auto pt-1">{action}</div>}
    </div>
  );
}

function TemplatePicker({
  home,
  onCancel,
}: {
  home: Home;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const devicesById = useDevicesStore((s) => s.devices);
  const deviceIds = useDevicesStore((s) => s.devicesByHome[home.id]);
  const saveLayout = useHomeLayoutStore((s) => s.saveLayout);
  const fetchLayout = useHomeLayoutStore((s) => s.fetchLayout);
  const [templateId, setTemplateId] = useState<TemplateId>('flat-2br');
  const [saving, setSaving] = useState(false);
  const labelId = useId();

  const devices = useMemo(
    () =>
      (deviceIds ?? [])
        .map((id) => devicesById[id])
        .filter((d): d is Device => Boolean(d)),
    [deviceIds, devicesById],
  );
  const labels = useMemo(() => templateLabels(t), [t]);
  const { doc, placed } = useMemo(
    () => layoutFromTemplate(templateId, devices, labels),
    [templateId, devices, labels],
  );

  const save = async () => {
    setSaving(true);
    const result = await saveLayout(home.id, doc, 0, 'template');
    setSaving(false);
    if (result.ok) return; // The view switches to the saved home.
    const message = saveErrorMessage(t, result.error);
    if (message) toast.error(message);
    // Someone set one up meanwhile: show theirs.
    if (result.error.kind === 'conflict') void fetchLayout(home.id);
  };

  return (
    <section aria-labelledby={labelId} className="space-y-4">
      <div className="space-y-1">
        <h2
          id={labelId}
          className="font-display text-lg font-semibold text-foreground"
        >
          {t('home3d.templates.title')}
        </h2>
        <p className="text-sm text-muted-foreground">
          {t('home3d.templates.description')}
        </p>
      </div>
      <div className="space-y-2">
        <SegmentedControl
          aria-label={t('home3d.templates.label')}
          value={templateId}
          onValueChange={setTemplateId}
          options={TEMPLATE_IDS.map((id) => ({
            value: id,
            label: t(`home3d.templates.${id}.name`),
          }))}
          className="flex-wrap"
        />
        <p className="text-sm text-muted-foreground">
          {t(`home3d.templates.${templateId}.summary`)}
        </p>
      </div>
      <Suspense fallback={<Home3DLoading />}>
        <Home3DViewer home={home} doc={doc} preview />
      </Suspense>
      <p className="text-sm text-muted-foreground" aria-live="polite">
        {placed > 0
          ? t('home3d.templates.devicesCarried', { count: placed })
          : t('home3d.templates.noDevicesCarried')}
      </p>
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="outline" onClick={onCancel} disabled={saving}>
          {t('home3d.templates.cancel')}
        </Button>
        <Button onClick={() => void save()} disabled={saving}>
          {saving ? t('home3d.templates.saving') : t('home3d.templates.save')}
        </Button>
      </div>
    </section>
  );
}

/**
 * A home with no 3D layout yet: three ways to start, a template, drawing
 * it or describing it to the design assistant. Who may not edit (USER,
 * GUEST) is told to ask a manager.
 */
export function Home3DEmptyState({
  home,
  onDraw,
  onDescribe,
}: {
  home: Home;
  /** Opens the editor on an empty home. */
  onDraw: () => void;
  /** Opens the editor on an empty home, with the design assistant. */
  onDescribe: () => void;
}) {
  const { t } = useTranslation();
  const role = useAuthStore((s) => s.user?.role);
  const { canEditPlan } = planPermissions(role);
  const [picking, setPicking] = useState(false);
  const titleId = useId();

  if (picking && canEditPlan) {
    return <TemplatePicker home={home} onCancel={() => setPicking(false)} />;
  }

  return (
    <section
      aria-labelledby={titleId}
      className="space-y-5 rounded-xl border border-dashed border-border px-4 py-8 sm:px-6"
    >
      <div className="flex flex-col items-center gap-3 text-center">
        <div className="rounded-full bg-primary/10 p-3 text-primary">
          <Box className="h-6 w-6" aria-hidden="true" />
        </div>
        <div className="space-y-1">
          <h2
            id={titleId}
            className="font-display text-base font-semibold text-foreground"
          >
            {t('home3d.empty.title', { name: home.name })}
          </h2>
          <p className="mx-auto max-w-md text-sm text-muted-foreground">
            {canEditPlan
              ? t('home3d.empty.description')
              : t('home3d.empty.askManager')}
          </p>
        </div>
      </div>
      {canEditPlan && (
        <div className="grid gap-3 sm:grid-cols-3">
          <OptionCard
            icon={LayoutTemplate}
            title={t('home3d.empty.template.title')}
            description={t('home3d.empty.template.description')}
            action={
              <Button className="w-full" onClick={() => setPicking(true)}>
                {t('home3d.empty.template.action')}
              </Button>
            }
          />
          <OptionCard
            icon={PencilRuler}
            title={t('home3d.empty.draw.title')}
            description={t('home3d.empty.draw.description')}
            action={
              <Button variant="outline" className="w-full" onClick={onDraw}>
                {t('home3d.empty.draw.action')}
              </Button>
            }
          />
          <OptionCard
            icon={Sparkles}
            title={t('home3d.empty.assistant.title')}
            description={t('home3d.empty.assistant.description')}
            action={
              <Button variant="outline" className="w-full" onClick={onDescribe}>
                {t('home3d.empty.assistant.action')}
              </Button>
            }
          />
        </div>
      )}
    </section>
  );
}
