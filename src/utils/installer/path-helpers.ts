export function safeSegment(value: string, fallback = '_'): string {
  const replaced = String(value || '').replace(/[^A-Za-z0-9._-]/g, '_');
  if (!replaced || replaced === '.' || replaced === '..') return fallback;
  return replaced;
}

export function normalizePathForCompare(path: string): string {
  const replaced = String(path || '').replace(/\//g, '\\');
  const isUnc = replaced.startsWith('\\\\');
  const driveMatch = replaced.match(/^([A-Za-z]:)(?:\\|$)/);
  let prefix = '';
  let body = replaced;
  if (isUnc) {
    prefix = '\\\\';
    body = replaced.slice(2);
  } else if (driveMatch) {
    prefix = `${driveMatch[1]}\\`;
    body = replaced.slice(driveMatch[1].length);
  } else if (replaced.startsWith('\\')) {
    prefix = '\\';
    body = replaced.slice(1);
  }
  const parts: string[] = [];
  for (const part of body.split('\\')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (isUnc && parts.length <= 2) continue;
      if (parts.length > 0 && parts[parts.length - 1] !== '..') {
        parts.pop();
      } else if (!prefix) {
        parts.push('..');
      }
      continue;
    }
    parts.push(part);
  }
  return `${prefix}${parts.join('\\')}`.replace(/\\+$/, '').toLowerCase();
}
