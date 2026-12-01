// Historical chapter records store only the string "softmax". Reconstruct their teaching example in memory.
export function legacySoftmaxDemo(t) {
  const letters = ['A', 'B', 'C'];
  const weights = letters.map(letter => 'w' + letter);
  const exponential = letter => ['exp', letter];
  return {
    title: t('softmaxTitle'), objective: t('softmaxQuestion'),
    prediction: t('softmaxPrediction'), explanation: t('softmaxExplanation'),
    latex: String.raw`w_i=\frac{e^{s_i}}{\sum_j e^{s_j}}`,
    inputs: letters.map((letter, index) => ({
      id: letter, label: t('softmaxCandidate', { letter }), value: 2 - index, min: -1, max: 4, step: 0.1,
    })),
    steps: [
      { id: 'Z', label: t('softmaxDenominator'), expr: ['add', ['add', exponential('A'), exponential('B')], exponential('C')] },
      ...letters.map((letter, i) => ({ id: weights[i], label: t('softmaxCandidate', { letter }), expr: ['div', exponential(letter), 'Z'] })),
    ],
    marks: [], bars: weights, outputs: weights,
  };
}
