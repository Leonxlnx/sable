import { motion } from 'motion/react';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { reduced, REVEAL } from './motion';

/**
 * A box whose height follows its content on a spring: what arrives (models, limits, an error)
 * grows the box instead of pushing everything under it in one frame. The first height is taken
 * as it is (nothing animates in on mount). The box's own padding and border count (a padded box, as a
 * sheet's keys are, lost that much of its content at the bottom), in the web build and, since r05 of the
 * design run, in the phone app too.
 */
export function AutoHeight({ children, className, role, label }: { children: ReactNode; className?: string; role?: string; label?: string }) {
  const outer = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const [h, setH] = useState<number | 'auto'>('auto');
  useLayoutEffect(() => {
    const el = inner.current;
    if (!el) return;
    const edges = () => {
      const o = outer.current;
      // Its own padding counts in every build (r05: on the phone a box with padding, the permission's keys,
      // was cut by its padding at its foot; the "Later" under the keys hid it until it moved to the head).
      if (!o) return 0;
      const cs = getComputedStyle(o);
      return (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0) + (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.borderBottomWidth) || 0);
    };
    const read = () => setH(el.offsetHeight + edges());
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <motion.div ref={outer} className={className} role={role} aria-label={label} style={{ overflow: 'hidden' }} initial={false} animate={{ height: h }} transition={reduced() ? { duration: 0 } : REVEAL}>
      <div ref={inner} className="auto-h">
        {children}
      </div>
    </motion.div>
  );
}
