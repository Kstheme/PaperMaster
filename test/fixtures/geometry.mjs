import { repositoryGraph } from '../../server/repository-reading.js';

const repo = {
  id: 'tools', url: 'https://github.com/Draw2Think/Harness-Geometry',
  commit: '1941cd7db0c6b80773e9f207c7b4d965e99f394a',
};
const transition = String.raw`\mathcal{S}_{k}=\mathcal{T}(\mathcal{S}_{k-1},a_{k})`;
const observation = String.raw`\mathcal{O}_{k}=\mathcal{O}(\mathcal{S}_{k},a_{k})`;
const engine = 'symbolic/tools/geogebra_tools.py';
const loop = 'eval/test_agentic_geo_constructer.py';
const paperEvidence = quote => ({ kind: 'paper', page: 4, quote });
const codeEvidence = (file, from, to, quote) => ({ kind: 'code', file, from, to, quote });

export function geometryFixture(kind, missing = false) {
  const angle = kind === 'angle';
  const geometry = angle ? {
    title: '量角', objective: '以 B 为原点，BA 为正横轴，逆时针旋转 BC。', domain: 5,
    latex: observation, inputs: [{ id: 'raw', label: '引擎读数 (°)', min: 0, max: 360, value: 285, step: 1 }],
    steps: [{ id: 'base', expr: [4, 0] }, { id: 'arm', expr: ['polar', 4, 'raw'] },
      { id: 'inner', label: '常规角 (°)', expr: ['min', 'raw', ['sub', 360, 'raw']] }],
    outputs: ['inner'], marks: [{ type: 'vector', label: 'A', value: 'base' },
      { type: 'vector', label: 'C', value: 'arm', angleInput: 'raw' }],
  } : {
    title: 'Rectangle area', objective: 'Move the opposite corner of an axis-aligned rectangle.', domain: 10,
    latex: 'A = w h', inputs: ['w', 'h'].map((id, i) => ({ id, label: i ? 'Height' : 'Width', min: 1, max: 9, value: i + 2, step: 1 })),
    steps: [{ id: 'corner', expr: ['vec', 'w', 'h'] }, { id: 'box', expr: ['rectangle', [0, 0], 'corner'] },
      { id: 'surface', label: 'Area', expr: ['area', 'box'] }],
    outputs: ['surface'], marks: [{ type: 'rectangle', value: 'box', label: 'Region' },
      { type: 'point', value: 'corner', label: 'Corner', drag: ['w', 'h'] }],
  };
  const snapshot = angle ? repo : { id: 'calculator', url: 'https://github.com/Kstheme/PaperMaster',
    commit: '15b24da2aab0576073bcf6f4ef23dc5e3b588d0a' };
  const areaFile = 'server/interaction-math.js';
  const areaLine = '  area: unary(a => vector(a) && a.length === 4 ? Math.max(0, a[2] - a[0]) * Math.max(0, a[3] - a[1]) : NaN),';
  const files = angle ? [
    { name: engine, lines: { 1296: '        if value_deg > 180.0:', 1297: '            value_deg = 360.0 - value_deg' } },
    { name: loop, lines: { 1070: '                tool_parts.append(types.Part(function_response=types.FunctionResponse(',
      1071: '                    name=fc.name, response=result)))' } },
  ] : [{ name: areaFile, lines: { 49: areaLine } }];
  const steps = angle ? [
    { title: '读取角度', operation: '读取画布中的角，折算为常规角。', quantities: ['raw', 'arm'], formula: transition,
      evidence: [paperEvidence(transition), { ...codeEvidence(engine, 1296, 1297, 'value_deg = 360.0 - value_deg'), role: 'implementation', purpose: 'Normalize angle' },
        { ...codeEvidence(loop, 1070, 1071, 'name=fc.name, response=result'), role: 'call', purpose: 'Pass observation' }] },
    { title: '回填观测', operation: '将工具结果加入下一轮上下文。', quantities: ['inner'], formula: observation,
      evidence: [paperEvidence(observation),
        { ...codeEvidence(loop, 1070, 1071, 'name=fc.name, response=result'), role: 'call', purpose: 'Pass observation' }] },
  ] : [{ title: 'Resize the region', operation: 'Multiply the perpendicular side lengths.', quantities: ['surface', 'box'],
    formula: geometry.latex, evidence: [paperEvidence(geometry.latex), codeEvidence(areaFile, 49, 49, areaLine.trim())] }];
  const version = { id: 'v1', name: 'v1', ...(angle && { arxivVersion: '2605.20743v1', url: 'https://arxiv.org/abs/2605.20743v1' }) };
  const paper = { id: kind, title: angle ? 'Draw2Think' : 'Area fixture', repos: [snapshot], versions: [version], versionId: version.id };
  const context = { material: { paper, version }, pages: [{ page: 4, text: angle ? transition + ', ' + observation : geometry.latex }],
    repo: snapshot, files: missing ? [] : files };
  const proposal = { geometry: { ...geometry, prediction: 'Predict the result.', explanation: geometry.objective }, steps };
  return { graph: repositoryGraph(proposal, geometry.title, geometry.objective, context), paper, proposal, context };
}
