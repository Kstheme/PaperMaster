import React, { useState } from 'react';
import { Pre } from 'codehike/code';
import { Button } from '@animate-ui/react/primitives/buttons/button';
import { readerEvidenceHref } from '../server/evidence.js';
import { useLocale } from './locale.jsx';

// Legacy jobs stored only the first citation's numbered lines.
function legacyRange(step, source) {
  if (!step.snippet || source !== step.evidence?.find(item => item.kind === 'code')) return;
  const lines = step.snippet.split('\n');
  if (lines.length !== (source.to ?? source.from) - source.from + 1) return;
  const prefixes = lines.map((_, i) => (source.from + i) + '  ');
  if (lines.every((line, i) => line.startsWith(prefixes[i]))) {
    return lines.map((line, i) => line.slice(prefixes[i].length)).join('\n');
  }
}

export default function StepSource({ sources, step, selected, onSelect, onExplain }) {
  const { t } = useLocale();
  const [copy, setCopy] = useState('');
  if (!selected) return <p>{t('implementationUnavailable')}</p>;
  const raw = selected.raw ?? legacyRange(step, selected);
  const href = readerEvidenceHref(selected);
  const { before = [], after = [] } = selected;
  const start = selected.from - before.length;
  const code = { tokens: [[...before, raw, ...after].join('\n')], annotations: [], lang: 'text' };
  const lines = [{ name: 'source', Line: ({ lineNumber, children }) => {
    const n = start + lineNumber - 1;
    return <span className="source-line" data-current={n >= selected.from && n <= (selected.to ?? selected.from)}>
      <span className="source-number">{n}{'  '}</span>{children}</span>;
  } }];
  const roleName = item => t('rangeRole.' + (item.role || 'source'));
  return <div className="repository-implementation">
    {sources.length > 1 && <div className="actions">{sources.map((item, i) =>
      <Button type="button" key={readerEvidenceHref(item) + i} aria-pressed={item === selected}
        onClick={() => onSelect(i)}>{item.purpose || roleName(item)} · {item.file} L{item.from}</Button>)}</div>}
    <p>{roleName(selected)}{selected.purpose && ' · ' + selected.purpose}</p>
    <a href={href} target="_blank" rel="noreferrer">{selected.file} L{selected.from}{selected.to > selected.from && '–L' + selected.to} · {selected.commit}</a>
    {raw === undefined ? <p>{t('rangeUnavailable')}</p> : <>
      <Pre className="file-code source-excerpt" code={code} handlers={lines} tabIndex={0} aria-label={t('viewSnippet')}/>
      <div className="actions"><Button type="button" onClick={async () => {
        try { await navigator.clipboard.writeText(raw); setCopy('rangeCopied'); }
        catch { setCopy('rangeCopyFailed'); }
      }}>{t('copyRange')}</Button>
      {onExplain && <Button type="button" onClick={onExplain}>{t('explainRange')}</Button>}
      <span role="status">{copy && t(copy)}</span></div>
    </>}
    {step.missingSource && <p>{t('rangeUnavailable')}</p>}
    {selected.role === 'call' && !sources.some(item => item.role === 'implementation') && <p>{t('implementationUnavailable')}</p>}
  </div>;
}
