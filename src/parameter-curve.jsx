import React from 'react';
import { Coordinates, Mafs, Point, Polyline } from 'mafs';
import 'mafs/core.css';
import { solveDemo } from '../server/interaction-math.js';
import { formatReading } from './quantity-bars.jsx';
import { useLocale } from './locale.jsx';

function sampleCurve(demo, input, values) {
  const segments = [];
  let segment;
  const xs = new Set([values[input.id], input.max]);
  for (let i = 0; i < 128; i++) xs.add(input.min + (input.max - input.min) * (i / 128));
  for (const x of [...xs].sort((a, b) => a - b)) {
    try {
      const y = solveDemo(demo, { ...values, [input.id]: x })[demo.curve.output];
      if (!segment) {
        segment = [];
        segments.push(segment);
      }
      segment.push([x, y]);
    } catch {
      // A domain error splits the line and keeps the remaining samples visible.
      segment = undefined;
    }
  }
  return segments;
}

export default function ParameterCurve({ demo, values, result, activeValues, onSelect }) {
  const { t } = useLocale();
  const input = demo.inputs.find(item => item.id === demo.curve.input);
  const output = demo.curve.output;
  const hasReading = Number.isFinite(result?.[output]);
  const segments = React.useMemo(() => sampleCurve(demo, input, values), [demo, input, values]);
  const ys = segments.flat().map(point => point[1]);
  const low = ys.length ? Math.min(...ys) : -1;
  const high = ys.length ? Math.max(...ys) : 1;
  const xSpan = input.max - input.min;
  // Mafs rounds its pixel scale. Use scaled axes for extreme magnitudes and
  // leave enough range around a near-constant response to keep ticks distinct.
  const ySpan = Math.max(high - low, Math.abs(low) * 1e-8) || 1;
  const yUnit = ySpan > 1e5 || ySpan < 1e-5 ? ySpan : 1;
  const xUnit = xSpan < 1e-5 ? xSpan : 1;
  const xOffset = xUnit === 1 ? 0 : input.min;
  const xPlot = x => (x - xOffset) / xUnit;
  const yPlot = y => y / yUnit;
  const caption = t('outputCurve', { label: input.label });
  function select([coordinate]) {
    const x = coordinate * xUnit + xOffset;
    const last = Math.floor((input.max - input.min) / input.step + 1e-10);
    const tick = Math.max(0, Math.min(last, Math.round((x - input.min) / input.step)));
    const snapped = Number((input.min + tick * input.step).toPrecision(15));
    onSelect(input.id, Math.max(input.min, Math.min(input.max, snapped)));
  }
  return <figure className="lab-curve" aria-label={caption}>
    <Mafs height={200} pan={false} zoom={false} preserveAspectRatio={false} onClick={select}
      viewBox={{ x: [xPlot(input.min) - .03 * xSpan / xUnit, xPlot(input.max) + .03 * xSpan / xUnit],
        y: [yPlot(low) - .1 * yPlot(ySpan), yPlot(high) + .1 * yPlot(ySpan)], padding: 0 }}>
      <Coordinates.Cartesian xAxis={{ lines: xSpan / xUnit / 4, labels: x => formatReading(x * xUnit + xOffset) }}
        yAxis={{ lines: yPlot(ySpan) / 4, labels: y => formatReading(y * yUnit) }}/>
      {segments.map(points => <Polyline key={points[0][0]} points={points.map(([x, y]) => [xPlot(x), yPlot(y)])} color="var(--chart-1)" weight={activeValues.includes(output) ? 3 : 2}/>)}
      {hasReading && <Point x={xPlot(values[input.id])} y={yPlot(result[output])} color="var(--chart-2)"/>}
    </Mafs>
    <figcaption>{caption}{hasReading && <> · {input.id} = {formatReading(values[input.id])}, {output} = <output>{formatReading(result[output])}</output></>}</figcaption>
  </figure>;
}
