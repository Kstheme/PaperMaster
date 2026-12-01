import { DisclosureTrigger } from './disclosure-trigger.jsx';
import { Button } from '@animate-ui/react/primitives/buttons/button';
import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, Check, CirclePause, CornerDownRight, MessageCircle, RotateCcw } from 'lucide-react';
import { useLocale } from './locale.jsx';
import './guided-roadmap.css';

const labels = {
  zh: {
    modules: '学习模块', current: '当前', verified: '已验证', deferred: '已暂缓', unverified: '待学习',
    english: '待补英文', inProgress: '练习中', open: '开始作答', review: '回顾作答', resume: '继续作答',
    reopen: '重开暂缓题', currentQuestion: '回到对话', repair: '可浏览其他模块。请先在对话中返回原题，再切换作答。',
    pending: '可浏览其他模块。反馈完成后即可切换作答。',
  },
  en: {
    modules: 'Learning modules', current: 'Current', verified: 'Verified', deferred: 'Deferred', unverified: 'To study',
    english: 'English pending', inProgress: 'In progress', open: 'Answer question', review: 'Review answer', resume: 'Continue answering',
    reopen: 'Reopen question', currentQuestion: 'Return to conversation', repair: 'Explore the route, then return to the original question in the conversation to switch questions.',
    pending: 'Explore the route while feedback is being generated. You can switch questions when it finishes.',
  },
};

const questionAnchor = 'guided-route-question-';

export function GuidedRoadmap({ plan, totals, position, locked, repairing, onNavigate, onCurrent }) {
  const { t, language } = useLocale();
  const copy = labels[language] ?? labels.zh;
  const [selectedId, selectModule] = useState(position?.moduleId);
  const [focusQuestion, setFocusQuestion] = useState(null);
  const rail = useRef(null);
  const revealedHash = useRef('');
  const modules = plan.modules;
  const selected = modules.find(module => module.id === selectedId) ??
    modules.find(module => module.id === position?.moduleId) ?? modules[0];

  useEffect(() => {
    function revealQuestion() {
      const hash = window.location.hash.slice(1);
      if (!hash.startsWith(questionAnchor)) {
        revealedHash.current = '';
        return;
      }
      if (revealedHash.current === hash) return;
      const questionId = hash.slice(questionAnchor.length);
      const module = modules.find(item => item.questions.some(question => question.id === questionId));
      if (module) {
        revealedHash.current = hash;
        selectModule(module.id);
        setFocusQuestion(questionId);
      }
    }
    revealQuestion();
    window.addEventListener('hashchange', revealQuestion);
    return () => window.removeEventListener('hashchange', revealQuestion);
  }, [modules]);

  useEffect(() => {
    if (focusQuestion) {
      document.getElementById(questionAnchor + focusQuestion)?.focus();
      setFocusQuestion(null);
    }
  }, [focusQuestion]);

  useEffect(() => {
    const container = rail.current;
    const button = container?.querySelector('[aria-pressed="true"]');
    if (!button) return;
    const bounds = container.getBoundingClientRect();
    const target = button.getBoundingClientRect();
    if (target.left < bounds.left) container.scrollLeft += target.left - bounds.left;
    else if (target.right > bounds.right) container.scrollLeft += target.right - bounds.right;
  }, [selected?.id]);

  if (!selected) return null;
  return <div className="guided-map">
    <ol className="guided-map-track" aria-label={copy.modules} ref={rail}>
      {modules.map((module, index) => {
        const verified = module.questions.filter(({ id }) => totals.statuses[id] === 'verified').length;
        const mastered = totals.masteredModuleIds.includes(module.id);
        const current = module.id === position?.moduleId;
        return <li key={module.id} className={mastered ? 'guided-map-done' : undefined}>
          <Button type="button" className="guided-map-node" aria-pressed={module.id === selected.id}
            aria-controls="guided-map-detail" aria-current={current ? 'step' : undefined} onClick={() => selectModule(module.id)}>
            <span className="guided-map-stop" aria-hidden="true">{mastered ? <Check size={15}/> : index + 1}</span>
            <span className="guided-map-name">{module.title}</span>
            <span className="guided-map-count">{current && <>{copy.current} · </>}{verified}/{module.questions.length} {copy.verified}</span>
          </Button>
        </li>;
      })}
    </ol>
    <section className="guided-map-detail" id="guided-map-detail" aria-labelledby="guided-map-module">
      <h3 id="guided-map-module">{selected.title}</h3>
      <p className="guided-map-objective">{selected.objective}</p>
      <details key={selected.id} className="guided-map-criteria"><DisclosureTrigger>{t('guided.passCriteria')}</DisclosureTrigger>
        <p>{selected.passCriteria}</p>
      </details>
      {(repairing || locked) && <p className="guided-map-restriction" role="status">{repairing ? copy.repair : copy.pending}</p>}
      <ul className="guided-map-questions" aria-label={t('guided.coreQuestion')}>
        {selected.questions.map(question => {
          const current = question.id === position?.questionId;
          const status = totals.statuses[question.id];
          const english = totals.englishPending.includes(question.id);
          const started = Boolean(totals.questions[question.id]?.latestAssessmentAttemptId);
          const state = english && status !== 'deferred' ? 'english' : status === 'unverified' && (current || started) ? 'inProgress' : status;
          const action = current ? 'currentQuestion' : status === 'verified' ? 'review' : status === 'deferred' ? 'reopen' : started ? 'resume' : 'open';
          const StatusIcon = status === 'verified' ? Check : status === 'deferred' ? CirclePause : current ? MessageCircle : CornerDownRight;
          const ActionIcon = action === 'review' ? RotateCcw : ArrowRight;
          return <li key={question.id} id={questionAnchor + question.id} tabIndex={-1}
            className={'guided-map-question' + (current ? ' guided-map-current' : '')}>
            <StatusIcon className="guided-map-state-icon" size={17} aria-hidden="true"/>
            <div className="guided-map-question-text">
              <span className="guided-map-state">{copy[state]}</span>
              <p>{question.prompt[language]}</p>
            </div>
            <Button type="button" disabled={!current && (locked || repairing)}
              onClick={() => current ? onCurrent() : onNavigate(question.id)}>
              {copy[action]} <ActionIcon size={15} aria-hidden="true"/>
            </Button>
          </li>;
        })}
      </ul>
    </section>
  </div>;
}
