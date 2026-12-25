import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { SUBMIT_ACTIONS, buildRegisterCatalogItem, validatePackageForm } from '../../model/form';
import { samePackageId } from '../../model/helpers';
import { buildLegacySubmitPayload } from '../../model/legacyCatalog';
import { resolveSubmitTarget, sendCatalogSubmission } from '../../model/submitTransport';
import type { RegisterCatalogItem, RegisterPackageForm } from '../../model/types';
import type { RegisterSuccessDialogState, SubmitPackagePayload } from '../types';

interface UseRegisterSubmitHandlerArgs {
  submitEndpoint: string;
  legacyRawEntries: Record<string, unknown>[];
  setLegacyRawEntries: React.Dispatch<React.SetStateAction<Record<string, unknown>[]>>;
  setCatalogItems: React.Dispatch<React.SetStateAction<RegisterCatalogItem[]>>;
  setSelectedPackageId: React.Dispatch<React.SetStateAction<string>>;
  setSuccessDialog: React.Dispatch<React.SetStateAction<RegisterSuccessDialogState>>;
}

export interface SubmitSinglePackageInput {
  packageForm: RegisterPackageForm;
  catalogItems: RegisterCatalogItem[];
  legacyRawEntries?: Record<string, unknown>[];
  tags: string[];
  packageSender: string;
  syncCatalogState?: boolean;
  openSuccessDialog?: boolean;
}

export interface SubmitSinglePackageResult {
  nextCatalog: RegisterCatalogItem[];
  nextLegacyRawEntries: Record<string, unknown>[];
  packageName: string;
  url: string;
}

export default function useRegisterSubmitHandler({
  submitEndpoint,
  legacyRawEntries,
  setLegacyRawEntries,
  setCatalogItems,
  setSelectedPackageId,
  setSuccessDialog,
}: UseRegisterSubmitHandlerArgs) {
  const { t } = useTranslation(['register', 'common']);
  const submitPackage = useCallback(
    async ({
      packageForm: targetForm,
      catalogItems: targetCatalogItems,
      legacyRawEntries: targetLegacyEntries,
      tags,
      packageSender: targetPackageSender,
      syncCatalogState = true,
      openSuccessDialog = true,
    }: SubmitSinglePackageInput): Promise<SubmitSinglePackageResult> => {
      resolveSubmitTarget(submitEndpoint);
      const validation = validatePackageForm(targetForm);
      if (validation) throw new Error(validation);

      const entryId = targetForm.id.trim();
      const existingIndex = targetCatalogItems.findIndex((item) => samePackageId(item.id, entryId));
      const inherited: Partial<Pick<RegisterCatalogItem, 'popularity' | 'trend'>> = {};
      if (existingIndex >= 0) {
        const existingItem = targetCatalogItems[existingIndex];
        if (existingItem) {
          if (existingItem.id !== entryId) {
            throw new Error(t('validation.idCaseConflict', { existingId: existingItem.id, id: entryId }));
          }
          inherited.popularity = existingItem.popularity;
          inherited.trend = existingItem.trend;
        }
      }
      const entry = buildRegisterCatalogItem(targetForm, tags, inherited);
      const nextCatalog =
        existingIndex >= 0
          ? targetCatalogItems.map((item, index) => (index === existingIndex ? entry : item))
          : [...targetCatalogItems, entry];
      const actionLabel = existingIndex >= 0 ? t('page.submitActionUpdate') : t('page.submitActionCreate');
      const packageName = String(entry.name || entry.id || '');
      const packageId = String(entry.id || '');
      const senderName = targetPackageSender.trim();
      const legacyPayload = buildLegacySubmitPayload({
        form: targetForm,
        tags,
        existingRawEntries: targetLegacyEntries ?? legacyRawEntries,
        inherited,
      });
      const payload: SubmitPackagePayload = {
        action: SUBMIT_ACTIONS.package,
        title: `${actionLabel}：${String(entry.name || '')}`,
        packageId,
        packageName: String(entry.name || ''),
        packageAuthor: String(entry.author || ''),
        labels: ['package', 'from-client'],
        ...(senderName ? { sender: senderName } : {}),
      };
      const submitResult = await sendCatalogSubmission({
        endpoint: submitEndpoint,
        payload,
        files: legacyPayload.uploadFiles,
      });

      if (syncCatalogState) {
        setCatalogItems(nextCatalog);
        setLegacyRawEntries(legacyPayload.nextRawEntries);
        setSelectedPackageId(packageId);
      }
      if (openSuccessDialog) {
        setSuccessDialog({
          open: true,
          message: submitResult.message,
          url: submitResult.url,
          packageAction: actionLabel,
          packageName,
        });
      }
      return {
        nextCatalog,
        nextLegacyRawEntries: legacyPayload.nextRawEntries,
        packageName,
        url: submitResult.url,
      };
    },
    [legacyRawEntries, setCatalogItems, setLegacyRawEntries, setSelectedPackageId, setSuccessDialog, submitEndpoint, t],
  );

  return { submitPackage };
}
