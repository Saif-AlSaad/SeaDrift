/* DRIFT — Sea mode, "Hill Bay" surroundings.

   Wraps the original open-sea mode (islands, lighthouse, wrecks, buoys, plus the new
   landmarks) in a natural amphitheatre of hills: sandy beaches and surf lines, rolling
   meadows, mixed forest, wind-cut sea cliffs, headlands that reach toward the lane, alpine
   ridges with scree and snow, and three layers of misty far mountains.

   Everything is generated from noise — no assets. It deliberately re-uses the original
   island shader (ISLAND_VERT / ISLAND_FRAG from scenery.ts) and the original island palette
   (pine greens, cliff greys, granite crags, snow), so hills and islands read as one world and
   share the same dusk lighting, rim glow and aerial haze uniforms.

   Layout (world units, boat sails along -Z, lane is |x| < 30):
     - near islands of the original mode live at |x| 85-240   (unchanged)
     - shoreline of the hills sits at |x| ~ 215-345, headlands reach in to ~ 130
     - hills climb to ~ 200 m at |x| ~ 600; far mountains ring the horizon at 1000-1500 m

   Terrain is periodic in Z (period HILL_PERIOD), so one geometry tiles seamlessly with
   itself: keep two copies per side and leap-frog them exactly like the canal/mangrove blocks.
   Use scale.x = -1 for the left bank (the island shader is DoubleSide, so mirroring is safe). */
import * as THREE from "three";
import { ISLAND_FRAG, ISLAND_VERT } from "./scenery";

export const HILL_PERIOD = 640;

/* ------------------------------------------------------------------ */
/* noise                                                               */
/* ------------------------------------------------------------------ */

type RGB = [number, number, number];
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (t: number) => {
  const k = clamp(t, 0, 1);
  return k * k * (3 - 2 * k);
};
const sstep = (a: number, b: number, v: number) => smooth((v - a) / (b - a));
const mixC = (a: RGB, b: RGB, t: number): RGB => {
  const k = clamp(t, 0, 1);
  return [lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k)];
};

function seededRand(seed: number): () => number {
  let s = Math.floor(Math.abs(seed) * 9973 + 7) % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 48271) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

const hash3 = (x: number, y: number, z: number) => {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return s - Math.floor(s);
};
function noise3(x: number, y: number, z: number): number {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  let xf = x - xi, yf = y - yi, zf = z - zi;
  xf = xf * xf * (3 - 2 * xf);
  yf = yf * yf * (3 - 2 * yf);
  zf = zf * zf * (3 - 2 * zf);
  const c = (a: number, b: number, d: number) => hash3(xi + a, yi + b, zi + d);
  const x00 = lerp(c(0, 0, 0), c(1, 0, 0), xf);
  const x10 = lerp(c(0, 1, 0), c(1, 1, 0), xf);
  const x01 = lerp(c(0, 0, 1), c(1, 0, 1), xf);
  const x11 = lerp(c(0, 1, 1), c(1, 1, 1), xf);
  return lerp(lerp(x00, x10, yf), lerp(x01, x11, yf), zf);
}
const fbm3 = (x: number, y: number, z: number) =>
  noise3(x, y, z) * 0.55 + noise3(x * 2.03 + 4, y * 2.03 + 1, z * 2.03 + 8) * 0.28 + noise3(x * 4.1 + 2, y * 4.1 + 9, z * 4.1 + 3) * 0.12 + noise3(x * 8.3 + 7, y * 8.3 + 3, z * 8.3 + 5) * 0.05;

const R_PER = HILL_PERIOD / (Math.PI * 2);
/** fbm that is periodic in z (samples a circle of circumference HILL_PERIOD), normalised to ~[0,1]. */
function fbmP(x: number, z: number, f: number, o: number): number {
  const th = z / R_PER;
  const n = fbm3(x * f + o, Math.cos(th) * R_PER * f + o * 0.37, Math.sin(th) * R_PER * f - o * 0.21);
  return clamp((n - 0.5) * 2.1 + 0.5, 0, 1);
}
const ridged = (x: number, z: number, f: number, o: number) => {
  const r = 1 - Math.abs(fbmP(x, z, f, o) * 2 - 1);
  return r * r;
};
const wrapZ = (dz: number) => ((((dz + HILL_PERIOD / 2) % HILL_PERIOD) + HILL_PERIOD) % HILL_PERIOD) - HILL_PERIOD / 2;

/* ------------------------------------------------------------------ */
/* terrain field                                                       */
/* ------------------------------------------------------------------ */

interface Cell {
  h: number;
  fm: number; // forest mask
  cm: number; // cliff mask
  e: number; // distance inland from the waterline
  shore: number;
}

function makeField(seed: number) {
  const so = seed * 13.7;
  const r = seededRand(seed * 3.1);
  const capes = [0, 1, 2].map((i) => ({ z: ((i + r() * 0.8) / 3) * HILL_PERIOD, w: 34 + r() * 26, reach: 85 + r() * 70 }));
  return (x: number, z: number): Cell => {
    let shore = 248 + (fbmP(0, z, 0.0035, so) - 0.5) * 2 * 100;
    shore = clamp(shore, 210, 350);
    let capeM = 0;
    for (const c of capes) {
      const dz = wrapZ(z - c.z);
      const g = Math.exp(-((dz / c.w) ** 2));
      shore -= c.reach * g;
      capeM = Math.max(capeM, Math.exp(-((dz / (c.w * 1.15)) ** 2)));
    }
    shore = Math.max(128, shore);
    const e = x - shore;
    const cm = clamp(Math.max(sstep(0, 1, (fbmP(0, z, 0.011, so + 5) - 0.6) * 8), capeM * 0.85), 0, 1);
    if (e < 0) {
      const steep = lerp(0.1, 0.75, cm);
      return { h: -Math.min(20, -e * steep) + (fbmP(x, z, 0.05, so + 3) - 0.5) * 1.2, fm: 0, cm, e, shore };
    }
    const beach = sstep(0, 22, e) * 3.2 + e * 0.01;
    const lowH = fbmP(x, z, 0.011, so + 9) - 0.34;
    const hills = Math.max(0, lowH) * 72 * sstep(8, 100, e);
    const peaks = 0.25 + 1.15 * Math.pow(fbmP(x, z, 0.0065, so + 61), 1.5); // peaks and passes along the range, not a wall
    const mount = (0.35 * fbmP(x, z, 0.0035, so + 71) + 0.65 * ridged(x, z, 0.0042, so + 21)) * 215 * peaks * sstep(70, 420, e);
    const cliff = cm * 15 * sstep(0, 18, e) * (1 - sstep(30, 85, e));
    const crags = ridged(x, z, 0.013, so + 27) * 58 * sstep(110, 420, e);
    let h = beach + hills + mount + crags + cliff;
    const fm = sstep(0, 1, (fbmP(x, z, 0.009, so + 31) - 0.46) * 6) * sstep(16, 56, e) * (1 - sstep(105, 170, h)) * (1 - cm * 0.85);
    h += fm * (fbmP(x, z, 0.085, so + 41) - 0.45) * 10;
    h += (fbmP(x, z, 0.03, so + 51) - 0.5) * 3 * sstep(10, 60, e);
    h *= 1 - 0.82 * sstep(700, 1000, x); // ease down so the far ring takes over
    return { h, fm, cm, e, shore };
  };
}

/* ------------------------------------------------------------------ */
/* colours (same language as the original islands)                     */
/* ------------------------------------------------------------------ */

const WET_SAND: RGB = [0.34, 0.29, 0.22];
const SAND: RGB = [0.7, 0.6, 0.42];
const DUNE: RGB = [0.46, 0.5, 0.24];
const MEADOW_A: RGB = [0.24, 0.42, 0.14];
const MEADOW_B: RGB = [0.33, 0.47, 0.17];
const PINE_A: RGB = [0.07, 0.26, 0.11];
const PINE_B: RGB = [0.16, 0.46, 0.19];
const AUTUMN: RGB = [0.4, 0.36, 0.12];
const TUNDRA: RGB = [0.34, 0.38, 0.24];
const CLIFF: RGB = [0.32, 0.3, 0.28];
const CRAG: RGB = [0.55, 0.52, 0.49];
const SNOW: RGB = [0.88, 0.93, 0.98];
const FOAM: RGB = [0.9, 0.95, 0.97];

function terrainColor(c: Cell, slope: number, x: number, z: number, ao: number): RGB {
  const h = c.h;
  if (h < -0.4) return [0.05, 0.09, 0.1];
  const n1 = fbmP(x, z, 0.02, 71), n2 = fbmP(x, z, 0.06, 83), n3 = fbmP(x, z, 0.008, 97);
  let col = mixC(SAND, DUNE, sstep(1.0, 3.2, h) * (0.6 + n2 * 0.5));
  col = mixC(col, mixC(MEADOW_A, MEADOW_B, n1), sstep(2.6, 7.5, h));
  // forest cover: patchy, with autumn stands
  const forest = mixC(PINE_A, PINE_B, sstep(0.28, 0.75, n2));
  col = mixC(col, forest, c.fm * 0.96);
  col = mixC(col, AUTUMN, c.fm * sstep(0.66, 0.8, n3) * sstep(14, 40, h) * (1 - sstep(70, 95, h)) * 0.7);
  // above the tree line: tundra → granite
  col = mixC(col, TUNDRA, sstep(80, 115, h) * 0.9);
  col = mixC(col, CRAG, sstep(105, 165, h) * sstep(0.18, 0.7, slope) * 0.75);
  // sheer faces
  const cliff = sstep(0.55, 1.0, slope) * sstep(1, 12, h);
  col = mixC(col, mixC(CLIFF, CRAG, n2 * 0.5), cliff * 0.8);
  col = mixC(col, CLIFF, c.cm * sstep(0.3, 0.75, slope) * sstep(5, 12, h) * (1 - sstep(30, 60, h)) * 0.85);
  // alpine snow
  col = mixC(col, SNOW, sstep(150, 185, h + (n1 - 0.5) * 50) * (1 - sstep(1.1, 1.8, slope)) * 0.9);
  // wet sand, then the white surf line right at the waterline
  col = mixC(col, WET_SAND, 1 - sstep(0.05, 1.2, h));
  col = mixC(col, FOAM, clamp(1 - Math.abs(h + 0.05) / 0.55, 0, 1) * 0.8);
  const g = 0.94 + n2 * 0.12;
  return [col[0] * g * ao, col[1] * g * ao, col[2] * g * ao];
}

/* ------------------------------------------------------------------ */
/* geometry                                                            */
/* ------------------------------------------------------------------ */

class Soup {
  pos: number[] = [];
  nor: number[] = [];
  col: number[] = [];
  push(p: THREE.Vector3, n: THREE.Vector3, c: RGB) {
    this.pos.push(p.x, p.y, p.z);
    this.nor.push(n.x, n.y, n.z);
    this.col.push(c[0], c[1], c[2]);
  }
}

function addPine(s: Soup, x: number, y: number, z: number, h: number, rad: number, col: RGB, rnd: () => number) {
  const tiers = 3;
  for (let t = 0; t < tiers; t++) {
    const k = t / tiers;
    const y0 = y + h * (0.12 + k * 0.62);
    const yTop = y0 + h * (0.5 - k * 0.12);
    const r0 = rad * (1 - k * 0.55);
    const c = mixC(col, [col[0] * 1.5, col[1] * 1.55, col[2] * 1.3], k * 0.6 + rnd() * 0.15);
    const seg = 6;
    const ph = rnd() * 6;
    for (let i = 0; i < seg; i++) {
      const a0 = ph + (i / seg) * Math.PI * 2, a1 = ph + ((i + 1) / seg) * Math.PI * 2;
      const p0 = new THREE.Vector3(x + Math.cos(a0) * r0, y0, z + Math.sin(a0) * r0);
      const p1 = new THREE.Vector3(x + Math.cos(a1) * r0, y0, z + Math.sin(a1) * r0);
      const top = new THREE.Vector3(x, yTop, z);
      const n0 = new THREE.Vector3(Math.cos(a0), 0.55, Math.sin(a0)).normalize();
      const n1 = new THREE.Vector3(Math.cos(a1), 0.55, Math.sin(a1)).normalize();
      const nt = new THREE.Vector3(0, 1, 0);
      s.push(p0, n0, mixC(c, [c[0] * 0.55, c[1] * 0.55, c[2] * 0.6], 0.7));
      s.push(top, nt, c);
      s.push(p1, n1, mixC(c, [c[0] * 0.55, c[1] * 0.55, c[2] * 0.6], 0.7));
    }
  }
}

function addRound(s: Soup, x: number, y: number, z: number, r: number, col: RGB, rnd: () => number) {
  const g = new THREE.IcosahedronGeometry(1, 0);
  const p = g.getAttribute("position");
  const vs: THREE.Vector3[] = [];
  for (let i = 0; i < p.count; i++) {
    const f = 0.8 + rnd() * 0.4;
    vs.push(new THREE.Vector3(x + p.getX(i) * r * f, y + r * 0.95 + p.getY(i) * r * 0.85 * f, z + p.getZ(i) * r * f));
  }
  for (let i = 0; i < vs.length; i += 3) {
    const n = new THREE.Vector3().subVectors(vs[i + 1], vs[i]).cross(new THREE.Vector3().subVectors(vs[i + 2], vs[i])).normalize();
    const lit = 0.7 + 0.5 * clamp(n.y * 0.5 + 0.5, 0, 1);
    for (let k = 0; k < 3; k++) s.push(vs[i + k], n, [col[0] * lit, col[1] * lit, col[2] * lit]);
  }
  g.dispose();
}

export interface HillOptions {
  /** 'low' halves terrain resolution and tree count for phones. */
  quality?: "high" | "low";
}

/**
 * One periodic slab of hills for one side of the sea (x = distance from the lane, z along the course).
 * Attributes: position, normal, aCol — matches the original island ShaderMaterial.
 */
export function makeHillTerrainGeometry(seed: number, opts: HillOptions = {}): THREE.BufferGeometry {
  const low = opts.quality === "low";
  const field = makeField(seed);
  const rnd = seededRand(seed * 7.7 + 1);
  const dz = low ? 10 : 6.4;
  const NZ = Math.round(HILL_PERIOD / dz);
  const xs: number[] = [];
  for (let x = 110; x < 420; x += low ? 12 : 6) xs.push(x);
  for (let x = 420; x < 700; x += low ? 28 : 14) xs.push(x);
  for (let x = 700; x <= 1000; x += 20) xs.push(x);
  const NX = xs.length;
  const cells: Cell[] = new Array(NX * NZ);
  for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) cells[j * NX + i] = field(xs[i], j * dz - HILL_PERIOD / 2);
  const H = (i: number, j: number) => cells[((j + NZ) % NZ) * NX + clamp(i, 0, NX - 1)].h;
  const pos: number[] = [], nor: number[] = [], col: number[] = [];
  for (let j = 0; j < NZ; j++) {
    for (let i = 0; i < NX; i++) {
      const c = cells[j * NX + i];
      const x = xs[i], z = j * dz - HILL_PERIOD / 2;
      const hx0 = H(i - 1, j), hx1 = H(i + 1, j);
      const dx0 = xs[Math.max(0, i - 1)], dx1 = xs[Math.min(NX - 1, i + 1)];
      const gx = (hx1 - hx0) / Math.max(1e-3, dx1 - dx0);
      const gz = (H(i, j + 1) - H(i, j - 1)) / (2 * dz);
      const n = new THREE.Vector3(-gx, 1, -gz).normalize();
      const slope = Math.hypot(gx, gz);
      const avg = (hx0 + hx1 + H(i, j + 1) + H(i, j - 1)) / 4;
      const ao = clamp(0.93 + (c.h - avg) * 0.06 / Math.max(1, (dx1 - dx0) / 12), 0.62, 1.06);
      const cc = terrainColor(c, slope, x, z, ao);
      pos.push(x, c.h, z);
      nor.push(n.x, n.y, n.z);
      col.push(cc[0], cc[1], cc[2]);
    }
  }
  const idx: number[] = [];
  for (let j = 0; j < NZ; j++) {
    const j1 = (j + 1) % NZ;
    for (let i = 0; i < NX - 1; i++) {
      const a = j * NX + i, b = a + 1, c = j1 * NX + i, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  const tg = new THREE.BufferGeometry();
  tg.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  tg.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  tg.setAttribute("aCol", new THREE.Float32BufferAttribute(col, 3));
  tg.setIndex(idx);
  // trees baked into the same geometry (single draw call, same shader as the ground)
  const s = new Soup();
  const target = low ? 160 : 420;
  let placed = 0, tries = 0;
  while (placed < target && tries < target * 40) {
    tries++;
    const z = (rnd() - 0.5) * HILL_PERIOD;
    const x = 130 + Math.pow(rnd(), 1.35) * 380;
    const c = field(x, z);
    if (c.e < 14 || c.fm < 0.38 || c.h < 3 || c.h > 95) continue;
    const gx = (field(x + 6, z).h - field(x - 6, z).h) / 12, gz = (field(x, z + 6).h - field(x, z - 6).h) / 12;
    if (Math.hypot(gx, gz) > 0.62) continue;
    if (rnd() > c.fm) continue;
    const near = sstep(0, 140, c.e);
    const size = lerp(0.8, 1.45, near) * (0.8 + rnd() * 0.5);
    const broadleaf = c.h < 28 && rnd() < 0.35;
    const pine: RGB = mixC(PINE_A, PINE_B, rnd() * 0.7);
    if (broadleaf) addRound(s, x, c.h - 0.5, z, 8 * size, mixC([0.2, 0.4, 0.12], [0.36, 0.44, 0.14], rnd()), rnd);
    else addPine(s, x, c.h - 0.5, z, 28 * size, 7.5 * size, pine, rnd);
    placed++;
  }
  const treeGeo = new THREE.BufferGeometry();
  treeGeo.setAttribute("position", new THREE.Float32BufferAttribute(s.pos, 3));
  treeGeo.setAttribute("normal", new THREE.Float32BufferAttribute(s.nor, 3));
  treeGeo.setAttribute("aCol", new THREE.Float32BufferAttribute(s.col, 3));
  // merge terrain (indexed) + trees (non-indexed) as non-indexed
  const ground = tg.toNonIndexed();
  const gp = ground.getAttribute("position").array as Float32Array;
  const gn = ground.getAttribute("normal").array as Float32Array;
  const gc = ground.getAttribute("aCol").array as Float32Array;
  const P = new Float32Array(gp.length + s.pos.length), N = new Float32Array(gn.length + s.nor.length), C = new Float32Array(gc.length + s.col.length);
  P.set(gp); P.set(s.pos, gp.length);
  N.set(gn); N.set(s.nor, gn.length);
  C.set(gc); C.set(s.col, gc.length);
  const out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.BufferAttribute(P, 3));
  out.setAttribute("normal", new THREE.BufferAttribute(N, 3));
  out.setAttribute("aCol", new THREE.BufferAttribute(C, 3));
  out.computeBoundingSphere();
  tg.dispose();
  ground.dispose();
  treeGeo.dispose();
  return out;
}

/* ------------------------------------------------------------------ */
/* far mountain ring                                                   */
/* ------------------------------------------------------------------ */

export const RING_VERT = /* glsl */ `
  attribute vec3 aCol;
  attribute float aLayer;
  varying vec3 vCol;
  varying vec3 vWorld;
  varying vec3 vNormal;
  varying float vLayer;
  void main() {
    vCol = aCol;
    vLayer = aLayer;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorld = wp.xyz;
    vNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

/** Same lighting model as the island shader, but with a layer-dependent haze so ridges fade into the sky. */
export const RING_FRAG = /* glsl */ `
  uniform vec3 uSunColor;
  uniform vec3 uHaze;
  uniform vec3 uHorizon;
  uniform float uStorm;
  uniform float uFlash;
  varying vec3 vCol;
  varying vec3 vWorld;
  varying vec3 vNormal;
  varying float vLayer;
  void main() {
    vec3 N = normalize(vNormal);
    vec3 sunDir = normalize(vec3(-0.38, 0.16, -0.92));
    float ndotl = clamp((dot(N, sunDir) + 0.22) / 1.22, 0.0, 1.0);
    vec3 sunLight = uSunColor * (ndotl * 1.25) * (1.0 - uStorm * 0.82);
    vec3 ambient = mix(vec3(0.3, 0.3, 0.33), vec3(0.14, 0.2, 0.32), clamp(N.y * 0.5 + 0.5, 0.0, 1.0));
    vec3 col = vCol * (ambient + sunLight);
    col = mix(col, col * 0.36, uStorm * 0.7);
    col += uFlash * vec3(0.3, 0.34, 0.44);
    float haze = clamp(0.5 + vLayer * 0.19, 0.0, 0.93);
    haze = clamp(haze + exp(-max(vWorld.y, 0.0) * 0.012) * 0.1, 0.0, 0.95);
    vec3 hazeCol = mix(uHaze * 0.8, uHorizon * 0.9, 0.5 + vLayer * 0.15);
    col = mix(col, hazeCol, haze);
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/**
 * Three concentric rings of ridged mountains (radii ~1000 / 1250 / 1500) centred on the origin.
 * Move the mesh to the camera's x/z every frame so the ring stays at the horizon forever.
 */
export function makeMountainRingGeometry(seed = 5.5): THREE.BufferGeometry {
  const NS = 360;
  const pos: number[] = [], nor: number[] = [], col: number[] = [], layer: number[] = [], idx: number[] = [];
  const layers = [
    { r0: 960, depth: 230, hMax: 300, f: 3.0, o: 11, c: [0.26, 0.3, 0.28] as RGB },
    { r0: 1250, depth: 250, hMax: 380, f: 2.4, o: 37, c: [0.3, 0.33, 0.34] as RGB },
    { r0: 1560, depth: 300, hMax: 460, f: 2.0, o: 61, c: [0.34, 0.37, 0.4] as RGB },
  ];
  const NR = 10;
  layers.forEach((L, li) => {
    const base = pos.length / 3;
    const crest = (a: number) => {
      const x = Math.cos(a) * L.f + seed * 3 + li * 17, z = Math.sin(a) * L.f + seed;
      const r = 1 - Math.abs(fbm3(x, z, L.o) * 2 - 1);
      return 90 + L.hMax * (0.25 + 0.75 * r * r) * (0.55 + 0.6 * fbm3(x * 0.4, z * 0.4, L.o + 3));
    };
    for (let j = 0; j <= NS; j++) {
      const a = (j / NS) * Math.PI * 2;
      const ch = crest(a);
      for (let i = 0; i <= NR; i++) {
        const t = i / NR;
        const r = L.r0 + t * L.depth;
        const prof = Math.exp(-(((t - 0.3) / 0.24) ** 2));
        const h = ch * prof + (fbm3(Math.cos(a) * 7 + t * 4, t * 6, Math.sin(a) * 7) - 0.5) * 60 * prof - 14;
        pos.push(Math.cos(a) * r, h, Math.sin(a) * r);
        nor.push(-Math.cos(a) * 0.5, 0.86, -Math.sin(a) * 0.5);
        const snow = clamp((h - 0.62 * L.hMax) / (0.25 * L.hMax), 0, 1);
        const tone = 0.78 + fbm3(Math.cos(a) * 20, h * 0.01, Math.sin(a) * 20) * 0.5;
        const c = mixC([L.c[0] * tone, L.c[1] * tone, L.c[2] * tone], [0.8, 0.85, 0.92], snow * 0.85);
        col.push(c[0], c[1], c[2]);
        layer.push(li);
      }
    }
    for (let j = 0; j < NS; j++) for (let i = 0; i < NR; i++) {
      const a = base + j * (NR + 1) + i, b = a + 1, c = a + NR + 1, d = c + 1;
      idx.push(a, b, c, b, d, c);
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute("aCol", new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute("aLayer", new THREE.Float32BufferAttribute(layer, 1));
  g.setIndex(idx);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

/* ------------------------------------------------------------------ */
/* materials (share the engine's existing island uniforms)             */
/* ------------------------------------------------------------------ */

export interface HillUniforms {
  uSunColor: { value: THREE.Color };
  uHaze: { value: THREE.Color };
  uHorizon: { value: THREE.Color };
  uStorm: { value: number };
  uFlash: { value: number };
}

/** In the engine pass `this.U` (the same object the island material already uses). */
export function makeHillMaterial(u: HillUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uSunColor: u.uSunColor, uHaze: u.uHaze, uHorizon: u.uHorizon, uStorm: u.uStorm, uFlash: u.uFlash },
    vertexShader: ISLAND_VERT,
    fragmentShader: ISLAND_FRAG,
    side: THREE.DoubleSide,
  });
}

export function makeMountainRingMaterial(u: HillUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uSunColor: u.uSunColor, uHaze: u.uHaze, uHorizon: u.uHorizon, uStorm: u.uStorm, uFlash: u.uFlash },
    vertexShader: RING_VERT,
    fragmentShader: RING_FRAG,
    side: THREE.DoubleSide,
    fog: false,
    depthWrite: true,
  });
}
