import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { getLoadedGNMHeadModel, type GNMHeadModel } from "../modules/visual-manifestation/gnm_loader";
import { LipSyncData } from "../modules/expression-layer/expression_manager";
import {
  DEFAULT_APPEARANCE,
  EXPRESSION_PRESETS,
  GNMAppearanceConfig,
} from "../modules/visual-manifestation/gnm_appearance";
import GNMHairMesh from "./GNMHairMesh";

export interface GNMAvatarMeshProps {
  transparency?: number;
  isSpeaking?: boolean;
  isThinking?: boolean;
  lipSyncData?: LipSyncData | null;
  ttsEnabled?: boolean;
  appearance?: GNMAppearanceConfig;
  scale?: number;
}

function buildVertexColors(
  model: GNMHeadModel,
  appearance: GNMAppearanceConfig,
  target: "skin" | "eye" | "oral"
): Float32Array {
  const n = model.vertexCount;
  const colors = new Float32Array(n * 3);
  const { upperLip, lowerLip, irises, pupils, teeth, tongue } = model.masks;

  const skinBase = new THREE.Color(appearance.skinColor);
  const lipColor = new THREE.Color(appearance.lipColor);
  const scleraColor = new THREE.Color(appearance.scleraColor);
  const irisColor = new THREE.Color(appearance.irisColor);
  const pupilColor = new THREE.Color(appearance.pupilColor);
  const teethColor = new THREE.Color(appearance.teethColor);
  const gumsColor = new THREE.Color(appearance.gumsColor);
  const tongueColor = new THREE.Color(appearance.tongueColor);

  const tmp = new THREE.Color();

  for (let i = 0; i < n; i++) {
    if (target === "skin") {
      const lipW = Math.min(1, upperLip[i] + lowerLip[i]);
      tmp.copy(skinBase).lerp(lipColor, lipW * appearance.lipStrength);
    } else if (target === "eye") {
      tmp.copy(scleraColor);
      if (irises[i] > 0.05) tmp.lerp(irisColor, Math.min(1, irises[i]));
      if (pupils[i] > 0.05) tmp.lerp(pupilColor, Math.min(1, pupils[i]));
    } else {
      tmp.copy(gumsColor);
      if (teeth[i] > 0.05) tmp.lerp(teethColor, Math.min(1, teeth[i]));
      if (tongue[i] > 0.05) tmp.lerp(tongueColor, Math.min(1, tongue[i]));
    }
    colors[i * 3] = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
  }

  return colors;
}

function computeSmoothNormals(
  positions: Float32Array,
  indices: Uint32Array,
  normalsOut: Float32Array
): void {
  normalsOut.fill(0);
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t] * 3;
    const b = indices[t + 1] * 3;
    const c = indices[t + 2] * 3;

    const ax = positions[a];
    const ay = positions[a + 1];
    const az = positions[a + 2];

    const e1x = positions[b] - ax;
    const e1y = positions[b + 1] - ay;
    const e1z = positions[b + 2] - az;

    const e2x = positions[c] - ax;
    const e2y = positions[c + 1] - ay;
    const e2z = positions[c + 2] - az;

    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;

    normalsOut[a] += nx;
    normalsOut[a + 1] += ny;
    normalsOut[a + 2] += nz;

    normalsOut[b] += nx;
    normalsOut[b + 1] += ny;
    normalsOut[b + 2] += nz;

    normalsOut[c] += nx;
    normalsOut[c + 1] += ny;
    normalsOut[c + 2] += nz;
  }

  for (let i = 0; i < normalsOut.length; i += 3) {
    const nx = normalsOut[i];
    const ny = normalsOut[i + 1];
    const nz = normalsOut[i + 2];
    const lenSq = nx * nx + ny * ny + nz * nz;
    if (lenSq > 1e-12) {
      const inv = 1 / Math.sqrt(lenSq);
      normalsOut[i] = nx * inv;
      normalsOut[i + 1] = ny * inv;
      normalsOut[i + 2] = nz * inv;
    } else {
      normalsOut[i] = 0;
      normalsOut[i + 1] = 0;
      normalsOut[i + 2] = 1;
    }
  }
}

export default function GNMAvatarMesh({
  transparency = 1,
  isSpeaking = false,
  isThinking = false,
  lipSyncData = null,
  ttsEnabled = false,
  appearance = DEFAULT_APPEARANCE,
  scale = 8.2,
}: GNMAvatarMeshProps) {
  const model = getLoadedGNMHeadModel();
  if (!model) {
    throw new Error("GNM model must be loaded before rendering GNMAvatarMesh");
  }
  const speakStartRef = useRef<number>(0);
  const blinkTimerRef = useRef<number>(2.5);
  const blinkPhaseRef = useRef<number>(-1);

  const curIdentityRef = useRef<Float32Array>(new Float32Array(model.identityDim));
  const targetIdentityRef = useRef<Float32Array>(new Float32Array(model.identityDim));
  const curExprRef = useRef<Float32Array>(new Float32Array(model.expressionDim));
  const targetExprRef = useRef<Float32Array>(new Float32Array(model.expressionDim));
  const rotStateRef = useRef<[number, number, number][]>([
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ]);
  const hairGroupRef = useRef<THREE.Group | null>(null);
  const fkScratchRef = useRef({
    axis: new THREE.Vector3(),
    qNeck: new THREE.Quaternion(),
    qHead: new THREE.Quaternion(),
    qWorld: new THREE.Quaternion(),
    j0: new THREE.Vector3(),
    j1: new THREE.Vector3(),
    offset: new THREE.Vector3(),
  });

  // Shared position + normal attributes across all 4 anatomical layers
  const sharedBuffers = useMemo(() => {
    const positions = new Float32Array(model.vertexCount * 3);
    const normals = new Float32Array(model.vertexCount * 3);
    model.evaluate(
      new Float32Array(model.identityDim),
      new Float32Array(model.expressionDim),
      [
        [0, 0, 0],
        [0, 0, 0],
        [0, 0, 0],
        [0, 0, 0],
      ],
      positions
    );
    computeSmoothNormals(positions, model.triangles, normals);

    const posAttr = new THREE.BufferAttribute(positions, 3);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    const normAttr = new THREE.BufferAttribute(normals, 3);
    normAttr.setUsage(THREE.DynamicDrawUsage);

    const makeGeo = (indexArr: Uint32Array) => {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", posAttr);
      geo.setAttribute("normal", normAttr);
      geo.setIndex(new THREE.BufferAttribute(indexArr, 1));
      geo.computeBoundingSphere();
      return geo;
    };

    return {
      positions,
      normals,
      posAttr,
      normAttr,
      skinGeo: makeGeo(model.anatomicalIndices.skin),
      eyeIntGeo: makeGeo(model.anatomicalIndices.eyeInteriors),
      eyeExtGeo: makeGeo(model.anatomicalIndices.eyeExteriors),
      oralGeo: makeGeo(model.anatomicalIndices.oral),
    };
  }, [model]);

  // Update vertex colors whenever any color property changes
  useEffect(() => {
    const skinColors = buildVertexColors(model, appearance, "skin");
    const eyeColors = buildVertexColors(model, appearance, "eye");
    const oralColors = buildVertexColors(model, appearance, "oral");

    sharedBuffers.skinGeo.setAttribute("color", new THREE.BufferAttribute(skinColors, 3));
    sharedBuffers.eyeIntGeo.setAttribute("color", new THREE.BufferAttribute(eyeColors, 3));
    sharedBuffers.oralGeo.setAttribute("color", new THREE.BufferAttribute(oralColors, 3));
  }, [
    model,
    sharedBuffers,
    appearance.skinColor,
    appearance.lipColor,
    appearance.lipStrength,
    appearance.scleraColor,
    appearance.irisColor,
    appearance.pupilColor,
    appearance.teethColor,
    appearance.gumsColor,
    appearance.tongueColor,
  ]);

  // Dispose geometries on unmount
  useEffect(() => {
    return () => {
      sharedBuffers.skinGeo.dispose();
      sharedBuffers.eyeIntGeo.dispose();
      sharedBuffers.eyeExtGeo.dispose();
      sharedBuffers.oralGeo.dispose();
    };
  }, [sharedBuffers]);

  // Sync identity target array when identityCoeffs change
  useEffect(() => {
    const target = targetIdentityRef.current;
    target.fill(0);
    for (const [idxStr, val] of Object.entries(appearance.identityCoeffs)) {
      const idx = Number(idxStr);
      if (Number.isInteger(idx) && idx >= 0 && idx < target.length && Number.isFinite(val)) {
        target[idx] = val;
      }
    }
  }, [appearance.identityCoeffs]);

  useEffect(() => {
    if (isSpeaking && lipSyncData) {
      speakStartRef.current = performance.now();
    }
  }, [isSpeaking, lipSyncData]);

  useFrame((state, rawDelta) => {
    const delta = Math.min(rawDelta, 0.05);
    const t = state.clock.getElapsedTime();
    const dampFast = 1 - Math.exp(-14 * delta);
    const dampSmooth = 1 - Math.exp(-6 * delta);

    // 1. Damp identity weights
    const curId = curIdentityRef.current;
    const tgtId = targetIdentityRef.current;
    for (let i = 0; i < curId.length; i++) {
      curId[i] += (tgtId[i] - curId[i]) * dampSmooth;
    }

    // 2. Build target expression vector
    const tgtExpr = targetExprRef.current;
    tgtExpr.fill(0);

    const setExpr = (name: string, val: number) => {
      const idx = model.expressionIndex.get(name);
      if (idx !== undefined) {
        tgtExpr[idx] = Math.max(0, Math.min(1, tgtExpr[idx] + val));
      }
    };

    const presetWeights = EXPRESSION_PRESETS[appearance.expressionPreset];
    if (presetWeights) {
      for (const [name, val] of Object.entries(presetWeights)) {
        setExpr(name, val);
      }
    }

    for (const [name, val] of Object.entries(appearance.expressions)) {
      if (val > 0.001) {
        const idx = model.expressionIndex.get(name);
        if (idx !== undefined) {
          tgtExpr[idx] = Math.max(0, Math.min(1, val));
        }
      }
    }

    // Natural blinking
    if (appearance.autoBlink) {
      blinkTimerRef.current -= delta;
      if (blinkTimerRef.current <= 0 && blinkPhaseRef.current < 0) {
        blinkPhaseRef.current = 0;
        blinkTimerRef.current = 2.8 + (Math.sin(t * 1.7) * 0.5 + 0.5) * 2.4;
      }
      if (blinkPhaseRef.current >= 0) {
        blinkPhaseRef.current += delta * 6.5;
        const blink = Math.sin(blinkPhaseRef.current * Math.PI);
        if (blinkPhaseRef.current >= 1) {
          blinkPhaseRef.current = -1;
        } else {
          setExpr("eyes_closed_l", blink * 0.95);
          setExpr("eyes_closed_r", blink * 0.95);
        }
      }
    }

    // Thinking expression
    if (isThinking) {
      const thinkPulse = 0.55 + Math.sin(t * 2.6) * 0.15;
      setExpr("brow_lowerer_l", thinkPulse * 0.65);
      setExpr("brow_lowerer_r", thinkPulse * 0.65);
      setExpr("lip_pressor_l", 0.25);
      setExpr("lip_pressor_r", 0.25);
    }

    // Speaking lip-sync driven by GNM OpenXR mouth & jaw shapes
    if (isSpeaking && ttsEnabled) {
      let amp = 0;
      let elapsedSec = 0;
      if (lipSyncData && lipSyncData.visemes.length > 0) {
        const elapsedMs = performance.now() - speakStartRef.current;
        elapsedSec = elapsedMs * 0.001;
        const currentViseme = lipSyncData.visemes.find(
          (v) => v.time <= elapsedMs && v.time + 110 > elapsedMs
        );
        amp = currentViseme ? Math.min(1, currentViseme.value) : 0.15;
      } else {
        amp = Math.max(0, Math.sin(t * 12) * 0.5 + 0.3);
        elapsedSec = t;
      }

      const vowel = Math.sin(elapsedSec * 7.3) * 0.5 + 0.5;
      const round = Math.sin(elapsedSec * 5.1 + 1.4) * 0.5 + 0.5;
      setExpr("jaw_drop", amp * (0.45 + 0.35 * vowel));
      setExpr("lower_lip_depressor_l", amp * 0.35 * vowel);
      setExpr("lower_lip_depressor_r", amp * 0.35 * vowel);
      setExpr("upper_lip_raiser_l", amp * 0.2 * (1 - round));
      setExpr("upper_lip_raiser_r", amp * 0.2 * (1 - round));
      setExpr("lip_funneler_lt", amp * 0.45 * round);
      setExpr("lip_funneler_lb", amp * 0.45 * round);
      setExpr("lip_funneler_rt", amp * 0.45 * round);
      setExpr("lip_funneler_rb", amp * 0.45 * round);
      setExpr("lip_pucker_l", amp * 0.25 * round);
      setExpr("lip_pucker_r", amp * 0.25 * round);
      setExpr("lip_stretcher_l", amp * 0.3 * (1 - round));
      setExpr("lip_stretcher_r", amp * 0.3 * (1 - round));
      setExpr("tongue_up", amp * 0.2 * (1 - vowel));
    }

    const curExpr = curExprRef.current;
    for (let i = 0; i < curExpr.length; i++) {
      curExpr[i] += (tgtExpr[i] - curExpr[i]) * dampFast;
    }

    // 3. Real 4-joint head/neck/gaze rotations
    const px = appearance.followPointer ? THREE.MathUtils.clamp(state.pointer.x, -1, 1) : 0;
    const py = appearance.followPointer ? THREE.MathUtils.clamp(state.pointer.y, -1, 1) : 0;

    const thinkYaw = isThinking ? 0.14 : 0;
    const thinkPitch = isThinking ? -0.07 : 0;
    const speakNod = isSpeaking && ttsEnabled ? Math.sin(t * 6.5) * 0.035 : 0;
    const idleYaw = appearance.followPointer ? Math.sin(t * 0.45) * 0.04 : 0;
    const idlePitch = appearance.followPointer ? Math.sin(t * 0.7) * 0.02 : 0;

    const tgtNeck: [number, number, number] = [
      idlePitch * 0.4 - py * 0.05 + appearance.headPitch * 0.35,
      idleYaw * 0.4 + px * 0.09 + thinkYaw * 0.4 + appearance.headYaw * 0.35,
      Math.sin(t * 0.3) * 0.015,
    ];
    const tgtHead: [number, number, number] = [
      idlePitch * 0.6 - py * 0.1 + thinkPitch + speakNod + appearance.headPitch * 0.65,
      idleYaw * 0.6 + px * 0.16 + thinkYaw * 0.6 + appearance.headYaw * 0.65,
      isThinking ? 0.06 : Math.sin(t * 0.35 + 1.0) * 0.018,
    ];
    const eyePitch = -py * 0.18 + (isThinking ? -0.14 : 0) + appearance.gazeY * 0.4;
    const eyeYaw = px * 0.24 + (isThinking ? 0.18 : 0) + appearance.gazeX * 0.45;
    const tgtEye: [number, number, number] = [eyePitch, eyeYaw, 0];

    const rots = rotStateRef.current;
    const targets = [tgtNeck, tgtHead, tgtEye, tgtEye];
    for (let j = 0; j < 4; j++) {
      rots[j][0] += (targets[j][0] - rots[j][0]) * dampSmooth;
      rots[j][1] += (targets[j][1] - rots[j][1]) * dampSmooth;
      rots[j][2] += (targets[j][2] - rots[j][2]) * dampSmooth;
    }

    // 4. Evaluate GNM model & update smooth vertex normals
    model.evaluate(curId, curExpr, rots, sharedBuffers.positions);
    computeSmoothNormals(sharedBuffers.positions, model.triangles, sharedBuffers.normals);
    sharedBuffers.posAttr.needsUpdate = true;
    sharedBuffers.normAttr.needsUpdate = true;

    // 5. Lock hair group directly to real GNM head joint FK transform (zero-GC)
    const hairGroup = hairGroupRef.current;
    if (hairGroup) {
      const s = fkScratchRef.current;
      const setAxisAngleQuat = (r: [number, number, number], q: THREE.Quaternion) => {
        const len = Math.hypot(r[0], r[1], r[2]);
        if (len < 1e-6) {
          q.identity();
        } else {
          s.axis.set(r[0] / len, r[1] / len, r[2] / len);
          q.setFromAxisAngle(s.axis, len);
        }
      };

      s.j0.set(
        model.templateJointPositions[0],
        model.templateJointPositions[1],
        model.templateJointPositions[2]
      );
      s.j1.set(
        model.templateJointPositions[3],
        model.templateJointPositions[4],
        model.templateJointPositions[5]
      );
      const jStride = model.numJoints * 3;
      for (let k = 0; k < curId.length; k++) {
        const w = curId[k];
        if (Math.abs(w) < 1e-5) continue;
        const jBase = k * jStride;
        s.j0.x += w * model.jointIdentityBasis[jBase];
        s.j0.y += w * model.jointIdentityBasis[jBase + 1];
        s.j0.z += w * model.jointIdentityBasis[jBase + 2];
        s.j1.x += w * model.jointIdentityBasis[jBase + 3];
        s.j1.y += w * model.jointIdentityBasis[jBase + 4];
        s.j1.z += w * model.jointIdentityBasis[jBase + 5];
      }

      setAxisAngleQuat(rots[0], s.qNeck);
      setAxisAngleQuat(rots[1], s.qHead);
      s.qWorld.copy(s.qNeck).multiply(s.qHead);
      s.offset.copy(s.j1).sub(s.j0).applyQuaternion(s.qNeck);

      hairGroup.position.copy(s.j0).add(s.offset);
      hairGroup.quaternion.copy(s.qWorld);
    }
  });

  const isTransparent = transparency < 0.995;
  const [cx, cy, cz] = model.center;

  return (
    <group
      scale={[scale, scale, scale]}
      position={[-cx * scale, -cy * scale + 0.06, -cz * scale]}
    >
      {/* Skin, lips, cranial & neck mesh */}
      <mesh geometry={sharedBuffers.skinGeo} castShadow receiveShadow>
        <meshPhysicalMaterial
          vertexColors
          roughness={appearance.roughness}
          metalness={appearance.metalness}
          clearcoat={appearance.clearcoat}
          clearcoatRoughness={Math.max(0.08, appearance.roughness * 0.7)}
          sheen={appearance.sheen}
          sheenColor={appearance.sheenColor}
          emissive={
            appearance.metalness > 0.3
              ? isThinking
                ? "#312e81"
                : "#101428"
              : "#000000"
          }
          emissiveIntensity={appearance.metalness > 0.3 ? (isThinking ? 0.6 : 0.18) : 0}
          transparent={isTransparent}
          opacity={transparency}
        />
      </mesh>

      {/* Optional topological wireframe overlay */}
      {appearance.showWireframe && (
        <mesh geometry={sharedBuffers.skinGeo} renderOrder={4}>
          <meshBasicMaterial
            color={appearance.wireframeColor}
            wireframe
            transparent
            opacity={0.28 * transparency}
            depthWrite={false}
          />
        </mesh>
      )}

      {/* Eye interiors: sclera, iris, pupil */}
      <mesh geometry={sharedBuffers.eyeIntGeo}>
        <meshPhysicalMaterial
          vertexColors
          roughness={0.14}
          metalness={appearance.eyeEmissive > 0.05 ? 0.2 : 0.0}
          clearcoat={0.9}
          clearcoatRoughness={0.08}
          emissive={appearance.eyeEmissive > 0.01 ? appearance.irisColor : "#000000"}
          emissiveIntensity={
            appearance.eyeEmissive * (isThinking ? 1.45 : 1.0)
          }
          transparent={isTransparent}
          opacity={transparency}
        />
      </mesh>

      {/* Transparent cornea shell */}
      {appearance.corneaOpacity > 0.005 && (
        <mesh geometry={sharedBuffers.eyeExtGeo} renderOrder={2}>
          <meshPhysicalMaterial
            color="#ffffff"
            roughness={0.03}
            metalness={0.0}
            clearcoat={1.0}
            clearcoatRoughness={0.02}
            ior={1.38}
            transparent
            opacity={appearance.corneaOpacity * transparency}
            depthWrite={false}
          />
        </mesh>
      )}

      {/* Oral cavity: teeth, gums, articulated tongue */}
      <mesh geometry={sharedBuffers.oralGeo}>
        <meshPhysicalMaterial
          vertexColors
          roughness={0.28}
          metalness={appearance.metalness * 0.45}
          clearcoat={0.35}
          clearcoatRoughness={0.2}
          transparent={isTransparent}
          opacity={transparency}
        />
      </mesh>

      {/* Procedural hairstyle locked to the real GNM head joint */}
      <group
        ref={hairGroupRef}
        position={[
          model.templateJointPositions[3] || 0,
          model.templateJointPositions[4] || 0.2099,
          model.templateJointPositions[5] || 0.0176,
        ]}
      >
        <GNMHairMesh
          hairStyle={appearance.hairStyle}
          hairColor={appearance.hairColor}
          hairHighlightColor={appearance.hairHighlightColor}
          hairRoughness={appearance.hairRoughness}
          hairScale={appearance.hairScale}
          identityCoeffs={appearance.identityCoeffs}
          transparency={transparency}
        />
      </group>
    </group>
  );
}
