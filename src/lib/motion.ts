import type { Transition, Variants } from 'motion/react';

/**
 * Crisp banking-operations spring presets tuned for responsive enterprise UI.
 */
export const springs = {
  snappy: {
    type: 'spring',
    stiffness: 420,
    damping: 32,
    mass: 0.8,
  } satisfies Transition,
  smooth: {
    type: 'spring',
    stiffness: 280,
    damping: 28,
    mass: 0.9,
  } satisfies Transition,
  gentle: {
    type: 'spring',
    stiffness: 180,
    damping: 24,
    mass: 1,
  } satisfies Transition,
} as const;

/**
 * Subtle blur-fade transition for top-level page switches.
 */
export const pageTransition: Variants = {
  initial: {
    opacity: 0,
    y: 8,
    filter: 'blur(4px)',
  },
  animate: {
    opacity: 1,
    y: 0,
    filter: 'blur(0px)',
    transition: {
      duration: 0.24,
      ease: [0.22, 1, 0.36, 1],
    },
  },
  exit: {
    opacity: 0,
    y: -6,
    filter: 'blur(3px)',
    transition: {
      duration: 0.16,
      ease: [0.4, 0, 1, 1],
    },
  },
};

/**
 * Staggered container for KPI grids, card decks, and operational lists.
 */
export const staggerContainer: Variants = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: {
      staggerChildren: 0.04,
      delayChildren: 0.02,
    },
  },
};

/**
 * Child item paired with staggerContainer.
 */
export const staggerItem: Variants = {
  hidden: { opacity: 0, y: 10 },
  visible: {
    opacity: 1,
    y: 0,
    transition: springs.smooth,
  },
};
