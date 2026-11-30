import React, { useLayoutEffect, useRef } from 'react';
import { motion, useAnimationControls } from 'motion/react';

// Adapted from Motion Primitives' TransitionPanel (MIT, ibelick).
// https://github.com/ibelick/motion-primitives/blob/main/components/core/transition-panel.tsx
// Replay the entrance on the existing panel so links, disclosures and
// selectable text keep their identity. Only a new teaching step triggers it.
const variants = {
  enter: { opacity: 0.72, y: 4 },
  center: { opacity: 1, y: 0 },
};
const transition = { duration: 0.18, ease: 'easeOut' };

export function TransitionPanel({ as = 'div', step, children, className }) {
  const Panel = motion[as];
  const controls = useAnimationControls();
  const previous = useRef(step);
  useLayoutEffect(() => {
    if (previous.current === step) return;
    previous.current = step;
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (step == null || preference.matches) return;
    controls.set('enter');
    controls.start('center');
    const cancel = () => {
      controls.stop();
      controls.set('center');
    };
    preference.addEventListener('change', cancel);
    return () => {
      preference.removeEventListener('change', cancel);
      cancel();
    };
  }, [controls, step]);
  return <Panel initial={false} animate={controls} variants={variants} transition={transition} className={className}>
    {children}
  </Panel>;
}
