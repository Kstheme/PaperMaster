import { AppError } from './errors.js';
import { calculateDemo, solveDemo } from './interaction-math.js';
import { constructionGuidance, parseConstruction } from './construction.js';

export const bad = message => new AppError(message, 422, 'interactive_content');
export const text = (value, max = 500) => typeof value === 'string' ? value.trim().slice(0, max) : '';
export const required = (value, name, max) => {
  const result = text(value, max);
  if (!result) throw bad('模型未提供' + name + '。');
  return result;
};
<<<<<<< HEAD
export const markGuidance = 'marks: [{type:"point|vector|segment|rectangle",value,to,label}]. Points, vectors and segment endpoints require two coordinates, rectangles require [left,bottom,right,top]. For Cartesian dragging use drag:["xInput","yInput"]. For a paper-supported 2D coordinate transform, define the before vector with ["vec",xInput,yInput], compute the after vector from it using the paper relationship (e.g. matvec takes matrix then vector), and plot both as labeled vector marks. Bind drag only to the before vector. Choose domain to show both tips over the teaching range. To rotate a vector computed with ["polar",positiveConstantRadius,angleId], use angleInput:angleId instead of drag.';
=======
export const markGuidance = 'marks: [{type:"point|vector|segment|rectangle",value,to,label}]. Points, vectors and segment endpoints require two coordinates, rectangles require [left,bottom,right,top]. For Cartesian dragging use drag:["xInput","yInput"]. To rotate a vector computed with ["polar",positiveConstantRadius,angleId], use angleInput:angleId instead of drag. ' + constructionGuidance;
>>>>>>> 6b26e6f68aa61267be5761c168e131b846d51021

const idPattern = /^[a-z][a-z0-9_]{0,31}$/i;
export const array = (value, min, max, label) => {
  if (!Array.isArray(value) || value.length < min || value.length > max) throw bad(label + '的数量或格式无效。');
  return value;
};

export function unique(items, label) {
  const ids = new Set(items.map(item => item.id));
  if (ids.size !== items.length || [...ids].some(id => typeof id !== 'string' || !idPattern.test(id))) throw bad(label + '标识重复或无效。');
  return ids;
}

export function parseDemo(value, graph) {
  if (!value || typeof value !== 'object') throw bad('演算配置无效。');
  const inputs = array(value.inputs, 1, 10, '演算输入').map(item => {
    if (!item) throw bad('演算输入无效。');
    const { min, max, value, step } = item;
    if (![min, max, value, step].every(x => Number.isFinite(x) && Math.abs(x) <= 10000) ||
      max <= min || value < min || value > max || step <= 0 || step > max - min) throw bad('演算输入的范围、步长或初始值无效。');
    return { id: item.id, label: required(item.label, '输入名称', 60), min, max, value, step };
  });
  const steps = array(value.steps, 1, 40, '演算步骤').map(item => ({
    id: item?.id, expr: item?.expr, label: text(item?.label, 66),
  }));
  const ids = unique([...inputs, ...steps], '演算变量');
  const construction = value.construction === undefined ? undefined : parseConstruction(value.construction, inputs, ids, bad);
  const inputIds = new Set(inputs.map(item => item.id));
  const computed = new Set(steps.map(item => item.id));
  const outputs = array(value.outputs, 1, 10, '演算结果');
  if (outputs.some(id => !computed.has(id))) throw bad('演算结果必须引用已定义的计算步骤。');
  const marks = array(value.marks ?? [], 0, 14, '几何图形').map(mark => {
    if (!mark || !['point', 'vector', 'segment', 'rectangle'].includes(mark.type) || !ids.has(mark.value) ||
      (mark.type === 'segment' && !ids.has(mark.to))) throw bad('图形引用无效。');
    const drag = Array.isArray(mark.drag) && mark.drag.length === 2 && mark.drag.every(id => inputIds.has(id)) ? mark.drag : undefined;
    const angleInput = mark.angleInput;
    if (angleInput !== undefined && (mark.type !== 'vector' || drag || !inputIds.has(angleInput) ||
      !steps.some(step => step.id === mark.value && Array.isArray(step.expr) &&
        step.expr[0] === 'polar' && step.expr[2] === angleInput && Number.isFinite(step.expr[1]) && step.expr[1] > 0))) {
      throw bad('旋转手柄必须绑定正半径极坐标向量的角度输入。');
    }
    return { angleInput, type: mark.type, value: mark.value, to: mark.type === 'segment' ? mark.to : undefined, label: text(mark.label, 42), drag };
  });
  const bars = Array.isArray(value.bars) ? value.bars.filter(id => computed.has(id)).slice(0, 6) : [];
  const curve = inputIds.has(value.curve?.input) && computed.has(value.curve?.output)
    ? { input: value.curve.input, output: value.curve.output } : undefined;
  const demo = { title: required(value.title, '演算标题', 120), latex: required(value.latex, '原理公式', 1000),
    objective: required(value.objective, '演算目标', 550), prediction: required(value.prediction, '预测提示', 350),
    explanation: required(value.explanation, '结论解释', 750), ...(graph?.nodes.some(node => node.id === value.module) && { module: value.module }),
    inputs, steps, outputs, marks, bars, curve, ...(construction && { construction }),
    domain: Number.isFinite(value.domain) ? Math.min(10000, Math.max(.5, Math.abs(value.domain))) : 5 };
  let initial;
  try { initial = solveDemo(demo); }
  catch (error) { throw bad('初始值演算失败。' + error.message); }
  const numericSeries = id => Number.isFinite(initial[id]) ||
    (Array.isArray(initial[id]) && initial[id].every(Number.isFinite));
  if (![...outputs, ...bars].every(numericSeries) || (curve && !Number.isFinite(initial[curve.output]))) {
    throw bad('演算输出及条形图需要标量或数值向量，曲线需要标量。');
  }
  for (const mark of marks) {
    const dimension = mark.type === 'rectangle' ? 4 : 2;
    const matching = id => Array.isArray(initial[id]) && initial[id].length === dimension && initial[id].every(Number.isFinite);
    if (!matching(mark.value) || (mark.to && !matching(mark.to))) {
      throw bad(`图形 ${mark.label || mark.value} 的变量必须是 ${dimension} 维数值向量。`);
    }
  }
  if (!marks.length && !bars.length && !curve && !construction) throw bad('演算没有可观察的图形。');
  const scenarios = (Array.isArray(value.scenarios) ? value.scenarios : []).slice(0, 3).flatMap(item => {
    if (!item || !item.values || !text(item.label, 50) || !text(item.observe, 220)) return [];
    const values = Object.fromEntries(inputs.filter(input => Object.hasOwn(item.values, input.id))
      .map(input => [input.id, item.values[input.id]]));
    if (!Object.keys(values).length) return [];
    // A construction preset may intentionally illustrate a non-unique solution.
    if (!calculateDemo(demo, values).readings) return [];
    return [{ label: text(item.label, 50), observe: text(item.observe, 220), values }];
  });
  return { ...demo, scenarios };
}

export function optionalSimulation(value) {
  if (!value) return {};
  try { return { simulation: parseDemo(value) }; }
  catch (error) {
    if (error.code !== 'interactive_content') throw error;
    return {}; // A malformed optional illustration must not discard the surrounding prose.
  }
}
