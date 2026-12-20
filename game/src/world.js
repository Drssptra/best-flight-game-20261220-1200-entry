// Emberwing Courier — the volcanic island chain the dawn mail run crosses.
// World units are metres-ish. x = east, z = north, y = up. Everything here is
// deterministic data: the same seed always grows the same trees, rooftops and
// harbour lights, so screenshot poses and replays line up.

export function mulberry(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// The chain runs roughly north. Each isle: centre, radius, summit height,
// kind decides the dressing (smoking cone, harbour town, terraced fields,
// lighthouse rock, the home runway).
export const ISLES = [
  { x: 0,     z: -420,  r: 520, h: 120, kind: 'runway',    name: 'Home Field' },
  { x: -650,  z: 350,   r: 620, h: 430, kind: 'volcano',   name: 'Mount Cinder' },
  { x: 720,   z: 620,   r: 560, h: 210, kind: 'harbour',   name: 'Port Ember' },
  { x: -250,  z: 1500,  r: 700, h: 560, kind: 'volcano',   name: 'Ashmother' },
  { x: 950,   z: 1750,  r: 480, h: 150, kind: 'fields',    name: 'Terrace Isle' },
  { x: -1050, z: 2350,  r: 520, h: 380, kind: 'volcano',   name: 'Sister Smoke' },
  { x: 350,   z: 2850,  r: 640, h: 240, kind: 'harbour',   name: 'Lantern Quay' },
  { x: 1250,  z: 3300,  r: 300, h: 130, kind: 'lighthouse',name: 'Gull Rock' },
  { x: -450,  z: 3850,  r: 780, h: 640, kind: 'volcano',   name: 'The Furnace' },
  { x: 800,   z: 4500,  r: 560, h: 190, kind: 'fields',    name: 'Saffron Steps' },
  { x: -900,  z: 5050,  r: 600, h: 470, kind: 'volcano',   name: 'Old Ember' },
  { x: 150,   z: 5750,  r: 700, h: 260, kind: 'harbour',   name: 'Northpost' },
  { x: 1100,  z: 6400,  r: 420, h: 170, kind: 'fields',    name: 'Far Terraces' },
  { x: -700,  z: 7000,  r: 820, h: 700, kind: 'volcano',   name: 'Crown of Ash' },
  { x: 350,   z: 7950,  r: 560, h: 120, kind: 'runway',    name: 'Crown Field' },
  // Scattered low islets for the horizon and the minimap.
  { x: -2100, z: 900,   r: 380, h: 90,  kind: 'fields',    name: 'West Cay' },
  { x: 2300,  z: 1400,  r: 440, h: 110, kind: 'fields',    name: 'East Cay' },
  { x: -2300, z: 3300,  r: 500, h: 160, kind: 'volcano',   name: 'Far Sister' },
  { x: 2400,  z: 4200,  r: 400, h: 100, kind: 'harbour',   name: 'Drift Town' },
  { x: -1900, z: 5900,  r: 460, h: 140, kind: 'fields',    name: 'Pale Cay' },
  { x: 2100,  z: 6600,  r: 520, h: 220, kind: 'volcano',   name: 'Last Smoke' },
];

// Height of one isle at fractional radius f (0 = centre, 1 = shoreline).
export function isleHeight(isle, f) {
  if (f >= 1) return 0;
  if (isle.kind === 'runway') {
    // A graded plateau the strip sits on, falling away to the beach.
    const t = Math.min(1, (1 - f) * 2.4);
    return 26 * t * t * (3 - 2 * t);
  }
  const t = 1 - f;
  // Cones are steep near the summit, aprons flatten into beaches.
  return isle.h * Math.pow(t, isle.kind === 'volcano' ? 1.55 : 2.1);
}

export function terrainHeight(x, z) {
  let best = 0;
  for (const isle of ISLES) {
    const d = Math.hypot(x - isle.x, z - isle.z);
    if (d >= isle.r) continue;
    const h = isleHeight(isle, d / isle.r);
    if (h > best) best = h;
  }
  return best;
}

// The delivery route: glowing rings threaded between the cones, then home
// to the runway. `face` is the heading (radians, 0 = north) you approach on.
export const ROUTE = [
  { x: -180, z: 420,  y: 300, face: -0.35, label: 'Cinder Gate' },
  { x: 420,  z: 980,  y: 260, face: 0.55,  label: 'Harbour Swing' },
  { x: -60,  z: 1620, y: 430, face: -0.45, label: 'Ashmother Shoulder' },
  { x: 700,  z: 2150, y: 330, face: 0.65,  label: 'Terrace Turn' },
  { x: -520, z: 2680, y: 380, face: -0.7,  label: 'Sister Smoke Gap' },
  { x: 330,  z: 3250, y: 300, face: 0.35,  label: 'Quay Lanterns' },
  { x: 980,  z: 3720, y: 280, face: 0.5,   label: 'Gull Rock Light' },
  { x: -80,  z: 4280, y: 520, face: -0.55, label: 'Furnace Rim' },
  { x: 620,  z: 4920, y: 340, face: 0.45,  label: 'Saffron Steps' },
  { x: -380, z: 5520, y: 440, face: -0.5,  label: 'Old Ember Pass' },
  { x: 240,  z: 6180, y: 330, face: 0.3,   label: 'Northpost Bell' },
  { x: -160, z: 6880, y: 560, face: -0.25, label: 'Crown of Ash' },
];

// Home runway: a strip on the south isle, heading north. The mail run ends
// by landing at Crown Field, the matching strip beyond the last volcano.
export const RUNWAY = { x: 0, z: -420, len: 640, wid: 46, y: 26 };
export const RUNWAY2 = { x: 350, z: 7950, len: 640, wid: 46, y: 26 };

export function buildDressing(seed = 7) {
  const rnd = mulberry(seed * 7919 + 13);
  const trees = [], houses = [], boats = [], clouds = [], lamps = [], rocks = [];
  for (const isle of ISLES) {
    const treeCount = isle.kind === 'volcano' ? 60 : 130;
    for (let i = 0; i < treeCount; i++) {
      const a = rnd() * Math.PI * 2;
      const d = isle.r * (0.25 + rnd() * 0.68);
      const x = isle.x + Math.cos(a) * d, z = isle.z + Math.sin(a) * d;
      const y = terrainHeight(x, z);
      if (y < 6 || y > isle.h * (isle.kind === 'volcano' ? 0.4 : 0.62)) continue;
      if (isle.kind === 'runway' && Math.abs(x - isle.x) < 90 && Math.abs(z - isle.z) < 420) continue;
      trees.push({ x, y, z, s: 9 + rnd() * 15, hue: rnd() });
    }
    if (isle.kind === 'harbour' || isle.kind === 'runway') {
      const n = isle.kind === 'harbour' ? 46 : 14;
      for (let i = 0; i < n; i++) {
        const a = rnd() * Math.PI * 2;
        const d = isle.r * (0.35 + rnd() * 0.5);
        const x = isle.x + Math.cos(a) * d, z = isle.z + Math.sin(a) * d;
        const y = terrainHeight(x, z);
        if (y < 4 || y > 70) continue;
        if (isle.kind === 'runway' && Math.abs(x - isle.x) < 110 && Math.abs(z - isle.z) < 430) continue;
        houses.push({ x, y, z, w: 16 + rnd() * 22, h: 12 + rnd() * 26, rot: rnd() * Math.PI, hue: rnd() });
        lamps.push({ x: x + (rnd() - 0.5) * 30, y: y + 8, z: z + (rnd() - 0.5) * 30, warm: rnd() });
      }
      // Boats bobbing off the quay.
      for (let i = 0; i < 9; i++) {
        const a = rnd() * Math.PI * 2;
        const d = isle.r * (1.02 + rnd() * 0.35);
        boats.push({ x: isle.x + Math.cos(a) * d, z: isle.z + Math.sin(a) * d, rot: rnd() * Math.PI * 2, s: 0.8 + rnd() * 0.9, sail: rnd() > 0.35, hue: rnd() });
      }
    }
    for (let i = 0; i < 14; i++) {
      const a = rnd() * Math.PI * 2;
      const d = isle.r * (0.9 + rnd() * 0.25);
      rocks.push({ x: isle.x + Math.cos(a) * d, z: isle.z + Math.sin(a) * d, s: 6 + rnd() * 20, rot: rnd() * Math.PI });
    }
  }
  for (let i = 0; i < 90; i++) {
    clouds.push({
      x: (rnd() - 0.5) * 7000, z: -1200 + rnd() * 9500,
      y: 680 + rnd() * 620, s: 55 + rnd() * 145, puff: 4 + Math.floor(rnd() * 5), seed: rnd() * 100,
    });
  }
  return { trees, houses, boats, clouds, lamps, rocks };
}
