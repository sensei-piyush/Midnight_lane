import { useEffect, useRef } from 'react';
import { clamp, hexToRgba } from '../lib/format';

interface FireworksProps {
  active: boolean;
  reducedMotion?: boolean;
}

type BurstKind = 'peony' | 'ring' | 'willow' | 'double';

interface Particle {
  x: number;
  y: number;
  px: number;
  py: number;
  vx: number;
  vy: number;
  gravity: number;
  drag: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
  twinkle: number;
  trail: number;
}

interface Flash {
  x: number;
  y: number;
  size: number;
  age: number;
  life: number;
  color: string;
}

interface Rocket {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  color: string;
  power: number;
  kind: BurstKind;
  targetX: number;
  targetY: number;
}

interface BurstRequest {
  x: number;
  y: number;
  color: string;
  power: number;
  kind: BurstKind;
}

interface Ember {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  phase: number;
  hue: string;
}

const FIREWORK_PALETTE = ['#ffd27a', '#ffe7b5', '#a9dbff', '#ffb2b2', '#c9b9ff', '#ffc16b'];
const GOLD_PALETTE = ['#ffd27a', '#ffe4ac', '#ffc16b', '#fff1d6'];

const OPENING_BURSTS: BurstRequest[] = [
  { x: 0.2, y: 0.3, color: '#ffd27a', power: 1.0, kind: 'peony' },
  { x: 0.81, y: 0.27, color: '#a9dbff', power: 1.04, kind: 'ring' },
  { x: 0.5, y: 0.2, color: '#ffe7b5', power: 0.98, kind: 'double' },
  { x: 0.31, y: 0.36, color: '#ffb2b2', power: 0.9, kind: 'willow' },
  { x: 0.7, y: 0.33, color: '#c9b9ff', power: 0.94, kind: 'peony' },
  { x: 0.12, y: 0.25, color: '#ffd27a', power: 0.86, kind: 'ring' },
  { x: 0.89, y: 0.25, color: '#ffe7b5', power: 0.88, kind: 'willow' },
  { x: 0.42, y: 0.27, color: '#a9dbff', power: 0.84, kind: 'double' },
  { x: 0.61, y: 0.18, color: '#ffd27a', power: 0.92, kind: 'peony' },
  { x: 0.26, y: 0.22, color: '#ffe7b5', power: 0.82, kind: 'willow' },
  { x: 0.76, y: 0.2, color: '#ffb2b2', power: 0.84, kind: 'peony' },
];

const KINDS: BurstKind[] = ['peony', 'ring', 'willow', 'double', 'peony', 'ring'];

/**
 * Lightweight canvas fireworks that bloom above the lantern-lit plaza at
 * midnight. Rockets climb first, then open into peonies, rings, willows and
 * double blooms, with gold ember dust drifting through the foreground.
 */
export default function Fireworks({ active, reducedMotion = false }: FireworksProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    if (!active || reducedMotion) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      return;
    }

    let width = 1;
    let height = 1;
    let dpr = 1;
    let raf = 0;
    let last = 0;
    let disposed = false;
    let elapsed = 0;
    let nextAuto = 0.5;
    let openingIndex = 0;
    let mobile = false;
    let scale = 1;
    let nextSalvo = 3.4;
    let glowPulse = 0;
    const salvoQueue: {
      t: number;
      x: number;
      y: number;
      color: string;
      power: number;
      kind: BurstKind;
      flight: number;
    }[] = [];
    const particles: Particle[] = [];
    const flashes: Flash[] = [];
    const rockets: Rocket[] = [];
    let embers: Ember[] = [];

    const resize = () => {
      width = Math.max(1, canvas.clientWidth || window.innerWidth);
      height = Math.max(1, canvas.clientHeight || window.innerHeight);
      dpr = Math.min(window.devicePixelRatio || 1, 1.6);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      mobile = width < 640;
      scale = clamp(Math.min(width, height) / 820, 0.6, 1.35);
    };

    const seedEmbers = () => {
      const count = mobile ? 16 : 34;
      embers = Array.from({ length: count }, () => ({
        x: Math.random() * width,
        y: Math.random() * height,
        vx: (Math.random() - 0.5) * 14,
        vy: -(8 + Math.random() * 22),
        size: 0.8 + Math.random() * 1.9,
        phase: Math.random() * Math.PI * 2,
        hue: GOLD_PALETTE[Math.floor(Math.random() * GOLD_PALETTE.length)],
      }));
    };

    resize();
    seedEmbers();
    window.addEventListener('resize', resize);

    const openingQueue = OPENING_BURSTS.map((burst, index) => ({
      ...burst,
      t: 0.06 + index * 0.24 + (index > 4 ? (index - 4) * 0.03 : 0),
    }));

    const launchRocket = (
      nx: number,
      ny: number,
      color: string,
      power: number,
      kind: BurstKind,
      flight = 0.4,
    ) => {
      const startX = clamp(nx + (Math.random() - 0.5) * 0.04, 0.04, 0.96) * width;
      const startY = height * (0.9 + Math.random() * 0.06);
      const targetX = nx * width;
      const targetY = ny * height;
      rockets.push({
        x: startX,
        y: startY,
        vx: (targetX - startX) / flight,
        vy: (targetY - startY) / flight,
        age: 0,
        life: flight,
        color,
        power,
        kind,
        targetX,
        targetY,
      });
      // A small flash where the rocket leaves the ground.
      flashes.push({
        x: startX,
        y: startY,
        size: 110 * scale,
        age: 0,
        life: 0.3,
        color: '#ffca7a',
      });
    };

    const addParticle = (
      x: number,
      y: number,
      angle: number,
      speed: number,
      color: string,
      options: {
        gravity: number;
        drag: number;
        life: number;
        size: number;
        trail?: number;
      },
    ) => {
      particles.push({
        x,
        y,
        px: x,
        py: y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        gravity: options.gravity,
        drag: options.drag,
        life: options.life,
        maxLife: options.life,
        size: options.size,
        color,
        twinkle: Math.random() * Math.PI * 2,
        trail: options.trail ?? 0.022,
      });
    };

    const burst = (nx: number, ny: number, color: string, power: number, kind: BurstKind) => {
      const cx = nx * width;
      const cy = ny * height;
      const baseCount = mobile ? 46 : 72;
      const secondary = FIREWORK_PALETTE[Math.floor(Math.random() * FIREWORK_PALETTE.length)];
      const alt = kind === 'willow' ? GOLD_PALETTE[Math.floor(Math.random() * GOLD_PALETTE.length)] : secondary;

      glowPulse = 1;
      flashes.push({
        x: cx,
        y: cy,
        size: (mobile ? 140 : 230) * scale * power,
        age: 0,
        life: 0.46,
        color,
      });

      if (kind === 'ring') {
        const count = Math.round((mobile ? 42 : 62) * clamp(power, 0.8, 1.08));
        const speedBase = 168 * scale * power;
        for (let i = 0; i < count; i += 1) {
          const angle = (i / count) * Math.PI * 2 + Math.random() * 0.025;
          const speed = speedBase * (0.94 + Math.random() * 0.1);
          addParticle(cx, cy, angle, speed, i % 4 === 0 ? alt : color, {
            gravity: 42 + Math.random() * 22,
            drag: 1.12 + Math.random() * 0.2,
            life: 1.15 + Math.random() * 0.55,
            size: (1.1 + Math.random() * 1.25) * scale,
            trail: 0.02,
          });
        }
        // A bright little heart in the middle of the ring.
        for (let i = 0; i < Math.round(count * 0.22); i += 1) {
          const angle = Math.random() * Math.PI * 2;
          addParticle(cx, cy, angle, (26 + Math.random() * 44) * scale * power, '#fff6e4', {
            gravity: 36,
            drag: 1.4,
            life: 0.7 + Math.random() * 0.5,
            size: (1.0 + Math.random() * 1.0) * scale,
            trail: 0.015,
          });
        }
        return;
      }

      if (kind === 'willow') {
        const count = Math.round((mobile ? 40 : 60) * clamp(power, 0.8, 1.08));
        for (let i = 0; i < count; i += 1) {
          const angle = Math.random() * Math.PI * 2;
          const ring = Math.random() < 0.2 ? 0.42 : 0.62 + Math.random() * 0.44;
          const speed = (92 + Math.random() * 122) * scale * power * ring;
          addParticle(cx, cy, angle, speed, Math.random() < 0.38 ? alt : color, {
            gravity: (118 + Math.random() * 52) * scale,
            drag: 1.38 + Math.random() * 0.48,
            life: 1.9 + Math.random() * 1.1,
            size: (1.05 + Math.random() * 1.35) * scale,
            trail: 0.034,
          });
        }
        return;
      }

      if (kind === 'double') {
        const outerCount = Math.round((mobile ? 34 : 50) * clamp(power, 0.8, 1.08));
        const innerCount = Math.round(outerCount * 0.55);
        for (let i = 0; i < outerCount; i += 1) {
          const angle = (i / outerCount) * Math.PI * 2 + Math.random() * 0.12;
          const speed = (150 + Math.random() * 34) * scale * power;
          addParticle(cx, cy, angle, speed, color, {
            gravity: (52 + Math.random() * 22) * scale,
            drag: 1.12 + Math.random() * 0.18,
            life: 1.15 + Math.random() * 0.65,
            size: (1.05 + Math.random() * 1.3) * scale,
            trail: 0.021,
          });
        }
        for (let i = 0; i < innerCount; i += 1) {
          const angle = (i / innerCount) * Math.PI * 2 + 0.2;
          const speed = (66 + Math.random() * 26) * scale * power;
          addParticle(cx, cy, angle, speed, alt, {
            gravity: (48 + Math.random() * 18) * scale,
            drag: 1.22 + Math.random() * 0.2,
            life: 0.95 + Math.random() * 0.55,
            size: (1.0 + Math.random() * 1.15) * scale,
            trail: 0.018,
          });
        }
        return;
      }

      // Peony — the classic twinkling chrysanthemum.
      const count = Math.round(baseCount * power);
      for (let i = 0; i < count; i += 1) {
        const angle = Math.random() * Math.PI * 2;
        const ring = Math.random() < 0.18 ? 0.45 : 0.72 + Math.random() * 0.42;
        const speed = (72 + Math.random() * 178) * scale * power * ring;
        addParticle(
          cx,
          cy,
          angle,
          speed,
          Math.random() < 0.22 ? secondary : color,
          {
            gravity: (58 + Math.random() * 40) * scale,
            drag: 1.05 + Math.random() * 0.55,
            life: 1.15 + Math.random() * 1.3,
            size: (1.05 + Math.random() * 1.8) * scale,
            trail: 0.022,
          },
        );
      }
    };

    const spawnAutoBurst = () => {
      const nx = 0.13 + Math.random() * 0.74;
      const ny = 0.12 + Math.random() * 0.28;
      const color = FIREWORK_PALETTE[Math.floor(Math.random() * FIREWORK_PALETTE.length)];
      const kind = KINDS[Math.floor(Math.random() * KINDS.length)];
      launchRocket(nx, ny, color, 0.72 + Math.random() * 0.24, kind, 0.34 + Math.random() * 0.14);
    };

    const frame = (now: number) => {
      if (disposed) return;
      const dt = Math.min((now - last) / 1000, 0.04);
      last = now;
      elapsed += dt;

      while (openingIndex < openingQueue.length && elapsed >= openingQueue[openingIndex].t) {
        const queued = openingQueue[openingIndex];
        launchRocket(queued.x, queued.y, queued.color, queued.power, queued.kind, openingIndex === 0 ? 0.58 : 0.44);
        openingIndex += 1;
      }

      // Periodic salvos: several rockets climbing together, like a finale.
      while (salvoQueue.length > 0 && elapsed >= salvoQueue[0].t) {
        const salvoRocket = salvoQueue.shift();
        if (!salvoRocket) break;
        launchRocket(
          salvoRocket.x,
          salvoRocket.y,
          salvoRocket.color,
          salvoRocket.power,
          salvoRocket.kind,
          salvoRocket.flight,
        );
      }
      if (elapsed >= nextSalvo) {
        const salvoCount = mobile ? 2 : 3;
        for (let i = 0; i < salvoCount; i += 1) {
          salvoQueue.push({
            t: elapsed + i * 0.17,
            x: 0.14 + Math.random() * 0.72,
            y: 0.13 + Math.random() * 0.26,
            color: FIREWORK_PALETTE[Math.floor(Math.random() * FIREWORK_PALETTE.length)],
            power: 0.82 + Math.random() * 0.24,
            kind: KINDS[Math.floor(Math.random() * KINDS.length)],
            flight: 0.44 + Math.random() * 0.2,
          });
        }
        nextSalvo = elapsed + 4.2 + Math.random() * 2.8;
      }
      glowPulse *= Math.exp(-dt * 1.8);

      if (elapsed >= nextAuto) {
        spawnAutoBurst();
        nextAuto = elapsed + (mobile ? 0.78 : 0.5) + Math.random() * (mobile ? 0.42 : 0.34);
      }

      ctx.clearRect(0, 0, width, height);
      ctx.globalCompositeOperation = 'lighter';

      // Rising rockets with a shimmering trail.
      for (let i = rockets.length - 1; i >= 0; i -= 1) {
        const rocket = rockets[i];
        rocket.age += dt;
        const px = rocket.x;
        const py = rocket.y;
        rocket.x += rocket.vx * dt;
        rocket.y += rocket.vy * dt;
        const progress = clamp(rocket.age / rocket.life);

        const tailX = px - rocket.vx * 0.11;
        const tailY = py - rocket.vy * 0.11;
        const trail = ctx.createLinearGradient(tailX, tailY, rocket.x, rocket.y);
        trail.addColorStop(0, hexToRgba(rocket.color, 0));
        trail.addColorStop(0.65, hexToRgba(rocket.color, 0.5 * (0.5 + progress * 0.5)));
        trail.addColorStop(1, '#fff8e8');
        ctx.strokeStyle = trail;
        ctx.lineWidth = (2 + progress * 1.7) * scale;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(tailX, tailY);
        ctx.lineTo(rocket.x, rocket.y);
        ctx.stroke();

        // Glowing head with a soft halo.
        ctx.fillStyle = hexToRgba(rocket.color, 0.34);
        ctx.beginPath();
        ctx.arc(rocket.x, rocket.y, (3.4 + progress * 2.2) * scale, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#fff8e8';
        ctx.beginPath();
        ctx.arc(rocket.x, rocket.y, 1.6 * scale, 0, Math.PI * 2);
        ctx.fill();

        // Stray sparks shed along the way, plus embers raining off the tail.
        for (let s = 0; s < 2; s += 1) {
          const off = (Math.random() - 0.5) * 7 * scale;
          ctx.fillStyle = hexToRgba(rocket.color, 0.32 + Math.random() * 0.3);
          ctx.beginPath();
          ctx.arc(rocket.x + off, rocket.y + Math.random() * 16 * scale, (0.7 + Math.random() * 1.1) * scale, 0, Math.PI * 2);
          ctx.fill();
        }
        if (Math.random() < 0.55) {
          addParticle(
            rocket.x,
            rocket.y,
            Math.PI / 2 + (Math.random() - 0.5) * 0.9,
            (20 + Math.random() * 42) * scale,
            Math.random() < 0.5 ? rocket.color : '#ffd9a0',
            {
              gravity: 135 * scale,
              drag: 1.6,
              life: 0.35 + Math.random() * 0.45,
              size: (0.8 + Math.random() * 1.1) * scale,
              trail: 0.012,
            },
          );
        }

        if (rocket.age >= rocket.life) {
          burst(
            rocket.targetX / width,
            rocket.targetY / height,
            rocket.color,
            rocket.power,
            rocket.kind,
          );
          rockets.splice(i, 1);
        }
      }

      // Soft expanding flash from each burst.
      for (let i = flashes.length - 1; i >= 0; i -= 1) {
        const flash = flashes[i];
        flash.age += dt;
        const progress = flash.age / flash.life;
        if (progress >= 1) {
          flashes.splice(i, 1);
          continue;
        }
        const alpha = (1 - progress) * (1 - progress) * 0.6;
        const radius = flash.size * (0.62 + progress * 0.92);
        const gradient = ctx.createRadialGradient(flash.x, flash.y, 0, flash.x, flash.y, radius);
        gradient.addColorStop(0, hexToRgba(flash.color, alpha));
        gradient.addColorStop(0.4, hexToRgba(flash.color, alpha * 0.36));
        gradient.addColorStop(1, hexToRgba(flash.color, 0));
        ctx.fillStyle = gradient;
        ctx.beginPath();
        ctx.arc(flash.x, flash.y, radius, 0, Math.PI * 2);
        ctx.fill();
      }

      // Warm light spilling across the snow whenever a burst blooms.
      if (glowPulse > 0.02) {
        const glowWidth = width * 0.62;
        const glowGradient = ctx.createRadialGradient(
          width / 2,
          height * 1.02,
          0,
          width / 2,
          height * 1.02,
          glowWidth,
        );
        glowGradient.addColorStop(0, `rgba(255, 190, 110, ${(0.17 * glowPulse).toFixed(3)})`);
        glowGradient.addColorStop(1, 'rgba(255, 190, 110, 0)');
        ctx.fillStyle = glowGradient;
        ctx.beginPath();
        ctx.ellipse(width / 2, height * 1.02, glowWidth, glowWidth * 0.4, 0, 0, Math.PI * 2);
        ctx.fill();
      }

      // Gold ember dust drifting up through the light.
      for (let i = 0; i < embers.length; i += 1) {
        const ember = embers[i];
        ember.x += (ember.vx + Math.sin(elapsed * 0.7 + ember.phase) * 9) * dt;
        ember.y += ember.vy * dt;
        if (ember.y < -12) {
          ember.y = height + 12;
          ember.x = Math.random() * width;
        }
        if (ember.x < -12) ember.x = width + 12;
        if (ember.x > width + 12) ember.x = -12;
        const glow = 0.2 + 0.3 * (0.5 + 0.5 * Math.sin(elapsed * 2.1 + ember.phase));
        ctx.fillStyle = hexToRgba(ember.hue, glow);
        ctx.beginPath();
        ctx.arc(ember.x, ember.y, ember.size * scale, 0, Math.PI * 2);
        ctx.fill();
      }

      // Sparks with short glowing tails.
      ctx.lineCap = 'round';
      for (let i = particles.length - 1; i >= 0; i -= 1) {
        const particle = particles[i];
        particle.px = particle.x;
        particle.py = particle.y;

        const damping = Math.exp(-particle.drag * dt);
        particle.vx *= damping;
        particle.vy = particle.vy * damping + particle.gravity * dt;
        particle.x += particle.vx * dt;
        particle.y += particle.vy * dt;
        particle.life -= dt;

        if (particle.life <= 0 || particle.y > height + 40) {
          particles[i] = particles[particles.length - 1];
          particles.pop();
          continue;
        }

        const lifeRatio = clamp(particle.life / particle.maxLife);
        const twinkle = 0.72 + 0.28 * Math.sin(elapsed * 21 + particle.twinkle);
        const alpha = Math.pow(lifeRatio, 0.72) * twinkle;

        ctx.globalAlpha = alpha * 0.84;
        ctx.strokeStyle = particle.color;
        ctx.lineWidth = particle.size;
        ctx.beginPath();
        ctx.moveTo(
          particle.px - particle.vx * particle.trail,
          particle.py - particle.vy * particle.trail,
        );
        ctx.lineTo(particle.x, particle.y);
        ctx.stroke();

        ctx.globalAlpha = alpha;
        ctx.fillStyle = '#fff7e8';
        ctx.beginPath();
        ctx.arc(particle.x, particle.y, particle.size * 0.68, 0, Math.PI * 2);
        ctx.fill();

        // Crackle: dying sparks flare white one last time.
        if (lifeRatio < 0.22 && Math.random() < 0.3) {
          ctx.globalAlpha = alpha;
          ctx.fillStyle = '#ffffff';
          ctx.beginPath();
          ctx.arc(particle.x, particle.y, particle.size * 0.95, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      raf = requestAnimationFrame(frame);
    };

    last = performance.now();
    raf = requestAnimationFrame(frame);

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    };
  }, [active, reducedMotion]);

  return <canvas ref={canvasRef} className="fireworks" aria-hidden="true" />;
}
