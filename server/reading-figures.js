export const components = {
  graph: '原创方法架构', graphDetail: '核心机制流程', formula: '公式演算一', formula2: '公式演算二',
  main: '主结果', ablation: '关键消融',
};

export function figureKeys(job) {
  if (!job.interaction) return [];
  if (job.interaction.questionDemos) return Object.keys(job.interaction.components);
  if (job.mode === 'skim') return ['graph'];
  if (job.formatVersion < 4) return ['graph', 'formula', 'main', 'ablation'];
  return Object.keys(components);
}

export function figureChapter(job, key) {
  const selected = job.interaction?.components[key]?.chapter;
  if (selected) return selected;
  const mode = job.mode ?? job;
  if (mode === 'skim') return 'skim';
  if (key === 'graph') return 'overview';
  if (key === 'main' || key === 'ablation') return 'evidence';
  return 'mechanism';
}

export function figureRecord(job, key) {
  const slot = job.interaction?.components[key];
  const table = slot?.reusedTable && job.interaction.components[slot.reusedTable];
  return table ? { ...table, chapter: slot.chapter, question: slot.question,
    preparation: slot.preparation, primary: slot.primary, reusedTable: slot.reusedTable } : slot;
}
