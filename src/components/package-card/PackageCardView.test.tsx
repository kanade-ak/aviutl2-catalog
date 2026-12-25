// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseSearchQuery } from '@/utils/query';
import { analyzePackageSearchHighlight } from '@/utils/searchHighlight';
import PackageCardView from './PackageCardView';
import type { PackageCardViewProps } from './types';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, params?: Record<string, unknown>) => {
      if (params?.author) return `${key}:${String(params.author)}`;
      if (params?.name) return `${key}:${String(params.name)}`;
      return key;
    },
  }),
}));

afterEach(() => {
  cleanup();
});

function createProps(overrides: Partial<PackageCardViewProps> = {}): PackageCardViewProps {
  return {
    item: {
      id: 'author.pkg',
      name: 'Sample Plugin',
      author: 'TestAuthor',
      packageType: 'mod',
      tags: ['UI', 'フォント', '補助', 'タグ4', 'タグ5'],
      summary: 'Sample summary text',
      thumbnailUrl: 'https://example.com/thumb.png',
      updatedAt: Date.parse('2026-12-24'),
      installed: false,
      packagePageUrl: 'https://github.com/test/sample',
    },
    thumbnail: 'https://example.com/thumb.png',
    category: 'mod',
    categoryLabel: 'MOD',
    lastUpdated: '2026/12/24',
    isInstalled: false,
    hasUpdate: false,
    isPauseStateLoaded: true,
    isUpdatePaused: false,
    canInstall: true,
    busyAction: 'idle',
    isBusy: false,
    progress: { ratio: 0, label: '' },
    onOpenDetail: vi.fn(),
    onDownload: vi.fn(async () => undefined),
    onUpdate: vi.fn(async () => undefined),
    onRemove: vi.fn(async () => undefined),
    isFavorite: false,
    useClassicCard: false,
    canOpenDistributionSite: true,
    onToggleFavorite: vi.fn(),
    onOpenDistributionSite: vi.fn(),
    onHidePackage: vi.fn(),
    onHideAuthor: vi.fn(),
    onFilterByAuthor: vi.fn(),
    ...overrides,
  };
}

describe('PackageCardView', () => {
  it('renders custom layout with star outside kebab menu, kebab actions, author filter, and folded tags', () => {
    const props = createProps();
    render(<PackageCardView {...props} />);

    // Tags remain folded (+2 for 5 tags)
    expect(screen.getByText('UI')).toBeTruthy();
    expect(screen.getByText('+2')).toBeTruthy();
    expect(screen.queryByText('タグ4')).toBeNull();

    // Category badge is rendered once in meta row (not overlaid on thumbnail)
    expect(screen.getAllByText('MOD')).toHaveLength(1);

    // Favorite button is outside menu and does not trigger detail navigation
    fireEvent.click(screen.getByRole('button', { name: 'card.favorite' }));
    expect(props.onToggleFavorite).toHaveBeenCalledTimes(1);
    expect(props.onOpenDetail).not.toHaveBeenCalled();

    // Author click filters by author without opening detail
    fireEvent.click(screen.getByRole('button', { name: 'card.filterByAuthor:TestAuthor' }));
    expect(props.onFilterByAuthor).toHaveBeenCalledWith('TestAuthor');
    expect(props.onOpenDetail).not.toHaveBeenCalled();

    // Kebab menu exposes distribution site and hide package/author actions
    fireEvent.click(screen.getByRole('button', { name: 'card.openMenu' }));
    const menu = screen.getByRole('menu');
    const closeBackdrop = screen.getByRole('button', { name: 'card.closeMenu' });
    // Backdrop must share the same parent container as the menu so it never eclipses menu items
    expect(closeBackdrop.parentElement).toBe(menu.parentElement);
    fireEvent.click(screen.getByRole('menuitem', { name: 'card.openDistributionSite' }));
    expect(props.onOpenDistributionSite).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'card.openMenu' }));
    fireEvent.click(screen.getByRole('button', { name: 'card.closeMenu' }));
    expect(screen.queryByRole('menu')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'card.openMenu' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'block.hidePackage' }));
    expect(props.onHidePackage).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'card.openMenu' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'block.hideAuthor:TestAuthor' }));
    expect(props.onHideAuthor).toHaveBeenCalledTimes(1);
    expect(props.onOpenDetail).not.toHaveBeenCalled();
  });

  it('restores classic upstream layout without favorite, kebab menu, or author filter button', () => {
    const props = createProps({
      useClassicCard: true,
      onToggleFavorite: undefined,
      onOpenDistributionSite: undefined,
      onHidePackage: undefined,
      onHideAuthor: undefined,
      onFilterByAuthor: undefined,
    });
    render(<PackageCardView {...props} />);

    expect(screen.queryByRole('button', { name: 'card.favorite' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'card.openMenu' })).toBeNull();
    expect(screen.queryByRole('button', { name: /card\.filterByAuthor/ })).toBeNull();
    // Category badge is rendered on the thumbnail overlay
    expect(screen.getAllByText('MOD')).toHaveLength(1);
    expect(screen.getByText('TestAuthor')).toBeTruthy();
  });

  it('renders exact background highlights, fuzzy underline marks, and hidden-field match badges', () => {
    const baseProps = createProps({
      item: {
        id: 'Book-0225.EAP2',
        name: 'Easing Audio Plugin',
        author: 'TestAuthor',
        packageType: 'mod',
        tags: ['UI', 'フォント', '補助', 'イージング', '特殊タグ'],
        summary: '音声フィルタを追加します',
        thumbnailUrl: 'https://example.com/thumb.png',
        updatedAt: Date.parse('2026-12-24'),
        installed: false,
        packagePageUrl: 'https://github.com/Book-0225/EAP2',
        niconiCommonsId: 'nc516522',
      },
    });
    const highlight = analyzePackageSearchHighlight(
      baseProps.item,
      parseSearchQuery('easign フィルタ Book-0225.EAP2 特殊タグ'),
      'MOD',
    );
    const { container } = render(<PackageCardView {...baseProps} searchHighlight={highlight} />);

    // Fuzzy typo-rescue mark on "Easing" (from "easign") uses underline-only transparent bg
    const fuzzyMark = container.querySelector('mark[data-highlight-kind="fuzzy"]');
    expect(fuzzyMark?.textContent).toBe('Easing');
    expect(fuzzyMark?.className).toContain('bg-transparent');
    expect(fuzzyMark?.className).toContain('underline');

    // Exact substring mark on "フィルタ" uses background highlight
    const exactMarks = Array.from(container.querySelectorAll('mark[data-highlight-kind="exact"]'));
    expect(exactMarks.some((el) => el.textContent === 'フィルタ')).toBe(true);

    // Hidden-field match badges appear for ID and folded tag
    const idBadge = container.querySelector('[data-match-badge-kind="id"]');
    expect(idBadge?.textContent).toContain('card.matchBadges.id:');
    expect(idBadge?.textContent).toContain('Book-0225.EAP2');

    const tagBadge = container.querySelector('[data-match-badge-kind="tag"]');
    expect(tagBadge?.textContent).toContain('card.matchBadges.tag:');
    expect(tagBadge?.textContent).toContain('特殊タグ');
  });
});
