import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initializeI18n } from '@/i18n';
import { collectAu2pkgEntries } from './au2pkg';
import { createEmptyPackageForm } from './factories';
import { sha256HexSync } from './helpers';
import { deriveUninstallStepsFromInstallSteps } from './installerRules';
import { buildLegacySubmitPayload, legacyEntryToForm } from './legacyCatalog';
import { computeRegisterRelevantHash } from './registerTestRequirement';
import { sendCatalogSubmission } from './submitTransport';
import { validatePackageForm } from './validate';
import {
  analyzeZipPackageEntries,
  buildInstallDestination,
  buildInstallStepsFromZipItems,
  buildUninstallStepsFromZipItems,
  buildVersionFilesFromZipItems,
} from './zipPackageImport';

const mocks = vi.hoisted(() => ({
  tauriFetch: vi.fn(),
}));

vi.mock('@tauri-apps/plugin-http', () => ({
  fetch: mocks.tauriFetch,
}));
vi.mock('@/utils/settings', () => ({
  getSettings: vi.fn(async () => ({ locale: 'ja' })),
}));

beforeAll(async () => {
  await initializeI18n();
});

function buildValidForm() {
  const form = createEmptyPackageForm();
  form.id = 'Author.Package';
  form.name = 'Sample Plugin';
  form.author = 'Author';
  form.type = '汎用プラグイン';
  form.summary = 'A sample plugin summary';
  form.packagePageUrl = 'https://github.com/author/package';
  form.descriptionMode = 'inline';
  form.descriptionText = 'Sample description';
  form.licenses = [
    {
      key: 'lic-1',
      type: 'MIT',
      licenseName: '',
      isCustom: false,
      licenseBody: '',
      copyrights: [{ key: 'cp-1', years: '2026', holder: 'Author' }],
    },
  ];
  form.installer = {
    sourceType: 'directUrl',
    directUrl: 'https://example.com/package.zip',
    boothUrl: '',
    githubOwner: '',
    githubRepo: '',
    githubPattern: '',
    googleDriveId: '',
    downloadSha256: 'a'.repeat(64),
    installSteps: [
      { key: 's1', action: 'download', path: '', argsText: '', from: '', to: '', elevate: false },
      { key: 's2', action: 'extract', path: '', argsText: '', from: '', to: '', elevate: false },
      {
        key: 's3',
        action: 'copy',
        path: '',
        argsText: '',
        from: '{tmp}/test.auf2',
        to: '{pluginsDir}',
        elevate: false,
      },
    ],
    uninstallSteps: [{ key: 'u1', action: 'delete', path: '{pluginsDir}/test.auf2', argsText: '', elevate: false }],
  };
  form.versions = [
    {
      key: 'v1',
      version: '1.0.0',
      releaseDate: '2026-01-15',
      files: [{ key: 'f1', path: '{pluginsDir}/test.auf2', xxh128: '0'.repeat(32), fileName: 'test.auf2' }],
    },
  ];
  return form;
}

describe('register model security and correctness regressions', () => {
  it('computes NIST-compliant SHA-256 hashes and invalidates relevant hash when downloadSha256 changes (TEST-01, TEST-03)', () => {
    expect(sha256HexSync('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256HexSync('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');

    const formA = buildValidForm();
    const formB = buildValidForm();
    formB.installer.downloadSha256 = 'b'.repeat(64);

    const hashA = computeRegisterRelevantHash(formA);
    const hashB = computeRegisterRelevantHash(formB);
    expect(hashA).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(hashB).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(hashA).not.toBe(hashB);
  });

  it('rejects .. traversal paths in au2pkg, zipPackageImport, and form validation (PATH-01)', () => {
    const entries = collectAu2pkgEntries(['Plugin/../outside.txt', 'Plugin/valid.auf2', '../escape.auf2']);
    expect(entries.map((e) => e.archivePath)).toEqual(['Plugin/valid.auf2']);

    expect(buildInstallDestination('{pluginsDir}', '../evil.auf2').fullInstalledPath).toBe('');

    const badStepForm = buildValidForm();
    badStepForm.installer.installSteps[2].to = '{pluginsDir}/../evil';
    expect(validatePackageForm(badStepForm)).not.toBe('');

    const badVersionForm = buildValidForm();
    badVersionForm.versions[0].files[0].path = '{pluginsDir}/../evil.auf2';
    expect(validatePackageForm(badVersionForm)).not.toBe('');
  });

  it('keeps inline V1 text distinct from file and external descriptions', () => {
    const read = (description: string) => legacyEntryToForm({ entry: { description } });
    expect(read('虹色グラデーション')).toMatchObject({ descriptionText: '虹色グラデーション', descriptionPath: '' });
    expect(read('./md/demo.md')).toMatchObject({ descriptionText: '', descriptionPath: './md/demo.md' });
    expect(read('https://example.org/doc.md')).toMatchObject({ descriptionMode: 'external', descriptionText: '' });
  });

  it('round-trips enabled deprecation and omits it when cleared', () => {
    const form = buildValidForm();
    form.deprecationEnabled = true;
    form.deprecationMessage = '  old  ';
    const { entry } = buildLegacySubmitPayload({ form, tags: [], existingRawEntries: [] });
    expect(legacyEntryToForm({ entry })).toMatchObject({ deprecationEnabled: true, deprecationMessage: 'old' });
    form.deprecationEnabled = false;
    expect(buildLegacySubmitPayload({ form, tags: [], existingRawEntries: [entry] }).entry).not.toHaveProperty(
      'deprecation',
    );
  });

  it('prevents case-only ID drift from duplicating catalog entries (REG-01)', () => {
    const existingRawEntries = [{ id: 'Author.Package', name: 'Old', popularity: 5, trend: 1 }];
    const mismatchedCaseForm = buildValidForm();
    mismatchedCaseForm.id = 'author.package';

    expect(() =>
      buildLegacySubmitPayload({
        form: mismatchedCaseForm,
        tags: ['tag'],
        existingRawEntries,
      }),
    ).toThrow('Author.Package');

    const matchingCaseForm = buildValidForm();
    matchingCaseForm.id = 'Author.Package';
    const result = buildLegacySubmitPayload({
      form: matchingCaseForm,
      tags: ['tag'],
      existingRawEntries,
    });
    expect(result.nextRawEntries).toHaveLength(1);
    expect(result.nextRawEntries[0].id).toBe('Author.Package');
  });

  it('validates real URLs, BOOTH hosts, calendar dates, and balanced run quotes (REG-02, ARG-01)', () => {
    expect(validatePackageForm(buildValidForm())).toBe('');

    const badDirect = buildValidForm();
    badDirect.installer.directUrl = 'http://example.com/insecure.zip';
    expect(validatePackageForm(badDirect)).not.toBe('');

    const badBooth = buildValidForm();
    badBooth.installer.sourceType = 'booth';
    badBooth.installer.boothUrl = 'https://evil.example/downloadables/1';
    expect(validatePackageForm(badBooth)).not.toBe('');

    const badRepo = buildValidForm();
    badRepo.packagePageUrl = 'https://';
    expect(validatePackageForm(badRepo)).not.toBe('');

    const badDate = buildValidForm();
    badDate.versions[0].releaseDate = '2026-02-31';
    expect(validatePackageForm(badDate)).not.toBe('');

    const badArgs = buildValidForm();
    badArgs.installer.installSteps.push({
      key: 's4',
      action: 'run',
      path: '{tmp}/setup.exe',
      argsText: '/DIR="{appDir}',
      from: '',
      to: '',
      elevate: false,
    });
    expect(validatePackageForm(badArgs)).not.toBe('');
  });

  it('expands directory copy steps to actual destination files instead of {to}/{dirName} (COPY-01)', () => {
    const analyzedZip = analyzeZipPackageEntries(
      [
        { path: 'Plugin/a.auf2', size: 100, xxh128: 'a'.repeat(32) },
        { path: 'Plugin/sub/b.dll', size: 200, xxh128: 'b'.repeat(32) },
      ],
      'sample.zip',
    );
    const installSteps = [
      { key: 'c1', action: 'copy', path: '', argsText: '', from: '{tmp}/Plugin', to: '{pluginsDir}', elevate: false },
    ];

    const withZip = deriveUninstallStepsFromInstallSteps({ installSteps, analyzedZip });
    expect(withZip.warnings).toEqual([]);
    expect(withZip.steps.map((s) => s.path)).toEqual(['{pluginsDir}/a.auf2', '{pluginsDir}/sub/b.dll']);

    const withoutZip = deriveUninstallStepsFromInstallSteps({ installSteps, analyzedZip: null, versions: [] });
    expect(withoutZip.steps).toEqual([]);
    expect(withoutZip.warnings.length).toBeGreaterThan(0);
  });

  it('generates {download} copy for single files, locks filenames, and rejects copy wildcards (FE-03, NEW-11)', () => {
    const single = analyzeZipPackageEntries(
      [{ path: 'Sample.aui2', size: 1234, xxh128: 'a'.repeat(32) }],
      'Sample.aui2',
      { isArchive: false },
    );
    single.items[0].relativeInstallPath = 'sub/Renamed.aui2';
    const installSteps = buildInstallStepsFromZipItems(single.items, { isArchive: false });
    expect(installSteps).toEqual([
      { action: 'download', path: '', argsText: '', from: '', to: '', elevate: false },
      { action: 'copy', path: '', argsText: '', from: '{download}', to: '{pluginsDir}/sub', elevate: false },
    ]);
    expect(buildUninstallStepsFromZipItems(single.items).map((s) => s.path)).toEqual(['{pluginsDir}/sub/Sample.aui2']);
    expect(buildVersionFilesFromZipItems(single.items).map((f) => f.path)).toEqual(['{pluginsDir}/sub/Sample.aui2']);

    const wildcardForm = buildValidForm();
    wildcardForm.installer.installSteps[2].from = '{tmp}/*.auf2';
    expect(validatePackageForm(wildcardForm)).not.toBe('');
  });
});

describe('sendCatalogSubmission transport safety (NETWORK-02)', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    mocks.tauriFetch.mockReset();
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
  });

  afterEach(() => {
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
    globalThis.fetch = originalFetch;
  });

  it('does not retry via browser fetch on network failure inside Tauri and sends an Idempotency-Key header', async () => {
    const browserFetch = vi.fn();
    globalThis.fetch = browserFetch;
    mocks.tauriFetch.mockRejectedValueOnce(new Error('connection reset after write'));

    await expect(
      sendCatalogSubmission({
        endpoint: 'https://submit-api.neosku.workers.dev/api/submit',
        payload: {
          action: 'plugin',
          title: 'test',
          packageId: 'Author.Package',
          packageName: 'Sample',
          packageAuthor: 'Author',
          labels: ['package'],
        },
        files: [{ path: 'index.json', file: new Blob(['[]']) }],
      }),
    ).rejects.toThrow('connection reset after write');

    expect(browserFetch).not.toHaveBeenCalled();
    expect(mocks.tauriFetch).toHaveBeenCalledTimes(1);
    const init = mocks.tauriFetch.mock.calls[0][1] as RequestInit;
    expect((init.headers as Record<string, string>)?.['Idempotency-Key']).toMatch(/.+/);
  });
});
