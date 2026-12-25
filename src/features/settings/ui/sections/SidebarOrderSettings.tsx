import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { ArrowDownUp, GripVertical, RotateCcw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import Button from '@/components/ui/Button';
import CollapsibleSection from '@/components/ui/CollapsibleSection';
import { layout, surface, text } from '@/components/ui/_styles';
import { cn } from '@/lib/cn';
import { SIDEBAR_VISIBILITY_GROUPS } from '@/layouts/app-shell/sidebarConfig';
import { useCustomShortcuts } from '@/utils/customShortcuts';
import { sortSidebarItemsByOrder, useSidebarOrder } from '@/utils/sidebarOrder';
import { useSidebarVisibility } from '@/utils/sidebarVisibility';
import { toErrorMessage } from '../../model/helpers';

interface OrderItem {
  id: string;
  label: string;
}

interface OrderGroup {
  id: 'main-menu' | 'shortcuts' | 'custom-shortcuts';
  label: string;
  items: OrderItem[];
  allIds: string[];
}

interface PointerDragState {
  groupId: OrderGroup['id'];
  id: string;
  pointerId: number;
  allIds: string[];
  initialIds: string[];
  previewIds: string[];
}

export default function SidebarOrderSettings() {
  const { t } = useTranslation(['settings', 'nav', 'common']);
  const { loaded, order, setSectionOrder, resetOrder } = useSidebarOrder();
  const { hiddenItemIdSet } = useSidebarVisibility();
  const { shortcuts: customShortcuts } = useCustomShortcuts();
  const [drag, setDrag] = useState<PointerDragState | null>(null);
  const dragRef = useRef<PointerDragState | null>(null);
  const [error, setError] = useState('');
  const dragging = Boolean(drag);
  const dragGroupId = drag?.groupId ?? '';
  const previewIds = useMemo(() => drag?.previewIds ?? [], [drag]);

  const groups = useMemo<OrderGroup[]>(() => {
    const applyPreviewOrder = (groupId: OrderGroup['id'], items: OrderItem[]): OrderItem[] => {
      const sorted = sortSidebarItemsByOrder(items, order);
      if (!dragging || dragGroupId !== groupId || previewIds.length === 0) return sorted;
      const indexMap = new Map(previewIds.map((id, index) => [id, index]));
      return sorted.toSorted((a, b) => {
        const ai = indexMap.get(a.id) ?? Number.MAX_SAFE_INTEGER;
        const bi = indexMap.get(b.id) ?? Number.MAX_SAFE_INTEGER;
        return ai - bi;
      });
    };

    const mainGroup = SIDEBAR_VISIBILITY_GROUPS.find((group) => group.id === 'main-menu');
    const shortcutGroup = SIDEBAR_VISIBILITY_GROUPS.find((group) => group.id === 'shortcuts');
    const buildGroup = (groupId: OrderGroup['id'], group: typeof mainGroup) => {
      if (!group) return { items: [] as OrderItem[], allIds: [] as string[] };
      const allSorted = sortSidebarItemsByOrder(
        group.items.map((item) => ({ id: item.id, label: t(`nav:${item.labelKey}`) })),
        order,
      );
      const visible = allSorted.filter((item) => !hiddenItemIdSet.has(item.id));
      return { items: applyPreviewOrder(groupId, visible), allIds: allSorted.map((item) => item.id) };
    };
    const allCustomSorted = sortSidebarItemsByOrder(
      customShortcuts.map((shortcut) => ({ id: `custom:${shortcut.id}`, label: shortcut.name })),
      order,
    );
    const visibleCustom = allCustomSorted.filter((item) => !hiddenItemIdSet.has(item.id));
    const main = buildGroup('main-menu', mainGroup);
    const shortcuts = buildGroup('shortcuts', shortcutGroup);
    return [
      { id: 'main-menu', label: t('nav:sections.mainMenu'), items: main.items, allIds: main.allIds },
      { id: 'shortcuts', label: t('nav:sections.shortcuts'), items: shortcuts.items, allIds: shortcuts.allIds },
      {
        id: 'custom-shortcuts',
        label: t('nav:sections.customShortcuts'),
        items: applyPreviewOrder('custom-shortcuts', visibleCustom),
        allIds: allCustomSorted.map((item) => item.id),
      },
    ];
  }, [customShortcuts, dragging, dragGroupId, hiddenItemIdSet, order, previewIds, t]);

  useEffect(() => {
    const handlePointerMove = (event: PointerEvent) => {
      const current = dragRef.current;
      if (!current || event.pointerId !== current.pointerId) return;
      event.preventDefault();
      const target = document
        .elementFromPoint(event.clientX, event.clientY)
        ?.closest<HTMLElement>('[data-order-item-id]');
      const targetId = target?.dataset.orderItemId;
      const targetGroupId = target?.dataset.orderGroupId;
      if (!targetId || targetGroupId !== current.groupId) return;
      const from = current.previewIds.indexOf(current.id);
      const to = current.previewIds.indexOf(targetId);
      if (from < 0 || to < 0 || from === to) return;
      const nextPreview = [...current.previewIds];
      const [moved] = nextPreview.splice(from, 1);
      nextPreview.splice(to, 0, moved);
      const nextDrag: PointerDragState = { ...current, previewIds: nextPreview };
      dragRef.current = nextDrag;
      setDrag(nextDrag);
    };

    const cancelDrag = (event: PointerEvent) => {
      const current = dragRef.current;
      if (!current || event.pointerId !== current.pointerId) return;
      dragRef.current = null;
      setDrag(null);
    };

    const finishDrag = (event: PointerEvent) => {
      const current = dragRef.current;
      if (!current || event.pointerId !== current.pointerId) return;
      dragRef.current = null;
      setDrag(null);
      if (current.initialIds.join('\u0000') === current.previewIds.join('\u0000')) return;
      // 非表示項目の元の位置を保ったまま表示中項目だけ新しい順序に差し替える
      const visibleSet = new Set(current.initialIds);
      let cursor = 0;
      const mergedOrder = current.allIds.map((id) => (visibleSet.has(id) ? current.previewIds[cursor++] : id));
      setError('');
      void setSectionOrder(current.allIds, mergedOrder).catch((err: unknown) => {
        setError(toErrorMessage(err, t('common:errors.unknown')));
      });
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: false });
    window.addEventListener('pointerup', finishDrag);
    window.addEventListener('pointercancel', cancelDrag);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', finishDrag);
      window.removeEventListener('pointercancel', cancelDrag);
    };
  }, [setSectionOrder, t]);

  const beginDrag = useCallback(
    (
      event: ReactPointerEvent<HTMLLIElement>,
      groupId: OrderGroup['id'],
      itemId: string,
      allIds: string[],
      visibleIds: string[],
    ) => {
      if (event.button !== 0) return;
      event.preventDefault();
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {}
      const nextDrag: PointerDragState = {
        groupId,
        id: itemId,
        pointerId: event.pointerId,
        allIds: [...allIds],
        initialIds: [...visibleIds],
        previewIds: [...visibleIds],
      };
      dragRef.current = nextDrag;
      setDrag(nextDrag);
      setError('');
    },
    [],
  );

  const handleResetOrder = useCallback(() => {
    setError('');
    void resetOrder().catch((err: unknown) => {
      setError(toErrorMessage(err, t('common:errors.unknown')));
    });
  }, [resetOrder, t]);

  return (
    <CollapsibleSection
      storageKey="extensions:section:sidebar-order"
      icon={ArrowDownUp}
      title={t('extension.sidebarOrder.title')}
    >
      <div className="p-6 space-y-4">
        <div className={cn(layout.rowBetweenWrapGap2, 'items-start')}>
          <p className={text.mutedXs}>{t('extension.sidebarOrder.description')}</p>
          <Button
            variant="secondary"
            size="sm"
            type="button"
            className="shrink-0 cursor-pointer"
            disabled={!loaded || order.length === 0}
            onClick={handleResetOrder}
          >
            <RotateCcw size={14} /> {t('extension.sidebarOrder.reset')}
          </Button>
        </div>

        {!loaded ? (
          <div className={text.mutedXs}>{t('common:status.preparing')}</div>
        ) : (
          <div className="space-y-4">
            {groups.map((group) => (
              <div key={group.id} className="space-y-2">
                <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">{group.label}</div>
                {group.items.length === 0 ? (
                  <div className={text.mutedXs}>
                    {group.id === 'custom-shortcuts'
                      ? t('extension.customShortcuts.empty')
                      : t('extension.sidebarOrder.empty')}
                  </div>
                ) : (
                  <ul className="space-y-1.5">
                    {group.items.map((item) => {
                      const ids = group.items.map((entry) => entry.id);
                      const isDragging = dragging && drag?.id === item.id && drag.groupId === group.id;
                      return (
                        <li
                          key={item.id}
                          data-order-item-id={item.id}
                          data-order-group-id={group.id}
                          onPointerDown={(event) => beginDrag(event, group.id, item.id, group.allIds, ids)}
                          className={cn(
                            surface.panelLgSubtle,
                            'flex cursor-grab touch-none items-center gap-2 px-3 py-2 text-sm select-none active:cursor-grabbing',
                            isDragging && 'border-blue-400 opacity-70 dark:border-blue-500',
                          )}
                        >
                          <GripVertical size={16} className="shrink-0 text-slate-400" aria-hidden="true" />
                          <span className="min-w-0 flex-1 truncate">{item.label}</span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            ))}
          </div>
        )}

        {error ? (
          <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-900/20 dark:text-red-300">
            {error}
          </div>
        ) : null}
      </div>
    </CollapsibleSection>
  );
}
