import { useEffect, useRef } from 'react';
import type { RefObject } from 'react';
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

interface LaneSceneProps {
  /** 0 → 1 scroll progress through the journey section. */
  progressRef: RefObject<number>;
  onReady: () => void;
  onError: () => void;
  reducedMotion?: boolean;
}

const START_Z = 16;
const END_Z = -204;
const LANE_HALF_WIDTH = 2.7;
const EYE_HEIGHT = 2.43;
const MAX_SNOW_RENDER_PIXELS = 3_000_000;

/* ------------------------------------------------------------------ */
/*  Small math helpers                                                 */
/* ------------------------------------------------------------------ */

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The centreline of the snowy lane as a gentle S-curve. */
function pathX(z: number): number {
  return Math.sin((z + 22) * 0.031) * 5.1 + Math.sin(z * 0.073 + 0.6) * 1.55;
}

function computePixelRatio(width: number, height: number): number {
  const device = window.devicePixelRatio || 1;
  const budget = Math.sqrt(MAX_SNOW_RENDER_PIXELS / Math.max(1, width * height));
  return Math.max(0.75, Math.min(1.5, device, budget));
}

/* ------------------------------------------------------------------ */
/*  Procedural canvas textures                                         */
/* ------------------------------------------------------------------ */

type RadialStop = [offset: number, color: string];

function makeRadialTexture(stops: RadialStop[], size = 128): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  for (const [offset, color] of stops) gradient.addColorStop(offset, color);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.needsUpdate = true;
  return texture;
}

function makeSnowTexture(anisotropy: number): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const rng = mulberry32(101);

  ctx.fillStyle = '#d3e1f2';
  ctx.fillRect(0, 0, size, size);

  // Soft, seamless drifts of light and shadow.
  for (let i = 0; i < 34; i += 1) {
    const x = rng() * size;
    const y = rng() * size;
    const r = 34 + rng() * 78;
    const light = rng() > 0.46;
    for (const ox of [-size, 0, size]) {
      for (const oy of [-size, 0, size]) {
        const gx = x + ox;
        const gy = y + oy;
        if (gx + r < 0 || gx - r > size || gy + r < 0 || gy - r > size) continue;
        const gradient = ctx.createRadialGradient(gx, gy, 0, gx, gy, r);
        gradient.addColorStop(0, light ? 'rgba(244,249,255,0.24)' : 'rgba(122,152,192,0.15)');
        gradient.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = gradient;
        ctx.fillRect(gx - r, gy - r, r * 2, r * 2);
      }
    }
  }

  // Grainy, glinting snow crystals.
  for (let i = 0; i < 7500; i += 1) {
    const x = rng() * size;
    const y = rng() * size;
    const s = 0.6 + rng() * 1.5;
    ctx.fillStyle =
      rng() > 0.42
        ? `rgba(255,255,255,${(0.1 + rng() * 0.32).toFixed(2)})`
        : `rgba(116,146,190,${(0.05 + rng() * 0.12).toFixed(2)})`;
    ctx.fillRect(x, y, s, s);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(24, 34);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = anisotropy;
  return texture;
}

function makeLaneTexture(anisotropy: number): THREE.CanvasTexture {
  const w = 256;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const rng = mulberry32(77);

  ctx.fillStyle = '#c7d9ef';
  ctx.fillRect(0, 0, w, h);

  // Slightly lighter, trodden centre.
  const centre = ctx.createLinearGradient(w * 0.24, 0, w * 0.76, 0);
  centre.addColorStop(0, 'rgba(236,245,255,0)');
  centre.addColorStop(0.5, 'rgba(240,247,255,0.3)');
  centre.addColorStop(1, 'rgba(236,245,255,0)');
  ctx.fillStyle = centre;
  ctx.fillRect(0, 0, w, h);

  // Two soft, compacted tracks running down the lane.
  for (const trackX of [w * 0.31, w * 0.69]) {
    const band = ctx.createLinearGradient(trackX - w * 0.1, 0, trackX + w * 0.1, 0);
    band.addColorStop(0, 'rgba(116,148,193,0)');
    band.addColorStop(0.5, 'rgba(116,148,193,0.34)');
    band.addColorStop(1, 'rgba(116,148,193,0)');
    ctx.fillStyle = band;
    ctx.fillRect(trackX - w * 0.1, 0, w * 0.2, h);
  }

  // Tiny compressed-snow marks and sheen fragments.
  for (let i = 0; i < 640; i += 1) {
    const x = w * 0.12 + rng() * w * 0.76;
    const y = rng() * h;
    const rw = 1 + rng() * 7;
    const rh = 0.6 + rng() * 2.2;
    ctx.fillStyle =
      rng() > 0.5
        ? `rgba(255,255,255,${(0.08 + rng() * 0.26).toFixed(2)})`
        : `rgba(104,136,180,${(0.05 + rng() * 0.12).toFixed(2)})`;
    ctx.beginPath();
    ctx.ellipse(x, y, rw, rh, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // Brighter, untouched snow at the edges.
  for (const [x0, x1] of [
    [0, w * 0.09],
    [w * 0.91, w],
  ]) {
    const edge = ctx.createLinearGradient(x0, 0, x1, 0);
    edge.addColorStop(x0 === 0 ? 0 : 1, 'rgba(241,248,255,0.42)');
    edge.addColorStop(x0 === 0 ? 1 : 0, 'rgba(241,248,255,0)');
    ctx.fillStyle = edge;
    ctx.fillRect(x0, 0, x1 - x0, h);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = anisotropy;
  return texture;
}

function makeLanternTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;

  const gradient = ctx.createLinearGradient(0, 0, 0, 128);
  gradient.addColorStop(0, '#e8953d');
  gradient.addColorStop(0.16, '#ffc777');
  gradient.addColorStop(0.5, '#fff0c9');
  gradient.addColorStop(0.84, '#ffc36f');
  gradient.addColorStop(1, '#d98632');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 64, 128);

  ctx.fillStyle = 'rgba(112, 56, 12, 0.2)';
  for (let y = 14; y < 128; y += 16) {
    ctx.fillRect(0, y, 64, 1.6);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function makeMoonTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const rng = mulberry32(9);

  const body = ctx.createRadialGradient(94, 88, 12, 128, 128, 126);
  body.addColorStop(0, '#fffdf5');
  body.addColorStop(0.58, '#f1ebdd');
  body.addColorStop(1, '#c3d0e0');
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.arc(128, 128, 120, 0, Math.PI * 2);
  ctx.fill();

  // Tiny crater shadows for a hand-painted moon.
  ctx.save();
  ctx.beginPath();
  ctx.arc(128, 128, 118, 0, Math.PI * 2);
  ctx.clip();
  ctx.filter = 'blur(3px)';
  for (let i = 0; i < 9; i += 1) {
    const angle = rng() * Math.PI * 2;
    const radius = rng() * 82;
    const x = 128 + Math.cos(angle) * radius;
    const y = 128 + Math.sin(angle) * radius;
    const r = 8 + rng() * 20;
    ctx.fillStyle = `rgba(150, 164, 184, ${(0.1 + rng() * 0.12).toFixed(2)})`;
    ctx.beginPath();
    ctx.ellipse(x, y, r, r * (0.7 + rng() * 0.28), rng() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function makeSoftPuffTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const gradient = ctx.createRadialGradient(64, 64, 0, 64, 64, 62);
  gradient.addColorStop(0, 'rgba(255,255,255,0.78)');
  gradient.addColorStop(0.42, 'rgba(236,244,255,0.34)');
  gradient.addColorStop(1, 'rgba(236,244,255,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function makeSignTexture(): THREE.CanvasTexture {
  const w = 512;
  const h = 160;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#140f0b';
  ctx.beginPath();
  ctx.roundRect(3, 3, w - 6, h - 6, 22);
  ctx.fill();

  ctx.strokeStyle = '#d8ad6b';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.roundRect(10, 10, w - 20, h - 20, 16);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(216,173,107,0.34)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(19, 19, w - 38, h - 38, 11);
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '600 56px Georgia, "Times New Roman", serif';
  ctx.shadowColor = 'rgba(255,178,88,0.85)';
  ctx.shadowBlur = 16;
  ctx.fillStyle = '#ffe4b0';
  ctx.fillText('MIDNIGHT LANE', w / 2, h / 2 + 2);
  ctx.shadowBlur = 0;

  ctx.fillStyle = '#d8ad6b';
  ctx.font = '600 22px Georgia, serif';
  ctx.fillText('✦', 46, h / 2);
  ctx.fillText('✦', w - 46, h / 2);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function makeClockTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const c = size / 2;

  const body = ctx.createRadialGradient(c - 12, c - 16, 8, c, c, 126);
  body.addColorStop(0, '#fffbf2');
  body.addColorStop(0.6, '#ffe9bf');
  body.addColorStop(1, '#e9ba72');
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.arc(c, c, 124, 0, Math.PI * 2);
  ctx.fill();

  ctx.lineWidth = 9;
  ctx.strokeStyle = '#1a2436';
  ctx.beginPath();
  ctx.arc(c, c, 119, 0, Math.PI * 2);
  ctx.stroke();

  ctx.lineWidth = 2.5;
  ctx.strokeStyle = 'rgba(150,98,38,0.55)';
  ctx.beginPath();
  ctx.arc(c, c, 103, 0, Math.PI * 2);
  ctx.stroke();

  for (let i = 0; i < 60; i += 1) {
    const angle = (i / 60) * Math.PI * 2;
    const major = i % 5 === 0;
    const r0 = major ? 84 : 96;
    const r1 = major ? 111 : 106;
    ctx.strokeStyle = major ? '#182132' : 'rgba(38,48,68,0.55)';
    ctx.lineWidth = major ? 7 : 2.4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(c + Math.sin(angle) * r0, c - Math.cos(angle) * r0);
    ctx.lineTo(c + Math.sin(angle) * r1, c - Math.cos(angle) * r1);
    ctx.stroke();
  }

  ctx.fillStyle = 'rgba(170,110,44,0.6)';
  ctx.beginPath();
  ctx.arc(c, c, 7, 0, Math.PI * 2);
  ctx.fill();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function makeSkyLanternTexture(): THREE.CanvasTexture {
  const size = 96;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  const halo = ctx.createRadialGradient(48, 48, 2, 48, 48, 46);
  halo.addColorStop(0, 'rgba(255,186,96,0.5)');
  halo.addColorStop(0.5, 'rgba(255,160,74,0.16)');
  halo.addColorStop(1, 'rgba(255,160,74,0)');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, size, size);

  ctx.save();
  ctx.shadowColor = 'rgba(255,170,70,0.95)';
  ctx.shadowBlur = 12;
  const body = ctx.createLinearGradient(0, 24, 0, 78);
  body.addColorStop(0, '#fff5d2');
  body.addColorStop(0.36, '#ffd083');
  body.addColorStop(0.74, '#ff9e45');
  body.addColorStop(1, '#d9651c');
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.moveTo(36, 24);
  ctx.quadraticCurveTo(48, 17, 60, 24);
  ctx.lineTo(71, 69);
  ctx.quadraticCurveTo(48, 82, 25, 69);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  const core = ctx.createRadialGradient(48, 52, 0, 48, 52, 18);
  core.addColorStop(0, 'rgba(255,251,226,0.95)');
  core.addColorStop(1, 'rgba(255,246,214,0)');
  ctx.fillStyle = core;
  ctx.beginPath();
  ctx.arc(48, 52, 18, 0, Math.PI * 2);
  ctx.fill();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function makeIceTexture(anisotropy: number): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const rng = mulberry32(909);

  const base = ctx.createLinearGradient(0, 0, size, size);
  base.addColorStop(0, '#7cb6e4');
  base.addColorStop(0.5, '#93cff4');
  base.addColorStop(1, '#6ba6da');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, size, size);

  ctx.lineCap = 'round';
  for (let i = 0; i < 30; i += 1) {
    const x = rng() * size;
    const y = rng() * size;
    const length = 60 + rng() * 190;
    const angle = (rng() - 0.5) * 0.9;
    ctx.strokeStyle =
      rng() > 0.42
        ? `rgba(232,247,255,${(0.05 + rng() * 0.16).toFixed(2)})`
        : `rgba(36,86,148,${(0.06 + rng() * 0.13).toFixed(2)})`;
    ctx.lineWidth = 1 + rng() * 8;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(
      x + Math.cos(angle) * length * 0.5 + (rng() - 0.5) * 24,
      y + Math.sin(angle) * length * 0.5 + (rng() - 0.5) * 24,
      x + Math.cos(angle) * length,
      y + Math.sin(angle) * length,
    );
    ctx.stroke();
  }

  for (let i = 0; i < 16; i += 1) {
    let x = rng() * size;
    let y = rng() * size;
    ctx.strokeStyle = `rgba(240,251,255,${(0.2 + rng() * 0.26).toFixed(2)})`;
    ctx.lineWidth = 0.8 + rng() * 1.1;
    ctx.beginPath();
    ctx.moveTo(x, y);
    const steps = 4 + Math.floor(rng() * 4);
    for (let s = 0; s < steps; s += 1) {
      x += (rng() - 0.5) * 54;
      y += (rng() - 0.5) * 54;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  for (let i = 0; i < 700; i += 1) {
    const x = rng() * size;
    const y = rng() * size;
    const r = 0.5 + rng() * 1.4;
    ctx.fillStyle =
      rng() > 0.35 ? `rgba(255,255,255,${(0.12 + rng() * 0.4).toFixed(2)})` : 'rgba(24,66,120,0.2)';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = anisotropy;
  return texture;
}

/* ------------------------------------------------------------------ */
/*  Geometry builders                                                  */
/* ------------------------------------------------------------------ */

function buildRibbonGeometry(
  zStart: number,
  zEnd: number,
  segments: number,
  halfWidth: number,
  vRepeat: number,
  y: number,
): THREE.BufferGeometry {
  const positions = new Float32Array((segments + 1) * 2 * 3);
  const uvs = new Float32Array((segments + 1) * 2 * 2);
  const indices: number[] = [];

  for (let i = 0; i <= segments; i += 1) {
    const t = i / segments;
    const z = lerp(zStart, zEnd, t);
    const cx = pathX(z);
    const p = i * 6;
    positions[p] = cx - halfWidth;
    positions[p + 1] = y;
    positions[p + 2] = z;
    positions[p + 3] = cx + halfWidth;
    positions[p + 4] = y;
    positions[p + 5] = z;

    const u = i * 4;
    uvs[u] = 0;
    uvs[u + 1] = t * vRepeat;
    uvs[u + 2] = 1;
    uvs[u + 3] = t * vRepeat;

    if (i < segments) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, b, c, b, d, c);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function buildBankGeometry(
  side: -1 | 1,
  zStart: number,
  zEnd: number,
  segments: number,
): THREE.BufferGeometry {
  const positions = new Float32Array((segments + 1) * 3 * 3);
  const indices: number[] = [];

  for (let i = 0; i <= segments; i += 1) {
    const t = i / segments;
    const z = lerp(zStart, zEnd, t);
    const cx = pathX(z);

    const innerX = cx + side * (LANE_HALF_WIDTH + 0.08);
    const ridgeX = cx + side * (LANE_HALF_WIDTH + 0.92 + 0.12 * Math.sin(z * 0.51 + side));
    const outerX = cx + side * (LANE_HALF_WIDTH + 2.25 + 0.16 * Math.sin(z * 0.34 + 1.2 * side));

    const ridgeY =
      0.36 +
      0.17 * Math.sin(z * 0.43 + side * 0.9) +
      0.08 * Math.sin(z * 1.07 + side * 2.1);

    const p = i * 9;
    positions[p] = innerX;
    positions[p + 1] = 0.015;
    positions[p + 2] = z;
    positions[p + 3] = ridgeX;
    positions[p + 4] = ridgeY;
    positions[p + 5] = z;
    positions[p + 6] = outerX;
    positions[p + 7] = 0.015;
    positions[p + 8] = z;

    if (i < segments) {
      const a = i * 3;
      const n = a + 3;
      // inner slope
      indices.push(a, a + 1, n, a + 1, n + 1, n);
      // outer slope
      indices.push(a + 1, a + 2, n + 1, a + 2, n + 2, n + 1);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function buildMountainGeometry(
  z: number,
  baseY: number,
  amplitude: number,
  bottomHex: string,
  topHex: string,
  seed: number,
): THREE.BufferGeometry {
  const columns = 120;
  const span = 680;
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const bottom = new THREE.Color(bottomHex);
  const top = new THREE.Color(topHex);
  const lowMix = new THREE.Color().copy(bottom).lerp(top, 0.3);
  const highMix = new THREE.Color();

  for (let i = 0; i <= columns; i += 1) {
    const t = i / columns;
    const x = -span / 2 + t * span;
    const ridge =
      Math.abs(Math.sin(x * 0.018 + seed)) * 0.58 +
      Math.abs(Math.sin(x * 0.047 + seed * 2.3)) * 0.27 +
      Math.sin(x * 0.11 + seed * 0.7) * 0.045 +
      0.17;
    const topY = baseY + amplitude * ridge;

    positions.push(x, -18, z, x, topY, z);
    colors.push(lowMix.r, lowMix.g, lowMix.b);
    highMix.copy(top).offsetHSL(0, 0, clamp((ridge - 0.55) * 0.1, 0, 0.08));
    colors.push(highMix.r, highMix.g, highMix.b);

    if (i < columns) {
      const a = i * 2;
      indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/* ------------------------------------------------------------------ */
/*  Instancing, wishing trees and the frozen creek                     */
/* ------------------------------------------------------------------ */

type HdrColor = [number, number, number];

interface InstanceSpec {
  p: [number, number, number];
  r?: [number, number, number];
  s: [number, number, number];
  c?: number | HdrColor;
}

function makeInstanced(
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  specs: InstanceSpec[],
): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(geometry, material, Math.max(1, specs.length));
  const matrix = new THREE.Matrix4();
  const quat = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const pos = new THREE.Vector3();
  const scale = new THREE.Vector3();
  const color = new THREE.Color();
  const hasColor = specs.some((spec) => spec.c !== undefined);

  specs.forEach((spec, index) => {
    pos.set(spec.p[0], spec.p[1], spec.p[2]);
    if (spec.r) euler.set(spec.r[0], spec.r[1], spec.r[2]);
    else euler.set(0, 0, 0);
    quat.setFromEuler(euler);
    scale.set(spec.s[0], spec.s[1], spec.s[2]);
    matrix.compose(pos, quat, scale);
    mesh.setMatrixAt(index, matrix);
    if (hasColor) {
      const c = spec.c;
      if (Array.isArray(c)) color.setRGB(c[0], c[1], c[2]);
      else if (typeof c === 'number') color.setHex(c);
      else color.setRGB(1, 1, 1);
      mesh.setColorAt(index, color);
    }
  });

  mesh.count = specs.length;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.frustumCulled = false;
  return mesh;
}

/** Yaw that keeps a box aligned with the lane at a given z. */
function laneYaw(z: number): number {
  return Math.atan2(pathX(z + 0.4) - pathX(z - 0.4), 0.8);
}

interface WishingTreeShape {
  segments: { a: THREE.Vector3; b: THREE.Vector3; r: number }[];
  tips: { p: THREE.Vector3; big: boolean }[];
}

/** Grows a bare winter tree whose branch tips can carry glowing lanterns. */
function growWishingTree(
  baseX: number,
  baseZ: number,
  height: number,
  rng: () => number,
): WishingTreeShape {
  const segments: WishingTreeShape['segments'] = [];
  const tips: WishingTreeShape['tips'] = [];
  const fork = new THREE.Vector3(
    baseX + (rng() - 0.5) * 0.7,
    height * 0.44,
    baseZ + (rng() - 0.5) * 0.7,
  );
  segments.push({ a: new THREE.Vector3(baseX, 0, baseZ), b: fork, r: height * 0.04 });

  const grow = (
    start: THREE.Vector3,
    dir: THREE.Vector3,
    length: number,
    radius: number,
    depth: number,
  ) => {
    const end = start.clone().addScaledVector(dir, length);
    segments.push({ a: start, b: end, r: radius });
    if (depth <= 0) {
      tips.push({ p: end, big: true });
      return;
    }
    tips.push({ p: end, big: false });
    const children = depth === 2 ? 3 : 2;
    for (let i = 0; i < children; i += 1) {
      const sideways = new THREE.Vector3(rng() - 0.5, (rng() - 0.5) * 0.4, rng() - 0.5);
      if (sideways.lengthSq() < 0.001) sideways.set(0.3, 0.1, 0.2);
      sideways.normalize();
      const childDir = dir
        .clone()
        .addScaledVector(sideways, 0.55 + rng() * 0.4)
        .add(new THREE.Vector3(0, 0.16, 0))
        .normalize();
      grow(end, childDir, length * (0.6 + rng() * 0.14), radius * 0.62, depth - 1);
    }
  };

  const limbs = 3 + Math.floor(rng() * 2);
  for (let i = 0; i < limbs; i += 1) {
    const angle = (i / limbs) * Math.PI * 2 + rng() * 0.8;
    const tilt = 0.5 + rng() * 0.26;
    const dir = new THREE.Vector3(
      Math.cos(angle) * tilt,
      Math.sqrt(Math.max(0.12, 1 - tilt * tilt)) + 0.16,
      Math.sin(angle) * tilt,
    ).normalize();
    grow(fork, dir, height * (0.31 + rng() * 0.08), height * 0.026, 2);
  }

  return { segments, tips };
}

/** Centre line of the frozen creek that crosses the lane under the bridge. */
function creekZ(x: number): number {
  return -47.3 + Math.sin((x + 4) * 0.075) * 1.5 + Math.sin(x * 0.028 + 1.2) * 1.1;
}

function buildCreekGeometry(): THREE.BufferGeometry {
  const steps = 96;
  const xMin = -96;
  const xMax = 96;
  const positions = new Float32Array((steps + 1) * 2 * 3);
  const uvs = new Float32Array((steps + 1) * 2 * 2);
  const indices: number[] = [];

  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const x = lerp(xMin, xMax, t);
    const centre = creekZ(x);
    const half = 2.65 + 0.35 * Math.sin(x * 0.11);
    const p = i * 6;
    positions[p] = x;
    positions[p + 1] = 0;
    positions[p + 2] = centre - half;
    positions[p + 3] = x;
    positions[p + 4] = 0;
    positions[p + 5] = centre + half;

    const u = i * 4;
    uvs[u] = t * 26;
    uvs[u + 1] = 0;
    uvs[u + 2] = t * 26;
    uvs[u + 3] = 1;

    if (i < steps) {
      const a = i * 2;
      indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/* ------------------------------------------------------------------ */
/*  Snow particles                                                     */
/* ------------------------------------------------------------------ */

interface SnowLayer {
  points: THREE.Points;
  positions: Float32Array;
  seeds: { speed: number; drift: number; phase: number }[];
  count: number;
  areaX: number;
  areaZ: number;
  yMin: number;
  yMax: number;
}

function createSnowLayer({
  count,
  areaX,
  areaZ,
  yMin,
  yMax,
  size,
  opacity,
  color,
  additive,
  texture,
  rng,
  map,
}: {
  count: number;
  areaX: number;
  areaZ: number;
  yMin: number;
  yMax: number;
  size: number;
  opacity: number;
  color: number;
  additive: boolean;
  texture: THREE.Texture;
  rng: () => number;
  map: boolean;
}): SnowLayer {
  const positions = new Float32Array(count * 3);
  const speeds = new Float32Array(count);
  const seeds: { speed: number; drift: number; phase: number }[] = [];

  for (let i = 0; i < count; i += 1) {
    const speed = (map ? 0.38 : 0.7) + rng() * (map ? 0.55 : 1.15);
    speeds[i] = speed;
    positions[i * 3] = (rng() * 2 - 1) * areaX;
    positions[i * 3 + 1] = yMin + rng() * (yMax - yMin);
    positions[i * 3 + 2] = (rng() * 2 - 1) * areaZ;
    seeds.push({
      speed,
      drift: (rng() * 2 - 1) * (map ? 0.35 : 0.55),
      phase: rng() * Math.PI * 2,
    });
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));

  const material = new THREE.PointsMaterial({
    map: texture,
    color,
    size,
    sizeAttenuation: true,
    transparent: true,
    opacity,
    depthWrite: false,
    fog: !map,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
  });

  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  points.renderOrder = 6;

  return { points, positions, seeds, count, areaX, areaZ, yMin, yMax };
}

function updateSnowLayer(layer: SnowLayer, dt: number, time: number, flow: number): void {
  const { positions, seeds, count, areaX, areaZ, yMin, yMax } = layer;
  const spanX = areaX * 2;
  const spanZ = areaZ * 2;
  const spanY = yMax - yMin;
  const fallBoost = 1 + flow * 0.018;

  for (let i = 0; i < count; i += 1) {
    const p = i * 3;
    const seed = seeds[i];
    let x = positions[p];
    let y = positions[p + 1];
    let z = positions[p + 2];

    y -= seed.speed * fallBoost * dt;
    x += (seed.drift + Math.sin(time * 0.8 + seed.phase) * 0.26 - flow * 0.055) * dt;
    z += (0.42 + seed.speed * 0.24 + flow * 0.24) * dt;

    if (y < yMin) {
      y += spanY;
      x = (Math.random() * 2 - 1) * areaX;
    }
    if (x < -areaX) x += spanX;
    else if (x > areaX) x -= spanX;
    if (z > areaZ) {
      z -= spanZ;
      x = (Math.random() * 2 - 1) * areaX;
    }

    positions[p] = x;
    positions[p + 1] = y;
    positions[p + 2] = z;
  }

  (layer.points.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
}

/* ------------------------------------------------------------------ */
/*  Component                                                          */
/* ------------------------------------------------------------------ */

/**
 * The WebGL heart of Midnight Lane: a snowy, lantern-lit forest lane that
 * the camera walks down as the page scrolls. Everything is generated in
 * code — no model or texture downloads required.
 */
export default function LaneScene({
  progressRef,
  onReady,
  onError,
  reducedMotion = false,
}: LaneSceneProps) {
  const mountRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;

    let disposed = false;
    let raf = 0;
    let renderer: THREE.WebGLRenderer | null = null;
    let composer: EffectComposer | null = null;
    let scene: THREE.Scene | null = null;
    const cleanups: Array<() => void> = [];

    const disposeMaterial = (material: THREE.Material) => {
      for (const value of Object.values(material)) {
        if (value && typeof value === 'object' && (value as THREE.Texture).isTexture) {
          (value as THREE.Texture).dispose();
        }
      }
      material.dispose();
    };

    const cleanup = () => {
      if (disposed) return;
      disposed = true;
      cancelAnimationFrame(raf);
      for (const fn of cleanups) {
        try {
          fn();
        } catch {
          /* ignore */
        }
      }
      if (scene) {
        scene.traverse((object) => {
          const renderable = object as THREE.Mesh & {
            material?: THREE.Material | THREE.Material[];
          };
          if (renderable.geometry) renderable.geometry.dispose();
          if (Array.isArray(renderable.material)) {
            renderable.material.forEach(disposeMaterial);
          } else if (renderable.material) {
            disposeMaterial(renderable.material);
          }
        });
      }
      try {
        composer?.dispose();
      } catch {
        /* ignore */
      }
      if (renderer) {
        try {
          renderer.dispose();
          renderer.forceContextLoss();
        } catch {
          /* ignore */
        }
        if (renderer.domElement.parentElement === mount) {
          mount.removeChild(renderer.domElement);
        }
      }
    };

    try {
      /* ------------------------- renderer ------------------------ */
      let width = Math.max(1, mount.clientWidth || window.innerWidth);
      let height = Math.max(1, mount.clientHeight || window.innerHeight);
      const pixelRatio = () => computePixelRatio(width, height);

      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: false,
        powerPreference: 'high-performance',
        stencil: false,
      });
      renderer.setPixelRatio(pixelRatio());
      renderer.setSize(width, height, false);
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 0.97;
      renderer.setClearColor(0x040812, 1);
      renderer.domElement.className = 'lane-scene__canvas';
      renderer.domElement.setAttribute('aria-hidden', 'true');
      mount.appendChild(renderer.domElement);

      const gl = renderer.getContext();
      const maxAnisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());

      /* -------------------------- scene -------------------------- */
      scene = new THREE.Scene();
      scene.background = new THREE.Color(0x040812);
      scene.fog = new THREE.FogExp2(0x0a1c35, 0.0152);

      const baseFov = width / height < 0.82 ? 68 : 56;
      const camera = new THREE.PerspectiveCamera(baseFov, width / height, 0.1, 900);
      camera.position.set(pathX(START_Z), EYE_HEIGHT, START_Z);

      /* ------------------------- lighting ------------------------ */
      const hemiLight = new THREE.HemisphereLight(0x9ec5ff, 0x0b1830, 0.94);
      scene.add(hemiLight);

      const moonLight = new THREE.DirectionalLight(0xc9deff, 2.0);
      moonLight.position.set(-32, 46, 26);
      scene.add(moonLight);

      const fillLight = new THREE.DirectionalLight(0x4c84c4, 0.55);
      fillLight.position.set(24, 18, -34);
      scene.add(fillLight);

      const warmLightA = new THREE.PointLight(0xffb35c, 26, 22, 2);
      const warmLightB = new THREE.PointLight(0xffb35c, 20, 20, 2);
      scene.add(warmLightA, warmLightB);

      /* -------------------------- sky ---------------------------- */
      const skyGroup = new THREE.Group();
      scene.add(skyGroup);

      const skyUniforms = {
        uTopColor: { value: new THREE.Color('#02050f') },
        uHorizonColor: { value: new THREE.Color('#17375f') },
        uWarmColor: { value: new THREE.Color('#ffb55d') },
        uGlow: { value: 0.2 },
        uAurora: { value: 0 },
        uTime: { value: 0 },
      };
      const skyMaterial = new THREE.ShaderMaterial({
        uniforms: skyUniforms,
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        vertexShader: /* glsl */ `
          varying vec3 vDirection;
          void main() {
            vDirection = normalize(position);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          varying vec3 vDirection;
          uniform vec3 uTopColor;
          uniform vec3 uHorizonColor;
          uniform vec3 uWarmColor;
          uniform float uGlow;
          uniform float uAurora;
          uniform float uTime;

          void main() {
            vec3 dir = normalize(vDirection);
            float h = clamp(dir.y, -0.12, 1.0);
            vec3 color = mix(uHorizonColor, uTopColor, smoothstep(-0.02, 0.62, h));

            vec3 target = normalize(vec3(0.0, 0.055, -1.0));
            float d = distance(dir, target);
            float halo = exp(-d * d * 8.0);
            float core = exp(-d * d * 42.0);
            color += uWarmColor * (halo * 0.32 + core * 0.44) * uGlow;

            // A slow, barely-there breath of colour along the horizon.
            float shimmer = 0.5 + 0.5 * sin(uTime * 0.22 + dir.x * 3.0);
            color += vec3(0.12, 0.22, 0.38) * exp(-pow((h - 0.16) * 4.6, 2.0)) * (0.07 + 0.05 * shimmer);

            // Aurora curtains drifting over the northern roofs.
            float band = sin(dir.x * 5.2 + dir.z * 2.1 + uTime * 0.16);
            float fold = sin(dir.x * 11.0 - dir.z * 3.3 - uTime * 0.27) * 0.5 + 0.5;
            float ribbons = pow(max(0.0, 1.0 - abs(band)), 3.0) * (0.45 + 0.55 * fold);
            float veil = smoothstep(-0.04, 0.26, h) * (1.0 - smoothstep(0.44, 0.98, h));
            vec3 auroraTint = mix(
              vec3(0.2, 0.86, 0.62),
              vec3(0.5, 0.36, 0.96),
              smoothstep(0.22, 0.82, h + dir.x * 0.22)
            );
            color += auroraTint * (ribbons * 0.52 + 0.16 * (0.5 + 0.5 * band)) * veil * uAurora;

            gl_FragColor = vec4(color, 1.0);
          }
        `,
      });
      const skyMesh = new THREE.Mesh(new THREE.SphereGeometry(400, 40, 20), skyMaterial);
      skyMesh.renderOrder = -10;
      skyMesh.frustumCulled = false;
      skyGroup.add(skyMesh);

      const starRng = mulberry32(31415);
      const makeStars = (count: number, size: number, opacity: number, color: number) => {
        const positions = new Float32Array(count * 3);
        for (let i = 0; i < count; i += 1) {
          const azimuth = starRng() * Math.PI * 2;
          const elev = 0.07 + starRng() * 1.38;
          const radius = 336;
          const cosElev = Math.cos(elev);
          positions[i * 3] = Math.cos(azimuth) * cosElev * radius;
          positions[i * 3 + 1] = Math.sin(elev) * radius;
          positions[i * 3 + 2] = Math.sin(azimuth) * cosElev * radius;
        }
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        const material = new THREE.PointsMaterial({
          color,
          size,
          sizeAttenuation: true,
          transparent: true,
          opacity,
          depthWrite: false,
          fog: false,
          blending: THREE.AdditiveBlending,
        });
        const points = new THREE.Points(geometry, material);
        points.frustumCulled = false;
        return points;
      };
      skyGroup.add(makeStars(560, 1.1, 0.8, 0xc3d9ff));
      skyGroup.add(makeStars(90, 2.05, 0.95, 0xeaf2ff));

      const sharedGlowTexture = makeRadialTexture(
        [
          [0, 'rgba(255,255,255,1)'],
          [0.22, 'rgba(255,255,255,0.62)'],
          [0.52, 'rgba(255,255,255,0.18)'],
          [1, 'rgba(255,255,255,0)'],
        ],
        160,
      );
      const flakeTexture = makeRadialTexture(
        [
          [0, 'rgba(255,255,255,1)'],
          [0.5, 'rgba(255,255,255,0.84)'],
          [1, 'rgba(255,255,255,0)'],
        ],
        48,
      );
      const poolTexture = makeRadialTexture(
        [
          [0, 'rgba(255,255,255,0.95)'],
          [0.34, 'rgba(255,255,255,0.48)'],
          [0.7, 'rgba(255,255,255,0.1)'],
          [1, 'rgba(255,255,255,0)'],
        ],
        160,
      );

      const moonTexture = makeMoonTexture();
      const moonMaterial = new THREE.SpriteMaterial({
        map: moonTexture,
        color: 0xfff5e2,
        transparent: true,
        depthWrite: false,
        fog: false,
      });
      const moon = new THREE.Sprite(moonMaterial);
      moon.position.set(106, 90, -306);
      moon.scale.set(28, 28, 1);
      skyGroup.add(moon);

      const moonGlowMaterial = new THREE.SpriteMaterial({
        map: sharedGlowTexture,
        color: 0xbcd8ff,
        transparent: true,
        opacity: 0.4,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      });
      const moonGlow = new THREE.Sprite(moonGlowMaterial);
      moonGlow.position.set(104, 88, -308);
      moonGlow.scale.set(122, 122, 1);
      skyGroup.add(moonGlow);

      /* ------------------------ mountains ------------------------ */
      const addMountainLayer = (
        z: number,
        baseY: number,
        amplitude: number,
        bottomHex: string,
        topHex: string,
        seed: number,
      ) => {
        if (!scene) return;
        const geometry = buildMountainGeometry(z, baseY, amplitude, bottomHex, topHex, seed);
        const material = new THREE.MeshBasicMaterial({
          vertexColors: true,
          fog: false,
          side: THREE.DoubleSide,
        });
        const mesh = new THREE.Mesh(geometry, material);
        mesh.frustumCulled = false;
        mesh.renderOrder = -6;
        scene.add(mesh);
      };
      addMountainLayer(-338, 5, 40, '#132c50', '#315b88', 1.8);
      addMountainLayer(-302, 1, 24, '#0b1f3a', '#1d4069', 4.3);

      /* -------------------------- ground ------------------------- */
      const snowTexture = makeSnowTexture(maxAnisotropy);
      const groundGeometry = new THREE.PlaneGeometry(480, 680, 1, 1);
      groundGeometry.rotateX(-Math.PI / 2);
      const groundMaterial = new THREE.MeshStandardMaterial({
        map: snowTexture,
        color: 0xe6eef9,
        roughness: 0.94,
        metalness: 0.02,
      });
      const ground = new THREE.Mesh(groundGeometry, groundMaterial);
      ground.position.set(0, 0, -160);
      scene.add(ground);

      /* ---------------------- lane and snowbanks ----------------- */
      const laneTexture = makeLaneTexture(maxAnisotropy);
      const laneGeometry = buildRibbonGeometry(
        START_Z + 24,
        END_Z - 62,
        230,
        LANE_HALF_WIDTH,
        40,
        0.028,
      );
      const laneMaterial = new THREE.MeshStandardMaterial({
        map: laneTexture,
        color: 0xffffff,
        roughness: 0.46,
        metalness: 0.08,
      });
      const lane = new THREE.Mesh(laneGeometry, laneMaterial);
      scene.add(lane);

      const bankMaterial = new THREE.MeshStandardMaterial({
        color: 0xd8e6f6,
        roughness: 0.97,
        metalness: 0,
        side: THREE.DoubleSide,
      });
      const leftBank = new THREE.Mesh(
        buildBankGeometry(-1, START_Z + 24, END_Z - 62, 220),
        bankMaterial,
      );
      const rightBank = new THREE.Mesh(
        buildBankGeometry(1, START_Z + 24, END_Z - 62, 220),
        bankMaterial,
      );
      scene.add(leftBank, rightBank);

      /* ------------------------ trail posts ---------------------- */
      const postPositions: { x: number; y: number; z: number; tilt: number }[] = [];
      for (let z = START_Z + 8; z > END_Z - 48; z -= 6.2) {
        for (const side of [-1, 1] as const) {
          const cx = pathX(z);
          const x = cx + side * (LANE_HALF_WIDTH + 1.26 + 0.05 * Math.sin(z * 0.76 + side));
          postPositions.push({
            x,
            y: 0.64,
            z,
            tilt: (side === 1 ? -1 : 1) * (0.04 + 0.035 * Math.sin(z * 0.9 + side)),
          });
        }
      }
      const postGeometry = new THREE.CylinderGeometry(0.85, 1, 1, 6);
      const postMaterial = new THREE.MeshStandardMaterial({
        color: 0x162032,
        roughness: 0.88,
        metalness: 0.05,
      });
      const postMesh = new THREE.InstancedMesh(postGeometry, postMaterial, postPositions.length);
      const postCapGeometry = new THREE.SphereGeometry(1, 7, 4);
      const postCapMaterial = new THREE.MeshStandardMaterial({
        color: 0xe5f0ff,
        roughness: 0.96,
      });
      const postCapMesh = new THREE.InstancedMesh(postCapGeometry, postCapMaterial, postPositions.length);
      const postMatrix = new THREE.Matrix4();
      const postQuat = new THREE.Quaternion();
      const postPos = new THREE.Vector3();
      const postScale = new THREE.Vector3();
      postPositions.forEach((post, index) => {
        postQuat.setFromEuler(new THREE.Euler(0, 0, post.tilt));
        postPos.set(post.x, post.y, post.z);
        postScale.set(0.07, 0.86 + 0.12 * Math.sin(index * 2.1), 0.07);
        postMatrix.compose(postPos, postQuat, postScale);
        postMesh.setMatrixAt(index, postMatrix);

        postScale.set(0.105, 0.07, 0.105);
        postPos.set(post.x + post.tilt * 0.35, 1.08 + 0.05 * Math.sin(index * 2.1), post.z);
        postMatrix.compose(postPos, new THREE.Quaternion(), postScale);
        postCapMesh.setMatrixAt(index, postMatrix);
      });
      postMesh.instanceMatrix.needsUpdate = true;
      postCapMesh.instanceMatrix.needsUpdate = true;
      postMesh.frustumCulled = false;
      postCapMesh.frustumCulled = false;
      scene.add(postMesh, postCapMesh);

      /* --------------------------- pines ------------------------- */
      const isCompact = width < 760;
      const treeRng = mulberry32(2027);
      type TreeSpec = { x: number; z: number; height: number; radius: number; hue: number };

      const trees: TreeSpec[] = [];
      const addTrees = (count: number, far: boolean) => {
        for (let i = 0; i < count; i += 1) {
          const side = treeRng() < 0.5 ? -1 : 1;
          const z = 32 - treeRng() * 384;
          const offset = far ? 25 + treeRng() * 40 : 6.9 + Math.pow(treeRng(), 1.28) * 27;
          const height = far ? 9.5 + treeRng() * 8 : 6.3 + treeRng() * 8.7;
          const radius = height * (0.185 + treeRng() * 0.06);
          trees.push({
            x: pathX(z) + side * offset + (treeRng() - 0.5) * 3,
            z,
            height,
            radius,
            hue: treeRng(),
          });
        }
      };
      const nearTreeCount = isCompact ? 150 : 230;
      const farTreeCount = isCompact ? 80 : 125;
      addTrees(nearTreeCount, false);
      addTrees(farTreeCount, true);

      const TIER_SPECS = [
        { bottom: 0.16, top: 0.54, radius: 1.0 },
        { bottom: 0.34, top: 0.68, radius: 0.85 },
        { bottom: 0.5, top: 0.81, radius: 0.69 },
        { bottom: 0.64, top: 0.92, radius: 0.53 },
        { bottom: 0.77, top: 1.0, radius: 0.38 },
      ];

      // A hand-jittered cone: drooping, uneven boughs instead of a perfect cone.
      const makePineTierGeometry = () => {
        const geometry = new THREE.ConeGeometry(1, 1, 11, 2, false);
        const positions = geometry.attributes.position as THREE.BufferAttribute;
        for (let i = 0; i < positions.count; i += 1) {
          let x = positions.getX(i);
          let y = positions.getY(i);
          let z = positions.getZ(i);
          const angle = Math.atan2(z, x);
          const radiusAt = Math.hypot(x, z);
          const droop = radiusAt > 0.01 ? 0.5 - y : 0;
          const noise =
            1 +
            droop *
              (0.15 * Math.sin(angle * 3 + 1.7) +
                0.1 * Math.sin(angle * 5 + 0.6) +
                0.055 * Math.sin(angle * 9 + 2.9));
          x *= noise;
          z *= noise;
          y -= droop * droop * 0.2 + droop * 0.05 * Math.sin(angle * 7 + droop * 4);
          if (y > 0.49) {
            x += 0.035;
            z -= 0.02;
          }
          positions.setXYZ(i, x, y, z);
        }
        geometry.computeVertexNormals();
        return geometry;
      };

      const coneGeometry = makePineTierGeometry();
      const snowTierGeometry = new THREE.ConeGeometry(1, 1, 11, 2, false);

      // Procedural needle foliage: thousands of short strokes over a pale
      // base, so per-instance colour supplies the green while the texture
      // supplies leaf-level detail and surface relief.
      const makeNeedleTexture = () => {
        const size = 256;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d')!;
        const rng = mulberry32(4242);
        ctx.fillStyle = '#c7d2ba';
        ctx.fillRect(0, 0, size, size);

        // Soft dark clusters for depth inside the foliage.
        for (let i = 0; i < 90; i += 1) {
          ctx.fillStyle = `rgba(74, 94, 64, ${(0.1 + rng() * 0.16).toFixed(2)})`;
          ctx.beginPath();
          ctx.ellipse(rng() * size, rng() * size, 8 + rng() * 20, 5 + rng() * 12, rng() * Math.PI, 0, Math.PI * 2);
          ctx.fill();
        }

        ctx.lineCap = 'round';
        const shades = [
          'rgba(66, 88, 58, 0.55)',
          'rgba(94, 116, 80, 0.5)',
          'rgba(140, 160, 124, 0.55)',
          'rgba(230, 240, 216, 0.5)',
          'rgba(48, 68, 44, 0.5)',
        ];
        for (let i = 0; i < 3400; i += 1) {
          const x = rng() * size;
          const y = rng() * size;
          const len = 6 + rng() * 9;
          const ang = Math.PI / 2.6 + (rng() - 0.5) * 1.15;
          ctx.strokeStyle = shades[Math.floor(rng() * shades.length)];
          ctx.lineWidth = 1 + rng() * 1.9;
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
          ctx.stroke();
        }

        // Sparse snow flecks caught in the needles.
        for (let i = 0; i < 240; i += 1) {
          ctx.fillStyle = `rgba(255, 255, 255, ${(0.22 + rng() * 0.4).toFixed(2)})`;
          ctx.beginPath();
          ctx.arc(rng() * size, rng() * size, 0.5 + rng() * 1.5, 0, Math.PI * 2);
          ctx.fill();
        }

        const texture = new THREE.CanvasTexture(canvas);
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.wrapS = THREE.RepeatWrapping;
        texture.wrapT = THREE.RepeatWrapping;
        texture.repeat.set(3, 2);
        texture.anisotropy = maxAnisotropy;
        return texture;
      };
      const needleTexture = makeNeedleTexture();

      // One drooping branch spray: a bent, jagged, flattened cone that
      // points outward and down when instanced around each tier.
      const makeBranchTuftGeometry = () => {
        const geometry = new THREE.ConeGeometry(1, 1, 6, 2, false);
        const positions = geometry.attributes.position as THREE.BufferAttribute;
        for (let i = 0; i < positions.count; i += 1) {
          let x = positions.getX(i);
          const y = positions.getY(i);
          let z = positions.getZ(i);
          const ang = Math.atan2(z, x);
          const r = Math.hypot(x, z);
          const jag = r > 0.01 ? 1 + 0.2 * Math.sin(ang * 5 + y * 6) : 1;
          x *= jag;
          z *= jag;
          x += Math.pow(Math.max(0, y + 0.5), 2) * 0.3;
          positions.setXYZ(i, x, y, z);
        }
        geometry.computeVertexNormals();
        return geometry;
      };
      const branchTuftGeometry = makeBranchTuftGeometry();

      const foliageMaterial = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: needleTexture,
        bumpMap: needleTexture,
        bumpScale: 0.12,
        roughness: 0.96,
        metalness: 0,
        flatShading: true,
      });
      const branchTuftMaterial = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: needleTexture,
        bumpMap: needleTexture,
        bumpScale: 0.12,
        roughness: 1,
        metalness: 0,
        flatShading: true,
      });
      const snowCapMaterial = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.92,
        metalness: 0,
        flatShading: true,
      });
      const trunkMaterial = new THREE.MeshStandardMaterial({
        color: 0x2c2118,
        roughness: 0.98,
        metalness: 0,
      });

      const instancedCount = trees.length * TIER_SPECS.length;
      const foliageMesh = new THREE.InstancedMesh(coneGeometry, foliageMaterial, instancedCount);
      const snowCapMesh = new THREE.InstancedMesh(snowTierGeometry, snowCapMaterial, instancedCount);
      const trunkMesh = new THREE.InstancedMesh(
        new THREE.CylinderGeometry(1, 1, 1, 6),
        trunkMaterial,
        trees.length,
      );

      const BRANCHES_PER_TIER = [9, 8, 7, 6, 5];
      const branchesPerTree =
        BRANCHES_PER_TIER.reduce((sum, count) => sum + count, 0) + 1; // + apex spike
      const branchTuftMesh = new THREE.InstancedMesh(
        branchTuftGeometry,
        branchTuftMaterial,
        nearTreeCount * branchesPerTree,
      );
      let branchIndex = 0;

      const treeMatrix = new THREE.Matrix4();
      const treeQuat = new THREE.Quaternion();
      const treePos = new THREE.Vector3();
      const treeScale = new THREE.Vector3();
      const foliageColor = new THREE.Color();
      const snowColor = new THREE.Color();
      const tuftColor = new THREE.Color();
      const tuftDir = new THREE.Vector3();
      const tuftQuat = new THREE.Quaternion();
      const UP_VECTOR = new THREE.Vector3(0, 1, 0);
      const white = new THREE.Color(0xffffff);
      let instanceIndex = 0;

      trees.forEach((tree, treeIndex) => {
        // Deterministic per-tree variation derived from its hue seed, so the
        // layout RNG stream (and therefore tree positions) stays untouched.
        const hash = (n: number) => {
          const v = Math.sin(tree.hue * 127.1 + n * 311.7) * 43758.5453;
          return v - Math.floor(v);
        };
        const tone = hash(1);
        const leanX = (hash(2) - 0.5) * 0.24;
        const leanZ = (hash(3) - 0.5) * 0.24;
        const snowAmount = 0.55 + hash(4) * 0.7;

        treeQuat.setFromEuler(new THREE.Euler(0, tree.hue * Math.PI * 2, 0));

        treePos.set(tree.x, tree.height * 0.2, tree.z);
        treeScale.set(tree.radius * 0.17, tree.height * 0.42, tree.radius * 0.17);
        treeMatrix.compose(treePos, treeQuat, treeScale);
        trunkMesh.setMatrixAt(treeIndex, treeMatrix);

        TIER_SPECS.forEach((tier, tierIndex) => {
          const bottom = tree.height * tier.bottom;
          const tierHeightBase = tree.height * (tier.top - tier.bottom);
          const radius = tree.radius * tier.radius;
          const tierHeight = tierHeightBase * (0.9 + hash(10 + tierIndex * 3) * 0.22);
          const squashX = 0.84 + hash(20 + tierIndex * 5) * 0.32;
          const squashZ = 0.84 + hash(30 + tierIndex * 7) * 0.32;
          const leanLift = tier.top;

          // Drooping green skirt, leaning and squashed a little differently per tier.
          treePos.set(
            tree.x + leanX * tree.radius * leanLift,
            bottom + tierHeight / 2 + (hash(40 + tierIndex) - 0.5) * 0.06,
            tree.z + leanZ * tree.radius * leanLift,
          );
          treeScale.set(radius * squashX, tierHeight, radius * squashZ);
          treeMatrix.compose(treePos, treeQuat, treeScale);
          foliageMesh.setMatrixAt(instanceIndex, treeMatrix);

          // Deep pine green, lightening toward the crown and varying per tree.
          const lightness = 0.082 + tone * 0.05 + tierIndex * 0.009;
          foliageColor.setHSL(0.4 + (tone - 0.5) * 0.07, 0.42, lightness);
          foliageMesh.setColorAt(instanceIndex, foliageColor);

          // Patchy snow resting near the top of the upper tiers only — the
          // lowest boughs stay bare green, and caps hug the tier surface.
          const snowScale = tierIndex === 0 ? 0.0001 : 1;
          const capBottom = bottom + tierHeightBase * 0.55;
          const capHeight = tierHeightBase * 0.45 * (0.65 + snowAmount * 0.3);
          const capRadius = radius * 0.5 * Math.min(1.05, snowAmount) * snowScale;
          treePos.set(
            tree.x + leanX * tree.radius * leanLift + (hash(50 + tierIndex) - 0.5) * 0.14,
            capBottom + capHeight / 2,
            tree.z + leanZ * tree.radius * leanLift + (hash(60 + tierIndex) - 0.5) * 0.14,
          );
          treeScale.set(capRadius * squashX, capHeight * snowScale, capRadius * squashZ);
          treeMatrix.compose(treePos, treeQuat, treeScale);
          snowCapMesh.setMatrixAt(instanceIndex, treeMatrix);

          snowColor.copy(white).offsetHSL(0.58, 0.1, -0.03 + tone * 0.06);
          snowCapMesh.setColorAt(instanceIndex, snowColor);

          // Branch sprays drooping out of the tier surface — these break up
          // the silhouette into individual boughs with needle detail.
          if (treeIndex < nearTreeCount) {
            const branchCount = BRANCHES_PER_TIER[tierIndex];
            for (let b = 0; b < branchCount; b += 1) {
              const h1 = hash(100 + tierIndex * 31 + b * 7);
              const h2 = hash(200 + tierIndex * 17 + b * 11);
              const h3 = hash(300 + tierIndex * 13 + b * 5);
              const angle = (b / branchCount) * Math.PI * 2 + h1 * 0.7 + treeIndex * 0.37;
              const frac = 0.72 + h2 * 0.22;
              const baseR = radius * frac;
              const bx = tree.x + leanX * tree.radius * leanLift + Math.cos(angle) * baseR * squashX;
              const bz = tree.z + leanZ * tree.radius * leanLift + Math.sin(angle) * baseR * squashZ;
              const by = bottom + tierHeightBase * (1 - frac) + 0.03;
              tuftDir.set(Math.cos(angle), -(0.42 + h3 * 0.3), Math.sin(angle)).normalize();
              tuftQuat.setFromUnitVectors(UP_VECTOR, tuftDir);
              const len = radius * (0.52 + h2 * 0.34);
              treePos.set(
                bx + tuftDir.x * len * 0.3,
                by + tuftDir.y * len * 0.3,
                bz + tuftDir.z * len * 0.3,
              );
              treeScale.set(radius * (0.15 + h1 * 0.07), len, radius * (0.07 + h3 * 0.04));
              treeMatrix.compose(treePos, tuftQuat, treeScale);
              branchTuftMesh.setMatrixAt(branchIndex, treeMatrix);
              tuftColor.setHSL(
                0.4 + (tone - 0.5) * 0.07,
                0.42,
                Math.max(0.045, lightness * (0.75 + h3 * 0.4)),
              );
              branchTuftMesh.setColorAt(branchIndex, tuftColor);
              branchIndex += 1;
            }

            if (tierIndex === TIER_SPECS.length - 1) {
              // Terminal spike continuing the leader above the crown.
              const topX = tree.x + leanX * tree.radius;
              const topZ = tree.z + leanZ * tree.radius;
              tuftDir.set(leanX * 0.6, 1, leanZ * 0.6).normalize();
              tuftQuat.setFromUnitVectors(UP_VECTOR, tuftDir);
              const len = tree.height * 0.14;
              treePos.set(
                topX + tuftDir.x * len * 0.35,
                tree.height * 0.99 + tuftDir.y * len * 0.35,
                topZ + tuftDir.z * len * 0.35,
              );
              treeScale.set(tree.radius * 0.16, len, tree.radius * 0.16);
              treeMatrix.compose(treePos, tuftQuat, treeScale);
              branchTuftMesh.setMatrixAt(branchIndex, treeMatrix);
              tuftColor.setHSL(0.4 + (tone - 0.5) * 0.07, 0.42, lightness + 0.02);
              branchTuftMesh.setColorAt(branchIndex, tuftColor);
              branchIndex += 1;
            }
          }

          instanceIndex += 1;
        });
      });

      foliageMesh.instanceMatrix.needsUpdate = true;
      snowCapMesh.instanceMatrix.needsUpdate = true;
      trunkMesh.instanceMatrix.needsUpdate = true;
      branchTuftMesh.instanceMatrix.needsUpdate = true;
      if (foliageMesh.instanceColor) foliageMesh.instanceColor.needsUpdate = true;
      if (snowCapMesh.instanceColor) snowCapMesh.instanceColor.needsUpdate = true;
      if (branchTuftMesh.instanceColor) branchTuftMesh.instanceColor.needsUpdate = true;
      foliageMesh.frustumCulled = false;
      snowCapMesh.frustumCulled = false;
      trunkMesh.frustumCulled = false;
      branchTuftMesh.frustumCulled = false;
      scene.add(trunkMesh, foliageMesh, snowCapMesh, branchTuftMesh);

      // Soft grounding shadows under the near pines so they sit in the snow.
      const shadowGeometry = new THREE.CircleGeometry(1, 18);
      shadowGeometry.rotateX(-Math.PI / 2);
      const shadowMaterial = new THREE.MeshBasicMaterial({
        map: sharedGlowTexture,
        color: 0x000000,
        transparent: true,
        opacity: 0.3,
        depthWrite: false,
      });
      const shadowSpecs: InstanceSpec[] = [];
      trees.slice(0, nearTreeCount).forEach((tree) => {
        const offsetFromLane = Math.abs(tree.x - pathX(tree.z));
        const shadowRadius = Math.min(tree.radius * 1.85, Math.max(0.9, offsetFromLane - 3.3));
        shadowSpecs.push({
          p: [tree.x, 0.02, tree.z],
          r: [0, tree.hue * Math.PI * 2, 0],
          s: [shadowRadius, 1, shadowRadius * 0.82],
        });
      });
      const shadowMesh = makeInstanced(shadowGeometry, shadowMaterial, shadowSpecs);
      shadowMesh.renderOrder = 0;
      scene?.add(shadowMesh);

      /* ------------- shared prop materials & collections ---------- */
      type SmokePuff = {
        sprite: THREE.Sprite;
        x: number;
        y: number;
        z: number;
        phase: number;
        speed: number;
        drift: number;
        scale: number;
      };
      const smokeTexture = makeSoftPuffTexture();
      const smokePuffs: SmokePuff[] = [];
      const smokeRng = mulberry32(808);
      const iceTexture = makeIceTexture(maxAnisotropy);

      const propSnowMaterial = new THREE.MeshStandardMaterial({
        color: 0xe9f2fd,
        roughness: 0.95,
        metalness: 0,
        flatShading: true,
      });
      const woodMaterial = new THREE.MeshStandardMaterial({
        color: 0x3b2b22,
        roughness: 0.86,
        metalness: 0.04,
      });
      const woodDeckMaterial = new THREE.MeshStandardMaterial({
        color: 0x6b5240,
        roughness: 0.82,
        metalness: 0.04,
      });
      const stoneMaterial = new THREE.MeshStandardMaterial({
        color: 0x8fa1bb,
        roughness: 0.82,
        metalness: 0.08,
        flatShading: true,
      });
      const towerStoneMaterial = new THREE.MeshStandardMaterial({
        color: 0x5d6d8c,
        roughness: 0.85,
        metalness: 0.06,
      });
      const goldMaterial = new THREE.MeshStandardMaterial({
        color: 0xd9a85a,
        roughness: 0.3,
        metalness: 0.75,
        emissive: 0x3a2608,
        emissiveIntensity: 0.55,
      });
      const coalMaterial = new THREE.MeshStandardMaterial({
        color: 0x0b0f18,
        roughness: 0.9,
      });
      const carrotMaterial = new THREE.MeshStandardMaterial({
        color: 0xf08a3a,
        roughness: 0.8,
      });
      const wreathMaterial = new THREE.MeshStandardMaterial({
        color: 0x1f4a35,
        roughness: 0.9,
        emissive: 0x05140c,
        emissiveIntensity: 0.5,
      });
      const scarfMaterials = [
        new THREE.MeshStandardMaterial({ color: 0xb84a4a, roughness: 0.9 }),
        new THREE.MeshStandardMaterial({ color: 0xd9a85a, roughness: 0.9 }),
        new THREE.MeshStandardMaterial({ color: 0x5d84b8, roughness: 0.9 }),
      ];
      const iceMaterial = new THREE.MeshStandardMaterial({
        map: iceTexture,
        color: 0xcfeaff,
        roughness: 0.14,
        metalness: 0.38,
        emissive: 0x0d2c48,
        emissiveIntensity: 0.4,
      });
      const icicleMaterial = new THREE.MeshStandardMaterial({
        color: 0xd6efff,
        roughness: 0.14,
        metalness: 0.1,
        transparent: true,
        opacity: 0.82,
        emissive: 0x5b93c4,
        emissiveIntensity: 0.3,
      });

      const bulbGeometry = new THREE.SphereGeometry(1, 8, 6);
      const bulbMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff });
      const fairyBulbSpecs: InstanceSpec[] = [];
      const fairyColors: { gold: HdrColor; cream: HdrColor; ice: HdrColor; rose: HdrColor } = {
        gold: [2.0, 1.35, 0.62],
        cream: [1.9, 1.7, 1.3],
        ice: [0.95, 1.55, 2.0],
        rose: [2.0, 0.95, 0.95],
      };
      const groundPoolGeometry = new THREE.PlaneGeometry(1, 1);
      groundPoolGeometry.rotateX(-Math.PI / 2);
      const cabinPoolMaterial = new THREE.MeshBasicMaterial({
        map: poolTexture,
        color: 0xffb35c,
        transparent: true,
        opacity: 0.34,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
      });

      const addGlow = (
        x: number,
        y: number,
        z: number,
        color: number,
        opacity: number,
        scale: number,
        parent?: THREE.Object3D,
      ) => {
        const sprite = new THREE.Sprite(
          new THREE.SpriteMaterial({
            map: sharedGlowTexture,
            color,
            transparent: true,
            opacity,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            fog: false,
          }),
        );
        sprite.position.set(x, y, z);
        sprite.scale.set(scale, scale, 1);
        sprite.renderOrder = 3;
        (parent ?? scene)?.add(sprite);
        return sprite;
      };

      /* --------------------------- cabins ------------------------ */
      const lanternTexture = makeLanternTexture();
      const ironMaterial = new THREE.MeshStandardMaterial({
        color: 0x0d1524,
        roughness: 0.58,
        metalness: 0.3,
      });
      const cabinWallMaterial = new THREE.MeshStandardMaterial({
        color: 0x1b263a,
        roughness: 0.93,
      });
      const cabinRoofMaterial = new THREE.MeshStandardMaterial({
        color: 0xd1e2f7,
        roughness: 0.95,
        flatShading: true,
      });
      const windowMaterial = new THREE.MeshBasicMaterial({
        color: 0xffc574,
        fog: false,
      });
      const windowGlowMaterial = new THREE.SpriteMaterial({
        map: sharedGlowTexture,
        color: 0xffb25c,
        transparent: true,
        opacity: 0.4,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      });

      const cabinBodyGeometry = new THREE.BoxGeometry(4.2, 2.6, 3.6);
      const cabinRoofGeometry = new THREE.ConeGeometry(3.05, 1.85, 4);
      cabinRoofGeometry.rotateY(Math.PI / 4);
      const cabinWindowGeometry = new THREE.PlaneGeometry(0.62, 0.74);
      const cabinDoorGeometry = new THREE.BoxGeometry(0.78, 1.5, 0.1);
      const cabinSpecs = [
        { side: -1 as const, z: -30, offset: 14.5, scale: 1.14, rot: 0.42 },
        { side: 1 as const, z: -68, offset: 13.5, scale: 1.0, rot: -0.38 },
        { side: -1 as const, z: -112, offset: 17.5, scale: 1.12, rot: 0.48 },
        { side: 1 as const, z: -150, offset: 15, scale: 1.12, rot: -0.42 },
        { side: -1 as const, z: -184, offset: 13.5, scale: 1.02, rot: 0.34 },
      ];

      const cabinChimneyGeometry = new THREE.BoxGeometry(0.58, 1.5, 0.58);
      const cabinChimneySnowGeometry = new THREE.BoxGeometry(0.74, 0.14, 0.74);
      const cabinDriftGeometry = new THREE.IcosahedronGeometry(1, 1);
      const wreathGeometry = new THREE.TorusGeometry(0.21, 0.065, 6, 12);
      const wreathStarGeometry = new THREE.OctahedronGeometry(0.075, 0);

      cabinSpecs.forEach((spec) => {
        if (!scene) return;
        const baseX = pathX(spec.z) + spec.side * spec.offset;
        const baseZ = spec.z;
        const cabin = new THREE.Group();
        cabin.position.set(baseX, 0, baseZ);
        cabin.rotation.y = spec.rot;
        cabin.scale.setScalar(spec.scale);

        const body = new THREE.Mesh(cabinBodyGeometry, cabinWallMaterial);
        body.position.y = 1.3;
        cabin.add(body);

        const roof = new THREE.Mesh(cabinRoofGeometry, cabinRoofMaterial);
        roof.position.y = 3.52;
        cabin.add(roof);

        const door = new THREE.Mesh(cabinDoorGeometry, ironMaterial);
        door.position.set(0, 0.78, 1.84);
        cabin.add(door);

        for (const wx of [-1.15, 1.15]) {
          const windowMesh = new THREE.Mesh(cabinWindowGeometry, windowMaterial);
          windowMesh.position.set(wx, 1.48, 1.82);
          cabin.add(windowMesh);

          const glow = new THREE.Sprite(windowGlowMaterial);
          glow.position.set(wx, 1.48, 2.06);
          glow.scale.set(2.5, 2.5, 1);
          cabin.add(glow);
        }

        // Stone chimney poking through the snow-covered roof.
        const chimney = new THREE.Mesh(cabinChimneyGeometry, stoneMaterial);
        chimney.position.set(1.25, 4.16, -0.55);
        cabin.add(chimney);
        const chimneySnow = new THREE.Mesh(cabinChimneySnowGeometry, propSnowMaterial);
        chimneySnow.position.set(1.25, 4.98, -0.55);
        cabin.add(chimneySnow);

        // A drift of snow pillowed against the front wall.
        const drift = new THREE.Mesh(cabinDriftGeometry, propSnowMaterial);
        drift.position.set(0.1, 0.1, 2.25);
        drift.scale.set(2.05, 0.34, 0.72);
        cabin.add(drift);

        // Wreath on the door with a tiny golden star.
        const wreath = new THREE.Mesh(wreathGeometry, wreathMaterial);
        wreath.position.set(0, 1.28, 1.93);
        cabin.add(wreath);
        const wreathStar = new THREE.Mesh(wreathStarGeometry, windowMaterial);
        wreathStar.position.set(0, 1.28, 1.99);
        cabin.add(wreathStar);

        // Porch glow beside the door.
        const porchGlow = new THREE.Sprite(windowGlowMaterial);
        porchGlow.position.set(0.92, 1.72, 2.05);
        porchGlow.scale.set(1.9, 1.9, 1);
        cabin.add(porchGlow);

        // Warm light spilling onto the snow in front of the cabin.
        const spill = new THREE.Mesh(groundPoolGeometry, cabinPoolMaterial);
        spill.rotation.y = spec.rot;
        spill.position.set(0.4, 0.035, 3.6);
        spill.scale.set(9.6, 1, 6.4);
        spill.renderOrder = 1;
        cabin.add(spill);

        // Icicle lights running along the eave.
        const cos = Math.cos(spec.rot);
        const sin = Math.sin(spec.rot);
        for (let b = 0; b < 11; b += 1) {
          const lx = -1.85 + b * 0.37;
          const ly = 2.74 + (b % 2 === 0 ? 0 : -0.07);
          const lz = 1.9;
          fairyBulbSpecs.push({
            p: [
              baseX + (lx * cos + lz * sin) * spec.scale,
              ly * spec.scale,
              baseZ + (-lx * sin + lz * cos) * spec.scale,
            ],
            s: [0.055, 0.066, 0.055],
            c: b % 3 === 2 ? fairyColors.ice : b % 2 === 0 ? fairyColors.gold : fairyColors.cream,
          });
        }

        // Chimney smoke — animated in the frame loop.
        const chimneyX = baseX + (1.25 * cos + -0.55 * sin) * spec.scale;
        const chimneyZ = baseZ + (-1.25 * sin + -0.55 * cos) * spec.scale;
        for (let s = 0; s < 4; s += 1) {
          const puff = new THREE.Sprite(
            new THREE.SpriteMaterial({
              map: smokeTexture,
              color: 0xbfd2ea,
              transparent: true,
              opacity: 0,
              depthWrite: false,
            }),
          );
          puff.renderOrder = 4;
          scene.add(puff);
          smokePuffs.push({
            sprite: puff,
            x: chimneyX,
            y: 5.14 * spec.scale,
            z: chimneyZ,
            phase: s / 4 + smokeRng() * 0.1 + (Math.abs(spec.z) % 3) * 0.05,
            speed: 0.08 + smokeRng() * 0.025,
            drift: 0.7 + smokeRng() * 0.55,
            scale: (0.72 + smokeRng() * 0.3) * spec.scale,
          });
        }

        scene.add(cabin);
      });

      /* --------------------------- lanterns ---------------------- */
      type LampSpec = {
        cx: number;
        z: number;
        side: -1 | 1;
        baseX: number;
        lanternX: number;
      };
      const lamps: LampSpec[] = [];
      for (let z = 9, i = 0; z > END_Z - 36; z -= 13, i += 1) {
        const side: -1 | 1 = i % 2 === 0 ? -1 : 1;
        const cx = pathX(z);
        const baseX = cx + side * 4.3;
        lamps.push({ cx, z, side, baseX, lanternX: baseX - side * 0.82 });
      }

      const LAMP_TOP = 4.06;
      const LANTERN_Y = 3.74;
      const poleGeometry = new THREE.CylinderGeometry(0.72, 1, 1, 8);
      const armGeometry = new THREE.BoxGeometry(1, 1, 1);
      const hangerGeometry = new THREE.BoxGeometry(1, 1, 1);
      const capGeometry = new THREE.CylinderGeometry(1, 1, 1, 10);
      const lanternGeometry = new THREE.CylinderGeometry(0.2, 0.185, 0.52, 12, 1, false);
      const lanternMaterial = new THREE.MeshBasicMaterial({
        map: lanternTexture,
        fog: false,
      });
      const ironCapMaterial = new THREE.MeshStandardMaterial({
        color: 0x1c2433,
        roughness: 0.6,
        metalness: 0.35,
      });

      const poleMesh = new THREE.InstancedMesh(poleGeometry, ironMaterial, lamps.length);
      const armMesh = new THREE.InstancedMesh(armGeometry, ironMaterial, lamps.length);
      const hangerMesh = new THREE.InstancedMesh(hangerGeometry, ironMaterial, lamps.length);
      const capMesh = new THREE.InstancedMesh(capGeometry, ironCapMaterial, lamps.length * 2);
      const lanternMesh = new THREE.InstancedMesh(lanternGeometry, lanternMaterial, lamps.length);

      const lampMatrix = new THREE.Matrix4();
      const lampQuat = new THREE.Quaternion();
      const lampPos = new THREE.Vector3();
      const lampScale = new THREE.Vector3();

      const lampGlowMaterial = new THREE.SpriteMaterial({
        map: sharedGlowTexture,
        color: 0xffbd6a,
        transparent: true,
        opacity: 0.74,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      });
      const poolGeometry = new THREE.PlaneGeometry(1, 1);
      poolGeometry.rotateX(-Math.PI / 2);
      const poolMaterial = new THREE.MeshBasicMaterial({
        map: poolTexture,
        color: 0xffb35c,
        transparent: true,
        opacity: 0.68,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
      });

      lamps.forEach((lamp, index) => {
        if (!scene) return;

        // Pole
        lampQuat.identity();
        lampPos.set(lamp.baseX, LAMP_TOP / 2, lamp.z);
        lampScale.set(0.082, LAMP_TOP, 0.082);
        lampMatrix.compose(lampPos, lampQuat, lampScale);
        poleMesh.setMatrixAt(index, lampMatrix);

        // Arm reaching toward the lane
        const armX = (lamp.baseX + lamp.lanternX) / 2;
        lampPos.set(armX, LAMP_TOP - 0.02, lamp.z);
        lampScale.set(Math.abs(lamp.baseX - lamp.lanternX) + 0.14, 0.065, 0.065);
        lampMatrix.compose(lampPos, lampQuat, lampScale);
        armMesh.setMatrixAt(index, lampMatrix);

        // Tiny hanger
        lampPos.set(lamp.lanternX, LAMP_TOP - 0.06, lamp.z);
        lampScale.set(0.036, 0.12, 0.036);
        lampMatrix.compose(lampPos, lampQuat, lampScale);
        hangerMesh.setMatrixAt(index, lampMatrix);

        // Lantern body
        lampPos.set(lamp.lanternX, LANTERN_Y, lamp.z);
        lampScale.set(1, 1, 1);
        lampMatrix.compose(lampPos, lampQuat, lampScale);
        lanternMesh.setMatrixAt(index, lampMatrix);

        // Top and bottom caps
        lampPos.set(lamp.lanternX, LANTERN_Y + 0.285, lamp.z);
        lampScale.set(0.165, 0.07, 0.165);
        lampMatrix.compose(lampPos, lampQuat, lampScale);
        capMesh.setMatrixAt(index * 2, lampMatrix);

        lampPos.set(lamp.lanternX, LANTERN_Y - 0.285, lamp.z);
        lampScale.set(0.145, 0.065, 0.145);
        lampMatrix.compose(lampPos, lampQuat, lampScale);
        capMesh.setMatrixAt(index * 2 + 1, lampMatrix);

        // Halo
        const glow = new THREE.Sprite(lampGlowMaterial);
        glow.position.set(lamp.lanternX, LANTERN_Y, lamp.z);
        glow.scale.set(4.7, 4.7, 1);
        glow.renderOrder = 3;
        scene.add(glow);

        // Warm pool on the snow
        const pool = new THREE.Mesh(poolGeometry, poolMaterial);
        pool.position.set(lamp.cx + lamp.side * 0.85, 0.044, lamp.z);
        pool.scale.set(10.6, 1, 7.4);
        pool.renderOrder = 1;
        scene.add(pool);
      });

      [poleMesh, armMesh, hangerMesh, capMesh, lanternMesh].forEach((mesh) => {
        mesh.instanceMatrix.needsUpdate = true;
        mesh.frustumCulled = false;
        scene?.add(mesh);
      });

      /* ------------------ warm horizon and village ---------------- */
      const horizonGlowMaterial = new THREE.SpriteMaterial({
        map: sharedGlowTexture,
        color: 0xffb45a,
        transparent: true,
        opacity: 0.28,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: false,
        fog: false,
      });
      const horizonGlow = new THREE.Sprite(horizonGlowMaterial);
      horizonGlow.position.set(pathX(END_Z - 44), 10, END_Z - 44);
      horizonGlow.scale.set(86, 62, 1);
      horizonGlow.renderOrder = 2;
      scene.add(horizonGlow);

      const villagePositions: number[] = [];
      const villageRng = mulberry32(512);
      for (let i = 0; i < 26; i += 1) {
        villagePositions.push(
          pathX(END_Z - 36) + (villageRng() - 0.5) * 24,
          0.7 + villageRng() * 5.6,
          END_Z - 33 - villageRng() * 14,
        );
      }
      const villageGeometry = new THREE.BufferGeometry();
      villageGeometry.setAttribute(
        'position',
        new THREE.Float32BufferAttribute(villagePositions, 3),
      );
      const villageMaterial = new THREE.PointsMaterial({
        color: 0xffc26e,
        size: 0.28,
        sizeAttenuation: true,
        transparent: true,
        opacity: 0.95,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        fog: false,
      });
      const villageLights = new THREE.Points(villageGeometry, villageMaterial);
      villageLights.frustumCulled = false;
      villageLights.renderOrder = 3;
      scene.add(villageLights);

      /* ================================================================ */
      /*  A living winter lane: new scenery dressed along the walk        */
      /* ================================================================ */
      const zoneRng = mulberry32(7071);
      const icicleGeometry = new THREE.ConeGeometry(1, 1, 5);
      const icicleSpecs: InstanceSpec[] = [];
      const orbGeometry = new THREE.SphereGeometry(1, 10, 8);
      const orbSpecs: InstanceSpec[] = [];
      const orbMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff });
      const unitBox = new THREE.BoxGeometry(1, 1, 1);

      /* ---------------- 1 · Split-rail fences & lane dressing ---------------- */
      const fenceParts: InstanceSpec[] = [];
      const fenceSnow: InstanceSpec[] = [];
      const fenceRuns: { side: -1 | 1; zStart: number; zEnd: number; offset: number }[] = [
        { side: 1, zStart: 13.2, zEnd: 2.6, offset: 5.25 },
        { side: -1, zStart: -11.2, zEnd: -15.8, offset: 5.35 },
        { side: -1, zStart: -21.2, zEnd: -25.6, offset: 5.35 },
        { side: 1, zStart: -57.5, zEnd: -72.5, offset: 5.25 },
        { side: 1, zStart: -116.2, zEnd: -125.6, offset: 5.2 },
        { side: -1, zStart: -136.4, zEnd: -148.6, offset: 5.15 },
      ];
      fenceRuns.forEach((run) => {
        const span = run.zStart - run.zEnd;
        const count = Math.max(2, Math.round(span / 2.2) + 1);
        const pts: { x: number; z: number }[] = [];
        for (let i = 0; i < count; i += 1) {
          const z = lerp(run.zStart, run.zEnd, i / (count - 1));
          const x = pathX(z) + run.side * run.offset;
          const h = 0.98 + 0.07 * Math.sin(z * 0.9 + run.side);
          const tilt = (run.side === -1 ? 1 : -1) * (0.03 + 0.03 * Math.sin(z * 0.7 + i));
          fenceParts.push({ p: [x, 0.12 + h / 2, z], r: [0, 0, tilt], s: [0.13, h, 0.13] });
          fenceSnow.push({ p: [x - tilt * h * 0.5, 0.12 + h + 0.035, z], s: [0.18, 0.08, 0.18] });
          pts.push({ x, z });
        }
        for (let i = 0; i < pts.length - 1; i += 1) {
          const a = pts[i];
          const b = pts[i + 1];
          const dx = b.x - a.x;
          const dz = b.z - a.z;
          const len = Math.hypot(dx, dz);
          const yaw = Math.atan2(dx, dz);
          fenceParts.push({
            p: [(a.x + b.x) / 2, 0.5, (a.z + b.z) / 2],
            r: [0, yaw, 0],
            s: [0.07, 0.09, len + 0.1],
          });
          fenceParts.push({
            p: [(a.x + b.x) / 2, 0.86, (a.z + b.z) / 2],
            r: [0, yaw, 0],
            s: [0.07, 0.09, len + 0.1],
          });
          fenceSnow.push({
            p: [(a.x + b.x) / 2, 0.93, (a.z + b.z) / 2],
            r: [0, yaw, 0],
            s: [0.105, 0.05, len * 0.95],
          });
        }
      });

      /* ---------------- 2 · Welcome arch (hero → chapter one) ---------------- */
      const addHangingLantern = (
        x: number,
        y: number,
        z: number,
        scale = 1,
        glowSize = 3.4,
      ) => {
        const group = new THREE.Group();
        const glass = new THREE.Mesh(lanternGeometry, lanternMaterial);
        group.add(glass);
        const top = new THREE.Mesh(capGeometry, ironCapMaterial);
        top.position.y = 0.285;
        top.scale.set(0.165, 0.07, 0.165);
        group.add(top);
        const bottom = new THREE.Mesh(capGeometry, ironCapMaterial);
        bottom.position.y = -0.285;
        bottom.scale.set(0.145, 0.065, 0.145);
        group.add(bottom);
        group.position.set(x, y, z);
        group.scale.setScalar(scale);
        scene?.add(group);
        addGlow(x, y, z, 0xffbd6a, 0.72, glowSize * scale);
        return group;
      };

      const archZ = -8.2;
      const archCX = pathX(archZ);
      const archHalf = 4.75;
      const archGroup = new THREE.Group();
      archGroup.position.set(archCX, 0, archZ);

      for (const side of [-1, 1] as const) {
        const base = new THREE.Mesh(unitBox, stoneMaterial);
        base.position.set(side * archHalf, 0.22, 0);
        base.scale.set(0.68, 0.44, 0.68);
        archGroup.add(base);

        const post = new THREE.Mesh(unitBox, woodMaterial);
        post.position.set(side * archHalf, 2.75, 0);
        post.scale.set(0.36, 5.1, 0.36);
        archGroup.add(post);

        const postSnow = new THREE.Mesh(unitBox, propSnowMaterial);
        postSnow.position.set(side * archHalf, 5.36, 0);
        postSnow.scale.set(0.52, 0.16, 0.52);
        archGroup.add(postSnow);

        const finial = new THREE.Mesh(orbGeometry, goldMaterial);
        finial.position.set(side * archHalf, 5.58, 0);
        finial.scale.setScalar(0.13);
        archGroup.add(finial);

        const brace = new THREE.Mesh(unitBox, woodMaterial);
        brace.position.set(side * (archHalf - 0.62), 4.74, 0);
        brace.rotation.z = side * -0.62;
        brace.scale.set(0.15, 1.15, 0.17);
        archGroup.add(brace);
      }

      const archBeam = new THREE.Mesh(unitBox, woodMaterial);
      archBeam.position.set(0, 5.3, 0);
      archBeam.scale.set(archHalf * 2 + 1.1, 0.36, 0.4);
      archGroup.add(archBeam);

      const archBeamSnow = new THREE.Mesh(unitBox, propSnowMaterial);
      archBeamSnow.position.set(0, 5.56, 0.02);
      archBeamSnow.scale.set(archHalf * 2 + 1.2, 0.15, 0.5);
      archGroup.add(archBeamSnow);

      const archLowerBeam = new THREE.Mesh(unitBox, woodMaterial);
      archLowerBeam.position.set(0, 4.82, 0);
      archLowerBeam.scale.set(archHalf * 2 - 0.4, 0.16, 0.28);
      archGroup.add(archLowerBeam);

      // Evergreen garland draped along the beam.
      const garlandMaterial = new THREE.MeshStandardMaterial({
        color: 0x1d4634,
        roughness: 0.92,
        flatShading: true,
      });
      const garlandGeometry = new THREE.IcosahedronGeometry(1, 0);
      for (let i = 0; i < 19; i += 1) {
        const t = i / 18;
        const sprig = new THREE.Mesh(garlandGeometry, garlandMaterial);
        sprig.position.set(
          lerp(-archHalf + 0.2, archHalf - 0.2, t),
          5.24 + 0.09 * Math.sin(i * 2.1),
          0.24,
        );
        sprig.rotation.set(i * 0.7, i * 1.1, i * 0.4);
        sprig.scale.set(0.3 + 0.07 * Math.sin(i * 1.7), 0.24, 0.2);
        archGroup.add(sprig);
      }

      // The hanging wooden plaque.
      const signTexture = makeSignTexture();
      const plaqueBack = new THREE.Mesh(unitBox, woodMaterial);
      plaqueBack.position.set(0, 4.3, 0.03);
      plaqueBack.scale.set(3.02, 0.98, 0.09);
      archGroup.add(plaqueBack);

      const plaque = new THREE.Mesh(
        new THREE.PlaneGeometry(2.9, 0.9),
        new THREE.MeshBasicMaterial({ map: signTexture, transparent: true, fog: false }),
      );
      plaque.position.set(0, 4.3, 0.085);
      archGroup.add(plaque);

      for (const cx of [-1.2, 1.2]) {
        const chain = new THREE.Mesh(unitBox, ironMaterial);
        chain.position.set(cx, 4.76, 0.03);
        chain.scale.set(0.035, 0.34, 0.035);
        archGroup.add(chain);
      }

      scene.add(archGroup);

      // Lanterns hanging from the arch.
      addHangingLantern(archCX - 2.45, 4.36, archZ + 0.05, 0.95, 2.0);
      addHangingLantern(archCX + 2.45, 4.36, archZ + 0.05, 0.95, 2.0);
      for (const lx of [-2.45, 2.45]) {
        const chain = new THREE.Mesh(unitBox, ironMaterial);
        chain.position.set(archCX + lx, 4.84, archZ + 0.05);
        chain.scale.set(0.035, 0.4, 0.035);
        scene.add(chain);
      }

      // Fairy lights strung under the arch beam.
      for (let i = 0; i < 17; i += 1) {
        const t = i / 16;
        const drop = 0.14 * 4 * t * (1 - t);
        fairyBulbSpecs.push({
          p: [archCX + lerp(-archHalf + 0.35, archHalf - 0.35, t), 4.72 - drop, archZ + 0.24],
          s: [0.065, 0.075, 0.065],
          c: i % 4 === 1 ? fairyColors.cream : i % 4 === 3 ? fairyColors.ice : fairyColors.gold,
        });
      }
      for (let i = 0; i < 15; i += 1) {
        const lx = -archHalf + 0.35 + (i / 14) * (archHalf * 2 - 0.7);
        const len = 0.24 + zoneRng() * 0.52;
        icicleSpecs.push({
          p: [archCX + lx, 4.74 - 0.1 - len / 2, archZ + 0.16],
          r: [Math.PI, 0, 0],
          s: [0.05 + zoneRng() * 0.025, len, 0.05 + zoneRng() * 0.025],
        });
      }
      const archPool = new THREE.Mesh(groundPoolGeometry, cabinPoolMaterial);
      archPool.position.set(archCX, 0.05, archZ);
      archPool.scale.set(10.5, 1, 8.5);
      archPool.renderOrder = 1;
      scene.add(archPool);
      addGlow(archCX, 4.9, archZ, 0xffbd6a, 0.2, 4.2);

      /* ---------------- 3 · Signpost, snowman family & mailbox ---------------- */
      const signZ = 11.2;
      const signGroup = new THREE.Group();
      signGroup.position.set(pathX(signZ) + 4.95, 0, signZ);
      const signPole = new THREE.Mesh(unitBox, woodMaterial);
      signPole.position.y = 1.5;
      signPole.scale.set(0.15, 3.0, 0.15);
      signGroup.add(signPole);
      const signTop = new THREE.Mesh(orbGeometry, goldMaterial);
      signTop.position.y = 3.08;
      signTop.scale.set(0.1, 0.16, 0.1);
      signGroup.add(signTop);
      const boardA = new THREE.Mesh(unitBox, woodDeckMaterial);
      boardA.position.set(-0.34, 2.5, 0.04);
      boardA.rotation.y = 0.22;
      boardA.scale.set(1.25, 0.26, 0.07);
      signGroup.add(boardA);
      const boardB = new THREE.Mesh(unitBox, woodDeckMaterial);
      boardB.position.set(-0.2, 2.14, 0.04);
      boardB.rotation.y = 0.34;
      boardB.scale.set(1.05, 0.22, 0.07);
      signGroup.add(boardB);
      for (const [bx, by, bw] of [
        [-0.86, 2.54, 0.62],
        [-0.68, 2.17, 0.62],
      ] as const) {
        const stripe = new THREE.Mesh(unitBox, propSnowMaterial);
        stripe.position.set(bx, by, 0.075);
        stripe.rotation.y = by > 2.3 ? 0.22 : 0.34;
        stripe.scale.set(bw, 0.055, 0.075);
        signGroup.add(stripe);
      }
      const signSnow = new THREE.Mesh(unitBox, propSnowMaterial);
      signSnow.position.y = 3.02;
      signSnow.scale.set(0.22, 0.08, 0.22);
      signGroup.add(signSnow);
      scene.add(signGroup);

      // Snowman family waving from the right side of the lane.
      const snowmanBallGeometry = new THREE.IcosahedronGeometry(1, 1);
      const snowmanEyeGeometry = new THREE.SphereGeometry(1, 6, 5);
      const snowmanNoseGeometry = new THREE.ConeGeometry(1, 1, 6);
      const snowmanArmGeometry = new THREE.CylinderGeometry(0.68, 1, 1, 5);
      const snowmanScarfGeometry = new THREE.TorusGeometry(0.22, 0.075, 6, 14);
      const addSnowman = (
        x: number,
        z: number,
        scale: number,
        yaw: number,
        scarfIndex: number,
        bucketHat: boolean,
      ) => {
        const g = new THREE.Group();
        g.position.set(x, 0, z);
        g.rotation.y = yaw;
        g.scale.setScalar(scale);

        const balls: [number, number][] = [
          [0.52, 0.5],
          [0.37, 1.12],
          [0.27, 1.6],
        ];
        balls.forEach(([radius, y]) => {
          const ball = new THREE.Mesh(snowmanBallGeometry, propSnowMaterial);
          ball.position.y = y;
          ball.scale.set(radius, radius * 0.94, radius);
          g.add(ball);
        });

        for (const ex of [-0.085, 0.085]) {
          const eye = new THREE.Mesh(snowmanEyeGeometry, coalMaterial);
          eye.position.set(ex, 1.67, 0.228);
          eye.scale.setScalar(0.033);
          g.add(eye);
        }

        const nose = new THREE.Mesh(snowmanNoseGeometry, carrotMaterial);
        nose.position.set(0, 1.6, 0.38);
        nose.rotation.x = Math.PI / 2;
        nose.scale.set(0.05, 0.27, 0.05);
        g.add(nose);

        for (const [bx, by, bz] of [
          [0, 1.26, 0.31],
          [0, 1.08, 0.355],
        ] as const) {
          const button = new THREE.Mesh(snowmanEyeGeometry, coalMaterial);
          button.position.set(bx, by, bz);
          button.scale.setScalar(0.036);
          g.add(button);
        }

        const scarf = new THREE.Mesh(snowmanScarfGeometry, scarfMaterials[scarfIndex % 3]);
        scarf.position.set(0, 1.4, 0);
        scarf.rotation.x = Math.PI / 2;
        g.add(scarf);
        const tail = new THREE.Mesh(unitBox, scarfMaterials[scarfIndex % 3]);
        tail.position.set(0.2, 1.21, 0.2);
        tail.rotation.z = 0.24;
        tail.scale.set(0.13, 0.42, 0.07);
        g.add(tail);

        for (const side of [-1, 1] as const) {
          const arm = new THREE.Mesh(snowmanArmGeometry, woodMaterial);
          arm.position.set(side * 0.62, 1.42, 0);
          arm.rotation.z = -side * 1.15;
          arm.scale.set(0.03, 0.72, 0.03);
          g.add(arm);
        }

        if (bucketHat) {
          const bucket = new THREE.Mesh(
            new THREE.CylinderGeometry(0.17, 0.13, 0.28, 10),
            goldMaterial,
          );
          bucket.position.y = 1.98;
          bucket.rotation.z = 0.14;
          g.add(bucket);
        } else {
          const brim = new THREE.Mesh(
            new THREE.CylinderGeometry(0.38, 0.38, 0.045, 12),
            coalMaterial,
          );
          brim.position.y = 1.85;
          g.add(brim);
          const crown = new THREE.Mesh(
            new THREE.CylinderGeometry(0.22, 0.24, 0.4, 12),
            coalMaterial,
          );
          crown.position.y = 2.06;
          g.add(crown);
          const band = new THREE.Mesh(scarfGeometryForBand(0.246), scarfMaterials[(scarfIndex + 1) % 3]);
          band.position.y = 1.94;
          g.add(band);
        }

        scene?.add(g);
      };
      function scarfGeometryForBand(radius: number): THREE.CylinderGeometry {
        return new THREE.CylinderGeometry(radius, radius, 0.075, 12);
      }

      addSnowman(pathX(5.6) + 5.55, 5.6, 1.0, -0.34, 0, false);
      addSnowman(pathX(3.2) + 6.25, 3.2, 0.78, -0.42, 2, false);
      addSnowman(pathX(6.9) + 6.55, 6.9, 0.56, -0.2, 1, true);

      // Mailbox by the fence.
      const mailboxZ = -15.2;
      const mailboxGroup = new THREE.Group();
      mailboxGroup.position.set(pathX(mailboxZ) + 5.2, 0, mailboxZ);
      mailboxGroup.rotation.y = -0.35;
      const mailboxPost = new THREE.Mesh(unitBox, woodMaterial);
      mailboxPost.position.y = 0.62;
      mailboxPost.scale.set(0.11, 1.24, 0.11);
      mailboxGroup.add(mailboxPost);
      const mailboxBody = new THREE.Mesh(unitBox, towerStoneMaterial);
      mailboxBody.position.y = 1.36;
      mailboxBody.scale.set(0.36, 0.32, 0.6);
      mailboxGroup.add(mailboxBody);
      const mailboxSnow = new THREE.Mesh(unitBox, propSnowMaterial);
      mailboxSnow.position.y = 1.55;
      mailboxSnow.scale.set(0.4, 0.09, 0.64);
      mailboxGroup.add(mailboxSnow);
      const mailboxFlagPole = new THREE.Mesh(unitBox, scarfMaterials[0]);
      mailboxFlagPole.position.set(0.2, 1.42, 0.08);
      mailboxFlagPole.scale.set(0.035, 0.3, 0.04);
      mailboxGroup.add(mailboxFlagPole);
      const mailboxFlag = new THREE.Mesh(unitBox, scarfMaterials[0]);
      mailboxFlag.position.set(0.29, 1.53, 0.08);
      mailboxFlag.scale.set(0.18, 0.11, 0.04);
      mailboxGroup.add(mailboxFlag);
      const mailboxStar = new THREE.Mesh(wreathStarGeometry, windowMaterial);
      mailboxStar.position.set(0, 1.36, 0.31);
      mailboxGroup.add(mailboxStar);
      scene.add(mailboxGroup);

      // A snow-dusted bench in the gap in the left fence.
      const benchZ = -18.5;
      const benchGroup = new THREE.Group();
      benchGroup.position.set(pathX(benchZ) - 5.35, 0, benchZ);
      benchGroup.rotation.y = Math.PI / 2 - 0.16;
      for (const bx of [-0.82, 0.82]) {
        const legFrame = new THREE.Mesh(unitBox, ironMaterial);
        legFrame.position.set(bx, 0.31, 0.02);
        legFrame.scale.set(0.1, 0.62, 0.56);
        benchGroup.add(legFrame);
        const backPost = new THREE.Mesh(unitBox, ironMaterial);
        backPost.position.set(bx, 0.95, -0.26);
        backPost.rotation.x = -0.16;
        backPost.scale.set(0.09, 0.78, 0.09);
        benchGroup.add(backPost);
      }
      for (const sz of [0.26, 0.09, -0.08]) {
        const slat = new THREE.Mesh(unitBox, woodDeckMaterial);
        slat.position.set(0, 0.62, sz);
        slat.scale.set(1.95, 0.07, 0.15);
        benchGroup.add(slat);
      }
      for (const sy of [0.86, 1.05, 1.24]) {
        const backSlat = new THREE.Mesh(unitBox, woodDeckMaterial);
        backSlat.position.set(0, sy, -0.28 - (sy - 0.86) * 0.16);
        backSlat.rotation.x = -0.16;
        backSlat.scale.set(1.95, 0.15, 0.06);
        benchGroup.add(backSlat);
      }
      const seatSnow = new THREE.Mesh(snowmanBallGeometry, propSnowMaterial);
      seatSnow.position.set(0, 0.69, 0.1);
      seatSnow.scale.set(0.97, 0.09, 0.26);
      benchGroup.add(seatSnow);
      const seatSnowB = new THREE.Mesh(snowmanBallGeometry, propSnowMaterial);
      seatSnowB.position.set(0, 0.7, 0.22);
      seatSnowB.scale.set(0.6, 0.075, 0.13);
      benchGroup.add(seatSnowB);
      const backSnow = new THREE.Mesh(snowmanBallGeometry, propSnowMaterial);
      backSnow.position.set(0, 1.35, -0.38);
      backSnow.rotation.x = -0.16;
      backSnow.scale.set(0.96, 0.055, 0.07);
      benchGroup.add(backSnow);
      scene.add(benchGroup);

      /* ---------------- 4 · Frozen creek & wooden footbridge ---------------- */
      const creekMesh = new THREE.Mesh(buildCreekGeometry(), iceMaterial);
      creekMesh.position.y = 0.024;
      scene.add(creekMesh);

      const bridgeZStart = -41.9;
      const bridgeZEnd = -50.9;
      const bridgeMid = (bridgeZStart + bridgeZEnd) / 2;
      const bridgeCX = pathX(bridgeMid);
      const bridgeWood: InstanceSpec[] = [];
      const bridgeSnow: InstanceSpec[] = [];
      const bridgeDeckY = 0.125;

      // Planks across the deck.
      let plankIndex = 0;
      for (let z = bridgeZStart - 0.22; z > bridgeZEnd + 0.08; z -= 0.44, plankIndex += 1) {
        const yaw = laneYaw(z);
        bridgeWood.push({
          p: [pathX(z), 0.083 + 0.004 * Math.sin(plankIndex * 1.7), z],
          r: [0, yaw, 0],
          s: [6.95 + 0.08 * Math.sin(plankIndex * 2.3), 0.085, 0.38],
        });
        if (plankIndex % 2 === 0) {
          bridgeSnow.push({
            p: [pathX(z) - 2.25, bridgeDeckY + 0.012, z],
            r: [0, yaw, 0],
            s: [0.75, 0.035, 0.34],
          });
        }
        if (plankIndex % 3 === 1) {
          bridgeSnow.push({
            p: [pathX(z) + 2.2, bridgeDeckY + 0.012, z],
            r: [0, yaw, 0],
            s: [0.5, 0.035, 0.34],
          });
        }
      }

      // Twin stringers under the deck, then railings on both sides.
      for (let z = bridgeZStart - 1.1; z > bridgeZEnd + 0.5; z -= 2.2) {
        const yaw = laneYaw(z);
        for (const side of [-1, 1] as const) {
          bridgeWood.push({
            p: [pathX(z) + side * 3.34, 0.0, z],
            r: [0, yaw, 0],
            s: [0.17, 0.24, 2.24],
          });
        }
      }

      for (const side of [-1, 1] as const) {
        const posts: { x: number; z: number }[] = [];
        const postCount = 8;
        for (let i = 0; i < postCount; i += 1) {
          const z = lerp(bridgeZStart - 0.35, bridgeZEnd + 0.35, i / (postCount - 1));
          const x = pathX(z) + side * 3.28;
          bridgeWood.push({ p: [x, bridgeDeckY + 0.5, z], s: [0.15, 1.0, 0.17] });
          bridgeSnow.push({ p: [x, bridgeDeckY + 1.04, z], s: [0.2, 0.075, 0.21] });
          posts.push({ x, z });
        }
        for (let i = 0; i < posts.length - 1; i += 1) {
          const a = posts[i];
          const b = posts[i + 1];
          const dx = b.x - a.x;
          const dz = b.z - a.z;
          const len = Math.hypot(dx, dz);
          const yaw = Math.atan2(dx, dz);
          bridgeWood.push({
            p: [(a.x + b.x) / 2, bridgeDeckY + 0.95, (a.z + b.z) / 2],
            r: [0, yaw, 0],
            s: [0.12, 0.1, len + 0.08],
          });
          bridgeWood.push({
            p: [(a.x + b.x) / 2, bridgeDeckY + 0.52, (a.z + b.z) / 2],
            r: [0, yaw, 0],
            s: [0.08, 0.07, len + 0.04],
          });
          bridgeSnow.push({
            p: [(a.x + b.x) / 2, bridgeDeckY + 1.03, (a.z + b.z) / 2],
            r: [0, yaw, 0],
            s: [0.155, 0.055, len * 0.95],
          });
        }
      }

      // Lantern-topped newel posts at both ends of the bridge.
      for (const endZ of [bridgeZStart + 0.15, bridgeZEnd - 0.15]) {
        for (const side of [-1, 1] as const) {
          const nx = pathX(endZ) + side * 3.3;
          bridgeWood.push({ p: [nx, 0.78, endZ], s: [0.3, 1.56, 0.32] });
          bridgeSnow.push({ p: [nx, 1.62, endZ], s: [0.4, 0.1, 0.42] });
          orbSpecs.push({
            p: [nx, 1.86, endZ],
            s: [0.16, 0.2, 0.16],
            c: [2.2, 1.45, 0.66],
          });
          addGlow(nx, 1.88, endZ, 0xffbd6a, 0.62, 1.5);
        }
      }

      const bridgePool = new THREE.Mesh(groundPoolGeometry, cabinPoolMaterial);
      bridgePool.position.set(bridgeCX, 0.185, bridgeMid);
      bridgePool.scale.set(7.6, 1, 9.8);
      bridgePool.renderOrder = 1;
      scene.add(bridgePool);

      // Snow-capped stones along the creek banks and pale glints on the ice.
      const creekStones: InstanceSpec[] = [];
      for (const side of [-1, 1] as const) {
        for (let k = 0; k < 10; k += 1) {
          const worldX = bridgeCX + side * (6.2 + k * 1.4 + zoneRng() * 0.9);
          const edge = creekZ(worldX) + (zoneRng() > 0.5 ? 1 : -1) * (2.85 + zoneRng() * 0.8);
          creekStones.push({
            p: [worldX, 0.12, edge],
            r: [zoneRng() * 0.4, zoneRng() * Math.PI, zoneRng() * 0.3],
            s: [0.4 + zoneRng() * 0.5, 0.24 + zoneRng() * 0.26, 0.42 + zoneRng() * 0.5],
          });
        }
        for (let k = 0; k < 3; k += 1) {
          const worldX = bridgeCX + side * (8 + k * 6.5);
          addGlow(worldX, 0.3, creekZ(worldX), 0x74b6ff, 0.18, 1.4);
        }
      }
      scene.add(makeInstanced(icicleGeometry, propSnowMaterial, creekStones));
      creekStones.length = 0;

      /* ---------------- 5 · String lights across the lane ---------------- */
      const wireMaterial = new THREE.LineBasicMaterial({
        color: 0x283348,
        transparent: true,
        opacity: 0.9,
      });
      const addCatenary = (
        ax: number,
        ay: number,
        az: number,
        bx: number,
        by: number,
        bz: number,
        sag: number,
        bulbCount: number,
        palette: HdrColor[],
        bulbScale: number,
        phase = 0,
      ) => {
        const pts: THREE.Vector3[] = [];
        const steps = 28;
        for (let i = 0; i <= steps; i += 1) {
          const t = i / steps;
          const drop = sag * 4 * t * (1 - t);
          pts.push(new THREE.Vector3(lerp(ax, bx, t), lerp(ay, by, t) - drop, lerp(az, bz, t)));
        }
        const wire = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), wireMaterial);
        wire.frustumCulled = false;
        scene?.add(wire);
        for (let k = 0; k < bulbCount; k += 1) {
          const t = (k + 0.5) / bulbCount;
          const drop = sag * 4 * t * (1 - t);
          fairyBulbSpecs.push({
            p: [lerp(ax, bx, t), lerp(ay, by, t) - drop - 0.075, lerp(az, bz, t)],
            s: [bulbScale, bulbScale * 1.18, bulbScale],
            c: palette[(k + phase) % palette.length],
          });
        }
      };

      const swagPalette = [fairyColors.gold, fairyColors.cream, fairyColors.ice, fairyColors.rose];
      // Warm swags strung between existing lantern poles.
      for (const [ia, ib] of [
        [1, 2],
        [3, 4],
        [5, 6],
        [9, 10],
        [11, 12],
        [13, 14],
      ] as const) {
        const a = lamps[ia];
        const b = lamps[ib];
        if (!a || !b) continue;
        addCatenary(
          a.baseX,
          LAMP_TOP - 0.04,
          a.z,
          b.baseX,
          LAMP_TOP - 0.04,
          b.z,
          0.88,
          20,
          swagPalette,
          0.068,
          ia,
        );
      }

      const makeHaloPoints = (positions: number[], colors: number[], size: number) => {
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
        const material = new THREE.PointsMaterial({
          map: sharedGlowTexture,
          size,
          sizeAttenuation: true,
          vertexColors: true,
          transparent: true,
          opacity: 0.9,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          fog: false,
        });
        const points = new THREE.Points(geometry, material);
        points.frustumCulled = false;
        points.renderOrder = 5;
        return points;
      };

      /* ---------------- 6 · Wishing grove & lantern-lit pond (chapter two) ---------------- */
      const wishHaloPositions: number[] = [];
      const wishHaloColors: number[] = [];
      const orbPalette: { c: HdrColor; halo: HdrColor }[] = [
        { c: [2.2, 1.4, 0.62], halo: [1.0, 0.68, 0.36] },
        { c: [1.9, 1.72, 1.4], halo: [0.95, 0.86, 0.7] },
        { c: [0.95, 1.5, 2.1], halo: [0.5, 0.76, 1.0] },
        { c: [2.0, 0.9, 0.98], halo: [1.0, 0.52, 0.58] },
        { c: [2.05, 1.32, 0.86], halo: [1.0, 0.62, 0.42] },
      ];
      const wishingDefs: { x: number; z: number; height: number; seed: number }[] = [
        { x: pathX(-76) + 7.4, z: -76, height: 8.2, seed: 11 },
        { x: pathX(-93) + 6.6, z: -93, height: 7.4, seed: 23 },
        { x: pathX(-108) + 7.0, z: -108, height: 8.0, seed: 37 },
        { x: pathX(-121) + 8.4, z: -121, height: 8.8, seed: 41 },
        { x: pathX(-96) - 6.2, z: -96, height: 7.8, seed: 53 },
        { x: pathX(-121) - 7.4, z: -121, height: 8.5, seed: 67 },
        { x: pathX(-129) - 8.4, z: -129, height: 8.4, seed: 71 },
      ];
      const allBranchSegments: WishingTreeShape['segments'] = [];
      const wishingPoolMaterial = new THREE.MeshBasicMaterial({
        map: poolTexture,
        color: 0xffb866,
        transparent: true,
        opacity: 0.24,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
      });

      wishingDefs.forEach((def, treeIndex) => {
        const rng = mulberry32(def.seed);
        const shape = growWishingTree(def.x, def.z, def.height, rng);
        allBranchSegments.push(...shape.segments);

        shape.tips.forEach((tip) => {
          const spawn = tip.big ? rng() < 0.74 : rng() < 0.2;
          if (!spawn) return;
          const drop = 0.28 + rng() * 0.26;
          const radius = (tip.big ? 0.15 : 0.11) + rng() * 0.07;
          const swatch = orbPalette[Math.floor(rng() * orbPalette.length)];
          orbSpecs.push({
            p: [tip.p.x, tip.p.y - drop, tip.p.z],
            s: [radius * 1.1, radius * 1.34, radius * 1.1],
            c: swatch.c,
          });
          wishHaloPositions.push(tip.p.x, tip.p.y - drop, tip.p.z);
          wishHaloColors.push(swatch.halo[0], swatch.halo[1], swatch.halo[2]);
        });

        const pool = new THREE.Mesh(groundPoolGeometry, wishingPoolMaterial);
        pool.position.set(def.x, 0.045, def.z);
        pool.scale.set(9.5, 1, 9.5);
        pool.renderOrder = 1;
        scene?.add(pool);
        if (treeIndex % 2 === 0) {
          addGlow(def.x, def.height * 0.6, def.z, 0xffb866, 0.16, 2.2);
        }
      });

      // Every bare branch in the grove drawn in a single instanced call.
      const branchGeometry = new THREE.CylinderGeometry(0.7, 1, 1, 5);
      const branchMaterial = new THREE.MeshStandardMaterial({
        color: 0x2c2421,
        roughness: 0.9,
        flatShading: true,
      });
      const branchMesh = new THREE.InstancedMesh(
        branchGeometry,
        branchMaterial,
        allBranchSegments.length,
      );
      {
        const matrix = new THREE.Matrix4();
        const quat = new THREE.Quaternion();
        const up = new THREE.Vector3(0, 1, 0);
        const dir = new THREE.Vector3();
        const mid = new THREE.Vector3();
        const scale = new THREE.Vector3();
        allBranchSegments.forEach((seg, index) => {
          dir.subVectors(seg.b, seg.a);
          const length = dir.length();
          dir.normalize();
          quat.setFromUnitVectors(up, dir);
          mid.addVectors(seg.a, seg.b).multiplyScalar(0.5);
          scale.set(seg.r, length, seg.r);
          matrix.compose(mid, quat, scale);
          branchMesh.setMatrixAt(index, matrix);
        });
        branchMesh.instanceMatrix.needsUpdate = true;
        branchMesh.frustumCulled = false;
        scene.add(branchMesh);
      }
      scene.add(makeHaloPoints(wishHaloPositions, wishHaloColors, 0.52));

      // Frozen pond tucked behind the grove on the right.
      const pondX = pathX(-112) + 10.6;
      const pondZ = -112;
      const pondTexture = iceTexture.clone();
      pondTexture.needsUpdate = true;
      pondTexture.repeat.set(2.4, 2.4);
      const pondMaterial = new THREE.MeshStandardMaterial({
        map: pondTexture,
        color: 0xcfeaff,
        roughness: 0.12,
        metalness: 0.4,
        emissive: 0x0d2c48,
        emissiveIntensity: 0.45,
      });
      const pondGeometry = new THREE.CircleGeometry(1, 44);
      pondGeometry.rotateX(-Math.PI / 2);
      const pond = new THREE.Mesh(pondGeometry, pondMaterial);
      pond.position.set(pondX, 0.034, pondZ);
      pond.scale.set(5.2, 1, 7.4);
      scene.add(pond);
      addGlow(pondX, 0.35, pondZ, 0x78b8ff, 0.16, 3.4);

      const pondMoundSpecs: InstanceSpec[] = [];
      for (let i = 0; i < 26; i += 1) {
        const angle = (i / 26) * Math.PI * 2 + 0.12;
        const wobble = 1.01 + 0.035 * Math.sin(i * 2.3);
        pondMoundSpecs.push({
          p: [pondX + Math.cos(angle) * 5.2 * wobble, 0.05, pondZ + Math.sin(angle) * 7.4 * wobble],
          r: [0, angle, 0],
          s: [0.75 + zoneRng() * 0.45, 0.2 + zoneRng() * 0.14, 0.55 + zoneRng() * 0.35],
        });
      }
      scene.add(makeInstanced(new THREE.IcosahedronGeometry(1, 1), propSnowMaterial, pondMoundSpecs));

      // Little ice lanterns glowing on the pond.
      for (const [lx, lz] of [
        [-1.9, -3.3],
        [1.7, -1.6],
        [-0.5, 0.5],
        [2.3, 2.5],
        [-2.1, 3.2],
        [0.7, 4.7],
      ] as const) {
        const block = new THREE.Mesh(snowmanBallGeometry, propSnowMaterial);
        block.position.set(pondX + lx, 0.14, pondZ + lz);
        block.scale.set(0.26, 0.18, 0.26);
        scene.add(block);
        orbSpecs.push({
          p: [pondX + lx, 0.35, pondZ + lz],
          s: [0.12, 0.15, 0.12],
          c: [2.2, 1.45, 0.66],
        });
        addGlow(pondX + lx, 0.38, pondZ + lz, 0xffbd6a, 0.5, 1.05);
      }

      /* ---------------- 7 · Snowbound gazebo (chapter two) ---------------- */
      const gazeboX = pathX(-113.5) - 8.6;
      const gazeboZ = -113.5;
      const gazebo = new THREE.Group();
      gazebo.position.set(gazeboX, 0, gazeboZ);

      const gzFloor = new THREE.Mesh(new THREE.CylinderGeometry(3.35, 3.6, 0.26, 8), stoneMaterial);
      gzFloor.position.y = 0.13;
      gazebo.add(gzFloor);
      const gzFloorInlay = new THREE.Mesh(new THREE.CylinderGeometry(2.35, 2.35, 0.03, 24), towerStoneMaterial);
      gzFloorInlay.position.y = 0.27;
      gazebo.add(gzFloorInlay);

      const gzPostGeo = new THREE.BoxGeometry(0.2, 3.1, 0.2);
      const gzPosts: { x: number; z: number }[] = [];
      for (let k = 0; k < 6; k += 1) {
        const angle = Math.PI / 6 + (k * Math.PI) / 3;
        const px = Math.cos(angle) * 2.95;
        const pz = Math.sin(angle) * 2.95;
        gzPosts.push({ x: px, z: pz });
        const post = new THREE.Mesh(gzPostGeo, woodMaterial);
        post.position.set(px, 1.8, pz);
        gazebo.add(post);
        const cap = new THREE.Mesh(unitBox, propSnowMaterial);
        cap.position.set(px, 3.41, pz);
        cap.scale.set(0.3, 0.1, 0.3);
        gazebo.add(cap);
      }
      for (let k = 0; k < 5; k += 1) {
        const a = gzPosts[k];
        const b = gzPosts[k + 1];
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const len = Math.hypot(dx, dz);
        const rail = new THREE.Mesh(unitBox, woodDeckMaterial);
        rail.position.set((a.x + b.x) / 2, 1.0, (a.z + b.z) / 2);
        rail.rotation.y = Math.atan2(-dz, dx);
        rail.scale.set(len - 0.18, 0.09, 0.09);
        gazebo.add(rail);
        const midRail = new THREE.Mesh(unitBox, woodDeckMaterial);
        midRail.position.set((a.x + b.x) / 2, 0.62, (a.z + b.z) / 2);
        midRail.rotation.y = Math.atan2(-dz, dx);
        midRail.scale.set(len - 0.18, 0.06, 0.06);
        gazebo.add(midRail);
      }

      const gzRing = new THREE.Mesh(new THREE.TorusGeometry(2.95, 0.12, 6, 24), woodMaterial);
      gzRing.rotation.x = Math.PI / 2;
      gzRing.position.y = 3.32;
      gazebo.add(gzRing);

      const gzRoof = new THREE.Mesh(new THREE.ConeGeometry(4.1, 2.05, 6), cabinRoofMaterial);
      gzRoof.position.y = 4.38;
      gzRoof.rotation.y = Math.PI / 6;
      gazebo.add(gzRoof);
      const gzCeiling = new THREE.Mesh(
        new THREE.ConeGeometry(3.94, 1.9, 6),
        new THREE.MeshStandardMaterial({
          color: 0x2a2320,
          roughness: 0.9,
          side: THREE.BackSide,
        }),
      );
      gzCeiling.position.y = 4.36;
      gzCeiling.rotation.y = Math.PI / 6;
      gazebo.add(gzCeiling);

      const gzGarland = new THREE.Mesh(new THREE.TorusGeometry(3.78, 0.13, 6, 30), garlandMaterial);
      gzGarland.rotation.x = Math.PI / 2;
      gzGarland.position.y = 3.44;
      gazebo.add(gzGarland);

      const gzFinial = new THREE.Mesh(orbGeometry, goldMaterial);
      gzFinial.position.y = 5.52;
      gzFinial.scale.set(0.18, 0.24, 0.18);
      gazebo.add(gzFinial);

      const gzPool = new THREE.Mesh(groundPoolGeometry, cabinPoolMaterial);
      gzPool.position.y = 0.3;
      gzPool.scale.set(6.6, 1, 6.6);
      gzPool.renderOrder = 1;
      gazebo.add(gzPool);
      scene.add(gazebo);

      const gzChain = new THREE.Mesh(unitBox, ironMaterial);
      gzChain.position.set(gazeboX, 3.55, gazeboZ);
      gzChain.scale.set(0.035, 0.8, 0.035);
      scene.add(gzChain);
      addHangingLantern(gazeboX, 2.92, gazeboZ, 1.1, 2.3);
      addGlow(gazeboX, 4.5, gazeboZ, 0xffbd6a, 0.2, 3.0);

      for (let k = 0; k < 20; k += 1) {
        const angle = (k / 20) * Math.PI * 2;
        fairyBulbSpecs.push({
          p: [gazeboX + Math.cos(angle) * 3.86, 3.4, gazeboZ + Math.sin(angle) * 3.86],
          s: [0.07, 0.082, 0.07],
          c: k % 3 === 0 ? fairyColors.ice : k % 2 === 0 ? fairyColors.gold : fairyColors.cream,
        });
      }

      /* ---------------- 8 · Threshold gates & avenue of stars (chapter three) ---------------- */
      const gateMetalMaterial = new THREE.MeshStandardMaterial({
        color: 0x2a3448,
        roughness: 0.42,
        metalness: 0.55,
      });
      const starGeometry = new THREE.OctahedronGeometry(1, 0);
      const spinningStars: { mesh: THREE.Mesh; speed: number }[] = [];
      const addStarMesh = (
        x: number,
        y: number,
        z: number,
        sx: number,
        sy: number,
        sz: number,
        rgb: HdrColor,
        spinSpeed: number,
      ) => {
        const material = new THREE.MeshBasicMaterial({ fog: false });
        material.color.setRGB(rgb[0], rgb[1], rgb[2]);
        const mesh = new THREE.Mesh(starGeometry, material);
        mesh.position.set(x, y, z);
        mesh.scale.set(sx, sy, sz);
        scene?.add(mesh);
        if (spinSpeed > 0) spinningStars.push({ mesh, speed: spinSpeed });
        return mesh;
      };

      const addGate = (zg: number, span: number, accent: 'gold' | 'ice') => {
        const gcx = pathX(zg);
        const group = new THREE.Group();
        group.position.set(gcx, 0, zg);

        for (const side of [-1, 1] as const) {
          const plinth = new THREE.Mesh(unitBox, stoneMaterial);
          plinth.position.set(side * span, 0.3, 0);
          plinth.scale.set(1.08, 0.6, 1.08);
          group.add(plinth);
          const plinth2 = new THREE.Mesh(unitBox, stoneMaterial);
          plinth2.position.set(side * span, 0.74, 0);
          plinth2.scale.set(0.84, 0.3, 0.84);
          group.add(plinth2);
          const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.38, 4.95, 10), stoneMaterial);
          shaft.position.set(side * span, 0.9 + 4.95 / 2, 0);
          group.add(shaft);
          for (const bandY of [1.55, 5.7]) {
            const band = new THREE.Mesh(new THREE.CylinderGeometry(0.39, 0.41, 0.14, 10), goldMaterial);
            band.position.set(side * span, bandY, 0);
            group.add(band);
          }
          const cap = new THREE.Mesh(unitBox, goldMaterial);
          cap.position.set(side * span, 5.95, 0);
          cap.scale.set(0.94, 0.22, 0.94);
          group.add(cap);
          const snow = new THREE.Mesh(unitBox, propSnowMaterial);
          snow.position.set(side * span, 6.12, 0.02);
          snow.scale.set(1.04, 0.14, 1.04);
          group.add(snow);
          orbSpecs.push({
            p: [gcx + side * span, 6.48, zg],
            s: [0.19, 0.25, 0.19],
            c: accent === 'gold' ? [2.2, 1.45, 0.66] : [0.95, 1.6, 2.2],
          });
        }

        const archRing = new THREE.Mesh(
          new THREE.TorusGeometry(span, 0.18, 8, 46, Math.PI),
          gateMetalMaterial,
        );
        archRing.position.set(0, 5.95, 0);
        group.add(archRing);
        const innerRing = new THREE.Mesh(
          new THREE.TorusGeometry(span - 0.44, 0.07, 6, 40, Math.PI),
          goldMaterial,
        );
        innerRing.position.set(0, 5.95, 0);
        group.add(innerRing);
        const snowArc = new THREE.Mesh(
          new THREE.TorusGeometry(span + 0.07, 0.13, 6, 40, Math.PI * 0.62),
          propSnowMaterial,
        );
        snowArc.position.set(0, 6.12, 0.02);
        snowArc.rotation.z = Math.PI * 0.19;
        group.add(snowArc);
        scene?.add(group);

        // Star hanging in the crown of the arch.
        const starY = 5.95 + span - 0.66;
        addStarMesh(
          gcx,
          starY,
          zg + 0.06,
          0.56,
          0.82,
          0.2,
          accent === 'gold' ? [2.35, 1.55, 0.68] : [1.0, 1.68, 2.3],
          0.35,
        );
        addGlow(gcx, starY, zg + 0.14, accent === 'gold' ? 0xffc97a : 0x9fd8ff, 0.62, 2.1);
        addGlow(gcx, 5.95 + span, zg, accent === 'gold' ? 0xffb866 : 0x86c4ff, 0.2, 4.4);

        // Bulbs following the curve of the arch.
        const palette =
          accent === 'gold'
            ? [fairyColors.gold, fairyColors.cream, fairyColors.gold, fairyColors.rose, fairyColors.cream]
            : [fairyColors.ice, fairyColors.cream, fairyColors.ice, fairyColors.rose, fairyColors.cream];
        for (let k = 0; k < 23; k += 1) {
          const angle = lerp(0.07, 0.93, k / 22) * Math.PI;
          fairyBulbSpecs.push({
            p: [
              gcx + Math.cos(angle) * (span + 0.14),
              5.95 + Math.sin(angle) * (span + 0.14) + 0.08,
              zg + 0.16,
            ],
            s: [0.078, 0.09, 0.078],
            c: palette[k % palette.length],
          });
        }
        for (let k = 1; k <= 15; k += 1) {
          const angle = (k / 16) * Math.PI;
          const len = 0.3 + zoneRng() * 0.62;
          icicleSpecs.push({
            p: [
              gcx + Math.cos(angle) * (span - 0.28),
              5.95 + Math.sin(angle) * (span - 0.28) - 0.12 - len / 2,
              zg,
            ],
            r: [Math.PI, 0, 0],
            s: [0.055 + zoneRng() * 0.025, len, 0.055 + zoneRng() * 0.025],
          });
        }
      };

      addGate(-134, 4.7, 'gold');
      addGate(-156, 4.45, 'ice');

      // Braziers flanking the first gate.
      const flameTongueMaterial = new THREE.MeshBasicMaterial({ fog: false });
      flameTongueMaterial.color.setRGB(2.35, 1.2, 0.32);
      const flameCoreMaterial = new THREE.MeshBasicMaterial({ fog: false });
      flameCoreMaterial.color.setRGB(2.9, 2.35, 1.25);
      const flameTongueGeometry = new THREE.ConeGeometry(0.19, 0.66, 7);
      const flameCoreGeometry = new THREE.ConeGeometry(0.1, 0.42, 6);
      const flames: { sprite: THREE.Sprite; baseY: number; phase: number; speed: number; baseScale: number }[] = [];
      for (const side of [-1, 1] as const) {
        const bz = -132.2;
        const bx = pathX(bz) + side * 3.95;
        const pedestal = new THREE.Mesh(
          new THREE.CylinderGeometry(0.26, 0.4, 1.0, 8),
          stoneMaterial,
        );
        pedestal.position.set(bx, 0.5, bz);
        scene.add(pedestal);
        const bowl = new THREE.Mesh(
          new THREE.CylinderGeometry(0.56, 0.34, 0.32, 8),
          gateMetalMaterial,
        );
        bowl.position.set(bx, 1.14, bz);
        scene.add(bowl);
        const rim = new THREE.Mesh(new THREE.TorusGeometry(0.56, 0.05, 6, 16), goldMaterial);
        rim.position.set(bx, 1.3, bz);
        rim.rotation.x = Math.PI / 2;
        scene.add(rim);
        const outer = addGlow(bx, 1.85, bz, 0xff9a3c, 0.62, 1.05);
        const inner = addGlow(bx, 1.72, bz, 0xffe2a6, 0.9, 0.48);
        flames.push({ sprite: outer, baseY: 1.85, phase: side * 1.7, speed: 9.1, baseScale: 1.05 });
        flames.push({ sprite: inner, baseY: 1.72, phase: side * 1.7 + 0.8, speed: 12.3, baseScale: 0.48 });
        for (const [fx, fz, fs, tilt] of [
          [0, 0, 1, 0],
          [0.16, 0.05, 0.7, 0.32],
          [-0.15, -0.06, 0.62, -0.28],
        ] as const) {
          const tongue = new THREE.Mesh(flameTongueGeometry, flameTongueMaterial);
          tongue.position.set(bx + fx, 1.56 + fs * 0.24, bz + fz);
          tongue.rotation.z = tilt;
          tongue.scale.set(fs, fs, fs);
          scene.add(tongue);
        }
        const core = new THREE.Mesh(flameCoreGeometry, flameCoreMaterial);
        core.position.set(bx, 1.52, bz);
        scene.add(core);
        const pool = new THREE.Mesh(groundPoolGeometry, cabinPoolMaterial);
        pool.position.set(bx, 0.055, bz);
        pool.scale.set(5.8, 1, 4.6);
        pool.renderOrder = 1;
        scene.add(pool);
      }

      // Pairs of star-topped poles lining the avenue between the gates.
      const poleSpecs: InstanceSpec[] = [];
      const poleStarSpecs: InstanceSpec[] = [];
      const poleHaloPositions: number[] = [];
      const poleHaloColors: number[] = [];
      const poleRuns: { x: number; z: number }[][] = [[], []];
      const poleZs = [-121.5, -144.5, -165.5];
      poleZs.forEach((pz, index) => {
        for (const side of [-1, 1] as const) {
          const px = pathX(pz) + side * 5.35;
          poleSpecs.push({ p: [px, 2.62, pz], s: [1, 5.0, 1] });
          const warm = index !== 1;
          const rgb: HdrColor = warm ? [2.25, 1.5, 0.68] : [0.95, 1.62, 2.25];
          const halo: HdrColor = warm ? [1.0, 0.72, 0.4] : [0.5, 0.76, 1.0];
          poleStarSpecs.push({
            p: [px, 5.4, pz],
            r: [0, 0, index * 0.4 + (side > 0 ? 0.2 : -0.2)],
            s: [0.36, 0.54, 0.13],
            c: rgb,
          });
          poleHaloPositions.push(px, 5.4, pz);
          poleHaloColors.push(halo[0], halo[1], halo[2]);
          addGlow(px, 5.4, pz, warm ? 0xffc97a : 0x9fd8ff, 0.46, 1.25);
          poleRuns[side === -1 ? 0 : 1].push({ x: px, z: pz });
        }
      });
      scene.add(
        makeInstanced(new THREE.CylinderGeometry(0.07, 0.11, 1, 8), gateMetalMaterial, poleSpecs),
      );
      scene.add(
        makeInstanced(starGeometry, new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false }), poleStarSpecs),
      );
      scene.add(makeHaloPoints(poleHaloPositions, poleHaloColors, 0.6));

      // Side garlands of light linking the star poles.
      poleRuns.forEach((run, runIndex) => {
        for (let i = 0; i < run.length - 1; i += 1) {
          const a = run[i];
          const b = run[i + 1];
          const palette =
            i === 0
              ? [fairyColors.gold, fairyColors.cream, fairyColors.ice, fairyColors.gold, fairyColors.rose]
              : [fairyColors.ice, fairyColors.cream, fairyColors.gold, fairyColors.ice, fairyColors.rose];
          addCatenary(a.x, 5.06, a.z, b.x, 5.06, b.z, 0.55, 26, palette, 0.066, runIndex + i);
        }
      });

      /* ---------------- 9 · Midnight plaza, great tree & clock tower ---------------- */
      const plazaX = 0.9;
      const plazaZ = -211;
      const plazaTexture = snowTexture.clone();
      plazaTexture.needsUpdate = true;
      plazaTexture.repeat.set(6, 6);
      const plazaMaterial = new THREE.MeshStandardMaterial({
        map: plazaTexture,
        color: 0xe9f2fb,
        roughness: 0.9,
        metalness: 0.02,
      });
      const plazaFloor = new THREE.Mesh(new THREE.CircleGeometry(15.6, 56), plazaMaterial);
      plazaFloor.rotation.x = -Math.PI / 2;
      plazaFloor.position.set(plazaX, 0.036, plazaZ);
      scene.add(plazaFloor);

      const medallion = new THREE.Mesh(new THREE.CircleGeometry(6.3, 44), pondMaterial);
      medallion.rotation.x = -Math.PI / 2;
      medallion.position.set(plazaX, 0.044, plazaZ);
      scene.add(medallion);

      const ringGold = new THREE.Mesh(
        new THREE.TorusGeometry(7.3, 0.075, 6, 80),
        new THREE.MeshBasicMaterial({ color: 0xc79a5a }),
      );
      ringGold.rotation.x = -Math.PI / 2;
      ringGold.position.set(plazaX, 0.052, plazaZ);
      scene.add(ringGold);
      const ringIce = new THREE.Mesh(
        new THREE.TorusGeometry(11.9, 0.05, 6, 90),
        new THREE.MeshBasicMaterial({ color: 0x86a9d4 }),
      );
      ringIce.rotation.x = -Math.PI / 2;
      ringIce.position.set(plazaX, 0.052, plazaZ);
      scene.add(ringIce);

      // A ring of lantern bollards around the plaza, open toward the arriving lane.
      const bollardSpecs: InstanceSpec[] = [];
      const bollardHaloPositions: number[] = [];
      const bollardHaloColors: number[] = [];
      for (let k = 0; k < 18; k += 1) {
        const angle = (k / 18) * Math.PI * 2 + 0.18;
        const bx = plazaX + Math.cos(angle) * 14.2;
        const bz = plazaZ + Math.sin(angle) * 14.2;
        if (bz > plazaZ + 8.4) continue;
        bollardSpecs.push({ p: [bx, 0.5, bz], s: [1, 0.92, 1] });
        orbSpecs.push({ p: [bx, 1.1, bz], s: [0.17, 0.21, 0.17], c: [2.15, 1.42, 0.66] });
        bollardHaloPositions.push(bx, 1.12, bz);
        bollardHaloColors.push(1.0, 0.7, 0.38);
      }
      scene.add(
        makeInstanced(new THREE.CylinderGeometry(0.12, 0.19, 1, 6), stoneMaterial, bollardSpecs),
      );
      scene.add(makeHaloPoints(bollardHaloPositions, bollardHaloColors, 0.56));

      // Gateway pillars where the lane opens into the plaza.
      for (const side of [-1, 1] as const) {
        const entryZ = -194.6;
        const ex = pathX(entryZ) + side * 4.35;
        const base = new THREE.Mesh(
          new THREE.CylinderGeometry(0.42, 0.52, 0.5, 8),
          stoneMaterial,
        );
        base.position.set(ex, 0.25, entryZ);
        scene.add(base);
        const shaft = new THREE.Mesh(
          new THREE.CylinderGeometry(0.2, 0.28, 2.5, 8),
          stoneMaterial,
        );
        shaft.position.set(ex, 1.75, entryZ);
        scene.add(shaft);
        const snow = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 1), propSnowMaterial);
        snow.position.set(ex, 3.02, entryZ);
        snow.scale.set(0.34, 0.12, 0.34);
        scene.add(snow);
        orbSpecs.push({ p: [ex, 3.3, entryZ], s: [0.2, 0.26, 0.2], c: [2.2, 1.45, 0.66] });
        addGlow(ex, 3.32, entryZ, 0xffbd6a, 0.55, 1.7);
      }

      // The great tree: six snow-laden tiers, wrapped in a spiral of lights.
      const treeX = -8.6;
      const treeZ = -220;
      const treeHeight = 15.6;
      const treeBaseR = 4.35;
      const treeTiers = [
        { b: 0.05, t: 0.3, r: 1.0 },
        { b: 0.2, t: 0.45, r: 0.86 },
        { b: 0.36, t: 0.59, r: 0.72 },
        { b: 0.5, t: 0.72, r: 0.57 },
        { b: 0.63, t: 0.84, r: 0.43 },
        { b: 0.76, t: 0.94, r: 0.29 },
      ];
      const treeConeGeometry = new THREE.ConeGeometry(1, 1, 10, 1, false);
      const bigTreeFoliageSpecs: InstanceSpec[] = [];
      const bigTreeSnowSpecs: InstanceSpec[] = [];
      treeTiers.forEach((tier, index) => {
        const bottom = treeHeight * tier.b;
        const top = treeHeight * tier.t;
        const height = top - bottom;
        const radius = treeBaseR * tier.r;
        bigTreeFoliageSpecs.push({
          p: [treeX, bottom + height / 2, treeZ],
          r: [0, index * 0.35, 0],
          s: [radius, height, radius],
        });
        const capBottom = bottom + height * 0.4;
        const capHeight = height * 0.64;
        bigTreeSnowSpecs.push({
          p: [treeX, capBottom + capHeight / 2, treeZ],
          r: [0, index * 0.35, 0],
          s: [radius * 0.7, capHeight, radius * 0.7],
        });
      });
      const bigTreeMaterial = new THREE.MeshStandardMaterial({
        color: 0x9fd8bb,
        map: needleTexture,
        bumpMap: needleTexture,
        bumpScale: 0.12,
        roughness: 0.88,
        metalness: 0,
        flatShading: true,
      });
      scene.add(makeInstanced(treeConeGeometry, bigTreeMaterial, bigTreeFoliageSpecs));
      scene.add(makeInstanced(treeConeGeometry, propSnowMaterial, bigTreeSnowSpecs));
      const bigTrunk = new THREE.Mesh(
        new THREE.CylinderGeometry(0.38, 0.56, 2.0, 8),
        woodMaterial,
      );
      bigTrunk.position.set(treeX, 0.9, treeZ);
      scene.add(bigTrunk);

      const treeLightCount = isCompact ? 120 : 178;
      for (let k = 0; k < treeLightCount; k += 1) {
        const f = (k + 0.5) / treeLightCount;
        const y = treeHeight * (0.085 + f * 0.83);
        let radiusAtY = 0;
        for (const tier of treeTiers) {
          const bottom = tier.b * treeHeight;
          const top = tier.t * treeHeight;
          if (y >= bottom && y <= top) {
            const localRadius = treeBaseR * tier.r * (1 - (y - bottom) / (top - bottom));
            radiusAtY = Math.max(radiusAtY, localRadius);
          }
        }
        const angle = k * 0.52 + f * 2.2;
        const radius = radiusAtY + 0.09;
        const palette = [
          fairyColors.gold,
          fairyColors.cream,
          fairyColors.ice,
          fairyColors.rose,
          fairyColors.gold,
        ];
        fairyBulbSpecs.push({
          p: [treeX + Math.cos(angle) * radius, y, treeZ + Math.sin(angle) * radius],
          s: [0.088, 0.1, 0.088],
          c: palette[k % palette.length],
        });
      }

      const treeTopY = treeHeight + 0.55;
      addStarMesh(treeX, treeTopY, treeZ + 0.15, 1.05, 1.5, 0.32, [2.4, 1.6, 0.7], 0.28);
      addGlow(treeX, treeTopY, treeZ + 0.3, 0xffd07e, 0.8, 3.2);
      addGlow(treeX, treeTopY, treeZ + 0.3, 0xffb866, 0.24, 9.5);

      const treeHaloPositions: number[] = [];
      const treeHaloColors: number[] = [];
      for (let k = 0; k < 14; k += 1) {
        const f = (k + 0.5) / 14;
        const angle = k * 2.4;
        const y = treeHeight * (0.14 + f * 0.78);
        const radius = treeBaseR * (1 - f) * 0.85 + 0.4;
        treeHaloPositions.push(
          treeX + Math.cos(angle) * radius,
          y,
          treeZ + Math.sin(angle) * radius,
        );
        treeHaloColors.push(
          k % 3 === 0 ? 0.55 : 1.0,
          k % 3 === 0 ? 0.76 : 0.7,
          k % 3 === 0 ? 1.0 : 0.4,
        );
      }
      scene.add(makeHaloPoints(treeHaloPositions, treeHaloColors, 1.15));

      const treeAura = new THREE.Mesh(
        groundPoolGeometry,
        new THREE.MeshBasicMaterial({
          map: poolTexture,
          color: 0xffb45c,
          transparent: true,
          opacity: 0.36,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -1,
        }),
      );
      treeAura.position.set(treeX, 0.06, treeZ);
      treeAura.scale.set(18, 1, 18);
      treeAura.renderOrder = 1;
      scene.add(treeAura);

      // Wrapped presents nestled at the foot of the tree.
      const giftDefs: { x: number; z: number; w: number; h: number; d: number; rot: number; color: number }[] = [
        { x: -2.6, z: 3.9, w: 0.95, h: 0.78, d: 0.9, rot: 0.3, color: 0x8f2f3a },
        { x: -1.2, z: 4.5, w: 0.7, h: 0.95, d: 0.7, rot: -0.25, color: 0xb8873f },
        { x: 0.2, z: 4.1, w: 1.1, h: 0.62, d: 0.85, rot: 0.12, color: 0x2f6f80 },
        { x: 1.5, z: 4.4, w: 0.78, h: 0.86, d: 0.78, rot: 0.5, color: 0xd9d0bd },
        { x: -0.55, z: 3.55, w: 0.62, h: 0.55, d: 0.62, rot: 0.9, color: 0x5b4a8f },
      ];
      const ribbonMaterial = new THREE.MeshStandardMaterial({
        color: 0xf4d79c,
        roughness: 0.35,
        metalness: 0.45,
        emissive: 0x3a2a10,
        emissiveIntensity: 0.5,
      });
      const bowGeometry = new THREE.OctahedronGeometry(1, 0);
      giftDefs.forEach((gift) => {
        const g = new THREE.Group();
        g.position.set(treeX + gift.x, 0.05 + gift.h / 2, treeZ + gift.z);
        g.rotation.y = gift.rot;
        const box = new THREE.Mesh(
          unitBox,
          new THREE.MeshStandardMaterial({ color: gift.color, roughness: 0.6, metalness: 0.12 }),
        );
        box.scale.set(gift.w, gift.h, gift.d);
        g.add(box);
        const ribbonA = new THREE.Mesh(unitBox, ribbonMaterial);
        ribbonA.scale.set(gift.w + 0.03, gift.h + 0.03, 0.09);
        g.add(ribbonA);
        const ribbonB = new THREE.Mesh(unitBox, ribbonMaterial);
        ribbonB.scale.set(0.09, gift.h + 0.03, gift.d + 0.03);
        g.add(ribbonB);
        const bow = new THREE.Mesh(bowGeometry, ribbonMaterial);
        bow.position.y = gift.h / 2 + 0.06;
        bow.scale.set(0.16, 0.11, 0.16);
        g.add(bow);
        scene?.add(g);
      });

      // The clock tower keeps watch over the plaza, counting down to midnight.
      const towerX = 9.8;
      const towerZ = -224.5;
      const tower = new THREE.Group();
      tower.position.set(towerX, 0, towerZ);

      const tPlinth = new THREE.Mesh(unitBox, stoneMaterial);
      tPlinth.position.y = 0.22;
      tPlinth.scale.set(3.1, 0.44, 3.1);
      tower.add(tPlinth);
      const tBase = new THREE.Mesh(unitBox, towerStoneMaterial);
      tBase.position.y = 1.2;
      tBase.scale.set(2.6, 1.9, 2.6);
      tower.add(tBase);
      const tBaseLedge = new THREE.Mesh(unitBox, stoneMaterial);
      tBaseLedge.position.y = 2.22;
      tBaseLedge.scale.set(2.85, 0.22, 2.85);
      tower.add(tBaseLedge);
      const tShaft = new THREE.Mesh(unitBox, towerStoneMaterial);
      tShaft.position.y = 4.6;
      tShaft.scale.set(2.0, 4.55, 2.0);
      tower.add(tShaft);
      const tShaftLedge = new THREE.Mesh(unitBox, stoneMaterial);
      tShaftLedge.position.y = 6.95;
      tShaftLedge.scale.set(2.5, 0.2, 2.5);
      tower.add(tShaftLedge);
      const tStage = new THREE.Mesh(unitBox, towerStoneMaterial);
      tStage.position.y = 8.25;
      tStage.scale.set(2.35, 2.4, 2.35);
      tower.add(tStage);
      const tRoof = new THREE.Mesh(new THREE.ConeGeometry(2.05, 2.0, 4), cabinRoofMaterial);
      tRoof.position.y = 10.45;
      tRoof.rotation.y = Math.PI / 4;
      tower.add(tRoof);
      const tFinialPole = new THREE.Mesh(
        new THREE.CylinderGeometry(0.05, 0.07, 0.9, 6),
        goldMaterial,
      );
      tFinialPole.position.y = 11.72;
      tower.add(tFinialPole);

      const towerWindowGeometry = new THREE.PlaneGeometry(0.42, 0.62);
      for (const [wx, wy, wz] of [
        [0, 1.25, 1.305],
        [-0.42, 4.1, 1.005],
        [0.42, 4.1, 1.005],
        [-0.42, 5.6, 1.005],
        [0.42, 5.6, 1.005],
      ] as const) {
        const win = new THREE.Mesh(towerWindowGeometry, windowMaterial);
        win.position.set(wx, wy, wz);
        tower.add(win);
      }

      const clockFace = new THREE.Mesh(
        new THREE.CircleGeometry(0.98, 36),
        new THREE.MeshBasicMaterial({ map: makeClockTexture(), color: 0xe6dac4, fog: false }),
      );
      clockFace.position.set(0, 8.25, 1.19);
      tower.add(clockFace);
      const clockRim = new THREE.Mesh(new THREE.TorusGeometry(1.0, 0.085, 8, 36), goldMaterial);
      clockRim.position.set(0, 8.25, 1.215);
      tower.add(clockRim);

      const handMaterial = new THREE.MeshBasicMaterial({ color: 0x141c2b, fog: false });
      const clockHourHand = new THREE.Group();
      clockHourHand.position.set(0, 8.25, 1.228);
      const hourMesh = new THREE.Mesh(unitBox, handMaterial);
      hourMesh.scale.set(0.085, 0.52, 0.025);
      hourMesh.position.y = 0.2;
      clockHourHand.add(hourMesh);
      tower.add(clockHourHand);

      const clockMinuteHand = new THREE.Group();
      clockMinuteHand.position.set(0, 8.25, 1.248);
      const minuteMesh = new THREE.Mesh(unitBox, handMaterial);
      minuteMesh.scale.set(0.06, 0.78, 0.025);
      minuteMesh.position.y = 0.32;
      clockMinuteHand.add(minuteMesh);
      tower.add(clockMinuteHand);

      const clockHub = new THREE.Mesh(orbGeometry, goldMaterial);
      clockHub.position.set(0, 8.25, 1.262);
      clockHub.scale.setScalar(0.085);
      tower.add(clockHub);
      scene.add(tower);

      addStarMesh(towerX, 12.36, towerZ + 0.05, 0.38, 0.56, 0.15, [2.3, 1.55, 0.7], 0.4);
      addGlow(towerX, 12.36, towerZ + 0.12, 0xffd07e, 0.5, 1.6);

      for (const [dx, sx, sy, sz] of [
        [-1.55, 1.0, 0.34, 0.7],
        [1.5, 1.15, 0.4, 0.8],
        [0.2, 1.1, 0.26, 0.6],
      ] as const) {
        const drift = new THREE.Mesh(snowmanBallGeometry, propSnowMaterial);
        drift.position.set(towerX + dx, 0.14, towerZ + 1.65);
        drift.scale.set(sx, sy, sz);
        scene.add(drift);
      }

      /* ---------------- 10 · Rising sky lanterns over the plaza ---------------- */
      const skyLanternCount = isCompact ? 64 : 120;
      const skyLanternRng = mulberry32(1888);
      const skyLanternPositions = new Float32Array(skyLanternCount * 3);
      const skyLanternColors = new Float32Array(skyLanternCount * 3);
      const skyLanternSeeds: { speed: number; sway: number; phase: number; baseX: number }[] = [];
      const skyLanternMinY = 1.4;
      const skyLanternSpan = 25;
      for (let i = 0; i < skyLanternCount; i += 1) {
        const lx = plazaX + (skyLanternRng() - 0.5) * 46;
        const lz = -218 + (skyLanternRng() - 0.5) * 52;
        const ly = skyLanternMinY + skyLanternRng() * skyLanternSpan;
        skyLanternPositions[i * 3] = lx;
        skyLanternPositions[i * 3 + 1] = ly;
        skyLanternPositions[i * 3 + 2] = lz;
        const tintRoll = skyLanternRng();
        const tint: HdrColor =
          tintRoll < 0.62 ? [1.0, 0.8, 0.5] : tintRoll < 0.86 ? [1.0, 0.68, 0.42] : [1.0, 0.86, 0.66];
        skyLanternColors[i * 3] = tint[0];
        skyLanternColors[i * 3 + 1] = tint[1];
        skyLanternColors[i * 3 + 2] = tint[2];
        skyLanternSeeds.push({
          speed: 0.32 + skyLanternRng() * 0.55,
          sway: 0.25 + skyLanternRng() * 0.45,
          phase: skyLanternRng() * Math.PI * 2,
          baseX: lx,
        });
      }
      const skyLanternGeometry = new THREE.BufferGeometry();
      skyLanternGeometry.setAttribute('position', new THREE.BufferAttribute(skyLanternPositions, 3));
      skyLanternGeometry.setAttribute('color', new THREE.BufferAttribute(skyLanternColors, 3));
      const skyLanternMaterial = new THREE.PointsMaterial({
        map: makeSkyLanternTexture(),
        size: 1.15,
        sizeAttenuation: true,
        vertexColors: true,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        fog: false,
      });
      const skyLanterns = new THREE.Points(skyLanternGeometry, skyLanternMaterial);
      skyLanterns.frustumCulled = false;
      skyLanterns.renderOrder = 4;
      scene.add(skyLanterns);

      /* ---------------- 11 · Bake all the instanced dressing ---------------- */
      scene.add(makeInstanced(unitBox, woodMaterial, fenceParts));
      scene.add(makeInstanced(unitBox, propSnowMaterial, fenceSnow));
      scene.add(makeInstanced(unitBox, woodDeckMaterial, bridgeWood));
      scene.add(makeInstanced(unitBox, propSnowMaterial, bridgeSnow));
      scene.add(makeInstanced(icicleGeometry, icicleMaterial, icicleSpecs));
      scene.add(makeInstanced(orbGeometry, orbMaterial, orbSpecs));
      scene.add(makeInstanced(bulbGeometry, bulbMaterial, fairyBulbSpecs));

      /* ----------------------- falling snow ---------------------- */
      const snowRng = mulberry32(4242);
      const mainSnow = createSnowLayer({
        count: isCompact ? 700 : 1400,
        areaX: 17,
        areaZ: 18,
        yMin: 0.15,
        yMax: 13.5,
        size: isCompact ? 0.07 : 0.06,
        opacity: 0.9,
        color: 0xeaf2ff,
        additive: false,
        texture: flakeTexture,
        rng: snowRng,
        map: false,
      });
      const nearSnow = createSnowLayer({
        count: isCompact ? 42 : 90,
        areaX: 7.5,
        areaZ: 7.5,
        yMin: 0.2,
        yMax: 6.6,
        size: 0.19,
        opacity: 0.34,
        color: 0xfff0d8,
        additive: true,
        texture: flakeTexture,
        rng: snowRng,
        map: true,
      });
      scene.add(mainSnow.points, nearSnow.points);

      /* -------------------------- composer ----------------------- */
      composer = new EffectComposer(renderer);
      composer.addPass(new RenderPass(scene, camera));
      const bloomPass = new UnrealBloomPass(new THREE.Vector2(width, height), 0.52, 0.7, 0.62);
      composer.addPass(bloomPass);
      composer.addPass(new OutputPass());
      composer.setSize(width, height);

      /* --------------------------- state ------------------------- */
      const startHorizon = new THREE.Color('#16365e');
      const endHorizon = new THREE.Color('#4b4a68');
      const horizonColor = new THREE.Color();
      const startFog = new THREE.Color('#0a1c35');
      const midFog = new THREE.Color('#0d2a42');
      const endFog = new THREE.Color('#241c33');
      const fogColor = new THREE.Color();
      const lookTarget = new THREE.Vector3();
      const pointer = { x: 0, y: 0, tx: 0, ty: 0 };

      let smoothProgress = clamp(progressRef.current ?? 0, 0, 1);
      let time = 0;
      let lastFrame = 0;
      let lastZ = START_Z;
      let flow = 0;
      let fovKick = 0;
      let camRoll = 0;
      let previousTarget = smoothProgress;
      let inView = true;
      let readyFired = false;

      const handlePointerMove = (event: PointerEvent) => {
        if (event.pointerType === 'touch') return;
        pointer.tx = (event.clientX / window.innerWidth - 0.5) * 2;
        pointer.ty = (event.clientY / window.innerHeight - 0.5) * 2;
      };
      window.addEventListener('pointermove', handlePointerMove, { passive: true });
      cleanups.push(() => window.removeEventListener('pointermove', handlePointerMove));

      const resize = () => {
        const nextWidth = Math.max(1, mount.clientWidth || window.innerWidth);
        const nextHeight = Math.max(1, mount.clientHeight || window.innerHeight);
        if (nextWidth === width && nextHeight === height) return;
        width = nextWidth;
        height = nextHeight;

        if (renderer) {
          renderer.setPixelRatio(pixelRatio());
          renderer.setSize(width, height, false);
        }
        if (composer) composer.setSize(width, height);
        camera.aspect = width / height;
        camera.fov = width / height < 0.82 ? 68 : 56;
        camera.updateProjectionMatrix();
      };
      const resizeObserver = new ResizeObserver(resize);
      resizeObserver.observe(mount);
      cleanups.push(() => resizeObserver.disconnect());

      const intersectionObserver = new IntersectionObserver(
        (entries) => {
          inView = entries[0]?.isIntersecting ?? true;
        },
        { threshold: 0.01 },
      );
      intersectionObserver.observe(mount);
      cleanups.push(() => intersectionObserver.disconnect());

      const handleVisibility = () => {
        lastFrame = 0;
      };
      document.addEventListener('visibilitychange', handleVisibility);
      cleanups.push(() => document.removeEventListener('visibilitychange', handleVisibility));

      const handleContextLost = (event: Event) => {
        event.preventDefault();
        if (disposed) return;
        cleanup();
        onError();
      };
      renderer.domElement.addEventListener('webglcontextlost', handleContextLost);
      cleanups.push(() =>
        renderer?.domElement.removeEventListener('webglcontextlost', handleContextLost),
      );

      /* ---------------------------- loop ------------------------- */
      const frame = (now: number) => {
        if (disposed) return;
        raf = requestAnimationFrame(frame);

        if (!inView || document.hidden) {
          lastFrame = now;
          return;
        }

        const rawDt = lastFrame === 0 ? 1 / 60 : (now - lastFrame) / 1000;
        lastFrame = now;
        const dt = Math.min(Math.max(rawDt, 0.001), 0.05);
        time += dt;

        const target = clamp(progressRef.current ?? 0, 0, 1);
        if (reducedMotion) {
          smoothProgress = target;
        } else {
          smoothProgress += (target - smoothProgress) * (1 - Math.exp(-dt * 4.7));
        }

        const arrival = smoothstep(0.8, 0.985, smoothProgress);
        const glow = smoothstep(0.1, 0.96, smoothProgress);

        // Camera walks along the lane.
        const z = lerp(START_Z, END_Z, smoothProgress);
        const cameraSpeed = reducedMotion ? 0 : Math.min(40, Math.abs(z - lastZ) / dt);
        lastZ = z;
        flow += (cameraSpeed - flow) * Math.min(1, dt * 5);

        const progressVelocity = (target - previousTarget) / dt;
        previousTarget = target;
        const kickTarget = reducedMotion ? 0 : clamp(Math.abs(progressVelocity) * 7.5, 0, 1);
        fovKick += (kickTarget - fovKick) * Math.min(1, dt * 5.5);

        pointer.x += (pointer.tx - pointer.x) * Math.min(1, dt * 2.4);
        pointer.y += (pointer.ty - pointer.y) * Math.min(1, dt * 2.4);

        // Layered handheld drift — slow sway plus quicker micro-movement.
        const bob = reducedMotion
          ? 0
          : Math.sin(time * 0.6) * 0.045 + Math.sin(time * 1.17 + 1.3) * 0.02 + Math.sin(time * 2.9 + 0.4) * 0.007;
        const sway = reducedMotion
          ? 0
          : Math.sin(time * 0.23) * 0.09 + Math.sin(time * 0.51 + 2.1) * 0.035;

        // A little crane rise as the camera passes beneath the arch and gates.
        const passSwell = reducedMotion
          ? 0
          : Math.exp(-Math.pow((z + 8.2) / 7, 2)) * 0.2 +
            Math.exp(-Math.pow((z + 134) / 8, 2)) * 0.28 +
            Math.exp(-Math.pow((z + 156) / 8, 2)) * 0.24;

        camera.position.set(
          pathX(z) + sway + pointer.x * 0.46,
          EYE_HEIGHT + bob - pointer.y * 0.15 + arrival * 0.42 + passSwell,
          z - arrival * 1.8,
        );
        const aheadZ = z - 17;
        lookTarget.set(
          pathX(aheadZ) + pointer.x * 0.85,
          2.2 + arrival * 3.35 - pointer.y * 0.3 + (reducedMotion ? 0 : Math.sin(time * 0.37) * 0.06),
          aheadZ,
        );
        camera.lookAt(lookTarget);

        // Bank gently into the lane's curves while walking, with a slight
        // lean toward the pointer — the way a steadicam operator would.
        const curvature = pathX(z - 8) - 2 * pathX(z) + pathX(z + 8);
        const speedNorm = clamp(flow / 9, 0, 1);
        const rollTarget = reducedMotion
          ? 0
          : -clamp(curvature * 0.055, -0.055, 0.055) * speedNorm - pointer.x * 0.02;
        camRoll += (rollTarget - camRoll) * Math.min(1, dt * 3);
        camera.rotateZ(camRoll);

        const baseFovNow = width / height < 0.82 ? 68 : 56;
        // Slight telephoto squeeze on arrival for that title-card feeling.
        const nextFov = baseFovNow + fovKick * 3.2 - arrival * 3.2;
        if (Math.abs(camera.fov - nextFov) > 0.015) {
          camera.fov = nextFov;
          camera.updateProjectionMatrix();
        }

        // Sky and horizon follow the camera.
        skyGroup.position.copy(camera.position);
        skyUniforms.uGlow.value = 0.2 + glow * 1.05;
        skyUniforms.uTime.value = time;
        skyUniforms.uAurora.value = smoothstep(0.16, 0.42, smoothProgress) * (1 - arrival * 0.74);
        horizonColor.copy(startHorizon).lerp(endHorizon, glow * 0.7);
        skyUniforms.uHorizonColor.value.copy(horizonColor);

        // Fog warms from deep blue through teal toward plum as the plaza nears.
        fogColor
          .copy(startFog)
          .lerp(midFog, smoothstep(0.1, 0.55, smoothProgress))
          .lerp(endFog, smoothstep(0.55, 0.97, smoothProgress));
        if (scene?.fog) (scene.fog as THREE.FogExp2).color.copy(fogColor);
        if (scene?.background) (scene.background as THREE.Color).copy(fogColor).multiplyScalar(0.5);

        horizonGlow.position.set(pathX(END_Z - 44), 9 + arrival * 2.2, END_Z - 44);
        horizonGlowMaterial.opacity = 0.2 + glow * 0.46 + arrival * 0.14;
        const horizonScale = 82 + glow * 26 + arrival * 12;
        horizonGlow.scale.set(horizonScale, horizonScale * 0.7, 1);

        // Let the two nearest lanterns warm the snow around the camera.
        let nearest = 0;
        let secondNearest = 1;
        let nearestDistance = Infinity;
        let secondDistance = Infinity;
        for (let i = 0; i < lamps.length; i += 1) {
          const distance = Math.abs(lamps[i].z - z);
          if (distance < nearestDistance) {
            secondDistance = nearestDistance;
            secondNearest = nearest;
            nearestDistance = distance;
            nearest = i;
          } else if (distance < secondDistance) {
            secondDistance = distance;
            secondNearest = i;
          }
        }
        const lampA = lamps[nearest];
        const lampB = lamps[secondNearest];
        if (lampA) warmLightA.position.set(lampA.lanternX, LANTERN_Y, lampA.z);
        if (lampB) warmLightB.position.set(lampB.lanternX, LANTERN_Y, lampB.z);
        warmLightA.intensity = 26 + glow * 8;
        warmLightB.intensity = 20 + glow * 6;

        // Chimney smoke drifting up and away from the cabins.
        const animTime = reducedMotion ? 12.34 : time;
        for (let i = 0; i < smokePuffs.length; i += 1) {
          const puff = smokePuffs[i];
          const t = (animTime * puff.speed + puff.phase) % 1;
          const mat = puff.sprite.material as THREE.SpriteMaterial;
          puff.sprite.position.set(
            puff.x + puff.drift * t * t + Math.sin(animTime * 0.6 + puff.phase * 14) * 0.16 * t,
            puff.y + t * 3.7,
            puff.z - t * 0.9,
          );
          const s = puff.scale * (0.55 + t * 2.15);
          puff.sprite.scale.set(s, s, 1);
          mat.opacity = Math.min(1, t / 0.16) * Math.pow(1 - t, 1.35) * 0.5;
        }

        // Brazier flames breathe and waver.
        for (let i = 0; i < flames.length; i += 1) {
          const f = flames[i];
          const wob = Math.sin(animTime * f.speed + f.phase);
          const wob2 = Math.sin(animTime * f.speed * 0.43 + f.phase * 1.7);
          (f.sprite.material as THREE.SpriteMaterial).opacity = 0.74 + 0.2 * wob * wob2;
          f.sprite.position.y = f.baseY + 0.06 * wob;
          const lift = f.baseScale * (0.92 + 0.12 * wob2);
          f.sprite.scale.set(lift * 0.82, lift * 1.2, 1);
        }

        // The clock sweeps toward midnight; the plaza lanterns climb into the sky.
        const settle = smoothstep(0.6, 0.945, smoothProgress);
        clockMinuteHand.rotation.z = -(1 - settle) * Math.PI * 2 * 1.65;
        clockHourHand.rotation.z = -(1 - settle) * 0.66;

        skyLanternMaterial.opacity =
          smoothstep(0.56, 0.74, smoothProgress) * (0.74 + arrival * 0.26);
        if (!reducedMotion) {
          for (let i = 0; i < skyLanternCount; i += 1) {
            const seed = skyLanternSeeds[i];
            let ly = skyLanternPositions[i * 3 + 1] + seed.speed * dt;
            if (ly > skyLanternMinY + skyLanternSpan) ly = skyLanternMinY;
            skyLanternPositions[i * 3 + 1] = ly;
            skyLanternPositions[i * 3] = seed.baseX + Math.sin(animTime * 0.45 + seed.phase) * seed.sway;
          }
          skyLanternGeometry.attributes.position.needsUpdate = true;
          for (let i = 0; i < spinningStars.length; i += 1) {
            spinningStars[i].mesh.rotation.y += spinningStars[i].speed * dt * 2.1;
          }
        }

        // Flakes follow the camera so the snowfall never runs out.
        mainSnow.points.position.set(camera.position.x, 0, camera.position.z);
        nearSnow.points.position.set(camera.position.x, 0, camera.position.z);
        if (!reducedMotion) {
          updateSnowLayer(mainSnow, dt, time, flow);
          updateSnowLayer(nearSnow, dt, time, flow);
        }

        // Slight bloom increase as midnight approaches, peaking on arrival.
        bloomPass.strength = 0.5 + glow * 0.17 + arrival * 0.07;

        if (composer) composer.render();
        else renderer?.render(scene as THREE.Scene, camera);

        if (!readyFired) {
          readyFired = true;
          onReady();
        }
      };

      // Make sure the WebGL context is healthy before entering the loop.
      if (gl.isContextLost()) throw new Error('WebGL context is unavailable');

      raf = requestAnimationFrame(frame);
    } catch (error) {
      console.warn('[Midnight Lane] WebGL scene unavailable, showing the illustrated lane.', error);
      cleanup();
      onError();
      return;
    }

    return cleanup;
  }, [progressRef, onReady, onError, reducedMotion]);

  return <div ref={mountRef} className="lane-scene" aria-hidden="true" />;
}
