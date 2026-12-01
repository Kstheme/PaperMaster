import React from 'react';

export function formatReading(value) {
  if (Array.isArray(value)) return '[' + value.map(formatReading).join(', ') + ']';
  if (value !== 0 && Math.abs(value) < 0.0001) return value.toExponential(3);
  return Number(value.toFixed(4)).toString();
}

// All rows must have comparable units. Positions share one scale and zero.
export function QuantityBars({ rows, activeValues = [], label }) {
  if (!rows.length) return null;
  const signed = rows.some(row => row.value < 0);
  const scale = Math.max(...rows.map(row => Math.abs(row.value))) || 1;
  return <ul className="lab-bars" data-signed={signed} aria-label={label}>
    {rows.map(({ id, name, value }, index) => {
      const width = Math.abs(value) / scale * (signed ? 50 : 100);
      const left = signed ? Math.min(50, 50 + value / scale * 50) + '%' : undefined;
      return <li key={id + ':' + index} data-selected={activeValues.includes(id)}>
        <span>{name}</span><span className="bar-track" aria-hidden="true"><i style={{
          width: width + '%', left, background: 'var(--chart-' + (1 + index % 6) + ')',
        }}/></span><output>{formatReading(value)}</output>
      </li>;
    })}
  </ul>;
}
