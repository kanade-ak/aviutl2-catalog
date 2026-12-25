import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getSettingsStrict } from './settings';

const mocks = vi.hoisted(() => ({
  files: new Map<string, string>(),
  logError: vi.fn(),
}));

vi.mock('@tauri-apps/plugin-fs', () => ({
  BaseDirectory: { AppConfig: 1 },
  exists: vi.fn(async (path: string) => mocks.files.has(path)),
  readTextFile: vi.fn(async (path: string) => {
    const content = mocks.files.get(path);
    if (content === undefined) throw new Error(`missing ${path}`);
    return content;
  }),
}));

vi.mock('./logging', () => ({
  logError: mocks.logError,
}));

beforeEach(() => {
  mocks.files.clear();
  mocks.logError.mockReset();
});

describe('getSettingsStrict', () => {
  it('treats empty catalog_source_kind string from Rust defaults as undefined without logging an error', async () => {
    mocks.files.set(
      'custom-settings.json',
      JSON.stringify({
        catalog_source_kind: '',
        allow_aviutl_room_downloads: true,
        allow_direct_url_downloads: false,
        hide_download_restricted_packages: true,
        use_classic_package_card: true,
        show_search_operator_suggestions: false,
        register_target_authors: ['Kanade', 'Mr-Ojii'],
        register_show_other_packages: false,
        use_l_smash_github_release: true,
      }),
    );

    const settings = await getSettingsStrict();

    expect(settings.catalog_source_kind).toBeUndefined();
    expect(settings.allow_aviutl_room_downloads).toBe(true);
    expect(settings.allow_direct_url_downloads).toBe(false);
    expect(settings.hide_download_restricted_packages).toBe(true);
    expect(settings.use_classic_package_card).toBe(true);
    expect(settings.show_search_operator_suggestions).toBe(false);
    expect(settings.register_target_authors).toEqual(['Kanade', 'Mr-Ojii']);
    expect(settings.register_show_other_packages).toBe(false);
    expect(mocks.logError).not.toHaveBeenCalled();
  });
});
