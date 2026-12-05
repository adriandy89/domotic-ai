import {
  Copy,
  Eye,
  EyeOff,
  Loader2,
  MonitorSmartphone,
  Plus,
  Trash2,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { api } from '../../lib/api';
import {
  buildDisplayEnv,
  buildHubSetup,
  displayMqttUser,
  isHubHost,
  randomHubPassword,
} from '../../lib/display-env';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Switch } from '../ui/switch';

interface DisplayRow {
  id: string;
  name: string;
  token_prefix: string;
  allow_control: boolean;
  allow_critical: boolean;
  last_used_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

interface CreateResponse {
  token: string;
  display: DisplayRow;
}

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:3000/api/v1';

function formatDate(value: string | null) {
  return value ? new Date(value).toLocaleString() : '—';
}

function errorStatus(error: unknown): number | undefined {
  return (error as { response?: { status?: number } })?.response?.status;
}

/**
 * The touchscreen displays of a home (Orange Pi): each with its own token,
 * shown once with a ready `display.env`, and revocable. MANAGER/ADMIN only
 * (the API checks it too).
 */
export function DisplaysPanel({
  homeId,
  homeUniqueId,
}: {
  homeId: string;
  homeUniqueId: string;
}) {
  const { t, i18n } = useTranslation();
  // The list as loaded for a home: loading while it is not this home's.
  const [loaded, setLoaded] = useState<{
    homeId: string;
    rows: DisplayRow[];
    failed: boolean;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [name, setName] = useState('');
  const [allowControl, setAllowControl] = useState(true);
  const [allowCritical, setAllowCritical] = useState(true);
  const [creating, setCreating] = useState(false);

  const [revealToken, setRevealToken] = useState<string | null>(null);
  const [revealDisplay, setRevealDisplay] = useState<DisplayRow | null>(null);
  // Hub mode (optional): the display's broker password, made here and
  // shown once with the token; never sent to the server.
  const [useHub, setUseHub] = useState(false);
  const [hubHost, setHubHost] = useState('127.0.0.1');
  const [hubPassword, setHubPassword] = useState('');
  const [showSecret, setShowSecret] = useState(false);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  const [revokeTarget, setRevokeTarget] = useState<DisplayRow | null>(null);
  const [revoking, setRevoking] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api
      .get<DisplayRow[]>(`/homes/${homeId}/displays`)
      .then((res) => {
        if (!cancelled) setLoaded({ homeId, rows: res.data, failed: false });
      })
      .catch(() => {
        if (!cancelled) setLoaded({ homeId, rows: [], failed: true });
      });
    return () => {
      cancelled = true;
    };
  }, [homeId]);

  const loading = loaded?.homeId !== homeId;
  const displays = loaded?.homeId === homeId ? loaded.rows : [];
  const setDisplays = (update: (rows: DisplayRow[]) => DisplayRow[]) =>
    setLoaded((prev) =>
      prev && prev.homeId === homeId
        ? { ...prev, rows: update(prev.rows) }
        : prev,
    );
  const shownError =
    error ??
    (!loading && loaded?.failed ? t('access.displays.loadError') : null);

  function openCreate() {
    setError(null);
    setName('');
    setAllowControl(true);
    setAllowCritical(true);
    setIsCreateOpen(true);
  }

  async function handleCreate() {
    if (!name.trim()) return;
    setCreating(true);
    setError(null);
    try {
      const res = await api.post<CreateResponse>(`/homes/${homeId}/displays`, {
        name: name.trim(),
        allowControl,
        allowCritical: allowControl && allowCritical,
      });
      setIsCreateOpen(false);
      setDisplays((prev) => [res.data.display, ...prev]);
      setShowSecret(false);
      setUseHub(false);
      setHubHost('127.0.0.1');
      setHubPassword(randomHubPassword());
      setRevealDisplay(res.data.display);
      setRevealToken(res.data.token);
    } catch (e) {
      setIsCreateOpen(false);
      setError(
        errorStatus(e) === 409
          ? t('access.displays.limitError')
          : t('access.displays.createError'),
      );
    } finally {
      setCreating(false);
    }
  }

  async function handleRevoke(row: DisplayRow) {
    setRevoking(true);
    try {
      await api.delete(`/homes/${homeId}/displays/${row.id}`);
      setDisplays((prev) =>
        prev.map((d) =>
          d.id === row.id ? { ...d, revoked_at: new Date().toISOString() } : d,
        ),
      );
      setRevokeTarget(null);
    } catch {
      setError(t('access.displays.revokeError'));
    } finally {
      setRevoking(false);
    }
  }

  function copy(value: string, field: string) {
    void navigator.clipboard.writeText(value);
    setCopiedField(field);
    setTimeout(() => setCopiedField(null), 1200);
  }

  const hubUser = revealDisplay ? displayMqttUser(revealDisplay.id) : '';
  const hubHostOk = isHubHost(hubHost.trim());
  const hub =
    useHub && hubHostOk && revealDisplay
      ? { host: hubHost.trim(), user: hubUser, password: hubPassword }
      : undefined;
  const env = revealToken
    ? buildDisplayEnv({
        apiBase: API_BASE,
        origin: window.location.origin,
        token: revealToken,
        language: i18n.language,
        hub,
      })
    : '';
  const hubSetup =
    hub && revealDisplay
      ? buildHubSetup({
          homeUniqueId,
          displayId: revealDisplay.id,
          displayName: revealDisplay.name,
          user: hubUser,
        })
      : '';
  const mask = (text: string) =>
    showSecret
      ? text
      : text
          .split(revealToken ?? '\u0000')
          .join('••••••••••••')
          .split(hubPassword || '\u0000')
          .join('••••••••••••');
  const live = displays.filter((d) => !d.revoked_at);

  return (
    <div className="border-t border-border pt-4">
      <div className="flex items-start justify-between gap-3 mb-4">
        <div>
          <h4 className="text-lg font-semibold text-foreground flex items-center gap-2">
            <MonitorSmartphone className="h-5 w-5 text-muted-foreground" />
            {t('access.displays.title')}
          </h4>
          <p className="text-sm text-muted-foreground">
            {t('access.displays.description')}
          </p>
        </div>
        <Button size="sm" onClick={openCreate}>
          <Plus className="h-4 w-4 mr-1" /> {t('access.displays.newDisplay')}
        </Button>
      </div>

      {shownError && (
        <p className="text-sm text-destructive bg-destructive/10 px-3 py-2 rounded mb-3">
          {shownError}
        </p>
      )}

      {loading ? (
        <div className="flex items-center justify-center p-4 text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin mr-2" />
          {t('common.loading')}
        </div>
      ) : live.length === 0 ? (
        <p className="text-sm text-muted-foreground p-4 border border-dashed border-border rounded-lg text-center">
          {t('access.displays.empty')}
        </p>
      ) : (
        <div className="rounded-lg border border-border/50 divide-y divide-border/50 bg-background/50">
          {live.map((row) => (
            <div
              key={row.id}
              className="flex flex-col md:flex-row md:items-center justify-between gap-2 p-3"
            >
              <div className="space-y-1">
                <p className="font-medium text-sm">{row.name}</p>
                <p className="font-mono text-xs text-muted-foreground">
                  {row.token_prefix}…
                </p>
              </div>
              <div className="flex flex-wrap gap-1">
                {row.allow_control ? (
                  <Badge variant="secondary">
                    {t('access.displays.permControl')}
                  </Badge>
                ) : (
                  <Badge variant="outline">
                    {t('access.displays.permViewOnly')}
                  </Badge>
                )}
                {row.allow_control && row.allow_critical && (
                  <Badge variant="warning">
                    {t('access.displays.permCritical')}
                  </Badge>
                )}
              </div>
              <div className="flex flex-col md:items-end gap-0.5 text-xs text-muted-foreground">
                <span>
                  {t('access.displays.lastUsed', {
                    date: formatDate(row.last_used_at),
                  })}
                </span>
                <span>
                  {t('access.displays.created', {
                    date: formatDate(row.created_at),
                  })}
                </span>
              </div>
              <Button
                variant="ghost"
                size="icon"
                className="text-destructive hover:text-destructive"
                onClick={() => setRevokeTarget(row)}
                title={t('access.displays.revoke')}
                aria-label={t('access.displays.revoke')}
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          ))}
        </div>
      )}

      {/* Create */}
      <Dialog open={isCreateOpen} onOpenChange={setIsCreateOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{t('access.displays.createTitle')}</DialogTitle>
            <DialogDescription>
              {t('access.displays.createDesc')}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-2">
            <div className="grid gap-2">
              <Label htmlFor={`display-name-${homeId}`}>
                {t('common.name')}
              </Label>
              <Input
                id={`display-name-${homeId}`}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t('access.displays.namePlaceholder')}
                autoFocus
                maxLength={80}
              />
            </div>
            <div className="flex items-start justify-between gap-3">
              <div>
                <Label htmlFor={`display-control-${homeId}`}>
                  {t('access.displays.allowControl')}
                </Label>
                <p className="text-xs text-muted-foreground">
                  {t('access.displays.allowControlHint')}
                </p>
              </div>
              <Switch
                id={`display-control-${homeId}`}
                checked={allowControl}
                onCheckedChange={setAllowControl}
              />
            </div>
            <div className="flex items-start justify-between gap-3">
              <div>
                <Label htmlFor={`display-critical-${homeId}`}>
                  {t('access.displays.allowCritical')}
                </Label>
                <p className="text-xs text-muted-foreground">
                  {t('access.displays.allowCriticalHint')}
                </p>
              </div>
              <Switch
                id={`display-critical-${homeId}`}
                checked={allowControl && allowCritical}
                disabled={!allowControl}
                onCheckedChange={setAllowCritical}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setIsCreateOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button onClick={handleCreate} disabled={creating || !name.trim()}>
              {creating ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                t('common.create')
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Shown once: only its own button closes it. */}
      <Dialog
        open={!!revealToken}
        onOpenChange={(open) => !open && setRevealToken(null)}
      >
        <DialogContent className="max-w-lg" dismiss="none">
          <DialogHeader>
            <DialogTitle>{t('access.displays.createdTitle')}</DialogTitle>
            <DialogDescription>
              {t('access.displays.createdDesc')}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2 py-2">
            <Label>{t('access.displays.tokenLabel')}</Label>
            <div className="relative">
              <Input
                readOnly
                value={revealToken ?? ''}
                type={showSecret ? 'text' : 'password'}
                className="font-mono text-sm pr-20"
              />
              <div className="absolute right-1 top-1/2 -translate-y-1/2 flex gap-1">
                <button
                  type="button"
                  onClick={() => setShowSecret((v) => !v)}
                  className="p-1.5 rounded text-muted-foreground hover:text-foreground"
                  aria-label={
                    showSecret
                      ? t('access.displays.hideToken')
                      : t('access.displays.showToken')
                  }
                >
                  {showSecret ? (
                    <EyeOff className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => revealToken && copy(revealToken, 'token')}
                  className="p-1.5 rounded text-muted-foreground hover:text-foreground"
                  aria-label={t('access.displays.copyToken')}
                >
                  <Copy className="h-4 w-4" />
                </button>
              </div>
            </div>
            {copiedField === 'token' && (
              <p className="text-xs text-muted-foreground">
                {t('access.displays.copied')}
              </p>
            )}

            <div className="flex items-center justify-between mt-3">
              <Label>{t('access.displays.envLabel')}</Label>
              <Button
                variant="outline"
                size="sm"
                onClick={() => copy(env, 'env')}
              >
                <Copy className="h-4 w-4 mr-1" />
                {t('access.displays.copyEnv')}
              </Button>
            </div>
            <pre className="bg-muted/40 p-3 rounded text-xs overflow-x-auto whitespace-pre">
              {mask(env)}
            </pre>
            {copiedField === 'env' && (
              <p className="text-xs text-muted-foreground">
                {t('access.displays.copied')}
              </p>
            )}
            <p className="text-xs text-muted-foreground">
              {t('access.displays.envHint')}
            </p>

            <div className="flex items-start justify-between gap-3 mt-3">
              <div>
                <Label htmlFor="display-use-hub">
                  {t('access.displays.hubToggle')}
                </Label>
                <p className="text-xs text-muted-foreground">
                  {t('access.displays.hubToggleHint')}
                </p>
              </div>
              <Switch
                id="display-use-hub"
                checked={useHub}
                onCheckedChange={setUseHub}
              />
            </div>
            {useHub && (
              <>
                <Label htmlFor="display-hub-host" className="mt-2">
                  {t('access.displays.hubHost')}
                </Label>
                <Input
                  id="display-hub-host"
                  value={hubHost}
                  onChange={(e) => setHubHost(e.target.value)}
                  className="font-mono text-sm"
                  aria-invalid={!hubHostOk}
                />
                <p
                  className={
                    hubHostOk
                      ? 'text-xs text-muted-foreground'
                      : 'text-xs text-destructive'
                  }
                >
                  {hubHostOk
                    ? t('access.displays.hubHostHint')
                    : t('access.displays.hubHostInvalid')}
                </p>
              </>
            )}
            {hubSetup && (
              <>
                <div className="flex items-center justify-between mt-3">
                  <Label>{t('access.displays.hubSetupLabel')}</Label>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => copy(hubSetup, 'hub')}
                  >
                    <Copy className="h-4 w-4 mr-1" />
                    {t('access.displays.copyEnv')}
                  </Button>
                </div>
                <pre className="bg-muted/40 p-3 rounded text-xs overflow-x-auto whitespace-pre">
                  {mask(hubSetup)}
                </pre>
                {copiedField === 'hub' && (
                  <p className="text-xs text-muted-foreground">
                    {t('access.displays.copied')}
                  </p>
                )}
                <p className="text-xs text-muted-foreground">
                  {t('access.displays.hubSetupHint')}
                </p>
              </>
            )}
            <p className="text-xs text-warning">
              {t('access.displays.treatLikePassword')}
            </p>
          </div>
          <DialogFooter>
            <Button
              onClick={() => {
                setRevealToken(null);
                setRevealDisplay(null);
                setHubPassword('');
              }}
            >
              {t('access.displays.savedIt')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Revoke */}
      <Dialog
        open={!!revokeTarget}
        onOpenChange={(open) => !open && setRevokeTarget(null)}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{t('access.displays.revokeTitle')}</DialogTitle>
            <DialogDescription>
              <Trans
                i18nKey="access.displays.revokeDesc"
                values={{ name: revokeTarget?.name }}
                components={{ b: <strong /> }}
              />
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRevokeTarget(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="destructive"
              onClick={() => revokeTarget && handleRevoke(revokeTarget)}
              disabled={revoking}
            >
              {revoking ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                t('access.displays.revoke')
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
