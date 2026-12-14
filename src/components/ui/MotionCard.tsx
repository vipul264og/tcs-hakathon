import React from 'react';
import { motion } from 'motion/react';
import type { HTMLMotionProps } from 'motion/react';
import { springs } from '../../lib/motion';

export interface MotionCardProps extends HTMLMotionProps<'div'> {
  children: React.ReactNode;
  className?: string;
  interactive?: boolean;
}

export function MotionCard({
  children,
  className = '',
  interactive = true,
  ...rest
}: MotionCardProps) {
  return (
    <motion.div
      transition={springs.snappy}
      whileHover={
        interactive
          ? {
              y: -2,
              transition: springs.snappy,
            }
          : undefined
      }
      className={`bg-white/90 backdrop-blur-sm border border-slate-200/90 rounded-lg shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition-colors duration-200 ${
        interactive ? 'hover:border-blue-300/80 hover:shadow-[0_6px_18px_-6px_rgba(15,23,42,0.12)]' : ''
      } ${className}`}
      {...rest}
    >
      {children}
    </motion.div>
  );
}
