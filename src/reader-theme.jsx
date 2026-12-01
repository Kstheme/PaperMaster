import React, { useSyncExternalStore } from 'react';
import { useLocale } from './locale.jsx';

import * as ToggleGroup from '@animate-ui/react/primitives/radix-ui/toggle-group';

export function PreferenceGroup({ label, name, value, options, onChange, disabled }) {
  return <section className="preference-group">
    <h3>{label}</h3>
    <ToggleGroup.Root type="single" data-preference={name} aria-label={label} value={value} disabled={disabled}
      onValueChange={next => { if (next) onChange(next); }}>
      {options.map(([key, text]) => <ToggleGroup.Item key={key} value={key} data-choice={key}>{text}</ToggleGroup.Item>)}
    </ToggleGroup.Root>
  </section>;
}

const theme = window.paperMasterTheme;

export function useResolvedTheme() {
  return useSyncExternalStore(theme.subscribe, theme.getResolved);
}

export function ThemeSelector() {
  const { t } = useLocale();
  const preference = useSyncExternalStore(theme.subscribe, theme.getPreference);
  return <PreferenceGroup label={t('readerTheme')} name="theme" value={preference} onChange={theme.setPreference}
    options={[['system', t('themeSystem')], ['light', t('themeLight')], ['dark', t('themeDark')]]}/>;
}
