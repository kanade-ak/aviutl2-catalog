/**
 * ステップのドラッグ並び替えを司る hook
 */
import { useCallback, useEffect, useRef } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import type { DragHandleState, RefCell, RegisterStepType } from '../types';

interface UseRegisterStepDragHandlersArgs {
  dragHandleRef: RefCell<DragHandleState>;
  installListRef: RefCell<HTMLDivElement | null>;
  uninstallListRef: RefCell<HTMLDivElement | null>;
  reorderSteps: (type: RegisterStepType, from: number, to: number) => void;
}

export default function useRegisterStepDragHandlers({
  dragHandleRef,
  installListRef,
  uninstallListRef,
  reorderSteps,
}: UseRegisterStepDragHandlersArgs) {
  const activeListenersRef = useRef<{
    move: (event: PointerEvent) => void;
    up: () => void;
    cancel: () => void;
  } | null>(null);

  const detachWindowListeners = useCallback(() => {
    const active = activeListenersRef.current;
    if (!active || typeof window === 'undefined') return;
    window.removeEventListener('pointermove', active.move);
    window.removeEventListener('pointerup', active.up);
    window.removeEventListener('pointercancel', active.cancel);
    activeListenersRef.current = null;
  }, []);

  const handlePointerMove = useCallback(
    (event: PointerEvent) => {
      const drag = dragHandleRef.current;
      if (!drag.active) return;
      event.preventDefault();
      const { floating, placeholder, container, offsetX, offsetY } = drag;
      if (!floating || !placeholder || !container) return;
      const dragOffsetX = offsetX ?? 0;
      const dragOffsetY = offsetY ?? 0;
      floating.style.top = `${event.clientY - dragOffsetY}px`;
      floating.style.left = `${event.clientX - dragOffsetX}px`;
      // placeholder と非表示の元カードを除いた実カードだけで挿入位置を計算する
      const siblings = Array.from(container.querySelectorAll<HTMLElement>('.step-card')).filter(
        (el) => !el.classList.contains('step-card--placeholder') && !el.classList.contains('step-card--drag-origin'),
      );
      let insertBefore: HTMLElement | null = null;
      for (const sibling of siblings) {
        if (sibling === placeholder) continue;
        const rect = sibling.getBoundingClientRect();
        if (event.clientY < rect.top + rect.height / 2) {
          insertBefore = sibling;
          break;
        }
      }
      if (insertBefore) {
        container.insertBefore(placeholder, insertBefore);
      } else {
        container.appendChild(placeholder);
      }
    },
    [dragHandleRef],
  );

  const finishDrag = useCallback(
    (commitReorder: boolean) => {
      const drag = dragHandleRef.current;
      if (!drag.active) return;
      drag.active = false;
      detachWindowListeners();
      const { floating, placeholder, container, type, index, origin, handle, pointerId } = drag;
      floating?.remove();
      if (handle?.releasePointerCapture && pointerId != null) {
        try {
          handle.releasePointerCapture(pointerId);
        } catch {}
      }
      if (container && placeholder && origin) {
        // React 管理下の DOM 順序は変更せず計算したインデックスだけ state に渡す
        const finalIndex = Array.from(container.children).indexOf(placeholder);
        origin.style.display = '';
        origin.classList.remove('step-card--drag-origin');
        placeholder.remove();
        if (commitReorder && type) {
          reorderSteps(type, index, finalIndex);
        }
      }
      dragHandleRef.current = { active: false, type: '', index: -1 };
    },
    [detachWindowListeners, dragHandleRef, reorderSteps],
  );

  useEffect(() => {
    return () => {
      finishDrag(false);
    };
  }, [finishDrag]);

  const startHandleDrag = useCallback(
    (type: RegisterStepType, index: number, event: ReactPointerEvent<HTMLButtonElement>) => {
      event.preventDefault();
      event.stopPropagation();
      if (typeof window === 'undefined') return;
      if (dragHandleRef.current.active) {
        finishDrag(false);
      }
      const container = type === 'install' ? installListRef.current : uninstallListRef.current;
      if (!container) return;
      const cards = Array.from(container.querySelectorAll<HTMLElement>('.step-card'));
      const card = cards[index];
      if (!card) return;
      const rect = card.getBoundingClientRect();
      const placeholder = document.createElement('div');
      placeholder.className =
        'step-card step-card--placeholder rounded-xl border-2 border-dashed border-blue-400/70 bg-blue-50/60 dark:border-blue-600 dark:bg-blue-900/20';
      placeholder.style.height = `${rect.height}px`;
      container.insertBefore(placeholder, card);

      const floating = card.cloneNode(true) as HTMLElement;
      floating.classList.add('step-card--floating', 'shadow-xl', 'ring-2', 'ring-blue-500/20');
      floating.style.width = `${rect.width}px`;
      floating.style.height = `${rect.height}px`;
      floating.style.position = 'fixed';
      floating.style.top = `${rect.top}px`;
      floating.style.left = `${rect.left}px`;
      floating.style.pointerEvents = 'none';
      floating.style.zIndex = '200';
      document.body.appendChild(floating);
      const sourceControls = card.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
        'input, select, textarea',
      );
      const floatingControls = floating.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
        'input, select, textarea',
      );
      floatingControls.forEach((ctrl, idx) => {
        const originCtrl = sourceControls[idx];
        if (!originCtrl) return;
        if (ctrl instanceof HTMLSelectElement && originCtrl instanceof HTMLSelectElement) {
          ctrl.value = originCtrl.value;
        } else if (
          ctrl instanceof HTMLInputElement &&
          originCtrl instanceof HTMLInputElement &&
          (ctrl.type === 'checkbox' || ctrl.type === 'radio')
        ) {
          ctrl.checked = originCtrl.checked;
        } else {
          ctrl.value = originCtrl.value;
        }
      });

      card.classList.add('step-card--drag-origin');
      card.style.display = 'none';

      dragHandleRef.current = {
        active: true,
        type,
        index,
        origin: card,
        floating,
        placeholder,
        container,
        offsetX: event.clientX - rect.left,
        offsetY: event.clientY - rect.top,
        handle: event.currentTarget,
        pointerId: event.pointerId,
      };

      if (event.currentTarget.setPointerCapture) {
        event.currentTarget.setPointerCapture(event.pointerId);
      }

      const up = () => finishDrag(true);
      const cancel = () => finishDrag(false);
      activeListenersRef.current = { move: handlePointerMove, up, cancel };
      window.addEventListener('pointermove', handlePointerMove);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', cancel);
    },
    [dragHandleRef, finishDrag, handlePointerMove, installListRef, uninstallListRef],
  );

  return { startHandleDrag };
}
