import { useEffect, useMemo } from "react";
import * as THREE from "three";
import { getLoadedGNMHeadModel, type GNMHeadModel } from "../modules/visual-manifestation/gnm_loader";
import type { GNMHairStyle } from "../modules/visual-manifestation/gnm_appearance";

export interface GNMHairMeshProps {
  hairStyle: GNMHairStyle;
  hairColor: string;
  hairHighlightColor: string;
  hairRoughness: number;
  hairScale: number;
  identityCoeffs: Record<number, number>;
  transparency?: number;
}

function seededRand(seed: number): () => number {
  let s = Math.max(1, Math.floor(seed * 9973)) % 2147483647;
  return () => {
    s = (s * 48271) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0 || 1e-6), 0, 1);
  return t * t * (3 - 2 * t);
}

interface SkullSampler {
  craniumCenterLocal: THREE.Vector3; // relative to head joint
  sampleRadius: (az: number, el: number) => number;
  samplePointLocal: (az: number, el: number, offset: number, out?: THREE.Vector3) => THREE.Vector3;
  sampleDir: (az: number, el: number, out?: THREE.Vector3) => THREE.Vector3;
}

/**
 * Computes a smoothed spherical radius lookup over the morphed GNM cranium
 * so procedural hair hugs the exact skull shape for any identity preset.
 */
function buildSkullSampler(
  model: GNMHeadModel,
  identityCoeffs: Record<number, number>
): SkullSampler {
  const vStride = model.vertexCount * 3;
  const restVerts = new Float32Array(vStride);
  restVerts.set(model.templateVertices);

  const headJoint = [
    model.templateJointPositions[3] || 0,
    model.templateJointPositions[4] || 0.2099,
    model.templateJointPositions[5] || 0.0176,
  ];

  for (const [kStr, w] of Object.entries(identityCoeffs)) {
    const k = Number(kStr);
    if (!Number.isInteger(k) || k < 0 || k >= model.identityDim) continue;
    if (!Number.isFinite(w) || Math.abs(w) < 1e-5) continue;
    const vBase = k * vStride;
    for (let i = 0; i < vStride; i++) {
      restVerts[i] += w * model.identityBasis[vBase + i];
    }
    const jBase = k * model.numJoints * 3;
    headJoint[0] += w * model.jointIdentityBasis[jBase + 3];
    headJoint[1] += w * model.jointIdentityBasis[jBase + 4];
    headJoint[2] += w * model.jointIdentityBasis[jBase + 5];
  }

  // Cranium center relative to head joint (in GNM meters: ~[0, 0.315, 0.022])
  const cx = headJoint[0];
  const cy = headJoint[1] + 0.105;
  const cz = headJoint[2] + 0.004;

  const AZ_BINS = 48;
  const EL_BINS = 28;
  const grid = new Float32Array(AZ_BINS * EL_BINS);
  const counts = new Uint16Array(AZ_BINS * EL_BINS);

  for (let i = 0; i < model.vertexCount; i++) {
    const dx = restVerts[i * 3] - cx;
    const dy = restVerts[i * 3 + 1] - cy;
    const dz = restVerts[i * 3 + 2] - cz;
    const r = Math.hypot(dx, dy, dz);
    if (r < 0.04 || r > 0.145) continue;
    // Exclude lower face / chin / nose protrusion from scalp envelope
    if (dz > 0.055 && dy < 0.015) continue;
    if (dy < -0.088) continue;

    const az = Math.atan2(dx, dz); // [-PI, PI], 0 = front (+Z)
    const el = Math.asin(clamp(dy / r, -1, 1)); // [-PI/2, PI/2]
    const azIdx = Math.min(AZ_BINS - 1, Math.max(0, Math.floor(((az + Math.PI) / (Math.PI * 2)) * AZ_BINS)));
    const elIdx = Math.min(EL_BINS - 1, Math.max(0, Math.floor(((el + Math.PI * 0.5) / Math.PI) * EL_BINS)));
    const idx = elIdx * AZ_BINS + azIdx;

    // Slight ear dampening: ears stick out at side horizon; cap extreme ear peaks
    const isEarZone = Math.abs(Math.abs(az) - Math.PI * 0.52) < 0.32 && el > -0.35 && el < 0.08;
    const clampedR = isEarZone ? Math.min(r, 0.082) : r;
    if (clampedR > grid[idx]) {
      grid[idx] = clampedR;
    }
    counts[idx]++;
  }

  // Fill empty bins from nearest populated neighbors / analytic cranium fallback
  const analyticFallback = (az: number, el: number) => {
    const ce = Math.cos(el);
    const se = Math.sin(el);
    const sx = ce * Math.sin(az);
    const sz = ce * Math.cos(az);
    // Ellipsoid approximation: width 0.078, height 0.094, depth 0.093
    const denom = Math.sqrt((sx / 0.078) ** 2 + (se / 0.094) ** 2 + (sz / 0.093) ** 2);
    return denom > 1e-4 ? 1 / denom : 0.086;
  };

  for (let ei = 0; ei < EL_BINS; ei++) {
    for (let ai = 0; ai < AZ_BINS; ai++) {
      const idx = ei * AZ_BINS + ai;
      if (counts[idx] === 0) {
        const az = ((ai + 0.5) / AZ_BINS) * Math.PI * 2 - Math.PI;
        const el = ((ei + 0.5) / EL_BINS) * Math.PI - Math.PI * 0.5;
        grid[idx] = analyticFallback(az, el);
      }
    }
  }

  // Two light smoothing passes so hair drapes seamlessly
  const smoothed = new Float32Array(grid.length);
  for (let pass = 0; pass < 2; pass++) {
    for (let ei = 0; ei < EL_BINS; ei++) {
      for (let ai = 0; ai < AZ_BINS; ai++) {
        let sum = 0;
        let wsum = 0;
        for (let de = -1; de <= 1; de++) {
          const ne = clamp(ei + de, 0, EL_BINS - 1);
          for (let da = -1; da <= 1; da++) {
            const na = (ai + da + AZ_BINS) % AZ_BINS;
            const w = de === 0 && da === 0 ? 4 : 1;
            sum += grid[ne * AZ_BINS + na] * w;
            wsum += w;
          }
        }
        smoothed[ei * AZ_BINS + ai] = sum / wsum;
      }
    }
    grid.set(smoothed);
  }

  const sampleRadius = (az: number, el: number): number => {
    const wrappedAz = ((az + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
    const fx = (wrappedAz / (Math.PI * 2)) * AZ_BINS - 0.5;
    const fy = clamp(((el + Math.PI * 0.5) / Math.PI) * EL_BINS - 0.5, 0, EL_BINS - 1.001);

    const x0 = ((Math.floor(fx) % AZ_BINS) + AZ_BINS) % AZ_BINS;
    const x1 = (x0 + 1) % AZ_BINS;
    const tx = fx - Math.floor(fx);

    const y0 = Math.floor(fy);
    const y1 = Math.min(EL_BINS - 1, y0 + 1);
    const ty = fy - y0;

    const r00 = grid[y0 * AZ_BINS + x0];
    const r10 = grid[y0 * AZ_BINS + x1];
    const r01 = grid[y1 * AZ_BINS + x0];
    const r11 = grid[y1 * AZ_BINS + x1];

    const r0 = r00 * (1 - tx) + r10 * tx;
    const r1 = r01 * (1 - tx) + r11 * tx;
    return r0 * (1 - ty) + r1 * ty;
  };

  const sampleDir = (az: number, el: number, out = new THREE.Vector3()): THREE.Vector3 => {
    const ce = Math.cos(el);
    out.set(ce * Math.sin(az), Math.sin(el), ce * Math.cos(az));
    return out;
  };

  const craniumCenterLocal = new THREE.Vector3(
    cx - headJoint[0],
    cy - headJoint[1],
    cz - headJoint[2]
  );

  const samplePointLocal = (
    az: number,
    el: number,
    offset: number,
    out = new THREE.Vector3()
  ): THREE.Vector3 => {
    const r = sampleRadius(az, el) + offset;
    const ce = Math.cos(el);
    out.set(
      craniumCenterLocal.x + r * ce * Math.sin(az),
      craniumCenterLocal.y + r * Math.sin(el),
      craniumCenterLocal.z + r * ce * Math.cos(az)
    );
    return out;
  };

  return { craniumCenterLocal, sampleRadius, samplePointLocal, sampleDir };
}

/**
 * Returns the minimum elevation (radians) where hair starts at a given azimuth.
 * Front forehead (az = 0) stays well above the brow; sides arch neatly above the ears;
 * back nape (|az| = PI) sweeps down to the occipital ridge.
 */
function hairlineElev(az: number, style: GNMHairStyle): number {
  const a = Math.abs(az); // [0, PI]
  // Front forehead: ~0.46 rad (above brows)
  const front =
    style === "fade"
      ? 0.56
      : style === "short_crop" || style === "parted"
      ? 0.45
      : style === "buzz"
      ? 0.5
      : style === "curly"
      ? 0.44
      : style === "bun"
      ? 0.47
      : 0.43;

  // Temple / sideburn dip in front of ear
  const templeDip = 0.34 * smoothstep(0.55, 1.05, a) * (1 - smoothstep(1.08, 1.38, a));
  // Arch cleanly above the ear helix around az = 1.48 rad
  const earArch = 0.34 * smoothstep(1.12, 1.42, a) * (1 - smoothstep(1.62, 1.98, a));
  // Back slope down to nape
  const backSlope = smoothstep(0.35, 2.35, a);
  const napeElev =
    style === "fade"
      ? -0.22
      : style === "buzz"
      ? -0.45
      : style === "bun"
      ? -0.35
      : -0.58;

  const base = front * (1 - backSlope) + napeElev * backSlope;
  return base - templeDip * 0.45 + earArch * 0.55;
}

interface MergedBuffers {
  positions: number[];
  normals: number[];
  colors: number[];
}

function pushTri(
  buf: MergedBuffers,
  p0: THREE.Vector3,
  p1: THREE.Vector3,
  p2: THREE.Vector3,
  n0: THREE.Vector3,
  n1: THREE.Vector3,
  n2: THREE.Vector3,
  c0: THREE.Color,
  c1: THREE.Color,
  c2: THREE.Color
) {
  buf.positions.push(p0.x, p0.y, p0.z, p1.x, p1.y, p1.z, p2.x, p2.y, p2.z);
  buf.normals.push(n0.x, n0.y, n0.z, n1.x, n1.y, n1.z, n2.x, n2.y, n2.z);
  buf.colors.push(c0.r, c0.g, c0.b, c1.r, c1.g, c1.b, c2.r, c2.g, c2.b);
}

/** Adds an outward-facing conformed scalp cap covering every azimuth above the hairline. */
function appendScalpCap(
  buf: MergedBuffers,
  sampler: SkullSampler,
  style: GNMHairStyle,
  baseOffset: number,
  topExtraOffset: number,
  colorBase: THREE.Color,
  colorHi: THREE.Color,
  rand: () => number,
  azSegs = 52,
  elSegs = 20,
  fadeLower = false
) {
  const verts: THREE.Vector3[][] = [];
  const norms: THREE.Vector3[][] = [];
  const cols: THREE.Color[][] = [];
  const tmpColor = new THREE.Color();

  for (let ei = 0; ei <= elSegs; ei++) {
    const v = ei / elSegs; // 0 = hairline, 1 = crown
    const rowP: THREE.Vector3[] = [];
    const rowN: THREE.Vector3[] = [];
    const rowC: THREE.Color[] = [];

    for (let ai = 0; ai <= azSegs; ai++) {
      const az = (ai / azSegs) * Math.PI * 2 - Math.PI;
      const minEl = hairlineElev(az, style);
      const maxEl = Math.PI * 0.495;
      const el = minEl + (maxEl - minEl) * v;

      // Taper flush against the skin right along the hairline edge
      const edgeTaper = smoothstep(0, 0.22, v);
      const crownBoost = smoothstep(0.35, 1.0, v) * topExtraOffset;
      const noise = (Math.sin(az * 13 + el * 19) * 0.5 + (rand() - 0.5) * 0.5) * 0.0012 * edgeTaper;
      const offset = 0.0014 + (baseOffset - 0.0014) * edgeTaper + crownBoost + noise;

      const p = sampler.samplePointLocal(az, el, offset);
      const n = sampler.sampleDir(az, el);

      // Subtle fade darkening/softening on lower sides/nape
      const hiAmt =
        (fadeLower ? smoothstep(0.25, 0.9, v) * 0.35 : smoothstep(0.3, 1.0, v) * 0.22) +
        (Math.sin(az * 17) * 0.5 + 0.5) * 0.06;
      tmpColor.copy(colorBase).lerp(colorHi, clamp(hiAmt, 0, 0.55));
      if (fadeLower) {
        const edgeShade = 0.62 + 0.38 * smoothstep(0, 0.42, v);
        tmpColor.multiplyScalar(edgeShade);
      } else {
        const rootShade = 0.78 + 0.22 * smoothstep(0, 0.16, v);
        tmpColor.multiplyScalar(rootShade);
      }

      rowP.push(p);
      rowN.push(n);
      rowC.push(tmpColor.clone());
    }
    verts.push(rowP);
    norms.push(rowN);
    cols.push(rowC);
  }

  for (let ei = 0; ei < elSegs; ei++) {
    for (let ai = 0; ai < azSegs; ai++) {
      const p00 = verts[ei][ai];
      const p10 = verts[ei][ai + 1];
      const p01 = verts[ei + 1][ai];
      const p11 = verts[ei + 1][ai + 1];

      const n00 = norms[ei][ai];
      const n10 = norms[ei][ai + 1];
      const n01 = norms[ei + 1][ai];
      const n11 = norms[ei + 1][ai + 1];

      const c00 = cols[ei][ai];
      const c10 = cols[ei][ai + 1];
      const c01 = cols[ei + 1][ai];
      const c11 = cols[ei + 1][ai + 1];

      // Outward CCW winding when azimuth increases toward +X on front +Z face
      pushTri(buf, p00, p10, p11, n00, n10, n11, c00, c10, c11);
      pushTri(buf, p00, p11, p01, n00, n11, n01, c00, c11, c01);
    }
  }
}

/**
 * Generates a smooth, tapered, optionally flattened strand tube along a Catmull-Rom curve.
 * Appended directly into `buf` for minimal draw calls.
 */
function appendStrand(
  buf: MergedBuffers,
  points: THREE.Vector3[],
  radiusStart: number,
  radiusEnd: number,
  widthScale: number,
  tubularSegs: number,
  radialSegs: number,
  colorRoot: THREE.Color,
  colorTip: THREE.Color,
  outwardHint: THREE.Vector3,
  locRipple = 0,
  ripplePhase = 0
) {
  if (points.length < 2) return;
  const curve = new THREE.CatmullRomCurve3(points);
  const frames = curve.getPoints(tubularSegs);
  const tangent = new THREE.Vector3();
  const side = new THREE.Vector3();
  const normal = new THREE.Vector3();

  const ringsP: THREE.Vector3[][] = [];
  const ringsN: THREE.Vector3[][] = [];
  const ringColors: THREE.Color[] = [];

  for (let i = 0; i <= tubularSegs; i++) {
    const t = i / tubularSegs;
    const p = frames[i];
    curve.getTangent(t, tangent).normalize();

    side.crossVectors(tangent, outwardHint);
    if (side.lengthSq() < 1e-5) {
      side.set(1, 0, 0).cross(tangent);
    }
    side.normalize();
    normal.crossVectors(side, tangent).normalize();

    // Rounded taper at tip so strands never end as blunt tubes
    const tipTaper = 1 - Math.pow(t, 3.2) * 0.65;
    const ripple = locRipple > 0 ? 1 + Math.sin(t * Math.PI * 11 + ripplePhase) * locRipple : 1;
    const r = (radiusStart * (1 - t) + radiusEnd * t) * tipTaper * ripple;
    const rx = r * widthScale;
    const ry = r;

    const ringP: THREE.Vector3[] = [];
    const ringN: THREE.Vector3[] = [];
    for (let j = 0; j < radialSegs; j++) {
      const ang = (j / radialSegs) * Math.PI * 2;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const vp = new THREE.Vector3(
        p.x + side.x * ca * rx + normal.x * sa * ry,
        p.y + side.y * ca * rx + normal.y * sa * ry,
        p.z + side.z * ca * rx + normal.z * sa * ry
      );
      const vn = new THREE.Vector3(
        side.x * (ca / Math.max(0.2, widthScale)) + normal.x * sa,
        side.y * (ca / Math.max(0.2, widthScale)) + normal.y * sa,
        side.z * (ca / Math.max(0.2, widthScale)) + normal.z * sa
      ).normalize();
      ringP.push(vp);
      ringN.push(vn);
    }
    ringsP.push(ringP);
    ringsN.push(ringN);
    ringColors.push(colorRoot.clone().lerp(colorTip, smoothstep(0.15, 0.95, t)));
  }

  for (let i = 0; i < tubularSegs; i++) {
    const c0 = ringColors[i];
    const c1 = ringColors[i + 1];
    for (let j = 0; j < radialSegs; j++) {
      const jn = (j + 1) % radialSegs;
      pushTri(
        buf,
        ringsP[i][j],
        ringsP[i + 1][j],
        ringsP[i + 1][jn],
        ringsN[i][j],
        ringsN[i + 1][j],
        ringsN[i + 1][jn],
        c0,
        c1,
        c1
      );
      pushTri(
        buf,
        ringsP[i][j],
        ringsP[i + 1][jn],
        ringsP[i][jn],
        ringsN[i][j],
        ringsN[i + 1][jn],
        ringsN[i][jn],
        c0,
        c1,
        c0
      );
    }
  }

  // Cap the tip
  const tipCenter = frames[tubularSegs];
  const tipColor = ringColors[tubularSegs];
  const tipDir = curve.getTangent(1).normalize();
  const lastRing = ringsP[tubularSegs];
  for (let j = 0; j < radialSegs; j++) {
    const jn = (j + 1) % radialSegs;
    pushTri(buf, lastRing[j], tipCenter, lastRing[jn], tipDir, tipDir, tipDir, tipColor, tipColor, tipColor);
  }
}

/** Appends a transformed Three.js primitive geometry (e.g. curls, bun torus) into `buf`. */
function appendGeometry(
  buf: MergedBuffers,
  geo: THREE.BufferGeometry,
  colorRoot: THREE.Color,
  colorTip: THREE.Color,
  centerRef?: THREE.Vector3
) {
  const nonIdx = geo.index ? geo.toNonIndexed() : geo;
  nonIdx.computeVertexNormals();
  const pos = nonIdx.getAttribute("position");
  const norm = nonIdx.getAttribute("normal");
  const c = new THREE.Color();

  for (let i = 0; i < pos.count; i += 3) {
    const p0 = new THREE.Vector3(pos.getX(i), pos.getY(i), pos.getZ(i));
    const p1 = new THREE.Vector3(pos.getX(i + 1), pos.getY(i + 1), pos.getZ(i + 1));
    const p2 = new THREE.Vector3(pos.getX(i + 2), pos.getY(i + 2), pos.getZ(i + 2));
    const n0 = new THREE.Vector3(norm.getX(i), norm.getY(i), norm.getZ(i));
    const n1 = new THREE.Vector3(norm.getX(i + 1), norm.getY(i + 1), norm.getZ(i + 1));
    const n2 = new THREE.Vector3(norm.getX(i + 2), norm.getY(i + 2), norm.getZ(i + 2));

    const mid = new THREE.Vector3().add(p0).add(p1).add(p2).multiplyScalar(1 / 3);
    const blend = centerRef ? clamp((mid.y - centerRef.y) * 5 + 0.5, 0, 1) : 0.45;
    c.copy(colorRoot).lerp(colorTip, blend);
    pushTri(buf, p0, p1, p2, n0, n1, n2, c, c, c);
  }
  if (nonIdx !== geo) nonIdx.dispose();
}

function finalizeGeometry(buf: MergedBuffers): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(buf.positions, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(buf.normals, 3));
  geo.setAttribute("color", new THREE.Float32BufferAttribute(buf.colors, 3));
  geo.computeBoundingSphere();
  return geo;
}

function buildHairGeometry(
  model: GNMHeadModel,
  style: GNMHairStyle,
  baseHex: string,
  hiHex: string,
  identityCoeffs: Record<number, number>
): { geometry: THREE.BufferGeometry; centerLocal: THREE.Vector3 } | null {
  if (style === "none") return null;

  const sampler = buildSkullSampler(model, identityCoeffs);
  const rand = seededRand(style.length * 131 + style.charCodeAt(0) * 17);
  const colorBase = new THREE.Color(baseHex);
  const colorHi = new THREE.Color(hiHex);
  const colorDark = colorBase.clone().multiplyScalar(0.74);

  const buf: MergedBuffers = { positions: [], normals: [], colors: [] };

  const pickStrandColors = (hiBias = 0.3): [THREE.Color, THREE.Color] => {
    const r = rand();
    const root = colorDark.clone().lerp(colorBase, 0.45 + r * 0.45);
    const tip = colorBase.clone().lerp(colorHi, clamp(hiBias * (0.4 + rand() * 0.8), 0, 0.85));
    return [root, tip];
  };

  if (style === "buzz") {
    appendScalpCap(buf, sampler, style, 0.0038, 0.0018, colorBase, colorHi, rand, 56, 22, true);
    return { geometry: finalizeGeometry(buf), centerLocal: sampler.craniumCenterLocal };
  }

  if (style === "fade") {
    appendScalpCap(buf, sampler, style, 0.003, 0.007, colorBase, colorHi, rand, 56, 22, true);
    // Structured short top crop locks sitting cleanly above the fade line
    const count = 95;
    for (let i = 0; i < count; i++) {
      const az = (rand() * 2 - 1) * Math.PI;
      const el = 0.72 + rand() * 0.78;
      if (Math.abs(az) > 2.3 && el < 0.85) continue;

      const pts: THREE.Vector3[] = [];
      const steps = 4;
      const sweepAz = az * 0.82 + (rand() - 0.5) * 0.14;
      for (let s = 0; s <= steps; s++) {
        const t = s / steps;
        const cAz = az + (sweepAz - az) * t;
        const cEl = el - t * (0.28 + rand() * 0.06);
        const h = 0.006 + Math.sin(t * Math.PI) * (0.011 + rand() * 0.005) + t * 0.004;
        const p = sampler.samplePointLocal(cAz, clamp(cEl, 0.5, 1.54), h);
        // Push front crop slightly forward for crisp silhouette
        if (Math.abs(az) < 0.85) p.z += t * 0.012;
        pts.push(p);
      }
      const [cR, cT] = pickStrandColors(0.45);
      appendStrand(buf, pts, 0.0062, 0.0032, 1.7, 6, 5, cR, cT, sampler.sampleDir(az, el));
    }
    return { geometry: finalizeGeometry(buf), centerLocal: sampler.craniumCenterLocal };
  }

  if (style === "short_crop") {
    appendScalpCap(buf, sampler, style, 0.0055, 0.0055, colorBase, colorHi, rand, 56, 22, false);
    const count = 135;
    for (let i = 0; i < count; i++) {
      const az = (rand() * 2 - 1) * Math.PI;
      const minEl = hairlineElev(az, style) + 0.1;
      const el = minEl + (1.52 - minEl) * Math.pow(rand(), 0.72);
      const isTop = el > 0.72;
      const len = isTop ? 0.28 + rand() * 0.14 : 0.18 + rand() * 0.1;
      const driftAz = isTop ? (Math.sin(az) > 0 ? -0.18 : 0.18) + (rand() - 0.5) * 0.2 : (rand() - 0.5) * 0.12;

      const pts: THREE.Vector3[] = [];
      for (let s = 0; s <= 4; s++) {
        const t = s / 4;
        const cAz = az + driftAz * t;
        const cEl = clamp(el - len * t, hairlineElev(cAz, style) - 0.03, 1.55);
        const lift = 0.0055 + Math.sin(t * Math.PI) * (isTop ? 0.0115 : 0.0065) + (1 - t) * 0.002;
        const p = sampler.samplePointLocal(cAz, cEl, lift);
        if (Math.abs(az) < 0.8 && el > 0.45) {
          p.z += t * 0.007;
          p.y -= t * 0.003;
        }
        pts.push(p);
      }
      const [cR, cT] = pickStrandColors(0.42);
      appendStrand(buf, pts, 0.0065, 0.003, 2.0, 6, 5, cR, cT, sampler.sampleDir(az, el));
    }
    return { geometry: finalizeGeometry(buf), centerLocal: sampler.craniumCenterLocal };
  }

  if (style === "parted") {
    appendScalpCap(buf, sampler, style, 0.006, 0.006, colorBase, colorHi, rand, 56, 22, false);
    const partAz = -0.36; // natural left-side part
    const count = 115;
    for (let i = 0; i < count; i++) {
      const side = rand() > 0.34 ? 1 : -1;
      const azStart = partAz + side * (0.04 + rand() * 0.48);
      const elStart = 0.65 + rand() * 0.86;

      // Also populate clean swept back/sides
      const isBackFill = i > 78;
      const az = isBackFill ? Math.PI * (rand() > 0.5 ? 1 : -1) * (0.45 + rand() * 0.55) : azStart;
      const el = isBackFill ? 0.1 + rand() * 1.1 : elStart;
      const sweep = isBackFill ? (az > 0 ? 0.15 : -0.15) : side * (0.58 + rand() * 0.35);

      const pts: THREE.Vector3[] = [];
      for (let s = 0; s <= 5; s++) {
        const t = s / 5;
        const cAz = az + sweep * t;
        const cEl = clamp(el - (isBackFill ? 0.38 : 0.48) * t, hairlineElev(cAz, style) - 0.05, 1.54);
        const h = 0.006 + Math.sin(t * Math.PI) * (isBackFill ? 0.0075 : 0.0135) + (1 - t) * 0.002;
        const p = sampler.samplePointLocal(cAz, cEl, h);
        pts.push(p);
      }
      const [cR, cT] = pickStrandColors(0.45);
      appendStrand(buf, pts, 0.0072, 0.0034, 2.35, 8, 5, cR, cT, sampler.sampleDir(az, el));
    }
    return { geometry: finalizeGeometry(buf), centerLocal: sampler.craniumCenterLocal };
  }

  if (style === "curly") {
    appendScalpCap(buf, sampler, style, 0.0065, 0.006, colorBase, colorHi, rand, 52, 18, false);
    const curlGeoBase = new THREE.IcosahedronGeometry(1, 1);
    const mat = new THREE.Matrix4();
    const quat = new THREE.Quaternion();
    const euler = new THREE.Euler();
    const pos = new THREE.Vector3();
    const scl = new THREE.Vector3();

    const count = 215;
    for (let i = 0; i < count; i++) {
      // Golden-spiral-like distribution with jitter over upper scalp
      const az = (rand() * 2 - 1) * Math.PI;
      const minEl = hairlineElev(az, style) + 0.02;
      const el = minEl + (Math.PI * 0.5 - minEl) * Math.pow(rand(), 0.56);
      const isCrown = el > 0.32;
      const radius = isCrown ? 0.012 + rand() * 0.009 : 0.0085 + rand() * 0.0065;
      const lift = isCrown ? 0.014 + rand() * 0.012 : 0.008 + rand() * 0.008;
      sampler.samplePointLocal(az, el, lift, pos);

      euler.set(rand() * Math.PI, rand() * Math.PI, rand() * Math.PI);
      quat.setFromEuler(euler);
      scl.set(radius * (0.85 + rand() * 0.4), radius * (0.78 + rand() * 0.38), radius * (0.85 + rand() * 0.4));
      mat.compose(pos, quat, scl);

      const curl = curlGeoBase.clone();
      curl.applyMatrix4(mat);
      const [cR, cT] = pickStrandColors(0.5);
      appendGeometry(buf, curl, cR, cT, sampler.craniumCenterLocal);
      curl.dispose();
    }
    curlGeoBase.dispose();
    return { geometry: finalizeGeometry(buf), centerLocal: sampler.craniumCenterLocal };
  }

  if (style === "dreadlocks") {
    appendScalpCap(buf, sampler, style, 0.0055, 0.0045, colorBase, colorHi, rand, 52, 18, false);
    // Distribute shoulder-length locked strands naturally from crown outward over sides & back
    const locRings = [
      { count: 12, el: 1.26, length: 0.23 },
      { count: 18, el: 0.96, length: 0.26 },
      { count: 20, el: 0.68, length: 0.28 },
      { count: 16, el: 0.36, length: 0.25, skipFront: true },
    ];

    const cCenter = sampler.craniumCenterLocal;
    for (const ring of locRings) {
      for (let i = 0; i < ring.count; i++) {
        const az = ((i + (rand() - 0.5) * 0.32) / ring.count) * Math.PI * 2 - Math.PI;
        // Keep front eyes clear while letting side/temple locs frame the jaw and neck
        const absAz = Math.abs(az);
        if (ring.skipFront && absAz < 1.02) continue;

        const el0 = clamp(ring.el + (rand() - 0.5) * 0.12, hairlineElev(az, style) + 0.04, 1.48);
        const startPt = sampler.samplePointLocal(az, el0, 0.0085);

        // Build drape curve hugging over the skull edge then hanging down to shoulder level
        const pts: THREE.Vector3[] = [startPt];
        const shoulderAz = absAz < 0.72 ? (az >= 0 ? 0.85 : -0.85) + (az - (az >= 0 ? 0.35 : -0.35)) * 0.35 : az;
        const drapeEl1 = Math.max(el0 - 0.45, 0.45);
        pts.push(sampler.samplePointLocal(az * 0.6 + shoulderAz * 0.4, drapeEl1, 0.017 + rand() * 0.006));

        const midEl = Math.max(-0.08, drapeEl1 - 0.52);
        const rimPt = sampler.samplePointLocal(shoulderAz, midEl, 0.02 + rand() * 0.009);
        pts.push(rimPt);

        // Hanging drop segments with subtle organic wave & light flare onto shoulder line
        const dropLen = ring.length * (0.88 + rand() * 0.26);
        const wavePhase = rand() * Math.PI * 2;
        const radialOut = new THREE.Vector3(
          Math.sin(shoulderAz),
          0,
          Math.cos(shoulderAz)
        );
        for (let s = 1; s <= 5; s++) {
          const t = s / 5;
          const wave = Math.sin(t * Math.PI * 2.4 + wavePhase) * 0.0065 * t;
          const shoulderFlare = 0.016 * t * t;
          const outPush = 0.008 * t + (absAz < 1.15 ? 0.011 * t : 0) + shoulderFlare;
          pts.push(
            new THREE.Vector3(
              rimPt.x + radialOut.x * (outPush + wave) + (rand() - 0.5) * 0.003,
              rimPt.y - dropLen * t,
              rimPt.z + radialOut.z * (outPush + wave) + (rand() - 0.5) * 0.003
            )
          );
        }

        const [cR, cT] = pickStrandColors(0.45);
        const outHint = startPt.clone().sub(cCenter).normalize();
        const rStart = 0.0064 + rand() * 0.0018;
        appendStrand(
          buf,
          pts,
          rStart,
          rStart * 0.74,
          1.05,
          20,
          6,
          cR,
          cT,
          outHint,
          0.14,
          wavePhase
        );
      }
    }
    return { geometry: finalizeGeometry(buf), centerLocal: sampler.craniumCenterLocal };
  }

  if (style === "bob") {
    appendScalpCap(buf, sampler, style, 0.006, 0.006, colorBase, colorHi, rand, 56, 20, false);
    const count = 88;
    const chinY = sampler.craniumCenterLocal.y - 0.095; // chin-level finish

    for (let i = 0; i < count; i++) {
      // Sweep from center/slight-side part outward around the sides and back
      const frac = i / count;
      let az = frac * Math.PI * 2 - Math.PI;
      if (Math.abs(az) < 0.28) {
        // Part front cleanly into left/right curtains
        az = az >= 0 ? 0.3 + rand() * 0.22 : -0.3 - rand() * 0.22;
      }
      const absAz = Math.abs(az);
      const startAz = absAz < 0.9 ? az * 0.35 : az;
      const startEl = 1.05 + rand() * 0.4;

      const pts: THREE.Vector3[] = [];
      pts.push(sampler.samplePointLocal(startAz, startEl, 0.007));
      pts.push(sampler.samplePointLocal(az * 0.8 + startAz * 0.2, 0.62 + rand() * 0.08, 0.0145));

      const sideRim = sampler.samplePointLocal(az, 0.08 + rand() * 0.06, 0.0165 + (absAz < 1.1 ? 0.008 : 0.004));
      pts.push(sideRim);

      // Gentle inward tuck right at chin level
      const endY = chinY + (absAz < 1.15 ? 0.008 : -0.012) + (rand() - 0.5) * 0.012;
      const radialOut = new THREE.Vector3(Math.sin(az), 0, Math.cos(az));
      pts.push(
        new THREE.Vector3(
          sideRim.x + radialOut.x * 0.011,
          (sideRim.y + endY) * 0.5,
          sideRim.z + radialOut.z * 0.008
        )
      );
      pts.push(
        new THREE.Vector3(
          sideRim.x + radialOut.x * -0.003,
          endY,
          sideRim.z + radialOut.z * -0.003
        )
      );

      const [cR, cT] = pickStrandColors(0.4);
      appendStrand(buf, pts, 0.0078, 0.0048, 2.35, 14, 5, cR, cT, sampler.sampleDir(az, 0.35));
    }
    return { geometry: finalizeGeometry(buf), centerLocal: sampler.craniumCenterLocal };
  }

  if (style === "long") {
    appendScalpCap(buf, sampler, style, 0.006, 0.0065, colorBase, colorHi, rand, 56, 20, false);
    const count = 98;
    const baseLen = 0.25;

    for (let i = 0; i < count; i++) {
      let az = (i / count) * Math.PI * 2 - Math.PI;
      if (Math.abs(az) < 0.36) {
        az = az >= 0 ? 0.44 + rand() * 0.32 : -0.44 - rand() * 0.32;
      }
      const absAz = Math.abs(az);
      const startAz = absAz < 1.0 ? az * 0.4 : az;
      const startEl = 1.0 + rand() * 0.44;
      const wavePhase = rand() * Math.PI * 2;
      const dropLen = baseLen * (absAz < 1.1 ? 0.85 : 1.0) * (0.9 + rand() * 0.22);

      const pts: THREE.Vector3[] = [];
      pts.push(sampler.samplePointLocal(startAz, startEl, 0.007));
      pts.push(sampler.samplePointLocal(az * 0.82 + startAz * 0.18, 0.62 + rand() * 0.08, 0.015));

      const rim = sampler.samplePointLocal(az, 0.06, 0.0185 + (absAz < 1.15 ? 0.009 : 0.004));
      pts.push(rim);

      const radialOut = new THREE.Vector3(Math.sin(az), 0, Math.cos(az));
      for (let s = 1; s <= 5; s++) {
        const t = s / 5;
        const wave = Math.sin(t * Math.PI * 1.8 + wavePhase) * 0.009 * t;
        const drapeOut = 0.014 * Math.pow(t, 0.7) + (absAz < 1.2 ? 0.012 * t : 0.006 * t);
        pts.push(
          new THREE.Vector3(
            rim.x + radialOut.x * (drapeOut + wave),
            rim.y - dropLen * t,
            rim.z + radialOut.z * (drapeOut + wave)
          )
        );
      }

      const [cR, cT] = pickStrandColors(0.42);
      appendStrand(buf, pts, 0.008, 0.004, 2.5, 16, 5, cR, cT, sampler.sampleDir(az, 0.3));
    }
    return { geometry: finalizeGeometry(buf), centerLocal: sampler.craniumCenterLocal };
  }

  // "bun": sleek pulled-back crown converging cleanly into a sculpted knotted bun
  appendScalpCap(buf, sampler, style, 0.0045, 0.0035, colorBase, colorHi, rand, 56, 22, false);
  const bunAnchorAz = Math.PI;
  const bunAnchorEl = 0.58;
  const bunCenter = sampler.samplePointLocal(bunAnchorAz, bunAnchorEl, 0.036);

  // Pulled-back tension ribbons streaming toward the bun knot
  for (let i = 0; i < 64; i++) {
    const az = (i / 64) * Math.PI * 2 - Math.PI;
    const minEl = hairlineElev(az, style) + 0.03;
    const pts: THREE.Vector3[] = [];
    for (let s = 0; s <= 4; s++) {
      const t = s / 4;
      // Blend azimuth toward back (PI or -PI) along the shorter path
      const targetAz = az >= 0 ? Math.PI : -Math.PI;
      const cAz = az + (targetAz - az) * Math.pow(t, 1.3);
      const cEl = minEl + (bunAnchorEl - minEl) * t + Math.sin(t * Math.PI) * 0.14;
      const h = 0.005 + Math.sin(t * Math.PI) * 0.0045;
      pts.push(sampler.samplePointLocal(cAz, clamp(cEl, -0.5, 1.54), h));
    }
    pts.push(bunCenter.clone().add(new THREE.Vector3((rand() - 0.5) * 0.012, (rand() - 0.5) * 0.012, 0.006)));
    const [cR, cT] = pickStrandColors(0.35);
    appendStrand(buf, pts, 0.0055, 0.003, 2.2, 8, 5, cR, cT, sampler.sampleDir(az, 0.4));
  }

  // Inner sculpted bun sphere
  const sphere = new THREE.SphereGeometry(0.036, 20, 16);
  sphere.scale(1.06, 0.96, 0.88);
  sphere.translate(bunCenter.x, bunCenter.y, bunCenter.z);
  appendGeometry(buf, sphere, colorDark, colorHi, sampler.craniumCenterLocal);
  sphere.dispose();

  // Twisted layered torus coils wrapped around the bun for authentic knot detail
  for (let ring = 0; ring < 3; ring++) {
    const torus = new THREE.TorusGeometry(0.032 - ring * 0.005, 0.0115 - ring * 0.0018, 10, 26);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(Math.PI * 0.05 + ring * 0.25, ring * 0.55, ring * 0.8)
    );
    m.compose(
      bunCenter.clone().add(new THREE.Vector3(0, 0.002 * ring, -0.008 * ring)),
      q,
      new THREE.Vector3(1.05, 0.95, 0.9)
    );
    torus.applyMatrix4(m);
    const [cR, cT] = pickStrandColors(0.42);
    appendGeometry(buf, torus, cR, cT, sampler.craniumCenterLocal);
    torus.dispose();
  }

  return { geometry: finalizeGeometry(buf), centerLocal: sampler.craniumCenterLocal };
}

export default function GNMHairMesh({
  hairStyle,
  hairColor,
  hairHighlightColor,
  hairRoughness,
  hairScale,
  identityCoeffs,
  transparency = 1,
}: GNMHairMeshProps) {
  const model = getLoadedGNMHeadModel();

  const identityKey = useMemo(() => {
    const entries = Object.entries(identityCoeffs)
      .filter(([, v]) => Number.isFinite(v) && Math.abs(v) > 1e-4)
      .sort(([a], [b]) => Number(a) - Number(b));
    return entries.map(([k, v]) => `${k}:${v.toFixed(2)}`).join(",");
  }, [identityCoeffs]);

  const built = useMemo(() => {
    if (!model || hairStyle === "none") return null;
    return buildHairGeometry(model, hairStyle, hairColor, hairHighlightColor, identityCoeffs);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model, hairStyle, hairColor, hairHighlightColor, identityKey]);

  useEffect(() => {
    return () => {
      built?.geometry.dispose();
    };
  }, [built]);

  if (!built) return null;

  const isTransparent = transparency < 0.995;
  const cx = built.centerLocal.x;
  const cy = built.centerLocal.y;
  const cz = built.centerLocal.z;

  return (
    <group
      position={[cx, cy, cz]}
      scale={[hairScale, hairScale, hairScale]}
    >
      <mesh
        geometry={built.geometry}
        position={[-cx, -cy, -cz]}
        castShadow
        receiveShadow
      >
        <meshPhysicalMaterial
          vertexColors
          roughness={hairRoughness}
          metalness={0.08}
          sheen={0.58}
          sheenRoughness={0.44}
          sheenColor={hairHighlightColor}
          clearcoat={0.14}
          clearcoatRoughness={0.48}
          side={THREE.DoubleSide}
          transparent={isTransparent}
          opacity={transparency}
        />
      </mesh>
    </group>
  );
}
