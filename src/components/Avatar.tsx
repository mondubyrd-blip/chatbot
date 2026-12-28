import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { OrbitControls, PerspectiveCamera, Float, MeshDistortMaterial } from "@react-three/drei";
import { useRef, useMemo, useState, useEffect } from "react";
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { motion, AnimatePresence } from "motion/react";
import { EffectComposer, Bloom, Vignette } from "@react-three/postprocessing";
import { SlidersHorizontal, Grid, Shuffle, Scissors } from "lucide-react";
import { LipSyncData } from "../modules/expression-layer/expression_manager";
import { GNMHeadMeta, getGNMHeadMeta, loadGNMHeadModel } from "../modules/visual-manifestation/gnm_loader";
import {
  BACKDROP_STYLES,
  BASE_LOOK_STYLES,
  DEFAULT_APPEARANCE,
  GNMAppearanceConfig,
  GNMExpressionPreset,
  GNMLookMode,
  HAIR_STYLES,
  LIGHTING_PRESETS,
  buildIdentityPresetCoeffs,
} from "../modules/visual-manifestation/gnm_appearance";
import GNMAvatarMesh from "./GNMAvatarMesh";
import GNMCanvas2DFallback, {
  SceneErrorBoundary,
  isWebGLAvailable,
} from "./GNMViewportFallback";

function isContextHealthy(gl: THREE.WebGLRenderer): boolean {
  try {
    const rawGl = gl.getContext();
    return !!rawGl && !rawGl.isContextLost() && rawGl.getContextAttributes() !== null;
  } catch {
    return false;
  }
}

function detectSoftwareGl(gl: THREE.WebGLRenderer): boolean {
  try {
    const rawGl = gl.getContext();
    if (!rawGl || rawGl.isContextLost()) return true;
    const ext = rawGl.getExtension("WEBGL_debug_renderer_info");
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : rawGl.RENDERER;
    const gpu = String(rawGl.getParameter(param) || "");
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return false;
  }
}

interface AvatarProps {
  transparency: number;
  modules: {
    core: boolean;
    stt_input: boolean;
    llm_cognition: boolean;
    tts_voice: boolean;
    human_rig: boolean;
  };
  isSpeaking?: boolean;
  isThinking?: boolean;
  lipSyncData?: LipSyncData | null;
  appearance?: GNMAppearanceConfig;
  onAppearanceChange?: (next: GNMAppearanceConfig) => void;
  onOpenAppearanceEditor?: () => void;
}

const StudioEnvironment = () => {
  const { gl, scene } = useThree();

  useEffect(() => {
    if (!isContextHealthy(gl)) return;
    const pmrem = new THREE.PMREMGenerator(gl);
    const roomEnv = new RoomEnvironment();
    const renderTarget = pmrem.fromScene(roomEnv, 0.04);
    const prevEnv = scene.environment;
    scene.environment = renderTarget.texture;
    roomEnv.dispose();
    pmrem.dispose();

    return () => {
      scene.environment = prevEnv;
      renderTarget.dispose();
    };
  }, [gl, scene]);

  return null;
};

const SoulCore = ({
  transparency,
  modules,
  isThinking,
}: Pick<AvatarProps, "transparency" | "modules" | "isThinking">) => {
  const coreRef = useRef<THREE.Mesh>(null);

  useFrame((state) => {
    if (coreRef.current) {
      const t = state.clock.getElapsedTime();
      coreRef.current.rotation.z += 0.008;
      const baseScale = 0.78 + Math.sin(t * 2) * 0.08;
      const thinkingScale = isThinking ? Math.sin(t * 9) * 0.16 : 0;
      coreRef.current.scale.setScalar(baseScale + thinkingScale);
    }
  });

  return (
    <mesh ref={coreRef} position={[0, 0, modules.human_rig ? -1.45 : 0]}>
      <sphereGeometry args={[modules.human_rig ? 0.65 : 0.75, 32, 32]} />
      <MeshDistortMaterial
        color={isThinking ? "#818cf8" : "#4f46e5"}
        speed={isThinking ? 4 : 1.8}
        distort={isThinking ? 0.6 : 0.42}
        transparent
        opacity={modules.human_rig ? 0.22 * transparency : transparency}
      />
    </mesh>
  );
};

const PostProcessingEffects = ({ contextLost }: { contextLost: boolean }) => {
  const { gl } = useThree();
  const canUseEffects = useMemo(
    () => !contextLost && isContextHealthy(gl) && !detectSoftwareGl(gl),
    [gl, contextLost]
  );

  if (!canUseEffects) {
    return null;
  }

  return (
    <SceneErrorBoundary>
      <EffectComposer multisampling={0}>
        <Bloom intensity={0.4} luminanceThreshold={0.85} mipmapBlur />
        <Vignette eskil={false} offset={0.18} darkness={0.72} />
      </EffectComposer>
    </SceneErrorBoundary>
  );
};

export default function Avatar({
  transparency,
  modules,
  isSpeaking,
  isThinking,
  lipSyncData,
  appearance = DEFAULT_APPEARANCE,
  onAppearanceChange,
  onOpenAppearanceEditor,
}: AvatarProps) {
  const [webglOk, setWebglOk] = useState(() => isWebGLAvailable());
  const [contextLost, setContextLost] = useState(false);
  const [gnmMeta, setGnmMeta] = useState<GNMHeadMeta | null>(null);
  const [gnmProgress, setGnmProgress] = useState<number>(0);
  const [gnmError, setGnmError] = useState<string | null>(null);
  const [identitySeed, setIdentitySeed] = useState<number>(1);

  useEffect(() => {
    if (!modules.human_rig || gnmMeta) return;
    let cancelled = false;
    setGnmError(null);
    loadGNMHeadModel("/api/gnm-model", (loaded, total) => {
      if (!cancelled && total > 0) {
        setGnmProgress(Math.min(1, loaded / total));
      }
    })
      .then((model) => {
        if (!cancelled) {
          setGnmMeta(getGNMHeadMeta(model));
          setGnmProgress(1);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          console.error("Failed to load Google GNM v4.0 model:", err);
          setGnmError(err instanceof Error ? err.message : String(err));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [modules.human_rig, gnmMeta]);

  const updateAppearance = (patch: Partial<GNMAppearanceConfig>) => {
    onAppearanceChange?.({ ...appearance, ...patch });
  };

  const lighting = LIGHTING_PRESETS[appearance.lightingPreset];
  const backdrop = BACKDROP_STYLES[appearance.backdrop];

  return (
    <div
      className={`w-full h-full min-h-[620px] rounded-2xl overflow-hidden relative border border-white/10 shadow-2xl ${backdrop.bgClass}`}
    >
      {/* Top-Left Minimal Model Info */}
      <div
        className={`absolute top-4 left-4 z-20 flex items-center gap-2 text-xs font-mono pointer-events-none ${
          backdrop.lightText ? "text-slate-300" : "text-slate-700"
        }`}
      >
        <span className="font-semibold">GNM v4.0</span>
        <span aria-hidden="true">·</span>
        <span>
          {gnmMeta
            ? `${gnmMeta.vertexCount.toLocaleString()}v · ${gnmMeta.expressionDim} OpenXR`
            : modules.human_rig
            ? gnmError
              ? "Offline"
              : "Loading"
            : "Core only"}
        </span>
      </div>

      {/* Top-Right Subject Integrity */}
      <div className="absolute top-4 right-4 z-20 text-right pointer-events-none">
        <div
          className={`text-xs font-mono tabular-nums ${
            backdrop.lightText ? "text-slate-400" : "text-slate-600"
          }`}
        >
          Integrity {(transparency * 100).toFixed(0)}%
        </div>
        <div className="flex gap-1 justify-end mt-1.5">
          {Object.entries(modules).map(([key, active]) => (
            <div
              key={key}
              className={`w-2 h-2 rounded-sm border ${
                active
                  ? "bg-indigo-500 border-indigo-400"
                  : "bg-slate-800 border-slate-700"
              }`}
            />
          ))}
        </div>
      </div>

      {/* 3D Canvas (or live 2D Canvas GNM fallback if WebGL is unavailable) */}
      {!webglOk || contextLost ? (
        <div className="absolute inset-0">
          <GNMCanvas2DFallback
            modelReady={Boolean(modules.human_rig && gnmMeta)}
            appearance={appearance}
            transparency={transparency}
            isSpeaking={isSpeaking}
            isThinking={isThinking}
            lipSyncData={lipSyncData}
            ttsEnabled={modules.tts_voice}
          />
        </div>
      ) : (
        <SceneErrorBoundary
          onError={() => setWebglOk(false)}
          fallback={
            <div className="absolute inset-0">
              <GNMCanvas2DFallback
                modelReady={Boolean(modules.human_rig && gnmMeta)}
                appearance={appearance}
                transparency={transparency}
                isSpeaking={isSpeaking}
                isThinking={isThinking}
                lipSyncData={lipSyncData}
                ttsEnabled={modules.tts_voice}
              />
            </div>
          }
        >
          <Canvas
            shadows
            gl={{
              antialias: true,
              alpha: false,
              powerPreference: "high-performance",
              toneMapping: THREE.ACESFilmicToneMapping,
              toneMappingExposure: 1.08,
            }}
            onCreated={({ gl }) => {
              const canvas = gl.domElement;
              const handleLost = (event: Event) => {
                event.preventDefault();
                setContextLost(true);
              };
              const handleRestored = () => {
                setContextLost(false);
              };
              canvas.addEventListener("webglcontextlost", handleLost, false);
              canvas.addEventListener("webglcontextrestored", handleRestored, false);
              if (!isContextHealthy(gl)) {
                setContextLost(true);
              }
            }}
          >
            <color attach="background" args={[backdrop.bgHex]} />
            <PerspectiveCamera makeDefault position={[0, 0.15, 4.8]} fov={38} />
            <StudioEnvironment />
            <hemisphereLight
              args={[lighting.hemiSky, lighting.hemiGround, lighting.hemiIntensity]}
            />
            <directionalLight
              position={lighting.keyPos}
              intensity={appearance.keyIntensity}
              color={lighting.keyColor}
              castShadow
              shadow-mapSize={[1024, 1024]}
              shadow-bias={-0.0005}
              shadow-normalBias={0.02}
            />
            <directionalLight
              position={[-4, 2, -2.5]}
              intensity={lighting.rimIntensity}
              color={appearance.rimColor}
            />
            <directionalLight
              position={[0, -2.5, 3]}
              intensity={lighting.fillIntensity}
              color={lighting.fillColor}
            />

            <Float speed={1.2} rotationIntensity={0.06} floatIntensity={0.14}>
              <SoulCore transparency={transparency} modules={modules} isThinking={isThinking} />
              {modules.human_rig && gnmMeta && (
                <SceneErrorBoundary>
                  <GNMAvatarMesh
                    transparency={transparency}
                    isSpeaking={isSpeaking}
                    isThinking={isThinking}
                    lipSyncData={lipSyncData}
                    ttsEnabled={modules.tts_voice}
                    appearance={appearance}
                  />
                </SceneErrorBoundary>
              )}
            </Float>

            <PostProcessingEffects contextLost={contextLost} />

            <OrbitControls
              enablePan={false}
              enableDamping
              minDistance={2.8}
              maxDistance={7.0}
              minPolarAngle={Math.PI / 3.2}
              maxPolarAngle={Math.PI / 1.45}
              minAzimuthAngle={-Math.PI / 2.2}
              maxAzimuthAngle={Math.PI / 2.2}
            />
          </Canvas>
        </SceneErrorBoundary>
      )}

      {/* Loading / Error Banner */}
      {modules.human_rig && !gnmMeta && (
        <div className="absolute inset-x-0 bottom-16 z-20 flex justify-center pointer-events-none px-4">
          <div className="px-4 py-3 rounded-xl bg-slate-950/92 border border-white/10 w-64 text-center">
            {gnmError ? (
              <p className="text-xs text-rose-400">
                GNM load failed: {gnmError}
              </p>
            ) : (
              <>
                <p className="text-xs text-slate-200 mb-1.5">
                  Loading Google GNM v4.0 ({Math.round(gnmProgress * 100)}%)
                </p>
                <div className="h-1 bg-slate-800 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-indigo-500 transition-all duration-150"
                    style={{ width: `${Math.max(4, Math.round(gnmProgress * 100))}%` }}
                  />
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Perception Scan Line */}
      <AnimatePresence>
        {modules.stt_input && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="absolute inset-0 pointer-events-none z-10"
          >
            <motion.div
              animate={{ top: ["0%", "100%", "0%"] }}
              transition={{ repeat: Infinity, duration: 5, ease: "linear" }}
              className="absolute left-0 right-0 h-[1px] bg-indigo-500/40 shadow-[0_0_16px_rgba(99,102,241,0.8)]"
            />
          </motion.div>
        )}
      </AnimatePresence>

      {/* Compact Quick Bar linking to Full Appearance Editor */}
      {modules.human_rig && gnmMeta && (
        <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-30 w-[calc(100%-24px)] max-w-[680px]">
          <div className="rounded-xl bg-slate-950/92 border border-white/10 px-3 py-2 shadow-xl flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1">
              {(["digital", "natural", "porcelain"] as GNMLookMode[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => updateAppearance({ lookMode: mode, ...BASE_LOOK_STYLES[mode] })}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium capitalize transition whitespace-nowrap ${
                    appearance.lookMode === mode
                      ? "bg-indigo-600 text-white"
                      : "bg-slate-900 text-slate-300 hover:text-white border border-white/5"
                  }`}
                >
                  {mode}
                </button>
              ))}
              <button
                type="button"
                onClick={() => updateAppearance({ showWireframe: !appearance.showWireframe })}
                title="Toggle mesh wireframe"
                className={`p-1.5 rounded-md border transition ${
                  appearance.showWireframe
                    ? "bg-indigo-600/30 border-indigo-400 text-indigo-200"
                    : "bg-slate-900 border-white/5 text-slate-300 hover:text-white"
                }`}
              >
                <Grid className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="flex items-center gap-1">
              {(["neutral", "smile", "focused", "surprised"] as GNMExpressionPreset[]).map(
                (preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() =>
                      updateAppearance({ expressionPreset: preset, expressions: {} })
                    }
                    className={`px-2 py-1 rounded-md text-xs capitalize transition whitespace-nowrap ${
                      appearance.expressionPreset === preset
                        ? "bg-slate-700 text-white"
                        : "bg-slate-900 text-slate-400 hover:text-white border border-white/5"
                    }`}
                  >
                    {preset}
                  </button>
                )
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  const idx = HAIR_STYLES.findIndex((h) => h.id === appearance.hairStyle);
                  const next = HAIR_STYLES[(idx + 1) % HAIR_STYLES.length];
                  updateAppearance({ hairStyle: next.id });
                }}
                title={`Hairstyle: ${HAIR_STYLES.find((h) => h.id === appearance.hairStyle)?.label || "None"} (click to cycle)`}
                className="flex items-center gap-1 px-2 py-1 rounded-md bg-slate-900 border border-white/10 text-slate-300 hover:text-white text-xs transition whitespace-nowrap"
              >
                <Scissors className="w-3.5 h-3.5 text-indigo-300" />
                {HAIR_STYLES.find((h) => h.id === appearance.hairStyle)?.label || "None"}
              </button>
              <button
                type="button"
                onClick={() => {
                  const nextSeed = identitySeed + 1;
                  setIdentitySeed(nextSeed);
                  updateAppearance({
                    identityPreset: "randomized",
                    identityCoeffs: buildIdentityPresetCoeffs(
                      gnmMeta.identityDim,
                      "randomized",
                      nextSeed
                    ),
                  });
                }}
                title="Randomize shape"
                className="p-1.5 rounded-md bg-slate-900 border border-white/10 text-slate-300 hover:text-white transition"
              >
                <Shuffle className="w-3.5 h-3.5" />
              </button>
              {onOpenAppearanceEditor && (
                <button
                  type="button"
                  onClick={onOpenAppearanceEditor}
                  className="flex items-center gap-1.5 px-3 py-1 rounded-md bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-500 transition whitespace-nowrap"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  Edit Appearance
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
