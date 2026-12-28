import { Component, ReactNode, useEffect, useRef } from "react";
import * as THREE from "three";
import { getLoadedGNMHeadModel } from "../modules/visual-manifestation/gnm_loader";
import {
  BACKDROP_STYLES,
  DEFAULT_APPEARANCE,
  EXPRESSION_PRESETS,
  GNMAppearanceConfig,
  LIGHTING_PRESETS,
} from "../modules/visual-manifestation/gnm_appearance";
import { LipSyncData } from "../modules/expression-layer/expression_manager";

interface ErrorBoundaryState {
  hasError: boolean;
}

export class SceneErrorBoundary extends Component<
  { children: ReactNode; fallback?: ReactNode; onError?: (err: Error) => void },
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error) {
    this.props.onError?.(error);
  }

  render() {
    if (this.state.hasError) {
      return this.props.fallback ?? null;
    }
    return this.props.children;
  }
}

let cachedWebGLSupported: boolean | null = null;

/**
 * Safely probes whether the current browser environment can create a WebGL context
 * without letting Three.js throw or spam console errors.
 */
export function isWebGLAvailable(): boolean {
  if (cachedWebGLSupported !== null) return cachedWebGLSupported;
  if (typeof document === "undefined") {
    cachedWebGLSupported = false;
    return false;
  }
  try {
    const canvas = document.createElement("canvas");
    const opts: WebGLContextAttributes = {
      antialias: true,
      alpha: false,
      failIfMajorPerformanceCaveat: false,
    };
    const gl =
      (canvas.getContext("webgl2", opts) as WebGL2RenderingContext | null) ||
      (canvas.getContext("webgl", opts) as WebGLRenderingContext | null);
    if (!gl) {
      cachedWebGLSupported = false;
      return false;
    }
    const ok = !gl.isContextLost() && gl.getContextAttributes() !== null;
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    cachedWebGLSupported = ok;
    return ok;
  } catch {
    cachedWebGLSupported = false;
    return false;
  }
}

export interface GNMCanvas2DFallbackProps {
  modelReady: boolean;
  appearance?: GNMAppearanceConfig;
  transparency?: number;
  isSpeaking?: boolean;
  isThinking?: boolean;
  lipSyncData?: LipSyncData | null;
  ttsEnabled?: boolean;
  captureRef?: { current: (() => string | null) | null };
  resetSignal?: number;
}

/**
 * Interactive HTML5 2D Canvas renderer for the real Google GNM v4.0 OpenXR Head.
 * Automatically used when WebGL is disabled or unavailable so users can still
 * orbit, inspect, color, pose, and snapshot the live 17,821-vertex mesh.
 */
export default function GNMCanvas2DFallback({
  modelReady,
  appearance = DEFAULT_APPEARANCE,
  transparency = 1,
  isSpeaking = false,
  isThinking = false,
  lipSyncData = null,
  ttsEnabled = false,
  captureRef,
  resetSignal = 0,
}: GNMCanvas2DFallbackProps) {
  const model = modelReady ? getLoadedGNMHeadModel() : null;
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const orbitRef = useRef({ yaw: 0, pitch: 0.04, zoom: 1.0, dragging: false, lastX: 0, lastY: 0 });
  const pointerRef = useRef({ x: 0, y: 0 });
  const appearanceRef = useRef(appearance);
  const stateRef = useRef({ transparency, isSpeaking, isThinking, lipSyncData, ttsEnabled });
  const speakStartRef = useRef(0);

  appearanceRef.current = appearance;
  stateRef.current = { transparency, isSpeaking, isThinking, lipSyncData, ttsEnabled };

  useEffect(() => {
    if (isSpeaking && lipSyncData) speakStartRef.current = performance.now();
  }, [isSpeaking, lipSyncData]);

  useEffect(() => {
    orbitRef.current.yaw = 0;
    orbitRef.current.pitch = 0.04;
    orbitRef.current.zoom = 1.0;
  }, [resetSignal]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (captureRef) {
      captureRef.current = () => canvas.toDataURL("image/png");
    }
    return () => {
      if (captureRef) captureRef.current = null;
    };
  }, [captureRef]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let rafId = 0;
    let running = true;
    const startTime = performance.now();

    // Scratch buffers when model is ready
    const positions = model ? new Float32Array(model.vertexCount * 3) : null;
    const projX = model ? new Float32Array(model.vertexCount) : null;
    const projY = model ? new Float32Array(model.vertexCount) : null;
    const projZ = model ? new Float32Array(model.vertexCount) : null;
    const idVec = model ? new Float32Array(model.identityDim) : null;
    const exprVec = model ? new Float32Array(model.expressionDim) : null;

    // Pre-assign per-vertex RGB arrays (0-255) refreshed only when colors change
    let lastColorKey = "";
    const vertR = model ? new Uint8Array(model.vertexCount) : null;
    const vertG = model ? new Uint8Array(model.vertexCount) : null;
    const vertB = model ? new Uint8Array(model.vertexCount) : null;

    const rebuildVertexColors = (app: GNMAppearanceConfig) => {
      if (!model || !vertR || !vertG || !vertB) return;
      const key = `${app.skinColor}|${app.lipColor}|${app.lipStrength}|${app.scleraColor}|${app.irisColor}|${app.pupilColor}|${app.teethColor}|${app.gumsColor}|${app.tongueColor}`;
      if (key === lastColorKey) return;
      lastColorKey = key;

      const skin = new THREE.Color(app.skinColor);
      const lip = new THREE.Color(app.lipColor);
      const sclera = new THREE.Color(app.scleraColor);
      const iris = new THREE.Color(app.irisColor);
      const pupil = new THREE.Color(app.pupilColor);
      const teeth = new THREE.Color(app.teethColor);
      const gums = new THREE.Color(app.gumsColor);
      const tongue = new THREE.Color(app.tongueColor);
      const tmp = new THREE.Color();

      const m = model.masks;
      for (let i = 0; i < model.vertexCount; i++) {
        if (m.eyeInteriors[i] > 0.5) {
          tmp.copy(sclera);
          if (m.irises[i] > 0.05) tmp.lerp(iris, Math.min(1, m.irises[i]));
          if (m.pupils[i] > 0.05) tmp.lerp(pupil, Math.min(1, m.pupils[i]));
        } else if (m.teeth[i] + m.gums[i] + m.tongue[i] > 0.5) {
          tmp.copy(gums);
          if (m.teeth[i] > 0.05) tmp.lerp(teeth, Math.min(1, m.teeth[i]));
          if (m.tongue[i] > 0.05) tmp.lerp(tongue, Math.min(1, m.tongue[i]));
        } else {
          const lipW = Math.min(1, m.upperLip[i] + m.lowerLip[i]);
          tmp.copy(skin).lerp(lip, lipW * app.lipStrength);
        }
        vertR[i] = Math.min(255, Math.max(0, Math.round(tmp.r * 255)));
        vertG[i] = Math.min(255, Math.max(0, Math.round(tmp.g * 255)));
        vertB[i] = Math.min(255, Math.max(0, Math.round(tmp.b * 255)));
      }
    };

    const drawList: { z: number; idx: number; r: number; g: number; b: number }[] = [];
    const tmpCol = new THREE.Color();
    const rimCol = new THREE.Color();
    const keyCol = new THREE.Color();
    const hairBaseCol = new THREE.Color();
    const hairHiCol = new THREE.Color();

    // Lightweight 3D hair point cache for 2D fallback rendering
    const projectPoint = (
      lx: number,
      ly: number,
      lz: number,
      headJoint: [number, number, number],
      headYaw: number,
      headPitch: number,
      ox: number,
      oy: number,
      oz: number,
      cosY: number,
      sinY: number,
      cosP: number,
      sinP: number,
      fovScale: number,
      camZ: number,
      w: number,
      h: number
    ) => {
      // Rotate by head pitch (X) then head yaw (Y) around head joint
      const hy1 = ly * Math.cos(headPitch) - lz * Math.sin(headPitch);
      const hz1 = ly * Math.sin(headPitch) + lz * Math.cos(headPitch);
      const hx2 = lx * Math.cos(headYaw) + hz1 * Math.sin(headYaw);
      const hz2 = -lx * Math.sin(headYaw) + hz1 * Math.cos(headYaw);
      const wx = headJoint[0] + hx2 - ox;
      const wy = headJoint[1] + hy1 - oy;
      const wz = headJoint[2] + hz2 - oz;

      const rx = wx * cosY + wz * sinY;
      const rz1 = -wx * sinY + wz * cosY;
      const ry = wy * cosP - rz1 * sinP;
      const rz = wy * sinP + rz1 * cosP;
      const zDist = Math.max(0.1, camZ - rz);
      return {
        x: w * 0.5 + (rx / zDist) * fovScale,
        y: h * 0.52 - (ry / zDist) * fovScale,
        z: rz,
        scale: fovScale / zDist,
      };
    };

    const drawHairLayer = (
      layer: "back" | "front",
      app: GNMAppearanceConfig,
      headJoint: [number, number, number],
      headYaw: number,
      headPitch: number,
      ox: number,
      oy: number,
      oz: number,
      cosY: number,
      sinY: number,
      cosP: number,
      sinP: number,
      fovScale: number,
      camZ: number,
      w: number,
      h: number
    ) => {
      if (app.hairStyle === "none") return;
      hairBaseCol.set(app.hairColor);
      hairHiCol.set(app.hairHighlightColor);
      const baseRgb = `rgb(${Math.round(hairBaseCol.r * 255)},${Math.round(hairBaseCol.g * 255)},${Math.round(hairBaseCol.b * 255)})`;
      const hiRgb = `rgb(${Math.round(hairHiCol.r * 255)},${Math.round(hairHiCol.g * 255)},${Math.round(hairHiCol.b * 255)})`;
      const hScale = app.hairScale || 1.0;

      const proj = (lx: number, ly: number, lz: number) =>
        projectPoint(
          lx * hScale,
          0.105 + (ly - 0.105) * hScale,
          0.004 + (lz - 0.004) * hScale,
          headJoint,
          headYaw,
          headPitch,
          ox,
          oy,
          oz,
          cosY,
          sinY,
          cosP,
          sinP,
          fovScale,
          camZ,
          w,
          h
        );

      const centerP = proj(0, 0.105, 0.004);
      const craniumZ = centerP.z;
      const inLayer = (pz: number) => (layer === "back" ? pz < craniumZ - 0.006 : pz >= craniumZ - 0.006);

      ctx.save();
      ctx.globalAlpha = Math.max(0.2, Math.min(1, stateRef.current.transparency));

      // Draw crown cap patches using spherical scalp samples
      const azSteps = 26;
      const elSteps = 8;
      for (let ei = 0; ei < elSteps; ei++) {
        for (let ai = 0; ai < azSteps; ai++) {
          const az0 = (ai / azSteps) * Math.PI * 2 - Math.PI;
          const az1 = ((ai + 1) / azSteps) * Math.PI * 2 - Math.PI;
          const azM = (az0 + az1) * 0.5;
          const absAz = Math.abs(azM);
          const minEl =
            absAz < 0.7 ? 0.48 : absAz < 1.3 ? 0.25 : absAz < 1.8 ? 0.28 : -0.42;
          const el0 = minEl + (ei / elSteps) * (1.55 - minEl);
          const el1 = minEl + ((ei + 1) / elSteps) * (1.55 - minEl);
          const rBoost =
            app.hairStyle === "buzz"
              ? 0.005
              : app.hairStyle === "fade"
              ? el0 > 0.75 ? 0.013 : 0.004
              : app.hairStyle === "curly"
              ? 0.019
              : 0.012;

          const toLocal = (az: number, el: number) => {
            const ce = Math.cos(el);
            const se = Math.sin(el);
            const sx = ce * Math.sin(az);
            const sz = ce * Math.cos(az);
            const denom = Math.sqrt((sx / 0.08) ** 2 + (se / 0.095) ** 2 + (sz / 0.094) ** 2) || 1;
            const r = 1 / denom + rBoost;
            return proj(r * sx, 0.105 + r * se, 0.004 + r * sz);
          };

          const p00 = toLocal(az0, el0);
          const p10 = toLocal(az1, el0);
          const p11 = toLocal(az1, el1);
          const p01 = toLocal(az0, el1);
          const midZ = (p00.z + p10.z + p11.z + p01.z) * 0.25;
          if (!inLayer(midZ)) continue;

          const shade = 0.72 + (ei / elSteps) * 0.34;
          const mix = ei / elSteps;
          const rr = Math.min(255, Math.round((hairBaseCol.r * (1 - mix * 0.28) + hairHiCol.r * mix * 0.28) * shade * 255));
          const gg = Math.min(255, Math.round((hairBaseCol.g * (1 - mix * 0.28) + hairHiCol.g * mix * 0.28) * shade * 255));
          const bb = Math.min(255, Math.round((hairBaseCol.b * (1 - mix * 0.28) + hairHiCol.b * mix * 0.28) * shade * 255));
          ctx.fillStyle = `rgb(${rr},${gg},${bb})`;
          ctx.beginPath();
          ctx.moveTo(p00.x, p00.y);
          ctx.lineTo(p10.x, p10.y);
          ctx.lineTo(p11.x, p11.y);
          ctx.lineTo(p01.x, p01.y);
          ctx.closePath();
          ctx.fill();
        }
      }

      // Style-specific strands / volume
      if (app.hairStyle === "curly") {
        for (let i = 0; i < 64; i++) {
          const az = ((i * 2.39996) % (Math.PI * 2)) - Math.PI;
          const absAz = Math.abs(az);
          const minEl = absAz < 0.7 ? 0.5 : absAz < 1.8 ? 0.25 : -0.35;
          const el = minEl + ((i * 0.61803) % 1) * (1.5 - minEl);
          const ce = Math.cos(el);
          const sx = ce * Math.sin(az);
          const sz = ce * Math.cos(az);
          const se = Math.sin(el);
          const r = 0.098 + (i % 3) * 0.005;
          const p = proj(r * sx, 0.105 + r * se, 0.004 + r * sz);
          if (!inLayer(p.z)) continue;
          ctx.fillStyle = i % 3 === 0 ? hiRgb : baseRgb;
          ctx.beginPath();
          ctx.arc(p.x, p.y, Math.max(4, p.scale * 0.017), 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (app.hairStyle === "dreadlocks" || app.hairStyle === "bob" || app.hairStyle === "long") {
        const drop = app.hairStyle === "long" ? 0.24 : app.hairStyle === "dreadlocks" ? 0.255 : 0.125;
        const count = app.hairStyle === "dreadlocks" ? 36 : 34;
        ctx.lineCap = "round";
        for (let i = 0; i < count; i++) {
          const az = (i / count) * Math.PI * 2 - Math.PI;
          if (Math.abs(az) < 0.62) continue; // Keep face clear
          const sx = Math.sin(az);
          const sz = Math.cos(az);
          const top = proj(sx * 0.085, 0.145, 0.004 + sz * 0.092);
          const mid = proj(sx * 0.098, 0.09, 0.004 + sz * 0.098);
          const bot = proj(
            sx * (app.hairStyle === "bob" ? 0.082 : app.hairStyle === "dreadlocks" ? 0.112 : 0.102),
            0.09 - drop * (0.9 + (i % 3) * 0.07),
            0.004 + sz * 0.096
          );
          if (!inLayer(mid.z)) continue;
          ctx.strokeStyle = i % 4 === 0 ? hiRgb : baseRgb;
          ctx.lineWidth = Math.max(
            3,
            mid.scale * (app.hairStyle === "dreadlocks" ? 0.013 : 0.019)
          );
          ctx.beginPath();
          ctx.moveTo(top.x, top.y);
          ctx.quadraticCurveTo(mid.x, mid.y, bot.x, bot.y);
          ctx.stroke();
        }
      } else if (app.hairStyle === "bun") {
        const bun = proj(0, 0.158, -0.106);
        if (inLayer(bun.z)) {
          const r = Math.max(8, bun.scale * 0.044);
          ctx.fillStyle = baseRgb;
          ctx.beginPath();
          ctx.arc(bun.x, bun.y, r, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = hiRgb;
          ctx.lineWidth = Math.max(2, r * 0.18);
          ctx.beginPath();
          ctx.arc(bun.x, bun.y, r * 0.62, 0.2, Math.PI * 1.45);
          ctx.stroke();
        }
      } else if (app.hairStyle === "parted" || app.hairStyle === "short_crop" || app.hairStyle === "fade") {
        ctx.lineCap = "round";
        for (let i = 0; i < 20; i++) {
          const az = -1.1 + (i / 19) * 2.2;
          const sx = Math.sin(az);
          const sz = Math.cos(az);
          const p0 = proj(sx * 0.068, 0.195, 0.004 + sz * 0.072);
          const sweep = app.hairStyle === "parted" ? 0.028 : 0.012 * Math.sin(i);
          const p1 = proj(sx * 0.078 + sweep, 0.165, 0.018 + sz * 0.088);
          if (!inLayer(p1.z)) continue;
          ctx.strokeStyle = i % 3 === 0 ? hiRgb : baseRgb;
          ctx.lineWidth = Math.max(3, p1.scale * 0.014);
          ctx.beginPath();
          ctx.moveTo(p0.x, p0.y);
          ctx.lineTo(p1.x, p1.y);
          ctx.stroke();
        }
      }

      ctx.restore();
    };

    const resizeIfNeeded = () => {
      const parent = canvas.parentElement;
      if (!parent) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      const w = Math.max(1, Math.floor(parent.clientWidth * dpr));
      const h = Math.max(1, Math.floor(parent.clientHeight * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
    };

    const renderFrame = (now: number) => {
      if (!running) return;
      resizeIfNeeded();

      const app = appearanceRef.current;
      const st = stateRef.current;
      const w = canvas.width;
      const h = canvas.height;
      const backdrop = BACKDROP_STYLES[app.backdrop];
      const lighting = LIGHTING_PRESETS[app.lightingPreset];
      const t = (now - startTime) * 0.001;

      ctx.fillStyle = backdrop.bgHex;
      ctx.fillRect(0, 0, w, h);

      // Subtle soul core glow behind head
      const grad = ctx.createRadialGradient(
        w * 0.5,
        h * 0.48,
        w * 0.02,
        w * 0.5,
        h * 0.48,
        Math.min(w, h) * 0.42
      );
      grad.addColorStop(0, st.isThinking ? "rgba(129, 140, 248, 0.28)" : "rgba(79, 70, 229, 0.18)");
      grad.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

      if (!model || !positions || !projX || !projY || !projZ || !idVec || !exprVec || !vertR || !vertG || !vertB) {
        // Animated placeholder orb when no model yet
        const r = Math.min(w, h) * 0.16 * (1 + Math.sin(t * 2.2) * 0.05);
        const orbGrad = ctx.createRadialGradient(w * 0.46, h * 0.44, r * 0.1, w * 0.5, h * 0.5, r);
        orbGrad.addColorStop(0, "rgba(165, 180, 252, 0.85)");
        orbGrad.addColorStop(0.55, `rgba(79, 70, 229, ${Math.max(0.2, st.transparency)})`);
        orbGrad.addColorStop(1, "rgba(49, 46, 129, 0.05)");
        ctx.fillStyle = orbGrad;
        ctx.beginPath();
        ctx.arc(w * 0.5, h * 0.5, r, 0, Math.PI * 2);
        ctx.fill();
        rafId = window.setTimeout(() => requestAnimationFrame(renderFrame), 50);
        return;
      }

      rebuildVertexColors(app);

      // Update identity & expressions
      idVec.fill(0);
      for (const [k, v] of Object.entries(app.identityCoeffs)) {
        const idx = Number(k);
        if (Number.isInteger(idx) && idx >= 0 && idx < idVec.length && Number.isFinite(v)) {
          idVec[idx] = v;
        }
      }

      exprVec.fill(0);
      const setExpr = (name: string, val: number) => {
        const idx = model.expressionIndex.get(name);
        if (idx !== undefined) exprVec[idx] = Math.max(0, Math.min(1, exprVec[idx] + val));
      };
      const preset = EXPRESSION_PRESETS[app.expressionPreset];
      if (preset) {
        for (const [n, v] of Object.entries(preset)) setExpr(n, v);
      }
      for (const [n, v] of Object.entries(app.expressions)) {
        if (v > 0.001) {
          const idx = model.expressionIndex.get(n);
          if (idx !== undefined) exprVec[idx] = Math.max(0, Math.min(1, v));
        }
      }
      if (st.isThinking) {
        setExpr("brow_lowerer_l", 0.55);
        setExpr("brow_lowerer_r", 0.55);
      }
      if (st.isSpeaking && st.ttsEnabled) {
        const amp = Math.max(0, Math.sin(t * 11) * 0.45 + 0.35);
        setExpr("jaw_drop", amp * 0.65);
        setExpr("lip_funneler_lt", amp * 0.25);
        setExpr("lip_funneler_lb", amp * 0.25);
      }
      if (app.autoBlink) {
        const cycle = t % 4.0;
        if (cycle > 3.82) {
          const b = Math.sin(((cycle - 3.82) / 0.18) * Math.PI);
          setExpr("eyes_closed_l", b * 0.95);
          setExpr("eyes_closed_r", b * 0.95);
        }
      }

      const px = app.followPointer ? pointerRef.current.x : 0;
      const py = app.followPointer ? pointerRef.current.y : 0;
      const headYaw = app.headYaw + px * 0.16;
      const headPitch = app.headPitch - py * 0.1;
      const gazeYaw = app.gazeX * 0.4 + px * 0.2;
      const gazePitch = app.gazeY * 0.35 - py * 0.16;

      model.evaluate(
        idVec,
        exprVec,
        [
          [headPitch * 0.35, headYaw * 0.35, 0],
          [headPitch * 0.65, headYaw * 0.65, 0],
          [gazePitch, gazeYaw, 0],
          [gazePitch, gazeYaw, 0],
        ],
        positions
      );

      // Orbit transform + perspective projection
      const { yaw, pitch, zoom } = orbitRef.current;
      const cy = Math.cos(yaw), sy = Math.sin(yaw);
      const cp = Math.cos(pitch), sp = Math.sin(pitch);
      const [ox, oy, oz] = model.center;
      const fovScale = Math.min(w, h) * 1.95 * zoom;
      const camZ = 0.78;

      for (let i = 0; i < model.vertexCount; i++) {
        const vx = positions[i * 3] - ox;
        const vy = positions[i * 3 + 1] - oy;
        const vz = positions[i * 3 + 2] - oz;

        const rx = vx * cy + vz * sy;
        const rz1 = -vx * sy + vz * cy;
        const ry = vy * cp - rz1 * sp;
        const rz = vy * sp + rz1 * cp;

        const zDist = Math.max(0.1, camZ - rz);
        projX[i] = w * 0.5 + (rx / zDist) * fovScale;
        projY[i] = h * 0.52 - (ry / zDist) * fovScale;
        projZ[i] = rz;
      }

      // Lighting directions
      const kl = Math.hypot(lighting.keyPos[0], lighting.keyPos[1], lighting.keyPos[2]) || 1;
      const kx = lighting.keyPos[0] / kl;
      const ky = lighting.keyPos[1] / kl;
      const kz = lighting.keyPos[2] / kl;
      keyCol.set(lighting.keyColor);
      rimCol.set(app.rimColor);
      tmpCol.set(lighting.hemiSky);

      const irisEmissive = app.eyeEmissive * (st.isThinking ? 1.4 : 1.0);
      const tris = model.triangles;
      const masks = model.masks;

      drawList.length = 0;
      for (let f = 0; f < tris.length; f += 3) {
        const a = tris[f];
        const b = tris[f + 1];
        const c = tris[f + 2];

        // Skip outer cornea shell in 2D software mode
        if (masks.eyeExteriors[a] + masks.eyeExteriors[b] + masks.eyeExteriors[c] > 1.5) continue;

        // 2D screen-space back-face culling (CCW front faces have negative cross in Y-down screen space)
        const ax = projX[a], ay = projY[a];
        const bx = projX[b], by = projY[b];
        const cx = projX[c], cy2 = projY[c];
        const screenCross = (bx - ax) * (cy2 - ay) - (by - ay) * (cx - ax);
        if (screenCross >= 0) continue;

        // View-space face normal for shading
        const az = projZ[a], bz = projZ[b], cz = projZ[c];
        const ux = (bx - ax), uy = -(by - ay), uz = (bz - az) * fovScale * 0.9;
        const vx2 = (cx - ax), vy2 = -(cy2 - ay), vz2 = (cz - az) * fovScale * 0.9;
        let nx = uy * vz2 - uz * vy2;
        let ny = uz * vx2 - ux * vz2;
        let nz = ux * vy2 - uy * vx2;
        const nl = Math.hypot(nx, ny, nz) || 1;
        nx /= nl; ny /= nl; nz /= nl;
        if (nz < 0) { nx = -nx; ny = -ny; nz = -nz; }

        const ndl = Math.max(0, nx * kx + ny * ky + nz * kz);
        const rim = Math.pow(Math.max(0, 1 - nz), 2.5) * lighting.rimIntensity * 0.45;
        const spec = Math.pow(Math.max(0, nz * 0.8 + ny * 0.25 + nx * 0.15), 14 - app.roughness * 10) *
          (0.18 + app.clearcoat * 0.45 + app.metalness * 0.35);
        const hemi = 0.26 + Math.max(0, ny * 0.5 + 0.5) * 0.24;

        let br = (vertR[a] + vertR[b] + vertR[c]) / 3;
        let bg = (vertG[a] + vertG[b] + vertG[c]) / 3;
        let bb = (vertB[a] + vertB[b] + vertB[c]) / 3;

        const keyAmt = ndl * (app.keyIntensity / 2.2) * 0.82;
        const isIris = masks.irises[a] + masks.irises[b] + masks.irises[c] > 1.0;

        let r = br * (hemi * (0.7 + tmpCol.r * 0.3) + keyAmt * keyCol.r) + rimCol.r * 255 * rim + spec * 255;
        let g = bg * (hemi * (0.7 + tmpCol.g * 0.3) + keyAmt * keyCol.g) + rimCol.g * 255 * rim + spec * 255;
        let bl = bb * (hemi * (0.7 + tmpCol.b * 0.3) + keyAmt * keyCol.b) + rimCol.b * 255 * rim + spec * 255;

        if (isIris && irisEmissive > 0.05) {
          r += br * irisEmissive * 0.6;
          g += bg * irisEmissive * 0.6;
          bl += bb * irisEmissive * 0.6;
        }

        drawList.push({
          z: (az + bz + cz) / 3,
          idx: f,
          r: Math.min(255, Math.max(0, Math.round(r))),
          g: Math.min(255, Math.max(0, Math.round(g))),
          b: Math.min(255, Math.max(0, Math.round(bl))),
        });
      }

      drawList.sort((p, q) => p.z - q.z);

      const headJointPos: [number, number, number] = [
        model.templateJointPositions[3] || 0,
        model.templateJointPositions[4] || 0.2099,
        model.templateJointPositions[5] || 0.0176,
      ];

      // Back hair layer behind head mesh
      drawHairLayer(
        "back",
        app,
        headJointPos,
        headYaw,
        headPitch,
        ox,
        oy,
        oz,
        cy,
        sy,
        cp,
        sp,
        fovScale,
        camZ,
        w,
        h
      );

      ctx.save();
      ctx.globalAlpha = Math.max(0.15, Math.min(1, st.transparency));
      const drawWire = app.showWireframe;
      if (drawWire) {
        ctx.strokeStyle = app.wireframeColor;
        ctx.lineWidth = 0.45;
      }

      for (let i = 0; i < drawList.length; i++) {
        const item = drawList[i];
        const a = tris[item.idx];
        const b = tris[item.idx + 1];
        const c = tris[item.idx + 2];
        ctx.fillStyle = `rgb(${item.r},${item.g},${item.b})`;
        ctx.beginPath();
        ctx.moveTo(projX[a], projY[a]);
        ctx.lineTo(projX[b], projY[b]);
        ctx.lineTo(projX[c], projY[c]);
        ctx.closePath();
        ctx.fill();
        if (drawWire) ctx.stroke();
      }
      ctx.restore();

      // Front hair layer over scalp/temples
      drawHairLayer(
        "front",
        app,
        headJointPos,
        headYaw,
        headPitch,
        ox,
        oy,
        oz,
        cy,
        sy,
        cp,
        sp,
        fovScale,
        camZ,
        w,
        h
      );

      rafId = window.setTimeout(() => requestAnimationFrame(renderFrame), 60);
    };

    const startId = requestAnimationFrame(renderFrame);
    return () => {
      running = false;
      cancelAnimationFrame(startId);
      clearTimeout(rafId);
    };
  }, [model]);

  return (
    <canvas
      ref={canvasRef}
      className="w-full h-full block cursor-grab active:cursor-grabbing select-none"
      onPointerDown={(e) => {
        orbitRef.current.dragging = true;
        orbitRef.current.lastX = e.clientX;
        orbitRef.current.lastY = e.clientY;
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          pointerRef.current.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
          pointerRef.current.y = -(((e.clientY - rect.top) / rect.height) * 2 - 1);
        }
        if (orbitRef.current.dragging) {
          const dx = e.clientX - orbitRef.current.lastX;
          const dy = e.clientY - orbitRef.current.lastY;
          orbitRef.current.yaw = Math.max(-1.6, Math.min(1.6, orbitRef.current.yaw + dx * 0.008));
          orbitRef.current.pitch = Math.max(-0.85, Math.min(0.85, orbitRef.current.pitch + dy * 0.008));
          orbitRef.current.lastX = e.clientX;
          orbitRef.current.lastY = e.clientY;
        }
      }}
      onPointerUp={(e) => {
        orbitRef.current.dragging = false;
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      }}
      onWheel={(e) => {
        e.preventDefault();
        orbitRef.current.zoom = Math.max(0.65, Math.min(1.8, orbitRef.current.zoom - e.deltaY * 0.001));
      }}
    />
  );
}
