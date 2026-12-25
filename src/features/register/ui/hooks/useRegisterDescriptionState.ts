/**
 * 詳細説明入力の状態とプレビュー生成を扱う hook
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { loadMarkdown } from '@/utils/catalogClient';
import { useCatalog } from '@/utils/catalogStore';
import { getDescriptionSourceUrl, isHttpsUrl } from '../../model/helpers';
import type { RegisterPackageForm } from '../../model/types';
import type { RegisterMarkdownTab } from '../types';
import useMarkdownPreview from './useMarkdownPreview';

interface UseRegisterDescriptionStateArgs {
  packageForm: RegisterPackageForm;
  catalogBaseUrl: string;
  descriptionTab: RegisterMarkdownTab;
  setPackageForm: React.Dispatch<React.SetStateAction<RegisterPackageForm>>;
}

export default function useRegisterDescriptionState({
  packageForm,
  catalogBaseUrl,
  descriptionTab,
  setPackageForm,
}: UseRegisterDescriptionStateArgs) {
  const [descriptionLoading, setDescriptionLoading] = useState(false);
  const [externalDescriptionText, setExternalDescriptionText] = useState('');
  const [externalDescriptionStatus, setExternalDescriptionStatus] = useState('idle');
  const latestDescriptionTextRef = useRef(packageForm.descriptionText);

  const { catalogSource } = useCatalog();
  const isExternalDescription = packageForm.descriptionMode === 'external';
  const descriptionPreviewSource = isExternalDescription ? externalDescriptionText : packageForm.descriptionText;
  const previewBaseUrl = isExternalDescription ? packageForm.descriptionUrl.trim() : catalogBaseUrl;
  const previewGithubRef =
    !isExternalDescription && catalogSource && catalogSource.kind !== 'local'
      ? catalogSource.commitSha || catalogSource.ref
      : undefined;
  const descriptionPreviewHtml = useMarkdownPreview(
    descriptionPreviewSource,
    descriptionTab,
    previewBaseUrl,
    previewGithubRef,
  );
  const hasExternalDescriptionUrl = isExternalDescription && isHttpsUrl(packageForm.descriptionUrl);
  const isExternalDescriptionLoaded = hasExternalDescriptionUrl && externalDescriptionStatus === 'success';

  const descriptionSourceUrl = useMemo(
    () => getDescriptionSourceUrl(packageForm, catalogBaseUrl),
    [packageForm.descriptionMode, packageForm.descriptionUrl, packageForm.descriptionPath, catalogBaseUrl],
  );

  useEffect(() => {
    latestDescriptionTextRef.current = packageForm.descriptionText;
  }, [packageForm.descriptionText]);

  useEffect(() => {
    if (!descriptionSourceUrl) {
      setDescriptionLoading(false);
      if (isExternalDescription) {
        setExternalDescriptionText('');
        setExternalDescriptionStatus('idle');
      }
      return;
    }

    // inline モードで本文が入力済み (下書き復元/ソース読込済み/JSON 取込済み/編集中) ならリモート原本で上書きしない
    if (!isExternalDescription && latestDescriptionTextRef.current.trim().length > 0) {
      setDescriptionLoading(false);
      return;
    }

    let cancelled = false;
    const targetId = packageForm.id;
    const initialDescriptionText = latestDescriptionTextRef.current;
    if (isExternalDescription) {
      setExternalDescriptionText('');
      setExternalDescriptionStatus('loading');
    }
    setDescriptionLoading(true);
    (async () => {
      try {
        const text = await loadMarkdown(descriptionSourceUrl, '');
        if (cancelled) return;
        if (isExternalDescription) {
          setExternalDescriptionText(text);
          setExternalDescriptionStatus('success');
          return;
        }
        setPackageForm((prev) =>
          prev.id === targetId && !prev.descriptionText.trim() && prev.descriptionText === initialDescriptionText
            ? { ...prev, descriptionText: text }
            : prev,
        );
      } catch {
        if (cancelled) return;
        if (isExternalDescription) {
          setExternalDescriptionText('');
          setExternalDescriptionStatus('error');
          return;
        }
        // 読込失敗時も既存本文を消去しない
      } finally {
        if (!cancelled) setDescriptionLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [descriptionSourceUrl, isExternalDescription, packageForm.id, setPackageForm]);

  return {
    descriptionLoading,
    descriptionPreviewHtml,
    externalDescriptionStatus,
    isExternalDescription,
    hasExternalDescriptionUrl,
    isExternalDescriptionLoaded,
  };
}
