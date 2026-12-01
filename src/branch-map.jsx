import React, { useEffect, useRef, useState } from 'react';
import { Button } from '@animate-ui/react/primitives/buttons/button';
import { Handle, MarkerType, Position, ReactFlow } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import './branch-map.css';
import { matchesSnapshot, readerEvidenceHref } from '../server/evidence.js';
import { DemoFocus } from './demo-focus.jsx';
import { DisclosureTrigger } from './disclosure-trigger.jsx';
import { EvidenceLinks } from './evidence-card.jsx';
import { useLocale } from './locale.jsx';

function ModuleNode({ data }) {
  return <>
    <Handle type="target" position={Position.Left}/>
    <Button type="button" className="branch-module" aria-pressed={data.active} onClick={data.select}>{data.title}</Button>
    <Handle type="source" position={Position.Right}/>
  </>;
}

const nodeTypes = { module: ModuleNode };
const fitOptions = { padding: 0.12, maxZoom: 1.2, minZoom: 0.05 };

export default function BranchMap({ graph, active, onSelect, repo, loop, onReturn }) {
  const { t } = useLocale();
  const [expanded, setExpanded] = useState(false);
  const [flow, setFlow] = useState(null);
  const canvas = useRef(null);
  const stages = [...new Set(graph.nodes.map(node => node.stage))].sort((a, b) => a - b);
  const incoming = graph.edges.filter(edge => edge.to === active.id);
  const outgoing = graph.edges.filter(edge => edge.from === active.id);
  const neighbors = new Set([...incoming.map(edge => edge.from), ...outgoing.map(edge => edge.to)]);
  const nodes = stages.flatMap((stage, column) => {
    const lane = graph.nodes.filter(node => node.stage === stage);
    return lane.map((node, row) => ({
      id: node.id, type: 'module', position: { x: column * 300, y: (row - (lane.length - 1) / 2) * 120 },
      className: neighbors.has(node.id) ? 'branch-neighbor' : '',
      data: { title: node.title, active: node.id === active.id, select: () => onSelect(node.id) },
    }));
  });
  function annotation(edge) {
    if (!readerEvidenceHref(edge.evidence) || !matchesSnapshot(edge.evidence, repo)) return '';
    return ['shape', 'type'].filter(field => edge[field] && edge.evidence.quote?.includes(edge[field]))
      .map(field => t(field + 'Label') + ' · ' + edge[field]).join(' / ');
  }
  const edges = graph.edges.map((edge, i) => {
    const adjacent = edge.from === active.id || edge.to === active.id;
    const color = adjacent ? 'var(--accent)' : 'var(--line-strong)';
    return { id: String(i), source: edge.from, target: edge.to,
      label: annotation(edge), labelStyle: { fill: 'var(--text)' }, labelBgStyle: { fill: 'var(--surface)' },
      markerEnd: { type: MarkerType.ArrowClosed, color }, style: { stroke: color, strokeWidth: adjacent ? 3 : 1 } };
  });
  useEffect(() => {
    if (!flow) return;
    const observer = new ResizeObserver(() => flow.fitView(fitOptions));
    observer.observe(canvas.current);
    return () => observer.disconnect();
  }, [flow]);
  function pan(event) {
    if (!flow || !expanded) return;
    const offsets = { ArrowLeft: [48, 0], ArrowRight: [-48, 0], ArrowUp: [0, 48], ArrowDown: [0, -48] };
    const delta = offsets[event.key];
    if (!delta) return;
    event.preventDefault();
    const view = flow.getViewport();
    flow.setViewport({ ...view, x: view.x + delta[0], y: view.y + delta[1] });
  }
  return <DemoFocus expanded={expanded} onExpandedChange={setExpanded}>
    {expanded && <div className="actions branch-controls">
      <Button type="button" onClick={() => flow?.zoomIn()}>{t('zoomInGraph')}</Button>
      <Button type="button" onClick={() => flow?.zoomOut()}>{t('zoomOutGraph')}</Button>
      <Button type="button" onClick={() => flow?.fitView(fitOptions)}>{t('fitGraph')}</Button>
    </div>}
    <div className="branch-canvas" ref={canvas} role="region" aria-label={t('graphCanvas')} tabIndex={expanded ? 0 : -1} onKeyDown={pan}>
      <ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} onInit={setFlow} fitView fitViewOptions={fitOptions}
        minZoom={fitOptions.minZoom} nodesDraggable={false} nodesConnectable={false} elementsSelectable={false}
        nodesFocusable={false} edgesFocusable={false} panOnDrag={expanded} zoomOnPinch={expanded}
        zoomOnScroll={expanded} zoomOnDoubleClick={expanded} preventScrolling={expanded} zoomActivationKeyCode={null}
        panActivationKeyCode={null} autoPanOnNodeFocus={false}/>
    </div>
    <label className="branch-list">{t('graphModules')}
      <select value={active.id} onChange={event => onSelect(event.target.value)}>
        {nodes.map(node => <option key={node.id} value={node.id}>{node.data.title}</option>)}
      </select>
    </label>
    <div className="flow-neighbors">
      {[[incoming, 'from', 'upstream'], [outgoing, 'to', 'downstream']].map(([links, end, key]) => links.length > 0 &&
        <div key={key}><strong>{t(key)}</strong>{links.map((edge, index) => {
          const details = annotation(edge);
          return <div key={index} className="branch-link">
            {end === 'to' && edge.from === loop?.from && edge.to === loop.to
              ? <Button type="button" onClick={onReturn}>{t('nextIteration')} · {graph.nodes.find(node => node.id === edge.to).title}</Button>
              : <Button type="button" onClick={() => onSelect(edge[end])}>{graph.nodes.find(node => node.id === edge[end]).title}</Button>}
            {details && <details><DisclosureTrigger>{details}</DisclosureTrigger><EvidenceLinks items={[edge.evidence]}/></details>}
          </div>;
        })}</div>)}
    </div>
  </DemoFocus>;
}
