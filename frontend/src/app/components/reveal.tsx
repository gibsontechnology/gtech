import type { ReactNode } from 'react';
import { motion } from 'motion/react';

/** Fades and lifts content into place the first time it scrolls into view. */
export function Reveal({ children, delay = 0, y = 24, className }: { children: ReactNode; delay?: number; y?: number; className?: string }) {
  return (
    <motion.div
      className={className}
      initial={{ opacity: 0, y }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '-60px' }}
      transition={{ duration: 0.7, delay, ease: [0.22, 1, 0.36, 1] }}
    >
      {children}
    </motion.div>
  );
}

/** Standard section heading: eyebrow, title and optional supporting text. */
export function SectionHeading({ eyebrow, title, intro, align = 'left', dark = false }: {
  eyebrow: ReactNode; title: ReactNode; intro?: ReactNode; align?: 'left' | 'center'; dark?: boolean;
}) {
  return (
    <Reveal className={align === 'center' ? 'text-center mx-auto max-w-3xl' : 'max-w-3xl'}>
      <p className={`inline-flex items-center gap-2 text-sm font-semibold uppercase tracking-[0.18em] mb-4 ${dark ? 'text-gold' : 'text-primary'}`}>
        <span className={`h-px w-8 ${dark ? 'bg-gold/70' : 'bg-primary/60'}`} aria-hidden />
        {eyebrow}
      </p>
      <h2 className={`text-[clamp(1.9rem,3.6vw,3rem)] leading-[1.1] font-bold tracking-tight ${dark ? 'text-white' : ''}`}>{title}</h2>
      {intro && <p className={`mt-5 text-lg leading-relaxed ${dark ? 'text-white/75' : 'text-text-secondary'}`}>{intro}</p>}
    </Reveal>
  );
}
