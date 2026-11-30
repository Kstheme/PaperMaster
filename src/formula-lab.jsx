import { DisclosureTrigger } from './disclosure-trigger.jsx';
import { Button } from '@animate-ui/react/primitives/buttons/button';
import { QuantityBars, formatReading } from './quantity-bars.jsx';
import React, { useId, useMemo, useRef, useState } from 'react';
import { Archive, RotateCcw } from 'lucide-react';
import { calculateDemo, initialDemoValues, solveDemo, substituteDemoExpression } from '../server/interaction-math.js';
import { DemoFocus } from './demo-focus.jsx';
import { api } from './api.js';
import { Markdown } from './markdown.jsx';
import { ReadingCard } from './reading-card.jsx';
import { useLocale } from './locale.jsx';

const VectorDiagram = React.lazy(() => import('./vector-diagram.jsx'));

const palette = Array.from({ length: 6 }, (_, i) => 'var(--chart-' + (i + 1) + ')');

const ConstructionBoard = React.lazy(() => import('./construction-board.jsx'));

export function Construction(props) {
  return <React.Suspense fallback={null}><ConstructionBoard {...props}/></React.Suspense>;
}

// Guided readers can own this hook above their demo/dialogue switch and read the
// same step, scenario, inputs and computed readings when an answer is submitted.
export function useFormulaSession(demo) {
  const [expanded, onExpandedChange] = useState(false);
  const [values, onValuesChange] = useState(() => initialDemoValues(demo));
  const [step, onStepChange] = useState(demo.steps[0].id);
  const [scenario, onScenarioChange] = useState(null);
  const calculation = useMemo(() => calculateDemo(demo, values), [demo, values]);
  return { expanded, onExpandedChange, values, onValuesChange, step, onStepChange, scenario, onScenarioChange, ...calculation };
}

export function FormulaWorkbench({ demo, ...props }) {
  const session = useFormulaSession(demo);
  return <FormulaWorkbenchView demo={demo} session={session} {...props}/>;
}

export function FormulaWorkbenchView({ demo, session, ...props }) {
  return <DemoFocus expanded={session.expanded} onExpandedChange={session.onExpandedChange}>
    <FormulaLab demo={demo} {...session} {...props}/>
  </DemoFocus>;
}

export function FormulaLab({ demo, jobId, component, onNote, evidence, implementation, onAsk, values: controlledValues, onValuesChange,
  expanded, step, onStepChange, scenario, onScenarioChange, readings, problem: calculationProblem }) {
  const { t } = useLocale();
  const [localValues, setLocalValues] = useState(() => initialDemoValues(demo));
  const values = controlledValues ?? localValues;
  function setValues(next) {
    if (controlledValues === undefined) setLocalValues(next);
    onValuesChange?.(next);
  }
  const [localStep, setLocalStep] = useState(demo.steps[0].id);
  const [localScenario, setLocalScenario] = useState(null);
  const selected = step ?? localStep;
  const selectedScenario = onScenarioChange ? scenario : localScenario;
  const setScenario = onScenarioChange ?? setLocalScenario;
  const [observe, setObserve] = useState(false);
  const [observation, setObservation] = useState('');
  const [save, setSave] = useState({});
  const { readings: result, problem } = readings || calculationProblem
    ? { readings, problem: calculationProblem } : calculateDemo(demo, values);

  const scenarios = demo.scenarios || [];
  function setInput(id, value) {
    setScenario(null);
    setValues({ ...values, [id]: value });
  }
  async function submit(event) {
    event.preventDefault();
    setSave({ busy: true });
    try {
      await api(`jobs/${jobId}/observation`, { method: 'POST', json: { component, values, observation: observation.trim() } });
      setObservation('');
      setObserve(false);
      setSave({ message: t('addedToNote') });
      onNote();
    } catch (error) { setSave({ error: error.message }); }
  }
  return <ReadingCard className="formula-lab engineering-card" label={t('formulaCard')} kicker={t('teachingDemo')} title={demo.title}
    intro={<><Markdown>{demo.objective}</Markdown>{demo.prediction && <p className="prediction">{demo.prediction}</p>}</>}
    actions={<>
      <div className="lab-scenarios">
        <div className="reading-card-toolbar">
          {scenarios.length > 0 && <div className="actions" aria-label={t('tryScenarios')}>{scenarios.map((item, index) => <Button key={index} type="button"
            aria-pressed={selectedScenario === index} onClick={() => { setScenario(index); setValues({ ...initialDemoValues(demo), ...item.values }); }}>
            {item.label}</Button>)}</div>}
          <Button type="button" onClick={() => { setValues(initialDemoValues(demo)); setSave({}); setScenario(null); }}><RotateCcw size={15}/>{t('resetValues')}</Button>
        </div>
        {selectedScenario !== null && <p role="status">{scenarios[selectedScenario]?.observe}</p>}
      </div>
      <div className="lab-stage">
        <div className="lab-visual">
          {demo.construction && <Construction demo={demo} result={result} problem={problem} onDrag={delta => {
            setScenario(null); setValues({ ...values, ...delta });
          }}/>}
          {demo.marks.length > 0 && <Geometry demo={demo} result={result} activeValues={[selected]} onDrag={delta => {
            setScenario(null); setValues({ ...values, ...delta });
          }}/>}
          {result && <MiniCharts demo={demo} values={values} result={result} selected={selected}/>}
        </div>
        <div className="lab-inputs">
          {demo.inputs.map(input => <div className="lab-input" key={input.id}>
            <NumericInput input={input} value={values[input.id]} onChange={value => setInput(input.id, value)}/>
            <input aria-label={t('adjustInput', { label: input.label })} type="range" min={input.min} max={input.max} step={input.step}
              value={values[input.id] ?? input.value} onChange={event => setInput(input.id, event.target.valueAsNumber)}/>
          </div>)}
        </div>
      </div>
    </>}
    resultLabel={t('computedResult')}
    result={<>
      {problem && !demo.construction && <p role="status" className="error">{problem}</p>}
      {result && <dl className="lab-results">{demo.outputs.filter(id => Object.hasOwn(result, id)).map(id => <div key={id} data-selected={selected === id}>
        <dt>{demo.steps.find(item => item.id === id)?.label || id}</dt><dd><output>{formatReading(result[id])}</output></dd>
      </div>)}</dl>}
      <details open={expanded || undefined}><DisclosureTrigger>{t('formulaSymbols')}</DisclosureTrigger>
        <Markdown>{'$$\n' + demo.latex.replace(/^\$+|\$+$/g, '') + '\n$$'}</Markdown>
        <dl className="lab-results">{demo.inputs.map(item => <div key={item.id}><dt>{item.label}</dt><dd>{item.id}</dd></div>)}</dl>
      </details>
      {result && <dl className="lab-substitutions">{demo.steps.filter(step => Object.hasOwn(result, step.id)).map(step => <div key={step.id} data-selected={selected === step.id}>
        <dt><Button type="button" aria-pressed={selected === step.id} onClick={() => (onStepChange ?? setLocalStep)(step.id)}>
          {step.label || step.id}</Button></dt>
        <dd>{step.id} = {substituteDemoExpression(step.expr, result, formatReading)} = <output>{formatReading(result[step.id])}</output></dd>
      </div>)}</dl>}
      {demo.explanation && <details><DisclosureTrigger>{t('outputChange')}</DisclosureTrigger><Markdown>{demo.explanation}</Markdown></details>}
    </>}
    showEvidenceInline={expanded}
    evidence={expanded && implementation ? <>{implementation}{evidence}</> : evidence || (jobId ? <p className="muted">{t('noDemoEvidence')}</p> : null)}
    save={jobId && <>
      <div className="actions lab-note">
        <Button type="button" disabled={!result || Boolean(problem) || save.busy} onClick={() => { setObserve(value => !value); setSave({}); }}><Archive size={15}/>{t('recordTrial')}</Button>
        {onAsk && <Button type="button" onClick={onAsk}>{t('askFigure')}</Button>}
        {save.message && <p role="status">{save.message}</p>}
      </div>
      {observe && <form className="settings-form" onSubmit={submit}>
        <label>{t('yourObservation')}<textarea rows="2" maxLength={2500} value={observation} onChange={event => setObservation(event.target.value)}/></label>
        <div><Button className="primary" disabled={!result || Boolean(problem) || save.busy}>{t('saveToMainNote')}</Button></div>
        {save.error && <p className="error" role="alert">{save.error}</p>}
      </form>}
    </>}/>;
}

function NumericInput({ input, value, onChange }) {
  const { t } = useLocale();
  const hint = useId();
  const [draft, setDraft] = useState(null);
  return <><label>{input.label}<input type="number" aria-label={input.label}
    min={input.min} max={input.max} step={input.step} required value={draft ?? value}
    onChange={event => {
      const field = event.currentTarget;
      if (field.validity.valid) {
        setDraft(null);
        onChange(field.valueAsNumber);
      } else setDraft(field.value);
    }}
    aria-invalid={draft !== null} aria-describedby={draft !== null ? hint : undefined}
    onBlur={() => setDraft(null)}/></label>
    {draft !== null && <small className="error" id={hint}>{t('validDemoInput', input)}</small>}
  </>;
}

export function Geometry({ demo, result, onDrag, activeValues = [] }) {
  const cartesianVectors = demo.marks.length > 0 && demo.marks.every(mark => {
    if (mark.type !== 'vector' || mark.angleInput) return false;
    if (!mark.drag) return true;
    const [x, y] = mark.drag;
    const expr = demo.steps.find(step => step.id === mark.value)?.expr;
    return x !== y && Array.isArray(expr) && ((expr.length === 3 && expr[0] === 'vec' && expr[1] === x && expr[2] === y)
      || (expr.length === 2 && expr[0] === x && expr[1] === y));
  });
  if (cartesianVectors) return result && <React.Suspense fallback={null}>
    <VectorDiagram {...{ demo, result, onDrag, activeValues }}/>
  </React.Suspense>;
  return <GeometryMarks {...{ demo, result, onDrag, activeValues }}/>;
}

function GeometryMarks({ demo, result, onDrag, activeValues }) {
  const { t } = useLocale();
  const svg = useRef(null);
  const dragging = useRef(null);
  const extent = demo.domain;
  const range = 124;
  const origin = 146;
  const x = v => origin + range * v / extent;
  const y = v => origin - range * v / extent;
  function move(event) {
    if (!dragging.current || !svg.current?.getScreenCTM()) return;
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(svg.current.getScreenCTM().inverse());
    const mark = dragging.current;
    const coordinate = (id, value) => {
      const input = demo.inputs.find(item => item.id === id);
      const rounded = Number((input.min + Math.round((value - input.min) / input.step) * input.step).toPrecision(10));
      return Math.min(input.max, Math.max(input.min, rounded));
    };
    if (mark.angleInput) {
      const degrees = Math.atan2(origin - point.y, point.x - origin) * 180 / Math.PI;
      const previous = result?.[mark.angleInput];
      const unwrapped = degrees + 360 * Math.round((previous - degrees) / 360);
      const input = demo.inputs.find(item => item.id === mark.angleInput);
      const angle = unwrapped < input.min && unwrapped + 360 <= input.max ? unwrapped + 360
        : unwrapped > input.max && unwrapped - 360 >= input.min ? unwrapped - 360 : unwrapped;
      onDrag({ [mark.angleInput]: coordinate(mark.angleInput, angle) });
      return;
    }
    const [xId, yId] = mark.drag;
    onDrag({ [xId]: coordinate(xId, (point.x - origin) * extent / range),
      [yId]: coordinate(yId, (origin - point.y) * extent / range) });
  }
  return <figure className="geometry">
    <svg ref={svg} viewBox="0 0 292 292" role="img" aria-label={t('geometryAria')}
      onPointerMove={move} onLostPointerCapture={() => { dragging.current = null; }} onPointerUp={() => { dragging.current = null; }} onPointerCancel={() => { dragging.current = null; }}>
      <rect width="292" height="292" fill="var(--inset)"/>
      {[-1, -.75, -.5, -.25, 0, .25, .5, .75, 1].map(t => <g key={t} stroke={t === 0 ? 'var(--line-strong)' : 'var(--diagram-grid)'}>
        <path d={`M 22 ${y(t * extent)} H 270 M ${x(t * extent)} 22 V 270`}/></g>)}
      <g fill="var(--muted)" fontSize="10">
        <text x="24" y="285">{-extent}</text><text x="257" y="285">{extent}</text>
        <text x="3" y="22">{extent}</text><text x="3" y="270">{-extent}</text>
      </g>
      {result && demo.marks.map((mark, index) => {
        const point = result[mark.value];
        const active = activeValues.includes(mark.value);
        const color = active ? 'var(--signal)' : palette[index % palette.length];
        const draggable = mark.drag || mark.angleInput;
        if (!Array.isArray(point)) return null;
        if (mark.type === 'rectangle') {
          const [left, bottom, right, top] = point;
          if (right < left || top < bottom) return null;
          return <rect key={index} x={x(left)} y={y(top)} width={x(right) - x(left)} height={y(bottom) - y(top)}
            stroke={color} strokeWidth={active ? 4 : 2} fill={color} fillOpacity=".12"><title>{mark.label}</title></rect>;
        }
        const [px, py] = point;
        let segment = null;
        if (mark.type === 'vector') segment = [0, 0];
        if (mark.type === 'segment') segment = result[mark.to];
        return <g key={index} fill={color}>
          <title>{mark.label}</title>
          {segment && <line x1={x(segment[0])} y1={y(segment[1])} x2={x(px)} y2={y(py)} stroke={color} strokeWidth={active ? 4 : 2.2}/>}
          {mark.type !== 'segment' && <circle cx={x(px)} cy={y(py)} r={draggable ? 6 : 4} stroke="var(--inset)" strokeWidth="1.6"/>}
          {mark.label && mark.type !== 'segment' && <text x={x(px) + 8} y={y(py) - 7} fontSize="11">{mark.label}</text>}
          {draggable && <circle className="geometry-handle" cx={x(px)} cy={y(py)} r="14" fill="transparent" onPointerDown={event => {
            event.preventDefault();
            dragging.current = mark;
            svg.current.setPointerCapture(event.pointerId);
          }}/>}
        </g>;
      })}
    </svg>
    <figcaption>{demo.marks.some(mark => mark.drag || mark.angleInput) ? t('dragPoints') : t('adjustGeometry')}</figcaption>
    <ul className="plot-legend">{demo.marks.filter(mark => mark.label).map(mark => <li key={mark.type + mark.value + mark.label}>{mark.label}</li>)}</ul>
  </figure>;
}

function MiniCharts({ demo, values, result, selected }) {
  const { t } = useLocale();
  const bars = demo.bars.flatMap(id => {
    const value = result[id];
    const name = demo.steps.find(item => item.id === id)?.label || id;
    return Array.isArray(value) ? value.map((item, index) => ({ id, name: name + ' ' + (index + 1), value: item }))
      : [{ id, name, value }];
  }).filter(item => Number.isFinite(item.value));
  const input = demo.inputs.find(item => item.id === demo.curve?.input);
  const curve = useMemo(() => {
    if (!input) return null;
    const sweep = Array.from({ length: 65 }, (_, index) => {
      try { return solveDemo(demo, { ...values, [input.id]: input.min + (input.max - input.min) * index / 64 })[demo.curve.output]; }
      catch { return null; }
    });
    const valid = sweep.filter(Number.isFinite);
    if (!valid.length) return null;
    const min = Math.min(...valid);
    const span = Math.max(Math.max(...valid) - min, .001);
    const ordinate = value => 108 - (value - min) / span * 90;
    const path = sweep.map((value, i) => Number.isFinite(value)
      ? (Number.isFinite(sweep[i - 1]) ? 'L' : 'M') + (12 + i * 4) + ' ' + ordinate(value) : '').join(' ');
    return { path, ordinate };
  }, [demo, input, values]);
  const marker = curve && { x: 12 + 256 * (values[input.id] - input.min) / (input.max - input.min),
    y: curve.ordinate(result[demo.curve.output]) };
  return <>
    <QuantityBars rows={bars} selected={selected} label={t('computedResult')}/>
    {curve && <svg className="lab-curve" viewBox="0 0 280 120" role="img" aria-label={t('outputCurve', { label: input.label })}>
      <path d="M12 12 V108 H268" stroke="var(--line-strong)" fill="none"/>
      <path d={curve.path} stroke="var(--chart-1)" strokeWidth={selected === demo.curve.output ? 3 : 2} fill="none"/>
      {Number.isFinite(marker?.y) && <circle cx={marker.x} cy={marker.y} r="4" fill="var(--chart-2)"/>}
    </svg>}
  </>;
}
