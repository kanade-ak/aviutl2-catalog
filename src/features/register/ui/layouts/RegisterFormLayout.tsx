/**
 * 登録画面全体のレイアウトコンポーネント
 */
import type { KeyboardEvent } from 'react';
import { AlertCircle } from 'lucide-react';
import { Alert } from '@/components/ui/Alert';
import {
  PackageImagesSection,
  PackageInstallerSection,
  PackageLicenseSection,
  PackageVersionSection,
  RegisterDescriptionSection,
  RegisterMetaSection,
  RegisterNoticeSection,
  RegisterPreviewSection,
  RegisterRelationsSection,
  RegisterSidebar,
  RegisterSubmitBar,
  RegisterTestSection,
} from '../sections';
import type { RegisterFormLayoutProps } from '../types';
import { layout } from '@/components/ui/_styles';
import { cn } from '@/lib/cn';

// 検索欄や通常テキスト欄での Enter 押下による誤送信を防ぐ
function handleFormKeyDown(event: KeyboardEvent<HTMLFormElement>) {
  if (event.key !== 'Enter') return;
  if (event.nativeEvent.isComposing || event.keyCode === 229) return;
  const target = event.target as HTMLElement | null;
  if (!target || target.tagName !== 'INPUT') return;
  const inputType = (target as HTMLInputElement).type;
  if (inputType === 'submit' || inputType === 'button') return;
  event.preventDefault();
}

export default function RegisterFormLayout({
  error,
  submitting = false,
  onSubmit,
  sidebar,
  meta,
  relations,
  description,
  license,
  images,
  installer,
  versions,
  preview,
  tests,
  submitBar,
}: RegisterFormLayoutProps) {
  return (
    <main className="register-page space-y-8 select-none">
      {error && (
        <Alert
          variant="danger"
          className={cn(
            layout.inlineStartGap3,
            'sticky top-4 z-30 rounded-xl p-4 text-red-800 shadow-sm backdrop-blur-sm dark:text-red-300',
          )}
        >
          <AlertCircle size={20} className="mt-0.5 flex-shrink-0" />
          <div className="text-sm font-medium">{error}</div>
        </Alert>
      )}

      <form className="space-y-8" onSubmit={onSubmit} onKeyDown={handleFormKeyDown} noValidate>
        <div className="grid gap-8 lg:grid-cols-[300px_minmax(0,1fr)]">
          <RegisterSidebar {...sidebar} />

          <div className="space-y-8">
            <fieldset
              disabled={submitting}
              className={cn('min-w-0 space-y-8 border-0 p-0 m-0', submitting && 'pointer-events-none opacity-80')}
            >
              <RegisterNoticeSection />
              <RegisterMetaSection {...meta} />
              <RegisterRelationsSection {...relations} />
              <RegisterDescriptionSection {...description} />
              <PackageLicenseSection {...license} />
              <PackageImagesSection {...images} />
              <PackageInstallerSection {...installer} />
              <PackageVersionSection {...versions} />
              <RegisterPreviewSection {...preview} />
              <RegisterTestSection {...tests} />
            </fieldset>
            <RegisterSubmitBar {...submitBar} />
          </div>
        </div>
      </form>
    </main>
  );
}
