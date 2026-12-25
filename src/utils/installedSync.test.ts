import { describe, expect, it } from 'vitest';
import { areDetectResultMapsEqual } from './installedSync';
import type { DetectResultMap } from './detectResult';

describe('areDetectResultMapsEqual', () => {
  it('returns true for equivalent detection maps', () => {
    const a: DetectResultMap = {
      'pkg.a': { kind: 'detected', version: '1.0.0' },
      'pkg.b': { kind: 'missing' },
      'pkg.c': { kind: 'unknown' },
    };
    const b: DetectResultMap = {
      'pkg.c': { kind: 'unknown' },
      'pkg.a': { kind: 'detected', version: '1.0.0' },
      'pkg.b': { kind: 'missing' },
    };
    expect(areDetectResultMapsEqual(a, b)).toBe(true);
  });

  it('detects externally deleted or updated packages', () => {
    const before: DetectResultMap = {
      'pkg.a': { kind: 'detected', version: '1.0.0' },
    };
    const afterDeleted: DetectResultMap = {
      'pkg.a': { kind: 'missing' },
    };
    const afterUpdated: DetectResultMap = {
      'pkg.a': { kind: 'detected', version: '2.0.0' },
    };
    expect(areDetectResultMapsEqual(before, afterDeleted)).toBe(false);
    expect(areDetectResultMapsEqual(before, afterUpdated)).toBe(false);
  });
});
