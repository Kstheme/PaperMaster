import { Button } from '@animate-ui/react/primitives/buttons/button';
import React from 'react';
import { RepositoryWorkbench } from './repository-workbench.jsx';
import { useLocale } from './locale.jsx';

export function DemoSupplement({ section, kind, repo, supplements, onTool }) {
  const { t } = useLocale();
  const slot = section + '/' + kind;
  const { saved, pending, error } = supplements.states[slot] ?? {};
  const result = saved ?? supplements.records?.[slot];
  if (result) {
    const graph = result.graph;
    if (!graph) return <div role="status">
      <p>{t('demoMaterialMissing')}</p>
      {(kind === 'repository' || repo) && <p>{t('implementationUnavailable')}</p>}
    </div>;
    return <div>
      {!graph.geometry && <p role="status">{t('demoFormulaMissing')}</p>}
      <RepositoryWorkbench guide={graph} repo={repo}
        onTool={onTool && ((text, context) => onTool(text, { ...context, supplementKind: kind }))}/>
      {(kind === 'repository' || repo) && !graph.nodes.some(node => node.evidence.some(item => item.kind === 'code')) &&
        <p>{t('implementationUnavailable')}</p>}
    </div>;
  }
  return <div>
    <p className="muted">{t('demoMaterialMissing')}</p>
    {supplements.picker}
    {error && <p role="alert">{t('demoSupplementFailed')} {error}</p>}
    <Button type="button" disabled={pending} onClick={() => supplements.request(section, kind)}>
      {t(pending ? 'demoSupplementPending' : error ? 'demoSupplementRetry' : 'demoSupplement')}</Button>
  </div>;
}
