import { DisclosureTrigger } from './disclosure-trigger.jsx';
import { Button } from '@animate-ui/react/primitives/buttons/button';
import { QuantityBars } from './quantity-bars.jsx';
import { SourceExcerpt } from './source-excerpt.jsx';
import { EvidenceCard, EvidenceLinks } from './evidence-card.jsx';
import { graphCodeEvidence, matchesSnapshot, numberedExcerpt, readerEvidenceHref } from '../server/evidence.js';
import React, { useEffect, useId, useRef, useState } from 'react';
import { BookOpen, Check, Pause, Play, RotateCcw } from 'lucide-react';
import { DemoSupplement } from './demo-supplement.jsx';
import { figureChapter, figureRecord } from '../server/reading-figures.js';
import { needsDemoSupplement, readChapterDemo } from '../server/chapter-demo.js';
import { api } from './api.js';
import { FormulaWorkbench } from './formula-lab.jsx';
import { Markdown } from './markdown.jsx';
import { ReadingCard } from './reading-card.jsx';
import { RepositoryWorkbench } from './repository-workbench.jsx';
import { useLocale } from './locale.jsx';

const BranchMap = React.lazy(() => import('./branch-map.jsx'));
const StepSource = React.lazy(() => import('./step-source.jsx'));

function hasBranches(edges) {
  return ['from', 'to'].some(end => {
    const neighbors = new Map();
    for (const edge of edges) {
      const other = edge[end === 'from' ? 'to' : 'from'];
      if (neighbors.has(edge[end]) && neighbors.get(edge[end]) !== other) return true;
      neighbors.set(edge[end], other);
    }
    return false;
  });
}

const working = job => ['queued', 'running'].includes(job.status);

export function ReadingFigure({ name, job, repo, supplements, onRetry, busy, onNote, onTool }) {
  const { t } = useLocale();
  const record = figureRecord(job, name);
  const generationKey = record?.reusedTable ?? name;
  const original = record?.status === 'ready' ? record.data : undefined;
  const graph = job.interaction.components.graph?.data ?? job.interaction.components.graphDetail?.data;
  const data = name.startsWith('formula') ? readChapterDemo(original, t, graph) : original;
  const source = record?.source ? <SourcePreview source={record.source} job={job}/> : null;
  const ask = () => onTool([data.title, data.latex, data.claim, record.source?.caption].filter(Boolean).join('\n'), { component: generationKey });
  const figureName = record?.question ?? t('figure.' + name);
  const linked = new URLSearchParams(window.location.search);
  const initialStep = linked.get('job') === job.id && linked.get('component') === name ? linked.get('step') : null;
  const section = figureChapter(job, name);
  const supplement = !data && supplements && (supplements.records?.[section + '/' + name] || needsDemoSupplement({ key: section }, name, repo, job));
  const evidence = name.startsWith('table') && source ? source
    : record?.evidence ? <><EvidenceLinks items={[record.evidence]}/>{source}</> : source;
  const readyView = data && (name.startsWith('graph')
    ? <AnimatedGraph key={job.id + name} graph={data} name={figureName} repo={repo} initialStep={initialStep}
      onTool={onTool && ((text, context) => onTool(text, { ...context, component: name }))} evidence={evidence}/>
    : name.startsWith('formula')
      ? <FormulaWorkbench key={job.id + name} demo={data} jobId={job.id} component={name}
        implementation={repo && <FormulaSource moduleId={data.module} graph={graph} repo={repo} paperId={job.references[0]?.id}/>}
        onNote={onNote} evidence={evidence} onAsk={onTool && ask}/>
      : <ExperimentTable table={data} name={figureName} evidence={evidence} onAsk={onTool && ask}/>);
  if (job.interaction.questionDemos) {
    return <QuestionDemo key={name} name={name} primary={record.primary || (linked.get('job') === job.id && linked.get('component') === name)} question={record.question} status={record.status}>
      {data ? readyView
        : record.status === 'deferred' ? <div>
          <p>{record.preparation}</p>
          <Button disabled={busy || working(job)} onClick={() => onRetry(generationKey)}>{t('generateLocalDemo')}</Button>
        </div>
        : record.status === 'unavailable' ? <div>
          <p>{record.error || t(record.missingEvidence === 'quote' ? 'questionQuoteMissing' : 'paperEvidenceMissing')}</p>
          {name.startsWith('table') && record.evidence && <Button disabled={busy || working(job)} onClick={() => onRetry(generationKey)}>{t('retryComponentNamed', { name: t('experimentCard') })}</Button>}
        </div>
        : record.status === 'failed' && !(working(job) && job.onlyComponent === generationKey) ? <ComponentState name={name} record={record} job={job} onRetry={() => onRetry(generationKey)} canRetry={!busy && !working(job)}/>
        : <p role="status">{working(job) ? t('preparingDemo', { preparation: record.preparation }) : t('componentMissing')}</p>}
      {!data && evidence && ['failed', 'unavailable'].includes(record.status) && <EvidenceCard>{evidence}</EvidenceCard>}
      {data && record.missingMaterial && <p>{record.missingMaterial}</p>}
    </QuestionDemo>;
  }
  return <div className="chapter-figure" data-reading-figure={name}>
    {supplement ? <>
      <h3>{typeof original?.title === 'string' ? original.title : figureName}</h3>
      {typeof original?.explanation === 'string' && <Markdown>{original.explanation}</Markdown>}
      {source && <EvidenceCard>{source}</EvidenceCard>}
      {record?.status === 'failed' && <ComponentState name={name} record={record} job={job} onRetry={onRetry} canRetry={!busy && !working(job)}/>}
      <DemoSupplement section={section} kind={name} repo={repo} supplements={supplements} onTool={onTool}/>
    </> : !data ? <ComponentState name={name} record={record} job={job} onRetry={onRetry} canRetry={!busy && !working(job)}/>
      : readyView}
    {!supplement && !data && source && <EvidenceCard>{source}</EvidenceCard>}
  </div>;
}

// Snapshot before React replaces a short preparation message with the complete workbench.
class QuestionDemo extends React.Component {
  container = React.createRef();

  getSnapshotBeforeUpdate(previous) {
    if (previous.status === this.props.status) return null;
    const slot = this.container.current;
    const next = slot.nextElementSibling;
    if (next && slot.getBoundingClientRect().bottom <= 0) return { next, top: next.getBoundingClientRect().top };
    return null;
  }

  componentDidUpdate(previous, state, anchor) {
    if (anchor?.next.isConnected) {
      window.scrollBy({ top: anchor.next.getBoundingClientRect().top - anchor.top, behavior: 'instant' });
    }
  }

  render() {
    const { name, primary, question, children } = this.props;
    return <details className="chapter-figure" data-reading-figure={name} ref={this.container} open={primary}>
      <DisclosureTrigger>{question}</DisclosureTrigger>
      {children}
    </details>;
  }
}

function FormulaSource({ moduleId, graph, repo, paperId }) {
  const { t } = useLocale();
  const node = moduleId && graph?.nodes?.find(item => item.id === moduleId);
  const source = node && graphCodeEvidence(node, repo).find(item => item.kind === 'code' && matchesSnapshot(item, repo));
  if (!source) return <p className="muted">{t('missingImplementation')}</p>;
  const { file, from: line } = source;
  return <div><a className="module-source" href={readerEvidenceHref(source)} target="_blank" rel="noreferrer">
    {node.title} · {file}{line ? ' L' + line : ''} · {repo.commit.slice(0, 7)}</a>
    {line && paperId && <PinnedExcerpt key={[repo.id, repo.commit, file, line].join(':')}
      paperId={paperId} repo={repo} file={file} line={line}/>}</div>;
}

function PinnedExcerpt({ paperId, repo, file, line }) {
  const [excerpt, setExcerpt] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    api(`papers/${paperId}/repo/${repo.id}`, { signal: controller.signal }).then(snapshot => {
      if (snapshot.repo.commit !== repo.commit || controller.signal.aborted) return;
      const saved = snapshot.files.find(item => item.name === file);
      if (!saved) return;
      const lines = numberedExcerpt(saved);
      if (!Object.hasOwn(lines, line)) return;
      setExcerpt(Object.entries(lines).filter(([n]) => Math.abs(Number(n) - line) <= 2)
        .map(([n, code]) => n + '  ' + code).join('\n'));
    }).catch(() => { /* The pinned link remains available when the local excerpt cannot be read. */ });
    return () => controller.abort();
  }, [paperId, repo.id, repo.commit, file, line]);
  return excerpt && <SourceExcerpt text={excerpt} activeLine={line}/>;
}

export function ReadingSources({ job }) {
  const { t } = useLocale();
  return job.interaction?.sources?.length > 0 && <details className="reading-sources">
    <DisclosureTrigger>{t('sourceCatalog')}</DisclosureTrigger>
    {job.interaction.sources.map(source => <SourcePreview key={source.id} source={source} job={job}/>)}
  </details>;
}

export function RepositoryReading({ block, repo, onTool, initialStep }) {
  const { t } = useLocale();
  const original = block.walkthrough ?? block.graph;
  const guide = original && { ...original, geometry: readChapterDemo(original.geometry, t) };
  const sources = (block.evidence || []).filter(item => matchesSnapshot(item, repo));
  return <section className="repo-reading-block" aria-label={block.title}>
    {guide?.nodes?.length ? <RepositoryWorkbench key={block.key} guide={guide} repo={repo} onTool={onTool} initialStep={initialStep}/>
      : <><h3>{block.title}</h3><Markdown>{block.markdown}</Markdown></>}
    <EvidenceCard label={t('implementationNotes')}>
      {guide?.nodes?.length > 0 && <Markdown>{block.markdown}</Markdown>}
      <EvidenceLinks items={sources} implementation/>
      {!!block.searched?.length && <details><DisclosureTrigger>{t('filesConsulted')}</DisclosureTrigger><ul>{block.searched.map(file => <li key={file}><code>{file}</code></li>)}</ul></details>}
    </EvidenceCard>
  </section>;
}

function ComponentState({ name, record, job, onRetry, canRetry }) {
  const { t } = useLocale();
  const figureName = record?.question ?? t('figure.' + name);
  const deep = job.mode === 'deep';
  const failed = record?.status === 'failed' && !(deep && working(job) && job.onlyComponent === name);
  return <div className="component-state">
    {(!deep || !failed) && <h3>{figureName}</h3>}
    {failed ? <>
      <p>{t('componentFailed')}</p>
      {record.error && <p>{record.error}</p>}
      <Button disabled={!canRetry} onClick={() => onRetry(name)}><RotateCcw size={15}/>{t('retryComponentNamed', { name: figureName })}</Button>
    </> : <p role="status" className="muted">{working(job) ? t('preparingComponent') : t('componentMissing')}</p>}
  </div>;
}

function AnimatedGraph({ graph, name, repo, onTool, repository = false, evidence, initialStep }) {
  const { t } = useLocale();
  const order = graph.teachingOrder ? graph.teachingOrder.map(id => graph.nodes.find(node => node.id === id))
    : [...graph.nodes].sort((a, b) => a.stage - b.stage);
  const loop = matchesSnapshot(graph.loop?.evidence, repo) && readerEvidenceHref(graph.loop.evidence) ? graph.loop : null;
  const [index, setIndex] = useState(() => Math.max(0, order.findIndex(node => node.id === initialStep)));
  const [iteration, setIteration] = useState(1);
  const [selections, setSelections] = useState({});
  const [playing, setPlaying] = useState(false);
  const current = order[index];
  const last = index === order.length - 1;
  const atReturn = current.id === loop?.from;
  useEffect(() => {
    if (!playing) return;
    if (last || atReturn) { setPlaying(false); return; }
    const timer = setTimeout(() => setIndex(index + 1), 2400);
    return () => clearTimeout(timer);
  }, [playing, index, last, atReturn]);
  function select(node) {
    setPlaying(false);
    setIndex(order.findIndex(item => item.id === node));
  }
  function nextIteration() {
    setIteration(n => n + 1);
    setIndex(order.findIndex(node => node.id === loop.to));
    setPlaying(true);
  }
  const sources = graphCodeEvidence(current, repo);
  const stepSources = sources.filter(item => matchesSnapshot(item, repo));
  const ranges = stepSources.filter(item => item.kind === 'code' && readerEvidenceHref(item));
  const codeSource = ranges[selections[current.id]] ?? ranges[0];
  const implementation = (repo || current.code || stepSources.length > 0) &&
    <EvidenceLinks items={stepSources} implementation={Boolean(repo || current.code)}/>;
  return <ReadingCard className="inline-flow explorer-card" label={t('architectureCard')} kicker={graph.title ? name : t('architectureCard')} title={graph.title || name}
    intro={graph.intro && <Markdown>{graph.intro}</Markdown>}
    actions={<>
      <div className="reading-card-toolbar flow-controls">
        <span>{t('teachingOrder')} · {order.map(node => node.title).join(' → ')}</span>
        <div className="actions">
          <Button type="button" onClick={() => {
            if (!playing && last) { setIndex(0); setIteration(1); }
            else if (!playing && atReturn) setIndex(index + 1);
            setPlaying(!playing);
          }}>{playing ? <Pause size={15}/> : <Play size={15}/>} {t(playing ? 'pauseDemo' : loop && last ? 'replayTeaching' : 'playFlow')}</Button>
          <Button type="button" disabled={index === 0} onClick={() => select(order[index - 1].id)}>{t('previousStep')}</Button>
          <Button type="button" disabled={last} onClick={() => select(order[index + 1].id)}>{t('nextStep')}</Button>
        </div>
        <span className="flow-progress" aria-live={playing ? 'off' : 'polite'}>{index + 1} / {order.length} · {current.title}</span>
      </div>
      {loop && <div className="flow-loop">
        <p>{t('iteration', { count: iteration })} · {t('returnCondition')} · {loop.condition}</p>
        <details onToggle={event => { if (event.currentTarget.open) setPlaying(false); }}>
          <DisclosureTrigger>{t('returnCondition')} · {order.find(node => node.id === loop.from).title} → {order.find(node => node.id === loop.to).title}</DisclosureTrigger>
          <EvidenceLinks items={[loop.evidence]}/></details>
      </div>}
      {graph.edges.filter(edge => edge.from === current.id && matchesSnapshot(edge.executionEvidence, repo) &&
        readerEvidenceHref(edge.executionEvidence)).map((edge, i) =>
        <details key={current.id + i} onToggle={event => { if (event.currentTarget.open) setPlaying(false); }}>
          <DisclosureTrigger>{t('executionOrder')} · {current.title} → {order.find(node => node.id === edge.to).title}</DisclosureTrigger>
          <EvidenceLinks items={[edge.executionEvidence]}/></details>)}
      {hasBranches(graph.edges) || loop ? <React.Suspense fallback={<p role="status">{t('preparingComponent')}</p>}>
        <BranchMap graph={graph} active={current} onSelect={select} repo={repo} loop={loop} onReturn={nextIteration}/>
      </React.Suspense> : <FlowMap graph={graph} active={current} onSelect={select} playing={playing} repository={repository}/>}
    </>}
    result={<div className="module-detail">
      <details className="module-description" open key={current.id}><DisclosureTrigger>{current.title}</DisclosureTrigger><Markdown>{current.why}</Markdown></details>
      <dl>{[[t('inputLabel'), current.input], [t('operationLabel'), current.operation], [t('outputLabel'), current.output]].map(([label, value]) =>
        <div key={label}><dt>{label}</dt><dd><Markdown>{value}</Markdown></dd></div>)}</dl>
    </div>}
    onEvidenceOpen={() => setPlaying(false)}
    evidence={<>
      {codeSource?.raw !== undefined ? <React.Suspense fallback={<p>{t('preparingComponent')}</p>}>
        <StepSource step={current} sources={ranges} selected={codeSource}
          onSelect={index => setSelections(values => ({ ...values, [current.id]: index }))}/>
        <EvidenceLinks items={stepSources.filter(item => item.kind === 'paper')}/>
      </React.Suspense> : implementation}
      {current.snippet && codeSource && codeSource === sources.find(item => item.kind === 'code') && <details key={current.id}><DisclosureTrigger>{t('viewSnippet')}</DisclosureTrigger><SourceExcerpt text={current.snippet} activeLine={codeSource?.from}/></details>}
      {evidence}
      {!implementation && !evidence && <p className="muted">{t('noStepEvidence')}</p>}
    </>}
    save={onTool ? <div className="actions"><Button type="button" onClick={() => onTool([current.title, current.operation].join('\n'),
      { repoId: repo?.id, file: codeSource?.file, from: codeSource?.from, to: codeSource?.to ?? codeSource?.from,
        repositoryStep: current.id })}>{t('askStep')}</Button></div>
      : <p className="muted">{t('cannotAskStep')}</p>}/>;
}

function FlowMap({ graph, active, onSelect, playing, repository }) {
  const { t } = useLocale();
  const arrow = useId();
  const frame = useRef(null);
  const stages = [...new Set(graph.nodes.map(node => node.stage))].sort((a, b) => a - b);
  const lanes = stages.map(stage => graph.nodes.filter(node => node.stage === stage));
  const width = lanes.length * 178 + 16;
  const height = Math.max(...lanes.map(lane => lane.length)) * 84 + 24;
  const positions = new Map(lanes.flatMap((lane, col) => lane.map((node, row) =>
    [node.id, { x: col * 178 + 16, y: (height - lane.length * 84) / 2 + row * 84 + 12 }])));
  const incoming = graph.edges.filter(edge => edge.to === active?.id);
  const outgoing = graph.edges.filter(edge => edge.from === active?.id);
  const activeX = positions.get(active.id).x;
  useEffect(() => {
    const region = frame.current;
    if (activeX < region.scrollLeft || activeX + 138 > region.scrollLeft + region.clientWidth) {
      region.scrollLeft = activeX - 12;
    }
  }, [activeX]);
  return <>
    <div className="flow-frame" ref={frame} tabIndex={0} role="region" aria-label={repository ? t('repoFlowAria') : t('paperFlowAria')}>
      <div className="flow-canvas" style={{ width, height }}>
        <svg width={width} height={height} aria-hidden="true">
          <defs><marker id={arrow} markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto">
            <path d="M0 0 L7 3.5 L0 7 Z" fill="context-stroke"/>
          </marker></defs>
          {graph.edges.map((edge, index) => {
            const a = positions.get(edge.from), b = positions.get(edge.to);
            const live = edge.from === active?.id || edge.to === active?.id;
            let path;
            if (a.x === b.x) {
              const sign = Math.sign(b.y - a.y);
              path = `M${a.x + 69} ${a.y + (sign > 0 ? 54 : 0)} V${b.y + (sign > 0 ? 0 : 54)}`;
            } else {
              const leftToRight = b.x > a.x;
              const start = a.x + (leftToRight ? 138 : 0);
              const end = b.x + (leftToRight ? 0 : 138);
              const midpoint = (start + end) / 2;
              path = `M${start} ${a.y + 27} C${midpoint} ${a.y + 27} ${midpoint} ${b.y + 27} ${end} ${b.y + 27}`;
            }
            return <g key={index}><path d={path} fill="none" stroke={live ? 'var(--accent)' : 'var(--line-strong)'} strokeWidth={live ? 2.5 : 1.4}
              markerEnd={`url(#${arrow})`}><title>{edge.label}</title></path>
              {playing && edge.from === active?.id && <path className="animated-flow-edge" d={path} pathLength="100" fill="none"
                stroke="var(--signal)" strokeWidth="3.5" strokeDasharray="11 89"/>}</g>;
          })}
        </svg>
        {graph.nodes.map(node => {
          const point = positions.get(node.id);
          return <Button key={node.id} title={node.title} className="flow-node" aria-pressed={node.id === active?.id}
            style={{ left: point.x, top: point.y }} onClick={() => onSelect(node.id)}>{node.id === active.id && <Check size={14} aria-hidden="true"/>}<span>{node.title}</span></Button>;
        })}
      </div>
    </div>
    <div className="flow-neighbors" aria-label={t('neighborModules')}>
      {[[incoming, repository ? t('previousRepoStep') : t('upstream'), 'from'], [outgoing, repository ? t('nextRepoStep') : t('downstream'), 'to']].map(([edges, label, field]) => edges.length > 0 &&
        <div className="actions" key={label}><span>{label}</span>{edges.map((edge, index) => <Button key={index}
          onClick={() => onSelect(edge[field])}>{graph.nodes.find(node => node.id === edge[field]).title}
          {edge.label && <small>{edge.label}</small>}</Button>)}</div>)}
    </div>
  </>;
}

function ExperimentTable({ table, name, evidence, onAsk }) {
  const { t } = useLocale();
  const [dataset, setDataset] = useState('');
  const [metric, setMetric] = useState(0);
  const [sort, setSort] = useState('original');
  const [comparison, setComparison] = useState([]);
  const datasets = [...new Set(table.rows.map(row => row.dataset))];
  const indexed = table.rows.map((row, index) => ({ ...row, index }));
  const rows = indexed.filter(row => !dataset || row.dataset === dataset);
  const sortable = Boolean(dataset) || datasets.length === 1;
  if (sortable && sort !== 'original') rows.sort((a, b) => {
    const av = a.values[metric], bv = b.values[metric];
    if (av === null) return bv === null ? 0 : 1;
    if (bv === null) return -1;
    return (sort === 'asc' ? 1 : -1) * (av - bv);
  });
  const column = table.columns[metric] || table.columns[0];
  const chosen = comparison.map(index => indexed[index]).filter(row => rows.includes(row));
  const difference = chosen.length === 2 && chosen[0].dataset === chosen[1].dataset &&
    chosen.every(row => row.values[metric] !== null)
    ? Number((chosen[1].values[metric] - chosen[0].values[metric]).toFixed(8)) : null;
  const blank = value => value ?? t('unconfirmed');
  return <ReadingCard className="experiment-table explorer-card" label={t('experimentCard')} kicker={t('reportedResults', { name })} title={table.title}
    intro={<Markdown>{table.claim}</Markdown>}
    actions={<>
      <div className="actions experiment-controls">
        <label>{t('datasetOrTask')}<select value={dataset} onChange={event => { setDataset(event.target.value); setComparison([]); }}>
          <option value="">{t('allDatasets')}</option>{datasets.map(item => <option key={item}>{item}</option>)}</select></label>
        <label>{t('compareMetric')}<select value={metric} onChange={event => setMetric(Number(event.target.value))}>
          {table.columns.map((item, index) => <option key={item.id} value={index}>{item.label}</option>)}</select></label>
        <label>{t('sortLabel')}<select value={sortable ? sort : 'original'} disabled={!sortable}
          title={sortable ? undefined : t('sortNeedsDataset')} onChange={event => setSort(event.target.value)}>
          <option value="original">{t('paperOrder')}</option><option value="desc">{t('sortDesc')}</option><option value="asc">{t('sortAsc')}</option></select></label>
      </div>
      {!sortable && <p className="muted">{t('sortNeedsDataset')}</p>}
    </>}
    result={<>
      <div className="markdown-table experiment-scroll" tabIndex={0} role="region" aria-label={table.title}>
        <table><thead><tr><th scope="col">{t('comparison')}</th><th scope="col">{t('methodColumn')}</th><th scope="col">{t('datasetColumn')}</th><th scope="col">{t('experimentCondition')}</th>
          {table.columns.map((item, index) => <th scope="col" key={item.id} data-metric={index === metric}
            aria-sort={index === metric && sortable && sort !== 'original' ? (sort === 'asc' ? 'ascending' : 'descending') : undefined}>{item.label}{item.unit && ' (' + item.unit + ')'}</th>)}</tr></thead>
          <tbody>{rows.map(row => <tr key={row.index} data-selected={comparison.includes(row.index)}>
            <td><input type="checkbox" aria-label={t('compareRow', { method: row.method, dataset: row.dataset, condition: row.condition ? ' ' + row.condition : '' })}
              checked={comparison.includes(row.index)} onChange={event => setComparison(current => event.target.checked
                ? [...current.slice(-1), row.index] : current.filter(index => index !== row.index))}/></td>
            <th scope="row">{row.method}</th><td>{row.dataset}</td><td>{row.condition || '—'}</td>
            {row.values.map((item, index) => <td key={index} data-metric={index === metric}>{blank(item)}</td>)}</tr>)}</tbody>
        </table>
      </div>
      {chosen.length === 2 && <div className="experiment-compare" role="status">
        {chosen.map(row => <div key={row.index}><strong>{row.method}</strong><span>{row.dataset}{row.condition && ' · ' + row.condition}</span>
          <b>{column.label} · {blank(row.values[metric])}{row.values[metric] != null && column.unit && ' ' + column.unit}</b></div>)}
        {difference !== null && <QuantityBars label={column.label} rows={chosen.map(row => ({
          id: String(row.index), name: row.method, value: row.values[metric],
        }))}/>}
        {difference !== null && <p>{t('metricDifference', { label: column.label, value: difference, unit: column.unit ? ' ' + column.unit : '' })}</p>}
        {difference === null && <p>{t('differenceNeedsData')}</p>}
      </div>}
      <details><DisclosureTrigger>{t('comparisonLimits')}</DisclosureTrigger><Markdown>{table.limitation}</Markdown></details>
      {table.omitted > 0 && <p className="muted">{t('omittedValues', { count: table.omitted })}</p>}
    </>}
    evidence={evidence || <p className="muted">{t('noComparisonEvidence')}</p>}
    save={onAsk ? <div className="actions"><Button type="button" className="figure-question" onClick={onAsk}>{t('askFigure')}</Button></div>
      : <p className="muted">{t('cannotAskComparison')}</p>}/>;
}

function SourcePreview({ source, job }) {
  const { t } = useLocale();
  const jobId = job.id;
  const ref = job.references[0];
  const [open, setOpen] = useState(false);
  const [state, setState] = useState({});
  useEffect(() => {
    if (!open || source.image === false) return;
    const controller = new AbortController();
    let url;
    setState({});
    api(`jobs/${jobId}/asset/${source.id}`, { blob: true, signal: controller.signal }).then(blob => {
      if (!controller.signal.aborted) { url = URL.createObjectURL(blob); setState({ url }); }
    }).catch(() => { if (!controller.signal.aborted) setState({ failed: true }); });
    return () => { controller.abort(); if (url) URL.revokeObjectURL(url); };
  }, [open, source.id, source.image, jobId]);
  return <details className="source-preview" onToggle={event => setOpen(event.currentTarget.open)}>
    <DisclosureTrigger><BookOpen size={15}/>{t('sourceOriginal', { kind: source.type === 'table' ? t('sourceTable') : t('sourceFigure'), number: source.number, page: source.page })}</DisclosureTrigger>
    {open && <div>
      <EvidenceLinks items={[{ kind: 'paper', paperId: ref.id, versionId: ref.versionId, page: source.page, title: source.caption }]}/>
      {state.url ? <img src={state.url} alt={source.caption}/> : source.image !== false && <p role="status" className="muted">{t(state.failed ? 'figureUnavailable' : 'loadingLocalFigure')}</p>}
    </div>}
  </details>;
}
