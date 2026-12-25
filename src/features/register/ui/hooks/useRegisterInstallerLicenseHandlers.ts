/**
 * ライセンスとインストーラー編集の更新ハンドラ群を提供する hook
 */
import { useCallback } from 'react';
import { isOtherRegisterLicenseType, isUnknownRegisterLicenseType } from '@/utils/licenseTemplates';
import { createEmptyCopyright, createEmptyLicense } from '../../model/form';
import { generateKey } from '../../model/helpers';
import { resetInstallStepForAction, resetUninstallStepForAction } from '../../model/installerRules';
import type { RegisterInstallStep, RegisterPackageForm, RegisterUninstallStep } from '../../model/types';
import type { RegisterStepType } from '../types';

interface UseRegisterInstallerLicenseHandlersArgs {
  setPackageForm: React.Dispatch<React.SetStateAction<RegisterPackageForm>>;
  onUserEdit?: () => void;
}

export default function useRegisterInstallerLicenseHandlers({
  setPackageForm,
  onUserEdit,
}: UseRegisterInstallerLicenseHandlersArgs) {
  type StepCollectionKey = 'installSteps' | 'uninstallSteps';

  const notifyUserEdit = useCallback(() => {
    onUserEdit?.();
  }, [onUserEdit]);

  const updateStepCollection = useCallback(
    <T extends RegisterInstallStep | RegisterUninstallStep>(key: StepCollectionKey, updater: (steps: T[]) => T[]) => {
      notifyUserEdit();
      setPackageForm((prev) => ({
        ...prev,
        installer: {
          ...prev.installer,
          [key]: updater(prev.installer[key] as T[]),
        },
      }));
    },
    [notifyUserEdit, setPackageForm],
  );

  const updatePackageField = useCallback(
    <K extends keyof RegisterPackageForm>(field: K, value: RegisterPackageForm[K]) => {
      notifyUserEdit();
      setPackageForm((prev) => ({ ...prev, [field]: value }));
    },
    [notifyUserEdit, setPackageForm],
  );

  const updateLicenseField = useCallback(
    (key: string, field: string, value: string | boolean) => {
      notifyUserEdit();
      setPackageForm((prev) => {
        const baseList = prev.licenses.length ? prev.licenses : [{ ...createEmptyLicense(), key }];
        return {
          ...prev,
          licenses: baseList.map((license) => {
            if (license.key !== key) return license;
            const next = { ...license, [field]: value };
            if (field === 'type') {
              // 種別変更時に関連フィールドを同期し本文必須/不要や残留 licenseName の矛盾を防ぐ
              const nextType = String(value || '');
              let nextBody = next.licenseBody;
              let nextCopy = next.copyrights;
              if (isUnknownRegisterLicenseType(nextType) || isOtherRegisterLicenseType(nextType)) {
                next.isCustom = isOtherRegisterLicenseType(nextType);
                if (isUnknownRegisterLicenseType(nextType)) {
                  nextBody = '';
                  next.licenseName = '';
                }
                nextCopy = [createEmptyCopyright()];
              } else {
                next.licenseName = '';
                if (!String(next.licenseBody || '').trim()) {
                  next.isCustom = false;
                }
                nextCopy = nextCopy.length ? nextCopy : [createEmptyCopyright()];
              }
              next.licenseBody = nextBody;
              next.copyrights = nextCopy;
            }
            if (field === 'licenseBody' && value && String(value).trim().length > 0) {
              next.isCustom = true;
            }
            return next;
          }),
        };
      });
    },
    [notifyUserEdit, setPackageForm],
  );

  const toggleLicenseTemplate = useCallback(
    (key: string, useTemplate: boolean) => {
      notifyUserEdit();
      setPackageForm((prev) => {
        const baseList = prev.licenses.length ? prev.licenses : [{ ...createEmptyLicense(), key }];
        return {
          ...prev,
          licenses: baseList.map((license) => {
            if (license.key !== key) return license;
            const forcedCustom = isOtherRegisterLicenseType(license.type);
            const forcedUnknown = isUnknownRegisterLicenseType(license.type);
            if (forcedUnknown) {
              return {
                ...license,
                isCustom: false,
                licenseBody: '',
              };
            }
            if (forcedCustom) {
              return {
                ...license,
                isCustom: true,
                licenseBody: license.licenseBody || '',
              };
            }
            if (useTemplate) {
              return {
                ...license,
                isCustom: false,
                licenseBody: '',
                copyrights: license.copyrights.length ? license.copyrights : [createEmptyCopyright()],
              };
            }
            return {
              ...license,
              isCustom: true,
              licenseBody: license.licenseBody || '',
            };
          }),
        };
      });
    },
    [notifyUserEdit, setPackageForm],
  );

  const addLicense = useCallback(() => {
    notifyUserEdit();
    setPackageForm((prev) => ({
      ...prev,
      licenses: [...(prev.licenses.length ? prev.licenses : [createEmptyLicense()]), createEmptyLicense()],
    }));
  }, [notifyUserEdit, setPackageForm]);

  const removeLicense = useCallback(
    (key: string) => {
      notifyUserEdit();
      setPackageForm((prev) => {
        const remaining = prev.licenses.filter((license) => license.key !== key);
        return {
          ...prev,
          licenses: remaining.length ? remaining : [createEmptyLicense()],
        };
      });
    },
    [notifyUserEdit, setPackageForm],
  );

  const updateCopyright = useCallback(
    (licenseKey: string, copyrightKey: string, field: string, value: string) => {
      notifyUserEdit();
      setPackageForm((prev) => {
        const baseList = prev.licenses.length ? prev.licenses : [{ ...createEmptyLicense(), key: licenseKey }];
        return {
          ...prev,
          licenses: baseList.map((license) =>
            license.key === licenseKey
              ? {
                  ...license,
                  copyrights: (license.copyrights.length
                    ? license.copyrights
                    : [{ ...createEmptyCopyright(), key: copyrightKey }]
                  ).map((c) => (c.key === copyrightKey ? { ...c, [field]: value } : c)),
                }
              : license,
          ),
        };
      });
    },
    [notifyUserEdit, setPackageForm],
  );

  const addCopyright = useCallback(
    (licenseKey: string) => {
      notifyUserEdit();
      setPackageForm((prev) => ({
        ...prev,
        licenses: prev.licenses.map((license) =>
          license.key === licenseKey
            ? { ...license, copyrights: [...license.copyrights, createEmptyCopyright()] }
            : license,
        ),
      }));
    },
    [notifyUserEdit, setPackageForm],
  );

  const removeCopyright = useCallback(
    (licenseKey: string, copyrightKey: string) => {
      notifyUserEdit();
      setPackageForm((prev) => ({
        ...prev,
        licenses: prev.licenses.map((license) => {
          if (license.key !== licenseKey) return license;
          const remaining = license.copyrights.filter((c) => c.key !== copyrightKey);
          return { ...license, copyrights: remaining.length ? remaining : [createEmptyCopyright()] };
        }),
      }));
    },
    [notifyUserEdit, setPackageForm],
  );

  const updateInstallerField = useCallback(
    (field: string, value: string) => {
      notifyUserEdit();
      setPackageForm((prev) => ({ ...prev, installer: { ...prev.installer, [field]: value } }));
    },
    [notifyUserEdit, setPackageForm],
  );

  const updateInstallerFields = useCallback(
    (patch: Partial<Pick<RegisterPackageForm['installer'], 'githubOwner' | 'githubRepo' | 'githubPattern'>>) => {
      notifyUserEdit();
      setPackageForm((prev) => ({ ...prev, installer: { ...prev.installer, ...patch } }));
    },
    [notifyUserEdit, setPackageForm],
  );

  const addInstallStep = useCallback(() => {
    updateStepCollection('installSteps', (steps) => [
      ...steps,
      { key: generateKey(), action: 'download', path: '', argsText: '', from: '', to: '', elevate: false },
    ]);
  }, [updateStepCollection]);

  const updateInstallStep = useCallback(
    (key: string, field: string, value: string | boolean) => {
      updateStepCollection('installSteps', (steps: RegisterInstallStep[]) =>
        steps.map((step) => {
          if (step.key !== key) return step;
          if (field === 'action' && typeof value === 'string') {
            return resetInstallStepForAction(step, value);
          }
          return { ...step, [field]: value };
        }),
      );
    },
    [updateStepCollection],
  );

  const removeInstallStep = useCallback(
    (key: string) => {
      updateStepCollection('installSteps', (steps) => steps.filter((step) => step.key !== key));
    },
    [updateStepCollection],
  );

  const replaceInstallSteps = useCallback(
    (steps: RegisterInstallStep[]) => {
      updateStepCollection('installSteps', () => steps);
    },
    [updateStepCollection],
  );

  const addUninstallStep = useCallback(() => {
    updateStepCollection('uninstallSteps', (steps) => [
      ...steps,
      { key: generateKey(), action: 'delete', path: '', argsText: '', elevate: false },
    ]);
  }, [updateStepCollection]);

  const updateUninstallStep = useCallback(
    (key: string, field: string, value: string | boolean) => {
      updateStepCollection('uninstallSteps', (steps: RegisterUninstallStep[]) =>
        steps.map((step) => {
          if (step.key !== key) return step;
          if (field === 'action' && typeof value === 'string') {
            return resetUninstallStepForAction(step, value);
          }
          return { ...step, [field]: value };
        }),
      );
    },
    [updateStepCollection],
  );

  const removeUninstallStep = useCallback(
    (key: string) => {
      updateStepCollection('uninstallSteps', (steps) => steps.filter((step) => step.key !== key));
    },
    [updateStepCollection],
  );

  const replaceUninstallSteps = useCallback(
    (steps: RegisterUninstallStep[]) => {
      updateStepCollection('uninstallSteps', () => steps);
    },
    [updateStepCollection],
  );

  const reorderSteps = useCallback(
    (type: RegisterStepType, from: number, to: number) => {
      if (from === to || from < 0 || typeof to !== 'number' || to < 0) return;
      let effectiveTo = to;
      if (from < to) effectiveTo -= 1;
      if (from === effectiveTo) return;
      notifyUserEdit();
      setPackageForm((prev) => {
        const keyName = type === 'install' ? 'installSteps' : 'uninstallSteps';
        const list = prev.installer[keyName];
        if (from >= list.length) return prev;
        const nextList = [...list];
        const [item] = nextList.splice(from, 1);
        const insertIndex = Math.max(0, Math.min(effectiveTo, nextList.length));
        nextList.splice(insertIndex, 0, item);
        return {
          ...prev,
          installer: {
            ...prev.installer,
            [keyName]: nextList,
          },
        };
      });
    },
    [notifyUserEdit, setPackageForm],
  );

  return {
    updatePackageField,
    updateLicenseField,
    toggleLicenseTemplate,
    addLicense,
    removeLicense,
    updateCopyright,
    addCopyright,
    removeCopyright,
    updateInstallerField,
    updateInstallerFields,
    addInstallStep,
    updateInstallStep,
    removeInstallStep,
    replaceInstallSteps,
    addUninstallStep,
    updateUninstallStep,
    removeUninstallStep,
    replaceUninstallSteps,
    reorderSteps,
  };
}
