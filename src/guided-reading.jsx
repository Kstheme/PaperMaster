import React from 'react';
import { evidenceHref } from '../server/evidence.js';
import { useLocale } from './locale.jsx';
import { Markdown } from './markdown.jsx';

function GuidedSources({ items }) {
  const { t } = useLocale();
  return <ul className="evidence-links">{items.map((source, index) => <li key={evidenceHref(source) + index}>
    <a href={evidenceHref(source)} target="_blank" rel="noreferrer">
      {[source.title, source.version, t('guided.pdfPage', { page: source.page }), source.label].filter(Boolean).join(' · ')}
    </a>
    <div><q>{source.quote}</q></div>
  </li>)}</ul>;
}

export function GuidedOverviewSources({ evidence }) {
  const { t } = useLocale();
  if (!evidence?.length) return null;
  return <aside className="panel" aria-labelledby="guided-overview-sources">
    <h2 id="guided-overview-sources">{t('guided.overviewSources')}</h2>
    <GuidedSources items={evidence}/>
  </aside>;
}

export function GuidedReading({ plan, position }) {
  const { t, language } = useLocale();
  const module = plan.modules.find(item => item.id === position?.moduleId);
  const question = module?.questions.find(item => item.id === position.questionId);
  const primary = language === 'en' ? 'en' : 'zh';
  const secondary = primary === 'en' ? 'zh' : 'en';
  return <>
    <section className="panel guided-route" aria-labelledby="guided-route-title">
      <h2 id="guided-route-title">{t('guided.route')}</h2>
      <ol>
        {plan.modules.map(item => <li key={item.id}>
          <h3>{item.title}</h3>
          <p>{item.objective}</p>
          <GuidedSources items={item.evidence}/>
          <dl>
            <dt>{t('guided.questionCount')}</dt><dd>{item.questions.length}</dd>
            <dt>{t('guided.passCriteria')}</dt><dd>{item.passCriteria}</dd>
          </dl>
        </li>)}
      </ol>
      {plan.missing.length > 0 && <>
        <h3>{t('guided.missing')}</h3>
        <ul>{plan.missing.map(({ topic, reason }) => <li key={topic}>{t('guided.topic.' + topic)} · {reason}</li>)}</ul>
      </>}
      {question && <a href="#guided-core-question">{t('guided.openQuestion')}</a>}
    </section>
    {question && <section className="panel exercise" id="guided-core-question" aria-labelledby="guided-question-title">
      <h2 id="guided-question-title">{t('guided.coreQuestion')}</h2>
      <p className="muted">{module.title}</p>
      <div lang={primary === 'zh' ? 'zh-CN' : 'en'}><Markdown>{question.prompt[primary]}</Markdown></div>
      <div lang={secondary === 'zh' ? 'zh-CN' : 'en'}><Markdown>{question.prompt[secondary]}</Markdown></div>
      {question.answerLanguage === 'en' && <p className="muted">{t('guided.answerInEnglish')}</p>}
      <p><strong>{t('guided.passCriteria')}</strong> · {question.rubric}</p>
      <GuidedSources items={module.evidence}/>
    </section>}
  </>;
}
