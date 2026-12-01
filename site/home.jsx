import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowDown, ArrowDownRight, ArrowUpRight, Check, Clipboard } from 'lucide-react';
import { Button } from '@animate-ui/react/primitives/buttons/button';
import * as Slider from '@animate-ui/react/primitives/radix-ui/slider';
import * as ToggleGroup from '@animate-ui/react/primitives/radix-ui/toggle-group';
import { ScrollProgress, ScrollProgressProvider } from '@animate-ui/react/primitives/scroll-progress';
import { SlidingNumber } from '@animate-ui/react/primitives/texts/sliding-number';
import { MotionConfig, useReducedMotion } from 'motion/react';
import { commands, copy, repository } from './copy.js';
import './home.css';

const paper = 'https://arxiv.org/pdf/2605.20743v1#page=4';
const source = 'https://github.com/draw2think/harness-geometry/blob/1941cd7db0c6b80773e9f207c7b4d965e99f394a/symbolic/tools/geogebra_tools.py#L1283-L1303';
const langs = [['en', 'EN'], ['zh-CN', '中文']];
const presets = { regular: 75, reflex: 285, empty: null };

function LinkButton({ href, children, className = 'button quiet' }) {
  return <Button asChild className={className} hoverScale={1} tapScale={0.97}><a href={href}>{children}</a></Button>;
}

function Brand() {
  return <LinkButton href="./" className="brand">
    <img src="./brand/mark.svg" width="36" height="36" alt="" />
    PaperMaster
  </LinkButton>;
}

function AngleFigure({ angle, empty, title }) {
  const radians = angle * Math.PI / 180;
  const point = radius => [180 + radius * Math.cos(radians), 132 - radius * Math.sin(radians)];
  const [x, y] = point(88);
  const [arcX, arcY] = point(44);

  return <svg viewBox="0 0 360 264" className="geometry" role="img" aria-label={title}>
    <defs><pattern id="geometry-grid" width="16" height="16" patternUnits="userSpaceOnUse">
      <path d="M16 0H0v16" fill="none" stroke="var(--grid)" />
    </pattern></defs>
    <rect width="360" height="264" fill="url(#geometry-grid)" />
    <path d="M36 132H324M180 24V240" className="axis" />
    <circle cx="180" cy="132" r="88" className="angle-guide" />
    <path d={`M180 132H268M180 132L${x} ${y}`} className="ray" />
    {!empty && <path d={`M224 132A44 44 0 0 ${Number(angle > 180)} ${arcX} ${arcY}`} className="angle-arc" />}
    <circle cx="180" cy="132" r="4" className="point" />
    <circle cx="268" cy="132" r="4" className="point" />
    <circle cx={x} cy={y} r="9" className="point-halo" />
    <circle cx={x} cy={y} r="4.5" className="point" />
    <text x="281" y="128">A</text>
    <text x="162" y="151">B</text>
    <text x={x + (x < 180 ? -19 : 12)} y={y - 8}>C</text>
  </svg>;
}

function Walkthrough({ t }) {
  const [angle, setAngle] = useState(presets.reflex);
  const [empty, setEmpty] = useState(false);
  const reduced = useReducedMotion();
  const scenario = empty ? 'empty' : angle > 180 ? 'reflex' : 'regular';
  const value = empty ? null : Math.min(angle, 360 - angle);
  const title = scenario === 'reflex' ? t.reflexTitle(angle, value) : t[scenario + 'Title'];

  function selectCase(next) {
    if (!next) return;
    setEmpty(next === 'empty');
    if (presets[next] !== null) setAngle(presets[next]);
  }

  return <section className="section wrap" id="tour" aria-labelledby="demo-title">
    <div className="section-heading">
      <h2 id="demo-title">{t.demoTitle}</h2>
      <p>{t.demoIntro}</p>
    </div>
    <div className="demo">
      <div className="drawing">
        <AngleFigure angle={angle} empty={empty} title={t.angleGraphic} />
        <div className="range-caption"><span id="angle-label">{t.rotate}</span><span>{empty ? '—' : angle + '°'}</span></div>
        <Slider.Root className="range" min={1} max={359} step={1} value={[angle]} disabled={empty}
          onValueChange={([next]) => setAngle(next)}>
          <Slider.Track className="range-track"><Slider.Range className="range-fill" /></Slider.Track>
          <Slider.Thumb className="range-thumb" aria-labelledby="angle-label" aria-valuetext={angle + '°'} />
        </Slider.Root>
        <ToggleGroup.Root type="single" value={scenario} onValueChange={selectCase} className="segments presets" aria-label={t.cases}>
          {Object.keys(presets).map(name => <ToggleGroup.Item key={name} value={name} className="segment">{t[name]}</ToggleGroup.Item>)}
        </ToggleGroup.Root>
      </div>
      <div className="readout">
        <p className="data-label" id="result-label">{t.value}</p>
        <output className="measurement" aria-labelledby="result-label" data-empty={empty}>
          <span className="sr-only">{empty ? 'null' : value + '°'}</span>
          <span aria-hidden="true">{empty ? 'null' : <>{reduced ? value : <SlidingNumber number={value} initiallyStable />}<span className="degree">°</span></>}</span>
        </output>
        <pre className="payload"><code>{`{ "success": true, "value": ${value} }`}</code></pre>
        <div className="explanation">
          <h3>{title}</h3>
          <p>{t[scenario + 'Detail']}</p>
        </div>
        <div className="links">
          <LinkButton href={paper}>{t.paper}<ArrowUpRight /></LinkButton>
          <LinkButton href={source}>{t.source}<ArrowUpRight /></LinkButton>
        </div>
      </div>
    </div>
  </section>;
}

function Install({ t }) {
  const [feedback, setFeedback] = useState('');
  const commandBlock = useRef(null);

  async function copyCommands() {
    try {
      await navigator.clipboard.writeText(commands);
      setFeedback('copied');
    } catch {
      const selection = getSelection();
      const range = document.createRange();
      range.selectNodeContents(commandBlock.current);
      selection.removeAllRanges();
      selection.addRange(range);
      setFeedback('selected');
    }
  }

  return <section id="install" className="install section wrap" aria-labelledby="install-title">
    <div className="install-copy">
      <h2 id="install-title">{t.start}</h2>
      <p>{t.requirements}</p>
      <p className="privacy">{t.privacy}</p>
    </div>
    <div className="terminal">
      <pre ref={commandBlock}><code>{commands}</code></pre>
      <Button type="button" className="button terminal-copy" hoverScale={1} tapScale={0.97} onClick={copyCommands}>
        {feedback === 'copied' ? <Check /> : <Clipboard />}{feedback === 'copied' ? t.copied : t.copy}
      </Button>
      <span role="status" className={feedback === 'selected' ? 'copy-message' : 'sr-only'}>{feedback && t[feedback]}</span>
    </div>
  </section>;
}

function Home() {
  const [locale, setLocale] = useState(() => new URLSearchParams(location.search).get('lang') === 'zh-CN' ? 'zh-CN' : 'en');
  const reduced = useReducedMotion();
  const t = copy[locale];
  const chinese = locale === 'zh-CN';

  useEffect(() => {
    document.documentElement.lang = locale;
    document.title = t.title;
    document.querySelector('meta[name="description"]').content = t.description;
  }, [locale, t]);

  useEffect(() => {
    const target = document.getElementById(location.hash.slice(1));
    target?.scrollIntoView({ behavior: 'instant' });
  }, []);

  function changeLanguage(value) {
    if (!value || value === locale) return;
    const url = new URL(location.href);
    if (value === 'en') url.searchParams.delete('lang');
    else url.searchParams.set('lang', value);
    history.replaceState(null, '', url);
    setLocale(value);
  }

  return <MotionConfig reducedMotion="user">
    <a className="skip" href="#main">{t.skip}</a>
    <header className="header">
      <div className="bar wrap">
        <Brand />
        <nav aria-label={t.navigation}>
          <LinkButton href="#tour" className="nav-link">{t.walkthrough}</LinkButton>
          <LinkButton href="#install" className="nav-link">{t.install}</LinkButton>
          <LinkButton href={repository} className="nav-link github">GitHub <ArrowUpRight /></LinkButton>
        </nav>
        <ToggleGroup.Root type="single" value={locale} onValueChange={changeLanguage} className="segments language" aria-label={t.language}>
          {langs.map(([value, label]) => <ToggleGroup.Item key={value} value={value} lang={value} className="segment"
            aria-label={value === 'en' ? 'English' : '简体中文'}>{label}</ToggleGroup.Item>)}
        </ToggleGroup.Root>
      </div>
      {!reduced && <ScrollProgressProvider global>
        <ScrollProgress aria-hidden="true" mode="scaleX" className="scroll-progress" />
      </ScrollProgressProvider>}
    </header>
    <main id="main" tabIndex={-1}>
      <section className="hero">
        <div className="hero-layout wrap">
          <div className="hero-copy">
            <h1><span>{t.headline[0]}</span><span>{t.headline[1]}</span></h1>
            <p>{t.intro}</p>
            <div className="hero-actions">
              <LinkButton href="#tour" className="button primary">{t.tryDemo}<ArrowDown /></LinkButton>
              <LinkButton href="#install" className="button secondary">{t.installAction}<ArrowDownRight /></LinkButton>
            </div>
          </div>
          <figure className="hero-preview">
            <div className="preview-frame">
              <img src={chinese ? './images/home-workbench-zh.webp' : './images/home-workbench-en.webp'}
                width="1160" height="930" fetchPriority="high" alt={t.screenshotAlt} />
            </div>
            <figcaption>{t.screenshot}</figcaption>
          </figure>
        </div>
      </section>
      <Walkthrough t={t} />
      <section className="workflow section" id="workspace" aria-labelledby="workflow-title">
        <div className="workflow-layout wrap">
          <div className="section-heading">
            <h2 id="workflow-title">{t.workflowTitle}</h2>
            <p>{t.workflowIntro}</p>
          </div>
          <ol>
            {t.workflow.map(([title, description], index) => <li key={index}>
              <span className="step-number" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
              <div><h3>{title}</h3><p>{description}</p></div>
            </li>)}
          </ol>
        </div>
      </section>
      <Install t={t} />
    </main>
    <footer className="footer">
      <div className="wrap footer-content">
        <Brand />
        <div className="links">
          <LinkButton href={repository + (chinese ? '/blob/main/README.zh-CN.md' : '#readme')}>{t.docs}</LinkButton>
          <LinkButton href={repository + '/releases'}>{t.releases}</LinkButton>
          <LinkButton href={repository + '/issues'}>{t.issues}</LinkButton>
        </div>
      </div>
    </footer>
  </MotionConfig>;
}

createRoot(document.getElementById('root')).render(<Home />);
