import { DisclosureTrigger } from './disclosure-trigger.jsx';
import { Button } from '@animate-ui/react/primitives/buttons/button';
import React, { useEffect, useState } from 'react';
import { api, download } from './api.js';
import { groupMethodRecords } from './method-groups.js';
import { useLocale } from './locale.jsx';
import { ConnectionPicker, paperMatches, useAction } from './workbench-fields.jsx';
import { evidenceHref, evidenceLabel, paperLocation } from '../server/evidence.js';
import { unverifiedEffect } from '../server/unverified-effect.js';
import { methodClaim } from '../server/method-claims.js';

const fieldKeys = ['name', 'problem', 'pipeline', 'conditions'];
const overviewKeys = ['problem', 'mechanism', 'pipeline', 'domain', 'conditions'];
const blankClaim = { text: '', state: 'pending', evidence: [] };
const identify = paper => paper.title + ' · ' + paper.version;

function effectText(effectCheck, t) {
  return effectCheck === unverifiedEffect ? t('unverifiedEffect') : effectCheck;
}

function useMethodText() {
  const { t } = useLocale();
  const labels = {
    name: t('methodName'),
    problem: t('methodProblem'),
    pipeline: t('methodPipeline'),
    conditions: t('methodConditions'),
    mechanism: t('mechanismLabel'),
    domain: t('methodDomain'),
  };
  const states = {
    known: t('stateKnown'),
    pending: t('statePending'),
    unreported: t('stateUnreported'),
    not_applicable: t('stateNotApplicable'),
  };
  const outcomes = {
    effective: t('outcomeEffective'),
    no_improvement: t('outcomeNoImprovement'),
    failure: t('outcomeFailure'),
  };
  return { t, labels, states, outcomes, fields: fieldKeys.map(key => [key, labels[key]]) };
}

export function MethodWorkspace({ library, defaultConnection, onError }) {
  const [list, setList] = useState([]);
  const [table, setTable] = useState(null);
  const [title, setTitle] = useState('');
  const [run, busy] = useAction(onError);
  const { t } = useLocale();
  useEffect(() => {
    let ignore = false;
    api('method-tables').then(items => {
      if (ignore) return;
      setList(items);
      if (items[0]) api('method-tables/' + items[0].id).then(value => { if (!ignore) setTable(value); }).catch(error => {
        if (!ignore) onError(error.message);
      });
    }).catch(error => { if (!ignore) onError(error.message); });
    return () => { ignore = true; };
  }, [onError]);
  function change(next) {
    setTable(next);
    setList(items => [{ id: next.id, title: next.title, count: next.rows.length }, ...items.filter(item => item.id !== next.id)]);
  }
  return <div className="method-workspace">
    <header className="paper-header"><h1>{t('methodTables')}</h1></header>
    <section className="panel method-switcher">
      {list.length > 0 && <label>{t('methodOpen')}<select value={table?.id || ''} onChange={event => {
        const id = event.target.value;
        run(async () => setTable(await api('method-tables/' + id)));
      }} disabled={busy}>
        <option value="" disabled>{t('methodChoose')}</option>
        {list.map(item => <option key={item.id} value={item.id}>{item.title} · {t('methodCount', { count: item.count })}</option>)}
      </select></label>}
      <form className="input-row" onSubmit={event => {
        event.preventDefault();
        run(async () => {
          change(await api('method-tables', { method: 'POST', json: { title } }));
          setTitle('');
        });
      }}>
        <label>{t('newTopic')}<input value={title} onChange={event => setTitle(event.target.value)} maxLength={160} required placeholder={t('topicPlaceholder')}/></label>
        <Button className="primary" disabled={busy}>{t('createMethodTable')}</Button>
      </form>
    </section>
    {table && <TableEditor key={table.id} table={table} onChange={change} {...{ library, defaultConnection, onError }}/>}
  </div>;
}

function TableEditor({ table, onChange, library, defaultConnection, onError }) {
  const [connection, setConnection] = useState(defaultConnection || library.defaultConnection);
  const [query, setQuery] = useState('');
  const [topicScope, setTopicScope] = useState('');
  const [selected, setSelected] = useState([]);
  const [allRead, setAllRead] = useState(null);
  const [progress, setProgress] = useState(null);
  const allReadCount = allRead?.filter(paper => paper.included).length;
  const [draft, setDraft] = useState(null);
  const [choices, setChoices] = useState({});
  const [deliveries, setDeliveries] = useState([]);
  const [included, setIncluded] = useState({});
  const [preview, setPreview] = useState(null);
  const [message, setMessage] = useState('');
  const [run, busy] = useAction(onError);
  const { t, outcomes } = useMethodText();
  const connectionLabels = { label: t('connection'), placeholder: t('chooseConnection'), localModel: t('localModel') };
  const root = 'method-tables/' + table.id;
  useEffect(() => {
    let ignore = false;
    api(root + '/deliveries').then(items => { if (!ignore) setDeliveries(items); })
      .catch(error => { if (!ignore) onError(error.message); });
    return () => { ignore = true; };
  }, [root, onError]);

  function choose(candidate, changes) {
    setChoices(current => ({ ...current, [candidate.id]: { ...current[candidate.id], ...changes } }));
  }
  function preselectAllRead() {
    run(async () => {
      const papers = await api(root + '/all-read');
      setAllRead(papers.map(paper => ({ ...paper, included: true })));
    });
  }
  function changeReadSelection(id, changes) {
    setAllRead(papers => papers.map(paper => paper.id === id ? { ...paper, ...changes } : paper));
  }
  function requestCandidates(event) {
    event.preventDefault();
    run(async () => {
      const papers = allRead ? allRead.filter(paper => paper.included).map(({ id, versionId }) => ({ id, versionId })) : selected;
      if (allRead) {
        setDraft(null);
        setMessage('');
      }
      let next;
      try {
        next = await api(root + (allRead ? '/all-read' : '/candidates'), {
          method: 'POST', json: { papers, connectionId: connection, topicScope },
          ...(allRead && { onProgress: setProgress }),
        });
      } finally {
        setProgress(null);
      }
      setChoices(Object.fromEntries(next.rows.map(row => {
        const match = table.rows.find(item => item.id === row.matchId);
        const suggested = Object.fromEntries(['name', ...overviewKeys].filter(key => match &&
          !methodClaim(match, key)?.text && methodClaim(row, key)?.text).map(key => [key, 'adopt']));
        return [row.id, { included: true, targetId: row.matchId || '', relatedId: row.relatedId || '', fields: suggested, carry: [] }];
      })));
      setDraft(next);
      setMessage(next.outcomes || next.rows.length ? '' : 'methodNone');
    });
  }
  function updateTable(updated) {
    onChange(updated);
    setPreview(null);
    setIncluded(current => Object.fromEntries(updated.rows.filter(row => Object.hasOwn(current, row.id))
      .map(row => [row.id, current[row.id] && row.idea === table.rows.find(previous => previous.id === row.id)?.idea])));
  }
  function applyCandidates() {
    run(async () => {
      const items = Object.entries(choices).filter(([, item]) => item.included).map(([id, item]) => ({ ...item, id }));
      updateTable(await api(root + '/apply', { method: 'POST', json: { token: draft.token, items } }));
      if (draft.outcomes) setAllRead(null);
      else setSelected([]);
      setDraft(null);
      setMessage('methodApplied');
    });
  }
  function previewDelivery() {
    run(async () => {
      const items = Object.entries(included).map(([id, includeIdea]) => ({ id, includeIdea }));
      const request = { items, revision: table.revision };
      const selectedRows = await api(root + '/delivery-preview', { method: 'POST', json: request });
      setPreview({ ...selectedRows, request });
    });
  }
  function confirmDelivery() {
    run(async () => {
      const saved = await api(root + '/deliveries', { method: 'POST',
        json: { ...preview.request, snapshotId: preview.snapshotId, receipt: preview.receipt, confirmed: true } });
      setDeliveries(items => [saved, ...items.filter(item => item.id !== saved.id)]);
      setPreview(null);
      setMessage('methodDelivered');
    });
  }
  function exportDelivery(snapshot, format) {
    run(async () => {
      const file = await api(root + '/download/' + snapshot.id + '?format=' + format, { blob: true });
      download(file, table.title + '-' + snapshot.id.slice(0, 8) + (format === 'markdown' ? '.md' : '.json'));
    });
  }
  function toggleIncluded(row, checked) {
    setPreview(null);
    setIncluded(current => {
      const next = { ...current };
      if (checked) next[row.id] = false;
      else delete next[row.id];
      return next;
    });
  }
  function toggleIdea(row, checked) {
    setPreview(null);
    setIncluded({ ...included, [row.id]: checked });
  }
  function removeRow(row) {
    if (!confirm(t('methodDeleteConfirm', { name: row.fields.name.text }))) return;
    run(async () => {
      updateTable(await api(root + '/rows/' + row.id, { method: 'DELETE', json: { revision: table.revision } }));
      setIncluded(current => { const next = { ...current }; delete next[row.id]; return next; });
      setDraft(null);
      setMessage('methodDeleted');
    });
  }
  function submitRow(row, data) {
    return run(async () => {
      updateTable(await api(root + '/rows/' + row.id, { method: 'PATCH', json: { ...data, revision: table.revision } }));
      setMessage('methodRowSaved');
      return true;
    });
  }

  return <>
    <section className="panel">
      <h2>{table.title}</h2>
      <form className="settings-form" onSubmit={requestCandidates}>
        <label>{t('topicQuestion')}
          <textarea rows={2} maxLength={1200} value={topicScope} onChange={event => setTopicScope(event.target.value)}
            placeholder={t('topicQuestionPlaceholder')}/></label>
        <div className="input-row">
          {!allRead && <label>{t('findPaper')}<input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder={t('findPaperPlaceholder')}/></label>}
          <ConnectionPicker library={library} value={connection} onChange={setConnection} {...connectionLabels}/>
        </div>
        <div className="actions">
          {allRead
            ? <Button type="button" disabled={busy} onClick={() => setAllRead(null)}>{t('methodManualSelection')}</Button>
            : <Button type="button" disabled={busy} onClick={preselectAllRead}>{t('methodAllRead')}</Button>}
        </div>
        {allRead ? <fieldset disabled={busy}><legend>{t('methodReadSelection')}</legend>
          {!allRead.length && <p className="muted">{t('methodNoReadPapers')}</p>}
          <div className="method-paper-list">{allRead.map(paper => <div className="row-between" key={paper.id}>
            <label className="check"><input type="checkbox" checked={paper.included}
              onChange={event => changeReadSelection(paper.id, { included: event.target.checked })}/>{paper.title}</label>
            <select aria-label={t('methodVersionFor', { title: paper.title })} value={paper.versionId} disabled={!paper.included}
              onChange={event => changeReadSelection(paper.id, { versionId: event.target.value })}>
              {paper.versions.map(version => <option key={version.id} value={version.id}>{version.label}</option>)}
            </select>
          </div>)}</div>
        </fieldset> : <fieldset disabled={busy}><legend>{t('chooseVersions')}</legend>
          <div className="method-paper-list">{library.papers.filter(paper => paperMatches(paper, query)).map(paper =>
            <div key={paper.id}>
              <strong>{paper.title}</strong>
              <div className="actions">{[...paper.versions].reverse().map(version => <label className="check" key={version.id}>
                <input type="checkbox" checked={selected.some(item => item.versionId === version.id)} onChange={event => {
                  const checked = event.target.checked;
                  setSelected(items => checked ? [...items, { id: paper.id, versionId: version.id }] : items.filter(item => item.versionId !== version.id));
                }}/>{version.arxivVersion || version.name}
              </label>)}</div>
            </div>)}</div>
        </fieldset>}
        <div className="actions"><Button className="primary" disabled={busy || !connection || (allRead ? !allReadCount : !selected.length || selected.length > 12)}>
          {busy ? t('methodBusy') : t('generateCandidates')}</Button>
          <span className="muted">{allRead ? t('methodReadSelected', { count: allReadCount }) : t('versionsSelected', { count: selected.length })}</span>
        </div>
        {progress && <p className="message" role="status">{progress.phase === 'extracting'
          ? t('methodExtracting', { ...progress, title: progress.paper.title }) : t('methodReviewing', progress)}</p>}
      </form>
    </section>

    {draft && (draft.rows.length > 0 || draft.outcomes) && <section className="panel">
      <h2>{t('candidatePreview')}</h2>
      {draft.outcomes && <BatchOutcomes outcomes={draft.outcomes}/>}
      {draft.rows.map(candidate => <Candidate key={candidate.id} candidate={candidate} table={table} batch={draft.rows} choice={choices[candidate.id]}
        onChoice={updates => choose(candidate, updates)}/>)}
      <div className="actions">{draft.rows.length > 0 && <Button className="primary" disabled={busy || !Object.values(choices).some(choice => choice.included)}
        onClick={applyCandidates}>{t('confirmApply')}</Button>}<Button disabled={busy} onClick={() => setDraft(null)}>{t('cancelPreview')}</Button></div>
    </section>}

    <section className="panel">
      <div className="row-between">
        <h2>{t('methodComparison')}</h2>
        <Button disabled={busy || Object.keys(included).length === 0} onClick={previewDelivery}>{t('previewDelivery')}</Button>
      </div>
      {!table.rows.length && <p className="muted">{t('methodsAppearHere')}</p>}
      {groupMethodRecords(table.rows).map((group, index) => group.kind === 'meta'
        ? <MetaMethodGroup key={group.key} group={group} headingId={'method-group-' + index} included={included} busy={busy}
          onToggleIncluded={toggleIncluded} onToggleIdea={toggleIdea} onRemove={removeRow} onSubmit={submitRow}/>
        : <LegacyMethodTable key="legacy" rows={group.rows} included={included} busy={busy}
          onToggleIncluded={toggleIncluded} onToggleIdea={toggleIdea} onRemove={removeRow} onSubmit={submitRow}/>)}
      {message && <p role="status" className="message">{t(message)}</p>}
    </section>

    {preview && <section className="panel" aria-label={t('confirmDelivery')}>
      <h2>{t('confirmDeliveryCount', { count: preview.rows.length })}</h2>
      <p className="muted">{t('deliverySameSnapshot')}</p>
      {preview.rows.some(row => row.metaMethod && row.practice) && <p className="muted">{t('deliveryBoundary')}</p>}
      {preview.rows.map(row => <details key={row.id} open className="method-option">
        <DisclosureTrigger>{row.fields.name.text} · {identify(row.paper)}{row.experiment ? ' · ' + (outcomes[row.experiment.outcome] || row.experiment.outcome) : ''}{row.effectCheck && !row.experiment ? ' · ' + effectText(row.effectCheck, t) : ''}</DisclosureTrigger>
        <MethodOverview row={row}/>
        <ReviewedClaims row={row}/>
        {row.idea && <p>{t('ideaLine', { idea: row.idea })}</p>}
      </details>)}
      <div className="actions"><Button className="primary" disabled={busy} onClick={confirmDelivery}>{t('confirmDelivery')}</Button>
        <Button disabled={busy} onClick={() => setPreview(null)}>{t('cancel')}</Button></div>
    </section>}

    {!!deliveries.length && <section className="panel">
      <h2>{t('deliverySnapshots')}</h2>
      {deliveries.map(item => <div className="row-between snapshot" key={item.id}>
        <div><strong>{new Date(item.confirmedAt).toLocaleString()}</strong><p className="muted">{item.id.slice(0, 8)} · {t('methodCount', { count: item.count ?? item.rows.length })}</p></div>
        <div className="actions"><Button disabled={busy} onClick={() => exportDelivery(item, 'markdown')}>{t('exportNote')}</Button>
          <Button disabled={busy} onClick={() => exportDelivery(item, 'json')}>{t('exportAutoResearch')}</Button></div>
      </div>)}
    </section>}
  </>;
}

function BatchOutcomes({ outcomes }) {
  const { t } = useLocale();
  const unmatched = outcomes.filter(outcome => outcome.status !== 'matched');
  return <>
    <p className="muted">{t('methodBatchComplete', {
      total: outcomes.length, count: outcomes.reduce((sum, outcome) => sum + outcome.count, 0),
    })}</p>
    {unmatched.length > 0 && <ul>
      {unmatched.map(({ paper, status, count }) => <li key={paper.paperId}>
        <strong>{identify(paper)}</strong> · {t(status === 'no_match' ? 'methodReadNoMatch' :
          count ? 'methodReadPartlyFailed' : 'methodReadFailed', { count })}
      </li>)}
    </ul>}
  </>;
}

function MetaMethodGroup({ group, headingId, included, busy, onToggleIncluded, onToggleIdea, onRemove, onSubmit }) {
  const { t } = useLocale();
  return <section className="meta-method-group" aria-labelledby={headingId}>
    <h3 id={headingId}>{t('metaMethod')}</h3>
    <dl className="meta-method-summary">
      <div><dt>{t('structuralProblem')}</dt><dd>{group.structuralProblem}</dd></div>
      <div><dt>{t('mechanismLabel')}</dt><dd>{group.mechanism}</dd></div>
    </dl>
    <div className="method-compare" role="region" tabIndex={0} aria-label={t('metaMethodCompare', { mechanism: group.mechanism })}>
      <table>
        <thead><tr>
          <th scope="col">{t('comparison')}</th>
          {group.rows.map(row => <th key={row.id} scope="col">{row.fields.name.text}</th>)}
        </tr></thead>
        <tbody>
          <tr>
            <th scope="row">{t('concretePractice')}</th>
            {group.rows.map(row => <td key={row.id}>{row.practice ? <FieldValue field={row.practice}/> : <p className="muted">{t('unrecorded')}</p>}</td>)}
          </tr>
          <tr>
            <th scope="row">{t('methodOverview')}</th>
            {group.rows.map(row => <td key={row.id}>
              <MethodOverview row={row}/>
              <ReviewedClaims row={row}/>
            </td>)}
          </tr>
          <tr>
            <th scope="row">{t('resultLabel')}</th>
            {group.rows.map(row => <td key={row.id}><ResultCell row={row}/></td>)}
          </tr>
          <tr>
            <th scope="row">{t('sourceColumn')}</th>
            {group.rows.map(row => <td key={row.id}>
              <a href={evidenceHref(paperLocation(row.paper))} target="_blank" rel="noreferrer">{identify(row.paper)}</a>
              {row.relatedId && <p className="muted">{t('relatedVersion')}</p>}
            </td>)}
          </tr>
          <tr>
            <th scope="row">{t('transferIdea')}</th>
            {group.rows.map(row => <td key={row.id}><DeliverIdea row={row} included={included} onToggle={onToggleIdea} disabled={busy}/></td>)}
          </tr>
          <tr>
            <th scope="row">{t('deliver')}</th>
            {group.rows.map(row => <td key={row.id}>
              <label className="check"><input type="checkbox" aria-label={t('deliverNamed', { name: row.fields.name.text })} checked={Object.hasOwn(included, row.id)} disabled={busy}
                onChange={event => onToggleIncluded(row, event.target.checked)}/>{t('selectForDelivery')}</label>
              <RowEditor row={row} disabled={busy} onRemove={() => onRemove(row)} onSubmit={data => onSubmit(row, data)}/>
            </td>)}
          </tr>
        </tbody>
      </table>
    </div>
  </section>;
}

function DeliverIdea({ row, included, onToggle, disabled }) {
  const { t } = useLocale();
  if (!row.idea) return null;
  return <>
    <p>{row.idea}</p>
    {Object.hasOwn(included, row.id) && <label className="check">
      <input type="checkbox" checked={included[row.id]} disabled={disabled} onChange={event => onToggle(row, event.target.checked)}/>
      {t('includeIdea')}</label>}
  </>;
}

function ResultCell({ row }) {
  const { t, outcomes } = useMethodText();
  if (row.experiment) return <>
    <p className="method-outcome" data-outcome={row.experiment.outcome}>{outcomes[row.experiment.outcome] || row.experiment.outcome}</p>
    <ExperimentReview experiment={row.experiment}/>
  </>;
  if (row.effectCheck) return <p className="method-unverified">{effectText(row.effectCheck, t)}</p>;
  return <p className="muted">{t('unrecordedResult')}</p>;
}

function LegacyMethodTable({ rows, included, busy, onToggleIncluded, onToggleIdea, onRemove, onSubmit }) {
  const { t, fields } = useMethodText();
  return <section className="meta-method-group" aria-label={t('legacyMethods')}>
    <h3>{t('legacyMethods')}</h3>
    <p className="muted">{t('legacyMethodsNote')}</p>
    <div className="method-matrix" role="region" tabIndex={0} aria-label={t('legacyMethods')}>
      <table>
        <thead><tr><th scope="col">{t('deliver')}</th><th scope="col">{t('paperVersionColumn')}</th>{fields.map(([key, label]) => <th key={key} scope="col">{label}</th>)}
          <th scope="col">{t('transferIdea')}</th><th scope="col">{t('editColumn')}</th></tr></thead>
        <tbody>{rows.map(row => <tr key={row.id}>
          <td><input type="checkbox" aria-label={t('deliverNamed', { name: row.fields.name.text })} checked={Object.hasOwn(included, row.id)} disabled={busy}
            onChange={event => onToggleIncluded(row, event.target.checked)}/></td>
          <td><a href={evidenceHref(paperLocation(row.paper))} target="_blank" rel="noreferrer">{identify(row.paper)}</a>
            {row.relatedId && <p className="muted">{t('relatedVersion')}</p>}</td>
          {fields.map(([key]) => <td key={key}><FieldValue field={row.fields[key]}/></td>)}
          <td><DeliverIdea row={row} included={included} onToggle={onToggleIdea} disabled={busy}/></td>
          <td>
            {(row.fields.domain || row.fields.mechanism) && <ReviewedClaims row={row}/>}
            <RowEditor row={row} disabled={busy} onRemove={() => onRemove(row)} onSubmit={data => onSubmit(row, data)}/>
          </td>
        </tr>)}</tbody>
      </table>
    </div>
  </section>;
}

function MethodEvidence({ row }) {
  const { t } = useLocale();
  const meta = row.metaMethod;
  if (!meta?.structuralProblem || !meta.mechanism || !meta.conditions || !row.practice) return null;
  const effect = effectText(row.effectCheck, t);
  return <div className="method-fields">
    <section><h4>{t('structuralProblem')}</h4><FieldValue field={meta.structuralProblem}/></section>
    <section><h4>{t('mechanismLabel')}</h4><FieldValue field={meta.mechanism}/></section>
    <section><h4>{t('conditionsLabel')}</h4><FieldValue field={meta.conditions}/></section>
    <section><h4>{t('concretePractice')}</h4><FieldValue field={row.practice}/></section>
    {row.experiment && <section><h4>{t('experimentRecord')}</h4><ExperimentReview experiment={row.experiment}/></section>}
    {row.effectCheck && !row.experiment && <section><h4>{t('effectCheck')}</h4><p>{effect}</p></section>}
  </div>;
}

function MethodOverview({ row, claim = key => methodClaim(row, key) }) {
  const { labels } = useMethodText();
  return <dl className="method-overview">{overviewKeys.map(key => <div key={key}>
    <dt>{labels[key]}</dt><dd><ClaimText field={claim(key)}/></dd>
  </div>)}</dl>;
}

function ReviewedClaims({ row, showMethodEvidence = true }) {
  const { t, labels } = useMethodText();
  return <details><DisclosureTrigger>{t('claimSources')}</DisclosureTrigger>
    <div className="method-fields">{Object.entries(row.fields).map(([key, field]) => <section key={key}>
      <h4>{labels[key]}</h4><FieldValue field={field}/>
    </section>)}</div>
    {showMethodEvidence && <MethodEvidence row={row}/>}
  </details>;
}

function ExperimentReview({ experiment }) {
  const { t, outcomes } = useMethodText();
  return <dl>
    <div><dt>{t('metric')}</dt><dd><FieldValue field={experiment.metric}/></dd></div>
    <div><dt>{t('comparison')}</dt><dd><FieldValue field={experiment.comparison}/></dd></div>
    <div><dt>{t('dataOrConditions')}</dt><dd><FieldValue field={experiment.data}/></dd></div>
    <div><dt>{t('resultLabel')}</dt><dd><FieldValue field={experiment.result}/></dd></div>
    <div><dt>{t('outcome')}</dt><dd>{outcomes[experiment.outcome] || experiment.outcome}</dd></div>
  </dl>;
}

function ClaimText({ field }) {
  const { t, states } = useMethodText();
  if (!field) return <span className="muted">{t('unrecorded')}</span>;
  return <>{field.text && <p className="method-cell-text">{field.text}</p>}
    {field.state !== 'known' && <small className="method-claim-state" data-state={field.state}>{states[field.state]}</small>}</>;
}

function ClaimSources({ items }) {
  if (!items?.length) return null;
  return <ul className="evidence-links">{items.map((item, index) =>
    <li key={evidenceHref(item) + index}>
      <a href={evidenceHref(item)} target="_blank" rel="noreferrer">{evidenceLabel(item)}</a>
      {item.quote && <blockquote className="method-quote">{item.quote}</blockquote>}
    </li>)}</ul>;
}

function FieldValue({ field }) {
  const { t } = useLocale();
  return <><ClaimText field={field}/><ClaimSources items={field?.evidence}/>
    {[[field?.original, 'originalClaim'], [field?.carriedFrom, 'carriedClaim']].map(([source, label]) => source &&
      <details className="method-provenance" key={label}><DisclosureTrigger>{t(label)}</DisclosureTrigger>
        <ClaimText field={source}/>
        <ClaimSources items={source.evidence?.length ? source.evidence : [paperLocation(source.paper)]}/>
      </details>)}
  </>;
}

function FieldEdit({ label, value, onChange, baseline, allowState = false }) {
  const { t, states } = useMethodText();
  const pending = value.text.trim() !== baseline.text || (baseline.state === 'pending' && (baseline.original || baseline.carriedFrom));
  return <div className="method-field">
    <label>{label}<textarea rows={2} maxLength={1600} value={value.text} onChange={event => onChange({ ...value, text: event.target.value })}/></label>
    {pending ? <small className="method-claim-state" data-state="pending">{states.pending}</small>
      : allowState && <label>{t('evidenceState')}<select value={value.state} onChange={event => onChange({ ...value, state: event.target.value })}>
      {Object.entries(states).map(([key, name]) => <option value={key} key={key}>{name}</option>)}</select></label>
    }
  </div>;
}

function Candidate({ candidate, table, batch, choice, onChoice }) {
  const { t, labels } = useMethodText();
  const same = table.rows.filter(row => row.paper.paperId === candidate.paper.paperId && row.paper.versionId === candidate.paper.versionId);
  const versions = [...table.rows, ...batch.filter(row => !row.matchId)].filter(row => row.paper.paperId === candidate.paper.paperId &&
    row.paper.versionId !== candidate.paper.versionId);
  const target = same.find(row => row.id === choice.targetId);
  const related = versions.find(row => row.id === choice.relatedId);
  const original = target ?? candidate;
  const idea = choice.idea ?? target?.idea ?? candidate.idea ?? '';
  function setField(key, value) {
    onChoice({ fields: { ...choice.fields, [key]: value }, carry: choice.carry.filter(item => item !== key) });
  }
  function activeClaim(key) {
    const suggestion = methodClaim(candidate, key);
    const change = choice.fields[key];
    const baseline = methodClaim(original, key);
    if (change === 'adopt') return suggestion;
    if (change && typeof change === 'object') {
      const source = change.fromSuggestion ? suggestion : baseline;
      return change.text.trim() === (source?.text ?? '') ? source : { text: change.text.trim(), state: 'pending' };
    }
    if (!target && choice.carry.includes(key) && related?.fields[key]?.text) {
      return { text: related.fields[key].text, state: 'pending' };
    }
    return baseline;
  }
  const name = activeClaim('name');
  return <article className="method-option">
    <div className="row-between">
      <div><h3>{name?.text || candidate.fields.name.text}</h3>
        {name?.state === 'pending' && <ClaimText field={{ state: name.state }}/>}
        <a href={evidenceHref(paperLocation(candidate.paper))} target="_blank" rel="noreferrer">{identify(candidate.paper)}</a>
        <p className="muted">{target ? t('methodSuggestUpdate') : related ? t('methodRelatedVersion') : t('methodNewCandidate')}</p>
      </div>
      <label className="check"><input type="checkbox" checked={choice.included} onChange={event => onChoice({ included: event.target.checked })}/>{t('applyCandidate')}</label>
    </div>
    <MethodOverview row={candidate} claim={activeClaim}/>
    <details><DisclosureTrigger>{t('candidateEvidence')}</DisclosureTrigger>
      <p>{t('topicRelation', { reason: candidate.topicReason })}</p>
      <ClaimSources items={candidate.topicEvidence}/>
      <MethodEvidence row={candidate}/>
      <ReviewedClaims row={candidate} showMethodEvidence={false}/>
    </details>
    <details><DisclosureTrigger>{t('reviewCandidate')}</DisclosureTrigger>
      <fieldset className="method-review-fields">
        {!!same.length && <label>{t('updateInto')}<select value={choice.targetId} onChange={event =>
          onChoice({ targetId: event.target.value, fields: {}, idea: undefined, carry: [] })}>
          <option value="">{t('newMethodRow')}</option>{same.map(row => <option key={row.id} value={row.id}>{row.fields.name.text}</option>)}</select></label>}
        {!target && !!versions.length && <label>{t('linkVersion')}<select value={choice.relatedId} onChange={event => onChoice({ relatedId: event.target.value, carry: [] })}>
          <option value="">{t('independentMethod')}</option>{versions.map(row => <option key={row.id} value={row.id}>{row.fields.name.text} · {row.paper.version}</option>)}</select></label>}
        <div className="method-fields">{['name', ...overviewKeys].map(key => {
          const label = labels[key];
          const suggestion = methodClaim(candidate, key);
          const baseline = methodClaim(original, key) ?? blankClaim;
          const change = choice.fields[key];
          const editing = change && typeof change === 'object';
          const carried = !target && related && table.rows.includes(related) && key !== 'name' && related.fields[key]?.text;
          return <section key={key}>
            <h4>{label}</h4>
            {target && <div className="field-diff"><div><small>{t('currentValue')}</small><FieldValue field={baseline}/></div>
              <div><small>{t('suggestedValue')}</small><FieldValue field={suggestion}/></div></div>}
            <label>{t('changeAction')}<select aria-label={t('claimAction', { label })} value={editing ? (change.fromSuggestion ? 'rewriteSuggestion' : 'edit') : change || 'keep'} onChange={event => {
              const value = event.target.value;
              if (value === 'edit') setField(key, { text: baseline.text });
              else if (value === 'rewriteSuggestion') setField(key, { text: suggestion.text, fromSuggestion: true });
              else setField(key, value);
            }}><option value="keep">{t(target ? 'keepCurrent' : 'keepCandidate')}</option>
              {target && suggestion && <option value="adopt">{t('adoptSuggestion')}</option>}
              <option value="edit">{t('editManually')}</option>
              {target && suggestion && <option value="rewriteSuggestion">{t('rewriteSuggestion')}</option>}
            </select></label>
            {editing && <FieldEdit label={t('rewriteField', { label })} value={change} baseline={change.fromSuggestion ? suggestion : baseline}
              onChange={next => setField(key, next)}/>}
            {carried && !editing && <label className="check"><input type="checkbox"
              checked={choice.carry.includes(key)} onChange={event => onChoice({ carry: event.target.checked ? [...choice.carry, key] : choice.carry.filter(item => item !== key) })}/>
              {t('carryPending')}</label>}
          </section>;
        })}</div>
        {target && candidate.idea && <Button type="button" onClick={() => onChoice({ idea: candidate.idea })}>{t('adoptTransferIdea')}</Button>}
        <label>{t('transferIdea')}<textarea rows={2} maxLength={1200} value={idea}
          onChange={event => onChoice({ idea: event.target.value })}/></label>
      </fieldset>
    </details>
  </article>;
}

function RowEditor({ row, disabled, onSubmit, onRemove }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(null);
  const { t, labels } = useMethodText();
  return <>
    <div className="actions">
      <Button disabled={disabled} onClick={() => { setDraft({ fields: {}, idea: row.idea ?? '' }); setEditing(true); }}>{t('edit')}</Button>
      <Button disabled={disabled} onClick={onRemove}>{t('delete')}</Button>
    </div>
    {editing && <form className="method-row-editor" onSubmit={async event => {
      event.preventDefault();
      if (await onSubmit(draft)) setEditing(false);
    }}>
      {['name', ...overviewKeys].map(key => {
        const baseline = methodClaim(row, key) ?? blankClaim;
        return <FieldEdit key={key} label={labels[key]} value={draft.fields[key] ?? baseline} baseline={baseline} allowState={Boolean(methodClaim(row, key))}
          onChange={value => setDraft({ ...draft, fields: { ...draft.fields, [key]: value } })}/>;
      })}
      <label>{t('transferIdea')}<textarea rows={2} maxLength={1200} value={draft.idea} onChange={event => setDraft({ ...draft, idea: event.target.value })}/></label>
      <div className="actions"><Button className="primary" disabled={disabled}>{t('save')}</Button>
        <Button type="button" disabled={disabled} onClick={() => setEditing(false)}>{t('cancel')}</Button></div>
    </form>}
  </>;
}
