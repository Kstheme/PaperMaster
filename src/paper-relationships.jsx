import { Button } from '@animate-ui/react/primitives/buttons/button';
import React, { useEffect, useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { api } from './api.js';
import { useLocale } from './locale.jsx';
import './paper-relationships.css';

const copy = {
  en: {
    title: 'Related papers', graph: 'One-hop graph', list: 'Relationships', legend: 'Relationship types', center: 'Current paper',
    model: 'Model connection', chooseModel: 'Choose a model connection', generate: 'Generate relationships',
    loading: 'Loading relationships…', generating: 'Comparing completed deep reads…', reload: 'Reload relationships',
    version: 'Deep-read version', latest: 'Latest', automatic: 'Automatically update relationships after new deep reads',
    pending: 'Version pending review', updating: 'Updating relationships…', failed: 'Relationship update failed',
    retry: 'Retry update', update: 'Update relationships',
    needsReading: 'Complete a deep read of this paper to generate relationships.',
    empty: 'No relationships with supporting evidence on both sides were found.',
    shared_mechanism: 'Shared key mechanism',
    same_problem_different_methods: 'Same problem, different methods',
    page: page => 'p. ' + page,
  },
  zh: {
    title: '相关论文', graph: '一跳图谱', list: '关系列表', legend: '关联类型', center: '当前论文',
    model: '模型连接', chooseModel: '请选择模型连接', generate: '生成论文关联',
    loading: '正在加载论文关联…', generating: '正在比较已完成精读的论文…', reload: '重新加载论文关联',
    version: '精读版本', latest: '最新', automatic: '完成新精读后自动更新关联',
    pending: '版本待核验', updating: '正在更新关联…', failed: '关联更新失败',
    retry: '重试更新', update: '更新关联',
    needsReading: '请先完成当前论文的完整精读。',
    empty: '未找到具有双侧原文证据的论文关联。',
    shared_mechanism: '共享关键机制',
    same_problem_different_methods: '同一研究问题、不同方法',
    page: page => '第 ' + page + ' 页',
  },
};

export function RelatedPapersTabLabel() {
  const { language } = useLocale();
  return copy[language].title;
}

function evidenceHref({ paperId, versionId, page }) {
  return '/?' + new URLSearchParams({ paper: paperId, pdf: versionId, page });
}

function SourceEvidence({ source, labels }) {
  return <figure className="relationship-evidence">
    <figcaption>
      <a href={evidenceHref(source)} target="_blank" rel="noreferrer">
        {source.title} · {source.version} · {labels.page(source.page)} <ArrowUpRight size={14} aria-hidden="true"/>
      </a>
    </figcaption>
    <blockquote>{source.quote}</blockquote>
  </figure>;
}

function VersionPicker({ versions, value, onChange, label, latest }) {
  const [current, ...older] = versions;
  return <label>{label}
    <select value={value} onChange={event => onChange(event.target.value)}>
      <option value="">{latest} · {current.version}</option>
      {value === current.versionId && <option value={value}>{current.version}</option>}
      {older.map(paper => <option key={paper.versionId} value={paper.versionId}>{paper.version}</option>)}
    </select>
  </label>;
}

function RelationshipResults({ snapshot, labels }) {
  const { center, edges } = snapshot;
  const headingId = edge => 'relationship-' + edge.candidate.paperId;
  return <>
    <section aria-labelledby="relationship-graph-heading">
      <h3 id="relationship-graph-heading">{labels.graph}</h3>
      <ul className="relationship-legend" aria-label={labels.legend}>
        {['shared_mechanism', 'same_problem_different_methods'].map(kind =>
          <li data-kind={kind} key={kind}>{labels[kind]}</li>)}
      </ul>
      <div className="relationship-graph">
        <div className="relationship-center">
          <small>{labels.center}</small>
          <strong>{center.title}</strong>
          <span>{center.version}</span>
        </div>
        <ul className="relationship-neighbors">
          {edges.map(edge => <li key={edge.candidate.paperId}>
            <Button type="button" className="relationship-node" data-kind={edge.kind} onClick={() => {
              document.getElementById(headingId(edge))?.focus();
            }}>
              <small>{labels[edge.kind]}</small>
              <strong>{edge.candidate.title}</strong>
              <span>{edge.candidate.version}</span>
            </Button>
          </li>)}
        </ul>
      </div>
    </section>
    <section aria-labelledby="relationship-list-heading">
      <h3 id="relationship-list-heading">{labels.list}</h3>
      <ul className="relationship-list">
        {edges.map(edge => <li key={edge.candidate.paperId} className="relationship-entry">
          <h4 id={headingId(edge)} tabIndex={-1}>{edge.candidate.title}</h4>
          <small>{labels[edge.kind]}</small>
          <p>{edge.reason}</p>
          <div className="relationship-sources">
            <SourceEvidence source={edge.center} labels={labels}/>
            <SourceEvidence source={edge.candidate} labels={labels}/>
          </div>
        </li>)}
      </ul>
    </section>
  </>;
}

export function PaperRelationships({ paperId, connections, defaultConnection }) {
  const { language } = useLocale();
  const labels = copy[language];
  const path = 'papers/' + paperId + '/relationships';
  const [data, setData] = useState(null);
  const [version, setVersion] = useState('');
  const [peers, setPeers] = useState({});
  const [selected, setSelected] = useState();
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const connectionFor = preferred => connections.find(item => item.id === (selected ?? preferred ?? defaultConnection))?.id || '';
  const connection = connectionFor(data?.connectionId);

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams();
    if (version) params.set('version', version);
    for (const [id, value] of Object.entries(peers)) if (value) params.append('peer', id + ':' + value);
    let timer;
    async function load() {
      try {
        const result = await api(path + '?' + params, { signal: controller.signal });
        if (controller.signal.aborted) return;
        setData(result);
        setLoadError('');
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error.code === 'reading_version_changed' && version) setVersion('');
        else setLoadError(error.message);
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(load, 2000);
      }
    }
    load();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [path, refresh, version, peers]);

  async function act(action) {
    setBusy(true);
    setActionError('');
    try {
      await action();
    } catch (error) {
      if (!['relationships_generating', 'reading_version_changed'].includes(error.code)) setActionError(error.message);
    } finally {
      setBusy(false);
      setRefresh(value => value + 1);
    }
  }

  const modelPicker = <label>{labels.model}
    <select value={connection} onChange={event => setSelected(event.target.value)} disabled={busy || data?.generating}>
      <option value="">{labels.chooseModel}</option>
      {connections.map(item => <option value={item.id} key={item.id}>{item.label}{item.model && ' · ' + item.model}</option>)}
    </select>
  </label>;
  const generating = data?.generating;
  const needsModelPicker = data?.status === 'idle' || (data?.canEnable && !data.autoUpdate && !connection) ||
    data?.updates.some(update => !update.queued && !connectionFor(update.connectionId ?? data.connectionId));
  return <section className="panel auxiliary-panel paper-relationships">
    <h2>{labels.title}</h2>
    {loadError && <div className="actions">
      <p role="alert" className="error">{loadError}</p>
      <Button type="button" onClick={() => setRefresh(value => value + 1)}>{labels.reload}</Button>
    </div>}
    {actionError && <p role="alert" className="error">{actionError}</p>}
    {!data && !loadError && <p role="status">{labels.loading}</p>}
    {data && !data.center && <p className="muted">{labels.needsReading}</p>}
    {generating && <p role="status">{labels.generating}</p>}
    {data?.center && <>
      <div className="actions relationship-form">
        {data.versions.length > 1 ? <VersionPicker versions={data.versions} value={version} onChange={setVersion}
          label={labels.version} latest={labels.latest}/> : <span className="muted">{data.center.version}</span>}
        {data.neighbors.map(({ paper, versions }) => <VersionPicker key={paper.paperId} versions={versions}
          value={peers[paper.paperId] || ''} label={paper.title + ' · ' + labels.version} latest={labels.latest}
          onChange={value => setPeers(previous => ({ ...previous, [paper.paperId]: value }))}/>)}
        {needsModelPicker && modelPicker}
        {data.status === 'idle' && <Button type="button" className="primary" disabled={busy || generating || !connection}
          onClick={() => act(() => api(path, { method: 'POST', json: { connectionId: connection, versionId: data.center.versionId } }))}>
          {labels.generate}
        </Button>}
      </div>
      {(data.canEnable || data.autoUpdate) && <label className="relationship-auto-update">
        <input type="checkbox" checked={data.autoUpdate} disabled={busy || (!data.autoUpdate && !connection)}
          onChange={event => {
            const enabled = event.target.checked;
            act(() => api(path, { method: 'PATCH', json: { enabled, connectionId: connection, versionId: data.center.versionId } }));
          }}/>
        {labels.automatic}
      </label>}
      {data.updates.map(({ paper, status, queued, connectionId }) => {
        const model = connectionFor(connectionId ?? data.connectionId);
        return <div className="actions" key={paper.paperId + ':' + paper.versionId}>
          <p role={status === 'failed' ? 'alert' : 'status'} className={status === 'failed' ? 'error' : 'muted'}>
            {paper.title} · {paper.version} · {labels[status]}
          </p>
          {!queued && <Button type="button" disabled={busy || !model} onClick={() =>
            act(() => api('papers/' + paper.paperId + '/relationships/update', {
              method: 'POST', json: { connectionId: model, versionId: paper.versionId, against: data.center },
            }))}>
            {status === 'failed' ? labels.retry : labels.update}
          </Button>}
        </div>;
      })}
    </>}
    {data?.snapshot?.edges.length > 0 && <RelationshipResults snapshot={data.snapshot} labels={labels}/>}
    {data?.status === 'ready' && !data.snapshot?.edges.length && !data.updates.length && !generating &&
      <p role="status" className="muted">{labels.empty}</p>}
  </section>;
}
