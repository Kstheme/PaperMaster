import { DisclosureTrigger } from './disclosure-trigger.jsx';
import { Button } from '@animate-ui/react/primitives/buttons/button';
import { formatReading } from './quantity-bars.jsx';
import { EvidenceCard, EvidenceLinks } from './evidence-card.jsx';
import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, ArrowUp, BookOpen, Check, ChevronDown, RotateCw, SlidersHorizontal, Square } from 'lucide-react';
import { useLocale } from './locale.jsx';
import { readChapterDemo } from './chapter-demo.js';
import { FormulaWorkbenchView, useFormulaSession } from './formula-lab.jsx';
import { Markdown } from './markdown.jsx';
import { ConnectionPicker, EffortField, modelTool, useConnectionChoice, useToolCatalog } from './workbench-fields.jsx';
import './guided-conversation.css';

const copy = {
  zh: {
    explanation: '解释', sufficient: '观察充分', insufficient: '观察不足', notRequired: '无需引用观察',
    reuse: '补答会沿用此前回答引用的观察。你也可以记录新的观察。',
    record: '记录这次观察', observation: '观察', remove: '移除', savedDemo: '作答时的演示', step: '步骤', scenario: '场景', custom: '自由调参', inline: '正文', expanded: '专注工作台', values: '输入', readings: '读数',
    demo: '演示', dialogue: '对话', tutor: '阅读导师', you: '你', details: '题目详情', judgment: '查看判定详情', settings: '回答模型',
    past: count => '对话记录 · ' + count + ' 次作答', shared: '这次作答也验证了当前题', next: '下一题', done: '查看学习报告',
    shortcut: 'Enter 发送，Shift+Enter 换行', waiting: '阅读导师正在回复…', compose: '写下你对这道题的回答…',
    supplement: '补充刚才的回答…', english: '用学术英语复述你的理解…', noModel: '请先选择回答模型',
    question: (index, total) => '本模块第 ' + index + ' / ' + total + ' 题', related: '同时评估的核心题',
  },
  en: {
    explanation: 'Explanation', sufficient: 'Sufficient observations', insufficient: 'Insufficient observations', notRequired: 'Observations optional',
    reuse: 'Your supplement includes the observations cited in earlier answer fragments. You can record more here.',
    record: 'Record this observation', observation: 'Observation', remove: 'Remove', savedDemo: 'Demo at submission', step: 'Step', scenario: 'Scenario', custom: 'Custom inputs', inline: 'Inline', expanded: 'Focus workspace', values: 'Inputs', readings: 'Readings',
    demo: 'Demo', dialogue: 'Dialogue', tutor: 'Reading tutor', you: 'You', details: 'Question details', judgment: 'Assessment details', settings: 'Answer model',
    past: count => 'Conversation history · ' + count + (count === 1 ? ' answer' : ' answers'), shared: 'This earlier answer also supports the current question', next: 'Next question', done: 'View learning report',
    shortcut: 'Enter to send, Shift+Enter for a new line', waiting: 'The reading tutor is replying…', compose: 'Write your answer to this question…',
    supplement: 'Add to your previous answer…', english: 'Explain your understanding in academic English…', noModel: 'Choose an answer model first',
    question: (index, total) => 'Question ' + index + ' of ' + total, related: 'Also assessed',
  },
};

function TutorMessage({ children }) {
  const { language } = useLocale();
  return <div className="guided-chat-tutor">
    <div className="guided-chat-author"><BookOpen size={15} aria-hidden="true"/>{copy[language].tutor}</div>
    {children}
  </div>;
}

function QuestionMessage({ target, depth = 0, evidence = target.evidence, showPrompt = true }) {
  const { t, language } = useLocale();
  const other = language === 'zh' ? 'en' : 'zh';
  return <TutorMessage>
    {depth > 0 && <><strong>{t('guided.repairLevel', { depth })}</strong><Markdown>{target.markdown}</Markdown></>}
    {showPrompt && <div className="guided-chat-prompt" lang={language}><Markdown>{target.prompt[language]}</Markdown></div>}
    {target.answerLanguage === 'en' && <p className="guided-chat-instruction">{t('guided.answerInEnglish')}</p>}
    <details className="guided-chat-disclosure">
      <DisclosureTrigger>{copy[language].details}</DisclosureTrigger>
      <div lang={other}><Markdown>{target.prompt[other]}</Markdown></div>
      <p><strong>{t('guided.passCriteria')}</strong> · {target.rubric}</p>
    </details>
    <EvidenceCard><EvidenceLinks items={evidence}/></EvidenceCard>
  </TutorMessage>;
}

function ObservationVerdict({ item }) {
  const { language } = useLocale();
  const labels = copy[language];
  return <p><strong>{labels[item.status]}</strong> · {item.feedback}
    {item.citations?.length > 0 && <> ({item.citations.map(i => labels.observation + ' ' + i).join(', ')})</>}
  </p>;
}

function Assessment({ item, attemptTarget, questions }) {
  const { t, language } = useLocale();
  const { targetId, understanding, english } = item;
  if (!understanding) return null;
  return <div className="guided-chat-assessment">
    {targetId !== attemptTarget && questions.has(targetId) && <p>{copy[language].related} · {questions.get(targetId).prompt[language]}</p>}
    {targetId !== attemptTarget && item.observation && <ObservationVerdict item={item.observation}/>}
    <strong>{t('guided.understanding.' + understanding.status)}</strong>
    {[['met', 'guided.met'], ['missing', 'guided.gaps'], ['excerpts', 'guided.answerEvidence']].map(([field, label]) =>
      understanding[field]?.length > 0 && <div key={field}>
        <p>{t(label)}</p><ul>{understanding[field].map((text, index) => <li key={index}>{field === 'excerpts' ? <q>{text}</q> : text}</li>)}</ul>
      </div>)}
    <EvidenceCard><EvidenceLinks items={item.evidence}/></EvidenceCard>
    {english && <p><strong>{t('guided.english.' + english.status)}</strong> · {english.feedback}
      {english.excerpt && <> · <q>{english.excerpt}</q></>}</p>}
  </div>;
}

function SavedDemo({ state, question, label }) {
  const { t, language } = useLocale();
  const labels = copy[language];
  const demo = useMemo(() => readChapterDemo(question?.simulation, t), [question?.simulation, t]);
  const names = new Map([...(demo?.inputs ?? []), ...(demo?.steps ?? [])].map(item => [item.id, item.label || item.id]));
  return <details className="guided-chat-disclosure">
    <DisclosureTrigger>{label ?? labels.savedDemo}</DisclosureTrigger>
    <p>{labels.step} · {names.get(state.step) ?? state.step} · {labels[state.mode]}</p>
    <p>{labels.scenario} · {state.scenario === null ? labels.custom : demo?.scenarios?.[state.scenario]?.label ?? state.scenario + 1}</p>
    {['values', 'readings'].filter(key => state[key]).map(key => <div key={key}>
      <strong>{labels[key]}</strong>
      <dl>{Object.entries(state[key]).map(([id, value]) => <div key={id}>
        <dt>{names.get(id) ?? id}</dt><dd>{formatReading(value)}</dd>
      </div>)}</dl>
    </div>)}
    {state.problem && <p>{state.problem}</p>}
  </details>;
}

function Exchange({ attempt, questions, creditedQuestionId, citationCounts }) {
  const { t, language } = useLocale();
  const { result, draft, status } = attempt;
  const assessments = (result?.assessments ?? []).filter(item =>
    item.understanding && (!creditedQuestionId || item.targetId === creditedQuestionId));
  const primary = assessments.find(item => item.targetId === (creditedQuestionId ?? attempt.targetId));
  const markdown = !creditedQuestionId && (result?.markdown || draft);
  return <>
    <div className="guided-chat-learner">
      <span className="guided-chat-author">{copy[language].you}</span>
      <p>{attempt.answer}</p>
      {attempt.observations?.map((state, index) => <SavedDemo key={index} state={state} question={questions.get(attempt.questionId)}
        label={copy[language].observation + ' ' + ((citationCounts.get(attempt.supplementsAttemptId) ?? 0) + index + 1)}/>)}
      {attempt.demoState && <SavedDemo state={attempt.demoState} question={questions.get(attempt.questionId)}/>}
    </div>
    <TutorMessage>
      {creditedQuestionId && <p className="guided-chat-instruction">{copy[language].shared}</p>}
      {status !== 'completed' && <p className="guided-chat-instruction" role="status">{t('guided.feedback.' + status)}</p>}
      {attempt.error && status === 'failed' && <p>{attempt.error}</p>}
      {markdown && <Markdown>{markdown}</Markdown>}
      {primary?.observation && <ObservationVerdict item={primary.observation}/>}
      {primary && <p className="guided-chat-verdict">
        {primary.understanding.status === 'passed' && <Check size={15} aria-hidden="true"/>}
        {primary.observation && copy[language].explanation + ' · '}{t('guided.understanding.' + primary.understanding.status)}
        {primary.english && <> · {t('guided.english.' + primary.english.status)}</>}
      </p>}
      {assessments.length > 0 && <details className="guided-chat-disclosure">
        <DisclosureTrigger>{copy[language].judgment}</DisclosureTrigger>
        {assessments.map(item => <Assessment key={item.targetId} item={item}
          attemptTarget={creditedQuestionId ?? attempt.targetId} questions={questions}/>)}
      </details>}
      {!creditedQuestionId && result?.example && <div className="guided-chat-example">
        <strong>{t('guided.workedExample')}</strong><Markdown>{result.example}</Markdown>
      </div>}
    </TutorMessage>
  </>;
}

function ConversationHistory({ attempts, questions, steps, citationCounts }) {
  const { language } = useLocale();
  const [expanded, setExpanded] = useState(false);
  if (!attempts.length) return null;
  return <details className="guided-chat-disclosure guided-chat-previous"
    onToggle={event => setExpanded(event.currentTarget.open)}>
    <DisclosureTrigger>{copy[language].past(attempts.length)}</DisclosureTrigger>
    {expanded && attempts.map((attempt, index) => <React.Fragment key={attempt.id}>
      {steps.has(attempt.targetId) && attempts[index - 1]?.targetId !== attempt.targetId &&
        <QuestionMessage target={steps.get(attempt.targetId)} depth={attempt.depth}/>}
      <Exchange attempt={attempt} questions={questions} citationCounts={citationCounts}/>
    </React.Fragment>)}
  </details>;
}

function ReplyBox({ job, library, latest, command, busy, repair, englishOnly, verified, answer, setAnswer, observationControls }) {
  const { language, t } = useLocale();
  const labels = copy[language];
  const existingConnection = [latest?.connectionId, job.connectionId, library.defaultConnection]
    .find(id => library.connections.some(item => item.id === id));
  const [connectionId, setConnection] = useConnectionChoice(library, existingConnection);
  const [effort, setEffort] = useState('connection');
  const [settings, setSettings] = useState(!existingConnection);
  const connection = library.connections.find(item => item.id === connectionId);
  const catalog = useToolCatalog(settings ? modelTool(connection?.provider) : undefined);
  const requestPending = useRef(false);
  const { guidedTurn: turn, guidedProgress: totals } = job;
  const running = latest?.status === 'running';
  const retryable = ['cancelled', 'interrupted', 'failed'].includes(latest?.status);
  const repairFinished = repair && (latest?.result?.example ||
    latest?.result?.assessments?.some(item => item.targetId === repair.id && item.passed));
  const canSend = Boolean(!busy && !running && connectionId && answer.trim());

  async function send() {
    if (!canSend || requestPending.current) return;
    requestPending.current = true;
    try {
      if (await command('submit', { connectionId, effort, answer, supplement: turn.canSupplement })) setAnswer('');
    } finally {
      requestPending.current = false;
    }
  }

  if (verified || repairFinished) return <footer className="guided-chat-footer guided-chat-complete">
    <Button type="button" className="primary" disabled={busy} onClick={() => command(repairFinished ? 'return' : 'continue')}>
      {repairFinished ? t('guided.return') : totals.nextPosition ? labels.next :
      job.guidedReport ? labels.done : t('guided.continue')}<ArrowRight size={16} aria-hidden="true"/></Button>
    {repairFinished && <Button type="button" disabled={busy} onClick={() => command('defer')}>{t('guided.defer')}</Button>}
  </footer>;

  const answerLabel = t(englishOnly ? 'guided.answerEnglishOnly' : 'guided.answer');
  const placeholder = running ? labels.waiting : englishOnly ? labels.english : turn.canSupplement ? labels.supplement : labels.compose;
  return <footer className="guided-chat-footer">
    <form className="guided-reply" onSubmit={event => { event.preventDefault(); send(); }}>
      {observationControls}
      <textarea rows="2" maxLength={6000} aria-label={answerLabel} aria-keyshortcuts="Enter"
        placeholder={placeholder} value={answer} disabled={busy || running}
        onChange={event => setAnswer(event.target.value)} onKeyDown={event => {
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) {
            event.preventDefault();
            send();
          }
        }}/>
      {settings && !running && <div id="guided-chat-model" className="guided-chat-settings">
        <ConnectionPicker library={library} value={connectionId} onChange={id => { setConnection(id); setEffort('connection'); }}
          label={t('connection')} placeholder={t('chooseConnection')} localModel={t('localModel')}/>
        <EffortField connection={connection} catalog={catalog} value={effort} onChange={setEffort} inherit localize label={t('effort')}/>
      </div>}
      <div className="guided-reply-bar">
        <Button type="button" className="guided-chat-model-toggle" aria-label={labels.settings}
          aria-expanded={settings} aria-controls="guided-chat-model" disabled={busy || running}
          title={connection ? labels.settings : labels.noModel} onClick={() => setSettings(open => !open)}>
          <SlidersHorizontal size={14} aria-hidden="true"/>
          <span>{connection?.model || connection?.label || t('chooseConnection')}</span><ChevronDown size={13} aria-hidden="true"/>
        </Button>
        <div className="guided-reply-submit">
          {!running && <small>{labels.shortcut}</small>}
          {running ? <Button className="primary" type="button" disabled={busy} onClick={() => command('stop')}>
            <Square size={14} aria-hidden="true"/>{t('guided.stop')}</Button> :
            <Button className="primary" type="submit" disabled={!canSend}>
              <ArrowUp size={17} aria-hidden="true"/>{t(turn.canSupplement ? 'guided.supplement' : 'guided.submit')}</Button>}
        </div>
      </div>
    </form>
    {!running && <div className="guided-chat-options">
      {retryable && <Button type="button" disabled={busy || !connectionId}
        onClick={() => command('retry', { connectionId, effort })}><RotateCw size={13} aria-hidden="true"/>{t('guided.retryFeedback')}</Button>}
      {turn.canRepair && <Button type="button" disabled={busy} onClick={() => command('repair')}>{t('guided.openRepair')}</Button>}
      {repair && <Button type="button" disabled={busy} onClick={() => command('return')}>{t('guided.return')}</Button>}
      <Button type="button" disabled={busy} onClick={() => command('defer')}>{t('guided.defer')}</Button>
    </div>}
  </footer>;
}

function QuestionDemo({ demo, questionId, targetId, reply, render }) {
  const session = useFormulaSession(demo);
  const [pane, setPane] = useState('demo');
  const [observations, setObservations] = useState([]);
  function snapshot() {
    const { step, scenario, values, readings, problem } = session;
    return structuredClone({ questionId, targetId, step, scenario, mode: session.expanded ? 'expanded' : 'inline', values, readings, problem });
  }
  function record() {
    const state = snapshot();
    setObservations(previous => [...previous, state]);
  }
  function remove(index) {
    setObservations(previous => previous.filter((_, position) => position !== index));
  }
  async function command(action, options) {
    if (action !== 'submit') return reply(action, options);
    setPane('dialogue');
    const updated = await reply(action, { ...options, observations, demoState: snapshot() });
    if (updated) setObservations([]);
    return updated;
  }
  return render({ demoView: <FormulaWorkbenchView demo={demo} session={session}/>, command, pane, setPane, observations, record, remove });
}

export function GuidedConversation({ job, library, busy, command, onReport }) {
  const { language, t } = useLocale();
  const labels = copy[language];
  const { guidedPlan: plan, guidedPosition: position, guidedExercise: state, guidedProgress: totals } = job;
  const module = plan.modules.find(item => item.id === position?.moduleId);
  const question = module?.questions.find(item => item.id === position.questionId);
  const demo = useMemo(() => readChapterDemo(question?.simulation, t), [question?.simulation, t]);
  const repair = question && state?.repairStack?.at(-1);
  const target = repair || question;
  const attempts = state?.attempts ?? [];
  const latest = target && attempts.findLast(item => item.targetId === target.id);
  const citationCounts = new Map();
  for (const attempt of attempts) {
    citationCounts.set(attempt.id, (citationCounts.get(attempt.supplementsAttemptId) ?? 0) + (attempt.observations?.length ?? 0));
  }
  const priorCount = job.guidedTurn.canSupplement ? citationCounts.get(latest.id) : 0;
  const questions = new Map(plan.modules.flatMap(item => item.questions.map(q => [q.id, { ...q, evidence: item.evidence }])));
  const record = question && state?.questions?.[question.id];
  const credits = new Set(repair ? [] : [record?.understoodAttemptId, record?.englishAttemptId, record?.verifiedAttemptId].filter(Boolean));
  const history = target ? attempts.filter(item => item.targetId === target.id || credits.has(item.id)) : [];
  const earlier = attempts.filter(item => item.targetId !== target?.id && !credits.has(item.id));
  const steps = new Map(questions);
  for (const attempt of attempts) {
    const step = attempt.result?.repair;
    if (step) steps.set(step.id, step);
  }
  const scroll = useRef(null);
  const atBottom = useRef(true);
  const [drafts, setDrafts] = useState({});
  function setDraft(targetId, value) {
    setDrafts(previous => {
      const next = { ...previous };
      if (value) next[targetId] = value;
      else delete next[targetId];
      return next;
    });
  }
  async function reply(action, options) {
    const updated = await command(action, options);
    if (updated && action === 'return') setDraft(question.id, '');
    return updated;
  }
  useLayoutEffect(() => { atBottom.current = true; }, [target?.id]);
  useLayoutEffect(() => {
    const node = scroll.current;
    if (node && atBottom.current) node.scrollTop = history.length ? node.scrollHeight : 0;
  }, [target?.id, history.length, latest?.id, latest?.status, latest?.draft]);

  if (!target) return <section id="guided-core-question" tabIndex={-1} className="guided-chat-empty">
    <h2>{t(totals.masteredAll ? 'guided.masteredScope' : 'guided.noCurrentQuestion')}</h2>
    {totals.nextPosition && <Button type="button" className="primary" disabled={busy}
      onClick={() => command('resume')}>{t('guided.continue')}<ArrowRight size={16} aria-hidden="true"/></Button>}
    {job.guidedReport && onReport && <Button type="button" onClick={onReport}>{labels.done}</Button>}
    <ConversationHistory attempts={earlier} {...{ questions, steps, citationCounts }}/>
  </section>;

  function render({ demoView, command, pane, setPane, observations, record, remove }) {
    return <section id="guided-core-question" tabIndex={-1} className="guided-conversation" aria-labelledby="guided-question-title" data-demo-pane={pane}>
      <header className="guided-chat-header">
        <h2 id="guided-question-title">{module.title}</h2>
        <span>{labels.question(module.questions.indexOf(question) + 1, module.questions.length)}</span>
      </header>
      <div className="guided-question-bar">
        <Markdown>{target.prompt[language]}</Markdown>
        {demoView && <div className="guided-pane-switch">{['demo', 'dialogue'].map(name =>
          <Button type="button" key={name} aria-pressed={pane === name} onClick={() => setPane(name)}>{labels[name]}</Button>)}</div>}
      </div>
      <div className="guided-question-body">
        {demoView && <div className="guided-demo-scroll">{demoView}</div>}
        <div ref={scroll} className="guided-chat-scroll" role="region" tabIndex={0} aria-label={t('mode.guided')}
          onScroll={event => { const node = event.currentTarget; atBottom.current = node.scrollHeight - node.clientHeight - node.scrollTop < 32; }}>
          <ConversationHistory key={target.id} attempts={earlier} {...{ questions, steps, citationCounts }}/>
          <QuestionMessage target={target} evidence={repair ? repair.evidence : module.evidence} showPrompt={false} depth={repair ? state.repairStack.length : 0}/>
          {!repair && totals.englishPending.includes(question.id) && <p className="guided-chat-verdict" role="status">{t('guided.englishPending')}</p>}
          {history.map(attempt => <Exchange key={attempt.id} attempt={attempt} questions={questions} citationCounts={citationCounts}
            creditedQuestionId={attempt.targetId === target.id ? undefined : question.id}/>)}
        </div>
      </div>
      <ReplyBox key={job.id} {...{ job, library, latest, busy, repair }} command={command}
        observationControls={demoView && <div className="guided-observations">
          {priorCount > 0 && <p>{labels.reuse}</p>}
          <Button type="button" disabled={busy || latest?.status === 'running'} onClick={record}>{labels.record}</Button>
          {observations.map((state, index) => <div key={index}>
            <SavedDemo state={state} question={question} label={labels.observation + ' ' + (priorCount + index + 1)}/>
            <Button type="button" disabled={busy || latest?.status === 'running'} onClick={() => remove(index)}
              aria-label={labels.remove + ' ' + labels.observation + ' ' + (priorCount + index + 1)}>{labels.remove}</Button>
          </div>)}
        </div>}
        answer={drafts[target.id] ?? ''} setAnswer={value => setDraft(target.id, value)}
        englishOnly={!repair && totals.englishPending.includes(question.id)}
        verified={!repair && totals.statuses[question.id] === 'verified'}/>
    </section>;
  }
  return demo
    ? <QuestionDemo key={target.id} demo={demo} questionId={question.id}
        targetId={target.id} reply={reply} render={render}/>
    : render({ command: reply });
}
