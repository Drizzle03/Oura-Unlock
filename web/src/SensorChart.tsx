import { useEffect, useRef } from 'react';
import type { Sample } from './bridge';

const AXES = [
  { key: 'x', color: 'var(--axis-x)' },
  { key: 'y', color: 'var(--axis-y)' },
  { key: 'z', color: 'var(--axis-z)' },
] as const;

/** Live x/y/z line chart drawn on a canvas each animation frame. */
export function SensorChart({ samples }: { samples: React.RefObject<Sample[]> }) {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let raf = 0;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const c = canvas.current;
      if (!c) return;
      const dpr = window.devicePixelRatio || 1;
      const w = c.clientWidth;
      const h = c.clientHeight;
      if (c.width !== w * dpr || c.height !== h * dpr) {
        c.width = w * dpr;
        c.height = h * dpr;
      }
      const ctx = c.getContext('2d')!;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const data = samples.current ?? [];
      const css = getComputedStyle(c);
      ctx.strokeStyle = css.getPropertyValue('--grid');
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, h / 2);
      ctx.lineTo(w, h / 2);
      ctx.stroke();
      if (data.length < 2) return;

      // Symmetric scale around zero, never tighter than ±1.2 g (mock G = 4096).
      let peak = 4096 * 1.2;
      for (const s of data) peak = Math.max(peak, Math.abs(s.x), Math.abs(s.y), Math.abs(s.z));
      const n = 400;
      const step = w / (n - 1);
      const offset = n - data.length;

      ctx.lineWidth = 2;
      ctx.lineJoin = 'round';
      for (const axis of AXES) {
        ctx.strokeStyle = css.getPropertyValue(axis.color.slice(4, -1));
        ctx.beginPath();
        data.forEach((s, i) => {
          const px = (offset + i) * step;
          const py = h / 2 - (s[axis.key] / peak) * (h / 2 - 4);
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        ctx.stroke();
      }
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, [samples]);

  return (
    <div className="chart">
      <canvas ref={canvas} aria-label="실시간 가속도 그래프" />
      <div className="legend">
        {AXES.map((a) => (
          <span key={a.key}>
            <i style={{ background: a.color }} />
            {a.key}
          </span>
        ))}
      </div>
    </div>
  );
}
