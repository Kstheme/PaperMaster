import { AppError } from './errors.js';

// Indices refer to cited snapshots in fragment order, never the live submission state.
export function observationFeedback(raw, inputs, cited, language) {
  const en = language === 'en';
  if (!inputs) return { kind: 'explanation', status: 'notRequired', feedback: en
    ? 'This question can be answered from the paper.' : '这道题可以依据论文直接解释。' };

  const invalid = () => { throw new AppError('观察反馈无效，请重试。', 502, 'invalid_model_output'); };
  if (!raw || !['singleComparison', 'multiVariable', 'explanation'].includes(raw.kind) ||
      !['sufficient', 'insufficient', 'notRequired'].includes(raw.status) ||
      (raw.status === 'notRequired' && raw.kind !== 'explanation') ||
      typeof raw.feedback !== 'string' || !raw.feedback.trim() || raw.feedback.length > 1600 ||
      !Array.isArray(raw.citations) || new Set(raw.citations).size !== raw.citations.length ||
      !raw.citations.every(i => Number.isInteger(i) && i >= 1 && i <= cited.length)) invalid();
  const { kind, status, citations } = raw;
  const result = { kind, status, feedback: raw.feedback.trim(), citations };
  const missing = feedback => ({ ...result, status: 'insufficient', feedback });
  if (kind === 'singleComparison') {
    const variable = inputs.find(input => input.id === raw.variable);
    if (!variable || citations.length > 2) invalid();
    result.variable = variable.id;
    const name = variable.label || variable.id;
    if (citations.length < 2) return missing(en
      ? `Record two observations with different values of ${name}, holding the other inputs fixed.`
      : `请记录两次 ${name} 取值不同的观察，并保持其他输入不变。`);
    const [a, b] = citations.map(i => cited[i - 1].values);
    const controls = inputs.filter(input => input !== variable && a[input.id] !== b[input.id])
      .map(input => `${input.label || input.id} (${a[input.id]} → ${b[input.id]})`).join(', ');
    if (controls) return missing(en ? `Hold these changed controls fixed when comparing ${name}: ${controls}.`
      : `比较 ${name} 时，请固定这些同时变化的控制条件：${controls}。`);
    if (a[variable.id] === b[variable.id]) return missing(en ? `Both observations use ${name} = ${a[variable.id]}. Record a different value.`
      : `两次观察的 ${name} 都是 ${a[variable.id]}，请再记录一个不同的取值。`);
  }
  if (status === 'sufficient' && !citations.length) invalid();
  return result;
}
