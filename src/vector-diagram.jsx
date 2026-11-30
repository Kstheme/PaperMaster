import React from 'react';
import { Coordinates, Mafs, MovablePoint, Vector } from 'mafs';
import 'mafs/core.css';
import { useLocale } from './locale.jsx';
import { formatReading } from './quantity-bars.jsx';

function snap(value, input) {
  const last = Math.floor((input.max - input.min) / input.step + 1e-10);
  const tick = Math.max(0, Math.min(last, Math.round((value - input.min) / input.step)));
  return Number((input.min + tick * input.step).toPrecision(14));
}

export default function VectorDiagram({ demo, result, onDrag, activeValues }) {
  const { t } = useLocale();
  const extent = [-demo.domain, demo.domain];
  const axes = { lines: Math.pow(10, Math.floor(Math.log10(demo.domain))) };
  const color = i => 'var(--chart-' + (i % 6 + 1) + ')';
  return <figure className="vector-diagram" aria-label={t('geometryAria')}>
    <Mafs height={300} viewBox={{ x: extent, y: extent }} pan={false} zoom={false}>
      <Coordinates.Cartesian xAxis={axes} yAxis={axes}/>
      {demo.marks.map((mark, i) => <Vector key={i} tip={result[mark.value]} color={color(i)}
        weight={activeValues.includes(mark.value) ? 4 : 2} svgLineProps={{ 'aria-label': mark.label || mark.value }}/>)}
      {demo.marks.map((mark, i) => mark.drag && <MovablePoint key={i} point={result[mark.value]} color={color(i)}
        onMove={point => onDrag(Object.fromEntries(mark.drag.map((id, axis) =>
          [id, snap(point[axis], demo.inputs.find(input => input.id === id))])))}/>)}
    </Mafs>
    <figcaption>{t(demo.marks.some(mark => mark.drag) ? 'dragPoints' : 'adjustGeometry')}</figcaption>
    <dl className="lab-results">{demo.marks.map((mark, i) => <div key={i} style={{ borderInlineStart: '3px solid ' + color(i) }}>
      <dt>{mark.label || mark.value}</dt><dd><output>{formatReading(result[mark.value])}</output></dd>
    </div>)}</dl>
  </figure>;
}
