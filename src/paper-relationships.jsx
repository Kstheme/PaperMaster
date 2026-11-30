import React, { useEffect, useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { api } from './api.js';
import { useLocale } from './locale.jsx';
import './paper-relationships.css';

const copy = {
  en: {
    title: 'Related papers', graph: 'One-hop graph', list: 'Relationships', center: 'Current paper',
    model: 'Model connection', chooseModel: 'Choose a model connection', generate: 'Generate relationships',
    loading: 'Loading relationships…', generating: 'Comparing completed deep reads…', reload: 'Reload relationships',
    needsReading: 'Complete a deep read of this paper to generate relationships.',
    empty: 'No relationships with supporting evidence on both sides were found.',
    shared_mechanism: 'Shared key mechanism',
    same_problem_different_methods: 'Same problem, different methods',
    page: page => 'p. ' + page,
  },
  zh: {
    title: '相关论文', graph: '一跳图谱', list: '关系列表', center: '当前论文',
    model: '模型连接', chooseModel: '请选择模型连接', generate: '生成论文关联',
    loading: '正在加载论文关联…', generating: '正在比较已完成精读的论文…', reload: '重新加载论文关联',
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

function RelationshipResults({ snapshot, labels }) {
  const { center, edges } = snapshot;
  const headingId = edge => 'relationship-' + edge.candidate.paperId;
  if (!edges.length) return <p role="status" className="muted">{labels.empty}</p>;
  return <>
    <section aria-labelledby="relationship-graph-heading">
      <h3 id="relationship-graph-heading">{labels.graph}</h3>
      <div className="relationship-graph">
        <div className="relationship-center">
          <small>{labels.center}</small>
          <strong>{center.title}</strong>
          <span>{center.version}</span>
        </div>
        <ul className="relationship-neighbors">
          {edges.map(edge => <li key={edge.candidate.paperId}>
            <button type="button" className="relationship-node" data-kind={edge.kind} onClick={() => {
              document.getElementById(headingId(edge))?.focus();
            }}>
              <small>{labels[edge.kind]}</small>
              <strong>{edge.candidate.title}</strong>
              <span>{edge.candidate.version}</span>
            </button>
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
  const [selected, setSelected] = useState(defaultConnection);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [generationError, setGenerationError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const connection = connections.find(item => item.id === selected)?.id || '';

  useEffect(() => {
    const controller = new AbortController();
    let timer;
    async function load() {
      try {
        const result = await api(path, { signal: controller.signal });
        if (controller.signal.aborted) return;
        setData(result);
        setLoadError('');
        if (result.generating) timer = setTimeout(load, 1000);
      } catch (error) {
        if (!controller.signal.aborted) setLoadError(error.message);
      }
    }
    load();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [path, refresh]);

  async function generate(event) {
    event.preventDefault();
    setBusy(true);
    setGenerationError('');
    try {
      const snapshot = await api(path, { method: 'POST', json: { connectionId: connection, versionId: data.center.versionId } });
      setData({ center: snapshot.center, generating: false, snapshot });
    } catch (error) {
      if (error.code === 'relationships_generating' || error.code === 'reading_version_changed') setRefresh(value => value + 1);
      else setGenerationError(error.message);
    } finally {
      setBusy(false);
    }
  }

  const generating = busy || data?.generating;
  return <section className="panel paper-relationships" aria-busy={generating || undefined}>
    <h2>{labels.title}</h2>
    {loadError && <div className="actions">
      <p role="alert" className="error">{loadError}</p>
      <button type="button" onClick={() => setRefresh(value => value + 1)}>{labels.reload}</button>
    </div>}
    {generationError && <p role="alert" className="error">{generationError}</p>}
    {!data && !loadError && <p role="status">{labels.loading}</p>}
    {data && !data.center && <p className="muted">{labels.needsReading}</p>}
    {generating && <p role="status">{labels.generating}</p>}
    {data?.center && !data.snapshot && <form className="actions relationship-form" onSubmit={generate}>
      <p className="muted">{data.center.version}</p>
      <label>{labels.model}
        <select value={connection} onChange={event => setSelected(event.target.value)} disabled={generating}>
          <option value="">{labels.chooseModel}</option>
          {connections.map(item => <option value={item.id} key={item.id}>{item.label}{item.model && ' · ' + item.model}</option>)}
        </select>
      </label>
      <button className="primary" disabled={generating || !connection}>{labels.generate}</button>
    </form>}
    {data?.snapshot && <RelationshipResults snapshot={data.snapshot} labels={labels}/>}
  </section>;
}
