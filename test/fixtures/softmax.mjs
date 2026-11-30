export const softmaxFixture = {
  title: 'Softmax', latex: String.raw`w_i=\frac{e^{s_i}}{\sum_j e^{s_j}}`,
  objective: 'Compare three illustrative scores. 比较三个示意得分。',
  prediction: 'Raise A. What happens to B and C? 提高 A，B 和 C 的权重如何变化？',
  explanation: 'All three weights share Z. 三个权重使用同一分母 Z。',
  inputs: ['A', 'B', 'C'].map((id, i) => ({ id, label: id, value: 2 - i, min: -1, max: 4, step: 0.1 })),
  steps: [
    { id: 'Z', label: 'Z', expr: ['add', ['add', ['exp', 'A'], ['exp', 'B']], ['exp', 'C']] },
    ...['A', 'B', 'C'].map(id => ({ id: 'w' + id, label: 'w' + id, expr: ['div', ['exp', id], 'Z'] })),
  ],
  outputs: ['wA', 'wB', 'wC'], bars: ['wA', 'wB', 'wC'],
};
