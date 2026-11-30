import { parseDemo } from '../server/interaction-schema.js';
import { legacySoftmaxDemo } from './legacy-softmax.js';
import { AppError } from '../server/errors.js';

export function readChapterDemo(simulation, translate) {
  if (simulation === 'softmax') return legacySoftmaxDemo(translate);
  if (!simulation || typeof simulation !== 'object') return null;
  try { return parseDemo(simulation); }
  catch (error) {
    // Historical records with partial mappings still have their chapter prose and sample trace.
    if (error instanceof AppError) return null;
    throw error;
  }
}
