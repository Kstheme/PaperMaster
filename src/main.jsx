import { DisclosureTrigger } from './disclosure-trigger.jsx';
import { Button } from '@animate-ui/react/primitives/buttons/button';
import { LibraryRail } from './library-rail.jsx';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import * as Tabs from '@animate-ui/react/primitives/radix-ui/tabs';
import { ArrowDownToLine, ArrowUpRight, BookOpen, Braces, Settings2, ChevronRight, KeyRound, Layers3, PanelLeftOpen, Plus, Search, Sparkles } from 'lucide-react';
import { api, download, markdownBlob } from './api.js';
import { Markdown } from './markdown.jsx';
import { Reader, sectionsWithDraft } from './reader.jsx';
import { ReadingFigure, ReadingSources } from './interaction-reader.jsx';
import { Followups } from './reading-tools.jsx';
const MethodWorkspace = React.lazy(() => import('./method-workspace.jsx').then(module => ({ default: module.MethodWorkspace })));
import { PaperRelationships, RelatedPapersTabLabel } from './paper-relationships.jsx';
import { ConnectionPicker, EffortField, hasModelCatalog, modelTool, paperMatches, textOnlyCli, useAction, useCodexCatalog, useConnectionChoice, useToolCatalog } from './workbench-fields.jsx';
import { FirstReading, firstReadingSkipped, rememberFirstReading } from './first-reading.jsx';
import { ZoteroImport } from './zotero-import.jsx';
import { GuidedReading, useGuidedViewport } from './guided-reading.jsx';
import { ZoteroNote } from './zotero-note.jsx';
import { figureChapter, figureKeys } from '../server/reading-figures.js';
import { LocaleProvider, translate, useLocale } from './locale.jsx';
import * as Popover from '@animate-ui/react/primitives/radix-ui/popover';
import { ThemeSelector, PreferenceGroup } from './reader-theme.jsx';
import './style.css';
import './interaction.css';
import './motion.css';

const empty = { papers: [], jobs: [], connections: [], providers: {}, modes: {} };
const active = status => ['queued', 'running'].includes(status);
const stateLabels = { queued: '等待运行', running: '正在生成', completed: '已完成', failed: '生成失败', cancelled: '已停止', interrupted: '上次中断' };
const upcomingModes = new Set(['compare', 'question']);
const incoming = new URLSearchParams(location.search);
const readingLabel = (t, mode, demoDepth) => t(demoDepth ? 'deepDemoDepth.' + demoDepth : 'mode.' + mode);

function useLibrary() {
  const [library, setLibrary] = useState(empty);
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);
  const reload = useCallback(async () => {
    const result = await api('library');
    setLibrary(result);
    setReady(true);
    return result;
  }, []);
  useEffect(() => { reload().catch(err => setError(err.message)); }, [reload]);
  const setLanguage = useCallback(language => setLibrary(current => ({ ...current, language })), []);
  const markGuideSkipped = useCallback(() => setLibrary(current => ({ ...current, firstReadingSkipped: true })), []);
  return { library, ready, error, setError, reload, setLanguage, markGuideSkipped };
}

function ImportPaper({ onPaper, onError, isMain }) {
  const [run, busy] = useAction(onError);
  const { t } = useLocale();
  return <section className="panel auxiliary-panel import">
    {isMain ? <h1>{t('importHeading')}</h1> : <h2>{t('importHeading')}</h2>}
    <label htmlFor="local-pdf">{t('choosePdf')}</label>
    <input id="local-pdf" type="file" accept=".pdf,application/pdf" disabled={busy} onChange={event => {
      const file = event.target.files[0];
      if (!file) return;
      run(async () => {
        const paper = await api('papers?name=' + encodeURIComponent(file.name), {
          method: 'POST', body: file, headers: { 'Content-Type': 'application/pdf' },
        });
        await onPaper(paper);
      });
      event.target.value = '';
    }}/>
    <form onSubmit={event => {
      event.preventDefault();
      const arxiv = new FormData(event.currentTarget).get('arxiv');
      run(async () => onPaper(await api('papers', { method: 'POST', json: { arxiv } })));
    }}>
      <label htmlFor="arxiv">{t('orArxiv')}</label>
      <div className="input-row"><input id="arxiv" name="arxiv" type="url" placeholder="https://arxiv.org/abs/…" required/>
        <Button className="primary" disabled={busy}><Plus size={15}/>{t('importAction')}</Button></div>
    </form>
    <p className="muted" role="status">{busy ? t('extracting') : t('pdfHint')}</p>
    <ZoteroImport disabled={busy} onPaper={onPaper}/>
  </section>;
}

function CodexModelField({ catalog, value, onChange }) {
  const { t } = useLocale();
  const manual = catalog.error || catalog.empty;
  return <label>{t('codexModel')}
    {manual ? <input name="model" value={value} onChange={event => onChange(event.target.value)}
      maxLength={180} placeholder={t('codexModelPlaceholder')}/>
      : <select name="model" value={value} onChange={event => onChange(event.target.value)}>
        <option value="">{t('useLocalCodex')}</option>
        {catalog.models.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
        {value && !catalog.models.some(item => item.id === value) && <option value={value}>{value}{t('configuredSuffix')}</option>}
      </select>}
    {catalog.loading && <span role="status">{t('readingCodexModels')}</span>}
  </label>;
}

function ListedModelField({ provider, catalog, value, onChange, refresh }) {
  const { t } = useLocale();
  const detail = catalog.errorCode && t(catalog.errorCode);
  return <>
    <label>{t('modelName')}<select name="model" value={value} required onChange={event => onChange(event.target.value)}>
      <option value="" disabled>{catalog.loading ? t(provider === 'opencode' ? 'openCodeLoading' : 'antigravityLoading') : t('chooseConnectionModel')}</option>
      {catalog.models.map(item => <option key={item.id} value={item.id}>{item.label} · {item.id}</option>)}
      {value && !catalog.models.some(item => item.id === value) && <option value={value} disabled>{value}{t('configuredSuffix')}</option>}
    </select></label>
    <div className="actions">
      <span className="muted" role="status">{(detail && detail !== catalog.errorCode ? detail : catalog.error) || (catalog.version && t('openCodeVersion', catalog))}</span>
      <Button type="button" disabled={catalog.loading} onClick={refresh}>{t('refreshModelList')}</Button>
    </div>
  </>;
}

function ClaudeModelField({ catalog, value, onChange, refresh }) {
  const { t } = useLocale();
  const [manual, setManual] = useState(false);
  const detail = catalog.errorCode && t(catalog.errorCode);
  const showInput = manual || !catalog.models.length;
  return <>
    <label>{t('modelName')}
      {showInput ? <input name="model" value={value} maxLength={180} placeholder={t('claudeLocalModel')}
        onChange={event => onChange(event.target.value)}/>
        : <select name="model" value={value} onChange={event => onChange(event.target.value)}>
          <option value="">{t('claudeLocalModel')}</option>
          {catalog.models.map(item => <option key={item.id} value={item.id}>{item.label === item.id ? item.id : `${item.label} · ${item.id}`}</option>)}
          {value && !catalog.models.some(item => item.id === value) && <option value={value}>{value}{t('configuredSuffix')}</option>}
        </select>}
    </label>
    <div className="actions">
      {catalog.models.length > 0 && <Button type="button" onClick={() => setManual(value => !value)}>
        {t(manual ? 'claudeChooseListed' : 'claudeEnterModel')}
      </Button>}
      <Button type="button" disabled={catalog.loading} onClick={refresh}>{t('refreshModelList')}</Button>
      <span className="muted" role="status">{catalog.loading ? t('claudeLoadingModels')
        : (detail && detail !== catalog.errorCode ? detail : catalog.error) || (catalog.empty ? t('claude_catalog') : '')}</span>
    </div>
  </>;
}

function ProviderForm({ library, catalog, listedCatalog, refreshListed, provider, setProvider, onSaved }) {
  const [toolModel, setToolModel] = useState('');
  const [effort, setEffort] = useState('default');
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [run, busy] = useAction(setError);
  const [keyMode, setKeyMode] = useState('key');
  const { language, t } = useLocale();
  const definition = library.providers[provider];
  const tool = modelTool(provider);
  const listed = hasModelCatalog(provider);
  const claudeCode = provider === 'claude-code';
  const useLocalClaude = claudeCode && keyMode === 'local';
  const changeModel = value => { setToolModel(value); setEffort('default'); };
  return <section className="panel auxiliary-panel">
    <h2>{t('modelConnection')}</h2>
    <form className="settings-form" onSubmit={event => {
      event.preventDefault();
      const form = event.currentTarget;
      const config = Object.fromEntries(new FormData(form));
      setFeedback('');
      if (config.provider === 'codex') config.model = config.model.trim();
      run(async () => {
        const connection = await api('connections', { method: 'POST', json: config });
        form.reset();
        changeModel('');
        await onSaved(connection);
        setFeedback('connectionAdded');
      });
    }}>
      <label>{t('accessMethod')}<select name="provider" value={provider} onChange={event => {
        const next = event.target.value;
        setProvider(next);
        setKeyMode(next === 'claude-code' ? 'local' : 'key');
        changeModel('');
        setFeedback('');
        setError('');
      }}>
        {Object.entries(library.providers).map(([id]) => <option key={id} value={id}>{t('provider.' + id)}</option>)}
      </select></label>
      <label>{t('connectionName')}<input name="label" placeholder={t('provider.' + provider)}/></label>
      {provider === 'codex' ? <CodexModelField catalog={catalog} value={toolModel} onChange={setToolModel}/>
        : listed ? <ListedModelField provider={provider} catalog={listedCatalog} value={toolModel} onChange={changeModel} refresh={refreshListed}/>
        : useLocalClaude ? <ClaudeModelField catalog={listedCatalog} value={toolModel} onChange={changeModel} refresh={refreshListed}/>
        : <label>{t('modelName')}<input key={provider} name="model" required maxLength={180}
          placeholder={claudeCode ? 'sonnet' : t('modelNamePlaceholder')}/></label>}
      {tool && <>
        <EffortField connection={{ provider, model: toolModel }} catalog={tool === 'codex' ? catalog : listedCatalog} value={effort} onChange={setEffort} localize label={t('defaultEffortLabel')}/>
        {tool === 'codex' ? <p className="muted">{t('codexCliHint')} <code>codex login</code>{language === 'en' ? '.' : '。'}</p>
          : <p className="muted">{t('openCodeHint')}</p>}
      </>}
      {useLocalClaude && <p className="muted">{t('claudeCodeHint')}</p>}
      {provider === 'antigravity' && <p className="muted">{t('antigravityHint')}</p>}
      {provider === 'compatible' && <label>Base URL<input name="base" type="url" required placeholder="https://example.com/v1"/></label>}
      {!tool && provider !== 'antigravity' && <>
        <label>{t('credentialSource')}<select name="credentialSource" value={keyMode} onChange={event => setKeyMode(event.target.value)}>
          {claudeCode && <option value="local">{t('claudeLocalCredential')}</option>}
          <option value="key">{t('systemCredential')}</option><option value="env">{t('envVar')}</option>
        </select></label>
        {!useLocalClaude && (keyMode === 'key'
          ? <label>API Key<input type="password" autoComplete="off" name="key" required/></label>
          : <label>{t('envVarName')}<input key={provider} name="env" defaultValue={definition?.env} required/></label>)}
      </>}
      <div className="actions"><Button className="primary" disabled={busy || !definition ||
        (listed && !listedCatalog.models.some(item => item.id === toolModel))}>{t('addConnection')}</Button></div>
    </form>
    {error && <p role="alert" className="error">{error}</p>}
    {feedback && <p role="status" className="message">{t(feedback)}</p>}
  </section>;
}

function ToolModelEditor({ connection, catalog, refresh, onSaved, onError }) {
  const [model, setModel] = useState(connection.model || '');
  const [effort, setEffort] = useState(connection.effort || 'default');
  const [run, busy] = useAction(onError);
  const { t } = useLocale();
  const provider = connection.provider;
  const listed = hasModelCatalog(provider);
  const useLocalClaude = provider === 'claude-code' && connection.credential === 'local';
  return <form className="codex-model-editor" onSubmit={event => {
    event.preventDefault();
    run(async () => {
      const updated = await api(`connections/${connection.id}`, { method: 'PATCH', json: { model: model.trim(), effort } });
      await onSaved(updated);
    });
  }}>
    {listed ? <ListedModelField provider={provider} catalog={catalog} value={model} refresh={refresh}
      onChange={value => { setModel(value); setEffort('default'); }}/>
      : provider === 'codex' ? <CodexModelField catalog={catalog} value={model} onChange={setModel}/>
      : useLocalClaude ? <ClaudeModelField catalog={catalog} value={model} onChange={setModel} refresh={refresh}/>
      : <label>{t('modelName')}<input name="model" value={model} required maxLength={180}
        onChange={event => setModel(event.target.value)}/></label>}
    <EffortField connection={{ ...connection, model }} catalog={catalog} value={effort} onChange={setEffort} localize label={t('defaultEffortLabel')}/>
    <Button disabled={busy || (listed && !catalog.models.some(item => item.id === model)) ||
      (model.trim() === (connection.model || '') && effort === (connection.effort || 'default'))}>{t('saveModelSettings')}</Button>
  </form>;
}

function Connections({ library, onSaved, onUpdated, onError }) {
  const [run, busy] = useAction(onError);
  const [probe, setProbe] = useState(null);
  const [revision, setRevision] = useState(0);
  const [listedRevision, setListedRevision] = useState(0);
  const [provider, setProvider] = useState('codex');
  const catalog = useCodexCatalog(true, revision);
  const openCodeCatalog = useToolCatalog(provider === 'opencode' || library.connections.some(item => item.provider === 'opencode')
    ? 'opencode' : undefined, listedRevision);
  const antigravityCatalog = useToolCatalog(provider === 'antigravity' || library.connections.some(item => item.provider === 'antigravity')
    ? 'antigravity' : undefined, listedRevision);
  const claudeCatalog = useToolCatalog(provider === 'claude-code' || library.connections.some(item =>
    item.provider === 'claude-code' && item.credential === 'local') ? 'claude-code' : undefined, listedRevision);
  const refreshListed = () => setListedRevision(value => value + 1);
  const listedCatalog = id => ({ antigravity: antigravityCatalog, opencode: openCodeCatalog, 'claude-code': claudeCatalog })[id];
  const { t } = useLocale();
  const catalogMessage = catalog.empty ? t('codexNoModels') : catalog.error;
  return <>
    {catalogMessage && <div className="actions catalog-error" role="status">
      <p className="muted">{t('codexManual', { error: catalogMessage })}</p>
      <Button onClick={() => setRevision(value => value + 1)}>{t('refreshModelList')}</Button>
    </div>}
    <div className="two-panels">
      <ProviderForm library={library} catalog={catalog} listedCatalog={listedCatalog(provider)} refreshListed={refreshListed}
        provider={provider} setProvider={setProvider} onSaved={onSaved}/>
    <section className="panel auxiliary-panel">
      <h2>{t('addedConnections')}</h2>
      {library.connections.length === 0 && <p className="muted">{t('addConnectionHint')}</p>}
      {library.connections.length > 0 && !library.defaultConnection &&
        <p className="muted">{t('noDefaultConnection')}</p>}
      <ul className="connection-list">{library.connections.map(connection => <li key={connection.id}>
        <div><strong>{connection.label}</strong> <small>{connection.id === library.defaultConnection ? t('defaultBadge') : ''}</small><p className="muted">{connection.model || t('localConfiguredModel')}</p></div>
        <div className="actions">
          <Button disabled={busy} onClick={() => run(async () => {
            setProbe({ key: 'checkingConnection', label: connection.label });
            try {
              const report = await api(`connections/${connection.id}/check`, { method: 'POST' });
              const limit = report.limits?.primary;
              setProbe(report.mode === 'chatgpt'
                ? (limit?.usedPercent != null
                  ? { key: 'chatgptSignedIn', label: connection.label, percent: limit.usedPercent }
                  : { key: 'chatgptUsageUnknown', label: connection.label })
                : { key: report.mode === 'opencode' ? 'openCodeReady' : 'modelResponded',
                  label: connection.label, model: report.model, version: report.version });
            } catch (error) { setProbe(null); throw error; }
          })}>{t('checkConnection')}</Button>
          <Button disabled={busy || connection.id === library.defaultConnection} onClick={() => run(async () => {
            await api('connections/default', { method: 'PUT', json: { connectionId: connection.id } });
            await onSaved(connection);
          })}>{t('setDefault')}</Button>
          <Button disabled={busy} onClick={() => {
            if (!confirm(t('deleteConnectionConfirm', { label: connection.label }))) return;
            run(async () => {
              const wasDefault = connection.id === library.defaultConnection;
              await api(`connections/${connection.id}`, { method: 'DELETE' });
              setProbe({ key: wasDefault ? 'deletedDefaultConnection' : 'deletedConnection' });
              await onUpdated();
            });
          }}>{t('deleteConnection')}</Button>
        </div>
        {(modelTool(connection.provider) || textOnlyCli(connection.provider)) && <ToolModelEditor key={connection.model} connection={connection}
          catalog={connection.provider === 'codex' ? catalog : listedCatalog(connection.provider)} refresh={refreshListed} onSaved={onUpdated} onError={onError}/>}
      </li>)}</ul>
      <p className="muted" role="status">{probe ? t(probe.key, probe) : ''}</p>
    </section>
    </div>
  </>;
}

function StartReading({ paper, initialVersionId, library, connection, setConnection, onJob, onChanged, onError }) {
  const [mode, setMode] = useState('');
  const [version, setVersion] = useState(initialVersionId || paper.versionId);
  const [focus, setFocus] = useState('');
  const [others, setOthers] = useState([]);
  const [repo, setRepo] = useState(null);
  const [interactive, setInteractive] = useState(true);
  const [demoDepth, setDemoDepth] = useState('core');
  const [sendImages, setSendImages] = useState(true);
  const [effort, setEffort] = useState('connection');
  const chosenConnection = library.connections.find(item => item.id === connection);
  const canSendImages = !textOnlyCli(chosenConnection?.provider);
  const catalog = useToolCatalog(mode ? modelTool(chosenConnection?.provider) : undefined);
  const [run, busy] = useAction(onError);
  const [repoRun, repoBusy] = useAction(onError);
  const { t } = useLocale();
  const connectionLabels = { label: t('connection'), placeholder: t('chooseConnection'), localModel: t('localModel') };
  const selectedVersion = paper.versions.some(item => item.id === version) ? version : paper.versionId;
  const canUseInteractive = ['skim', 'deep', 'repo'].includes(mode);
  const selectedRepo = repo ?? paper.repos.at(-1)?.id ?? '';
  const addRepo = mode === 'repo' && (!selectedRepo || selectedRepo === 'new');
  const usedRepo = selectedRepo === 'new' ? '' : selectedRepo;
  return <>
    <section className="panel reading-launch">
      <h2>{t('chooseMode')}</h2>
      <div className="mode-grid">{Object.entries(library.modes).map(([key]) => {
        const upcoming = upcomingModes.has(key);
        return <Button key={key} type="button" disabled={upcoming} aria-pressed={upcoming ? undefined : mode === key}
          onClick={() => { setMode(key); setFocus(''); }}>
          <strong>{t('mode.' + key)}{!upcoming && <ArrowUpRight size={16} aria-hidden="true"/>}</strong>
          <span>{upcoming ? t('comingSoon') : t('blurb.' + key)}</span>
        </Button>;
      })}</div>
      {mode && <form className="settings-form" onSubmit={event => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        run(async () => {
          const papers = [{ id: paper.id, versionId: selectedVersion }];
          if (mode === 'compare') papers.push(...others.map(id => ({ id })));
          let repoId = usedRepo;
          if (addRepo) {
            const result = await api('papers/' + paper.id + '/repo', { method: 'POST',
              json: { url: form.get('repoUrl'), ref: form.get('repoRef') } });
            repoId = result.id;
            setRepo(repoId);
            await onChanged();
          }
          const readingOptions = mode === 'guided' ? { guidedVersion: 1 } : mode === 'deep' ? {
            demoDepth, repoId, sendImages: demoDepth !== 'text' && canSendImages && sendImages,
          } : {
            repoId, interactive: canUseInteractive && interactive, sendImages: canUseInteractive && interactive && canSendImages && sendImages,
          };
          onJob(await api('jobs', { method: 'POST', json: { mode, papers, focus, connectionId: connection, effort, ...readingOptions } }));
        });
      }}>
        <div className="input-row">
          <ConnectionPicker library={library} value={connection} onChange={setConnection} {...connectionLabels}/>
          <label>{t('paperVersion')}<select value={selectedVersion} onChange={event => setVersion(event.target.value)}>{paper.versions.map(item =>
            <option key={item.id} value={item.id}>{item.arxivVersion || item.name} · {t('pageCount', { count: item.pages })}</option>)}</select></label>
        </div>
        <EffortField connection={chosenConnection} catalog={catalog} value={effort} onChange={setEffort} inherit localize label={t('effort')}/>
        {mode === 'compare' && <fieldset><legend>{t('compareLegend')}</legend>
          {library.papers.filter(item => item.id !== paper.id).map(item => <label className="check" key={item.id}>
            <input type="checkbox" checked={others.includes(item.id)} onChange={event => setOthers(current =>
              event.target.checked ? [...current, item.id] : current.filter(id => id !== item.id))}/>{item.title}</label>)}
          {library.papers.length < 2 && <p className="muted">{t('needSecondPaper')}</p>}
        </fieldset>}
        {mode === 'repo' && <fieldset className="repo-start">
          <legend>{t('repoLegend')}</legend>
          <label>{t('repoSnapshot')}<select value={addRepo ? 'new' : usedRepo} onChange={event => setRepo(event.target.value)} disabled={busy}>
            {paper.repos.map(item => <option key={item.id} value={item.id}>{item.url.split('/').slice(-2).join('/')} · {item.commit.slice(0, 8)}</option>)}
            <option value="new">{t('linkNewRepo')}</option>
          </select></label>
          {addRepo && <div className="input-row">
            <label>{t('repoUrl')}<input name="repoUrl" type="url" placeholder="https://github.com/owner/repo" required disabled={busy}/></label>
            <label>{t('repoRef')}<input name="repoRef" maxLength={120} placeholder={t('defaultBranch')} disabled={busy}/></label>
          </div>}
          <p className="muted">{t('repoHint')}</p>
        </fieldset>}
        {canUseInteractive && mode !== 'repo' && paper.repos.length > 0 && <label>{t('referenceRepo')}<select value={usedRepo} onChange={event => setRepo(event.target.value)}>
          <option value="">{t('paperOnly')}</option>{paper.repos.map(item =>
            <option key={item.id} value={item.id}>{item.url.split('/').at(-1)} · {item.commit.slice(0, 8)}</option>)}</select></label>}
        <label>{mode === 'question' ? t('yourQuestion') : t('focusOptional')}
          <textarea rows="2" value={focus} onChange={event => setFocus(event.target.value)} maxLength={4000} required={mode === 'question'}/>
        </label>
        {mode === 'deep' && <div className="interactive-options">
          <label>{t('deepDemoDepth')}<select value={demoDepth} onChange={event => setDemoDepth(event.target.value)} disabled={busy}>
            {['text', 'core', 'full'].map(value => <option key={value} value={value}>{t('deepDemoDepth.' + value)}</option>)}
          </select></label>
          <p className="muted">{t('deepDemoHint.' + demoDepth)}</p>
          {demoDepth !== 'text' && canSendImages && <ImagePreference checked={sendImages} onChange={setSendImages}/>}
        </div>}
        {canUseInteractive && mode !== 'deep' && <div className="interactive-options">
          <label className="check"><input type="checkbox" checked={interactive} onChange={event => setInteractive(event.target.checked)}/>{t('interactiveFigures')}</label>
          {interactive && canSendImages && <ImagePreference checked={sendImages} onChange={setSendImages}/>}
        </div>}
        <div className="actions"><Button className="primary" disabled={busy || repoBusy || !connection || (mode === 'compare' && others.length === 0)}>
          <Sparkles size={15}/>{busy && mode === 'repo' ? t('preparingReading')
            : t('startMode', { mode: readingLabel(t, mode, mode === 'deep' ? demoDepth : undefined) })}</Button></div>
      </form>}
    </section>
    {mode !== 'repo' && mode !== 'guided' && <details className="panel"><DisclosureTrigger>{t('linkPublicRepo')}{paper.repos.length ? t('snapshotCount', { count: paper.repos.length }) : ''}</DisclosureTrigger>
      <form className="settings-form" onSubmit={event => {
        event.preventDefault();
        const form = event.currentTarget;
        const data = Object.fromEntries(new FormData(form));
        repoRun(async () => {
          const result = await api(`papers/${paper.id}/repo`, { method: 'POST', json: data });
          setRepo(result.id);
          form.reset();
          await onChanged();
        });
      }}>
        <label>{t('repoHome')}<input name="url" required type="url" placeholder="https://github.com/owner/repo"/></label>
        <label>{t('repoRef')}<input name="ref" placeholder={t('defaultBranch')}/></label>
        <div className="actions"><Button disabled={repoBusy}><Braces size={15}/>{repoBusy ? t('readingSnapshotBusy') : t('readingSnapshot')}</Button></div>
      </form>
      {paper.repos.map(item => <p key={item.id} className="muted"><a href={item.url + '/tree/' + item.commit} target="_blank" rel="noreferrer">{item.url} · {item.commit.slice(0, 10)}</a></p>)}
    </details>}
  </>;
}

function ImagePreference({ checked, onChange }) {
  const { t } = useLocale();
  return <label className="check"><input type="checkbox" checked={checked} onChange={event => onChange(event.target.checked)}/>
    {t('allowImages')}</label>;
}

function Note({ paper, jobs, onError, revisionSignal, preferredVersion }) {
  const [text, setText] = useState('');
  const [version, setVersion] = useState(null);
  const [saved, setSaved] = useState('');
  const [message, setMessage] = useState('');
  const [selection, setSelection] = useState(null);
  const [proposal, setProposal] = useState(null);
  const [candidate, setCandidate] = useState('');
  const [run, busy] = useAction(onError);
  const { t } = useLocale();
  const path = `papers/${paper.id}/note`;
  const snippets = jobs.filter(job => job.status === 'completed' && job.mode !== 'compare' && job.references[0]?.id === paper.id)
    .flatMap(job => job.sections.map(section => ({ value: job.id + ':' + section.key, label: section.title })));
  const load = useCallback(async () => {
    const note = await api(path);
    setText(note.markdown); setSaved(note.markdown); setVersion(note.revision);
  }, [path]);
  useEffect(() => { load().catch(error => onError(error.message)); }, [load, onError, revisionSignal]);
  return <section className="panel auxiliary-panel">
    <h2>{t('tabNote')}</h2>
    <label htmlFor="note-text" className="muted">Markdown</label>
    <textarea id="note-text" className="note-editor" rows="16" value={text} disabled={version === null}
      onSelect={event => {
        const { selectionStart: start, selectionEnd: end } = event.target;
        if (start < end) setSelection({ start, end, target: event.target.value.slice(start, end) });
      }}
      onChange={event => { setText(event.target.value); setMessage(''); setSelection(null); setProposal(null); }}/>
    <div className="actions">
      <Button className="primary" disabled={busy || text === saved || !version} onClick={() => run(async () => {
        const note = await api(path, { method: 'PUT', json: { markdown: text, revision: version } });
        setVersion(note.revision); setSaved(note.markdown); setMessage('noteSaved');
      })}>{t('saveNote')}</Button>
      <Button onClick={() => download(markdownBlob(text), paper.title + '.md')}><ArrowDownToLine size={15}/>{t('exportMarkdown')}</Button>
      <Button disabled={busy} onClick={() => {
        if (text === saved || confirm(t('reloadConfirm'))) run(load);
      }}>{t('reloadNote')}</Button>
      <span className="muted" role="status">{message ? t(message) : (text !== saved && t('unsavedEdits'))}</span>
    </div>
    {saved && <details className="note-render"><DisclosureTrigger>{t('viewSavedNote')}</DisclosureTrigger><Markdown>{saved}</Markdown></details>}
    <ZoteroNote paper={paper} preferredVersion={preferredVersion} disabled={busy || !version || text !== saved || !saved.trim()}/>
    {snippets.length > 0 && <details className="replace">
      <DisclosureTrigger>{t('replaceSnippet')}</DisclosureTrigger>
      <p className="muted">{t('replaceHint')}</p>
      <div className="actions"><select aria-label={t('replaceSource')} value={candidate} onChange={event => { setCandidate(event.target.value); setProposal(null); }}>
        <option value="">{t('chooseSection')}</option>{snippets.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
      </select>
      <Button disabled={!selection || !candidate || busy} onClick={() => run(async () => {
        const [jobId, key] = candidate.split(':');
        const result = await api('jobs/' + jobId);
        const snippet = result.sections.find(section => section.key === key);
        if (snippet?.markdown) setProposal({ ...selection, replacement: snippet.markdown });
      })}>{t('previewReplace')}</Button></div>
      {proposal && <div className="proposal">
        <h3>{t('originalSnippet')}</h3><pre>{proposal.target}</pre>
        <h3>{t('proposedReplacement')}</h3><Markdown>{proposal.replacement}</Markdown>
        <Button onClick={() => {
          if (text.slice(proposal.start, proposal.end) !== proposal.target) return onError(t('selectionChanged'));
          setText(text.slice(0, proposal.start) + proposal.replacement + text.slice(proposal.end));
          setProposal(null); setSelection(null); setMessage('appliedToEditor');
        }}>{t('applyToEditor')}</Button>
      </div>}
    </details>}
  </section>;
}

const showSections = job => job.sections.filter(item => item.key !== 'questions');

function RepositoryPanel({ paperId, repoId, onError, panelId, onAsk, section }) {
  const [content, setContent] = useState(null);
  const [filename, setFilename] = useState('');
  useEffect(() => {
    let ignore = false;
    api(`papers/${paperId}/repo/${repoId}`).then(result => {
      if (!ignore) { setContent(result); setFilename(result.files[0]?.name || ''); }
    }).catch(error => { if (!ignore) onError(error.message); });
    return () => { ignore = true; };
  }, [paperId, repoId, onError]);
  if (!content) return null;
  const file = content.files.find(item => item.name === filename);
  const base = content.repo.url + '/blob/' + content.repo.commit + '/';
  return <details className="panel" id={panelId}>
    <DisclosureTrigger><Braces size={14}/> 仓库总览</DisclosureTrigger>
    <p className="muted">提交 {content.repo.commit.slice(0, 12)} · 展示本次读到的文件片段</p>
    <p><a href={content.repo.url + '/tree/' + content.repo.commit} target="_blank" rel="noreferrer">打开固定提交的目录与入口</a></p>
    {content.repo.sourceIndex?.length > 0 && <p className="muted">源码目录 · {[...new Set(content.repo.sourceIndex.map(name => name.includes('/') ? name.split('/')[0] + '/' : name))].slice(0, 12).join(' · ')}</p>}
    <label>文件<select value={filename} onChange={event => setFilename(event.target.value)}>
      {content.files.map(item => <option key={item.name} value={item.name}>{item.name}</option>)}
    </select></label>
    {file && <><a href={base + file.name.split('/').map(encodeURIComponent).join('/')} target="_blank" rel="noreferrer">查看 GitHub 文件</a>
      <pre key={file.name} className="file-code" onMouseUp={event => {
        const selection = window.getSelection();
        if (selection && event.currentTarget.contains(selection.anchorNode) && event.currentTarget.contains(selection.focusNode)) {
          event.currentTarget.dataset.selected = selection.toString();
        }
      }}>{file.content}</pre>
      {onAsk && section && <Button onClick={event => {
        const selected = event.currentTarget.previousElementSibling.dataset.selected;
        onAsk({ section: section.key, title: section.title, repoId, file: file.name,
          text: [file.name, selected || file.content.slice(0, 1600)].join('\n') });
      }}>追问此代码摘录</Button>}</>}
  </details>;
}

function JobView({ job, paper, library, onJob, onError, onNote }) {
  const [resumeConnection, setResumeConnection] = useConnectionChoice(library, job.connectionId);
  const [resumeEffort, setResumeEffort] = useState(job.effort || 'connection');
  const linkedFollowup = incoming.get('job') === job.id && incoming.has('thread');
  const sidebarKey = 'papermaster.followup.open.' + job.id;
  const floatingKey = 'papermaster.followup.floating';
  const [followupsOpen, setFollowupsOpen] = useState(() => linkedFollowup || localStorage.getItem(sidebarKey) === '1');
  const [followupsFloating, setFollowupsFloating] = useState(() => localStorage.getItem(floatingKey) === '1');
  const [intent, setIntent] = useState(null);
  const [chapter, setChapter] = useState(() => localStorage.getItem('papermaster.chapter.' + job.id));
  const followupToggle = useRef(null);
  const [statusMessage, setStatusMessage] = useState('');
  const [sendImages, setSendImages] = useState(true);
  const canSendImages = !textOnlyCli(library.connections.find(item => item.id === job.connectionId)?.provider);
  const [run, busy] = useAction(onError);
  const canResume = ['failed', 'cancelled', 'interrupted'].includes(job.status);
  const path = `jobs/${job.id}`;
  const guided = job.guidedVersion === 1;
  const isLesson = job.mode === 'guided' && !guided && job.status === 'completed';
  const visible = showSections(job);
  const readable = sectionsWithDraft(visible, job.draft, active(job.status));
  const canFollow = visible.some(item => item.markdown);
  const currentChapter = visible.find(item => item.key === chapter && item.markdown) ??
    (guided ? visible.find(item => item.markdown) : undefined);
  const figures = job.interaction ? Object.groupBy(figureKeys(job), key => figureChapter(job, key)) : undefined;
  const paperSources = job.paperSources?.length ? job.paperSources : job.interaction?.sources || [];
  const canUpgrade = !guided && !active(job.status) && (job.mode === 'repo' ? (!job.repoWalkthroughVersion || !job.interaction)
    : ['skim', 'deep', 'guided'].includes(job.mode) && !(job.formatVersion >= 4));
  const repo = paper.repos.find(item => item.id === job.repoId) ?? job.discoveredRepository;
  const resumeModel = library.connections.find(item => item.id === resumeConnection);
  const catalog = useToolCatalog(canResume ? modelTool(resumeModel?.provider) : undefined);
  const { t } = useLocale();
  const connectionLabels = { label: t('connection'), placeholder: t('chooseConnection'), localModel: t('localModel') };
  const overviewId = 'repo-overview-' + job.id;
  const defaultRepo = repo || paper.repos.at(-1);
  const repositoryPanel = !guided && defaultRepo && job.mode !== 'compare' &&
    <RepositoryPanel paperId={paper.id} repoId={defaultRepo.id} onError={onError}
      panelId={overviewId} onAsk={openFollowup} section={visible[0]}/>;

  function openFollowup(position) {
    setIntent({ position });
    toggleFollowups(true);
  }
  function toggleFollowups(open) {
    setFollowupsOpen(open);
    localStorage.setItem(sidebarKey, open ? '1' : '0');
    if (!open) followupToggle.current?.focus({ preventScroll: true });
  }
  function toggleFollowupsFloating(next) {
    setFollowupsFloating(next);
    localStorage.setItem(floatingKey, next ? '1' : '0');
  }
  function append(section) {
    run(async () => {
      await api(`papers/${paper.id}/append`, { method: 'POST', json: { jobId: job.id, section } });
      setStatusMessage(t('addedToNote'));
      onNote();
    });
  }
  const [supplementStates, setSupplementStates] = useState({});
  const supplements = !active(job.status) && job.references.length === 1 && ['skim', 'deep', 'guided', 'repo'].includes(job.mode) && {
    records: job.demoSupplements, states: supplementStates,
    picker: !library.connections.some(item => item.id === job.connectionId) &&
      <ConnectionPicker library={library} value={resumeConnection} onChange={setResumeConnection} {...connectionLabels}/>,
    async request(section, kind) {
      const slot = section + '/' + kind;
      const update = state => setSupplementStates(previous => ({ ...previous, [slot]: state }));
      update({ pending: true });
      try {
        const saved = await api(path + '/demo-supplement/' + encodeURIComponent(section) + '/' + kind, {
          method: 'POST', json: { connectionId: resumeConnection },
        });
        update({ saved });
      } catch (error) { update({ error: error.message }); }
    },
  };
  const reader = readable.length > 0 ? <Reader key={job.id} id={job.id} sections={readable} supplements={supplements} busy={busy} repo={repo}
    paperSources={paperSources} multiPaper={job.references.length > 1}
    onTool={canFollow ? openFollowup : undefined} onChapter={setChapter}
    figures={figures} renderFigure={(name, onTool) => <ReadingFigure name={name} supplements={supplements} job={job} repo={repo} busy={busy} onNote={onNote} onTool={onTool}
      onRetry={key => run(async () => onJob(await api(path + '/component/' + key, { method: 'POST' })))}/>}
    onNote={onNote} canAppendNote={job.status === 'completed' && job.mode !== 'compare'}
    onAppend={job.status === 'completed' && job.mode !== 'compare' ? append : null}/> : null;
  return <div className={'reading-workspace' + (canFollow && followupsOpen && !followupsFloating ? ' reading-with-followups' : '')}>
    <div className="reading-main">
    <section className="run" aria-label={t('readingTask')}>
      <div className="run-info">
        <h2>{readingLabel(t, job.mode, job.interaction?.demoDepth)}</h2>
        <span className="status" data-status={job.status}>{t('status.' + job.status)}</span>
        {job.status !== 'completed' && <p className="muted">{t('sectionProgress', { done: job.completedSteps, total: job.planned.length })}</p>}
      </div>
      {active(job.status) && <div className="run-progress" role="status">
        <p className="muted">{job.onlyComponent ? t('retryingComponent') : job.planned[job.completedSteps]?.title && t('preparingSection', { title: job.planned[job.completedSteps].title })}</p>
        <progress value={job.completedSteps} max={job.planned.length} aria-label={t('generationProgress')}/>
      </div>}
      {job.error && <p className="error" role="alert">{job.error}</p>}
      <div className="actions">
        {canFollow && <Button ref={followupToggle} type="button" aria-controls={'followups-' + job.id}
          aria-expanded={followupsOpen} onClick={() => toggleFollowups(!followupsOpen)}>{t('followups')}</Button>}
        {active(job.status) && <Button disabled={busy} onClick={() => run(async () => onJob(await api(path + '/stop', { method: 'POST' })))}>{t('stopGeneration')}</Button>}
        {canResume && <>
          <ConnectionPicker library={library} value={resumeConnection} onChange={setResumeConnection} {...connectionLabels}/>
          <EffortField connection={resumeModel} catalog={catalog} value={resumeEffort} onChange={setResumeEffort} inherit localize label={t('effort')}/>
          <Button className="primary" disabled={busy || !resumeConnection} onClick={() => run(async () =>
            onJob(await api(path + '/resume', { method: 'POST', json: { connectionId: resumeConnection, effort: resumeEffort } })))}>{t('resumeWithConnection')}</Button>
        </>}
        {job.status === 'completed' && <>
          {job.mode !== 'compare' && <Button disabled={busy} onClick={() => append()}>{t('addToMainNote')}</Button>}
          <Button disabled={busy} onClick={() => run(async () => {
            const { markdown } = await api(path + '/note');
            download(markdownBlob(markdown), job.mode === 'compare' ? t('comparisonFile')
              : paper.title + ' · ' + readingLabel(t, job.mode, job.interaction?.demoDepth) + '.md');
          })}><ArrowDownToLine size={15}/>{t('exportResult')}</Button>
        </>}
        <span role="status" className="muted">{statusMessage}</span>
      </div>
    </section>
    {canUpgrade && <details className="panel upgrade-reading">
      <DisclosureTrigger>{job.mode === 'repo' ? t('upgradeRepo') : t('upgradeInteractive')}</DisclosureTrigger>
      <p className="muted">{t('upgradeHint')}</p>
      {canSendImages && <ImagePreference checked={sendImages} onChange={setSendImages}/>}
      <Button className="primary" disabled={busy} onClick={() => run(async () => onJob(await api(path + '/interactive',
        { method: 'POST', json: { sendImages: canSendImages && sendImages } })))}>{t('startGenerating')}</Button>
    </details>}
    {!job.integratedRepo && repositoryPanel}
    {isLesson ? <Exercise key={job.id} {...{ job, library, onError, reader }}/>
      : guided && job.guidedPlan ? <GuidedReading {...{ job, library, onError, onNote }} overview={reader}/> : reader}
    {job.integratedRepo && repositoryPanel}
    {!guided && <ReadingSources job={job}/>}
    </div>
    {canFollow && <Followups job={job} library={library} open={followupsOpen} floating={followupsFloating}
      onToggleFloating={toggleFollowupsFloating} onHide={() => toggleFollowups(false)}
      intent={intent} currentChapter={currentChapter && { section: currentChapter.key, title: currentChapter.title }}
      initialThread={linkedFollowup ? incoming.get('thread') : undefined} initialTurn={linkedFollowup ? incoming.get('turn') : undefined}
      onNote={onNote} onError={onError}/>}
  </div>;
}

function Exercise({ job, library, onError, reader }) {
  const { t } = useLocale();
  const [pane, setPane] = useState('demo');
  const [state, setState] = useState(null);
  const [attempt, setAttempt] = useState(null);
  const [feedback, setFeedback] = useState('');
  const [answer, setAnswer] = useState('');
  const [connection, setConnection] = useConnectionChoice(library, job.connectionId);
  const [effort, setEffort] = useState('connection');
  const model = library.connections.find(item => item.id === connection);
  const catalog = useToolCatalog(modelTool(model?.provider));
  const [run, busy] = useAction(onError);
  const root = `jobs/${job.id}`;
  const reload = useCallback(async () => {
    const next = await api(root + '/exercise');
    setState(next);
    const pending = next.attempts.find(item => active(item.status) || ['interrupted', 'cancelled', 'failed'].includes(item.status));
    if (pending && pending.id === next.attempts[0]?.id) setAttempt(await api('jobs/' + pending.id));
    else if (next.attempts[0]?.feedback) { setFeedback(next.attempts[0].feedback); setAnswer(next.attempts[0].answer); }
  }, [root]);
  useEffect(() => { reload().catch(error => onError(error.message)); }, [reload, onError]);
  const attemptId = attempt?.id;
  const inFlight = active(attempt?.status);
  useEffect(() => {
    if (!attemptId || !inFlight) return;
    let ignore = false;
    let timer;
    const poll = async () => {
      try {
        const result = await api('jobs/' + attemptId);
        if (ignore) return;
        if (result.status === 'completed') {
          await reload();
          if (!ignore) { setFeedback(result.sections[0].markdown); setAnswer(result.sections[0].passed ? '' : result.answer); }
        }
        if (ignore) return;
        setAttempt(result);
        if (active(result.status)) timer = setTimeout(poll, 850);
      } catch (error) { if (!ignore) onError(error.message); }
    };
    timer = setTimeout(poll, 500);
    return () => { ignore = true; clearTimeout(timer); };
  }, [attemptId, inFlight, reload, onError]);
  const panel = useRef(null);
  useGuidedViewport(panel, panel, root, Boolean(state));
  if (!state) return <>{reader}<p className="muted" role="status">{t('legacy.loading')}</p></>;
  const stopped = attempt && ['failed', 'interrupted', 'cancelled'].includes(attempt.status);
  return <div ref={panel} className="guided-session-body"><section className="guided-conversation" id="guided-exercise" data-demo-pane={pane}>
    <header className="guided-chat-header"><h2>{t('mode.guided')}</h2><span>{t('legacy.progress', state)}</span></header>
    <div className="guided-question-bar">
      {state.question ? <Markdown>{state.question.prompt}</Markdown> : <p>{t('legacy.finished')}</p>}
      <div className="guided-pane-switch">{['demo', 'dialogue'].map(name => <Button type="button" key={name}
        aria-pressed={pane === name} onClick={() => setPane(name)}>{t('pane.' + name)}</Button>)}</div>
    </div>
    <div className="guided-question-body">
      <div className="guided-demo-scroll">{reader}</div>
      <div className="guided-chat-scroll">
        {state.question && <p>{state.question.objective}</p>}
        {feedback && <div className="feedback"><strong>{t('legacy.previous')}</strong><Markdown>{feedback}</Markdown></div>}
        {inFlight && <p className="muted" role="status">{t('legacy.waiting')}</p>}
        {stopped && <p className="error" role="alert">{attempt.error || t('status.' + attempt.status)}</p>}
      </div>
    </div>
    {state.question && <footer className="guided-chat-footer"><form className="guided-reply" onSubmit={event => {
        event.preventDefault();
        setPane('dialogue');
        run(async () => {
          setAttempt(await api(root + '/answer', { method: 'POST', json: { questionId: state.question.id, connectionId: connection, answer, effort } }));
        });
      }}>
        <label>{t('guided.answer')}<textarea rows="4" value={answer} onChange={event => setAnswer(event.target.value)} required maxLength={6000}/></label>
        <div className="actions">
          <ConnectionPicker library={library} value={connection} onChange={setConnection}
            label={t('connection')} placeholder={t('chooseConnection')} localModel={t('localModel')}/>
          <EffortField connection={model} catalog={catalog} value={effort} onChange={setEffort} inherit localize label={t('effort')}/>
          <Button className="primary" disabled={inFlight || busy || !answer.trim() || !connection}>{t('guided.submit')}</Button>
          {inFlight ? <Button type="button" onClick={() => run(async () => setAttempt(await api(`jobs/${attemptId}/stop`, { method: 'POST' })))}>{t('guided.stop')}</Button> :
            <Button type="button" disabled={busy} onClick={() => run(async () => {
              setState(await api(root + '/skip', { method: 'POST', json: { questionId: state.question.id } }));
              setAttempt(null); setAnswer(''); setFeedback('');
            })}>{t('guided.defer')}</Button>}
          {stopped && <Button type="button" disabled={busy || !connection} onClick={() => run(async () =>
            setAttempt(await api(`jobs/${attemptId}/resume`, { method: 'POST', json: { connectionId: connection, effort } })))}>{t('guided.retryFeedback')}</Button>}
        </div>
      </form></footer>}
  </section></div>;
}

function App() {
  const { library, ready, error, setError, reload, setLanguage, markGuideSkipped } = useLibrary();
  const interfaceLanguage = library.language?.interface === 'en' ? 'en' : 'zh';
  const t = (key, vars) => translate(interfaceLanguage, key, vars);
  useEffect(() => { document.documentElement.lang = interfaceLanguage === 'en' ? 'en' : 'zh-CN'; }, [interfaceLanguage]);
  const [selected, setSelected] = useState(incoming.get('paper') || localStorage.getItem('papermaster.paper') || '');
  const [{ versionId: importedVersion, sequence: importSequence }, setImportSelection] = useState({ versionId: null, sequence: 0 });
  const [current, setCurrent] = useState(null);
  const [tab, setTab] = useState('read');
  const [query, setQuery] = useState('');
  const [connection, setConnection] = useState('');
  const [noteSignal, setNoteSignal] = useState(0);
  const [showImport, setShowImport] = useState(false);
  const [libraryHidden, setLibraryHidden] = useState(() => localStorage.getItem('papermaster.library.hidden') === '1');
  const [layoutWidth, setLayoutWidth] = useState(() => {
    const saved = localStorage.getItem('papermaster.layout.width');
    if (saved === 'comfortable' || saved === 'wide') return 'balanced';
    if (saved === 'full') return 'compact';
    return ['spacious', 'balanced', 'compact'].includes(saved) ? saved : 'balanced';
  });
  function toggleLibraryHidden(next) {
    setLibraryHidden(current => {
      const value = typeof next === 'boolean' ? next : !current;
      localStorage.setItem('papermaster.library.hidden', value ? '1' : '0');
      return value;
    });
  }
  function changeLayoutWidth(next) {
    if (!['spacious', 'balanced', 'compact'].includes(next)) return;
    setLayoutWidth(next);
    localStorage.setItem('papermaster.layout.width', next);
  }
  const [guide, setGuide] = useState('pending');
  const [guideStep, setGuideStep] = useState(0);
  const [run, busy] = useAction(setError);
  const [guideProvider, setGuideProvider] = useState('codex');
  const [guideModelRevision, setGuideModelRevision] = useState(0);
  const guideListed = useToolCatalog(guide === 'open' && (hasModelCatalog(guideProvider) || guideProvider === 'claude-code')
    ? guideProvider : undefined, guideModelRevision);
  const guideCatalog = useCodexCatalog(guide === 'open');
  const paper = library.papers.find(item => item.id === selected);
  const readingKey = importedVersion ? importedVersion + ':' + importSequence : paper?.id;
  const foundPapers = library.papers.filter(item => paperMatches(item, query));
  const pdfRequest = !importedVersion && incoming.has('pdf') && incoming.get('paper') === selected;
  const requestedPdf = pdfRequest && paper?.versions.find(item => item.id === incoming.get('pdf'));
  const visibleVersion = requestedPdf || (tab === 'result' && paper?.versions.find(item => item.id === current?.references[0]?.versionId))
    || paper?.versions.find(item => item.id === importedVersion)
    || paper?.versions.find(item => item.id === paper.versionId);
  const hasActive = active(current?.status);
  const jobId = current?.id;
  const onJob = useCallback(job => {
    setCurrent(job);
    if (job.guidedVersion === 1) localStorage.setItem('papermaster.paper', job.references[0].id);
    localStorage.setItem('papermaster.job', job.id);
    setTab('result');
    reload().catch(error => setError(error.message));
  }, [reload, setError]);
  useEffect(() => {
    if (!ready || guide !== 'pending') return;
    const existing = library.papers.length > 0 || library.jobs.length > 0;
    setGuide(existing || firstReadingSkipped(library) ? 'workbench' : 'open');
  }, [ready, guide, library.papers.length, library.jobs.length, library.firstReadingSkipped]);
  useEffect(() => {
    if (!ready || incoming.has('pdf')) return;
    const previous = incoming.get('job') || localStorage.getItem('papermaster.job');
    const job = library.jobs.find(item => item.id === previous && item.references[0]?.id === selected);
    if (job) {
      if (incoming.get('job') === job.id && incoming.get('chapter')) localStorage.setItem('papermaster.chapter.' + job.id, incoming.get('chapter'));
      api('jobs/' + job.id).then(onJob).catch(error => setError(error.message));
    }
    else if (!paper && library.papers.length) setSelected(library.papers[0].id);
  }, [ready]);
  useEffect(() => {
    if (ready) setConnection(value => library.connections.some(item => item.id === value) ? value : library.defaultConnection || '');
  }, [ready, library.defaultConnection, library.connections]);
  useEffect(() => {
    if (!jobId || !hasActive) return;
    const controller = new AbortController();
    let timer;
    let connectionError;
    const poll = async () => {
      try {
        const job = await api('jobs/' + jobId, { signal: controller.signal });
        if (controller.signal.aborted) return;
        if (connectionError) setError(error => error === connectionError ? '' : error);
        setCurrent(current => current?.id === job.id && active(current.status) ? job : current);
        if (active(job.status)) timer = setTimeout(poll, 800);
        else await reload();
      } catch (error) {
        if (!controller.signal.aborted) {
          connectionError = error.message;
          setError(connectionError);
          timer = setTimeout(poll, 2000);
        }
      }
    };
    timer = setTimeout(poll, 500);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [jobId, hasActive, reload, setError]);

  function select(id, versionId = null) {
    setSelected(id); setCurrent(null); setTab('read');
    setImportSelection(current => ({ versionId, sequence: current.sequence + 1 }));
    localStorage.setItem('papermaster.paper', id);
    localStorage.removeItem('papermaster.job');
  }

  function skipGuide(nextTab) {
    setGuide('workbench');
    if (typeof nextTab === 'string') setTab(nextTab);
    rememberFirstReading().then(markGuideSkipped).catch(() => {});
  }

  function finishGuide(job) {
    setGuide('workbench');
    onJob(job);
  }

  const guidedSession = tab === 'result' && current?.mode === 'guided' && (Boolean(current.guidedPlan) || current.status === 'completed');
  if (pdfRequest && (incoming.has('page') || !requestedPdf)) {
    const page = incoming.get('page');
    const validPage = /^[1-9]\d*$/.test(page) && Number(page) <= (requestedPdf?.pages ?? Infinity);
    return <LocaleProvider language={interfaceLanguage}><main className="pdf-evidence-page">
      {!ready ? <p role="status">{error || t('loadingPdf')}</p> : requestedPdf && validPage
        ? <PinnedPdf paper={paper} version={requestedPdf} page={page}/>
        : <p role="alert">{t('pdfUnavailable')}</p>}
    </main></LocaleProvider>;
  }
  const PaperHeader = guidedSession ? 'details' : 'header';
  return <LocaleProvider language={interfaceLanguage}><div className="workspace"
    data-empty-library={ready && !library.papers.length || undefined}
    data-library-hidden={libraryHidden && library.papers.length > 0 ? 'true' : undefined}
    data-layout-width={layoutWidth}
    data-guided-session={guidedSession || undefined}>
    <a className="skip-link" href="#paper-workspace">{t('skipToReading')}</a>
    <header className="topbar">
      <div className="brand"><span><BookOpen size={19} aria-hidden="true"/></span>PaperMaster</div>
      <nav className="actions topbar-actions" aria-label={t('workspaceTools')}>
        <Button aria-pressed={guide !== 'open' && tab === 'methods'} onClick={() => guide === 'open' ? skipGuide('methods') : setTab(tab === 'methods' ? (current ? 'result' : 'read') : 'methods')}>
          <Layers3 size={16}/>{t('methodTables')}</Button>
        <Button aria-pressed={guide === 'open' ? guideStep === 1 : tab === 'connections'} aria-label={guide !== 'open' && tab === 'connections' ? t('backToReading') : t('modelConnection')}
          title={guide !== 'open' && tab === 'connections' ? t('backToReading') : t('modelConnection')}
          onClick={() => guide === 'open' ? setGuideStep(1) : setTab(tab === 'connections' ? (current ? 'result' : 'read') : 'connections')}>
          <KeyRound size={16}/><span className="topbar-label">{guide !== 'open' && tab === 'connections' ? t('backToReading') : t('modelConnection')}</span>
        </Button>
        <Button aria-label={t('backup')} title={t('backup')} disabled={busy}
          onClick={() => run(async () => download(await api('backup', { blob: true }), 'papermaster-backup.tar.gz'))}>
          <ArrowDownToLine size={16}/><span className="topbar-label">{t('backup')}</span></Button>
        <Button className="primary" aria-expanded={guide === 'open' ? guideStep === 0 : showImport || (ready && !paper && !['connections', 'methods'].includes(tab))}
          onClick={() => guide === 'open' ? setGuideStep(0) : setShowImport(value => !value)}><Plus size={16}/>{t('importPaper')}</Button>
      </nav>
      <Popover.Root>
        <Popover.Trigger asChild>
          <Button className="preference-disclosure" type="button" aria-label={t('displayPreferences')} title={t('displayPreferences')}>
            <Settings2 size={19} aria-hidden="true"/>
          </Button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content className="display-popover" align="end" sideOffset={8} collisionPadding={12} aria-label={t('displayPreferences')}>
            <ThemeSelector/>
            <PreferenceGroup label={t('readingWidth')} name="layout-width" value={layoutWidth} onChange={changeLayoutWidth}
              options={[['spacious', t('widthSpacious')], ['balanced', t('widthBalanced')], ['compact', t('widthCompact')]]}/>
            <LanguageSettings language={library.language} busy={busy} onError={setError} onChange={async patch => {
              setLanguage(await api('settings/language', { method: 'PUT', json: patch }));
            }}/>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </header>
    <LibraryRail {...{ library, query, setQuery, foundPapers, selected, select }} onCollapse={() => toggleLibraryHidden(true)}/>
    {libraryHidden && library.papers.length > 0 && (
      <Button type="button" className="library-floating-open"
        aria-label={t('showLibrary')} title={t('showLibrary')}
        onClick={() => toggleLibraryHidden(false)}>
        <PanelLeftOpen size={18} aria-hidden="true"/>
      </Button>
    )}

    <main id="paper-workspace" tabIndex={-1}>
      {error && <div className="error global" role="alert">{error}<Button onClick={() => setError('')}>{t('close')}</Button></div>}
      {guide === 'pending' && <p role="status">{t('loadingLibrary')}</p>}
      {guide === 'open' && <FirstReading step={guideStep} onStep={setGuideStep} paper={paper} connections={library.connections}
        onSkip={skipGuide}
        importPanel={<ImportPaper isMain={false} onError={setError} onPaper={async (result, versionId) => { await reload(); select(result.id, versionId); }}/>}
        connectPanel={<ProviderForm library={library} catalog={guideCatalog} provider={guideProvider} setProvider={setGuideProvider}
          listedCatalog={guideListed} refreshListed={() => setGuideModelRevision(value => value + 1)} onSaved={async item => { await reload(); setConnection(item.id); }}/>}
        readingPanel={<StartReading key={readingKey} initialVersionId={importedVersion}
          {...{ paper, library, connection, setConnection, onJob: finishGuide, onChanged: reload, onError: setError }}/>}/>}
      {guide === 'workbench' && <>
      {(showImport || (!paper && !['connections', 'methods'].includes(tab))) && <ImportPaper isMain={!paper && tab !== 'connections'} onError={setError} onPaper={async (result, versionId) => {
        await reload(); select(result.id, versionId); setShowImport(false);
      }}/>}
      {tab === 'connections' && <Connections library={library} onError={setError} onUpdated={reload}
        onSaved={async item => { await reload(); setConnection(item.id); }}/>}
      {tab === 'methods' && <React.Suspense fallback={<p role="status">{t('loadingLibrary')}</p>}><MethodWorkspace library={library} defaultConnection={connection} onError={setError}/></React.Suspense>}
      {paper && !['connections', 'methods'].includes(tab) && <>
        <PaperHeader className={guidedSession ? 'guided-paper-details' : 'paper-header'} data-compact={tab !== 'read'}>
          {guidedSession && <DisclosureTrigger title={t('paperFacts')}><BookOpen size={16} aria-hidden="true"/>
            <h1>{paper.title}</h1><ChevronRight size={16} aria-hidden="true"/>
          </DisclosureTrigger>}
          <div className="paper-heading">
            <div className="eyebrow"><BookOpen size={14} aria-hidden="true"/>{paper.arxivId ? 'arXiv ' + paper.arxivId : t('localPaper')}</div>
            {!guidedSession && <h1>{paper.title}</h1>}
            {paper.authors && <p className="paper-authors">{paper.authors}</p>}
          </div>
          <PaperFacts paper={paper} version={visibleVersion}/>
          <div className="actions paper-actions">
            {visibleVersion?.url && <a href={visibleVersion.url} target="_blank" rel="noreferrer">{t('paperHome')} <ArrowUpRight size={14}/></a>}
            {visibleVersion && <Button onClick={() => run(async () => download(await api(`papers/${paper.id}/pdf/${visibleVersion.id}`, { blob: true }), paper.title + '.pdf'))}>
              {t('downloadOriginal')}</Button>}
            <details className="renamer"><DisclosureTrigger>{t('editTitle')}</DisclosureTrigger><form className="input-row" onSubmit={event => {
              event.preventDefault();
              const title = new FormData(event.currentTarget).get('title');
              run(async () => { await api(`papers/${paper.id}/title`, { method: 'PATCH', json: { title } }); await reload(); });
            }}><input name="title" aria-label={t('paperTitle')} defaultValue={paper.title} maxLength={255} required/><Button>{t('save')}</Button></form></details>
          </div>
        </PaperHeader>
        {requestedPdf && <PinnedPdf paper={paper} version={requestedPdf}/>}
        <Tabs.Root className="paper-workspace-tabs" value={tab} onValueChange={setTab}>
          <Tabs.List className="tabs" aria-label={t('paperWorkspace')}>
            <Tabs.Trigger value="read">{t('tabRead')}</Tabs.Trigger><Tabs.Trigger value="result" disabled={!current}>{t('tabResult')}</Tabs.Trigger>
            <Tabs.Trigger value="history">{t('tabHistory')}</Tabs.Trigger><Tabs.Trigger value="note">{t('tabNote')}</Tabs.Trigger>
            <Tabs.Trigger value="relationships"><RelatedPapersTabLabel/></Tabs.Trigger>
          </Tabs.List>
          <Tabs.Content value="read"><StartReading key={readingKey} initialVersionId={importedVersion}
            {...{ paper, library, connection, setConnection, onJob, onChanged: reload, onError: setError }}/></Tabs.Content>
          <Tabs.Content value="result">{current && <JobView key={current.id} job={current} {...{ paper, library, onJob, onError: setError, onNote: () => setNoteSignal(value => value + 1) }}/>}</Tabs.Content>
          <Tabs.Content value="history"><section className="panel">
            <h2>{t('historyHeading')}</h2>
            {library.jobs.filter(item => item.references[0]?.id === paper.id).map(item => <Button className="history" key={item.id}
              onClick={() => run(async () => onJob(await api('jobs/' + item.id)))}>
              <strong>{readingLabel(t, item.mode, item.demoDepth)}{!item.demoDepth && item.interactive && t('interactiveMark')}</strong>
              <span>{t('status.' + item.status)} · {new Date(item.updated).toLocaleString()}</span><ChevronRight size={16}/>
            </Button>)}
            {!library.jobs.some(item => item.references[0]?.id === paper.id) && <p className="muted">{t('historyEmpty')}</p>}
          </section></Tabs.Content>
          <Tabs.Content value="note"><Note key={paper.id} paper={paper} jobs={library.jobs} onError={setError} revisionSignal={noteSignal} preferredVersion={visibleVersion?.id}/></Tabs.Content>
          <Tabs.Content value="relationships"><PaperRelationships key={paper.id} paperId={paper.id} connections={library.connections}
            defaultConnection={connection}/></Tabs.Content>
        </Tabs.Root>
      </>}
      </>}
    </main>
  </div></LocaleProvider>;
}

function PaperFacts({ paper, version }) {
  const { t } = useLocale();
  if (!version) return null;
  return <dl className="paper-facts" aria-label={t('paperFacts')}>
    <div><dt>{t('version')}</dt><dd title={version.arxivVersion || version.name}>{version.arxivVersion || version.name}</dd></div>
    <div><dt>{t('pages')}</dt><dd>{version.pages}</dd></div>
    <div><dt>{t('repoSnapshots')}</dt><dd>{paper.repos.length}</dd></div>
  </dl>;
}

function PinnedPdf({ paper, version, page }) {
  const { t } = useLocale();
  const [failed, setFailed] = useState(false);
  const [href, setHref] = useState('');
  const pageNumber = /^[1-9]\d*$/.test(page || '') ? page : '1';
  useEffect(() => {
    let source;
    setFailed(false);
    setHref('');
    const controller = new AbortController();
    api('papers/' + paper.id + '/pdf/' + version.id, { blob: true, signal: controller.signal }).then(blob => {
      if (controller.signal.aborted) return;
      source = URL.createObjectURL(blob);
      setHref(source + (/^[1-9]\d*$/.test(page || '') ? '#page=' + page : ''));
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => {
      controller.abort();
      if (source) URL.revokeObjectURL(source);
    };
  }, [paper.id, version.id, page]);
  return <section className="panel">
    <h2>{t('originalEvidence')}</h2>
    <p>{version.arxivVersion || version.name}{page && t('pageSuffix', { page })}</p>
    <PdfPagePreview key={paper.id + '/' + version.id + '/' + pageNumber} paperId={paper.id} versionId={version.id} page={pageNumber}/>
    {failed ? <p role="alert">{t('pdfUnavailable')}</p> : href ? <a href={href} target="_blank" rel="noreferrer">{t('openPdf')}</a> : <p role="status">{t('loadingPdf')}</p>}
  </section>;
}

function PdfPagePreview({ paperId, versionId, page }) {
  const { t } = useLocale();
  const [preview, setPreview] = useState(null);
  useEffect(() => {
    const controller = new AbortController();
    let href;
    api(`papers/${paperId}/pdf-page/${versionId}?page=${page}`, { blob: true, signal: controller.signal }).then(blob => {
      if (!controller.signal.aborted) {
        href = URL.createObjectURL(blob);
        setPreview(href);
      }
    }).catch(() => { if (!controller.signal.aborted) setPreview(false); });
    return () => {
      controller.abort();
      if (href) URL.revokeObjectURL(href);
    };
  }, [paperId, versionId, page]);
  if (!preview) return <p role="status">{t(preview === false ? 'figureUnavailable' : 'loadingLocalFigure')}</p>;
  return <img src={preview} alt={t('guided.pdfPage', { page })} className="pinned-pdf-page"/>;
}

function LanguageSettings({ language, busy, onChange, onError }) {
  const { t } = useLocale();
  const [run, saving] = useAction(onError);
  const current = language || { interface: 'zh', generation: null };
  const languages = [['zh', '中文'], ['en', 'English']];
  return <>
    <PreferenceGroup label={t('interfaceLanguage')} name="interface" value={current.interface}
      options={languages} disabled={busy || saving} onChange={value => run(() => onChange({ interface: value }))}/>
    <PreferenceGroup label={t('generationLanguage')} name="generation" value={current.generation || 'interface'}
      options={[['interface', t('followInterface')], ...languages]} disabled={busy || saving}
      onChange={value => run(() => onChange({ generation: value === 'interface' ? null : value }))}/>
  </>;
}

createRoot(document.getElementById('root')).render(<App/>);
