import { i18n } from '@/i18n';
import { AlertOctagon, AlertTriangle, createElement, IconNode, Info, Lightbulb, MessageSquareWarning } from 'lucide';
import { MarkdownExit } from 'markdown-exit';
import githubAlerts, { MarkdownItGitHubAlertsOptions } from 'markdown-it-github-alerts';

function renderAlertIcon(iconNode: IconNode): string {
  const svgString = createElement(iconNode, {
    size: 16,
    strokeWidth: 1.8,
    'aria-hidden': 'true',
    role: 'presentation',
    'data-is-alert-icon': 'true',
  });
  return svgString.outerHTML;
}

/** GitHubのアラートつきコードブロック */
export function alertBlock(md: MarkdownExit): void {
  md.use(githubAlerts, {
    // 描画時に現在の言語の見出しを引けるよう getter で渡す (初回ロード時の言語で固定されないようにする)
    titles: {
      get note() {
        return i18n.t('common:markdownAlerts.note');
      },
      get tip() {
        return i18n.t('common:markdownAlerts.tip');
      },
      get important() {
        return i18n.t('common:markdownAlerts.important');
      },
      get warning() {
        return i18n.t('common:markdownAlerts.warning');
      },
      get caution() {
        return i18n.t('common:markdownAlerts.caution');
      },
    },
    icons: {
      note: renderAlertIcon(Info),
      tip: renderAlertIcon(Lightbulb),
      important: renderAlertIcon(MessageSquareWarning),
      warning: renderAlertIcon(AlertTriangle),
      caution: renderAlertIcon(AlertOctagon),
    },
  } satisfies MarkdownItGitHubAlertsOptions);

  // カスタム見出し (> [!NOTE] ...) が未エスケープで HTML 出力されるためエスケープする
  const originalAlertOpen = md.renderer.rules.alert_open;
  if (originalAlertOpen) {
    md.renderer.rules.alert_open = (tokens, idx, options, env, self) => {
      const token = tokens[idx];
      const meta = token.meta as { title?: unknown; type?: unknown; icon?: unknown } | undefined;
      if (meta && typeof meta.title === 'string') {
        token.meta = {
          ...meta,
          title: md.utils.escapeHtml(meta.title),
        };
      }
      return originalAlertOpen(tokens, idx, options, env, self);
    };
  }
}
