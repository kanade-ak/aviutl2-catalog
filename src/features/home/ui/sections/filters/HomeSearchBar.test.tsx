// @vitest-environment jsdom
import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SearchOperatorSuggestionsMap } from '../../../model/searchSuggestions';
import HomeSearchBar from './HomeSearchBar';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, params?: Record<string, unknown>) => (params?.query ? `${key}:${String(params.query)}` : key),
  }),
}));

afterEach(() => {
  cleanup();
});

const suggestions: SearchOperatorSuggestionsMap = {
  author: [
    { value: 'Nanashi', label: 'Nanashi', searchText: 'nanashi', count: 12 },
    { value: 'Mr Ojii', label: 'Mr Ojii', searchText: 'mr ojii', count: 5 },
  ],
  tag: [{ value: 'イージング', label: 'イージング', searchText: 'いーじんぐ', count: 18 }],
  type: [
    { value: 'script', label: 'script', secondaryLabel: 'スクリプト', searchText: 'script すくりぷと', count: 90 },
  ],
  license: [{ value: 'MIT', label: 'MIT', searchText: 'mit', count: 200 }],
  source: [{ value: 'github', label: 'github', secondaryLabel: 'GitHub', searchText: 'github', count: 300 }],
  id: [
    {
      value: 'nanashi.easing',
      label: 'nanashi.easing',
      secondaryLabel: 'Easing',
      searchText: 'nanashi.easing easing',
      count: 10,
    },
  ],
};

function Harness({
  initial = '',
  showSearchOperatorSuggestions = true,
}: {
  initial?: string;
  showSearchOperatorSuggestions?: boolean;
}) {
  const [query, setQuery] = useState(initial);
  return (
    <HomeSearchBar
      searchQuery={query}
      searchOperatorSuggestions={suggestions}
      showSearchOperatorSuggestions={showSearchOperatorSuggestions}
      onSearchQueryChange={setQuery}
      catalogStatus=""
      catalogRefreshBusy={false}
      onRefreshCatalog={vi.fn()}
    />
  );
}

describe('HomeSearchBar operator suggestions', () => {
  it('shows operator suggestions on focus and transitions to value chips on selection', () => {
    render(<Harness />);
    const input = screen.getByRole('combobox') as HTMLInputElement;

    fireEvent.focus(input);
    expect(screen.getByText('author:')).toBeTruthy();
    expect(screen.getByText('tag:')).toBeTruthy();

    fireEvent.click(screen.getByText('author:'));
    expect(input.value).toBe('author:');
    expect(screen.getByText('Nanashi')).toBeTruthy();
    expect(screen.getByText('Mr Ojii')).toBeTruthy();

    fireEvent.click(screen.getByText('Mr Ojii'));
    expect(input.value).toBe('author:"Mr Ojii" ');
  });

  it('supports keyboard ArrowDown + Enter to insert a value suggestion and Escape to dismiss', () => {
    render(<Harness initial="tag:イージ" />);
    const input = screen.getByRole('combobox') as HTMLInputElement;

    fireEvent.focus(input);
    expect(screen.getByText('イージング')).toBeTruthy();

    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(input.value).toBe('tag:イージング ');

    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.queryByText('searchSuggestions.title')).toBeNull();
  });

  it('hides operator and value suggestion popups when showSearchOperatorSuggestions is disabled', () => {
    render(<Harness initial="author:" showSearchOperatorSuggestions={false} />);
    const input = screen.getByRole('combobox') as HTMLInputElement;

    fireEvent.focus(input);
    expect(screen.queryByText('Nanashi')).toBeNull();
    expect(screen.queryByText('searchSuggestions.title')).toBeNull();
    expect(input.getAttribute('aria-expanded')).toBe('false');

    fireEvent.keyDown(input, { key: 'Tab' });
    expect(input.value).toBe('author:');

    fireEvent.change(input, { target: { value: '' } });
    expect(screen.queryByText('author:')).toBeNull();
  });
});
