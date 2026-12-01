import { paperIdentity } from './evidence.js';

// Legacy completed readings only recorded their last update.
export function readingCompletionTime(job) {
  return job.completedAt ?? (job.status === 'completed' ? job.updated : undefined);
}

export function isCompletedPaperReading(job, mode) {
  return job.references.length === 1 && job.mode !== 'feedback' && (!mode || job.mode === mode) &&
    (job.status === 'completed' || Boolean(job.completedAt));
}

// Preserve the library's existing order on ties. The first read for each
// version is its most recent completion, even while a card is being retried.
function readsByPaper(jobs, papers, mode) {
  const papersById = new Map(papers.map(paper => [paper.id, paper]));
  const reads = jobs.filter(job => isCompletedPaperReading(job, mode)).sort((a, b) =>
    (readingCompletionTime(b) ?? '').localeCompare(readingCompletionTime(a) ?? ''));
  const byPaper = new Map();
  for (const read of reads) {
    const [{ id, versionId }] = read.references;
    const versions = byPaper.get(id);
    if (versions?.has(versionId)) continue;
    const paper = papersById.get(id);
    const version = paper?.versions.find(item => item.id === versionId);
    if (!version) continue;
    const entry = { paper: paperIdentity({ paper, version }), sections: read.sections };
    if (versions) versions.set(versionId, entry);
    else byPaper.set(id, new Map([[versionId, entry]]));
  }
  return byPaper;
}

export function completedDeepReads(library) {
  return readsByPaper(library.all('jobs'), library.all('papers'), 'deep');
}

export function readVersionChoices(library) {
  const papers = library.all('papers');
  const byPaper = readsByPaper(library.all('jobs'), papers);
  return papers.flatMap(paper => {
    const defaultVersion = byPaper.get(paper.id)?.keys().next().value;
    if (!defaultVersion) return [];
    return [{
      id: paper.id, title: paper.title, versionId: defaultVersion,
      versions: paper.versions.map(version => ({ id: version.id, label: version.arxivVersion || version.name })),
    }];
  });
}
