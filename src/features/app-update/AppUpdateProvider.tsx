import { createContext, useContext, type ReactNode } from 'react';
import { useUpdatePrompt, type UseUpdatePromptResult } from './useUpdatePrompt';

const AppUpdateContext = createContext<UseUpdatePromptResult | null>(null);

export function AppUpdateProvider({ children }: { children: ReactNode }) {
  const value = useUpdatePrompt();
  return <AppUpdateContext.Provider value={value}>{children}</AppUpdateContext.Provider>;
}

export function useAppUpdate(): UseUpdatePromptResult {
  const value = useContext(AppUpdateContext);
  if (!value) throw new Error('useAppUpdate must be used within AppUpdateProvider');
  return value;
}
