/* DRIFT — Mangrove mode, remodelled scenery (drop-in replacement for mangrove.ts).

   Same exports and the same coordinate conventions as the original, so the engine
   only needs its two import lines changed (engine.ts, previewRenderer.ts) — or just
   rename this file to mangrove.ts. One new export, makeMangroveBankGeometry, adds
   the mud-bank shoreline the old mode never had.

   What changed (see the analysis in the chat for the why):
   - Four real species instead of four random shapes: Red (stilt roots + propagules),
     Black (dense pencil roots, silvery leaves), Orange (knee roots, buttress) and an
     Ancient giant (twin leaders, vines, epiphytes).
   - Canopy is built from hundreds of individual leathery leaves in rosettes around a
     dark core, not smooth icosahedron blobs; leaves are two-sided so they read from
     behind with the stock FrontSide canopy material.
   - Roots are knobbly, flared at the trunk, forked, with oyster/barnacle bands at the
     tide line, algae below it, rootlets and pencil roots (pneumatophores).
   - UVs follow arc length, so bark texture no longer stretches along long roots.
   - Pinnate mangrove ferns, veined lily pads with lotus flowers, glow reeds with
     bracket fungi, sculpted gator, banyan-style spirit tree with a root curtain. */
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/* ------------------------------------------------------------------ */
/* helpers                                                             */
/* ------------------------------------------------------------------ */

type RGB = [number, number, number];

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const mixC = (a: RGB, b: RGB, t: number): RGB => {
  const k = clamp(t, 0, 1);
  return [lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k)];
};
const mulC = (c: RGB, k: number): RGB => [c[0] * k, c[1] * k, c[2] * k];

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
  noise3(x, y, z) * 0.58 + noise3(x * 2.3 + 4, y * 2.3 + 1, z * 2.3 + 8) * 0.3 + noise3(x * 5.1 + 2, y * 5.1 + 9, z * 5.1 + 3) * 0.12;

/** Flat-colour triangle soup with per-vertex colour — cheap way to build thousands of leaves. */
class Raw {
  pos: number[] = [];
  nor: number[] = [];
  col: number[] = [];
  uv: number[] = [];

  triN(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, na: THREE.Vector3, nb: THREE.Vector3, nc: THREE.Vector3, ca: RGB, cb: RGB, cc: RGB) {
    this.pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    this.nor.push(na.x, na.y, na.z, nb.x, nb.y, nb.z, nc.x, nc.y, nc.z);
    this.col.push(ca[0], ca[1], ca[2], cb[0], cb[1], cb[2], cc[0], cc[1], cc[2]);
    this.uv.push(0, 0, 0, 0, 0, 0);
  }

  /** Flat-shaded triangle; `both` also emits the reversed face (for thin leaves). */
  tri(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, ca: RGB, cb: RGB, cc: RGB, both = false, backTint = 1) {
    const n = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a));
    if (n.lengthSq() < 1e-14) return;
    n.normalize();
    this.triN(a, b, c, n, n, n, ca, cb, cc);
    if (both) {
      const m = n.clone().negate();
      this.triN(a, c, b, m, m, m, mulC(ca, backTint), mulC(cc, backTint), mulC(cb, backTint));
    }
  }

  /** Tapered rod from a to b with smooth shading. */
  rod(a: THREE.Vector3, b: THREE.Vector3, r0: number, r1: number, seg: number, ca: RGB, cb: RGB, cap = false) {
    const d = new THREE.Vector3().subVectors(b, a);
    const len = d.length();
    if (len < 1e-5) return;
    d.divideScalar(len);
    const up = Math.abs(d.y) > 0.92 ? v3(1, 0, 0) : v3(0, 1, 0);
    const s = new THREE.Vector3().crossVectors(d, up).normalize();
    const t = new THREE.Vector3().crossVectors(d, s).normalize();
    const ring = (c: THREE.Vector3, r: number, i: number) => {
      const ang = (i / seg) * Math.PI * 2;
      const n = s.clone().multiplyScalar(Math.cos(ang)).addScaledVector(t, Math.sin(ang));
      return { p: c.clone().addScaledVector(n, r), n };
    };
    for (let i = 0; i < seg; i++) {
      const A = ring(a, r0, i), B = ring(a, r0, i + 1), C = ring(b, r1, i + 1), D = ring(b, r1, i);
      this.triN(A.p, D.p, B.p, A.n, D.n, B.n, ca, cb, ca);
      this.triN(B.p, D.p, C.p, B.n, D.n, C.n, ca, cb, cb);
    }
    if (cap) {
      for (let i = 0; i < seg; i++) {
        const D = ring(b, r1, i), C = ring(b, r1, i + 1);
        this.triN(b, D.p, C.p, d, d, d, cb, cb, cb);
      }
    }
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    if (!this.pos.length) this.tri(v3(0, 0, 0), v3(0.001, 0, 0), v3(0, 0.001, 0), [0, 0, 0], [0, 0, 0], [0, 0, 0]);
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(this.uv, 2));
    return g;
  }
}

function finish(parts: THREE.BufferGeometry[], keepUV = true): THREE.BufferGeometry {
  const norm = parts.map((p) => {
    const g = p.index ? p.toNonIndexed() : p;
    if (!g.getAttribute("normal")) g.computeVertexNormals();
    if (keepUV && !g.getAttribute("uv")) g.setAttribute("uv", new THREE.Float32BufferAttribute(new Float32Array(g.getAttribute("position").count * 2), 2));
    if (!keepUV && g.getAttribute("uv")) g.deleteAttribute("uv");
    return g;
  });
  const merged = mergeGeometries(norm, false)!;
  for (let i = 0; i < parts.length; i++) {
    if (norm[i] !== parts[i]) norm[i].dispose();
    parts[i].dispose();
  }
  return merged;
}

/* ------------------------------------------------------------------ */
/* bark texture                                                        */
/* ------------------------------------------------------------------ */

/** Warm grey-brown fissured bark with lenticels, lichen and pale oyster flecks. */
export function makeMangroveBarkTexture(): THREE.CanvasTexture {
  const W = 256, H = 512;
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const g = c.getContext("2d")!;
  g.fillStyle = "#4a3a2e";
  g.fillRect(0, 0, W, H);
  // broad tonal drift so the repeat is hard to spot
  for (let i = 0; i < 26; i++) {
    const x = Math.random() * W, y = Math.random() * H, r = 40 + Math.random() * 70;
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    const dark = Math.random() < 0.5;
    gr.addColorStop(0, dark ? "rgba(20,14,10,0.30)" : "rgba(120,98,78,0.22)");
    gr.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = gr;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  // wrapped vertical fissures
  for (let i = 0; i < 300; i++) {
    const x = Math.random() * W;
    const w = 0.8 + Math.random() * 2.6;
    const dark = Math.random() < 0.62;
    g.strokeStyle = dark ? `rgba(18,12,9,${0.28 + Math.random() * 0.4})` : `rgba(150,124,100,${0.10 + Math.random() * 0.2})`;
    g.lineWidth = w;
    for (const ox of [0, -W, W]) {
      g.beginPath();
      g.moveTo(x + ox, 0);
      g.bezierCurveTo(x + ox + (Math.random() - 0.5) * 16, H * 0.33, x + ox + (Math.random() - 0.5) * 16, H * 0.66, x + ox + (Math.random() - 0.5) * 6, H);
      g.stroke();
    }
  }
  // lenticels
  for (let i = 0; i < 260; i++) {
    g.fillStyle = `rgba(176,150,120,${0.18 + Math.random() * 0.25})`;
    g.fillRect(Math.random() * W, Math.random() * H, 3 + Math.random() * 7, 1.4);
  }
  // pale lichen rosettes
  for (let i = 0; i < 46; i++) {
    const x = Math.random() * W, y = Math.random() * H, r = 3 + Math.random() * 8;
    g.fillStyle = `rgba(168,184,150,${0.12 + Math.random() * 0.2})`;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  }
  // damp moss
  for (let i = 0; i < 70; i++) {
    const x = Math.random() * W, y = 80 + Math.random() * 430, r = 7 + Math.random() * 20;
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, "rgba(28,72,40,0.45)");
    gr.addColorStop(1, "rgba(28,72,40,0)");
    g.fillStyle = gr;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 1);
  tex.anisotropy = 4;
  return tex;
}

/* ------------------------------------------------------------------ */
/* knobbly, flared, arc-length-UV branch builder                       */
/* ------------------------------------------------------------------ */

type ColorFn = (p: THREE.Vector3, t: number, ang: number) => RGB;

interface BranchOpts {
  rStart: number;
  rEnd: number;
  segs: number;
  radial: number;
  knob?: number; // radius noise
  flare?: number; // extra radius at the start, decays quickly
  uvLen?: number; // world length per texture repeat
  color: ColorFn;
  seed?: number;
}

function branch(points: THREE.Vector3[], o: BranchOpts): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(points);
  const frames = curve.computeFrenetFrames(o.segs, false);
  const length = curve.getLength();
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], col: number[] = [], idx: number[] = [];
  const P = new THREE.Vector3(), N = new THREE.Vector3(), V = new THREE.Vector3();
  const sd = o.seed ?? 0;
  const uvLen = o.uvLen ?? 2.4;
  for (let i = 0; i <= o.segs; i++) {
    const t = i / o.segs;
    curve.getPointAt(t, P);
    const nv = frames.normals[i], bv = frames.binormals[i];
    const base = lerp(o.rStart, o.rEnd, Math.pow(t, 0.8));
    const flare = 1 + (o.flare ?? 0) * Math.exp(-t * 7);
    for (let j = 0; j <= o.radial; j++) {
      const a = (j / o.radial) * Math.PI * 2;
      const s = Math.sin(a), c = -Math.cos(a);
      N.set(c * nv.x + s * bv.x, c * nv.y + s * bv.y, c * nv.z + s * bv.z).normalize();
      const kn = 1 + (o.knob ?? 0.15) * (fbm3(P.x * 1.7 + sd + Math.cos(a) * 0.9, P.y * 1.7, P.z * 1.7 + Math.sin(a) * 0.9) - 0.5) * 2;
      const ridge = 1 + 0.07 * Math.sin(a * 3 + t * 6 + sd);
      V.copy(P).addScaledVector(N, base * flare * kn * ridge);
      pos.push(V.x, V.y, V.z);
      nor.push(N.x, N.y, N.z);
      uv.push(j / o.radial, (t * length) / uvLen);
      const cl = o.color(V, t, a);
      col.push(cl[0], cl[1], cl[2]);
    }
  }
  for (let i = 0; i < o.segs; i++) {
    for (let j = 0; j < o.radial; j++) {
      const a = (o.radial + 1) * i + j, b = (o.radial + 1) * (i + 1) + j, c = (o.radial + 1) * (i + 1) + j + 1, d = (o.radial + 1) * i + j + 1;
      idx.push(a, b, d, b, c, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  return g;
}

/* ---- colour models ---- */

const ROOT_RED: RGB = [0.30, 0.14, 0.09];
const BARK_GREY: RGB = [0.27, 0.21, 0.16];
const OYSTER: RGB = [0.56, 0.55, 0.49];
const ALGAE: RGB = [0.05, 0.11, 0.07];
const MOSS: RGB = [0.08, 0.26, 0.13];

/** Bark colour: red-brown prop roots → grey trunk, oyster band at the tide line, algae below, moss above. */
function barkColor(redness: number): ColorFn {
  return (p, _t, ang) => {
    const n = fbm3(p.x * 1.5, p.y * 1.1, p.z * 1.5);
    let c = mixC(BARK_GREY, ROOT_RED, redness * (0.55 + n * 0.5));
    c = mulC(c, 0.85 + n * 0.3);
    // moss on upper surfaces
    const up = Math.cos(ang) * 0.5 + 0.5;
    const moss = clamp((n - 0.5) * 3.4, 0, 1) * clamp(1 - Math.abs(p.y - 2.4) / 3.2, 0, 1) * (0.45 + up * 0.55);
    c = mixC(c, MOSS, moss * 0.7);
    // oyster / barnacle band around the high-tide line
    const band = clamp(1 - Math.abs(p.y - 0.18) / 0.55, 0, 1);
    const speck = noise3(p.x * 9, p.y * 9, p.z * 9);
    c = mixC(c, OYSTER, band * clamp((speck - 0.42) * 4.2, 0, 1) * 0.85);
    // dark algae / mud below the waterline
    c = mixC(c, ALGAE, clamp((-0.05 - p.y) / 0.7, 0, 1) * 0.85);
    return c;
  };
}

/* ---- leaves ---- */

interface LeafStyle {
  top: RGB;
  tip: RGB;
  under: RGB;
  young: RGB;
  len: number;
  wid: number;
}

const LEAF_RED: LeafStyle = { top: [0.08, 0.34, 0.14], tip: [0.24, 0.56, 0.20], under: [0.16, 0.34, 0.14], young: [0.50, 0.68, 0.16], len: 1.7, wid: 0.78 };
const LEAF_BLACK: LeafStyle = { top: [0.11, 0.36, 0.17], tip: [0.28, 0.54, 0.24], under: [0.50, 0.58, 0.46], young: [0.55, 0.68, 0.30], len: 1.5, wid: 0.55 };
const LEAF_ORANGE: LeafStyle = { top: [0.07, 0.29, 0.12], tip: [0.28, 0.46, 0.13], under: [0.14, 0.28, 0.12], young: [0.60, 0.48, 0.15], len: 2.1, wid: 0.95 };
const LEAF_ANCIENT: LeafStyle = { top: [0.075, 0.31, 0.15], tip: [0.22, 0.52, 0.22], under: [0.15, 0.32, 0.15], young: [0.45, 0.62, 0.16], len: 1.9, wid: 0.8 };

/** One leathery leaf (two-sided diamond with drooping tip). */
function addLeaf(raw: Raw, base: THREE.Vector3, dir: THREE.Vector3, len: number, wid: number, droop: number, st: LeafStyle, rnd: () => number, shade = 1) {
  const d = dir.clone().normalize();
  const side = new THREE.Vector3().crossVectors(d, v3(0, 1, 0));
  if (side.lengthSq() < 1e-4) side.set(1, 0, 0);
  side.normalize();
  const roll = (rnd() - 0.5) * 0.9;
  const nrm = new THREE.Vector3().crossVectors(side, d).normalize();
  side.addScaledVector(nrm, roll * 0.5).normalize();
  const mid = base.clone().addScaledVector(d, len * 0.46).addScaledVector(nrm, 0.04 * len);
  const L = mid.clone().addScaledVector(side, wid * 0.5);
  const R = mid.clone().addScaledVector(side, -wid * 0.5);
  const T = base.clone().addScaledVector(d, len).add(v3(0, -droop * len, 0));
  const young = rnd() < 0.1;
  const cTop = mulC(young ? st.young : mixC(st.top, st.tip, rnd() * 0.5), shade * (0.85 + rnd() * 0.3));
  const cTip = mulC(young ? st.young : st.tip, shade * (0.9 + rnd() * 0.25));
  const cUnder = mulC(st.under, shade);
  // top face
  raw.tri(base, L, R, mulC(cTop, 0.7), cTop, cTop);
  raw.tri(L, T, R, cTop, cTip, cTop);
  // underside (paler, gives a backlit translucent feel)
  raw.tri(base, R, L, mulC(cUnder, 0.8), cUnder, cUnder);
  raw.tri(L, R, T, cUnder, cUnder, mulC(cUnder, 1.1));
}

/** Ring of leaves around a twig tip, biased outward + up. */
function addRosette(raw: Raw, tip: THREE.Vector3, outward: THREE.Vector3, count: number, st: LeafStyle, rnd: () => number, scale = 1, shade = 1) {
  const ox = outward.clone().setY(0);
  if (ox.lengthSq() < 1e-4) ox.set(1, 0, 0);
  ox.normalize();
  const baseAng = Math.atan2(ox.z, ox.x);
  for (let i = 0; i < count; i++) {
    const a = baseAng + ((i / count) * 2 - 1) * Math.PI * (0.65 + rnd() * 0.35) + (rnd() - 0.5) * 0.4;
    const el = -0.25 + rnd() * 0.95;
    const dir = v3(Math.cos(a) * Math.cos(el), Math.sin(el), Math.sin(a) * Math.cos(el));
    const ln = st.len * scale * (0.75 + rnd() * 0.5);
    addLeaf(raw, tip, dir, ln, st.wid * scale * (0.8 + rnd() * 0.4), 0.14 + rnd() * 0.2, st, rnd, shade * (0.8 + clamp(dir.y + 0.4, 0, 1) * 0.45));
  }
}

/** Dark low-poly core that keeps the crown from looking see-through. */
function addCore(raw: Raw, c: THREE.Vector3, rx: number, ry: number, rz: number, seed: number, col: RGB) {
  const g = new THREE.IcosahedronGeometry(1, 0);
  const p = g.getAttribute("position");
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const f = 0.8 + noise3(x * 2 + seed, y * 2, z * 2 - seed) * 0.4;
    p.setXYZ(i, c.x + x * rx * f, c.y + y * ry * f, c.z + z * rz * f);
  }
  for (let i = 0; i < p.count; i += 3) {
    const a = v3(p.getX(i), p.getY(i), p.getZ(i)), b = v3(p.getX(i + 1), p.getY(i + 1), p.getZ(i + 1)), d = v3(p.getX(i + 2), p.getY(i + 2), p.getZ(i + 2));
    const k = 0.75 + clamp(((a.y + b.y + d.y) / 3 - c.y) / ry, -1, 1) * 0.35;
    // mottled like clumped leaves: random brightness, some yellow-green young growth
    const m = 0.65 + hash3(a.x * 3.1, a.y * 2.7, a.z * 3.7) * 0.8;
    const yg = hash3(b.x * 5.3, b.y * 4.1, b.z * 2.9) > 0.8;
    const cc = mulC(yg ? mixC(col, [0.42, 0.6, 0.16], 0.7) : col, k * m);
    raw.tri(a, b, d, cc, cc, cc);
  }
  g.dispose();
}

/* ---- pinnate fern fronds ---- */

function addFrond(raw: Raw, origin: THREE.Vector3, angle: number, len: number, arch: number, droop: number, pairs: number, pinLen: number, cBase: RGB, cTip: RGB, both: boolean) {
  const ca = Math.cos(angle), sa = Math.sin(angle);
  const side = v3(-sa, 0, ca);
  const pt = (t: number) => v3(origin.x + ca * len * t, origin.y + Math.sin(t * Math.PI * 0.8) * arch + t * t * droop, origin.z + sa * len * t);
  for (let i = 0; i < pairs; i++) {
    const t = 0.08 + (i / pairs) * 0.9;
    const P = pt(t), Pn = pt(Math.min(1, t + 0.06));
    const T = new THREE.Vector3().subVectors(Pn, P).normalize();
    const Lp = pinLen * Math.sin(Math.PI * Math.pow(0.12 + 0.88 * t, 0.85)) * (1 - 0.35 * t);
    const w = Lp * 0.2;
    const colA = mixC(cBase, cTip, t), colB = mixC(cBase, cTip, Math.min(1, t + 0.25));
    for (const s of [-1, 1]) {
      const tip = P.clone().addScaledVector(side, s * Lp).addScaledVector(T, Lp * 0.45).add(v3(0, -Lp * 0.18, 0));
      raw.tri(P, P.clone().addScaledVector(T, w * 2.2), tip, colA, colA, colB, both, 0.9);
    }
  }
  // rachis
  let prev = pt(0);
  for (let i = 1; i <= 2; i++) {
    const q = pt(i / 2);
    raw.rod(prev, q, 0.02 * (1 - i / 4), 0.012, 3, mulC(cBase, 0.8), cBase);
    prev = q;
  }
}

/* ------------------------------------------------------------------ */
/* trees                                                               */
/* ------------------------------------------------------------------ */

export interface MangroveArchetype {
  barkGeo: THREE.BufferGeometry;
  canopyGeo: THREE.BufferGeometry;
}

const KIND_STYLE: LeafStyle[] = [LEAF_RED, LEAF_BLACK, LEAF_ORANGE, LEAF_ANCIENT];
const VINE_COL: RGB = [0.11, 0.23, 0.13];
const PROP_GREEN: RGB = [0.30, 0.46, 0.15];

/** Engine seeds 11.3 / 31.0 / 50.7 / 70.4 map to species 0..3. */
function kindFromSeed(seed: number): number {
  const k = Math.round((seed - 11.3) / 19.7);
  return ((k % 4) + 4) % 4;
}

/**
 * Four mangrove species, same local frame as before (+X faces the river, -X the forest, y = 0 at water):
 *  0 Red mangrove    — tall arching stilt roots, hanging propagules, slim crown
 *  1 Black mangrove  — wide flat crown, silvery leaf undersides, dense pencil roots
 *  2 Orange mangrove — buttressed trunk with knee roots, big glossy leaves
 *  3 Ancient giant   — twin leaders, thick roots, vines and epiphytes everywhere
 * River-facing roots stay within +1.95 m of the trunk axis, so the navigable lane is untouched.
 */
export function makeMangroveArchetype(seed: number, kindIn?: number): MangroveArchetype {
  const kind = kindIn ?? kindFromSeed(seed);
  const rnd = seededRand(seed * 1.3 + kind * 7.1);
  const bark: THREE.BufferGeometry[] = [];
  const rb = new Raw(); // rods: pencil roots, rootlets, twigs, vines
  const rc = new Raw(); // canopy: leaves, cores, propagules, epiphytes
  const st = KIND_STYLE[kind];

  const H = kind === 0 ? 11 + rnd() * 2.5 : kind === 1 ? 9 + rnd() * 2 : kind === 2 ? 9.5 + rnd() * 2.5 : 12 + rnd() * 2;
  const lean = kind === 1 ? 0.8 + rnd() * 0.8 : 1.1 + rnd() * 1.2;
  const leanZ = (rnd() - 0.5) * 1.6;
  const baseSplit = (kind === 0 ? 3.0 : kind === 3 ? 3.2 : 2.5) + rnd() * 0.9;
  const trR = kind === 0 ? 0.31 + rnd() * 0.07 : kind === 1 ? 0.5 + rnd() * 0.08 : kind === 2 ? 0.44 + rnd() * 0.06 : 0.6 + rnd() * 0.1;
  const trunkColor = barkColor(0.12);

  // trunk (the ancient one forks low into twin leaders)
  const trunkPts = [v3(0, baseSplit - 1.0, 0), v3(lean * 0.22, baseSplit + 1.4, leanZ * 0.2), v3(lean * 0.6, H * 0.5, leanZ * 0.6)];
  const leaders: THREE.Vector3[][] = [];
  if (kind === 3) {
    for (const s of [-1, 1]) {
      leaders.push([trunkPts[2].clone(), v3(lean * 0.95, H * 0.74, leanZ * 0.8 + s * 1.3), v3(lean * 1.4, H * 0.93, leanZ + s * 2.0), v3(lean * 1.7, H, leanZ + s * 2.4)]);
    }
    bark.push(branch(trunkPts, { rStart: trR * 1.1, rEnd: trR * 0.95, segs: 7, radial: 7, knob: 0.2, flare: 0.4, color: trunkColor, seed }));
    for (const l of leaders) bark.push(branch(l, { rStart: trR * 0.82, rEnd: trR * 0.3, segs: 7, radial: 6, knob: 0.2, color: trunkColor, seed: seed + 3 }));
  } else {
    const full = [...trunkPts, v3(lean * 1.1, H * 0.85, leanZ * 0.9), v3(lean * 1.4, H, leanZ)];
    leaders.push(full.slice(2));
    bark.push(branch(full, { rStart: trR * (kind === 1 ? 1.2 : kind === 2 ? 1.35 : 1.05), rEnd: trR * 0.36, segs: 8, radial: kind === 0 ? 6 : 7, knob: 0.18, flare: kind === 2 ? 0.7 : 0.35, color: trunkColor, seed }));
  }

  // ---- limbs, twigs and leaf rosettes ----
  const hang: THREE.Vector3[] = [];
  const grow = (origin: THREE.Vector3, ang: number, reach: number, rise: number, rad: number, depth: number) => {
    const tip = v3(origin.x + Math.cos(ang) * reach * 0.85, origin.y + rise, origin.z + Math.sin(ang) * reach);
    const mid = origin.clone().lerp(tip, 0.5);
    mid.y += 0.45 + rnd() * 0.5;
    const pts = [origin, mid, tip];
    bark.push(branch(pts, { rStart: rad, rEnd: rad * 0.3, segs: 5, radial: 4, knob: 0.16, color: trunkColor, seed: ang * 7 }));
    const curve = new THREE.CatmullRomCurve3(pts);
    const out = v3(Math.cos(ang), 0.2, Math.sin(ang));
    if (mid.y > 4.8) hang.push(mid.clone());
    if (depth > 0) {
      for (let k = 0; k < 2; k++) {
        const o2 = curve.getPointAt(0.5 + k * 0.32);
        grow(o2, ang + (k ? 1 : -1) * (0.45 + rnd() * 0.6), reach * 0.66, rise * 0.7 + 0.3, rad * 0.5, depth - 1);
      }
      addRosette(rc, curve.getPointAt(0.72), out, 3, st, rnd, 0.95);
    } else {
      addCore(rc, tip.clone().add(v3(0, 0.15, 0)), 1.2 + rnd() * 0.5, 0.8, 1.2 + rnd() * 0.5, seed + ang, mulC(st.top, 0.8));
      addRosette(rc, tip, out, 6, st, rnd, 1.0);
      for (let k = 0; k < 2; k++) {
        const t2 = tip.clone().add(v3((rnd() - 0.5) * 1.8, 0.2 + rnd() * 0.9, (rnd() - 0.5) * 1.8));
        rb.rod(tip, t2, 0.04, 0.018, 3, [0.2, 0.15, 0.1], [0.14, 0.2, 0.1]);
        addRosette(rc, t2, t2.clone().sub(tip), 3, st, rnd, 0.9);
      }
    }
  };
  const limbN = kind === 1 ? 4 : kind === 3 ? 3 : 3;
  const reachBase = kind === 1 ? 3.6 : kind === 3 ? 3.4 : 2.6;
  for (const lead of leaders) {
    const lc = new THREE.CatmullRomCurve3(lead);
    for (let b = 0; b < limbN; b++) {
      const o = lc.getPointAt(clamp(0.28 + (b / limbN) * 0.62, 0.2, 0.95));
      const ang = (b / limbN) * Math.PI * 1.7 - 0.85 + (rnd() - 0.5) * 0.5;
      grow(o, ang, reachBase + rnd() * 2.0, 1.1 + rnd() * 1.6, trR * 0.5, 1);
    }
    // crown tuft on the leader
    const top = lead[lead.length - 1];
    addCore(rc, top.clone().add(v3(0, 0.2, 0)), 1.8, 1.0, 1.8, seed + 77, mulC(st.top, 0.85));
    addRosette(rc, top, v3(0.3, 0.6, 0), 7, st, rnd, 1.2);
  }

  // hanging Rhizophora propagules ("cigar" seedlings)
  if (kind === 0 || kind === 3) {
    for (let i = 0; i < 9 && hang.length; i++) {
      const h = hang[Math.floor(rnd() * hang.length)].clone().add(v3((rnd() - 0.5) * 1.2, -0.1, (rnd() - 0.5) * 1.2));
      const len = 0.42 + rnd() * 0.22;
      rc.rod(h, h.clone().add(v3(0, -len * 0.25, 0)), 0.03, 0.03, 4, [0.26, 0.2, 0.1], [0.26, 0.2, 0.1]);
      rc.rod(h.clone().add(v3(0, -len * 0.25, 0)), h.clone().add(v3(0, -len, 0)), 0.045, 0.012, 5, PROP_GREEN, mulC(PROP_GREEN, 1.25), true);
    }
  }

  // epiphyte fern tufts on the limbs
  const tufts = kind === 3 ? 2 : 1;
  for (let i = 0; i < tufts && hang.length; i++) {
    const h = hang[Math.floor(rnd() * hang.length)];
    for (let f = 0; f < 3; f++) addFrond(rc, h.clone().add(v3(0, 0.12, 0)), (f / 3) * Math.PI * 2 + rnd(), 0.8 + rnd() * 0.3, 0.3, -0.25, 4, 0.3, [0.05, 0.18, 0.09], [0.16, 0.42, 0.2], true);
  }

  // hanging vines + moss strands (always ending above the 4.4 m camera/mast zone)
  const vines = kind === 3 ? 4 : kind === 1 ? 1 : 2;
  for (let i = 0; i < vines && hang.length; i++) {
    const h = hang[Math.floor(rnd() * hang.length)];
    const len = 2.0 + rnd() * 2.2;
    let prev = h.clone();
    const yEnd = Math.max(4.4, h.y - len);
    for (let s = 1; s <= 3; s++) {
      const t = s / 3;
      const q = v3(h.x + Math.sin(t * 3 + i) * 0.18 * t, lerp(h.y, yEnd, t), h.z + Math.cos(t * 2 + i) * 0.14 * t);
      rb.rod(prev, q, 0.03 * (1 - t * 0.5), 0.022 * (1 - t * 0.5), 3, VINE_COL, mulC(VINE_COL, 1.3));
      if (kind === 3) for (let l = 0; l < 1; l++) addLeaf(rc, q, v3((rnd() - 0.5) * 2, -0.2, (rnd() - 0.5) * 2), 0.28, 0.14, 0.2, st, rnd, 0.9);
      prev = q;
    }
  }

  // ---- stilt roots / knee roots ----
  const rootN = kind === 0 ? 11 : kind === 1 ? 6 : kind === 2 ? 6 : 12;
  const maxAttach = kind === 0 ? 2.2 : kind === 3 ? 2.6 : 1.5;
  for (let r = 0; r < rootN; r++) {
    const ang = (r / rootN) * Math.PI * 2 + (rnd() - 0.5) * 0.5;
    const attachY = baseSplit - 0.5 + rnd() * maxAttach;
    const raw = (kind === 0 ? 1.8 + rnd() * 1.9 : kind === 1 ? 1.4 + rnd() * 1.1 : 1.5 + rnd() * 1.8) * (kind === 3 ? 1.15 : 1);
    const ca = Math.cos(ang), sa = Math.sin(ang);
    const sx = ca > 0 ? Math.min(raw * ca, 1.95) : raw * ca;
    const sz = raw * sa;
    const wob = () => (rnd() - 0.5) * 0.35;
    const p = [
      v3(lean * 0.1 + ca * 0.25, attachY, sa * 0.25),
      v3(sx * 0.4 + wob(), attachY + 0.25 + rnd() * 0.35, sz * 0.4 + wob()),
      v3(sx * 0.8 + wob() * 0.5, 0.55 + rnd() * 0.6, sz * 0.8 + wob() * 0.5),
      v3(sx, -0.5, sz),
      v3(sx * 1.04, -1.8, sz * 1.04),
    ];
    const rr = (0.08 + rnd() * 0.07) * (kind === 3 ? 1.35 : kind === 1 ? 0.9 : 1);
    bark.push(branch(p, { rStart: rr * 1.35, rEnd: rr * 0.5, segs: 6, radial: 4, knob: 0.32, flare: 0.7, uvLen: 2.2, color: barkColor(0.9), seed: r * 3.1 + seed }));
    if (rnd() < 0.58) {
      const cv = new THREE.CatmullRomCurve3(p);
      const f0 = cv.getPointAt(0.32 + rnd() * 0.25);
      const fx = clamp(f0.x + (rnd() - 0.4) * 1.1, -4, 1.95);
      const fz = f0.z + (rnd() - 0.5) * 1.4;
      bark.push(branch([f0, v3((f0.x + fx) * 0.5, f0.y * 0.45, (f0.z + fz) * 0.5), v3(fx, -1.7, fz)], { rStart: rr * 0.7, rEnd: rr * 0.32, segs: 4, radial: 4, knob: 0.3, uvLen: 2.2, color: barkColor(0.9), seed: r + 9 }));
    }
    // fine hanging rootlets
    for (let k = 0; k < 1; k++) {
      const a = cv3(p, 0.45 + rnd() * 0.2);
      rb.rod(a, a.clone().add(v3((rnd() - 0.5) * 0.2, -(0.5 + rnd() * 0.5), (rnd() - 0.5) * 0.2)), 0.014, 0.006, 3, [0.22, 0.14, 0.1], [0.12, 0.1, 0.08]);
    }
  }
  if (kind === 2) {
    // knee roots: loops that break the surface in a ring around the trunk
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2 + rnd() * 0.5;
      const d0 = 0.9 + rnd() * 1.2;
      const x0 = Math.min(Math.cos(a) * d0, 1.9), z0 = Math.sin(a) * d0;
      const dx = Math.cos(a + 0.5) * 0.5, dz = Math.sin(a + 0.5) * 0.5;
      const pk = 0.5 + rnd() * 0.7;
      bark.push(branch([v3(x0, -1, z0), v3(x0 + dx * 0.3, pk * 0.8, z0 + dz * 0.3), v3(x0 + dx * 0.7, pk, z0 + dz * 0.7), v3(x0 + dx, -1, z0 + dz)], { rStart: 0.14, rEnd: 0.09, segs: 5, radial: 4, knob: 0.25, color: barkColor(0.6), seed: k }));
    }
  }
  // pencil roots (pneumatophores)
  const pencils = kind === 1 ? 20 : kind === 2 ? 8 : 9;
  for (let i = 0; i < pencils; i++) {
    const a = rnd() * Math.PI * 2, d = 0.9 + rnd() * (kind === 1 ? 4.2 : 3.2);
    const x = Math.min(Math.cos(a) * d, 2.3), z = Math.sin(a) * d;
    const h = 0.3 + rnd() * (kind === 1 ? 0.95 : 0.6);
    rb.rod(v3(x, -0.5, z), v3(x + (rnd() - 0.5) * 0.06, -0.5 + h + 0.5, z + (rnd() - 0.5) * 0.06), 0.045, 0.017, 4, [0.1, 0.08, 0.06], [0.34, 0.31, 0.17]);
  }

  return { barkGeo: finish([...bark, rb.build()]), canopyGeo: finish([rc.build()]) };
}

function cv3(points: THREE.Vector3[], t: number): THREE.Vector3 {
  return new THREE.CatmullRomCurve3(points).getPointAt(t);
}

/**
 * Tall overarching root/limb bridge over the channel: anchored at x = 0, peaks at y 9.8-12.6 m
 * (clear of the 3.6 m boat and ~6 m camera), with hanging aerial roots, fern gardens and moss curtains.
 */
export function makeMangroveArchGeometry(seed: number): MangroveArchetype {
  const rnd = seededRand(seed);
  const bark: THREE.BufferGeometry[] = [];
  const rb = new Raw();
  const rc = new Raw();
  const st = LEAF_ANCIENT;
  const spanX = 11.5 + rnd() * 3.5;
  const peakY = 9.8 + rnd() * 2.8;
  const zDrift = (rnd() - 0.5) * 3.2;
  const col = barkColor(0.25);
  const main = [v3(0, -1.6, 0), v3(spanX * 0.16, 4.2, zDrift * 0.2), v3(spanX * 0.48, peakY * 0.86, zDrift * 0.55), v3(spanX * 0.85, peakY, zDrift * 0.85), v3(spanX * 1.15, peakY - 0.9, zDrift)];
  bark.push(branch(main, { rStart: 0.4, rEnd: 0.1, segs: 10, radial: 6, knob: 0.22, flare: 1.0, color: col, seed }));
  const brace = [v3(1.1, -1.6, zDrift * 0.25 + 1.2), v3(spanX * 0.24, 3.8, zDrift * 0.35 + 0.5), v3(spanX * 0.55, peakY * 0.88, zDrift * 0.55)];
  bark.push(branch(brace, { rStart: 0.2, rEnd: 0.08, segs: 7, radial: 4, knob: 0.22, color: col, seed: seed + 1 }));
  // second braid root twisting around the first
  const braid = [v3(-0.6, -1.6, -0.9), v3(spanX * 0.1, 3.4, zDrift * 0.15 - 0.7), v3(spanX * 0.38, peakY * 0.72, zDrift * 0.42 - 0.35)];
  bark.push(branch(braid, { rStart: 0.16, rEnd: 0.07, segs: 7, radial: 4, knob: 0.22, color: col, seed: seed + 2 }));

  const curve = new THREE.CatmullRomCurve3(main);
  const hangers: THREE.Vector3[] = [];
  for (let i = 0; i < 6; i++) {
    const t = 0.34 + i * 0.1;
    const pt = curve.getPointAt(t);
    hangers.push(pt);
    addCore(rc, pt.clone().add(v3(0, 0.55, (rnd() - 0.5) * 0.8)), 1.1 + rnd() * 0.5, 0.55, 1.0 + rnd() * 0.4, seed + i, mulC(st.top, 0.55));
    addRosette(rc, pt.clone().add(v3(0, 0.3, 0)), v3(1, 0, (rnd() - 0.5) * 2), 6, st, rnd, 1.05);
    addRosette(rc, pt.clone().add(v3(0, 0.3, 0)), v3(-0.3, 0, (rnd() - 0.5) * 2), 3, st, rnd, 0.95);
  }
  // aerial roots dropping from the arch, stopping above the camera/mast zone
  for (const pt of hangers) {
    if (pt.y < 8.2) continue;
    const n = 1 + Math.floor(rnd() * 3);
    for (let k = 0; k < n; k++) {
      const x = pt.x + (rnd() - 0.5) * 1.1, z = pt.z + (rnd() - 0.5) * 0.8;
      const bottom = Math.max(4.7, pt.y - (2.0 + rnd() * 3.4));
      let prev = v3(x, pt.y - 0.1, z);
      for (let s = 1; s <= 3; s++) {
        const t = s / 3;
        const q = v3(x + Math.sin(t * 3 + k) * 0.15, lerp(pt.y - 0.1, bottom, t), z + Math.cos(t * 2.4 + k) * 0.12);
        rb.rod(prev, q, 0.06 * (1 - t * 0.7), 0.06 * (1 - (t + 0.2) * 0.7), 4, [0.28, 0.15, 0.1], [0.2, 0.14, 0.1]);
        prev = q;
      }
    }
    for (let f = 0; f < 3; f++) addFrond(rc, pt.clone().add(v3(0, 0.15, 0)), rnd() * 6.28, 0.9 + rnd() * 0.4, 0.35, -0.3, 5, 0.34, [0.05, 0.18, 0.09], [0.16, 0.42, 0.2], true);
  }
  return { barkGeo: finish([...bark, rb.build()]), canopyGeo: finish([rc.build()]) };
}

export interface MangroveCorridorParams {
  innerMinX: number;
  innerMaxX: number;
  spacing: number;
  archChance: number;
  scaleMin: number;
  scaleMax: number;
}

/** Distance-driven corridor composition (unchanged from the original so pacing and collisions match). */
export function getMangroveCorridorParams(distMeters: number): MangroveCorridorParams {
  if (distMeters >= 850) return { innerMinX: 18.8, innerMaxX: 24.5, spacing: 5.2, archChance: 0.45, scaleMin: 1.22, scaleMax: 1.56 };
  if (distMeters >= 550) return { innerMinX: 19.6, innerMaxX: 26.2, spacing: 6.0, archChance: 0.24, scaleMin: 1.04, scaleMax: 1.35 };
  if (distMeters >= 250) return { innerMinX: 18.4, innerMaxX: 23.2, spacing: 4.9, archChance: 0.36, scaleMin: 1.0, scaleMax: 1.3 };
  return { innerMinX: 20.5, innerMaxX: 27.0, spacing: 6.4, archChance: 0.16, scaleMin: 0.92, scaleMax: 1.18 };
}

/* ------------------------------------------------------------------ */
/* understorey: ferns, lilies, glow reeds                              */
/* ------------------------------------------------------------------ */

const FERN_BASE: RGB = [0.04, 0.15, 0.08];
const FERN_TIP: RGB = [0.14, 0.40, 0.19];

/** Mangrove fern (Acrostichum): arching pinnate fronds with real leaflets. */
export function makeFernBushGeometry(seed = 1.7): THREE.BufferGeometry {
  const rnd = seededRand(seed);
  const raw = new Raw();
  for (let i = 0; i < 9; i++) {
    const tier = i % 2;
    addFrond(raw, v3(0, 0.04, 0), (i / 9) * Math.PI * 2 + (rnd() - 0.5) * 0.3, (tier ? 1.5 : 1.95) + rnd() * 0.45, tier ? 0.95 + rnd() * 0.3 : 0.6 + rnd() * 0.25, tier ? -0.2 : -0.5, 10, 0.5 + rnd() * 0.12, mulC(FERN_BASE, 0.8 + rnd() * 0.5), mulC(FERN_TIP, 0.85 + rnd() * 0.4), false);
  }
  return finish([raw.build()]);
}

function addPad(raw: Raw, cx: number, cz: number, r: number, rnd: () => number, shade: number, segs = 14) {
  const notch = rnd() * Math.PI * 2;
  const gap = 0.32;
  const rings = [0, 0.38, 0.72, 1];
  const ptAt = (ri: number, k: number) => {
    const a = notch + gap + (k / segs) * (Math.PI * 2 - gap * 2);
    const rr = rings[ri] * r;
    const y = 0.045 + Math.pow(rings[ri], 3) * 0.05 + Math.sin(a * 5 + cx) * 0.006 * rings[ri];
    const x = cx + Math.cos(a) * rr, z = cz + Math.sin(a) * rr;
    const vein = 0.8 + 0.2 * Math.cos((k / segs) * Math.PI * 2 * 7);
    const rim = rings[ri];
    const c: RGB = [lerp(0.06, 0.15, rim) * shade * vein, lerp(0.24, 0.40, rim) * shade * vein, lerp(0.11, 0.19, rim) * shade * vein];
    return { p: v3(x, y, z), c };
  };
  const centre = { p: v3(cx, 0.045, cz), c: mulC([0.09, 0.3, 0.14], shade) as RGB };
  for (let k = 0; k < segs; k++) {
    const a = ptAt(1, k), b = ptAt(1, k + 1);
    raw.tri(centre.p, b.p, a.p, centre.c, b.c, a.c);
    for (let ri = 1; ri < 3; ri++) {
      const p0 = ptAt(ri, k), p1 = ptAt(ri, k + 1), q0 = ptAt(ri + 1, k), q1 = ptAt(ri + 1, k + 1);
      raw.tri(p0.p, p1.p, q0.p, p0.c, p1.c, q0.c);
      raw.tri(p1.p, q1.p, q0.p, p1.c, q1.c, q0.c);
    }
  }
}

function addLotus(raw: Raw, cx: number, cz: number, scale: number, open: number, rnd: () => number) {
  const petals = 12;
  const pink: RGB = [0.82, 0.38, 0.52], white: RGB = [0.95, 0.9, 0.86];
  for (let layer = 0; layer < 2; layer++) {
    for (let i = 0; i < petals / (layer + 1); i++) {
      const a = (i / (petals / (layer + 1))) * Math.PI * 2 + layer * 0.3 + rnd() * 0.1;
      const out = (0.12 + layer * 0.02) * scale, h = (0.26 - layer * 0.07) * scale;
      const tilt = open * (0.9 - layer * 0.35);
      const base = v3(cx, 0.09, cz);
      const dir = v3(Math.cos(a), 0, Math.sin(a));
      const side = v3(-dir.z, 0, dir.x).multiplyScalar(0.06 * scale);
      const mid = base.clone().addScaledVector(dir, out * tilt).add(v3(0, h * 0.55, 0));
      const tip = base.clone().addScaledVector(dir, out * (0.4 + tilt) * 1.4).add(v3(0, h * (1.1 - tilt * 0.35), 0));
      raw.tri(base, mid.clone().add(side), mid.clone().sub(side), white, mixC(white, pink, 0.4), mixC(white, pink, 0.4), true);
      raw.tri(mid.clone().add(side), tip, mid.clone().sub(side), mixC(white, pink, 0.4), pink, mixC(white, pink, 0.4), true);
    }
  }
  raw.tri(v3(cx - 0.05 * scale, 0.12, cz), v3(cx + 0.05 * scale, 0.12, cz), v3(cx, 0.12, cz + 0.07 * scale), [0.95, 0.75, 0.2], [0.95, 0.75, 0.2], [0.95, 0.75, 0.2], true);
}

/** Cluster of veined pads, a lotus in bloom and a bud. */
export function makeWaterLilyGeometry(seed = 4.2): THREE.BufferGeometry {
  const rnd = seededRand(seed);
  const raw = new Raw();
  for (let i = 0; i < 5; i++) addPad(raw, (rnd() - 0.5) * 1.15, (rnd() - 0.5) * 1.15, 0.34 + rnd() * 0.28, rnd, 0.78 + rnd() * 0.35);
  addLotus(raw, 0.12, 0.05, 1.0, 0.9, rnd);
  addLotus(raw, -0.35, -0.3, 0.55, 0.15, rnd);
  return finish([raw.build()]);
}

/** Slow-zone lily mat: many pads, lotus blooms, duckweed and drifting leaf litter. */
export function makeLilyMatGeometry(seed = 41.7): THREE.BufferGeometry {
  const rnd = seededRand(seed);
  const raw = new Raw();
  for (let i = 0; i < 26; i++) {
    const a = (i / 26) * Math.PI * 2 + (rnd() - 0.5) * 0.4;
    const d = Math.pow(rnd(), 0.65) * 2.85;
    addPad(raw, Math.cos(a) * d, Math.sin(a) * d, 0.4 + rnd() * 0.36, rnd, 0.72 + rnd() * 0.4, 12);
  }
  for (let i = 0; i < 4; i++) {
    const a = rnd() * Math.PI * 2, d = rnd() * 2.2;
    addLotus(raw, Math.cos(a) * d, Math.sin(a) * d, 0.7 + rnd() * 0.4, rnd(), rnd);
  }
  for (let i = 0; i < 90; i++) {
    const a = rnd() * Math.PI * 2, d = Math.sqrt(rnd()) * 3.1;
    const x = Math.cos(a) * d, z = Math.sin(a) * d, s = 0.05 + rnd() * 0.06, g = 0.5 + rnd() * 0.5;
    raw.tri(v3(x, 0.035, z), v3(x + s, 0.035, z + s * 0.4), v3(x + s * 0.3, 0.035, z + s), [0.1 * g, 0.5 * g, 0.12 * g], [0.14 * g, 0.6 * g, 0.16 * g], [0.1 * g, 0.5 * g, 0.12 * g], true);
  }
  return finish([raw.build()]);
}

function addBlade(raw: Raw, ang: number, len: number, wid: number, arch: number, droop: number, c0: RGB, c1: RGB) {
  const ca = Math.cos(ang), sa = Math.sin(ang), px = -sa, pz = ca;
  const segs = 5;
  let pl: THREE.Vector3 | null = null, pr: THREE.Vector3 | null = null, pc: RGB = c0;
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const r = t * len, y = Math.sin(t * Math.PI * 0.85) * arch + t * t * droop;
    const w = Math.sin(Math.pow(t, 0.7) * Math.PI) * wid * 0.5 + (i === 0 ? 0.02 : 0);
    const l = v3(ca * r - px * w, y, sa * r - pz * w), rr = v3(ca * r + px * w, y, sa * r + pz * w);
    const c = mixC(c0, c1, t);
    if (pl && pr) {
      raw.tri(pl, pr, l, pc, pc, c);
      raw.tri(pr, rr, l, pc, c, c);
    }
    pl = l; pr = rr; pc = c;
  }
}

/** Luminous reeds with glowing seed pods and a bracket fungus (emissive #43E6C1 material suits it). */
export function makeBioPlantGeometry(seed = 9.1): THREE.BufferGeometry {
  const rnd = seededRand(seed);
  const raw = new Raw();
  const tip: RGB = [0.26, 0.9, 0.76];
  for (let i = 0; i < 9; i++) addBlade(raw, (i / 9) * Math.PI * 2 + (rnd() - 0.5) * 0.3, 0.9 + rnd() * 0.6, 0.18 + rnd() * 0.08, 0.6 + rnd() * 0.45, -0.18, [0.04, 0.2, 0.18], tip);
  for (let i = 0; i < 4; i++) {
    const a = rnd() * Math.PI * 2, h = 0.8 + rnd() * 0.5, r = 0.12 + rnd() * 0.18;
    const top = v3(Math.cos(a) * r, h, Math.sin(a) * r);
    raw.rod(v3(Math.cos(a) * r * 0.2, 0.0, Math.sin(a) * r * 0.2), top, 0.014, 0.008, 3, [0.05, 0.28, 0.24], [0.2, 0.7, 0.6]);
    for (let k = 0; k < 6; k++) {
      const b = (k / 6) * Math.PI * 2;
      raw.tri(top.clone().add(v3(0, 0.07, 0)), top.clone().add(v3(Math.cos(b) * 0.05, 0, Math.sin(b) * 0.05)), top.clone().add(v3(Math.cos(b + 1) * 0.05, 0, Math.sin(b + 1) * 0.05)), [0.9, 1, 0.95], tip, tip, true);
    }
  }
  const fc = v3(0.25, 0.12, -0.2);
  for (let k = 0; k < 9; k++) {
    const a = (k / 9) * Math.PI;
    const b = ((k + 1) / 9) * Math.PI;
    raw.tri(fc, fc.clone().add(v3(Math.cos(a) * 0.2, -0.02, Math.sin(a) * 0.14)), fc.clone().add(v3(Math.cos(b) * 0.2, -0.02, Math.sin(b) * 0.14)), [0.5, 0.95, 0.85], [0.18, 0.6, 0.55], [0.18, 0.6, 0.55], true);
  }
  return finish([raw.build()]);
}

/* ------------------------------------------------------------------ */
/* hazards                                                             */
/* ------------------------------------------------------------------ */

function bracketFungus(raw: Raw, at: THREE.Vector3, r: number, rnd: () => number) {
  const a0 = rnd() * 6;
  for (let k = 0; k < 7; k++) {
    const a = a0 + (k / 7) * Math.PI;
    const b = a0 + ((k + 1) / 7) * Math.PI;
    const tipA = at.clone().add(v3(Math.cos(a) * r, -0.04, Math.sin(a) * r));
    const tipB = at.clone().add(v3(Math.cos(b) * r, -0.04, Math.sin(b) * r));
    raw.tri(at, tipA, tipB, [0.62, 0.55, 0.42], [0.36, 0.28, 0.2], [0.36, 0.28, 0.2], true);
  }
}

/** Exposed root snag: flared mossy stump with barnacled knees and shelf fungi. */
export function makeRootSnagGeometry(seed = 15.7): THREE.BufferGeometry {
  const rnd = seededRand(seed);
  const parts: THREE.BufferGeometry[] = [];
  const raw = new Raw();
  const col = barkColor(0.35);
  const topCol: ColorFn = (p, t, a) => {
    const base = col(p, t, a);
    const top = clamp((p.y - 0.4) / 1.1, 0, 1);
    return mixC(base, MOSS, top * 0.55);
  };
  parts.push(branch([v3(0, -1.2, 0), v3((rnd() - 0.5) * 0.3, 0.4, (rnd() - 0.5) * 0.3), v3((rnd() - 0.5) * 0.5, 1.35 + rnd() * 0.45, (rnd() - 0.5) * 0.4)], { rStart: 0.46, rEnd: 0.13, segs: 7, radial: 8, knob: 0.3, flare: 1.0, color: topCol, seed }));
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + rnd() * 0.5, rad = 0.75 + rnd() * 0.5, pk = 0.7 + rnd() * 0.7;
    parts.push(branch([v3(Math.cos(a) * 0.15, 0.2, Math.sin(a) * 0.15), v3(Math.cos(a) * rad * 0.55, pk, Math.sin(a) * rad * 0.55), v3(Math.cos(a) * rad, -1.0, Math.sin(a) * rad)], { rStart: 0.16, rEnd: 0.09, segs: 7, radial: 5, knob: 0.3, color: col, seed: i }));
  }
  bracketFungus(raw, v3(0.38, 0.7, 0.05), 0.24, rnd);
  bracketFungus(raw, v3(-0.3, 1.0, 0.2), 0.18, rnd);
  for (let k = 0; k < 6; k++) {
    const a = rnd() * 6.28, h = 0.3 + rnd() * 0.3;
    raw.rod(v3(Math.cos(a) * 0.8, -0.4, Math.sin(a) * 0.8), v3(Math.cos(a) * 0.8, h, Math.sin(a) * 0.8), 0.04, 0.015, 4, [0.1, 0.08, 0.06], [0.34, 0.3, 0.17]);
  }
  parts.push(raw.build());
  return finish(parts, false);
}

/** Floating tangle of roots, leaf litter and duckweed. */
export function makeTangledHazardGeometry(seed = 21.3): THREE.BufferGeometry {
  const rnd = seededRand(seed);
  const parts: THREE.BufferGeometry[] = [];
  const raw = new Raw();
  const col: ColorFn = (p, t, a) => mixC(barkColor(0.6)(p, t, a), [0.2, 0.18, 0.12], 0.3);
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2 + rnd() * 0.4, r = 0.5 + rnd() * 0.4;
    parts.push(branch([v3(Math.cos(a) * r, -0.5, Math.sin(a) * r), v3(Math.cos(a + 0.7) * r * 0.6, 0.3 + rnd() * 0.45, Math.sin(a + 0.7) * r * 0.6), v3(Math.cos(a + 1.5) * r * 0.2, 0.15 + rnd() * 0.3, Math.sin(a + 1.5) * r * 0.2), v3(-Math.cos(a) * r * 0.85, -0.4, -Math.sin(a) * r * 0.85)], { rStart: 0.13, rEnd: 0.06, segs: 7, radial: 5, knob: 0.4, color: col, seed: i }));
  }
  for (let i = 0; i < 16; i++) {
    const a = rnd() * 6.28, d = rnd() * 1.1;
    const x = Math.cos(a) * d, z = Math.sin(a) * d, s = 0.15 + rnd() * 0.18;
    const g = 0.6 + rnd() * 0.5;
    raw.tri(v3(x, 0.06, z), v3(x + s, 0.06, z + s * 0.5), v3(x + s * 0.2, 0.08, z + s), [0.22 * g, 0.16 * g, 0.08 * g], [0.3 * g, 0.2 * g, 0.1 * g], [0.2 * g, 0.15 * g, 0.08 * g], true);
  }
  parts.push(raw.build());
  return finish(parts, false);
}

/** Fallen giant: flared root plate with mud clods, mossy trunk, snapped limbs, shelf fungi and ferns. Same 18.5 m reach as before. */
export function makeFallenTrunkGeometry(seed = 31.1): THREE.BufferGeometry {
  const rnd = seededRand(seed);
  const parts: THREE.BufferGeometry[] = [];
  const raw = new Raw();
  const pts = [v3(0, 1.35, 0), v3(4.8, 0.95, (rnd() - 0.5) * 0.7), v3(10.2, 0.52, (rnd() - 0.5) * 0.9), v3(15.2, 0.18, (rnd() - 0.5) * 0.6), v3(18.5, -0.35, 0)];
  const base = barkColor(0.15);
  const col: ColorFn = (p, t, a) => mixC(base(p, t, a), MOSS, clamp(Math.cos(a) * 0.5 + 0.5, 0, 1) * 0.45 * clamp((p.y + 0.1) / 0.8, 0, 1));
  parts.push(branch(pts, { rStart: 0.74, rEnd: 0.22, segs: 16, radial: 9, knob: 0.22, flare: 1.1, color: col, seed }));
  const curve = new THREE.CatmullRomCurve3(pts);
  for (let i = 0; i < 3; i++) {
    const b = curve.getPointAt(0.28 + i * 0.24);
    const dz = (i % 2 ? 1 : -1) * (1.1 + rnd() * 0.6);
    const tip = b.clone().add(v3(0.7, 0.75 + rnd() * 0.45, dz));
    parts.push(branch([b, b.clone().lerp(tip, 0.5).add(v3(0, 0.12, 0)), tip], { rStart: 0.2, rEnd: 0.06, segs: 5, radial: 5, knob: 0.3, color: col, seed: i * 5 }));
  }
  // upturned root plate with radial roots and clods
  for (let k = 0; k < 9; k++) {
    const a = (k / 9) * Math.PI * 2 + rnd() * 0.3;
    parts.push(branch([v3(-0.1, 1.2, 0), v3(-0.5, 1.2 + Math.sin(a) * 0.9, Math.cos(a) * 1.0), v3(-0.9, 1.2 + Math.sin(a) * 1.7, Math.cos(a) * 1.9)], { rStart: 0.16, rEnd: 0.05, segs: 5, radial: 5, knob: 0.4, color: barkColor(0.8), seed: k }));
  }
  for (let k = 0; k < 8; k++) {
    const a = rnd() * 6.28, d = 0.4 + rnd() * 1.4;
    const cx = -0.55, cy = 1.2 + Math.sin(a) * d * 0.8, cz = Math.cos(a) * d;
    const r = 0.14 + rnd() * 0.14, g = new THREE.IcosahedronGeometry(r, 0);
    g.translate(cx, cy, cz);
    const n = g.getAttribute("position").count;
    const cc = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { cc[i * 3] = 0.14; cc[i * 3 + 1] = 0.1; cc[i * 3 + 2] = 0.07; }
    g.setAttribute("color", new THREE.BufferAttribute(cc, 3));
    parts.push(g);
  }
  for (let i = 0; i < 4; i++) bracketFungus(raw, curve.getPointAt(0.18 + i * 0.2).add(v3(0, 0.62 - i * 0.07, 0.2)), 0.2 + rnd() * 0.15, rnd);
  for (let i = 0; i < 3; i++) {
    const p = curve.getPointAt(0.2 + i * 0.26).add(v3(0, 0.5, 0));
    for (let f = 0; f < 5; f++) addFrond(raw, p, (f / 5) * Math.PI * 2 + rnd(), 0.8 + rnd() * 0.3, 0.35, -0.2, 6, 0.32, [0.05, 0.17, 0.09], [0.16, 0.42, 0.2], true);
  }
  parts.push(raw.build());
  return finish(parts, false);
}

/* ------------------------------------------------------------------ */
/* mud islet + shoreline bank                                          */
/* ------------------------------------------------------------------ */

const MUD_WET: RGB = [0.11, 0.085, 0.065];
const MUD_DRY: RGB = [0.24, 0.19, 0.14];

function addSeedling(raw: Raw, x: number, y: number, z: number, rnd: () => number, s = 1) {
  const top = v3(x, y + 0.5 * s, z);
  raw.rod(v3(x, y, z), top, 0.025 * s, 0.015 * s, 4, [0.26, 0.2, 0.1], PROP_GREEN);
  for (let i = 0; i < 5; i++) addLeaf(raw, top, v3(Math.cos(i * 1.26 + rnd()), 0.3 + rnd() * 0.5, Math.sin(i * 1.26 + rnd())), 0.42 * s, 0.2 * s, 0.2, LEAF_RED, rnd, 1);
}

function addHole(raw: Raw, x: number, y: number, z: number, r: number) {
  const c = v3(x, y + 0.01, z);
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2, b = ((k + 1) / 6) * Math.PI * 2;
    raw.tri(c, v3(x + Math.cos(b) * r, y + 0.012, z + Math.sin(b) * r), v3(x + Math.cos(a) * r, y + 0.012, z + Math.sin(a) * r), [0.02, 0.015, 0.012], [0.07, 0.055, 0.04], [0.07, 0.055, 0.04], true);
  }
}

/** Narrow mossy mud islet splitting the canal (same 2.75 x 7.4 m footprint as before). */
export function makeMudbankIsletGeometry(seed = 63.9): THREE.BufferGeometry {
  const rnd = seededRand(seed);
  const parts: THREE.BufferGeometry[] = [];
  const raw = new Raw();
  const NX = 14, NZ = 32, HX = 3.1, HZ = 8.1;
  const hAt = (x: number, z: number) => {
    const e = 1 - (x / HX) ** 2 - (z / HZ) ** 2;
    const base = e > 0 ? Math.pow(e, 0.55) * 0.78 : 0;
    return -0.35 + base + fbm3(x * 0.9 + seed, 0, z * 0.9) * 0.22 * clamp(e * 3, 0, 1);
  };
  const grid: THREE.Vector3[] = [];
  for (let j = 0; j <= NZ; j++) for (let i = 0; i <= NX; i++) {
    const x = lerp(-HX, HX, i / NX), z = lerp(-HZ, HZ, j / NZ);
    grid.push(v3(x, hAt(x, z), z));
  }
  const colAt = (p: THREE.Vector3): RGB => {
    const n = fbm3(p.x * 2, p.y, p.z * 2);
    const moss = clamp((p.y - 0.05) / 0.55, 0, 1);
    return mixC(mixC(MUD_WET, MUD_DRY, clamp((p.y + 0.3) / 0.6, 0, 1) * (0.7 + n * 0.6)), MOSS, moss * (0.55 + n * 0.5));
  };
  const nrm = (i: number, j: number) => {
    const g = (a: number, b: number) => grid[clamp(b, 0, NZ) * (NX + 1) + clamp(a, 0, NX)];
    const dx = new THREE.Vector3().subVectors(g(i + 1, j), g(i - 1, j)), dz = new THREE.Vector3().subVectors(g(i, j + 1), g(i, j - 1));
    return new THREE.Vector3().crossVectors(dz, dx).normalize();
  };
  for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) {
    const a = j * (NX + 1) + i, b = a + 1, c = a + NX + 1, d = c + 1;
    const ids: Array<[number, number, number]> = [[a, c, b], [b, c, d]];
    for (const [p, q, r] of ids) {
      const ij = (k: number) => [k % (NX + 1), Math.floor(k / (NX + 1))];
      const [pi, pj] = ij(p), [qi, qj] = ij(q), [ri, rj] = ij(r);
      raw.triN(grid[p], grid[q], grid[r], nrm(pi, pj), nrm(qi, qj), nrm(ri, rj), colAt(grid[p]), colAt(grid[q]), colAt(grid[r]));
    }
  }
  parts.push(raw.build());

  const tree = makeMangroveArchetype(seed + 7.1, 1);
  for (const g of [tree.barkGeo, tree.canopyGeo]) {
    const n = g.index ? g.toNonIndexed() : g;
    n.scale(0.55, 0.72, 0.55);
    n.translate(-0.4, 0.15, 0);
    parts.push(n);
  }
  const r2 = new Raw();
  for (let i = 0; i < 26; i++) {
    const x = (rnd() - 0.5) * 4.4, z = (rnd() - 0.5) * 13;
    const y = hAt(x, z);
    if (y < -0.05) continue;
    r2.rod(v3(x, y - 0.1, z), v3(x, y + 0.2 + rnd() * 0.3, z), 0.035, 0.013, 4, [0.1, 0.08, 0.06], [0.34, 0.3, 0.17]);
  }
  for (const [x, z] of [[-1.1, 3.8], [1.0, -3.5], [0.4, 4.6], [-0.7, -5.4]]) {
    for (let f = 0; f < 8; f++) addFrond(r2, v3(x, 0.3, z), (f / 8) * Math.PI * 2 + rnd() * 0.3, 1.4 + rnd() * 0.5, 0.6, -0.3, 9, 0.46, mulC(FERN_BASE, 1 + rnd() * 0.4), mulC(FERN_TIP, 0.9 + rnd() * 0.4), true);
  }
  for (let i = 0; i < 3; i++) addSeedling(r2, (rnd() - 0.5) * 3, 0.3, (rnd() - 0.5) * 10, rnd, 1);
  for (let i = 0; i < 10; i++) {
    const x = (rnd() - 0.5) * 4, z = (rnd() - 0.5) * 12;
    if (hAt(x, z) > 0.0) addHole(r2, x, hAt(x, z), z, 0.08 + rnd() * 0.08);
  }
  parts.push(r2.build());
  return finish(parts, false);
}

/**
 * NEW — shoreline mud bank. Local frame: x = 0 at the waterline, +x inland, centred on z,
 * default 48 m long. Place at |x| ~ 16.6 facing the channel (mirror with scale.x = -1).
 * Gives the trees something to stand on: wet gleaming mud, tidal creeks, pencil roots,
 * seedlings, crab holes, shells and driftwood. ~5k triangles, vertex colours only.
 */
export function makeMangroveBankGeometry(seed = 7.7, length = 48): THREE.BufferGeometry {
  const rnd = seededRand(seed);
  const raw = new Raw();
  const X0 = -2.5, X1 = 22, NX = 22, NZ = Math.round(length);
  const creeks = [rnd() * length - length / 2, rnd() * length - length / 2, rnd() * length - length / 2];
  const hAt = (x: number, z: number) => {
    let h = lerp(-1.2, 0.36, clamp((x + 0.5) / 5.5, 0, 1) ** 0.8) + (fbm3(x * 0.35 + seed, 0, z * 0.35) - 0.5) * 0.5;
    for (const c of creeks) h -= Math.exp(-(((z - c) / (1.1 + 0.2 * Math.sin(x * 0.4))) ** 2)) * 0.55 * clamp((x - 0.5) / 3, 0, 1) * clamp((16 - x) / 8, 0, 1);
    return h;
  };
  const colAt = (x: number, y: number, z: number): RGB => {
    const n = fbm3(x * 0.8, 0, z * 0.8), m = noise3(x * 2.4, 3, z * 2.4);
    let c = mixC(MUD_WET, MUD_DRY, clamp((y + 0.4) / 0.9, 0, 1) * (0.6 + n * 0.7));
    c = mixC(c, [0.12, 0.24, 0.11], clamp((n - 0.5) * 3, 0, 1) * 0.6 * clamp((y + 0.2) / 0.4, 0, 1));
    c = mixC(c, [0.2, 0.13, 0.07], clamp((m - 0.6) * 4, 0, 1) * 0.6); // leaf litter
    c = mixC(c, MOSS, clamp((x - 8) / 8, 0, 1) * 0.55);
    return c;
  };
  // Precompute grid heights & normals once (avoids 16× redundant fbm3 evaluations per quad)
  const pts: THREE.Vector3[] = new Array((NX + 1) * (NZ + 1));
  const nors: THREE.Vector3[] = new Array((NX + 1) * (NZ + 1));
  const cols: RGB[] = new Array((NX + 1) * (NZ + 1));
  const idxG = (i: number, j: number) => j * (NX + 1) + i;
  for (let j = 0; j <= NZ; j++) {
    const z = lerp(-length / 2, length / 2, j / NZ);
    for (let i = 0; i <= NX; i++) {
      const x = lerp(X0, X1, i / NX);
      const y = hAt(x, z);
      pts[idxG(i, j)] = v3(x, y, z);
      cols[idxG(i, j)] = colAt(x, y, z);
    }
  }
  for (let j = 0; j <= NZ; j++) {
    for (let i = 0; i <= NX; i++) {
      const a = pts[idxG(Math.min(NX, i + 1), j)];
      const b = pts[idxG(Math.max(0, i - 1), j)];
      const c = pts[idxG(i, Math.min(NZ, j + 1))];
      const d = pts[idxG(i, Math.max(0, j - 1))];
      nors[idxG(i, j)] = new THREE.Vector3()
        .crossVectors(new THREE.Vector3().subVectors(c, d), new THREE.Vector3().subVectors(a, b))
        .normalize();
    }
  }
  for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) {
    const i0 = idxG(i, j), i1 = idxG(i, j + 1), i2 = idxG(i + 1, j), i3 = idxG(i + 1, j + 1);
    raw.triN(pts[i0], pts[i1], pts[i2], nors[i0], nors[i1], nors[i2], cols[i0], cols[i1], cols[i2]);
    raw.triN(pts[i2], pts[i1], pts[i3], nors[i2], nors[i1], nors[i3], cols[i2], cols[i1], cols[i3]);
  }
  // pencil roots, thicker near the water
  for (let i = 0; i < 180; i++) {
    const x = Math.pow(rnd(), 1.5) * 14 + 0.2, z = (rnd() - 0.5) * length;
    const y = hAt(x, z);
    if (y < -0.35) continue;
    const h = 0.25 + rnd() * 0.7;
    raw.rod(v3(x, y - 0.12, z), v3(x + (rnd() - 0.5) * 0.08, y + h, z + (rnd() - 0.5) * 0.08), 0.05, 0.016, 4, [0.1, 0.08, 0.06], [0.36, 0.32, 0.18]);
  }
  for (let i = 0; i < 18; i++) {
    const x = 1.5 + rnd() * 10, z = (rnd() - 0.5) * length;
    addSeedling(raw, x, hAt(x, z) - 0.05, z, rnd, 0.9 + rnd() * 0.5);
  }
  for (let i = 0; i < 34; i++) {
    const x = 0.8 + rnd() * 8, z = (rnd() - 0.5) * length;
    const y = hAt(x, z);
    if (y > -0.2) addHole(raw, x, y, z, 0.06 + rnd() * 0.09);
  }
  for (let i = 0; i < 24; i++) {
    const x = 0.4 + rnd() * 5, z = (rnd() - 0.5) * length;
    const y = hAt(x, z);
    const b = v3(x, y, z);
    raw.rod(b, b.clone().add(v3(0, 0.1 + rnd() * 0.06, 0)), 0.07 + rnd() * 0.05, 0.01, 5, [0.62, 0.6, 0.52], [0.8, 0.78, 0.7]);
  }
  for (let i = 0; i < 3; i++) {
    const x = 1 + rnd() * 5, z = (rnd() - 0.5) * (length - 6);
    const y = hAt(x, z) + 0.12, a = rnd() * 3;
    raw.rod(v3(x, y, z), v3(x + Math.cos(a) * 3.2, y + 0.1, z + Math.sin(a) * 3.2), 0.16, 0.12, 6, [0.3, 0.26, 0.2], [0.34, 0.3, 0.24], true);
  }
  // low arching surface roots linking trees
  const parts: THREE.BufferGeometry[] = [raw.build()];
  for (let i = 0; i < 12; i++) {
    const x = 3 + rnd() * 9, z = (rnd() - 0.5) * length;
    const a = rnd() * Math.PI, L = 1.4 + rnd() * 2.2;
    const x1 = x + Math.cos(a) * L, z1 = z + Math.sin(a) * L;
    parts.push(branch([v3(x, hAt(x, z) - 0.3, z), v3((x + x1) / 2, hAt(x, z) + 0.35 + rnd() * 0.3, (z + z1) / 2), v3(x1, hAt(x1, z1) - 0.3, z1)], { rStart: 0.13, rEnd: 0.08, segs: 6, radial: 5, knob: 0.35, color: barkColor(0.85), seed: i }));
  }
  return finish(parts, false);
}

/* ------------------------------------------------------------------ */
/* gator                                                               */
/* ------------------------------------------------------------------ */

export interface RiverGatorRig {
  group: THREE.Group;
  tailPivot: THREE.Group;
  eyeMat: THREE.MeshStandardMaterial;
}

interface LoftSt { x: number; w: number; h: number; yc: number }

/** Loft along X with a flat belly; vertex colours give dark olive back, banding and a pale underside. */
function loftX(st: LoftSt[], seg: number, band = true): THREE.BufferGeometry {
  const pos: number[] = [], col: number[] = [], idx: number[] = [];
  const ring = seg + 1;
  for (const s of st) {
    for (let j = 0; j <= seg; j++) {
      const a = (j / seg) * Math.PI * 2;
      const sn = Math.sin(a), cs = Math.cos(a);
      const y = s.yc + s.h * (sn < 0 ? sn * 0.55 : sn);
      pos.push(s.x, y, s.w * cs * (1 - 0.15 * Math.max(0, sn)));
      const belly = clamp((-sn + 0.1) * 1.4, 0, 1);
      const stripe = band ? (Math.sin(s.x * 9) > 0.55 ? 0.7 : 1) : 1;
      const back: RGB = mulC([0.06, 0.11, 0.06], stripe * (0.85 + 0.3 * hash3(s.x * 4, j, 1)));
      const c = mixC(back, [0.34, 0.34, 0.2], belly);
      col.push(c[0], c[1], c[2]);
    }
  }
  for (let i = 0; i < st.length - 1; i++) for (let j = 0; j < seg; j++) {
    const a = i * ring + j, b = a + 1, c = a + ring, d = c + 1;
    idx.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  // ensure outward normals (loft winding depends on direction)
  const n = g.getAttribute("normal"), p = g.getAttribute("position");
  let d = 0;
  for (let i = 0; i < p.count; i++) d += n.getZ(i) * p.getZ(i);
  if (d < 0) {
    const ix = g.index!;
    for (let i = 0; i < ix.count; i += 3) { const t = ix.getX(i + 1); ix.setX(i + 1, ix.getX(i + 2)); ix.setX(i + 2, t); }
    g.computeVertexNormals();
  }
  return g.toNonIndexed();
}

/** Crocodilian: sculpted body, armoured scutes, brow ridges, teeth, legs and a laterally flattened tail on the animated pivot. */
export function makeGatorGroup(): RiverGatorRig {
  const group = new THREE.Group();
  const hideMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.1 });
  const body: LoftSt[] = [
    { x: -1.1, w: 0.26, h: 0.14, yc: 0.02 },
    { x: -0.6, w: 0.42, h: 0.2, yc: 0.04 },
    { x: 0.1, w: 0.44, h: 0.21, yc: 0.05 },
    { x: 0.7, w: 0.36, h: 0.17, yc: 0.05 },
  ];
  const head: LoftSt[] = [
    { x: 0.65, w: 0.36, h: 0.17, yc: 0.05 },
    { x: 1.0, w: 0.3, h: 0.12, yc: 0.04 },
    { x: 1.5, w: 0.2, h: 0.085, yc: 0.035 },
    { x: 2.2, w: 0.17, h: 0.07, yc: 0.03 },
    { x: 2.58, w: 0.15, h: 0.06, yc: 0.03 },
  ];
  const raw = new Raw();
  const scute: RGB = [0.1, 0.16, 0.09];
  for (let i = 0; i < 12; i++) {
    const x = -0.95 + i * 0.17;
    for (const z of [-0.07, 0.07]) {
      const b = v3(x, 0.19 + 0.02 * Math.sin(i), z);
      raw.rod(b, b.clone().add(v3(-0.03, 0.09, 0)), 0.045, 0.004, 4, scute, [0.2, 0.26, 0.14]);
    }
  }
  for (const z of [-1, 1]) {
    for (let t = 0; t < 8; t++) {
      const x = 1.0 + t * 0.2;
      const b = v3(x, 0.0, z * (0.27 - t * 0.016));
      raw.rod(b, b.clone().add(v3(0.015, -0.1, z * 0.005)), 0.012, 0.002, 3, [0.92, 0.9, 0.8], [0.85, 0.83, 0.72]);
    }
    // brow ridge + nostril bump + legs
    raw.rod(v3(1.25, 0.13, z * 0.15), v3(1.45, 0.14, z * 0.14), 0.045, 0.03, 4, [0.1, 0.16, 0.08], [0.14, 0.2, 0.1]);
    raw.rod(v3(0.35, -0.04, z * 0.36), v3(0.52, -0.2, z * 0.62), 0.06, 0.035, 4, [0.07, 0.12, 0.06], [0.1, 0.15, 0.08]);
    raw.rod(v3(-0.55, -0.04, z * 0.36), v3(-0.72, -0.2, z * 0.62), 0.06, 0.035, 4, [0.07, 0.12, 0.06], [0.1, 0.15, 0.08]);
  }
  raw.rod(v3(2.5, 0.07, 0), v3(2.6, 0.1, 0), 0.05, 0.03, 5, [0.12, 0.18, 0.1], [0.16, 0.22, 0.12]);
  group.add(new THREE.Mesh(finish([loftX(body, 10), loftX(head, 10, false), raw.build()], false), hideMat));

  const eyeMat = new THREE.MeshStandardMaterial({ color: 0xffc04d, emissive: new THREE.Color(1.0, 0.52, 0.12), emissiveIntensity: 3.6, roughness: 0.2, fog: false });
  const eyeGeo = new THREE.SphereGeometry(0.06, 8, 8);
  for (const side of [-1, 1]) {
    const eye = new THREE.Mesh(eyeGeo, eyeMat);
    eye.position.set(1.38, 0.2, side * 0.15);
    eye.scale.set(1, 0.9, 1.3);
    group.add(eye);
  }
  const tailPivot = new THREE.Group();
  tailPivot.position.set(-1.05, 0.03, 0);
  const tail: LoftSt[] = [
    { x: 0, w: 0.26, h: 0.14, yc: 0 },
    { x: -0.7, w: 0.2, h: 0.15, yc: -0.01 },
    { x: -1.4, w: 0.13, h: 0.13, yc: -0.01 },
    { x: -2.1, w: 0.075, h: 0.1, yc: 0 },
    { x: -2.8, w: 0.03, h: 0.05, yc: 0 },
  ];
  const tr = new Raw();
  for (let i = 0; i < 9; i++) {
    const x = -0.1 - i * 0.28;
    const b = v3(x, 0.14 * (1 - i / 11), 0);
    tr.rod(b, b.clone().add(v3(-0.03, 0.08 * (1 - i / 10), 0)), 0.04 * (1 - i / 11), 0.004, 4, scute, [0.2, 0.26, 0.14]);
  }
  tailPivot.add(new THREE.Mesh(finish([loftX(tail, 8), tr.build()], false), hideMat));
  group.add(tailPivot);
  return { group, tailPivot, eyeMat };
}

/* ------------------------------------------------------------------ */
/* spirit tree haven                                                   */
/* ------------------------------------------------------------------ */

export interface SpiritHavenRig {
  group: THREE.Group;
  auraMat: THREE.MeshBasicMaterial;
  light: THREE.PointLight | null;
}

const LEAF_SPIRIT: LeafStyle = { top: [0.05, 0.27, 0.2], tip: [0.18, 0.78, 0.62], under: [0.1, 0.4, 0.34], young: [0.5, 0.95, 0.75], len: 1.5, wid: 0.62 };

/**
 * Sacred spirit tree: twin banyan-like giants whose braided trunks meet over the river, a curtain of
 * luminous aerial roots, teal-lit leaf crowns and drifting blossom orbs. Same footprint, aura and light.
 */
export function makeSpiritTreeHavenGroup(barkTex: THREE.CanvasTexture, includeLight = true): SpiritHavenRig {
  const group = new THREE.Group();
  const rnd = seededRand(77.7);
  const barkMat = new THREE.MeshStandardMaterial({ map: barkTex, bumpMap: barkTex, bumpScale: 0.35, vertexColors: true, roughness: 0.72 });
  const canopyMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, emissive: new THREE.Color("#0c3a30"), emissiveIntensity: 0.45 });
  const blossomMat = new THREE.MeshStandardMaterial({ color: 0x43e6c1, emissive: new THREE.Color("#43E6C1"), emissiveIntensity: 2.2, roughness: 0.3 });
  const glowCol: ColorFn = (p, t, a) => {
    const c = barkColor(0.2)(p, t, a);
    // faint glowing veins in the bark
    const vein = clamp((noise3(p.x * 2.2, p.y * 0.9, p.z * 2.2) - 0.66) * 7, 0, 1);
    return mixC(c, [0.15, 0.75, 0.62], vein * 0.55);
  };
  const bark: THREE.BufferGeometry[] = [];
  const rc = new Raw();
  const orbs: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1]) {
    const rb = new Raw();
    const path = [v3(side * 19.5, -1.8, 0), v3(side * 16.5, 4.5, side * 0.6), v3(side * 10.5, 9.8, 0), v3(side * 3.5, 11.8, -side * 0.4), v3(0, 11.5, 0)];
    const rads: Array<[number, number, number]> = [[0.85, 0.26, 0], [0.5, 0.18, 2.1], [0.38, 0.14, 4.2]];
    rads.forEach(([r0, r1, ph], k) => {
      const base = new THREE.CatmullRomCurve3(path);
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i <= 10; i++) {
        const t = i / 10;
        const p = base.getPointAt(t);
        const off = k === 0 ? 0 : 0.55 * Math.sin(t * Math.PI) * (1 - t * 0.4);
        pts.push(v3(p.x + Math.sin(t * 7 + ph) * off * 0.6, p.y + Math.cos(t * 5 + ph) * off * 0.4, p.z + Math.cos(t * 7 + ph) * off));
      }
      bark.push(branch(pts, { rStart: r0, rEnd: r1, segs: 20, radial: k === 0 ? 9 : 7, knob: 0.22, flare: k === 0 ? 0.9 : 0.2, color: glowCol, seed: side * 7 + k }));
    });
    const curve = new THREE.CatmullRomCurve3(path);
    for (let i = 0; i < 6; i++) {
      const pt = curve.getPointAt(0.34 + i * 0.12);
      addCore(rc, pt.clone().add(v3(0, 0.9, 0)), 2.2, 0.9, 2.0, side * 11 + i * 7, mulC(LEAF_SPIRIT.top, 0.7));
      addRosette(rc, pt.clone().add(v3(0, 0.7, 0)), v3(rnd() - 0.5, 0, rnd() - 0.5), 9, LEAF_SPIRIT, rnd, 1.25);
      addRosette(rc, pt.clone().add(v3(0, 1.2, 0)), v3(rnd() - 0.5, 0, rnd() - 0.5), 7, LEAF_SPIRIT, rnd, 1.1);
      const o = new THREE.IcosahedronGeometry(0.28, 1);
      o.translate(pt.x, pt.y - 1.0 - (i % 2) * 0.6, pt.z);
      orbs.push(o);
      // curtain of aerial roots with glowing tips
      for (let k = 0; k < 3; k++) {
        const x = pt.x + (rnd() - 0.5) * 1.4, z = pt.z + (rnd() - 0.5) * 1.2;
        const bottom = Math.max(4.8, pt.y - (2.6 + rnd() * 3.4));
        let prev = v3(x, pt.y - 0.2, z);
        for (let s = 1; s <= 5; s++) {
          const t = s / 5;
          const q = v3(x + Math.sin(t * 3 + k + i) * 0.14, lerp(pt.y - 0.2, bottom, t), z + Math.cos(t * 2.4 + i) * 0.1);
          rb.rod(prev, q, 0.055 * (1 - t * 0.7), 0.05 * (1 - (t + 0.2) * 0.7), 4, [0.22, 0.16, 0.12], [0.2, 0.55, 0.5]);
          prev = q;
        }
        const tip = new THREE.IcosahedronGeometry(0.1, 1);
        tip.translate(prev.x, prev.y, prev.z);
        orbs.push(tip);
      }
    }
    group.add(new THREE.Mesh(finish([...bark.splice(0), rb.build()]), barkMat));
    const bankBio = makeBioPlantGeometry(side * 19 + 4);
    const bm = new THREE.Mesh(bankBio, blossomMat);
    bm.position.set(side * 15.8, 0.15, 0);
    bm.scale.setScalar(1.8);
    group.add(bm);
    for (let i = 0; i < 3; i++) {
      const fern = new THREE.Mesh(makeFernBushGeometry(side * 5 + i), canopyMat);
      fern.position.set(side * (14.8 + i * 1.1), 0.2, (i - 1) * 2.6);
      fern.scale.setScalar(1.3);
      group.add(fern);
    }
  }
  group.add(new THREE.Mesh(finish([rc.build()]), canopyMat));
  const orbParts = orbs.map((o) => {
    const n = o.index ? o.toNonIndexed() : o;
    n.deleteAttribute("uv");
    return n;
  });
  const orbGeo = mergeGeometries(orbParts, false);
  for (let i = 0; i < orbs.length; i++) {
    if (orbParts[i] !== orbs[i]) orbParts[i].dispose();
    orbs[i].dispose();
  }
  if (orbGeo) group.add(new THREE.Mesh(orbGeo, blossomMat));

  const auraGeo = new THREE.PlaneGeometry(31, 2.2);
  auraGeo.rotateX(-Math.PI / 2);
  const auraMat = new THREE.MeshBasicMaterial({ color: 0x43e6c1, transparent: true, opacity: 0.26, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
  const aura = new THREE.Mesh(auraGeo, auraMat);
  aura.position.y = 0.14;
  group.add(aura);
  const light = includeLight ? new THREE.PointLight(0x43e6c1, 85, 55, 1.5) : null;
  if (light) {
    light.position.set(0, 9.5, 0);
    group.add(light);
  }
  return { group, auraMat, light };
}
