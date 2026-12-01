import { DisclosureTrigger } from './disclosure-trigger.jsx';
import { Button } from '@animate-ui/react/primitives/buttons/button';
import { formatReading } from './quantity-bars.jsx';
import React, { useState } from 'react';
import * as Tabs from '@animate-ui/react/primitives/radix-ui/tabs';
import { ArrowUpRight, GitCommitHorizontal } from 'lucide-react';
import { Construction, FormulaLab, Geometry } from './formula-lab.jsx';
import { calculateDemo } from '../server/interaction-math.js';
import { matchesSnapshot, readerEvidenceHref } from '../server/evidence.js';
import { EvidenceLinks } from './evidence-card.jsx';
import { Markdown } from './markdown.jsx';
import { ReadingCard } from './reading-card.jsx';
import { DemoFocus } from './demo-focus.jsx';
import { TransitionPanel } from './transition-panel.jsx';
import { useLocale } from './locale.jsx';

const StepSource = React.lazy(() => import('./step-source.jsx'));

export function RepositoryWorkbench({ guide, repo, onTool, initialStep, exploration, onExplorationChange }) {
  const { t } = useLocale();
  const [expanded, setExpanded] = useState(false);
  const demo = guide.geometry;
  const [local, setLocal] = useState(() => ({
    mode: 'sample', stepId: initialStep ?? guide.nodes[0].id,
    inputs: Object.fromEntries((demo?.inputs || []).map(input => [input.id, input.value])),
  }));
  const state = exploration ?? local;
  const { mode: view, stepId: selected, inputs } = state;
  function change(patch) {
    const next = { ...state, ...patch };
    setLocal(next);
    onExplorationChange?.(next);
  }
  const [guess, setGuess] = useState(null);
  const current = guide.nodes.find(node => node.id === selected) ?? guide.nodes[0];
  const canCompare = guide.nodes.some(node => node.concept || node.mapping || node.formula);
  const quizStep = current.quiz ? current : guide.nodes.find(node => node.quiz);
  const canPractice = Boolean(quizStep);

  function selectStep(id) {
    change({ stepId: id });
    setGuess(null);
  }

  const sample = demo && !demo.marks.length && !demo.construction
    ? <FormulaLab demo={demo} values={inputs} quantities={current.quantities} onValuesChange={values => change({ inputs: values })}/>
    : demo && <GeometrySample demo={demo} inputs={inputs} quantities={current.quantities || []}
    onChange={delta => change({ inputs: { ...inputs, ...delta } })}/>;
  const formula = current.formula && <div className="repository-formula">{current.formula.split('\\quad').map((part, index) =>
    <Markdown key={index}>{'$' + part.trim() + '$'}</Markdown>)}</div>;
  const evidenceStep = view === 'practice' ? quizStep : current;
  const evidenceReady = view !== 'practice' || guess !== null;
  const sources = evidenceStep?.evidence || [];
  const evidenceItems = sources.filter(item => matchesSnapshot(item, repo));
  const followTarget = evidenceStep || current;
  const [sourceOpen, setSourceOpen] = useState(false);
  const [selections, setSelections] = useState({});
  const ranges = evidenceItems.filter(item => item.kind === 'code');
  const followCode = ranges[selections[followTarget.id] ?? 0] ?? ranges[0];
  function askRange() {
    onTool([followTarget.title, followCode.purpose, followCode.file + ' L' + followCode.from + '–L' + followCode.to].filter(Boolean).join('\n'),
      { repoId: repo.id, suggestedQuestion: t('rangeQuestion'), file: followCode.file, from: followCode.from, to: followCode.to, repositoryStep: followTarget.id });
  }
  const followup = onTool && <Button type="button" onClick={() => onTool([followTarget.title, followTarget.operation].filter(Boolean).join('\n'),
    { repoId: repo?.id, file: followCode?.file, from: followCode?.from, to: followCode?.to, repositoryStep: followTarget.id })}>{t('askStep')}</Button>;
  return <DemoFocus expanded={expanded} onExpandedChange={setExpanded}><Tabs.Root value={view} onValueChange={mode => change({ mode })}>
    <ReadingCard className={'repository-workbench ' + (demo ? 'repository-geometry' : 'engineering-card')} label={guide.title} kicker={t('repoSteps')} title={guide.title}
      intro={<div className="repository-card-intro">
        {guide.intro && <p>{guide.intro}</p>}
        {repo && /^[0-9a-f]{40}$/i.test(repo.commit) && <a className="repository-commit" href={repo.url + '/tree/' + repo.commit} target="_blank" rel="noreferrer"
          title={t('pinnedCommit', { commit: repo.commit })}><GitCommitHorizontal size={16} aria-hidden="true"/>{repo.commit.slice(0, 7)}<ArrowUpRight size={14} aria-hidden="true"/></a>}
      </div>}
      actions={<>
        <Tabs.List className="repository-views" aria-label={t('readingViews')}>
          <Tabs.Trigger value="sample">{t('followSample')}</Tabs.Trigger>
          {canCompare && <Tabs.Trigger value="mapping">{t('formulaCode')}</Tabs.Trigger>}
          {canPractice && <Tabs.Trigger value="practice">{t('practiceFirst')}</Tabs.Trigger>}
        </Tabs.List>
        {view !== 'practice' && <StepSelector nodes={guide.nodes} current={current} select={selectStep}/>}
      </>}
      result={<>
        <Tabs.Content value="sample" className="repository-view">
          {guide.sample && !sample && <p className="repository-caption repository-sample-description">{t('teachingSample')} · {guide.sample}</p>}
          <div className={sample ? 'repository-pair' : undefined}>
            {sample}
            <TransitionPanel step={current.id} className="repository-pane">
              <h4>{current.title}</h4>
              {current.concept && <p className="repository-caption">{current.concept}</p>}
              {formula}
              {current.why && <Markdown>{current.why}</Markdown>}
              <dl className="repository-fields">{[[t('inputLabel'), current.input], [t('processLabel'), current.operation], [t('outputLabel'), current.output]].filter(([, value]) => value)
                .map(([label, value]) => <div key={label}><dt>{label}</dt><dd><Markdown>{value}</Markdown></dd></div>)}</dl>
            </TransitionPanel>
          </div>
          {guide.reuse && <section className="repository-reuse"><h4>{t('reusablePractice')}</h4><Markdown>{guide.reuse}</Markdown></section>}
        </Tabs.Content>
        <Tabs.Content value="mapping" className="repository-view">
          <TransitionPanel step={current.id} className="repository-pane">
            <div className="repository-comparison">
              <div><h4>{t('paperSide')}</h4>
                {(current.concept || !formula) && <p>{current.concept || t('formulaPending')}</p>}
                {formula}
                {followCode && current.mapping && <Markdown>{current.mapping}</Markdown>}
              </div>
              <div><h4>{t('codeSide')}</h4>
                <Markdown>{current.operation}</Markdown>
              </div>
            </div>
          </TransitionPanel>
          {sample && <details open={expanded || undefined} className="repository-demo-details"><DisclosureTrigger>{t('checkWithSample')}</DisclosureTrigger>{sample}</details>}
        </Tabs.Content>
        {canPractice && <Tabs.Content value="practice" className="repository-view">
          <div className={guide.reuse ? 'repository-pair' : undefined}>
            <div className="repository-pane">
                <p className="repository-caption">{t('teachingExercise', { title: quizStep.title })}</p>
                <h4>{quizStep.quiz.question}</h4>
                <QuizOptions options={[...quizStep.quiz.alternatives, quizStep.output].sort()} guess={guess} onGuess={setGuess}/>
                <div role="status">{guess !== null && <>
                  <p>{guess === quizStep.output ? t('predictionCorrect') : t('implementationReturns', { value: quizStep.output })}</p>
                  <Markdown>{quizStep.quiz.explanation}</Markdown>
                </>}</div>
              </div>
            {guide.reuse && <section className="repository-pane"><h4>{t('reusablePractice')}</h4><Markdown>{guide.reuse}</Markdown></section>}
          </div>
        </Tabs.Content>}
        {evidenceReady && <div>
          <Button type="button" aria-expanded={sourceOpen} onClick={() => setSourceOpen(!sourceOpen)}>{t('viewStepSource')}</Button>
          {sourceOpen && <React.Suspense fallback={<p role="status">{t('viewSnippet')}</p>}>
            <StepSource key={followTarget.id + readerEvidenceHref(followCode)} step={followTarget} selected={followCode} sources={ranges}
              onSelect={index => setSelections(previous => ({ ...previous, [followTarget.id]: index }))}
              onExplain={onTool && askRange}/>
          </React.Suspense>}
        </div>}
      </>}
      showEvidenceInline={expanded}
      evidence={evidenceReady ? <>
        <EvidenceLinks items={evidenceItems} implementation/>
      </> : <p className="muted">{t('evidenceAfterAnswer')}</p>}
      save={followup || <p className="muted">{t('cannotAskStep')}</p>}/>
  </Tabs.Root></DemoFocus>;
}

function StepSelector({ nodes, current, select }) {
  const { t } = useLocale();
  return <nav className="repository-steps" aria-label={t('sampleSteps')}>
    {nodes.map((node, index) => <Button key={node.id} type="button" aria-pressed={current.id === node.id}
      onClick={() => select(node.id)}><span aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>{node.title}</Button>)}
  </nav>;
}

function GeometrySample({ demo, inputs, quantities, onChange }) {
  const { t } = useLocale();
  const { readings, problem } = calculateDemo(demo, inputs);
  const labels = [...demo.inputs, ...demo.steps];
  const visible = [...new Set([...quantities, ...demo.outputs])].filter(id => labels.some(item => item.id === id));
  return <section className="repository-pane repository-sample" aria-label={demo.title}>
    <h4>{demo.title}</h4><p className="repository-caption">{t('teachingSample')} · {demo.objective}</p>
    {demo.construction && <Construction demo={demo} result={readings} problem={problem} onDrag={onChange}/>}
    {demo.marks.length > 0 && <Geometry demo={demo} result={readings} activeValues={quantities} onDrag={onChange}/>}
    {demo.inputs.map(input => <label key={input.id}>{input.label}
      <input type="range" aria-label={input.label} min={input.min} max={input.max} step={input.step} value={inputs[input.id]}
        onChange={event => onChange({ [input.id]: event.target.valueAsNumber })}/>
      <output>{inputs[input.id]}</output>
    </label>)}
    {problem && !demo.construction && <p role="status">{t('geometryDomain')}</p>}
    {readings && <dl className="lab-results">{visible.filter(id => Object.hasOwn(readings, id)).map(id => <div key={id} data-active={quantities.includes(id)}>
      <dt>{labels.find(item => item.id === id)?.label || id}</dt>
      <dd><output>{formatReading(readings[id])}</output></dd>
    </div>)}</dl>}
  </section>;
}

function QuizOptions({ options, guess, onGuess }) {
  return <div className="repository-choices">
    {options.map(value => <Button key={value} type="button" aria-pressed={value === guess} onClick={() => onGuess(value)}>{value}</Button>)}
  </div>;
}
