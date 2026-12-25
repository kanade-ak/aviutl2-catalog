import { MarkdownExit } from 'markdown-exit';

interface ParsedRawGithubUrl {
  user: string;
  repo: string;
  branch: string;
  path: string;
}

export function parseRawGithubUrl(sourceBaseUrl: string, explicitRef?: string): ParsedRawGithubUrl | null {
  const match = /^https:\/\/raw\.githubusercontent\.com\/(?<user>[^/]+)\/(?<repo>[^/]+)\/(?<rest>.*)$/.exec(
    sourceBaseUrl,
  );
  if (!match?.groups) return null;

  const { user, repo, rest } = match.groups;
  if (!rest) return null;

  const cleanedRef = typeof explicitRef === 'string' ? explicitRef.trim().replace(/^\/+|\/+$/g, '') : '';
  if (cleanedRef) {
    const encodedRef = cleanedRef.split('/').map(encodeURIComponent).join('/');
    const refVariants = encodedRef === cleanedRef ? [cleanedRef] : [encodedRef, cleanedRef];
    for (const ref of refVariants) {
      for (const prefix of ['', 'refs/heads/', 'refs/tags/']) {
        const fullPrefix = `${prefix}${ref}`;
        if (rest === fullPrefix) {
          return { user, repo, branch: ref, path: '' };
        }
        if (rest.startsWith(`${fullPrefix}/`)) {
          return { user, repo, branch: ref, path: rest.slice(fullPrefix.length + 1) };
        }
      }
    }
  }

  const normalizedRest = rest.startsWith('refs/heads/')
    ? rest.slice('refs/heads/'.length)
    : rest.startsWith('refs/tags/')
      ? rest.slice('refs/tags/'.length)
      : rest;
  const slashIndex = normalizedRest.indexOf('/');
  if (slashIndex < 0) {
    return { user, repo, branch: normalizedRest, path: '' };
  }
  return {
    user,
    repo,
    branch: normalizedRest.slice(0, slashIndex),
    path: normalizedRest.slice(slashIndex + 1),
  };
}

/** raw.githubusercontent.comのURLをGitHubと同じ仕様で解釈する。 */
export function resolveGithubLink(md: MarkdownExit): void {
  const defaultLinkRenderer =
    md.renderer.rules.link_open || ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));
  md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
    const sourceBaseUrl = env.baseUrl || '';
    const githubUrlInfo = parseRawGithubUrl(sourceBaseUrl, env.githubRef);
    if (!githubUrlInfo) {
      return defaultLinkRenderer(tokens, idx, options, env, self);
    }

    const { user, repo, branch, path } = githubUrlInfo;
    const token = tokens[idx];
    const hrefIndex = token.attrIndex('href');
    if (hrefIndex >= 0) {
      const href = token.attrs?.[hrefIndex]?.[1] || '';

      // ページ内アンカーはそのまま残す
      if (href.startsWith('#')) {
      } else if (href.startsWith('/')) {
        // `/` はリポジトリルート
        token.attrs![hrefIndex][1] = `https://github.com/${user}/${repo}/blob/${branch}${href}`;
      } else if (!/^[a-zA-Z][a-zA-Z\d+.-]*:/.test(href)) {
        // 相対パス。baseUrlのGitHub上の位置を基準に解決する。
        const githubBaseUrl = `https://github.com/${user}/${repo}/blob/${branch}/${path}`;
        try {
          const resolvedUrl = new URL(href, githubBaseUrl);
          token.attrs![hrefIndex][1] = resolvedUrl.href;
        } catch {
          // URLの解決に失敗した場合はhrefを変更しない。
        }
      }
    }

    return defaultLinkRenderer(tokens, idx, options, env, self);
  };
}
