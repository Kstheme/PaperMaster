import { EvidenceCard } from './evidence-card.jsx';
import React from 'react';
import { useLocale } from './locale.jsx';

function Region({ label, className, children }) {
  return <div className={'reading-card-region ' + className}>
    {label && <h4 className="reading-card-label">{label}</h4>}
    {children}
  </div>;
}

export function ReadingCard({
  className = '',
  label,
  kicker,
  title,
  intro,
  actions,
  actionsLabel,
  result,
  resultLabel,
  evidence,
  evidenceLabel,
  onEvidenceOpen,
  showEvidenceInline,
  save,
  saveLabel,
}) {
  const { t } = useLocale();
  return <section className={['reading-card', className].filter(Boolean).join(' ')} aria-label={label || title}>
    <header className="reading-card-header">
      <h3>{title}</h3>
      {kicker && kicker !== title && <p className="knowledge-kind">{kicker}</p>}
      {intro}
    </header>
    {actions != null && <Region className="reading-card-actions" label={actionsLabel}>{actions}</Region>}
    {result != null && <Region className="reading-card-result" label={resultLabel || t('resultLabel')}>{result}</Region>}
    {evidence != null && (showEvidenceInline
      ? <Region className="reading-card-evidence" label={evidenceLabel || t('cardEvidence')}>{evidence}</Region>
      : <EvidenceCard label={evidenceLabel} onOpen={onEvidenceOpen}>{evidence}</EvidenceCard>)}
    {save != null && <Region className="reading-card-save" label={saveLabel}>{save}</Region>}
  </section>;
}
