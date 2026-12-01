import React from 'react';
import { useLocale } from './locale.jsx';

// Keep the original text (including its line numbers) available for selection/copy.
export function SourceExcerpt({ text, activeLine }) {
  const { t } = useLocale();
  const lines = text.split('\n');
  return <pre className="file-code source-excerpt" tabIndex={0} aria-label={t('viewSnippet')}>
    <code>{lines.map((line, index) => {
      const match = /^(\d+)(\s{2,})(.*)$/.exec(line);
      return <React.Fragment key={index}><span className="source-line" data-current={Boolean(match && Number(match[1]) === activeLine)}>
        {match ? <><span className="source-number">{match[1]}{match[2]}</span>{match[3]}</> : line}
      </span>{index < lines.length - 1 ? '\n' : ''}</React.Fragment>;
    })}</code>
  </pre>;
}
