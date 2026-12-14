import React, { useEffect, useRef } from 'react';
import { animate, useMotionValue, useReducedMotion } from 'motion/react';

export function AnimatedNumber({
  value,
  decimals = 0,
  prefix = '',
  suffix = '',
  locale = true,
  className = '',
}: {
  value: number;
  decimals?: number;
  prefix?: string;
  suffix?: string;
  locale?: boolean;
  className?: string;
}) {
  const shouldReduceMotion = useReducedMotion();
  const motionValue = useMotionValue(value);
  const spanRef = useRef<HTMLSpanElement>(null);
  const prevValueRef = useRef<number>(0);

  const formatValue = (num: number) => {
    const safe = Number.isFinite(num) ? num : 0;
    if (decimals > 0) {
      const fixed = safe.toFixed(decimals);
      if (!locale) return `${prefix}${fixed}${suffix}`;
      const [intPart, decPart] = fixed.split('.');
      return `${prefix}${Number(intPart).toLocaleString()}.${decPart}${suffix}`;
    }
    const rounded = Math.round(safe);
    return `${prefix}${locale ? rounded.toLocaleString() : rounded}${suffix}`;
  };

  useEffect(() => {
    const el = spanRef.current;
    if (!el) return;

    if (shouldReduceMotion) {
      motionValue.set(value);
      el.textContent = formatValue(value);
      prevValueRef.current = value;
      return;
    }

    const start = prevValueRef.current;
    motionValue.set(start);

    const controls = animate(motionValue, value, {
      type: 'spring',
      stiffness: 180,
      damping: 26,
      mass: 0.8,
      onUpdate: (latest) => {
        if (spanRef.current) {
          spanRef.current.textContent = formatValue(latest);
        }
      },
      onComplete: () => {
        if (spanRef.current) {
          spanRef.current.textContent = formatValue(value);
        }
      },
    });

    prevValueRef.current = value;
    return () => controls.stop();
  }, [value, decimals, prefix, suffix, locale, shouldReduceMotion, motionValue]);

  return (
    <span ref={spanRef} className={`tabular-nums ${className}`}>
      {formatValue(value)}
    </span>
  );
}
