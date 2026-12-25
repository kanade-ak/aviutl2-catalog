import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, HardDrive, Loader2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import SidebarSectionLabel from './SidebarSectionLabel';
import { cn } from '@/lib/cn';
import useAviutl2Profiles from '@/features/settings/ui/hooks/useAviutl2Profiles';
import { useCatalog, useCatalogDispatch } from '@/utils/catalogStore';

interface SidebarProfileDropdownProps {
  isSidebarCollapsed: boolean;
}

interface MenuRect {
  left: number;
  top: number;
  width: number;
}

const MENU_ESTIMATED_HEIGHT = 320;

export default function SidebarProfileDropdown({ isSidebarCollapsed }: SidebarProfileDropdownProps) {
  const { t } = useTranslation(['settings', 'common']);
  const { items } = useCatalog();
  const dispatch = useCatalogDispatch();
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);
  const [menuRect, setMenuRect] = useState<MenuRect | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const { profiles, activeProfileId, loaded, busy, switchProfile } = useAviutl2Profiles({
    items,
    dispatch,
    onActiveProfileChanged: useCallback(() => undefined, []),
    onError: useCallback((message: string) => setError(message), []),
    onSuccess: useCallback(() => undefined, []),
  });

  const activeProfile = profiles.find((profile) => profile.id === activeProfileId);
  const activeLabel = activeProfile?.name || activeProfile?.aviutl2Root || '';
  const sectionLabel = t('settings:sections.environments');

  const updateMenuRect = useCallback(() => {
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    const width = isSidebarCollapsed ? 240 : Math.max(rect.width, 220);
    const preferredLeft = rect.left;
    const left = Math.max(8, Math.min(preferredLeft, window.innerWidth - width - 8));
    const top = Math.max(8, Math.min(rect.bottom + 6, window.innerHeight - MENU_ESTIMATED_HEIGHT));
    setMenuRect({ left, top, width });
  }, [isSidebarCollapsed]);

  useEffect(() => {
    if (!open) return;
    updateMenuRect();
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (menuRef.current?.contains(target) || buttonRef.current?.contains(target)) return;
      setOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('resize', updateMenuRect);
    window.addEventListener('scroll', updateMenuRect, true);
    document.addEventListener('pointerdown', handlePointerDown, true);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('resize', updateMenuRect);
      window.removeEventListener('scroll', updateMenuRect, true);
      document.removeEventListener('pointerdown', handlePointerDown, true);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, updateMenuRect]);

  const toggleOpen = () => {
    setError('');
    setOpen((prev) => !prev);
  };

  const handleSelect = (id: string) => {
    setError('');
    if (id === activeProfileId) {
      setOpen(false);
      return;
    }
    setOpen(false);
    void switchProfile(id);
  };

  const menuStyle = useMemo(
    () => (menuRect ? { left: menuRect.left, top: menuRect.top, width: menuRect.width } : undefined),
    [menuRect],
  );

  const buttonTitle = activeLabel ? `${sectionLabel}: ${activeLabel}` : sectionLabel;

  return (
    <div className="px-3 pt-3 pb-1 select-none">
      {!isSidebarCollapsed ? (
        <SidebarSectionLabel label={sectionLabel} isCollapsed={false} hideDivider className="mb-1" />
      ) : null}
      <button
        ref={buttonRef}
        type="button"
        title={buttonTitle}
        aria-label={buttonTitle}
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={!loaded}
        onClick={toggleOpen}
        className={cn(
          'w-full flex items-center rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 text-slate-700 dark:text-slate-200 transition-colors cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800 disabled:cursor-default disabled:opacity-60',
          isSidebarCollapsed ? 'h-11 justify-center' : 'gap-2 px-3 py-2 text-left text-sm',
        )}
      >
        <HardDrive size={16} className="shrink-0 text-slate-500 dark:text-slate-400" />
        {!isSidebarCollapsed ? (
          <>
            <span className="min-w-0 flex-1 truncate font-medium">
              {loaded ? activeLabel || '—' : t('common:status.preparing')}
            </span>
            {busy ? (
              <Loader2 size={14} className="shrink-0 animate-spin text-slate-400" aria-hidden="true" />
            ) : (
              <ChevronDown
                size={14}
                className={cn('shrink-0 text-slate-400 transition-transform duration-200', open && 'rotate-180')}
                aria-hidden="true"
              />
            )}
          </>
        ) : null}
      </button>

      {error ? (
        <div className="mt-1.5 px-1 text-[11px] leading-snug text-red-600 dark:text-red-400">{error}</div>
      ) : null}

      {open && menuRect
        ? createPortal(
            <div
              ref={menuRef}
              role="listbox"
              aria-label={sectionLabel}
              className="fixed z-[9999] rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg dark:border-slate-700 dark:bg-slate-800"
              style={menuStyle}
            >
              <div className="px-2 py-1 text-[10px] font-bold tracking-wider text-slate-400 uppercase">
                {sectionLabel}
              </div>
              <ul className="max-h-64 space-y-1 overflow-y-auto">
                {profiles.map((profile) => {
                  const isActive = profile.id === activeProfileId;
                  return (
                    <li key={profile.id}>
                      <button
                        type="button"
                        role="option"
                        aria-selected={isActive}
                        disabled={busy}
                        onClick={() => handleSelect(profile.id)}
                        className={cn(
                          'w-full flex cursor-pointer items-start gap-2 rounded-lg px-2 py-2 text-left text-sm transition-colors hover:bg-slate-100 disabled:cursor-default disabled:opacity-60 dark:hover:bg-slate-700',
                          isActive && 'bg-blue-50 dark:bg-blue-900/30',
                        )}
                      >
                        <Check
                          size={14}
                          className={cn(
                            'mt-0.5 shrink-0 text-blue-600 dark:text-blue-400',
                            isActive ? 'opacity-100' : 'opacity-0',
                          )}
                          aria-hidden="true"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-medium text-slate-800 dark:text-slate-100">
                            {profile.name}
                          </span>
                          <span className="block truncate font-mono text-xs text-slate-500 dark:text-slate-400">
                            {profile.aviutl2Root}
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
