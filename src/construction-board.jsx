import React, { useLayoutEffect, useRef } from 'react';
import JXG from 'jsxgraph';
import { useLocale } from './locale.jsx';

function snap(input, value) {
  const steps = Math.round((value - input.min) / input.step);
  return Math.min(input.max, Math.max(input.min, Number((input.min + steps * input.step).toPrecision(14))));
}

export default function ConstructionBoard({ demo, result, problem, onDrag }) {
  const { t } = useLocale();
  const host = useRef(null);
  const scene = useRef(null);
  const latest = useRef({ result, onDrag });
  useLayoutEffect(() => { latest.current = { result, onDrag }; });
  useLayoutEffect(() => {
    const d = demo.domain;
    const board = JXG.JSXGraph.initBoard(host.current, {
      boundingbox: [-d, d, d, -d], keepaspectratio: true, showCopyright: false, showNavigation: false,
      pan: { enabled: false }, zoom: { enabled: false }, keyboard: { enabled: false },
    });
    const objects = new Map();
    const types = new Map(demo.construction.map(item => [item.id, item.type]));
    const inputs = new Map(demo.inputs.map(input => [input.id, input]));
    for (const { type, id, parents } of demo.construction) {
      const free = type === 'point';
      const point = free || type === 'midpoint' || type === 'intersection';
      const dependencies = parents.map(key => objects.get(key));
      let args = free ? parents.map(key => latest.current.result[key]) : dependencies;
      // An indexed JSXGraph crossing can choose the wrong root on a bounded
      // segment. Use the validated unique point for circle and segment pairs.
      const uniquePoint = type === 'intersection' && (parents.some(key => types.get(key) === 'circle') ||
        parents.every(key => types.get(key) === 'segment'));
      if (uniquePoint) args = [0, 1].map(i => () => latest.current.result?.[id]?.[i] ?? NaN);
      else if (type === 'intersection') args = [...dependencies, 0];
      const object = board.create(uniquePoint ? 'point' : type, args, {
        name: id, fixed: !free, withLabel: point, size: free ? 5 : 3,
        strokeColor: free ? 'var(--signal)' : 'var(--chart-1)', fillColor: point ? 'var(--chart-1)' : 'none',
        label: { strokeColor: 'var(--ink)', display: 'internal' },
        visible: () => Object.hasOwn(latest.current.result ?? {}, id),
      });
      objects.set(id, object);
      if (uniquePoint) dependencies.forEach(parent => parent.addChild(object));
      object.rendNode?.setAttribute('aria-label', id);
      if (free) object.on('drag', () => {
        const [x, y] = parents;
        const px = snap(inputs.get(x), object.X()), py = snap(inputs.get(y), object.Y());
        object.setPosition(JXG.COORDS_BY_USER, [px, py]);
        latest.current.onDrag({ [x]: px, [y]: py });
      });
    }
    // Recording an observation or scrolling a nested pane can reposition the board
    // within JSXGraph's one-second pointer origin cache.
    const element = host.current;
    const refreshPointerOrigin = () => { board.positionAccessLast = 0; };
    element.addEventListener('pointerdown', refreshPointerOrigin, true);
    scene.current = { board, objects };
    return () => {
      element.removeEventListener('pointerdown', refreshPointerOrigin, true);
      scene.current = null;
      JXG.JSXGraph.freeBoard(board);
    };
  }, [demo]);

  useLayoutEffect(() => {
    const { board, objects } = scene.current;
    for (const { id, type } of demo.construction) {
      if (type === 'point' && result?.[id]) objects.get(id).setPosition(JXG.COORDS_BY_USER, result[id]);
    }
    board.update();
  }, [demo, result]);
  return <figure className="geometry"><div ref={host} className="construction-board" role="img" aria-label={t('geometryAria')}/>
    <figcaption>{t('dragPoints')}{problem && <p className="error" role="status">{problem}</p>}</figcaption></figure>;
}
