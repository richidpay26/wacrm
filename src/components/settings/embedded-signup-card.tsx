'use client';

import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { CheckCircle2, Loader2, Smartphone, AlertTriangle } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { tokenExpiryState } from '@/lib/whatsapp/token-expiry';

type EsClientConfig = { app_id: string; config_id: string; sdk_version: string };

type FbLoginResponse = { authResponse?: { code?: string } | null; status?: string };
type FbSdk = {
  init: (opts: Record<string, unknown>) => void;
  login: (cb: (res: FbLoginResponse) => void, opts: Record<string, unknown>) => void;
};
type FbWindow = Window & { FB?: FbSdk; fbAsyncInit?: () => void };

type SessionInfo = {
  event: string;
  phone_number_id?: string;
  waba_id?: string;
  messaging_account_ids?: string[];
  business_id?: string;
  is_on_biz_app?: boolean;
};

type ConnectResult = {
  success?: boolean;
  coexistence?: boolean;
  registration_error?: string | null;
  imports?: { contacts?: string; history?: string };
  error?: string;
};

const SDK_SRC = 'https://connect.facebook.net/en_US/sdk.js';
let sdkPromise: Promise<FbSdk> | null = null;

/** Load and init Meta's JS SDK once per page. */
function loadSdk(cfg: EsClientConfig): Promise<FbSdk> {
  if (sdkPromise) return sdkPromise;
  sdkPromise = new Promise<FbSdk>((resolve, reject) => {
    const w = window as FbWindow;
    if (w.FB) {
      w.FB.init({ appId: cfg.app_id, autoLogAppEvents: true, xfbml: false, version: cfg.sdk_version });
      resolve(w.FB);
      return;
    }
    w.fbAsyncInit = () => {
      w.FB!.init({ appId: cfg.app_id, autoLogAppEvents: true, xfbml: false, version: cfg.sdk_version });
      resolve(w.FB!);
    };
    const s = document.createElement('script');
    s.src = SDK_SRC;
    s.async = true;
    s.defer = true;
    s.crossOrigin = 'anonymous';
    s.onerror = () => {
      sdkPromise = null;
      reject(new Error('sdk'));
    };
    document.body.appendChild(s);
  });
  return sdkPromise;
}

function isMetaOrigin(origin: string): boolean {
  try {
    const host = new URL(origin).hostname;
    return host === 'facebook.com' || host.endsWith('.facebook.com');
  } catch {
    return false;
  }
}

interface Props {
  canEdit: boolean;
  connectedVia?: string;
  isCoexistence?: boolean;
  historyStatus?: string | null;
  tokenExpiresAt?: string | null;
  /** Reports whether one-click connect is configured on this server. */
  onAvailability: (enabled: boolean) => void;
  onConnected: () => void | Promise<void>;
}

export function EmbeddedSignupCard({
  canEdit,
  connectedVia,
  isCoexistence,
  historyStatus,
  tokenExpiresAt,
  onAvailability,
  onConnected,
}: Props) {
  const t = useTranslations('Settings.whatsapp.es');
  const [cfg, setCfg] = useState<EsClientConfig | null>(null);
  const [sdk, setSdk] = useState<FbSdk | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ConnectResult | null>(null);
  const session = useRef<SessionInfo | null>(null);
  const [now, setNow] = useState(0);
  const availabilityRef = useRef(onAvailability);

  useEffect(() => {
    availabilityRef.current = onAvailability;
  }, [onAvailability]);

  useEffect(() => {
    const id = setTimeout(() => setNow(Date.now()), 0);
    return () => clearTimeout(id);
  }, [tokenExpiresAt]);

  useEffect(() => {
    let alive = true;
    fetch('/api/whatsapp/embedded-signup')
      .then((r) => (r.ok ? r.json() : null))
      .then((payload) => {
        if (!alive) return;
        const d = payload?.data;
        if (d?.enabled && d.app_id && d.config_id) {
          const next = { app_id: d.app_id, config_id: d.config_id, sdk_version: d.sdk_version };
          setCfg(next);
          availabilityRef.current(true);
          // Load the SDK now: FB.login must run straight from the click,
          // or the browser blocks Meta's window as a popup.
          loadSdk(next)
            .then((fb) => alive && setSdk(fb))
            .catch(() => alive && setResult({ error: t('sdkFailed') }));
        } else {
          availabilityRef.current(false);
        }
      })
      .catch(() => alive && availabilityRef.current(false));
    return () => {
      alive = false;
    };
  }, [t]);

  // Meta posts the picked number and account to the page as a message.
  useEffect(() => {
    function onMessage(event: MessageEvent) {
      if (!isMetaOrigin(event.origin)) return;
      let data: unknown = event.data;
      if (typeof data === 'string') {
        try {
          data = JSON.parse(data);
        } catch {
          return;
        }
      }
      const msg = data as { type?: string; event?: string; data?: Record<string, unknown> };
      if (msg?.type !== 'WA_EMBEDDED_SIGNUP') return;
      if (msg.event === 'CANCEL' || msg.event === 'ERROR') {
        session.current = { event: msg.event };
        return;
      }
      session.current = { event: msg.event ?? '', ...(msg.data as Omit<SessionInfo, 'event'>) };
    }
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  async function finish(code: string) {
    // The session message can land a moment after the login callback.
    for (let i = 0; i < 20 && !session.current; i++) {
      await new Promise((r) => setTimeout(r, 150));
    }
    const info = session.current;
    if (!info || info.event === 'CANCEL' || info.event === 'ERROR') {
      setBusy(false);
      setResult({ error: t('notFinished') });
      return;
    }
    const waba = info.messaging_account_ids?.[0] ?? info.waba_id;
    try {
      const res = await fetch('/api/whatsapp/embedded-signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code,
          event: info.event,
          phone_number_id: info.phone_number_id,
          waba_id: waba,
          business_id: info.business_id,
          is_on_biz_app: info.is_on_biz_app === true,
        }),
      });
      const payload = (await res.json().catch(() => ({}))) as ConnectResult;
      if (!res.ok) {
        setResult({ error: payload.error || t('failed') });
        return;
      }
      setResult(payload);
      toast.success(t('connectedToast'));
      await onConnected();
    } catch {
      setResult({ error: t('failed') });
    } finally {
      setBusy(false);
    }
  }

  function connect() {
    if (!cfg || !sdk) return;
    setBusy(true);
    setResult(null);
    session.current = null;
    sdk.login(
      (res) => {
        const code = res?.authResponse?.code;
        if (!code) {
          setBusy(false);
          setResult({ error: t('notFinished') });
          return;
        }
        void finish(code);
      },
      {
        config_id: cfg.config_id,
        response_type: 'code',
        override_default_response_type: true,
        extras: { setup: {}, version: 'v5' },
      },
    );
  }

  if (!cfg) return null;

  const viaSignup = connectedVia === 'embedded_signup';
  const expiry = viaSignup && now ? tokenExpiryState(tokenExpiresAt, now) : { kind: 'ok' as const };
  const expiresOn =
    viaSignup && tokenExpiresAt ? new Date(tokenExpiresAt).toLocaleDateString() : null;
  const historyLabel =
    historyStatus && ['pending', 'importing', 'done', 'declined', 'failed'].includes(historyStatus)
      ? t(`history.${historyStatus}` as 'history.pending')
      : null;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-foreground">{t('title')}</CardTitle>
        <CardDescription className="text-muted-foreground">{t('description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {viaSignup && (
          <div className="flex items-start gap-2 text-sm text-foreground">
            <CheckCircle2 className="size-4 mt-0.5 shrink-0 text-primary" />
            <div className="space-y-1">
              <p>{isCoexistence ? t('connectedCoex') : t('connectedCloud')}</p>
              {isCoexistence && historyLabel && (
                <p className="text-muted-foreground">{historyLabel}</p>
              )}
              {expiry.kind === 'ok' && expiresOn && (
                <p className="text-muted-foreground">{t('expiresOn', { date: expiresOn })}</p>
              )}
            </div>
          </div>
        )}

        {expiry.kind !== 'ok' && (
          <div className="flex items-start gap-2 text-sm text-destructive" role="alert">
            <AlertTriangle className="size-4 mt-0.5 shrink-0" />
            <span>
              {expiry.kind === 'expired'
                ? t('tokenExpired')
                : t('tokenExpiring', { days: expiry.daysLeft })}
            </span>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={connect} disabled={!canEdit || !sdk || busy}>
            {busy ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Smartphone className="size-4" />
            )}
            {busy ? t('connecting') : viaSignup ? t('reconnect') : t('connect')}
          </Button>
          {!canEdit && <span className="text-xs text-muted-foreground">{t('adminOnly')}</span>}
        </div>

        <p className="text-xs text-muted-foreground leading-relaxed">{t('appHint')}</p>

        {result?.error && (
          <div className="flex items-start gap-2 text-sm text-destructive" role="alert">
            <AlertTriangle className="size-4 mt-0.5 shrink-0" />
            <span>{result.error}</span>
          </div>
        )}
        {result && !result.error && (
          <div className="space-y-1 text-sm text-foreground" role="status">
            <p>{result.coexistence ? t('doneCoex') : t('doneCloud')}</p>
            {result.coexistence && result.imports?.history === 'requested' && (
              <p className="text-muted-foreground">{t('importStarted')}</p>
            )}
            {result.coexistence && (result.imports?.history === 'failed' || result.imports?.contacts === 'failed') && (
              <p className="text-muted-foreground">{t('importFailed')}</p>
            )}
            {result.registration_error && (
              <p className="text-destructive">{t('registerFailed', { error: result.registration_error })}</p>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
