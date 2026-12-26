import { useEffect, useRef } from 'react';
import { clamp, prefersReducedMotion } from '../lib/format';

interface SnowfallProps {
  /** Multiplier for the number of flakes. */
  density?: number;
  /** Overall opacity multiplier (0–1). */
  opacity?: number;
  /** Fall speed multiplier. */
  speed?: number;
  /** Horizontal wind in pixels per second. */
  wind?: number;
  className?: string;
}

interface Flake {
  x: number;
  y: number;
  radius: number;
  speed: number;
  drift: number;
  phase: number;
  opacity: number;
}

/**
 * A lightweight 2D canvas snowfall for the sections below the lane.
 * Pauses whenever it is offscreen and draws a still frame for reduced motion.
 */
export default function Snowfall({
  density = 1,
  opacity = 0.75,
  speed = 1,
  wind = -5,
  className,
}: SnowfallProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reduced = prefersReducedMotion();
    let width = 0;
    let height = 0;
    let flakes: Flake[] = [];
    let raf = 0;
    let last = 0;
    let time = 0;
    let visible = true;
    let disposed = false;

    const makeFlakes = () => {
      const count = Math.round(clamp((width * height) / 11500 * density, 24, 190));
      flakes = Array.from({ length: count }, () => {
        const depth = Math.random();
        return {
          x: Math.random() * width,
          y: Math.random() * height,
          radius: 0.65 + depth * 1.9,
          speed: (12 + depth * 30) * speed,
          drift: (Math.random() - 0.5) * 12,
          phase: Math.random() * Math.PI * 2,
          opacity: (0.22 + depth * 0.55) * opacity,
        };
      });
    };

    const draw = () => {
      ctx.clearRect(0, 0, width, height);
      for (const flake of flakes) {
        ctx.beginPath();
        ctx.fillStyle = `rgba(236, 244, 255, ${flake.opacity.toFixed(3)})`;
        ctx.arc(flake.x, flake.y, flake.radius, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    const step = (dt: number) => {
      time += dt;
      for (const flake of flakes) {
        flake.y += flake.speed * dt;
        flake.x += (flake.drift + Math.sin(time * 0.75 + flake.phase) * 6 + wind) * dt;

        if (flake.y > height + 6) {
          flake.y = -6;
          flake.x = Math.random() * width;
        }
        if (flake.x < -8) flake.x = width + 8;
        else if (flake.x > width + 8) flake.x = -8;
      }
    };

    const frame = (now: number) => {
      raf = 0;
      if (disposed || !visible) return;
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;
      step(dt);
      draw();
      raf = requestAnimationFrame(frame);
    };

    const kick = () => {
      if (reduced || raf || !visible || disposed || width === 0 || height === 0) return;
      last = performance.now();
      raf = requestAnimationFrame(frame);
    };

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      width = Math.max(1, rect.width);
      height = Math.max(1, rect.height);
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      makeFlakes();
      draw();
      kick();
    };

    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(canvas);

    const intersectionObserver = new IntersectionObserver(
      (entries) => {
        visible = entries[0]?.isIntersecting ?? true;
        if (!visible && raf) {
          cancelAnimationFrame(raf);
          raf = 0;
        } else if (visible) {
          kick();
        }
      },
      { rootMargin: '80px 0px' },
    );
    intersectionObserver.observe(canvas);

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      resizeObserver.disconnect();
      intersectionObserver.disconnect();
    };
  }, [density, opacity, speed, wind]);

  return <canvas ref={canvasRef} className={`snowfall ${className ?? ''}`} aria-hidden="true" />;
}
