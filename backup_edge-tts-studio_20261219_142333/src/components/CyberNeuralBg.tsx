import { useEffect, useRef } from 'react';

interface Node3D {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  color: string;
}

interface CyberNeuralBgProps {
  contained?: boolean;
  className?: string;
}

const NODE_COLORS = ['#22d3ee', '#38bdf8', '#818cf8', '#e879f9', '#34d399'];

export function CyberNeuralBg({ contained = false, className }: CyberNeuralBgProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const getSize = () => {
      if (contained && canvas.parentElement) {
        const rect = canvas.parentElement.getBoundingClientRect();
        return {
          w: Math.max(200, Math.round(rect.width)),
          h: Math.max(160, Math.round(rect.height)),
        };
      }
      return { w: window.innerWidth, h: window.innerHeight };
    };

    let { w: width, h: height } = getSize();
    canvas.width = width;
    canvas.height = height;

    const handleResize = () => {
      const next = getSize();
      width = canvas.width = next.w;
      height = canvas.height = next.h;
    };

    let ro: ResizeObserver | null = null;
    if (contained && canvas.parentElement && typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(handleResize);
      ro.observe(canvas.parentElement);
    } else {
      window.addEventListener('resize', handleResize);
    }

    const COUNT = contained ? 22 : 38;
    const speed = contained ? 0.55 : 0.72;
    const maxDist = contained ? 175 : 230;
    const nodes: Node3D[] = Array.from({ length: COUNT }, (_, i) => ({
      x: Math.random() * width,
      y: Math.random() * height,
      z: 0.3 + Math.random() * 0.7,
      vx: (Math.random() - 0.5) * speed,
      vy: (Math.random() - 0.5) * speed * 0.85,
      vz: (Math.random() - 0.5) * 0.003,
      color: NODE_COLORS[i % NODE_COLORS.length],
    }));

    let rafId = 0;
    let lastDraw = 0;

    const render = (now: number) => {
      rafId = requestAnimationFrame(render);
      if (document.hidden || now - lastDraw < 50) return;
      lastDraw = now;

      ctx.clearRect(0, 0, width, height);

      // Animated 3D perspective floor grid
      const gridPhase = (now * 0.018) % 38;
      ctx.strokeStyle = contained
        ? 'rgba(34, 211, 238, 0.09)'
        : 'rgba(34, 211, 238, 0.075)';
      ctx.lineWidth = 1;
      for (let y = height * 0.52 + gridPhase; y < height; y += 38) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(width, y);
        ctx.stroke();
      }

      for (const n of nodes) {
        n.x += n.vx * (0.65 + n.z);
        n.y += n.vy * (0.65 + n.z);
        n.z += n.vz;

        if (n.x < -25) n.x = width + 25;
        if (n.x > width + 25) n.x = -25;
        if (n.y < -25) n.y = height + 25;
        if (n.y > height + 25) n.y = -25;
        if (n.z < 0.25 || n.z > 1.0) n.vz *= -1;
      }

      // Draw crisp glowing 3D laser neural connections
      for (let i = 0; i < COUNT; i++) {
        const a = nodes[i];
        for (let j = i + 1; j < COUNT; j++) {
          const b = nodes[j];
          const dx = a.x - b.x;
          const dy = a.y - b.y;
          const d = Math.hypot(dx, dy);
          if (d < maxDist) {
            const alpha = (1 - d / maxDist) * 0.62 * ((a.z + b.z) * 0.55);
            const grad = ctx.createLinearGradient(a.x, a.y, b.x, b.y);
            grad.addColorStop(0, `rgba(34, 211, 238, ${alpha.toFixed(3)})`);
            grad.addColorStop(1, `rgba(217, 70, 239, ${alpha.toFixed(3)})`);
            ctx.strokeStyle = grad;
            ctx.lineWidth = 0.95 + (a.z + b.z) * 0.55;
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.stroke();
          }
        }
      }

      // Draw 3D glowing nodes with outer aura
      for (const n of nodes) {
        const r = 1.8 + n.z * 2.6;
        ctx.beginPath();
        ctx.arc(n.x, n.y, r * 2.8, 0, Math.PI * 2);
        ctx.fillStyle = `${n.color}33`;
        ctx.fill();

        ctx.beginPath();
        ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
        ctx.fillStyle = n.color;
        ctx.fill();
      }
    };

    rafId = requestAnimationFrame(render);
    return () => {
      cancelAnimationFrame(rafId);
      ro?.disconnect();
      window.removeEventListener('resize', handleResize);
    };
  }, [contained]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={
        className ??
        (contained
          ? 'pointer-events-none absolute inset-0 z-0 opacity-90'
          : 'pointer-events-none fixed inset-0 z-0 opacity-95')
      }
    />
  );
}
