/**
 * A hand-drawn SVG winter lane used as the loading backdrop and as the
 * graceful fallback when WebGL is not available. It is intentionally
 * poster-like: deep blue snow, a warm vanishing point, frosted pines and
 * little paper lanterns along the road.
 */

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

const random = mulberry32(2027);

const STARS = Array.from({ length: 150 }, (_, index) => ({
  id: index,
  x: Math.round(random() * 1600),
  y: Math.round(8 + random() * 410),
  r: Number((0.45 + Math.pow(random(), 3) * 1.7).toFixed(2)),
  opacity: Number((0.2 + random() * 0.68).toFixed(2)),
  bright: random() > 0.9,
}));

const FAR_PINES = Array.from({ length: 34 }, (_, index) => {
  const x = 10 + index * 48 + (random() - 0.5) * 26;
  const inGap = x > 716 && x < 876;
  return {
    id: index,
    x: Number(x.toFixed(1)),
    baseY: Number((538 + random() * 7).toFixed(1)),
    height: Number((inGap ? 22 + random() * 20 : 36 + random() * 44).toFixed(1)),
    snow: Number((0.35 + random() * 0.25).toFixed(2)),
    gap: inGap,
    fill: '#0d2946',
    snowFill: '#9cbfe2',
  };
});

type MidPine = {
  x: number;
  baseY: number;
  height: number;
  snow: number;
  fill: string;
  snowFill: string;
};

const MID_PINES: MidPine[] = [
  // Left side, framing the lane from big-and-near to small-and-far.
  { x: -24, baseY: 792, height: 372, snow: 0.62, fill: '#071a30', snowFill: '#a9c8e9' },
  { x: 58, baseY: 742, height: 286, snow: 0.64, fill: '#081d35', snowFill: '#adccec' },
  { x: 150, baseY: 702, height: 232, snow: 0.66, fill: '#0a223c', snowFill: '#b3d1ef' },
  { x: 244, baseY: 668, height: 186, snow: 0.65, fill: '#0b2642', snowFill: '#b6d2f0' },
  { x: 326, baseY: 636, height: 148, snow: 0.63, fill: '#0c2946', snowFill: '#b5d2f0' },
  { x: 402, baseY: 610, height: 120, snow: 0.62, fill: '#0d2c4a', snowFill: '#b4d1ef' },
  { x: 468, baseY: 588, height: 96, snow: 0.6, fill: '#0e2e4d', snowFill: '#b2cfed' },
  { x: 528, baseY: 572, height: 76, snow: 0.58, fill: '#102f4e', snowFill: '#adcbea' },
  { x: 584, baseY: 560, height: 62, snow: 0.55, fill: '#102f4e', snowFill: '#a6c6e7' },
  { x: 648, baseY: 552, height: 50, snow: 0.5, fill: '#102e4c', snowFill: '#9dbcdf' },
  // Right side.
  { x: 1640, baseY: 812, height: 380, snow: 0.6, fill: '#071a30', snowFill: '#aac9e9' },
  { x: 1552, baseY: 752, height: 296, snow: 0.62, fill: '#081d35', snowFill: '#adccec' },
  { x: 1462, baseY: 712, height: 238, snow: 0.64, fill: '#0a223c', snowFill: '#b3d1ef' },
  { x: 1372, baseY: 674, height: 192, snow: 0.65, fill: '#0b2642', snowFill: '#b6d2f0' },
  { x: 1290, baseY: 642, height: 156, snow: 0.63, fill: '#0c2946', snowFill: '#b5d2f0' },
  { x: 1214, baseY: 616, height: 128, snow: 0.62, fill: '#0d2c4a', snowFill: '#b4d1ef' },
  { x: 1142, baseY: 594, height: 102, snow: 0.6, fill: '#0e2e4d', snowFill: '#b2cfed' },
  { x: 1074, baseY: 576, height: 82, snow: 0.58, fill: '#0f2e4d', snowFill: '#adcbea' },
  { x: 1012, baseY: 560, height: 66, snow: 0.54, fill: '#102e4c', snowFill: '#a5c5e6' },
  { x: 950, baseY: 551, height: 52, snow: 0.48, fill: '#102d4b', snowFill: '#9bbcdf' },
];

const MID_PINE_POINTS = [
  { bottom: 0.02, top: -0.45, half: 0.5 },
  { bottom: -0.25, top: -0.72, half: 0.39 },
  { bottom: -0.5, top: -0.9, half: 0.28 },
  { bottom: -0.73, top: -1.02, half: 0.17 },
];

function Pine({
  x,
  baseY,
  height,
  snow,
  fill,
  snowFill,
  thin = false,
}: {
  x: number;
  baseY: number;
  height: number;
  snow: number;
  fill: string;
  snowFill: string;
  thin?: boolean;
}) {
  const width = height * (thin ? 0.47 : 0.43);

  return (
    <g>
      <rect
        x={x - height * 0.022}
        y={baseY - height * 0.12}
        width={height * 0.044}
        height={height * 0.15}
        fill="#071426"
      />
      {MID_PINE_POINTS.map((tier, tierIndex) => {
        const yBase = baseY + tier.bottom * height;
        const yTip = baseY + tier.top * height;
        const tierHeight = yBase - yTip;
        const half = width * tier.half;
        const ySnow = yTip + tierHeight * 0.47;
        const snowHalf = half * 0.56;
        const outer = `${x - half},${yBase} ${x},${yTip} ${x + half},${yBase}`;
        const cap = [
          `${x - snowHalf},${ySnow}`,
          `${x},${yTip}`,
          `${x + snowHalf},${ySnow}`,
          `${x + snowHalf * 0.34},${ySnow + tierHeight * 0.1}`,
          `${x},${ySnow + tierHeight * 0.035}`,
          `${x - snowHalf * 0.34},${ySnow + tierHeight * 0.1}`,
        ].join(' ');

        return (
          <g key={tierIndex}>
            <polygon points={outer} fill={fill} />
            <polygon points={cap} fill={snowFill} opacity={snow - tierIndex * 0.035} />
          </g>
        );
      })}
    </g>
  );
}

const LAMPS = [
  {
    id: 'near-left',
    x: 552,
    baseY: 840,
    top: 544,
    lanternX: 602,
    lanternY: 565,
    scale: 1,
    pool: { cx: 662, cy: 842, rx: 176, ry: 23, opacity: 0.76 },
  },
  {
    id: 'mid-right',
    x: 956,
    baseY: 754,
    top: 562,
    lanternX: 908,
    lanternY: 580,
    scale: 0.72,
    pool: { cx: 854, cy: 754, rx: 112, ry: 15, opacity: 0.64 },
  },
  {
    id: 'mid-left',
    x: 694,
    baseY: 676,
    top: 555,
    lanternX: 724,
    lanternY: 568,
    scale: 0.52,
    pool: { cx: 744, cy: 676, rx: 70, ry: 10, opacity: 0.52 },
  },
  {
    id: 'far-right',
    x: 888,
    baseY: 624,
    top: 553,
    lanternX: 868,
    lanternY: 562,
    scale: 0.36,
    pool: { cx: 846, cy: 624, rx: 44, ry: 6.5, opacity: 0.42 },
  },
  {
    id: 'far-left',
    x: 748,
    baseY: 590,
    top: 552,
    lanternX: 763,
    lanternY: 558,
    scale: 0.25,
    pool: { cx: 772, cy: 590, rx: 26, ry: 4.5, opacity: 0.32 },
  },
];

const SNOW_DOTS = Array.from({ length: 90 }, (_, index) => ({
  id: index,
  x: Number((random() * 1600).toFixed(1)),
  y: Number((60 + random() * 860).toFixed(1)),
  r: Number((0.7 + random() * 1.8).toFixed(2)),
  opacity: Number((0.12 + random() * 0.36).toFixed(2)),
}));

const BOKEH_DOTS = Array.from({ length: 16 }, (_, index) => ({
  id: index,
  x: Number((random() * 1600).toFixed(1)),
  y: Number((90 + random() * 730).toFixed(1)),
  r: Number((3 + random() * 5).toFixed(1)),
  opacity: Number((0.06 + random() * 0.1).toFixed(2)),
}));

export default function LanePoster() {
  return (
    <svg
      className="lane-poster"
      viewBox="0 0 1600 900"
      preserveAspectRatio="xMidYMid slice"
      role="img"
      aria-label="A snow-covered lane winding through frosted pines under a full moon, lit by warm lanterns."
    >
      <defs>
        <linearGradient id="posterSky" x1="0" y1="0" x2="0" y2="600" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#02050f" />
          <stop offset="0.38" stopColor="#06142b" />
          <stop offset="0.66" stopColor="#133459" />
          <stop offset="0.88" stopColor="#30527a" />
          <stop offset="1" stopColor="#4f657f" />
        </linearGradient>
        <radialGradient id="posterMoonGlow" cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="#e8f1ff" stopOpacity="0.5" />
          <stop offset="0.38" stopColor="#bed8ff" stopOpacity="0.17" />
          <stop offset="1" stopColor="#a8c8ff" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="posterMoon" cx="0.38" cy="0.34" r="0.76">
          <stop offset="0" stopColor="#fffaf0" />
          <stop offset="0.62" stopColor="#efe8d7" />
          <stop offset="1" stopColor="#c6d0dc" />
        </radialGradient>
        <radialGradient id="posterHorizon" cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="#ffd18b" stopOpacity="0.9" />
          <stop offset="0.3" stopColor="#ffb35f" stopOpacity="0.46" />
          <stop offset="0.65" stopColor="#de8a4c" stopOpacity="0.14" />
          <stop offset="1" stopColor="#de8a4c" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="posterLampGlow" cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="#fff0c9" stopOpacity="0.95" />
          <stop offset="0.22" stopColor="#ffc978" stopOpacity="0.58" />
          <stop offset="0.56" stopColor="#ffae54" stopOpacity="0.2" />
          <stop offset="1" stopColor="#ffae54" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="posterPool" cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="#ffd393" stopOpacity="0.85" />
          <stop offset="0.45" stopColor="#ffb763" stopOpacity="0.34" />
          <stop offset="1" stopColor="#ffb763" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="posterLane" x1="0" y1="542" x2="0" y2="900" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#ffd497" />
          <stop offset="0.12" stopColor="#eed4b3" />
          <stop offset="0.32" stopColor="#b4cbea" />
          <stop offset="0.68" stopColor="#bfd7f2" />
          <stop offset="1" stopColor="#e9f3ff" />
        </linearGradient>
        <linearGradient id="posterGround" x1="0" y1="530" x2="0" y2="900" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#375e88" />
          <stop offset="0.2" stopColor="#24466e" />
          <stop offset="0.58" stopColor="#122a4a" />
          <stop offset="1" stopColor="#081930" />
        </linearGradient>
        <linearGradient id="posterBank" x1="0" y1="560" x2="0" y2="900" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#9fbde0" stopOpacity="0.55" />
          <stop offset="1" stopColor="#e6f1ff" stopOpacity="0.95" />
        </linearGradient>
        <linearGradient id="posterForeground" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#2a4b72" stopOpacity="0.2" />
          <stop offset="0.45" stopColor="#152e4e" stopOpacity="0.85" />
          <stop offset="1" stopColor="#081727" />
        </linearGradient>
        <linearGradient id="posterBottom" x1="0" y1="640" x2="0" y2="900" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#020813" stopOpacity="0" />
          <stop offset="1" stopColor="#020813" stopOpacity="0.66" />
        </linearGradient>
        <filter id="posterSoft" x="-40%" y="-40%" width="180%" height="180%">
          <feGaussianBlur stdDeviation="12" />
        </filter>
        <filter id="posterSoftSmall" x="-40%" y="-40%" width="180%" height="180%">
          <feGaussianBlur stdDeviation="5" />
        </filter>
      </defs>

      {/* Sky */}
      <rect width="1600" height="900" fill="url(#posterSky)" />

      {/* Stars */}
      <g>
        {STARS.map((star) => (
          <circle
            key={star.id}
            cx={star.x}
            cy={star.y}
            r={star.bright ? star.r + 0.7 : star.r}
            fill="#e8f2ff"
            opacity={star.opacity}
          />
        ))}
      </g>

      {/* Moon */}
      <circle cx="1192" cy="176" r="204" fill="url(#posterMoonGlow)" />
      <circle cx="1192" cy="176" r="57" fill="url(#posterMoon)" />
      <g fill="#b9c6d7" opacity="0.3">
        <ellipse cx="1174" cy="160" rx="11" ry="8" />
        <ellipse cx="1208" cy="190" rx="14" ry="10" />
        <ellipse cx="1188" cy="196" rx="6" ry="5" />
        <ellipse cx="1216" cy="156" rx="5" ry="4" />
      </g>

      {/* Glow at the end of the lane */}
      <ellipse cx="798" cy="538" rx="430" ry="155" fill="url(#posterHorizon)" opacity="0.9" />
      <ellipse cx="798" cy="530" rx="220" ry="52" fill="#ffd696" opacity="0.24" filter="url(#posterSoft)" />

      {/* Distant mountains */}
      <path
        d="M0 546V486l104-36 82 28 104-64 92 54 86-30 96 54 96-22 92 34 64-12 82 18 94-28 100-34 98 40 98-58 86 40 92-62 74 54 56-16v180H0Z"
        fill="#183658"
      />
      <g fill="#a9c7e8" opacity="0.2">
        <path d="m290 414-30 28 16-6 14 12 12-18 16 6-28-22Z" />
        <path d="m1082 446-28 26 16-6 12 11 12-17 15 5-27-19Z" />
        <path d="m1472 410-31 28 17-6 14 12 12-18 17 5-29-21Z" />
        <path d="m560 446-25 22 13-5 12 10 10-15 14 5-24-17Z" />
      </g>
      <path
        d="M0 566v-42l138-28 122 24 128-40 130 42 120-18 120 28 120-22 132 10 136-34 140 38 132-30 178 26v76H0Z"
        fill="#0d2440"
      />

      {/* Snowy ground */}
      <path
        d="M0 548c176-24 354-22 522-7h556c168-20 342-30 522-14v373H0Z"
        fill="url(#posterGround)"
      />
      <ellipse cx="300" cy="670" rx="290" ry="62" fill="#8cb6e4" opacity="0.1" filter="url(#posterSoft)" />
      <ellipse cx="1320" cy="690" rx="280" ry="58" fill="#8cb6e4" opacity="0.09" filter="url(#posterSoft)" />

      {/* Far pine line */}
      <g>
        {FAR_PINES.map((pine) => (
          <Pine
            key={pine.id}
            x={pine.x}
            baseY={pine.baseY}
            height={pine.height}
            snow={pine.snow}
            fill={pine.fill}
            snowFill={pine.snowFill}
            thin
          />
        ))}
      </g>

      {/* Distant village lights */}
      <g fill="#ffd28a">
        {[
          [764, 531, 2.2, 0.8],
          [772, 527, 1.6, 0.6],
          [783, 533, 2.6, 0.85],
          [794, 529, 1.8, 0.7],
          [806, 533, 2.3, 0.8],
          [816, 528, 1.6, 0.6],
          [829, 532, 2.1, 0.75],
          [842, 535, 1.4, 0.5],
          [768, 538, 1.3, 0.55],
          [800, 537, 1.5, 0.6],
        ].map(([cx, cy, r, opacity], index) => (
          <circle key={index} cx={cx} cy={cy} r={r} opacity={opacity} />
        ))}
      </g>
      <ellipse cx="800" cy="532" rx="34" ry="9" fill="#ffc576" opacity="0.34" filter="url(#posterSoftSmall)" />

      {/* Lane and snowbanks */}
      <path
        d="M520 900c90-115 228-250 266-358h28c22 108 86 243 214 358Z"
        fill="url(#posterLane)"
      />
      <path
        d="M762 900c22-126 30-246 35-357"
        fill="none"
        stroke="#ffffff"
        strokeOpacity="0.28"
        strokeWidth="26"
        filter="url(#posterSoft)"
      />
      <path
        d="M520 900c90-115 228-250 266-358"
        fill="none"
        stroke="#d7e8fb"
        strokeOpacity="0.56"
        strokeWidth="12"
        filter="url(#posterSoftSmall)"
      />
      <path
        d="M1028 900c-62-128-130-248-214-358"
        fill="none"
        stroke="#d7e8fb"
        strokeOpacity="0.48"
        strokeWidth="11"
        filter="url(#posterSoftSmall)"
      />

      {/* Warm pools under the lanterns */}
      {LAMPS.map((lamp) => (
        <ellipse
          key={lamp.id}
          cx={lamp.pool.cx}
          cy={lamp.pool.cy}
          rx={lamp.pool.rx}
          ry={lamp.pool.ry}
          fill="url(#posterPool)"
          opacity={lamp.pool.opacity}
        />
      ))}

      {/* Lamps */}
      {LAMPS.map((lamp) => {
        const poleWidth = 2 + lamp.scale * 5;
        const bodyW = 12 + lamp.scale * 10;
        const bodyH = 17 + lamp.scale * 15;
        return (
          <g key={lamp.id}>
            <line
              x1={lamp.x}
              y1={lamp.baseY}
              x2={lamp.x}
              y2={lamp.top}
              stroke="#091426"
              strokeWidth={poleWidth}
              strokeLinecap="round"
            />
            <path
              d={`M${lamp.x} ${lamp.top + 3} Q${(lamp.x + lamp.lanternX) / 2} ${lamp.top - 9} ${lamp.lanternX} ${lamp.lanternY - bodyH * 0.6}`}
              fill="none"
              stroke="#091426"
              strokeWidth={poleWidth * 0.72}
              strokeLinecap="round"
            />
            <circle
              cx={lamp.lanternX}
              cy={lamp.lanternY}
              r={30 + lamp.scale * 56}
              fill="url(#posterLampGlow)"
            />
            <rect
              x={lamp.lanternX - bodyW / 2}
              y={lamp.lanternY - bodyH / 2}
              width={bodyW}
              height={bodyH}
              rx={bodyW * 0.42}
              fill="#ffc878"
            />
            <ellipse
              cx={lamp.lanternX}
              cy={lamp.lanternY}
              rx={bodyW * 0.25}
              ry={bodyH * 0.3}
              fill="#fff2d2"
              opacity="0.9"
            />
            <rect
              x={lamp.lanternX - bodyW * 0.36}
              y={lamp.lanternY - bodyH * 0.64}
              width={bodyW * 0.72}
              height={bodyH * 0.14}
              rx="1.5"
              fill="#1a2336"
            />
          </g>
        );
      })}

      {/* Mid and foreground pines */}
      <g>
        {MID_PINES.map((pine, index) => (
          <Pine key={index} {...pine} />
        ))}
      </g>

      {/* Foreground snowdrifts */}
      <path
        d="M0 792c132 10 236 56 336 108H0Z"
        fill="url(#posterForeground)"
      />
      <path
        d="M1600 808c-124 12-226 52-318 92h318Z"
        fill="url(#posterForeground)"
      />
      <path
        d="M0 800c122 12 220 54 306 100"
        fill="none"
        stroke="#9fc2e8"
        strokeOpacity="0.22"
        strokeWidth="6"
        filter="url(#posterSoftSmall)"
      />
      <path
        d="M1600 816c-116 12-212 50-292 84"
        fill="none"
        stroke="#9fc2e8"
        strokeOpacity="0.18"
        strokeWidth="6"
        filter="url(#posterSoftSmall)"
      />

      {/* Drifting snow */}
      <g fill="#ffffff">
        {BOKEH_DOTS.map((dot) => (
          <circle key={dot.id} cx={dot.x} cy={dot.y} r={dot.r} opacity={dot.opacity} />
        ))}
        {SNOW_DOTS.map((dot) => (
          <circle key={dot.id} cx={dot.x} cy={dot.y} r={dot.r} opacity={dot.opacity} />
        ))}
      </g>

      <rect y="640" width="1600" height="260" fill="url(#posterBottom)" />
    </svg>
  );
}
