import { useEffect, useRef } from 'react';

type RGB = [number, number, number];

interface GalaxyStar {
  radius: number;
  angle: number;
  height: number;
  size: number;
  colorKey: number;
  baseAlpha: number;
  twinkleSpeed: number;
  twinklePhase: number;
  halo: boolean;
}

interface Faller {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  colorKey: number;
}

const PALETTE: RGB[] = [
  [237, 233, 254], // lavender white
  [196, 181, 253], // violet-300
  [167, 139, 250], // violet-400
  [139, 92, 246], // violet-500
  [244, 114, 182], // pink-400
  [251, 113, 133], // rose-400
  [248, 113, 113], // red-400
];

const COLOR_PREFIX = PALETTE.map((c) => `rgba(${c[0]},${c[1]},${c[2]},`);

const FALLER_POOL = 100;
const MAX_SCROLL_BURSTS = 10;

function rgba(colorKey: number, alpha: number): string {
  const a = Math.round(Math.max(0, Math.min(1, alpha)) * 1000) / 1000;
  return `${COLOR_PREFIX[colorKey]}${a})`;
}

function pickGalaxyColor(radius: number): number {
  const t = Math.random();
  if (radius < 0.22) {
    if (t < 0.55) return 0;
    if (t < 0.85) return 1;
    return 2;
  }
  if (radius < 0.55) {
    if (t < 0.3) return 1;
    if (t < 0.7) return 2;
    if (t < 0.86) return 3;
    if (t < 0.94) return 4;
    return 5;
  }
  if (t < 0.22) return 3;
  if (t < 0.5) return 4;
  if (t < 0.82) return 5;
  return 6;
}

function pickFallerColor(): number {
  const t = Math.random();
  if (t < 0.28) return 0;
  if (t < 0.54) return 2;
  if (t < 0.74) return 4;
  if (t < 0.9) return 5;
  return 6;
}

function buildGalaxy(count: number): GalaxyStar[] {
  const stars: GalaxyStar[] = [];
  const arms = 4;
  const twoPi = Math.PI * 2;
  for (let i = 0; i < count; i++) {
    let radius: number;
    let angle: number;
    let height: number;
    const haloStar = Math.random() < 0.16;
    if (haloStar) {
      radius = 0.28 + Math.pow(Math.random(), 0.8) * 0.82;
      angle = Math.random() * twoPi;
      height = (Math.random() - 0.5) * 0.6;
    } else {
      radius = Math.pow(Math.random(), 0.68);
      const arm = Math.floor(Math.random() * arms);
      const armOffset = (arm / arms) * twoPi;
      const twist = radius * 5.4 + 0.35;
      const scatter = (Math.random() - 0.5) * (0.32 + radius * 0.72) + (Math.random() - 0.5) * 0.22;
      angle = armOffset + twist + scatter;
      height = (Math.random() - 0.5) * (0.14 - radius * 0.09);
    }
    const coreBoost = radius < 0.18 ? Math.random() * 1.05 : 0;
    const size = 1.0 + Math.random() * 1.65 + coreBoost;
    stars.push({
      radius,
      angle,
      height,
      size,
      colorKey: pickGalaxyColor(radius),
      baseAlpha: 0.5 + Math.random() * 0.5,
      twinkleSpeed: 0.8 + Math.random() * 2.6,
      twinklePhase: Math.random() * twoPi,
      halo: size > 2.2 || (radius < 0.08 && Math.random() < 0.28),
    });
  }
  return stars;
}

function createFaller(): Faller {
  return {
    active: false,
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    life: 0,
    maxLife: 1,
    size: 1,
    colorKey: 0,
  };
}

/**
 * Interactive 3D galaxy backdrop for the public landing page.
 * - Canvas 2D renders a tilted, differentially rotating spiral galaxy in perspective.
 * - Pointer movement tilts / rolls the galaxy for a 3D parallax feel.
 * - Scrolling in either direction makes stars streak and fall out of the galaxy.
 * - Clicking empty space releases a small burst of falling stars.
 * - Respects prefers-reduced-motion by rendering a single static frame.
 */
export default function GalaxyBackdrop() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reduceQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    let reduceMotion = reduceQuery.matches;

    const layout = { w: 0, h: 0, cx: 0, cy: 0, R: 0 };
    let isMobile = window.innerWidth < 768;
    let galaxy = buildGalaxy(isMobile ? 640 : 1320);
    const fallers: Faller[] = Array.from({ length: FALLER_POOL }, createFaller);
    const bursts: { x: number; y: number }[] = [];

    const state = {
      time: 0,
      spin: 0,
      scrollEnergy: 0,
      scrollDir: 1,
      scrollBurst: 0,
      lastScrollY: window.scrollY || 0,
      ambientAcc: 0,
      pointerX: 0,
      pointerY: 0,
      targetPX: 0,
      targetPY: 0,
    };

    let raf = 0;
    let lastTime = 0;
    let running = false;

    const resize = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.max(1, Math.floor(w * dpr));
      canvas.height = Math.max(1, Math.floor(h * dpr));
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      layout.w = w;
      layout.h = h;
      const mobile = w < 768;
      layout.cx = w * 0.5;
      layout.cy = h * (mobile ? 0.42 : 0.44);
      layout.R = Math.min(w * 1.02, h * 1.02) * (mobile ? 0.9 : 0.86);
      if (mobile !== isMobile) {
        isMobile = mobile;
        galaxy = buildGalaxy(isMobile ? 640 : 1320);
      }
    };

    const spawnFaller = (
      dir: number,
      energy: number,
      originX: number | null,
      originY: number | null,
      pointMode: boolean,
    ) => {
      let slot: Faller | null = null;
      for (let i = 0; i < fallers.length; i++) {
        if (!fallers[i].active) {
          slot = fallers[i];
          break;
        }
      }
      if (!slot) {
        // Recycle a random active faller so bursts never feel dead.
        slot = fallers[Math.floor(Math.random() * fallers.length)];
      }
      const { cx, cy, R } = layout;
      const baseX = pointMode && originX != null ? originX : cx;
      const baseY = pointMode && originY != null ? originY : cy;
      let x: number;
      let y: number;
      let vx: number;
      let vy: number;

      if (pointMode) {
        const ang = Math.random() * Math.PI * 2;
        const speed = 90 + Math.random() * 240;
        x = baseX + (Math.random() - 0.5) * 14;
        y = baseY + (Math.random() - 0.5) * 14;
        vx = Math.cos(ang) * speed;
        vy = Math.sin(ang) * speed + 60;
      } else {
        const ang = Math.random() * Math.PI * 2;
        const rad = (0.06 + Math.pow(Math.random(), 0.62) * 0.42) * R;
        x = cx + Math.cos(ang) * rad;
        y = cy + Math.sin(ang) * rad * 0.56 - rad * 0.1;
        const radialAng = Math.atan2(y - cy, x - cx);
        if (energy > 0.35) {
          const speed = 170 + energy * 190 + Math.random() * 80;
          vx = Math.cos(radialAng) * speed * 0.28 + (Math.random() - 0.5) * 34;
          vy = dir * speed * (0.7 + Math.random() * 0.45) + Math.sin(radialAng) * speed * 0.16;
        } else {
          const radialBoost = 16 + Math.random() * 46;
          const drift = 18 + Math.random() * 42;
          vx = Math.cos(radialAng) * radialBoost + (Math.random() - 0.5) * 16;
          vy = drift + Math.sin(radialAng) * radialBoost * 0.6;
        }
      }

      slot.active = true;
      slot.x = x;
      slot.y = y;
      slot.vx = vx;
      slot.vy = vy;
      slot.life = 0;
      slot.maxLife = pointMode ? 0.7 + Math.random() * 0.75 : 0.85 + Math.random() * 0.95;
      slot.size = pointMode ? 1.05 + Math.random() * 1.35 : 0.9 + Math.random() * 1.1 + energy * 0.35;
      slot.colorKey = pickFallerColor();
    };

    const draw = (dt: number) => {
      const { w, h, cx, cy, R } = layout;
      if (w === 0 || h === 0) return;

      ctx.clearRect(0, 0, w, h);
      ctx.globalCompositeOperation = 'lighter';

      // Track scroll movement (works for wheel, touch, keyboard and programmatic scroll).
      const scrollNow = window.scrollY || 0;
      const dy = scrollNow - state.lastScrollY;
      state.lastScrollY = scrollNow;
      if (dt > 0 && dy !== 0) {
        state.scrollDir = dy > 0 ? 1 : -1;
        state.scrollEnergy = Math.min(1, state.scrollEnergy + Math.min(1, Math.abs(dy) / 68) * 0.68);
        state.scrollBurst = Math.min(MAX_SCROLL_BURSTS, state.scrollBurst + Math.abs(dy) * 0.075);
      }
      if (dt > 0) {
        state.scrollEnergy *= Math.exp(-dt * 3.1);
        if (state.scrollEnergy < 0.004) state.scrollEnergy = 0;
      }

      // Smooth pointer parallax.
      const lerp = dt > 0 ? Math.min(1, dt * 5.5) : 1;
      state.pointerX += (state.targetPX - state.pointerX) * lerp;
      state.pointerY += (state.targetPY - state.pointerY) * lerp;

      const tilt = 1.01 + state.pointerY * 0.22;
      const roll = state.pointerX * 0.24;
      const sinT = Math.sin(tilt);
      const cosT = Math.cos(tilt);
      const sinR = Math.sin(roll);
      const cosR = Math.cos(roll);
      const FOCAL = 1.34;
      const CAM = 3.12;

      if (dt > 0) {
        state.time += dt;
        state.spin += dt * (0.17 + state.scrollDir * state.scrollEnergy * 1.15);
      }

      // Soft galactic core glow (violet core fading into crimson edges).
      const glowR = R * 0.86;
      const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, glowR);
      core.addColorStop(0, 'rgba(233, 213, 255, 0.42)');
      core.addColorStop(0.14, 'rgba(167, 139, 250, 0.3)');
      core.addColorStop(0.36, 'rgba(139, 92, 246, 0.16)');
      core.addColorStop(0.68, 'rgba(225, 29, 72, 0.08)');
      core.addColorStop(1, 'rgba(9, 5, 17, 0)');
      ctx.fillStyle = core;
      ctx.fillRect(cx - glowR, cy - glowR, glowR * 2, glowR * 2);

      // Spiral galaxy particles.
      const streak = state.scrollEnergy;
      const streakDir = state.scrollDir >= 0 ? 1 : -1;
      for (let i = 0; i < galaxy.length; i++) {
        const s = galaxy[i];
        const a = s.angle + state.spin / (0.55 + s.radius * 0.92);
        const x0 = Math.cos(a) * s.radius;
        const z0 = Math.sin(a) * s.radius;
        const y1 = s.height * cosT - z0 * sinT;
        const z1 = s.height * sinT + z0 * cosT;
        const xr = x0 * cosR - y1 * sinR;
        const yr = x0 * sinR + y1 * cosR;
        const depth = CAM - z1;
        const k = FOCAL / (depth > 0.6 ? depth : 0.6);
        const sx = cx + xr * R * k;
        const sy = cy + yr * R * k;
        if (sx < -40 || sx > w + 40 || sy < -40 || sy > h + 40) continue;

        const twinkle = 0.72 + 0.28 * Math.sin(state.time * s.twinkleSpeed + s.twinklePhase);
        const depthFade = Math.max(0.42, Math.min(1.25, 0.78 + z1 * 0.42));
        const alpha = Math.max(0, Math.min(1, s.baseAlpha * twinkle * depthFade));
        const size = Math.max(0.7, s.size * k * 2.35);

        if (s.halo) {
          ctx.beginPath();
          ctx.arc(sx, sy, size * 2.1, 0, Math.PI * 2);
          ctx.fillStyle = rgba(s.colorKey, alpha * 0.1);
          ctx.fill();
        } else {
          ctx.fillStyle = rgba(s.colorKey, alpha);
          ctx.fillRect(sx - size * 0.5, sy - size * 0.5, size, size);
        }

        if (streak > 0.035) {
          const tail = streak * (4 + s.radius * 15) * streakDir;
          ctx.strokeStyle = rgba(s.colorKey, alpha * 0.32);
          ctx.lineWidth = Math.max(0.5, size * 0.7);
          ctx.beginPath();
          ctx.moveTo(sx, sy);
          ctx.lineTo(sx, sy + tail);
          ctx.stroke();
        }
      }

      if (dt === 0) return;

      // Spawn ambient and scroll-driven falling stars.
      state.ambientAcc += dt * (6 + state.scrollEnergy * 9);
      let spawned = 0;
      while (state.ambientAcc >= 1 && spawned < 5) {
        state.ambientAcc -= 1;
        spawned += 1;
        spawnFaller(1, 0.12, null, null, false);
      }
      if (state.ambientAcc > 1) state.ambientAcc = 1;

      if (state.scrollBurst >= 1) {
        const n = Math.min(4, Math.floor(state.scrollBurst));
        state.scrollBurst -= n;
        for (let i = 0; i < n; i++) {
          spawnFaller(state.scrollDir, Math.max(0.5, state.scrollEnergy), null, null, false);
        }
      }

      if (bursts.length) {
        const burst = bursts.shift();
        if (burst) {
          for (let i = 0; i < 18; i++) spawnFaller(1, 0.8, burst.x, burst.y, true);
        }
      }

      // Update and draw falling stars (additive streaks with bright heads).
      ctx.lineCap = 'round';
      for (let i = 0; i < fallers.length; i++) {
        const f = fallers[i];
        if (!f.active) continue;
        f.life += dt;
        if (f.life >= f.maxLife) {
          f.active = false;
          continue;
        }
        f.x += f.vx * dt;
        f.y += f.vy * dt;
        if (f.x < -80 || f.x > w + 80 || f.y < -120 || f.y > h + 120) {
          f.active = false;
          continue;
        }
        const t = f.life / f.maxLife;
        const fade = t < 0.16 ? t / 0.16 : 1 - (t - 0.16) / 0.84;
        const speed = Math.hypot(f.vx, f.vy);
        const tailTime = 0.055 + Math.min(0.12, speed * 0.00024);
        const tx = f.x - f.vx * tailTime;
        const ty = f.y - f.vy * tailTime;
        const alpha = Math.max(0, Math.min(1, fade)) * 0.84;

        ctx.strokeStyle = rgba(f.colorKey, alpha);
        ctx.lineWidth = f.size * 0.85;
        ctx.beginPath();
        ctx.moveTo(tx, ty);
        ctx.lineTo(f.x, f.y);
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(f.x, f.y, f.size * 0.62, 0, Math.PI * 2);
        ctx.fillStyle = rgba(0, Math.min(1, alpha + 0.08));
        ctx.fill();
        if (f.size > 1.7) {
          ctx.beginPath();
          ctx.arc(f.x, f.y, f.size * 2.2, 0, Math.PI * 2);
          ctx.fillStyle = rgba(f.colorKey, alpha * 0.12);
          ctx.fill();
        }
      }
    };

    const frame = (now: number) => {
      if (!running) return;
      if (!lastTime) lastTime = now;
      const dt = Math.min(0.05, Math.max(0, (now - lastTime) / 1000));
      lastTime = now;
      draw(dt);
      raf = window.requestAnimationFrame(frame);
    };

    const start = () => {
      if (running || reduceMotion) return;
      running = true;
      lastTime = 0;
      raf = window.requestAnimationFrame(frame);
    };
    const stop = () => {
      if (!running) return;
      running = false;
      window.cancelAnimationFrame(raf);
    };

    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      state.targetPX = Math.max(-1, Math.min(1, (e.clientX / layout.w - 0.5) * 2));
      state.targetPY = Math.max(-1, Math.min(1, (e.clientY / layout.h - 0.5) * 2));
    };
    const onPointerLeave = () => {
      state.targetPX = 0;
      state.targetPY = 0;
    };
    const onPointerDown = (e: PointerEvent) => {
      if (reduceMotion) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('a,button,input,select,textarea,summary,label,[role="button"]')) return;
      if (bursts.length < 5) bursts.push({ x: e.clientX, y: e.clientY });
    };
    const onResize = () => {
      resize();
      if (reduceMotion || !running) draw(0);
    };
    const onVisibility = () => {
      if (document.hidden) stop();
      else start();
    };
    const onReduceChange = (e: MediaQueryListEvent) => {
      reduceMotion = e.matches;
      if (reduceMotion) {
        stop();
        draw(0);
      } else {
        start();
      }
    };

    resize();
    draw(0);
    if (!reduceMotion) start();

    window.addEventListener('resize', onResize, { passive: true });
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    document.documentElement.addEventListener('pointerleave', onPointerLeave, { passive: true });
    window.addEventListener('pointerdown', onPointerDown, { passive: true });
    document.addEventListener('visibilitychange', onVisibility);
    if (typeof reduceQuery.addEventListener === 'function') {
      reduceQuery.addEventListener('change', onReduceChange);
    } else {
      reduceQuery.addListener(onReduceChange);
    }

    return () => {
      stop();
      window.removeEventListener('resize', onResize);
      window.removeEventListener('pointermove', onPointerMove);
      document.documentElement.removeEventListener('pointerleave', onPointerLeave);
      window.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('visibilitychange', onVisibility);
      if (typeof reduceQuery.removeEventListener === 'function') {
        reduceQuery.removeEventListener('change', onReduceChange);
      } else {
        reduceQuery.removeListener(onReduceChange);
      }
    };
  }, []);

  return (
    <div className="pointer-events-none fixed inset-0 -z-10 overflow-hidden" aria-hidden="true">
      {/* Deep-space nebula glows (pure gradients, no blur filters) */}
      <div className="absolute inset-0 bg-[radial-gradient(70rem_52rem_at_82%_-12%,rgba(139,92,246,0.3),rgba(139,92,246,0.07)_42%,transparent_68%)]" />
      <div className="absolute inset-0 bg-[radial-gradient(58rem_46rem_at_4%_108%,rgba(225,29,72,0.24),rgba(225,29,72,0.05)_45%,transparent_70%)]" />
      <div className="absolute inset-0 bg-[radial-gradient(40rem_34rem_at_52%_46%,rgba(168,85,247,0.14),transparent_65%)]" />
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full opacity-90" />
      <div className="absolute inset-x-0 bottom-0 h-32 bg-gradient-to-t from-canvas to-transparent" />
    </div>
  );
}
