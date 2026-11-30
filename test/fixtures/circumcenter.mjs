const input = (id, value) => ({ id, label: id, value, min: -5, max: 5, step: 0.25 });
const object = (id, type, ...parents) => ({ id, type, parents });
export const circumcenter = {
  title: 'Circumcenter', objective: 'Compare three distances as C moves.', prediction: 'What happens on AB?',
  latex: 'OA=OB=OC', explanation: 'Each perpendicular bisector contains the points equidistant from its endpoints.',
  domain: 6,
  inputs: [input('ax', -3), input('ay', 0), input('bx', 3), input('by', 0), input('cx', 0), input('cy', 3)],
  construction: [
    object('A', 'point', 'ax', 'ay'), object('B', 'point', 'bx', 'by'), object('C', 'point', 'cx', 'cy'),
    object('AB', 'segment', 'A', 'B'), object('BC', 'line', 'B', 'C'),
    object('M', 'midpoint', 'A', 'B'), object('N', 'midpoint', 'B', 'C'),
    object('p', 'perpendicular', 'AB', 'M'), object('q', 'perpendicular', 'BC', 'N'),
    object('O', 'intersection', 'p', 'q'), object('circumcircle', 'circle', 'O', 'A'),
    object('throughC', 'parallel', 'AB', 'C'),
  ],
  steps: ['A', 'B', 'C'].map(id => ({ id: 'd' + id, expr: ['distance', 'O', id] }))
    .concat({ id: 'base', expr: ['distance', 'A', 'B'] }),
  outputs: ['dA', 'dB', 'dC', 'base'],
};
