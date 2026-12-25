import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { SearchSuggestionOption } from '@/features/home/model/searchSuggestions';
import type { CatalogStorePackage } from '@/utils/catalogStore';
import { useExtensionSettings, type RegisterTagSuggestionsPosition } from '@/utils/extensionSettings';
import { normalize } from '@/utils/text';
import { toErrorMessage } from '../../model/helpers';

interface UseExtensionSettingsSectionParams {
  catalogItems: CatalogStorePackage[];
  setError: (message: string) => void;
}

export default function useExtensionSettingsSection({ catalogItems, setError }: UseExtensionSettingsSectionParams) {
  const { t } = useTranslation(['settings', 'common']);
  const extension = useExtensionSettings();

  const onToggleAllowAviutlRoom = useCallback(
    (next: boolean) => {
      setError('');
      void extension.setAllowAviutlRoomDownloads(next).catch((error: unknown) => {
        setError(toErrorMessage(error, t('common:errors.unknown')));
      });
    },
    [extension, setError, t],
  );

  const onToggleAllowDirectUrl = useCallback(
    (next: boolean) => {
      setError('');
      void extension.setAllowDirectUrlDownloads(next).catch((error: unknown) => {
        setError(toErrorMessage(error, t('common:errors.unknown')));
      });
    },
    [extension, setError, t],
  );

  const onToggleAllowGoogleDrive = useCallback(
    (next: boolean) => {
      setError('');
      void extension.setAllowGoogleDriveDownloads(next).catch((error: unknown) => {
        setError(toErrorMessage(error, t('common:errors.unknown')));
      });
    },
    [extension, setError, t],
  );

  const onToggleAllowBooth = useCallback(
    (next: boolean) => {
      setError('');
      void extension.setAllowBoothDownloads(next).catch((error: unknown) => {
        setError(toErrorMessage(error, t('common:errors.unknown')));
      });
    },
    [extension, setError, t],
  );

  const onToggleHideDownloadRestrictedPackages = useCallback(
    (next: boolean) => {
      setError('');
      void extension.setHideDownloadRestrictedPackages(next).catch((error: unknown) => {
        setError(toErrorMessage(error, t('common:errors.unknown')));
      });
    },
    [extension, setError, t],
  );

  const onToggleConfirmDeepLinkInstall = useCallback(
    (next: boolean) => {
      setError('');
      void extension.setConfirmDeepLinkInstall(next).catch((error: unknown) => {
        setError(toErrorMessage(error, t('common:errors.unknown')));
      });
    },
    [extension, setError, t],
  );

  const onMaxExtractSizeMbChange = useCallback(
    (next: number) => {
      setError('');
      void extension.setMaxExtractSizeMb(next).catch((error: unknown) => {
        setError(toErrorMessage(error, t('common:errors.unknown')));
      });
    },
    [extension, setError, t],
  );

  const onMaxDownloadSizeMbChange = useCallback(
    (next: number) => {
      setError('');
      void extension.setMaxDownloadSizeMb(next).catch((error: unknown) => {
        setError(toErrorMessage(error, t('common:errors.unknown')));
      });
    },
    [extension, setError, t],
  );

  const onToggleBackupMode = useCallback(
    (next: boolean) => {
      setError('');
      void extension.setBackupMode(next).catch((error: unknown) => {
        setError(toErrorMessage(error, t('common:errors.unknown')));
      });
    },
    [extension, setError, t],
  );

  const onBackupDirChange = useCallback(
    (next: string) => {
      setError('');
      void extension.setBackupDir(next).catch((error: unknown) => {
        setError(toErrorMessage(error, t('common:errors.unknown')));
      });
    },
    [extension, setError, t],
  );

  const onUnblockPackage = useCallback(
    (id: string) => {
      setError('');
      void extension.setPackageBlocked(id, false).catch((error: unknown) => {
        setError(toErrorMessage(error, t('common:errors.unknown')));
      });
    },
    [extension, setError, t],
  );

  const onUnblockAuthor = useCallback(
    (author: string) => {
      setError('');
      void extension.setAuthorBlocked(author, false).catch((error: unknown) => {
        setError(toErrorMessage(error, t('common:errors.unknown')));
      });
    },
    [extension, setError, t],
  );

  const onRegisterTagSuggestionsPositionChange = useCallback(
    (next: RegisterTagSuggestionsPosition) => {
      setError('');
      void extension.setRegisterTagSuggestionsPosition(next).catch((error: unknown) => {
        setError(toErrorMessage(error, t('common:errors.unknown')));
      });
    },
    [extension, setError, t],
  );

  const onToggleRegisterShowPendingPreviewInHome = useCallback(
    (next: boolean) => {
      setError('');
      void extension.setRegisterShowPendingPreviewInHome(next).catch((error: unknown) => {
        setError(toErrorMessage(error, t('common:errors.unknown')));
      });
    },
    [extension, setError, t],
  );

  const onRegisterTargetAuthorsChange = useCallback(
    (next: string[]) => {
      setError('');
      void extension.setRegisterTargetAuthors(next).catch((error: unknown) => {
        setError(toErrorMessage(error, t('common:errors.unknown')));
      });
    },
    [extension, setError, t],
  );

  const onToggleRegisterShowOtherPackages = useCallback(
    (next: boolean) => {
      setError('');
      void extension.setRegisterShowOtherPackages(next).catch((error: unknown) => {
        setError(toErrorMessage(error, t('common:errors.unknown')));
      });
    },
    [extension, setError, t],
  );

  const onToggleUseClassicPackageCard = useCallback(
    (next: boolean) => {
      setError('');
      void extension.setUseClassicPackageCard(next).catch((error: unknown) => {
        setError(toErrorMessage(error, t('common:errors.unknown')));
      });
    },
    [extension, setError, t],
  );

  const onToggleShowSearchOperatorSuggestions = useCallback(
    (next: boolean) => {
      setError('');
      void extension.setShowSearchOperatorSuggestions(next).catch((error: unknown) => {
        setError(toErrorMessage(error, t('common:errors.unknown')));
      });
    },
    [extension, setError, t],
  );

  const packageNameById = useMemo(
    () => new Map(catalogItems.map((item) => [item.id, item.name || item.id])),
    [catalogItems],
  );

  const registerAuthorCandidates = useMemo<SearchSuggestionOption[]>(() => {
    const map = new Map<string, { value: string; reading: string; count: number }>();
    for (const item of catalogItems) {
      const seenInItem = new Set<string>();
      const entries: Array<[string | undefined, string | undefined]> = [
        [item.author, item.authorReadingKey],
        [item.originalAuthor, item.originalAuthorReadingKey],
      ];
      for (const [rawName, reading] of entries) {
        const trimmed = String(rawName ?? '').trim();
        if (!trimmed) continue;
        const key = normalize(trimmed);
        if (!key || seenInItem.has(key)) continue;
        seenInItem.add(key);
        const prev = map.get(key);
        if (prev) {
          prev.count += 1;
          if (!prev.reading && reading) prev.reading = reading;
        } else {
          map.set(key, { value: trimmed, reading: reading || '', count: 1 });
        }
      }
    }
    return Array.from(map.values())
      .map(({ value, reading, count }) => ({
        value,
        label: value,
        searchText: normalize(reading ? `${value} ${reading}` : value),
        count,
      }))
      .toSorted((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  }, [catalogItems]);

  return {
    extension,
    packageNameById,
    registerAuthorCandidates,
    onToggleAllowAviutlRoom,
    onToggleAllowDirectUrl,
    onToggleAllowGoogleDrive,
    onToggleAllowBooth,
    onToggleHideDownloadRestrictedPackages,
    onToggleConfirmDeepLinkInstall,
    onMaxExtractSizeMbChange,
    onMaxDownloadSizeMbChange,
    onToggleBackupMode,
    onBackupDirChange,
    onUnblockPackage,
    onUnblockAuthor,
    onRegisterTagSuggestionsPositionChange,
    onToggleRegisterShowPendingPreviewInHome,
    onRegisterTargetAuthorsChange,
    onToggleRegisterShowOtherPackages,
    onToggleUseClassicPackageCard,
    onToggleShowSearchOperatorSuggestions,
  };
}
