import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchGitHubURL, selectStableGitHubRelease } from './github';

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
}));

vi.mock('@tauri-apps/plugin-http', () => ({
  fetch: mocks.fetch,
}));

beforeEach(() => {
  mocks.fetch.mockReset();
});

describe('GitHub release selection (GH-01)', () => {
  const releases = [
    {
      tag_name: 'v2.0.0',
      name: 'v2.0.0',
      draft: false,
      prerelease: false,
      published_at: '2026-02-01T00:00:00Z',
      assets: [
        {
          name: 'pkg-v2.0.0.zip',
          browser_download_url: 'https://github.com/o/r/releases/download/v2.0.0/pkg-v2.0.0.zip',
        },
      ],
    },
    {
      tag_name: 'v1.0.0-rc1',
      name: 'v1.0.0-rc1',
      draft: false,
      prerelease: true,
      published_at: '2026-01-01T00:00:00Z',
      assets: [
        {
          name: 'pkg-v1.0.0-rc1.zip',
          browser_download_url: 'https://github.com/o/r/releases/download/v1.0.0-rc1/pkg-v1.0.0-rc1.zip',
        },
      ],
    },
    {
      tag_name: 'v3.0.0-draft',
      name: 'v3.0.0-draft',
      draft: true,
      prerelease: false,
      published_at: '2026-03-01T00:00:00Z',
      assets: [
        {
          name: 'pkg-v3.0.0-draft.zip',
          browser_download_url: 'https://github.com/o/r/releases/download/v3.0.0-draft/pkg-v3.0.0-draft.zip',
        },
      ],
    },
  ];

  it('returns null instead of falling back to latest when expectedVersion is missing', () => {
    expect(selectStableGitHubRelease(releases, { expectedVersion: '1.0.0' })).toBeNull();
  });

  it('selects published prerelease when its tag matches expectedVersion', () => {
    const matched = selectStableGitHubRelease(releases, { expectedVersion: 'v1.0.0-rc1' });
    expect(matched?.tag_name).toBe('v1.0.0-rc1');
  });

  it('always rejects draft releases even when matching expectedVersion', () => {
    expect(selectStableGitHubRelease(releases, { expectedVersion: 'v3.0.0-draft' })).toBeNull();
  });

  it('prefers stable over prerelease when expectedVersion is omitted, and falls back to prerelease when no stable exists', () => {
    expect(selectStableGitHubRelease(releases)?.tag_name).toBe('v2.0.0');
    expect(selectStableGitHubRelease([releases[1]])?.tag_name).toBe('v1.0.0-rc1');
  });

  it('selects matching stable release when expectedVersion is present', () => {
    const matched = selectStableGitHubRelease(releases, { expectedVersion: '2.0.0' });
    expect(matched?.tag_name).toBe('v2.0.0');
  });

  it('downloads prerelease-only repository release when /releases/latest returns 404 (e.g. GCMZDrops2)', async () => {
    const prereleaseOnly = [
      {
        tag_name: 'v2.0.0beta1',
        name: 'v2.0.0beta1',
        draft: false,
        prerelease: true,
        published_at: '2026-02-01T00:00:00Z',
        assets: [
          {
            name: 'gcmzdrops_v2.0.0beta1.au2pkg.zip',
            browser_download_url:
              'https://github.com/oov/aviutl2_gcmzdrops2/releases/download/v2.0.0beta1/gcmzdrops_v2.0.0beta1.au2pkg.zip',
          },
        ],
      },
    ];
    mocks.fetch.mockImplementation(async (url: string) => {
      if (url.endsWith('/releases/latest')) {
        return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 });
      }
      if (url.includes('/releases?per_page=')) {
        return new Response(JSON.stringify(prereleaseOnly), { status: 200 });
      }
      return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 });
    });

    const url = await fetchGitHubURL(
      {
        type: 'githubRelease',
        owner: 'oov',
        repo: 'aviutl2_gcmzdrops2',
        pattern: '^gcmzdrops_.*\\.au2pkg\\.zip$',
      },
      { expectedVersion: 'v2.0.0beta1' },
    );
    expect(url).toBe(prereleaseOnly[0].assets[0].browser_download_url);
  });

  it('throws instead of downloading v2.0.0 when expectedVersion is missing from GitHub API', async () => {
    mocks.fetch.mockImplementation(async (url: string) => {
      if (url.includes('/releases?per_page=')) {
        return new Response(JSON.stringify(releases), { status: 200 });
      }
      if (url.includes('/releases/tags/')) {
        return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 });
      }
      return new Response(JSON.stringify(releases[0]), { status: 200 });
    });

    await expect(
      fetchGitHubURL(
        {
          type: 'githubRelease',
          owner: 'owner',
          repo: 'repo',
          pattern: '^pkg-.*\\.zip$',
        },
        { expectedVersion: '1.0.0' },
      ),
    ).rejects.toThrow('1.0.0');
  });
});
