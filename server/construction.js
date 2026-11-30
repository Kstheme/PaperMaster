const signatures = {
  point: ['input', 'input'],
  line: ['point', 'point'],
  segment: ['point', 'point'],
  circle: ['point', 'point'],
  midpoint: ['point', 'point'],
  parallel: ['linear', 'point'],
  perpendicular: ['linear', 'point'],
  intersection: ['path', 'path'],
};

export const constructionGuidance = 'For geometric constraints supply construction:[{id,type,parents:[id,id]}] in dependency order. point takes distinct x/y numeric input IDs; line,segment,circle(center,through),midpoint take two points; parallel/perpendicular take a line or segment and a point; intersection takes two lines, segments or circles and requires exactly one common point. Derived points can be used in distance expressions. Start in a defined configuration.';

export function parseConstruction(raw, inputs, reserved, bad) {
  if (!Array.isArray(raw) || !raw.length || raw.length > 48) throw bad('构造数量无效。');
  const kinds = new Map(inputs.map(({ id }) => [id, 'input']));
  return raw.map(item => {
    const { id, type, parents } = item ?? {};
    if (typeof id !== 'string' || !/^[a-z][a-z0-9_]{0,31}$/i.test(id) || reserved.has(id) || kinds.has(id) ||
        typeof type !== 'string' || !Object.hasOwn(signatures, type) || !Array.isArray(parents) || parents.length !== 2 ||
        signatures[type].some((kind, i) => {
          const actual = kinds.get(parents[i]);
          return kind === 'path' ? !['linear', 'circle'].includes(actual) : kind !== actual;
        }) ||
        (type === 'point' && parents[0] === parents[1])) throw bad('构造标识、类型或前置依赖无效。');
    kinds.set(id, ['point', 'midpoint', 'intersection'].includes(type) ? 'point' : type === 'circle' ? 'circle' : 'linear');
    return { id, type, parents: [...parents] };
  });
}

const epsilon = 16 * Number.EPSILON;
const onSegment = t => t >= -epsilon && t <= 1 + epsilon;

function circleIntersection(circle, other, type) {
  const [x, y, r] = circle;
  const dx = other[0] - x, dy = other[1] - y;
  if (type === 'circle') {
    const d = Math.hypot(dx, dy), s = other[2];
    const tolerance = epsilon * Math.max(r, s, d);
    if (d === 0 || Math.min(Math.abs(d - r - s), Math.abs(d - Math.abs(r - s))) > tolerance) {
      throw Error('两圆没有唯一交点。');
    }
    const radius = r < s && d < s ? -r : r;
    return [x + dx / d * radius, y + dy / d * radius];
  }
  const length = Math.hypot(other[2], other[3]);
  const ux = other[2] / length, uy = other[3] / length;
  const along = -(dx * ux + dy * uy);
  const offset = Math.abs(dx * uy - dy * ux);
  const tolerance = epsilon * Math.max(offset, r);
  if (offset > r + tolerance) throw Error('直线与圆没有交点。');
  const halfChord = Math.sqrt(Math.max(0, (r - offset) * (r + offset)));
  const distances = Math.abs(r - offset) <= tolerance ? [along] : [along - halfChord, along + halfChord];
  const hits = distances.filter(n => type !== 'segment' || onSegment(n / length));
  if (hits.length !== 1) throw Error('在构造范围内没有唯一的圆交点。');
  return [other[0] + hits[0] * ux, other[1] + hits[0] * uy];
}

// Linear objects use [originX, originY, directionX, directionY]. A segment
// restricts its parameter to [0, 1]; the same representation serves both.
function construct(type, a, b, parentTypes) {
  if (type === 'point') return [a, b];
  if (type === 'midpoint') return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  if (type === 'parallel') return [...b, a[2], a[3]];
  if (type === 'perpendicular') return [...b, -a[3], a[2]];
  if (type === 'intersection') {
    if (parentTypes[0] === 'circle') return circleIntersection(a, b, parentTypes[1]);
    if (parentTypes[1] === 'circle') return circleIntersection(b, a, parentTypes[0]);
    const det = a[2] * b[3] - a[3] * b[2];
    const tolerance = epsilon * Math.hypot(a[2], a[3]) * Math.hypot(b[2], b[3]);
    const dx = b[0] - a[0], dy = b[1] - a[1];
    if (Math.abs(det) <= tolerance) {
      // Collinear segments can meet at just one endpoint.
      if (parentTypes.every(kind => kind === 'segment') && dx * a[3] === dy * a[2]) {
        const i = Math.abs(a[2]) >= Math.abs(a[3]) ? 0 : 1;
        const start = (b[i] - a[i]) / a[i + 2], end = start + b[i + 2] / a[i + 2];
        const lo = Math.max(0, Math.min(start, end)), hi = Math.min(1, Math.max(start, end));
        if (lo === hi) return [a[0] + lo * a[2], a[1] + lo * a[3]];
      }
      throw Error('直线平行或重合，没有唯一交点。');
    }
    const t = (dx * b[3] - dy * b[2]) / det;
    const u = (dx * a[3] - dy * a[2]) / det;
    if ([t, u].some((n, i) => parentTypes[i] === 'segment' && !onSegment(n))) throw Error('交点在线段范围外。');
    return [a[0] + t * a[2], a[1] + t * a[3]];
  }
  const dx = b[0] - a[0], dy = b[1] - a[1];
  if (dx === 0 && dy === 0) throw Error('定义点重合。');
  return type === 'circle' ? [...a, Math.hypot(dx, dy)] : [...a, dx, dy];
}

export function constructObjects(construction, values, problems) {
  const types = new Map();
  for (const { id, type, parents } of construction) {
    types.set(id, type);
    if (parents.some(parent => !values.has(parent))) continue;
    try {
      const [a, b] = parents;
      const result = construct(type, values.get(a), values.get(b), parents.map(parent => types.get(parent)));
      if (!result.every(Number.isFinite)) throw Error('构造超出数值范围。');
      values.set(id, result);
    } catch (error) { problems.push(id + '：' + error.message); }
  }
}
