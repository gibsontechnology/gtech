import { useEffect, useRef } from 'react';
import { cn } from './ui/utils';

type Node = { x: number; y: number; vx: number; vy: number; r: number };
type Signal = { a: number; b: number; t: number; speed: number };

const LINK_DISTANCE = 150;
const CURSOR_RADIUS = 180;

/**
 * Decorative "neural network" for dark hero sections: drifting nodes, links between neighbours,
 * gold signals travelling along links, and gentle attraction toward the cursor.
 * Pauses off-screen and in background tabs; draws one still frame when reduced motion is requested.
 */
export function NeuralCanvas({ className }: { className?: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let width = 0, height = 0, frame = 0, visible = true;
    let nodes: Node[] = [];
    const signals: Signal[] = [];
    const cursor = { x: -9999, y: -9999, active: false };

    const seed = () => {
      const count = Math.min(90, Math.max(28, Math.round((width * height) / 15000)));
      nodes = Array.from({ length: count }, () => ({
        x: Math.random() * width,
        y: Math.random() * height,
        vx: (Math.random() - 0.5) * 0.35,
        vy: (Math.random() - 0.5) * 0.35,
        r: Math.random() * 1.6 + 0.8,
      }));
      signals.length = 0;
    };

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = rect.width; height = rect.height;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      seed();
      if (reduceMotion) draw();
    };

    const draw = () => {
      ctx.clearRect(0, 0, width, height);
      const links: Array<[number, number]> = [];

      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        if (!reduceMotion) {
          if (cursor.active) {
            const dx = cursor.x - n.x, dy = cursor.y - n.y, d = Math.hypot(dx, dy);
            if (d < CURSOR_RADIUS && d > 1) { n.vx += (dx / d) * 0.012; n.vy += (dy / d) * 0.012; }
          }
          n.vx *= 0.995; n.vy *= 0.995;
          const speed = Math.hypot(n.vx, n.vy);
          if (speed > 0.9) { n.vx *= 0.9 / speed; n.vy *= 0.9 / speed; }
          n.x += n.vx; n.y += n.vy;
          if (n.x < 0 || n.x > width) n.vx *= -1;
          if (n.y < 0 || n.y > height) n.vy *= -1;
        }
        for (let j = i + 1; j < nodes.length; j++) {
          const m = nodes[j];
          const d = Math.hypot(n.x - m.x, n.y - m.y);
          if (d < LINK_DISTANCE) {
            links.push([i, j]);
            ctx.strokeStyle = `rgba(232, 160, 170, ${0.22 * (1 - d / LINK_DISTANCE)})`;
            ctx.lineWidth = 0.7;
            ctx.beginPath(); ctx.moveTo(n.x, n.y); ctx.lineTo(m.x, m.y); ctx.stroke();
          }
        }
        if (cursor.active) {
          const d = Math.hypot(cursor.x - n.x, cursor.y - n.y);
          if (d < CURSOR_RADIUS) {
            ctx.strokeStyle = `rgba(214, 168, 79, ${0.35 * (1 - d / CURSOR_RADIUS)})`;
            ctx.beginPath(); ctx.moveTo(n.x, n.y); ctx.lineTo(cursor.x, cursor.y); ctx.stroke();
          }
        }
      }

      for (const n of nodes) {
        ctx.fillStyle = 'rgba(255, 214, 220, 0.75)';
        ctx.beginPath(); ctx.arc(n.x, n.y, n.r, 0, Math.PI * 2); ctx.fill();
      }

      if (reduceMotion) return;

      // Occasionally fire a signal along an existing link.
      if (links.length && signals.length < 14 && Math.random() < 0.08) {
        const [a, b] = links[Math.floor(Math.random() * links.length)];
        signals.push(Math.random() < 0.5 ? { a, b, t: 0, speed: 0.012 + Math.random() * 0.02 } : { a: b, b: a, t: 0, speed: 0.012 + Math.random() * 0.02 });
      }
      for (let k = signals.length - 1; k >= 0; k--) {
        const s = signals[k], from = nodes[s.a], to = nodes[s.b];
        s.t += s.speed;
        if (!from || !to || s.t >= 1 || Math.hypot(from.x - to.x, from.y - to.y) > LINK_DISTANCE * 1.2) { signals.splice(k, 1); continue; }
        const x = from.x + (to.x - from.x) * s.t, y = from.y + (to.y - from.y) * s.t;
        const glow = ctx.createRadialGradient(x, y, 0, x, y, 9);
        glow.addColorStop(0, 'rgba(244, 213, 141, 0.95)');
        glow.addColorStop(1, 'rgba(214, 168, 79, 0)');
        ctx.fillStyle = glow;
        ctx.beginPath(); ctx.arc(x, y, 9, 0, Math.PI * 2); ctx.fill();
      }
    };

    const loop = () => {
      frame = 0;
      if (!visible || document.hidden) return;
      draw();
      frame = requestAnimationFrame(loop);
    };
    const start = () => { if (!reduceMotion && !frame) frame = requestAnimationFrame(loop); };

    const onPointerMove = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      cursor.x = e.clientX - rect.left; cursor.y = e.clientY - rect.top;
      cursor.active = cursor.x >= 0 && cursor.y >= 0 && cursor.x <= width && cursor.y <= height;
    };
    const onPointerLeave = () => { cursor.active = false; };
    const onVisibility = () => { if (!document.hidden) start(); };

    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(canvas);
    const intersection = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; if (visible) start(); });
    intersection.observe(canvas);
    const host = canvas.parentElement;
    host?.addEventListener('pointermove', onPointerMove);
    host?.addEventListener('pointerleave', onPointerLeave);
    document.addEventListener('visibilitychange', onVisibility);

    resize();
    start();

    return () => {
      cancelAnimationFrame(frame);
      resizeObserver.disconnect();
      intersection.disconnect();
      host?.removeEventListener('pointermove', onPointerMove);
      host?.removeEventListener('pointerleave', onPointerLeave);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  return <canvas ref={canvasRef} aria-hidden className={cn('pointer-events-none absolute inset-0 h-full w-full', className)} />;
}
