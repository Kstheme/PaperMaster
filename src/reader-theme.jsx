import React, { useSyncExternalStore } from 'react';
import { useLocale } from './locale.jsx';

const theme = window.paperMasterTheme;

export function useResolvedTheme() {
  return useSyncExternalStore(theme.subscribe, theme.getResolved);
}

export function ThemeSelector() {
  const { t } = useLocale();
  const preference = useSyncExternalStore(theme.subscribe, theme.getPreference);
  return <label className="theme-setting">{t('readerTheme')}
    <select value={preference} onChange={event => theme.setPreference(event.target.value)}>
      <option value="system">{t('themeSystem')}</option>
      <option value="light">{t('themeLight')}</option>
      <option value="dark">{t('themeDark')}</option>
    </select>
  </label>;
}
