/* New procedural landmarks for DRIFT's Sea mode.
   Eight hand-built set pieces, each returned as a THREE.Group (same contract as
   makeLighthouseGroup / makeShipwreckGroup in scenery.ts):

     Dusk Shallows    — makeSeaArchGroup, makeToriiGateGroup, makeCoralReefGroup,
                        makeFloatingLanternGroup
     Starlit Abyss    — makeCrystalSpiresGroup, makeSunkenTempleGroup
     Sunken Graveyard — makeWhaleRibsGroup, makeGhostGalleonGroup

   Every group is at most 4 draw calls (solid / glow / crystal / ghost) and uses
   vertex colours only — no textures, no external assets. Origin: x = 0 on the
   sailing line, y = 0 at the water surface, boat travels along -Z.
   "Gate" pieces (arch, torii, ribs, temple avenue) leave a >= 16 m opening so the
   boat can sail through; "side" pieces (reef, crystals, galleon) are meant to be
   placed at |x| ~ 16-24 from the sailing line. */
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/* ------------------------------------------------------------------ */
/* helpers                                                             */
/* ------------------------------------------------------------------ */

type RGB = [number, number, number];
type ColFn = (x: number, y: number, z: number, nx: number, ny: number, nz: number) => RGB;
type Bucket = "solid" | "glow" | "crystal" | "ghost";

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

const hex = (h: string): RGB => {
  const c = new THREE.Color(h);
  return [c.r, c.g, c.b];
};
const mulC = (c: RGB, k: number): RGB => [c[0] * k, c[1] * k, c[2] * k];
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
function vnoise(x: number, y: number, z: number): number {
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
const fbm = (x: number, y: number, z: number) =>
  vnoise(x, y, z) * 0.55 + vnoise(x * 2.1 + 5, y * 2.1 + 3, z * 2.1 + 9) * 0.3 + vnoise(x * 4.3 + 1, y * 4.3 + 7, z * 4.3 + 2) * 0.15;

/** Collects geometry into four render buckets, baking vertex colours. */
class Kit {
  parts: Record<Bucket, THREE.BufferGeometry[]> = { solid: [], glow: [], crystal: [], ghost: [] };
  constructor(private mats?: SeaMaterials) {}

  add(bucket: Bucket, g: THREE.BufferGeometry, m: THREE.Matrix4 | null, col: RGB | ColFn) {
    const geo = g.index ? g.toNonIndexed() : g.clone();
    geo.deleteAttribute("uv");
    if (m) geo.applyMatrix4(m);
    const p = geo.getAttribute("position");
    const n = geo.getAttribute("normal");
    const arr = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      const c = typeof col === "function" ? col(p.getX(i), p.getY(i), p.getZ(i), n.getX(i), n.getY(i), n.getZ(i)) : col;
      arr[i * 3] = c[0];
      arr[i * 3 + 1] = c[1];
      arr[i * 3 + 2] = c[2];
    }
    geo.setAttribute("color", new THREE.BufferAttribute(arr, 3));
    this.parts[bucket].push(geo);
    g.dispose();
  }

  /** Displaced, faceted rock/bone blob. */
  blob(bucket: Bucket, cx: number, cy: number, cz: number, rx: number, ry: number, rz: number, seed: number, col: RGB | ColFn, rough = 0.3, detail = 2, yaw = 0) {
    const g = new THREE.IcosahedronGeometry(1, detail);
    const p = g.getAttribute("position");
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const f = 1 + (fbm(x * 1.6 + seed, y * 1.6 + seed * 0.7, z * 1.6 - seed) - 0.5) * 2 * rough;
      p.setXYZ(i, x * f, y * f, z * f);
    }
    g.computeVertexNormals();
    const mm = new THREE.Matrix4().compose(new THREE.Vector3(cx, cy, cz), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0)), new THREE.Vector3(rx, ry, rz));
    this.add(bucket, g, mm, col);
  }

  /** Tapered cylinder from a to b. */
  rod(bucket: Bucket, a: THREE.Vector3, b: THREE.Vector3, r0: number, r1: number, col: RGB | ColFn, seg = 6) {
    const dir = new THREE.Vector3().subVectors(b, a);
    const len = dir.length();
    if (len < 1e-4) return;
    const g = new THREE.CylinderGeometry(r1, r0, len, seg, 1);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
    const m = new THREE.Matrix4().compose(new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1));
    this.add(bucket, g, m, col);
  }

  box(bucket: Bucket, cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, col: RGB | ColFn, rotY = 0, rotZ = 0) {
    const g = new THREE.BoxGeometry(sx, sy, sz);
    const m = new THREE.Matrix4().compose(new THREE.Vector3(cx, cy, cz), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, rotY, rotZ, "YXZ")), new THREE.Vector3(1, 1, 1));
    this.add(bucket, g, m, col);
  }

  sphere(bucket: Bucket, cx: number, cy: number, cz: number, r: number, col: RGB | ColFn, seg = 8) {
    this.add(bucket, new THREE.SphereGeometry(r, seg, Math.max(4, seg - 2)), new THREE.Matrix4().makeTranslation(cx, cy, cz), col);
  }

  tube(bucket: Bucket, pts: THREE.Vector3[], r0: number, col: RGB | ColFn, segs = 16, rseg = 6, taper = 0.4) {
    const curve = new THREE.CatmullRomCurve3(pts);
    const g = new THREE.TubeGeometry(curve, segs, r0, rseg, false);
    // taper toward the end of the curve
    const p = g.getAttribute("position");
    for (let i = 0; i <= segs; i++) {
      const k = lerp(1, taper, i / segs);
      const c = curve.getPointAt(i / segs);
      for (let j = 0; j <= rseg; j++) {
        const idx = i * (rseg + 1) + j;
        p.setXYZ(idx, c.x + (p.getX(idx) - c.x) * k, c.y + (p.getY(idx) - c.y) * k, c.z + (p.getZ(idx) - c.z) * k);
      }
    }
    g.computeVertexNormals();
    this.add(bucket, g, null, col);
  }

  group(): THREE.Group {
    const out = new THREE.Group();
    const mats = this.mats ?? createSeaMaterials();
    (Object.keys(this.parts) as Bucket[]).forEach((k) => {
      if (!this.parts[k].length) return;
      const merged = mergeGeometries(this.parts[k], false);
      for (const g of this.parts[k]) g.dispose();
      if (!merged) return;
      merged.computeBoundingSphere();
      const mesh = new THREE.Mesh(merged, mats[k]);
      mesh.name = `sea-${k}`;
      if (k === "ghost") mesh.renderOrder = 4;
      out.add(mesh);
    });
    return out;
  }
}

export interface SeaMaterials {
  solid: THREE.MeshStandardMaterial;
  glow: THREE.MeshBasicMaterial;
  crystal: THREE.MeshStandardMaterial;
  ghost: THREE.MeshBasicMaterial;
}

/** Create per-renderer shared Sea landmark materials so disposing one renderer never invalidates another. */
export function createSeaMaterials(): SeaMaterials {
  return {
    solid: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86, metalness: 0.04, flatShading: true }),
    glow: new THREE.MeshBasicMaterial({ vertexColors: true }),
    crystal: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.16, metalness: 0.3, emissive: new THREE.Color("#2a86a8"), emissiveIntensity: 0.6, flatShading: true }),
    ghost: new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false }),
  };
}

/** Dispose a SeaMaterials bundle created by createSeaMaterials(). */
export function disposeSeaMaterials(mats: SeaMaterials): void {
  mats.solid.dispose();
  mats.glow.dispose();
  mats.crystal.dispose();
  mats.ghost.dispose();
}

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/* ================================================================== */
/* 1. SEA ARCH — natural stone gateway with hanging sea-lanterns       */
/* ================================================================== */

/** 28 m-wide natural arch with mossy crown, stacks, stalactites and a string of glowing lanterns. */
export function makeSeaArchGroup(seed = 3.1, mats?: SeaMaterials): THREE.Group {
  const k = new Kit(mats);
  const r = seededRand(seed);
  const rock = hex("#38444f"), rockHi = hex("#8f9a94"), moss = hex("#52803f"), wet = hex("#1b262c"), warm = hex("#c9916a"), guano = hex("#d9d6c8");
  const colRock: ColFn = (x, y, z, _nx, ny) => {
    let c = mixC(rock, rockHi, clamp(y / 14, 0, 1) * 0.75 + vnoise(x * 0.35, y * 0.35, z * 0.35) * 0.3);
    c = mixC(c, warm, clamp((x + 14) / 60, 0, 0.35) * clamp(ny + 0.2, 0, 1));
    if (ny > 0.5 && y > 2) c = mixC(c, moss, clamp((ny - 0.5) * 2.4, 0, 1) * (vnoise(x * 0.5, 3, z * 0.5) > 0.4 ? 0.9 : 0.3));
    if (ny > 0.75 && y > 6 && vnoise(x * 1.1, y, z * 1.1) > 0.62) c = mixC(c, guano, 0.85);
    if (ny < -0.25) c = mulC(c, 0.6);
    if (y < 1.0) c = mixC(c, wet, clamp((1.0 - y) / 1.3, 0, 1));
    return c;
  };
  const HS = 14, CH = 12;
  const N = 28;
  for (let i = 0; i <= N; i++) {
    const t = (i / N) * Math.PI;
    const px = Math.cos(t) * HS;
    const py = Math.sin(t) * CH - 1.4;
    const thick = lerp(4.6, 2.6, Math.sin(t)) * (0.9 + r() * 0.25);
    k.blob("solid", px, py, (r() - 0.5) * 1.6, thick * 1.05, thick * 0.95, thick * (1.25 + r() * 0.3), seed + i * 1.7, colRock, 0.28, 2);
  }
  for (const sx of [-1, 1]) {
    k.blob("solid", sx * (HS + 0.8), 1.2, 0, 6.2, 6.5, 6.0, seed + sx * 4, colRock, 0.3, 2);
    k.blob("solid", sx * (HS + 4.5), -0.4, 3.5, 3.6, 4.8, 3.4, seed + sx * 9, colRock, 0.35, 2);
    k.blob("solid", sx * (HS + 2.2), 0.5, -5, 2.4, 9.5, 2.3, seed + sx * 6, colRock, 0.3, 2);
    k.blob("solid", sx * (HS - 1.6), -0.6, 4.4, 2.2, 2.6, 2.6, seed + sx * 3, colRock, 0.32, 1);
  }
  // stalactites under the span
  for (let i = 0; i < 9; i++) {
    const t = (0.12 + (i / 8) * 0.76) * Math.PI;
    const x = Math.cos(t) * (HS - 0.2);
    const y = Math.sin(t) * (CH - 2.5) - 1.0;
    k.blob("solid", x + (r() - 0.5), y, (r() - 0.5) * 1.8, 0.45 + r() * 0.3, 1.1 + r() * 1.6, 0.45 + r() * 0.3, seed + i * 5, mulC(rock, 0.8), 0.25, 1);
  }
  // string of lanterns
  for (let i = 0; i < 7; i++) {
    const t = (0.1 + (i / 6) * 0.8) * Math.PI;
    const ax = Math.cos(t) * (HS - 0.6);
    const ay = Math.sin(t) * (CH - 2.6) - 1.2;
    const drop = 1.6 + (i % 2) * 0.9;
    k.rod("solid", V(ax, ay, 0.4), V(ax, ay - drop, 0.4), 0.025, 0.025, hex("#20201e"), 4);
    k.sphere("glow", ax, ay - drop - 0.3, 0.4, 0.34, mixC(hex("#ffd27a"), hex("#ff9a3c"), r()), 8);
    k.box("solid", ax, ay - drop + 0.1, 0.4, 0.34, 0.12, 0.34, hex("#20201e"));
  }
  return k.group();
}

/* ================================================================== */
/* 2. TORII GATE — vermilion shrine gate standing in the sea           */
/* ================================================================== */

/** Itsukushima-style gate: 16 m gap, raked pillars, curved kasagi, plaque and paper lanterns. */
export function makeToriiGateGroup(mats?: SeaMaterials): THREE.Group {
  const k = new Kit(mats);
  const red = hex("#c9301c"), redD = hex("#8f2113"), black = hex("#17171b"), gold = hex("#d6a93a"), stone = hex("#4a4a48"), wet = hex("#243530");
  const PX = 8, PH = 13;
  const redCol: ColFn = (_x, y) => mixC(mixC(red, redD, clamp(1 - (y - 0.5) / 5, 0, 0.5)), wet, clamp((1.2 - y) / 1.0, 0, 0.8));
  for (const sx of [-1, 1]) {
    // raked pillar
    k.rod("solid", V(sx * (PX + 0.45), -1.5, 0), V(sx * (PX - 0.2), PH, 0), 0.92, 0.7, redCol, 12);
    // black base band + footing stone
    k.rod("solid", V(sx * (PX + 0.4), 0.5, 0), V(sx * (PX + 0.34), 2.0, 0), 0.98, 0.95, black, 12);
    k.blob("solid", sx * (PX + 0.45), -0.6, 0, 1.9, 1.6, 1.9, 3 + sx, mixC(stone, wet, 0.5), 0.25, 1);
    // secondary pillars (Itsukushima has four-legged form)
    for (const dz of [-1, 1]) {
      k.rod("solid", V(sx * (PX + 0.7), -1.5, dz * 2.3), V(sx * (PX + 0.45), 6.8, dz * 2.3), 0.5, 0.42, redCol, 10);
    }
  }
  // nuki — lower tie beam
  k.box("solid", 0, 9.1, 0, PX * 2 + 3.2, 0.68, 0.6, red);
  k.box("solid", 0, 9.1, 0, PX * 2 + 3.6, 0.2, 0.7, black);
  // kasagi + shimaki — curved top beams
  const NS = 22;
  const half = PX + 3.3;
  for (let i = 0; i < NS; i++) {
    const x0 = lerp(-half, half, i / NS);
    const x1 = lerp(-half, half, (i + 1) / NS);
    const yy = (x: number) => PH + 0.35 + (x / half) ** 2 * 2.2;
    const a = V(x0, yy(x0), 0), b = V(x1, yy(x1), 0);
    const mid = a.clone().add(b).multiplyScalar(0.5);
    const ang = Math.atan2(b.y - a.y, b.x - a.x);
    const len = a.distanceTo(b) + 0.06;
    k.box("solid", mid.x, mid.y + 0.62, 0, len, 0.3, 2.5, black, 0, ang);
    k.box("solid", mid.x, mid.y + 0.25, 0, len, 0.5, 2.0, red, 0, ang);
    k.box("solid", mid.x, mid.y - 0.35, 0, len, 0.6, 1.4, redD, 0, ang);
  }
  // strut + plaque
  k.box("solid", 0, 11.4, 0, 0.9, 3.6, 0.7, red);
  k.box("solid", 0, 11.2, 0.4, 1.9, 2.6, 0.18, gold);
  k.box("solid", 0, 11.2, 0.5, 1.4, 2.0, 0.08, redD);
  // hanging paper lanterns
  for (const x of [-9.5, -5.2, 5.2, 9.5]) {
    const y = 9.1 - 1.6;
    k.rod("solid", V(x, 8.8, 0), V(x, y + 0.9, 0), 0.03, 0.03, black, 4);
    k.add("glow", new THREE.CylinderGeometry(0.62, 0.62, 1.4, 10), new THREE.Matrix4().makeTranslation(x, y, 0), (_x, yy) => mixC(hex("#ff8f3a"), hex("#ffd27a"), 1 - Math.abs(yy - y) / 0.7));
    k.box("solid", x, y + 0.75, 0, 1.0, 0.16, 1.0, black);
    k.box("solid", x, y - 0.75, 0, 1.0, 0.16, 1.0, black);
  }
  // small stone lanterns on rock stubs by the footings
  for (const sx of [-1, 1]) {
    k.blob("solid", sx * (PX + 4.2), -0.5, 3.5, 1.7, 1.5, 1.7, 8 + sx, mixC(stone, wet, 0.35), 0.28, 1);
    k.box("solid", sx * (PX + 4.2), 1.2, 3.5, 0.55, 1.0, 0.55, hex("#8a8a84"));
    k.box("glow", sx * (PX + 4.2), 2.0, 3.5, 0.5, 0.45, 0.5, hex("#ffbf6a"));
    k.box("solid", sx * (PX + 4.2), 2.45, 3.5, 1.1, 0.2, 1.1, hex("#76766f"));
  }
  return k.group();
}

/* ================================================================== */
/* 3. CORAL REEF — glowing shoal, ~9 m radius, placed to one side      */
/* ================================================================== */

const CORAL_PALETTE: RGB[] = [hex("#e8708a"), hex("#f2a54a"), hex("#8a6be0"), hex("#3fc9b4"), hex("#ee5f56")];

function branchCoral(k: Kit, r: () => number, base: THREE.Vector3, dir: THREE.Vector3, len: number, rad: number, depth: number, col: RGB, tip: RGB) {
  const end = base.clone().addScaledVector(dir, len);
  k.rod("solid", base, end, rad, rad * 0.7, col, 5);
  if (depth <= 0) {
    k.sphere("glow", end.x, end.y, end.z, rad * 1.4, tip, 5);
    return;
  }
  const kids = 2 + (r() < 0.4 ? 1 : 0);
  for (let i = 0; i < kids; i++) {
    const d = dir.clone().add(V((r() - 0.5) * 1.1, 0.25 + r() * 0.25, (r() - 0.5) * 1.1)).normalize();
    branchCoral(k, r, end, d, len * (0.62 + r() * 0.15), rad * 0.72, depth - 1, col, tip);
  }
}

/** Shoal of branching, brain, fan and tube corals with bioluminescent tips and a glowing giant clam. */
export function makeCoralReefGroup(seed = 6.4, mats?: SeaMaterials): THREE.Group {
  const k = new Kit(mats);
  const r = seededRand(seed);
  const sand = hex("#c8b48c"), reefRock = hex("#5d5a58"), wet = hex("#3b4a46");
  const baseCol: ColFn = (_x, y, _z, _nx, ny) => mixC(mixC(reefRock, sand, clamp(ny, 0, 1) * 0.8), wet, clamp((0.3 - y) / 1.2, 0, 0.8));
  k.blob("solid", 0, -0.55, 0, 8.6, 1.4, 8.0, seed, baseCol, 0.18, 2);
  for (let i = 0; i < 5; i++) {
    const a = r() * Math.PI * 2, d = 3 + r() * 4;
    k.blob("solid", Math.cos(a) * d, -0.4, Math.sin(a) * d, 2.2 + r() * 1.8, 1.0 + r() * 0.6, 2.2 + r() * 1.8, seed + i * 3, baseCol, 0.22, 1);
  }
  const place = () => {
    const a = r() * Math.PI * 2, d = Math.sqrt(r()) * 7.2;
    return V(Math.cos(a) * d, 0.35 - d * 0.015, Math.sin(a) * d);
  };
  for (let i = 0; i < 26; i++) {
    const p = place();
    const c = CORAL_PALETTE[Math.floor(r() * CORAL_PALETTE.length)];
    branchCoral(k, r, p, V((r() - 0.5) * 0.4, 1, (r() - 0.5) * 0.4).normalize(), 0.9 + r() * 0.8, 0.13 + r() * 0.07, 2, c, mixC(c, hex("#ffffff"), 0.55));
  }
  for (let i = 0; i < 9; i++) {
    const p = place();
    const c = CORAL_PALETTE[Math.floor(r() * CORAL_PALETTE.length)];
    const s = 0.8 + r() * 0.9;
    k.blob("solid", p.x, p.y + 0.3 * s, p.z, s, 0.7 * s, s, seed + i * 11, (x, y, z) => mixC(c, mulC(c, 0.55), Math.sin(x * 9 + y * 6 + fbm(x, y, z) * 8) > 0.2 ? 1 : 0), 0.1, 2);
  }
  for (let i = 0; i < 8; i++) {
    const p = place();
    const c = CORAL_PALETTE[Math.floor(r() * CORAL_PALETTE.length)];
    const ang = r() * Math.PI;
    for (let j = 0; j < 9; j++) {
      const a = lerp(-1.1, 1.1, j / 8);
      const h = 1.5 + r() * 0.6 - Math.abs(a) * 0.4;
      const tip = V(p.x + Math.sin(a) * h * Math.cos(ang), p.y + Math.cos(a) * h, p.z + Math.sin(a) * h * Math.sin(ang));
      k.rod("solid", p, tip, 0.07, 0.04, c, 4);
      k.sphere("glow", tip.x, tip.y, tip.z, 0.07, mixC(c, hex("#ffffff"), 0.6), 4);
    }
  }
  for (let i = 0; i < 7; i++) {
    const p = place();
    const c = CORAL_PALETTE[Math.floor(r() * CORAL_PALETTE.length)];
    const n = 4 + Math.floor(r() * 3);
    for (let j = 0; j < n; j++) {
      const q = V(p.x + (r() - 0.5) * 0.9, p.y, p.z + (r() - 0.5) * 0.9);
      const h = 0.7 + r() * 1.3;
      k.rod("solid", q, V(q.x, q.y + h, q.z), 0.2, 0.17, c, 7);
      k.add("glow", new THREE.CylinderGeometry(0.13, 0.13, 0.04, 7), new THREE.Matrix4().makeTranslation(q.x, q.y + h + 0.02, q.z), mixC(c, hex("#ffffff"), 0.7));
    }
  }
  // giant clam with a glowing pearl
  const cp = V(-1.5, 0.45, 1.2);
  k.blob("solid", cp.x, cp.y, cp.z, 1.3, 0.35, 1.0, seed + 40, hex("#7d6a8f"), 0.12, 1);
  k.blob("solid", cp.x, cp.y + 0.5, cp.z - 0.35, 1.25, 0.34, 0.95, seed + 41, hex("#9a86ae"), 0.12, 1, 0);
  k.sphere("glow", cp.x, cp.y + 0.28, cp.z, 0.3, hex("#fff0d8"), 8);
  return k.group();
}

/* ================================================================== */
/* 4. FLOATING LANTERN — drifting paper lantern on a lily pad          */
/* ================================================================== */

export function makeFloatingLanternGroup(mats?: SeaMaterials): THREE.Group {
  const k = new Kit(mats);
  k.add("solid", new THREE.CylinderGeometry(0.62, 0.7, 0.1, 10), new THREE.Matrix4().makeTranslation(0, 0.04, 0), hex("#3e6a3a"));
  k.add("solid", new THREE.CylinderGeometry(0.34, 0.38, 0.1, 8), new THREE.Matrix4().makeTranslation(0, 0.14, 0), hex("#2a1c12"));
  k.add("glow", new THREE.CylinderGeometry(0.32, 0.3, 0.55, 8), new THREE.Matrix4().makeTranslation(0, 0.46, 0), (_x, y) => mixC(hex("#ff9a3c"), hex("#ffe0a0"), 1 - Math.abs(y - 0.46) / 0.3));
  k.add("solid", new THREE.ConeGeometry(0.4, 0.2, 8), new THREE.Matrix4().makeTranslation(0, 0.85, 0), hex("#2a1c12"));
  return k.group();
}

/* ================================================================== */
/* 5. CRYSTAL SPIRES — luminous abyss crystals on a dark stack         */
/* ================================================================== */

export function makeCrystalSpiresGroup(seed = 9.7, mats?: SeaMaterials): THREE.Group {
  const k = new Kit(mats);
  const r = seededRand(seed);
  const basalt = hex("#1c2230"), basaltHi = hex("#3b4660"), wet = hex("#0e141c");
  k.blob("solid", 0, 0.8, 0, 7.0, 3.2, 6.4, seed, (x, y, z, _nx, ny) => mixC(mixC(basalt, basaltHi, clamp(ny, 0, 1) * 0.6 + fbm(x * 0.3, y * 0.3, z * 0.3) * 0.3), wet, clamp((0.8 - y) / 1.2, 0, 0.8)), 0.3, 2);
  for (let i = 0; i < 4; i++) {
    const a = r() * Math.PI * 2;
    k.blob("solid", Math.cos(a) * 5.5, -0.2, Math.sin(a) * 5.0, 2.4 + r() * 1.4, 1.8 + r(), 2.4 + r() * 1.4, seed + i * 5, basalt, 0.3, 1);
  }
  const PAL: Array<[RGB, RGB]> = [
    [hex("#4a35c0"), hex("#9ff4ff")],
    [hex("#6a30b8"), hex("#e6b4ff")],
    [hex("#1f62b0"), hex("#a8f0ff")],
  ];
  const crystal = (base: THREE.Vector3, dir: THREE.Vector3, h: number, rad: number, pal: [RGB, RGB]) => {
    const tip = base.clone().addScaledVector(dir, h);
    const bodyEnd = base.clone().addScaledVector(dir, h * 0.72);
    const q = new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), dir.clone().normalize());
    const col: ColFn = (_x, y) => mixC(pal[0], pal[1], clamp((y - base.y) / Math.max(1, tip.y - base.y), 0, 1) ** 0.8);
    k.add("crystal", new THREE.CylinderGeometry(rad * 0.82, rad, h * 0.72, 6, 1), new THREE.Matrix4().compose(base.clone().add(bodyEnd).multiplyScalar(0.5), q, V(1, 1, 1)), col);
    k.add("crystal", new THREE.ConeGeometry(rad * 0.82, h * 0.28, 6), new THREE.Matrix4().compose(bodyEnd.clone().add(tip).multiplyScalar(0.5), q, V(1, 1, 1)), col);
  };
  const big = PAL[Math.floor(r() * PAL.length)];
  crystal(V(0.4, 1.6, 0.2), V(0.1, 1, -0.05), 17, 1.5, big);
  crystal(V(-2.6, 1.2, 0.8), V(-0.45, 1, 0.1), 10.5, 1.05, PAL[1]);
  crystal(V(2.8, 1.4, -0.6), V(0.5, 1, 0.15), 11.5, 1.1, PAL[2]);
  for (let i = 0; i < 14; i++) {
    const a = r() * Math.PI * 2, d = 1.2 + r() * 5.2;
    const dir = V(Math.cos(a) * (0.35 + r() * 0.6), 1, Math.sin(a) * (0.35 + r() * 0.6)).normalize();
    crystal(V(Math.cos(a) * d, 1.0 + r() * 0.8, Math.sin(a) * d), dir, 2.5 + r() * 6.5, 0.28 + r() * 0.5, PAL[Math.floor(r() * PAL.length)]);
  }
  // drifting sparks
  for (let i = 0; i < 16; i++) {
    const a = r() * Math.PI * 2, d = 2 + r() * 8;
    const c = mixC(PAL[Math.floor(r() * 3)][1], hex("#ffffff"), 0.4);
    k.add("glow", new THREE.OctahedronGeometry(0.09 + r() * 0.1, 0), new THREE.Matrix4().makeTranslation(Math.cos(a) * d, 2 + r() * 12, Math.sin(a) * d), c);
  }
  return k.group();
}

/* ================================================================== */
/* 6. SUNKEN TEMPLE — processional avenue of drowned columns           */
/* ================================================================== */

export function makeSunkenTempleGroup(seed = 5.3, mats?: SeaMaterials): THREE.Group {
  const k = new Kit(mats);
  const r = seededRand(seed);
  const sandstone = hex("#aaa088"), alga = hex("#35593a"), wet = hex("#1e3a38"), rune = hex("#6fe6ff"), dark = hex("#3b3830");
  const stoneCol: ColFn = (_x, y, _z, _nx, ny) => {
    let c = mixC(sandstone, mulC(sandstone, 0.7), clamp(1 - ny, 0, 1) * 0.4);
    c = mixC(c, alga, clamp((2.0 - y) / 2.0, 0, 0.8));
    return mixC(c, wet, clamp((0.6 - y) / 0.8, 0, 0.7));
  };
  const L = 24;
  for (const sx of [-1, 1]) {
    // submerged stylobate with steps
    k.box("solid", sx * 9.6, -0.2, 0, 8.4, 1.4, L * 2 + 4, stoneCol);
    k.box("solid", sx * 5.7, -0.35, 0, 0.9, 1.1, L * 2 + 4, stoneCol);
    const cols: Array<{ z: number; h: number }> = [];
    for (let z = -L + 3; z <= L - 3; z += 7) cols.push({ z, h: r() < 0.5 ? 12 : 3 + r() * 7 });
    cols.forEach((c, idx) => {
      const x = sx * 7.2;
      const full = c.h >= 11.5;
      k.add("solid", new THREE.CylinderGeometry(0.78, 0.92, c.h, 14, 1), new THREE.Matrix4().makeTranslation(x, 0.5 + c.h / 2, c.z), (px, y, pz, nx, _ny, nz) => {
        const base = stoneCol(px, y, pz, nx, 0, nz);
        const ang = Math.atan2(pz - c.z, px - x);
        return mulC(base, Math.sin(ang * 14) > 0.3 ? 0.84 : 1);
      });
      k.box("solid", x, 0.75, c.z, 2.2, 0.5, 2.2, stoneCol);
      if (full) {
        k.box("solid", x, 0.5 + c.h + 0.25, c.z, 2.0, 0.5, 2.0, stoneCol);
        k.box("solid", x, 0.5 + c.h + 0.8, c.z, 2.5, 0.6, 2.5, stoneCol);
        if (idx < cols.length - 1 && cols[idx + 1].h >= 11.5) k.box("solid", x, 0.5 + c.h + 1.6, (c.z + cols[idx + 1].z) / 2, 2.0, 1.0, 7.0, stoneCol);
      } else {
        k.blob("solid", x + (r() - 0.5), 0.6 + c.h, c.z, 1.0, 0.45, 1.0, seed + idx * 3, stoneCol, 0.3, 1);
        k.blob("solid", x + sx * (1.8 + r()), 0.4, c.z + (r() - 0.5) * 3, 0.9, 0.8, 0.7, seed + idx * 7, stoneCol, 0.3, 1);
      }
      for (const yy of [4.2, 6.6]) if (c.h > yy + 0.8) k.add("glow", new THREE.CylinderGeometry(0.8, 0.8, 0.14, 14), new THREE.Matrix4().makeTranslation(x, yy, c.z), mixC(rune, hex("#ffffff"), 0.15));
    });
    // braziers at the entrance
    k.rod("solid", V(sx * 5.9, 0.5, L - 1), V(sx * 5.9, 2.2, L - 1), 0.2, 0.3, dark, 6);
    k.add("solid", new THREE.CylinderGeometry(0.62, 0.34, 0.45, 8), new THREE.Matrix4().makeTranslation(sx * 5.9, 2.4, L - 1), dark);
    k.add("glow", new THREE.ConeGeometry(0.42, 1.1, 7), new THREE.Matrix4().makeTranslation(sx * 5.9, 3.1, L - 1), (_x, y) => mixC(hex("#ff7a24"), hex("#ffe08a"), clamp((3.1 - y) / 0.7 + 0.5, 0, 1)));
  }
  // colossal fallen head, facing the sailing line
  const hx = -19, hz = -30;
  const head: ColFn = (x, y, z, nx, ny, nz) => mixC(stoneCol(x, y, z, nx, ny, nz), alga, clamp((1.8 - y) / 1.5, 0, 0.5));
  k.blob("solid", hx, 2.6, hz, 6.2, 6.8, 5.6, seed + 20, head, 0.07, 3);
  k.box("solid", hx + 5.5, 2.4, hz, 1.8, 3.4, 1.6, head, 0, 0.1);
  k.box("solid", hx + 5.0, 4.9, hz, 2.0, 0.9, 6.2, head);
  k.box("solid", hx + 5.2, 0.6, hz, 1.6, 0.5, 3.0, mulC(head(0, 3, 0, 0, 1, 0), 0.7));
  for (const dz of [-1.7, 1.7]) {
    k.sphere("glow", hx + 5.7, 4.0, hz + dz, 0.55, mixC(rune, hex("#ffffff"), 0.4), 8);
  }
  // broken gateway at the far end
  for (const sx of [-1, 1]) {
    k.add("solid", new THREE.CylinderGeometry(1.0, 1.25, 15, 12, 1), new THREE.Matrix4().makeTranslation(sx * 8.5, 8.0, -L - 5), stoneCol);
    k.box("solid", sx * 8.5, 15.8, -L - 5, 3.2, 1.0, 3.2, stoneCol);
  }
  k.box("solid", -4.5, 17.2, -L - 5, 8.0, 1.5, 2.6, stoneCol, 0, 0.06);
  k.blob("solid", 6.5, 1.0, -L - 5.5, 2.6, 1.8, 2.0, seed + 33, stoneCol, 0.3, 1);
  return k.group();
}

/* ================================================================== */
/* 7. WHALE RIBS — sail through the ribcage of a leviathan             */
/* ================================================================== */

export function makeWhaleRibsGroup(seed = 2.6, mats?: SeaMaterials): THREE.Group {
  const k = new Kit(mats);
  const r = seededRand(seed);
  const bone = hex("#e4dcc6"), boneD = hex("#9a9078"), alga = hex("#3d6a4a"), wet = hex("#233a38"), teal = hex("#5ff0d0");
  const boneCol: ColFn = (x, y, z) => {
    let c = mixC(bone, boneD, fbm(x * 0.5, y * 0.5, z * 0.5) * 0.9);
    c = mixC(c, alga, clamp((2.4 - y) / 2.0, 0, 0.7));
    return mixC(c, wet, clamp((0.4 - y) / 0.8, 0, 0.7));
  };
  const SY = 10.5;
  const NV = 26;
  for (let i = 0; i < NV; i++) {
    const z = lerp(-19, 19, i / (NV - 1));
    const y = SY + Math.sin((i / (NV - 1)) * Math.PI) * 0.7 - Math.abs(i / (NV - 1) - 0.5) * 1.2;
    const s = 0.85 + Math.sin((i / (NV - 1)) * Math.PI) * 0.25;
    k.blob("solid", 0, y, z, s * 0.95, s * 0.85, 0.95, seed + i, boneCol, 0.12, 1);
    k.blob("solid", 0, y + s * 1.15, z, 0.2, 0.95, 0.4, seed + i * 2, boneCol, 0.1, 0);
  }
  const NR = 11;
  for (let i = 0; i < NR; i++) {
    const z = lerp(-13, 13, i / (NR - 1));
    const size = Math.sin(((i + 1) / (NR + 1)) * Math.PI);
    const w = 8.2 + size * 3.0;
    for (const sx of [-1, 1]) {
      const pts = [V(sx * 0.7, SY - 0.4, z), V(sx * (w * 0.38), SY - 0.8, z + 0.3), V(sx * (w * 0.78), SY - 4.4, z + 0.5), V(sx * (w * 0.92), SY - 8.2 - size * 0.4, z + 0.3), V(sx * (w * 0.74 - 0.4), 1.0 + (1 - size) * 0.5, z - 0.2)];
      k.tube("solid", pts, 0.42 + size * 0.14, boneCol, 18, 7, 0.45);
      k.sphere("glow", pts[4].x, pts[4].y + 0.3, pts[4].z, 0.32 + r() * 0.12, mixC(teal, hex("#ffffff"), 0.3), 6);
    }
  }
  // skull on a sea-stack
  const SZ = -24;
  k.blob("solid", 0, 3.5, SZ - 1, 5.0, 9.0, 5.0, seed + 40, (_x, y) => mixC(hex("#3a4650"), wet, clamp((2 - y) / 2, 0, 0.8)), 0.3, 2);
  k.blob("solid", 0, SY + 0.4, SZ, 3.6, 2.9, 7.4, seed + 41, boneCol, 0.07, 2);
  k.blob("solid", 0, SY + 1.9, SZ + 2.6, 2.2, 1.6, 4.0, seed + 42, boneCol, 0.07, 2);
  k.blob("solid", 0, SY - 1.8, SZ + 0.6, 2.9, 1.2, 7.0, seed + 43, boneCol, 0.06, 2);
  for (let i = 0; i < 12; i++) {
    const z = SZ - 3.2 + i * 1.15;
    for (const sx of [-1, 1]) k.rod("solid", V(sx * 1.9, SY - 1.2, z), V(sx * 1.85, SY - 2.5 - (i % 3) * 0.12, z), 0.25, 0.04, bone, 5);
  }
  for (const sx of [-1, 1]) {
    k.blob("solid", sx * 3.1, SY + 0.7, SZ + 3.2, 0.9, 0.9, 0.9, seed + 50 + sx, hex("#0b1214"), 0.1, 1);
    k.sphere("glow", sx * 3.4, SY + 0.7, SZ + 3.3, 0.28, mixC(teal, hex("#ffffff"), 0.5), 6);
  }
  // tail vertebrae trailing into the water
  for (let i = 0; i < 4; i++) k.blob("solid", (r() - 0.5) * 0.6, SY - 2.8 - i * 2.0, 22 + i * 1.6, 0.7 - i * 0.07, 0.7 - i * 0.07, 0.8, seed + i * 9, boneCol, 0.1, 1);
  // ghost wisps in the cage
  for (let i = 0; i < 12; i++) {
    k.add("glow", new THREE.OctahedronGeometry(0.1 + r() * 0.08, 0), new THREE.Matrix4().makeTranslation((r() - 0.5) * 12, 1.5 + r() * 8, (r() - 0.5) * 30), mixC(teal, hex("#ffffff"), r() * 0.5));
  }
  return k.group();
}

/* ================================================================== */
/* 8. GHOST GALLEON — listing wreck with spectral sails and lanterns   */
/* ================================================================== */

interface Station { z: number; hw: number; draft: number; deck: number }

function loftHull(stations: Station[], seg = 10): THREE.BufferGeometry {
  const pos: number[] = [];
  const idx: number[] = [];
  const ringN = seg + 1;
  for (const s of stations) {
    for (let j = 0; j <= seg; j++) {
      const th = (Math.PI * j) / seg;
      pos.push(-Math.cos(th) * s.hw, s.deck - Math.sin(th) * (s.deck + s.draft), s.z);
    }
  }
  for (let i = 0; i < stations.length - 1; i++) {
    for (let j = 0; j < seg; j++) {
      const a = i * ringN + j, b = a + 1, c = a + ringN, d = c + 1;
      idx.push(a, b, c, b, d, c);
    }
  }
  // deck strip
  const base = pos.length / 3;
  for (const s of stations) pos.push(-s.hw * 0.97, s.deck - 0.05, s.z, s.hw * 0.97, s.deck - 0.05, s.z);
  for (let i = 0; i < stations.length - 1; i++) {
    const a = base + i * 2, b = a + 1, c = a + 2, d = a + 3;
    idx.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  // make sure hull normals point away from the centreline
  const n = g.getAttribute("normal");
  const p = g.getAttribute("position");
  let dot = 0;
  for (let i = 0; i < base; i++) dot += n.getX(i) * p.getX(i);
  if (dot < 0) {
    const ix = g.index!;
    for (let i = 0; i < ix.count; i += 3) {
      const t = ix.getX(i + 1);
      ix.setX(i + 1, ix.getX(i + 2));
      ix.setX(i + 2, t);
    }
    g.computeVertexNormals();
  }
  return g;
}

function sailGeo(w: number, h: number, seed: number, billow: number): THREE.BufferGeometry {
  const nx = 8, ny = 6;
  const pos: number[] = [];
  const idx: number[] = [];
  for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) {
    const u = i / nx, v = j / ny;
    pos.push((u - 0.5) * w, v * h, Math.sin(u * Math.PI) * Math.sin(v * Math.PI * 0.9 + 0.2) * billow + (fbm(u * 3 + seed, v * 3, seed) - 0.5) * 0.5);
  }
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    if (fbm(i * 0.7 + seed, j * 0.7, seed * 1.3) > 0.66) continue; // ragged holes
    const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1;
    idx.push(a, b, c, b, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(new Array(pos.length).fill(0).map((_, i) => (i % 3 === 2 ? 1 : 0)), 3));
  g.setIndex(idx);
  return g;
}

/** ~22 m galleon, listing 10 degrees, with a lit stern gallery, snapped masts and tattered ghost sails. Place at |x| ~ 18. */
export function makeGhostGalleonGroup(seed = 4.4, mats?: SeaMaterials): THREE.Group {
  const k = new Kit(mats);
  const r = seededRand(seed);
  const wood = hex("#34291f"), woodHi = hex("#5a4632"), alga = hex("#34594a"), wet = hex("#1b2c2c"), ghost = hex("#7fe8d0"), bone = hex("#c9c1aa");
  const hullCol: ColFn = (x, y, z) => {
    let c = mixC(wood, woodHi, (Math.sin(y * 6.0 + fbm(x, y, z) * 3) * 0.5 + 0.5) * 0.7);
    c = mixC(c, alga, clamp((1.2 - y) / 2.2, 0, 0.75));
    return mixC(c, wet, clamp((0.2 - y) / 1.0, 0, 0.7));
  };
  const stations: Station[] = [
    { z: -10, hw: 3.4, draft: 2.6, deck: 4.4 },
    { z: -7, hw: 4.2, draft: 3.4, deck: 3.9 },
    { z: -3, hw: 4.7, draft: 3.8, deck: 3.0 },
    { z: 1, hw: 4.8, draft: 3.8, deck: 2.6 },
    { z: 5, hw: 4.2, draft: 3.4, deck: 2.8 },
    { z: 9, hw: 2.8, draft: 2.4, deck: 3.4 },
    { z: 12.5, hw: 0.9, draft: 1.4, deck: 4.2 },
  ];
  const hull = loftHull(stations, 10);
  k.add("solid", hull, null, hullCol);
  // gunport rows
  for (const sx of [-1, 1]) for (let i = 0; i < 6; i++) {
    const z = -6 + i * 2.3;
    const hw = lerp(4.2, 4.8, 1 - Math.abs(i - 2.5) / 3) * sx;
    const lit = r() < 0.4;
    k.box(lit ? "glow" : "solid", hw * 0.985, 1.55, z, 0.18, 0.7, 0.9, lit ? mulC(ghost, 0.9) : hex("#0a0a0a"));
  }
  // stern castle with lit gallery windows
  k.box("solid", 0, 6.4, -7.5, 7.6, 3.4, 5.4, hullCol);
  k.box("solid", 0, 8.3, -8.6, 8.2, 0.4, 6.8, woodHi);
  for (let i = 0; i < 5; i++) k.box("glow", -3 + i * 1.5, 6.6, -10.25, 0.9, 1.3, 0.12, mulC(ghost, 0.95));
  for (const sx of [-1, 1]) k.box("solid", sx * 3.9, 6.4, -7.5, 0.22, 3.4, 5.2, hullCol);
  k.box("solid", 0, 5.0, -10.3, 8.2, 0.3, 0.5, woodHi);
  // masts: main (snapped), fore (intact), mizzen stub
  const mainBase = V(0, 2.6, -1.2);
  k.rod("solid", mainBase, V(0.3, 13.5, -1.2), 0.5, 0.36, hullCol, 8);
  k.blob("solid", 0.35, 13.7, -1.2, 0.5, 0.9, 0.5, seed + 3, wood, 0.4, 0);
  k.rod("solid", V(0, 2.8, 6.0), V(-0.2, 19, 6.0), 0.4, 0.22, hullCol, 8);
  k.rod("solid", V(0, 6.9, -9), V(0, 11, -9), 0.3, 0.2, hullCol, 7);
  // yards
  k.rod("solid", V(-5.2, 12.8, 6.0), V(5.0, 12.9, 6.0), 0.15, 0.15, woodHi, 6);
  k.rod("solid", V(-4.0, 17.2, 6.0), V(3.8, 17.1, 6.0), 0.12, 0.12, woodHi, 6);
  k.rod("solid", V(-4.2, 9.0, -1.2), V(3.6, 9.4, -1.2), 0.14, 0.14, woodHi, 6);
  // bowsprit + hanging lantern
  k.rod("solid", V(0, 4.0, 11), V(0, 5.8, 17.5), 0.25, 0.14, woodHi, 6);
  k.rod("solid", V(0, 5.7, 16.8), V(0, 4.9, 16.8), 0.03, 0.03, hex("#101010"), 4);
  k.sphere("glow", 0, 4.6, 16.8, 0.34, mixC(ghost, hex("#ffffff"), 0.4), 8);
  // rigging
  for (const sx of [-1, 1]) for (let i = 0; i < 4; i++) {
    k.rod("solid", V(0.1, 13 + (i % 2) * 0.4, 6), V(sx * (3.6 + i * 0.25), 3.1, 3.6 + i * 1.3), 0.03, 0.03, hex("#1a1612"), 3);
    k.rod("solid", V(0.2, 12.5, -1.2), V(sx * (3.8 + i * 0.2), 3.3, -3 - i * 1.2), 0.03, 0.03, hex("#1a1612"), 3);
  }
  // spectral sails
  const sailMat = (w: number, h: number, sd: number, bil: number, x: number, y: number, z: number, ry = 0) =>
    k.add("ghost", sailGeo(w, h, sd, bil), new THREE.Matrix4().compose(V(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, 0)), V(1, 1, 1)), (_px, py) => mixC(hex("#8fe8da"), hex("#e8fff6"), clamp((py - y) / h, 0, 1)));
  sailMat(9.2, 4.2, seed + 1, 1.3, 0, 12.9 - 4.3, 6.1);
  sailMat(7.4, 4.0, seed + 2, 1.1, 0, 17.1 - 4.1, 6.1);
  sailMat(7.6, 3.4, seed + 3, 1.0, -0.3, 9.4 - 3.5, -1.15, 0.05);
  // ghost lanterns at the stern
  for (const sx of [-1, 1]) {
    k.rod("solid", V(sx * 3.7, 8.5, -10.8), V(sx * 3.7, 7.7, -10.8), 0.03, 0.03, hex("#101010"), 3);
    k.sphere("glow", sx * 3.7, 7.4, -10.8, 0.3, mixC(ghost, hex("#ffffff"), 0.3), 8);
  }
  // barnacles + broken planks along the waterline
  for (let i = 0; i < 10; i++) {
    const z = -8 + r() * 18;
    const sx = r() < 0.5 ? -1 : 1;
    k.blob("solid", sx * (4.2 + r() * 0.5), 0.9 + r() * 0.5, z, 0.4, 0.2, 0.5, seed + i * 5, bone, 0.4, 0);
  }
  // spill of timber and an anchor chain
  for (let i = 0; i < 4; i++) k.box("solid", 5.4 + r() * 3, 0.3, -5 + r() * 12, 2.0 + r() * 1.5, 0.22, 0.45, hullCol, r() * 3);
  const g = k.group();
  g.rotation.z = 0.17;
  g.rotation.x = -0.04;
  g.position.y = -0.6;
  return g;
}
