import { Button } from '@animate-ui/react/primitives/buttons/button';
import React, { useId } from 'react';
import { Maximize2, Minimize2 } from 'lucide-react';
import { useLocale } from './locale.jsx';

// Expand within the reading column so sibling question and answer controls stay reachable.
export function DemoFocus({ expanded, onExpandedChange, children }) {
  const { t } = useLocale();
  const id = useId();
  const Icon = expanded ? Minimize2 : Maximize2;
  return <div className="demo-focus" data-expanded={expanded}>
    <Button type="button" aria-expanded={expanded} aria-controls={id} onClick={() => onExpandedChange(!expanded)}>
      <Icon size={16} aria-hidden="true"/>{t(expanded ? 'returnInline' : 'expandDemo')}
    </Button>
    <div id={id}>{children}</div>
  </div>;
}
