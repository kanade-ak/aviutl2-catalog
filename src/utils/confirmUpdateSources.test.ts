import { expect, it, vi } from 'vitest';
import { confirmUpdateSources } from './confirmUpdateSources';

const mocks = vi.hoisted(() => ({ read: vi.fn(), confirm: vi.fn() }));
vi.mock('./invokeIpc', () => ({ ipc: { getInstalledProvenanceCmd: mocks.read } }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ confirm: mocks.confirm }));
vi.mock('@/i18n', () => ({ i18n: { t: (key: string, args?: { source: string }) => args?.source ?? key } }));

it('checks the selected profile once and allows cancellation before bulk updates', async () => {
  mocks.read.mockResolvedValue({ a: { sourceId: 'official' }, b: { sourceId: 'custom' }, c: { sourceId: 'unknown' } });
  mocks.confirm.mockResolvedValue(false);
  expect(await confirmUpdateSources(['a', 'b', 'c', 'd'], 'profile-a', 'official')).toBe(false);
  expect(mocks.read).toHaveBeenCalledTimes(1);
  expect(mocks.read).toHaveBeenCalledWith({ expectedProfileId: 'profile-a' });
  expect(mocks.confirm).toHaveBeenCalledWith('b: custom', expect.anything());
  expect(await confirmUpdateSources(['a'], 'profile-a', 'official')).toBe(true);
  expect(mocks.confirm).toHaveBeenCalledTimes(1);
});
