import { unzipSync } from "fflate";

/**
 * Pure TypeScript loader and forward solver for Google's official
 * GNM (Generative aNthropometric Model) v4.0 OpenXR Head (.npz).
 *
 * Source: https://huggingface.co/google/gnm-v4 (Apache-2.0)
 *
 * Handles:
 *  - .npz (ZIP) unpacking via fflate
 *  - .npy header & typed-array parsing (float32, int32, UTF-32-LE strings)
 *  - Linear blendshape evaluation: template + identity basis + 68 OpenXR expressions
 *  - 4-joint Linear Blend Skinning (neck, head, left_eye, right_eye)
 *  - Anatomical triangle partitioning (skin, eye_interiors, eye_exteriors, oral)
 */

interface NpyArray {
  shape: number[];
  descr: string;
  data: Float32Array | Int32Array | string[];
}

function parseNpyHeader(bytes: Uint8Array): {
  shape: number[];
  descr: string;
  dataOffset: number;
} {
  // Magic: \x93NUMPY
  if (
    bytes[0] !== 0x93 ||
    bytes[1] !== 0x4e ||
    bytes[2] !== 0x55 ||
    bytes[3] !== 0x4d ||
    bytes[4] !== 0x50 ||
    bytes[5] !== 0x59
  ) {
    throw new Error("Invalid .npy magic header");
  }
  const major = bytes[6];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let headerLen: number;
  let headerStart: number;
  if (major === 1) {
    headerLen = view.getUint16(8, true);
    headerStart = 10;
  } else {
    headerLen = view.getUint32(8, true);
    headerStart = 12;
  }
  const headerStr = new TextDecoder("latin1").decode(
    bytes.subarray(headerStart, headerStart + headerLen)
  );
  const descrMatch = headerStr.match(/'descr'\s*:\s*'([^']+)'/);
  const shapeMatch = headerStr.match(/'shape'\s*:\s*\(([^)]*)\)/);
  if (!descrMatch || !shapeMatch) {
    throw new Error(`Unable to parse .npy header: ${headerStr}`);
  }
  const descr = descrMatch[1];
  const shapeParts = shapeMatch[1]
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  const shape = shapeParts.map((s) => parseInt(s, 10));
  return { shape, descr, dataOffset: headerStart + headerLen };
}

function parseNpy(bytes: Uint8Array): NpyArray {
  const { shape, descr, dataOffset } = parseNpyHeader(bytes);
  const payload = bytes.subarray(dataOffset);

  if (descr === "<f4") {
    const copy = new Uint8Array(payload.byteLength);
    copy.set(payload);
    return { shape, descr, data: new Float32Array(copy.buffer) };
  }
  if (descr === "<i4") {
    const copy = new Uint8Array(payload.byteLength);
    copy.set(payload);
    return { shape, descr, data: new Int32Array(copy.buffer) };
  }
  if (descr.startsWith("<U")) {
    const maxChars = parseInt(descr.slice(2), 10);
    const stride = maxChars * 4;
    const count = Math.floor(payload.byteLength / stride);
    const view = new DataView(
      payload.buffer,
      payload.byteOffset,
      payload.byteLength
    );
    const strings: string[] = [];
    for (let i = 0; i < count; i++) {
      let s = "";
      for (let c = 0; c < maxChars; c++) {
        const code = view.getUint32(i * stride + c * 4, true);
        if (code === 0) break;
        s += String.fromCodePoint(code);
      }
      strings.push(s);
    }
    return { shape, descr, data: strings };
  }
  throw new Error(`Unsupported .npy dtype: ${descr}`);
}

export interface AnatomicalIndices {
  skin: Uint32Array;
  eyeInteriors: Uint32Array;
  eyeExteriors: Uint32Array;
  oral: Uint32Array;
}

export interface GNMVertexMasks {
  skin: Float32Array;
  upperLip: Float32Array;
  lowerLip: Float32Array;
  scleras: Float32Array;
  irises: Float32Array;
  pupils: Float32Array;
  eyeInteriors: Float32Array;
  eyeExteriors: Float32Array;
  teeth: Float32Array;
  gums: Float32Array;
  tongue: Float32Array;
}

export interface GNMHeadModel {
  version: string;
  variant: string;
  vertexCount: number;
  identityDim: number;
  expressionDim: number;
  numJoints: number;
  templateVertices: Float32Array; // [V * 3]
  templateJointPositions: Float32Array; // [J * 3]
  jointParentIndices: Int32Array; // [J]
  jointNames: string[];
  skinningWeights: Float32Array; // [J * V]
  identityBasis: Float32Array; // [I * V * 3]
  identityNames: string[];
  jointIdentityBasis: Float32Array; // [I * J * 3]
  expressionBasis: Float32Array; // [E * V * 3]
  expressionNames: string[];
  expressionIndex: Map<string, number>;
  triangles: Uint32Array; // [F * 3]
  anatomicalIndices: AnatomicalIndices;
  masks: GNMVertexMasks;
  center: [number, number, number];
  /** Evaluates deformed & skinned vertex positions into `out` (length V * 3). */
  evaluate: (
    identity: Float32Array | number[],
    expression: Float32Array | number[],
    jointRotations: [number, number, number][], // axis-angle per joint (neck, head, left_eye, right_eye)
    out: Float32Array
  ) => void;
}

/** Lightweight serializable metadata safe to store in React state/props. */
export interface GNMHeadMeta {
  version: string;
  variant: string;
  vertexCount: number;
  identityDim: number;
  expressionDim: number;
  numJoints: number;
  jointNames: string[];
  identityNames: string[];
  expressionNames: string[];
}

export function getGNMHeadMeta(model: GNMHeadModel): GNMHeadMeta {
  return {
    version: model.version,
    variant: model.variant,
    vertexCount: model.vertexCount,
    identityDim: model.identityDim,
    expressionDim: model.expressionDim,
    numJoints: model.numJoints,
    jointNames: model.jointNames,
    identityNames: model.identityNames,
    expressionNames: model.expressionNames,
  };
}

// Reusable scratch buffers for zero-GC LBS evaluation
function axisAngleToMat3(
  rx: number,
  ry: number,
  rz: number,
  out: Float32Array
): void {
  const angleSq = rx * rx + ry * ry + rz * rz;
  if (angleSq < 1e-12) {
    out[0] = 1; out[1] = 0; out[2] = 0;
    out[3] = 0; out[4] = 1; out[5] = 0;
    out[6] = 0; out[7] = 0; out[8] = 1;
    return;
  }
  const angle = Math.sqrt(angleSq);
  const inv = 1 / angle;
  const kx = rx * inv;
  const ky = ry * inv;
  const kz = rz * inv;
  const s = Math.sin(angle);
  const c = Math.cos(angle);
  const t = 1 - c;

  out[0] = c + kx * kx * t;
  out[1] = kx * ky * t - kz * s;
  out[2] = kx * kz * t + ky * s;
  out[3] = ky * kx * t + kz * s;
  out[4] = c + ky * ky * t;
  out[5] = ky * kz * t - kx * s;
  out[6] = kz * kx * t - ky * s;
  out[7] = kz * ky * t + kx * s;
  out[8] = c + kz * kz * t;
}

function mulMat3(a: Float32Array, b: Float32Array, out: Float32Array): void {
  const a00 = a[0], a01 = a[1], a02 = a[2];
  const a10 = a[3], a11 = a[4], a12 = a[5];
  const a20 = a[6], a21 = a[7], a22 = a[8];
  const b00 = b[0], b01 = b[1], b02 = b[2];
  const b10 = b[3], b11 = b[4], b12 = b[5];
  const b20 = b[6], b21 = b[7], b22 = b[8];
  out[0] = a00 * b00 + a01 * b10 + a02 * b20;
  out[1] = a00 * b01 + a01 * b11 + a02 * b21;
  out[2] = a00 * b02 + a01 * b12 + a02 * b22;
  out[3] = a10 * b00 + a11 * b10 + a12 * b20;
  out[4] = a10 * b01 + a11 * b11 + a12 * b21;
  out[5] = a10 * b02 + a11 * b12 + a12 * b22;
  out[6] = a20 * b00 + a21 * b10 + a22 * b20;
  out[7] = a20 * b01 + a21 * b11 + a22 * b21;
  out[8] = a20 * b02 + a21 * b12 + a22 * b22;
}

let cachedModelPromise: Promise<GNMHeadModel> | null = null;
let cachedModelInstance: GNMHeadModel | null = null;

/** Returns the already-loaded GNM model singleton without passing TypedArrays through React props. */
export function getLoadedGNMHeadModel(): GNMHeadModel | null {
  return cachedModelInstance;
}

const GNM_CHUNK_BYTES = 8 * 1024 * 1024; // 8 MiB (well under 32 MiB proxy cap)
const GNM_CDN_FALLBACK_URL =
  "https://huggingface.co/google/gnm-v4/resolve/main/v4_0/gnm_openxr_head.npz";

async function fetchDirectWithProgress(
  url: string,
  onProgress?: (loaded: number, total: number) => void
): Promise<Uint8Array> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to fetch GNM v4.0 model (${res.status})`);
  }

  const totalBytes = Number(res.headers.get("content-length") || 0);
  if (res.body && onProgress && totalBytes > 0) {
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let received = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        received += value.byteLength;
        onProgress(received, totalBytes);
      }
    }
    const combined = new Uint8Array(received);
    let offset = 0;
    for (const chunk of chunks) {
      combined.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return combined;
  }

  return new Uint8Array(await res.arrayBuffer());
}

async function fetchChunkedFromApi(
  url: string,
  onProgress?: (loaded: number, total: number) => void
): Promise<Uint8Array> {
  const sep = url.includes("?") ? "&" : "?";
  const metaRes = await fetch(`${url}${sep}meta=1`);
  if (!metaRes.ok) {
    throw new Error(`Failed to fetch GNM v4.0 metadata (${metaRes.status})`);
  }
  const meta = (await metaRes.json()) as { size?: number };
  const totalBytes = Number(meta.size || 0);
  if (!totalBytes || !Number.isFinite(totalBytes)) {
    throw new Error("Invalid GNM v4.0 model size metadata");
  }

  const buffer = new Uint8Array(totalBytes);
  let loaded = 0;

  for (let start = 0; start < totalBytes; start += GNM_CHUNK_BYTES) {
    const end = Math.min(totalBytes - 1, start + GNM_CHUNK_BYTES - 1);
    const chunkRes = await fetch(`${url}${sep}start=${start}&end=${end}`);
    if (!chunkRes.ok) {
      throw new Error(`Failed to fetch GNM v4.0 chunk ${start}-${end} (${chunkRes.status})`);
    }
    const chunk = new Uint8Array(await chunkRes.arrayBuffer());
    buffer.set(chunk, start);
    loaded += chunk.byteLength;
    onProgress?.(Math.min(loaded, totalBytes), totalBytes);
  }

  return buffer;
}

export function loadGNMHeadModel(
  url = "/api/gnm-model",
  onProgress?: (loaded: number, total: number) => void
): Promise<GNMHeadModel> {
  if (cachedModelPromise) return cachedModelPromise;

  cachedModelPromise = (async () => {
    let buffer: Uint8Array;
    const isAbsoluteExternal = /^https?:\/\//i.test(url);

    if (isAbsoluteExternal) {
      buffer = await fetchDirectWithProgress(url, onProgress);
    } else {
      try {
        buffer = await fetchChunkedFromApi(url, onProgress);
      } catch (chunkErr) {
        console.warn("Chunked /api/gnm-model fetch failed, falling back to Hugging Face CDN:", chunkErr);
        buffer = await fetchDirectWithProgress(GNM_CDN_FALLBACK_URL, onProgress);
      }
    }

    const archive = unzipSync(buffer, {
      filter: (file) =>
        file.name === "version.npy" ||
        file.name === "variant.npy" ||
        file.name === "template_vertex_positions.npy" ||
        file.name === "template_joint_positions.npy" ||
        file.name === "joint_parent_indices.npy" ||
        file.name === "joint_names.npy" ||
        file.name === "skinning_weights.npy" ||
        file.name === "vertex_identity_basis.npy" ||
        file.name === "identity_names.npy" ||
        file.name === "joint_identity_basis.npy" ||
        file.name === "expression_basis.npy" ||
        file.name === "expression_names.npy" ||
        file.name === "triangles.npy" ||
        file.name === "vertex_group_names.npy" ||
        file.name === "vertex_groups.npy",
    });

    const getF32 = (name: string) => parseNpy(archive[name]).data as Float32Array;
    const getI32 = (name: string) => parseNpy(archive[name]).data as Int32Array;
    const getStr = (name: string) => parseNpy(archive[name]).data as string[];

    const versionArr = getStr("version.npy");
    const variantArr = getStr("variant.npy");
    const templateMeta = parseNpy(archive["template_vertex_positions.npy"]);
    const vertexCount = templateMeta.shape[0];
    const templateVertices = templateMeta.data as Float32Array;

    const templateJointPositions = getF32("template_joint_positions.npy");
    const jointParentIndices = getI32("joint_parent_indices.npy");
    const jointNames = getStr("joint_names.npy");
    const numJoints = jointNames.length;
    const skinningWeights = getF32("skinning_weights.npy");

    const idMeta = parseNpy(archive["vertex_identity_basis.npy"]);
    const identityDim = idMeta.shape[0];
    const identityBasis = idMeta.data as Float32Array;
    const identityNames = getStr("identity_names.npy");
    const jointIdentityBasis = getF32("joint_identity_basis.npy");

    const exprMeta = parseNpy(archive["expression_basis.npy"]);
    const expressionDim = exprMeta.shape[0];
    const expressionBasis = exprMeta.data as Float32Array;
    const expressionNames = getStr("expression_names.npy");
    const expressionIndex = new Map<string, number>();
    expressionNames.forEach((name, idx) => expressionIndex.set(name, idx));

    const triI32 = getI32("triangles.npy");
    const triangles = new Uint32Array(triI32.length);
    for (let i = 0; i < triI32.length; i++) {
      triangles[i] = triI32[i];
    }

    const vgNames = getStr("vertex_group_names.npy");
    const vgRaw = getF32("vertex_groups.npy");
    const getGroup = (name: string): Float32Array => {
      const idx = vgNames.indexOf(name);
      if (idx < 0) return new Float32Array(vertexCount);
      return vgRaw.subarray(idx * vertexCount, (idx + 1) * vertexCount);
    };

    const masks: GNMVertexMasks = {
      skin: new Float32Array(getGroup("skin")),
      upperLip: new Float32Array(getGroup("upper_lip")),
      lowerLip: new Float32Array(getGroup("lower_lip")),
      scleras: new Float32Array(getGroup("scleras")),
      irises: new Float32Array(getGroup("irises")),
      pupils: new Float32Array(getGroup("pupils")),
      eyeInteriors: new Float32Array(getGroup("eye_interiors")),
      eyeExteriors: new Float32Array(getGroup("eye_exteriors")),
      teeth: new Float32Array(getGroup("teeth")),
      gums: new Float32Array(getGroup("gums")),
      tongue: new Float32Array(getGroup("tongue")),
    };

    // Partition triangles cleanly across the 4 anatomical layers
    const skinTris: number[] = [];
    const eyeIntTris: number[] = [];
    const eyeExtTris: number[] = [];
    const oralTris: number[] = [];

    for (let t = 0; t < triangles.length; t += 3) {
      const a = triangles[t];
      const b = triangles[t + 1];
      const c = triangles[t + 2];
      if (masks.eyeExteriors[a] + masks.eyeExteriors[b] + masks.eyeExteriors[c] > 1.5) {
        eyeExtTris.push(a, b, c);
      } else if (masks.eyeInteriors[a] + masks.eyeInteriors[b] + masks.eyeInteriors[c] > 1.5) {
        eyeIntTris.push(a, b, c);
      } else if (
        masks.teeth[a] + masks.gums[a] + masks.tongue[a] > 0.5 &&
        masks.teeth[b] + masks.gums[b] + masks.tongue[b] > 0.5 &&
        masks.teeth[c] + masks.gums[c] + masks.tongue[c] > 0.5
      ) {
        oralTris.push(a, b, c);
      } else {
        skinTris.push(a, b, c);
      }
    }

    const anatomicalIndices: AnatomicalIndices = {
      skin: new Uint32Array(skinTris),
      eyeInteriors: new Uint32Array(eyeIntTris),
      eyeExteriors: new Uint32Array(eyeExtTris),
      oral: new Uint32Array(oralTris),
    };

    // Compute template bounding box center for framing
    let minX = Infinity, maxX = -Infinity;
    let minY = Infinity, maxY = -Infinity;
    let minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < vertexCount; i++) {
      const x = templateVertices[i * 3];
      const y = templateVertices[i * 3 + 1];
      const z = templateVertices[i * 3 + 2];
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
    const center: [number, number, number] = [
      (minX + maxX) * 0.5,
      (minY + maxY) * 0.5,
      (minZ + maxZ) * 0.5,
    ];

    // Pre-allocated scratch buffers for fast per-frame forward evaluation
    const vStride = vertexCount * 3;
    const jStride = numJoints * 3;
    const restVertices = new Float32Array(vStride);
    const restJoints = new Float32Array(jStride);
    const localRotMats = Array.from({ length: numJoints }, () => new Float32Array(9));
    const worldRotMats = Array.from({ length: numJoints }, () => new Float32Array(9));
    const worldJointPos = new Float32Array(jStride);
    // Relative skinning transforms: v' = R_j * v + t_j
    const relTranslations = new Float32Array(jStride);

    const evaluate = (
      identity: Float32Array | number[],
      expression: Float32Array | number[],
      jointRotations: [number, number, number][],
      out: Float32Array
    ) => {
      // 1. Neutral template
      restVertices.set(templateVertices);
      restJoints.set(templateJointPositions);

      // 2. Apply active identity components (skip zeros for speed)
      const idLen = Math.min(identityDim, identity.length);
      for (let k = 0; k < idLen; k++) {
        const w = identity[k];
        if (Math.abs(w) < 1e-5) continue;
        const base = k * vStride;
        for (let i = 0; i < vStride; i++) {
          restVertices[i] += w * identityBasis[base + i];
        }
        const jBase = k * jStride;
        for (let j = 0; j < jStride; j++) {
          restJoints[j] += w * jointIdentityBasis[jBase + j];
        }
      }

      // 3. Apply active OpenXR expression blendshapes (skip zeros for speed)
      const exprLen = Math.min(expressionDim, expression.length);
      for (let k = 0; k < exprLen; k++) {
        const w = expression[k];
        if (Math.abs(w) < 1e-5) continue;
        const base = k * vStride;
        for (let i = 0; i < vStride; i++) {
          restVertices[i] += w * expressionBasis[base + i];
        }
      }

      // 4. Forward kinematics for the 4 joints (neck -> head -> left_eye, right_eye)
      let anyRotation = false;
      for (let j = 0; j < numJoints; j++) {
        const rot = jointRotations[j] || [0, 0, 0];
        if (Math.abs(rot[0]) + Math.abs(rot[1]) + Math.abs(rot[2]) > 1e-5) {
          anyRotation = true;
        }
        axisAngleToMat3(rot[0], rot[1], rot[2], localRotMats[j]);

        const parent = jointParentIndices[j];
        const jx = restJoints[j * 3];
        const jy = restJoints[j * 3 + 1];
        const jz = restJoints[j * 3 + 2];

        if (parent < 0) {
          worldRotMats[j].set(localRotMats[j]);
          worldJointPos[j * 3] = jx;
          worldJointPos[j * 3 + 1] = jy;
          worldJointPos[j * 3 + 2] = jz;
        } else {
          mulMat3(worldRotMats[parent], localRotMats[j], worldRotMats[j]);
          const pr = worldRotMats[parent];
          const lx = jx - restJoints[parent * 3];
          const ly = jy - restJoints[parent * 3 + 1];
          const lz = jz - restJoints[parent * 3 + 2];
          worldJointPos[j * 3] = worldJointPos[parent * 3] + pr[0] * lx + pr[1] * ly + pr[2] * lz;
          worldJointPos[j * 3 + 1] = worldJointPos[parent * 3 + 1] + pr[3] * lx + pr[4] * ly + pr[5] * lz;
          worldJointPos[j * 3 + 2] = worldJointPos[parent * 3 + 2] + pr[6] * lx + pr[7] * ly + pr[8] * lz;
        }

        const wr = worldRotMats[j];
        relTranslations[j * 3] =
          worldJointPos[j * 3] - (wr[0] * jx + wr[1] * jy + wr[2] * jz);
        relTranslations[j * 3 + 1] =
          worldJointPos[j * 3 + 1] - (wr[3] * jx + wr[4] * jy + wr[5] * jz);
        relTranslations[j * 3 + 2] =
          worldJointPos[j * 3 + 2] - (wr[6] * jx + wr[7] * jy + wr[8] * jz);
      }

      // 5. Fast path when no joints are rotated
      if (!anyRotation) {
        out.set(restVertices);
        return;
      }

      // 6. Linear Blend Skinning (LBS)
      for (let v = 0; v < vertexCount; v++) {
        const vx = restVertices[v * 3];
        const vy = restVertices[v * 3 + 1];
        const vz = restVertices[v * 3 + 2];
        let sx = 0;
        let sy = 0;
        let sz = 0;
        for (let j = 0; j < numJoints; j++) {
          const w = skinningWeights[j * vertexCount + v];
          if (w < 1e-6) continue;
          const wr = worldRotMats[j];
          const tx = relTranslations[j * 3];
          const ty = relTranslations[j * 3 + 1];
          const tz = relTranslations[j * 3 + 2];
          sx += w * (wr[0] * vx + wr[1] * vy + wr[2] * vz + tx);
          sy += w * (wr[3] * vx + wr[4] * vy + wr[5] * vz + ty);
          sz += w * (wr[6] * vx + wr[7] * vy + wr[8] * vz + tz);
        }
        out[v * 3] = sx;
        out[v * 3 + 1] = sy;
        out[v * 3 + 2] = sz;
      }
    };

    const instance: GNMHeadModel = {
      version: versionArr[0] || "4.0",
      variant: variantArr[0] || "openxr_head",
      vertexCount,
      identityDim,
      expressionDim,
      numJoints,
      templateVertices,
      templateJointPositions,
      jointParentIndices,
      jointNames,
      skinningWeights,
      identityBasis,
      identityNames,
      jointIdentityBasis,
      expressionBasis,
      expressionNames,
      expressionIndex,
      triangles,
      anatomicalIndices,
      masks,
      center,
      evaluate,
    };
    cachedModelInstance = instance;
    return instance;
  })().catch((err) => {
    cachedModelPromise = null;
    cachedModelInstance = null;
    throw err;
  });

  return cachedModelPromise;
}
