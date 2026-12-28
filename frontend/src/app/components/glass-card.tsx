import type { PointerEvent, ReactNode } from 'react';
import { cn } from './ui/utils';

interface GlassCardProps {
  children: ReactNode;
  className?: string;
  hover?: boolean;
}

// Tracks the cursor so the .spotlight glow follows it (see styles/effects.css).
export function trackSpotlight(event: PointerEvent<HTMLElement>) {
  const el = event.currentTarget;
  const rect = el.getBoundingClientRect();
  el.style.setProperty('--mx', `${event.clientX - rect.left}px`);
  el.style.setProperty('--my', `${event.clientY - rect.top}px`);
}

// Frosted surface card: translucent white, hairline border, soft shadow and a cursor-following glow.
export function GlassCard({ children, className, hover = false }: GlassCardProps) {
  return (
    <div
      onPointerMove={trackSpotlight}
      className={cn(
        'spotlight rounded-2xl bg-white/80 backdrop-blur-xl border border-black/[0.07]',
        'shadow-[0_1px_2px_rgba(20,22,26,0.04),0_8px_24px_-8px_rgba(20,22,26,0.10)]',
        hover && 'transition-all duration-300 hover:border-primary/25 hover:shadow-[0_2px_4px_rgba(20,22,26,0.05),0_20px_40px_-14px_rgba(139,21,34,0.28)] hover:-translate-y-1',
        className
      )}
    >
      {children}
    </div>
  );
}
