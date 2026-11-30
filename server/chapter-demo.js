import { figureChapter, figureKeys } from './reading-figures.js';
import { matchesSnapshot } from './evidence.js';
import { parseDemo } from './interaction-schema.js';
import { legacySoftmaxDemo } from './legacy-softmax.js';
import { AppError } from './errors.js';

export function readChapterDemo(simulation, translate, graph) {
  if (simulation === 'softmax') return legacySoftmaxDemo(translate);
  if (!simulation || typeof simulation !== 'object') return null;
  try { return parseDemo(simulation, Array.isArray(graph?.nodes) ? graph : undefined); }
  catch (error) {
    // Historical records with partial mappings still have their chapter prose and sample trace.
    if (error instanceof AppError) return null;
    throw error;
  }
}

export function repositoryDemoBlock(section) {
  return section.repository ?? (section.graph || section.walkthrough || section.searched ? section : undefined);
}

export function needsDemoSupplement(section, kind, repo, job) {
  if (kind === 'formula' || kind === 'formula2') {
    if (!job || !figureKeys(job).includes(kind) || figureChapter(job.mode, kind) !== section.key) return false;
    const record = job.interaction.components[kind];
    if (record?.status === 'ready') return !readChapterDemo(record.data, key => key);
    return (job.formatVersion ?? 1) < 4 && (!record || record.status === 'failed');
  }
  if (kind === 'chapter') {
    return Boolean(section.sample?.length || section.simulation || section.markdown?.includes('[[PAPERMASTER_DEMO]]')) &&
      !readChapterDemo(section.simulation, key => key);
  }
  const block = kind === 'repository' && repositoryDemoBlock(section);
  if (!block) return false;
  const guide = block.walkthrough ?? block.graph;
  return !readChapterDemo(guide?.geometry, key => key) || !Array.isArray(guide?.nodes) || !guide.nodes.length ||
    guide.nodes.some(node => !node.formula || !node.quantities?.length || !node.evidence?.some(item => item.kind === 'code' && matchesSnapshot(item, repo)));
}
