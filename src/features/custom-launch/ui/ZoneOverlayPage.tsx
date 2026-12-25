import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { useTranslation } from 'react-i18next';
import { ipc } from '@/utils/invokeIpc';
import type { Zone, ZoneNormRect, ZoneStateView } from '../model/types';

interface ZoneOverlayPageProps {
  monitorName: string;
  monitorIndex: number;
}

type DragState =
  | { mode: 'create'; startX: number; startY: number; rect: ZoneNormRect }
  | { mode: 'move'; zone: Zone; startX: number; startY: number; origin: ZoneNormRect; rect: ZoneNormRect }
  | { mode: 'resize'; zone: Zone; startX: number; startY: number; origin: ZoneNormRect; rect: ZoneNormRect };

const MIN_SIZE = 0.02;

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function round4(v: number): number {
  return Math.round(v * 10000) / 10000;
}

function rectFromPoints(x0: number, y0: number, x1: number, y1: number): ZoneNormRect {
  const x = clamp(Math.min(x0, x1), 0, 1);
  const y = clamp(Math.min(y0, y1), 0, 1);
  const w = clamp(Math.max(x0, x1), 0, 1) - x;
  const h = clamp(Math.max(y0, y1), 0, 1) - y;
  return { x: round4(x), y: round4(y), w: round4(w), h: round4(h) };
}

function zoneMonitorKey(zone: Zone): string {
  return zone.monitor || `display-${zone.monitorIndex}`;
}

function nextZoneName(existingZones: readonly Zone[], prefix: string): string {
  const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`^${escaped}\\s+(\\d+)$`);
  let maxNumber = 0;
  for (const z of existingZones) {
    const match = z.name.trim().match(pattern);
    if (match) {
      const n = Number(match[1]);
      if (Number.isFinite(n) && n > maxNumber) maxNumber = n;
    }
  }
  return `${prefix} ${maxNumber + 1}`;
}

function styleFor(rect: ZoneNormRect): React.CSSProperties {
  return {
    left: `${rect.x * 100}%`,
    top: `${rect.y * 100}%`,
    width: `${rect.w * 100}%`,
    height: `${rect.h * 100}%`,
  };
}

export default function ZoneOverlayPage({ monitorName, monitorIndex }: ZoneOverlayPageProps) {
  const { t } = useTranslation('settings');
  const [state, setState] = useState<ZoneStateView | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const rootRef = useRef<HTMLDivElement>(null);

  const reload = useCallback(async () => {
    try {
      setState(await ipc.getZoneState());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    void reload();
    let cancelled = false;
    let unlisten: (() => void) | null = null;
    void listen('zone-state-changed', () => {
      if (!cancelled) void reload();
    })
      .then((off) => {
        if (cancelled) off();
        else unlisten = off;
        return null;
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      if (unlisten) unlisten();
    };
  }, [reload]);

  const monitor = useMemo(() => {
    if (!state) return undefined;
    if (monitorName) {
      const byName = state.monitors.find((m) => m.name === monitorName);
      if (byName) return byName;
    }
    return state.monitors[monitorIndex];
  }, [monitorIndex, monitorName, state]);

  const resolvedMonitorIndex = monitor?.index ?? monitorIndex;
  const monitorKey = monitor?.name || monitorName || `display-${resolvedMonitorIndex}`;

  const zones = useMemo(
    () => (state?.zones ?? []).filter((z) => zoneMonitorKey(z) === monitorKey),
    [state, monitorKey],
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        void ipc.closeZoneOverlay();
        return;
      }
      if ((event.key === 'Delete' || event.key === 'Backspace') && selectedId && !drag && !saving) {
        event.preventDefault();
        setSelectedId(null);
        setSaving(true);
        setError('');
        void ipc
          .deleteZone({ id: selectedId })
          .then(() => reload())
          .catch((err: unknown) => {
            setError(err instanceof Error ? err.message : String(err));
          })
          .finally(() => {
            setSaving(false);
          });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedId, drag, saving, reload]);

  const toNormalized = (event: React.PointerEvent<HTMLDivElement>) => {
    const el = rootRef.current;
    if (!el) return { x: 0, y: 0 };
    const r = el.getBoundingClientRect();
    return {
      x: clamp((event.clientX - r.left) / Math.max(1, r.width), 0, 1),
      y: clamp((event.clientY - r.top) / Math.max(1, r.height), 0, 1),
    };
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || saving) return;
    const p = toNormalized(event);
    setSelectedId(null);
    setError('');
    rootRef.current?.setPointerCapture(event.pointerId);
    setDrag({ mode: 'create', startX: p.x, startY: p.y, rect: { x: p.x, y: p.y, w: 0, h: 0 } });
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!drag) return;
    const p = toNormalized(event);
    if (drag.mode === 'create') {
      setDrag({ ...drag, rect: rectFromPoints(drag.startX, drag.startY, p.x, p.y) });
      return;
    }
    if (drag.mode === 'move') {
      const dx = p.x - drag.startX;
      const dy = p.y - drag.startY;
      const x = clamp(drag.origin.x + dx, 0, 1 - drag.origin.w);
      const y = clamp(drag.origin.y + dy, 0, 1 - drag.origin.h);
      setDrag({ ...drag, rect: { ...drag.origin, x: round4(x), y: round4(y) } });
      return;
    }
    const dx = p.x - drag.startX;
    const dy = p.y - drag.startY;
    const w = clamp(drag.origin.w + dx, MIN_SIZE, 1 - drag.origin.x);
    const h = clamp(drag.origin.h + dy, MIN_SIZE, 1 - drag.origin.y);
    setDrag({ ...drag, rect: { ...drag.origin, w: round4(w), h: round4(h) } });
  };

  const handlePointerCancel = () => {
    setDrag(null);
  };

  const handlePointerUp = async () => {
    if (!drag) return;
    const current = drag;
    setDrag(null);
    if (current.mode === 'create') {
      if (current.rect.w < MIN_SIZE || current.rect.h < MIN_SIZE) return;
      const zone: Zone = {
        id: crypto.randomUUID(),
        name: nextZoneName(state?.zones ?? [], t('customLaunch.zoneDefaultPrefix')),
        monitor: monitorKey,
        monitorIndex: resolvedMonitorIndex,
        rect: current.rect,
      };
      setSaving(true);
      setError('');
      try {
        await ipc.saveZone({ zone });
        setSelectedId(zone.id);
        await reload();
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setSaving(false);
      }
      return;
    }
    const changed =
      current.rect.x !== current.origin.x ||
      current.rect.y !== current.origin.y ||
      current.rect.w !== current.origin.w ||
      current.rect.h !== current.origin.h;
    if (!changed) return;
    setSaving(true);
    setError('');
    try {
      await ipc.saveZone({ zone: { ...current.zone, rect: current.rect } });
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const startMove = (event: React.PointerEvent<HTMLDivElement>, zone: Zone) => {
    if (event.button !== 0 || saving) return;
    event.stopPropagation();
    setSelectedId(zone.id);
    setError('');
    const p = toNormalized(event);
    rootRef.current?.setPointerCapture(event.pointerId);
    setDrag({
      mode: 'move',
      zone,
      startX: p.x,
      startY: p.y,
      origin: zone.rect,
      rect: zone.rect,
    });
  };

  const startResize = (event: React.PointerEvent<HTMLDivElement>, zone: Zone) => {
    if (event.button !== 0 || saving) return;
    event.stopPropagation();
    setSelectedId(zone.id);
    setError('');
    const p = toNormalized(event);
    rootRef.current?.setPointerCapture(event.pointerId);
    setDrag({
      mode: 'resize',
      zone,
      startX: p.x,
      startY: p.y,
      origin: zone.rect,
      rect: zone.rect,
    });
  };

  const displayZones = zones.map((z) =>
    drag && drag.mode !== 'create' && drag.zone.id === z.id ? { ...z, rect: drag.rect } : z,
  );
  const draft = drag?.mode === 'create' ? drag.rect : null;

  return (
    <div
      ref={rootRef}
      className="overlay-root"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={() => void handlePointerUp()}
      onPointerCancel={handlePointerCancel}
    >
      <div className="overlay-hint" onPointerDown={(e) => e.stopPropagation()}>
        <span className="overlay-hint-title">{t('customLaunch.overlay.title')}</span>
        <span>{t('customLaunch.overlay.create')}</span>
        <span className="overlay-hint-sep">/</span>
        <span>{t('customLaunch.overlay.move')}</span>
        <span className="overlay-hint-sep">/</span>
        <span>{t('customLaunch.overlay.resize')}</span>
        <span className="overlay-hint-sep">/</span>
        <span>{t('customLaunch.overlay.delete')}</span>
        <button
          type="button"
          className="overlay-finish"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => void ipc.closeZoneOverlay()}
        >
          {t('customLaunch.overlay.finish')}
        </button>
      </div>

      {error ? (
        <div className="overlay-error" onPointerDown={(e) => e.stopPropagation()}>
          {error}
        </div>
      ) : null}

      <div className="overlay-monitor-label" onPointerDown={(e) => e.stopPropagation()}>
        {monitor
          ? `${monitor.name} — ${monitor.width}×${monitor.height}${monitor.primary ? ` (${t('customLaunch.primary')})` : ''}`
          : t('customLaunch.overlay.monitorFallback', { index: resolvedMonitorIndex })}
      </div>

      {displayZones.map((zone) => {
        const insetRight = zone.rect.x + zone.rect.w > 0.985;
        const insetBottom = zone.rect.y + zone.rect.h > 0.98;
        return (
          <div
            key={zone.id}
            className={`zone-box${selectedId === zone.id ? ' selected' : ''}`}
            style={styleFor(zone.rect)}
            onPointerDown={(e) => startMove(e, zone)}
          >
            <span className="zone-label">{zone.name}</span>
            <div
              className={`zone-handle${insetRight ? ' inset-right' : ''}${insetBottom ? ' inset-bottom' : ''}`}
              title={t('customLaunch.overlay.resizeTitle')}
              onPointerDown={(e) => startResize(e, zone)}
            />
          </div>
        );
      })}

      {draft && draft.w > 0 && draft.h > 0 ? (
        <div className="zone-box drafting" style={styleFor(draft)}>
          <span className="zone-label">{t('customLaunch.overlay.newZone')}</span>
        </div>
      ) : null}

      {!state ? (
        <div className="overlay-loading" onPointerDown={(e) => e.stopPropagation()}>
          {t('customLaunch.loading')}
        </div>
      ) : null}
    </div>
  );
}
