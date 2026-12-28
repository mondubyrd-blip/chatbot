import { useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useThree } from "@react-three/fiber";
import { OrbitControls, PerspectiveCamera } from "@react-three/drei";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import {
  Camera,
  Download,
  Grid,
  ImagePlus,
  Loader2,
  RotateCcw,
  Save,
  Shuffle,
  Trash2,
  Undo2,
  Upload,
  X,
} from "lucide-react";
import {
  GNMHeadMeta,
  getGNMHeadMeta,
  loadGNMHeadModel,
} from "../modules/visual-manifestation/gnm_loader";
import {
  BACKDROP_STYLES,
  BASE_LOOK_STYLES,
  DEFAULT_APPEARANCE,
  EXPRESSION_GROUPS,
  GNMAppearanceConfig,
  GNMBackdropMode,
  GNMExpressionPreset,
  GNMHairStyle,
  GNMIdentityPreset,
  GNMLightingPreset,
  GNMLookMode,
  HAIR_STYLES,
  HAIR_SWATCHES,
  IRIS_SWATCHES,
  LIGHTING_PRESETS,
  LIP_SWATCHES,
  SKIN_SWATCHES,
  SavedGNMLook,
  buildIdentityPresetCoeffs,
  formatExpressionLabel,
  loadSavedLooks,
  saveSavedLooks,
} from "../modules/visual-manifestation/gnm_appearance";
import GNMAvatarMesh from "../components/GNMAvatarMesh";
import GNMCanvas2DFallback, {
  SceneErrorBoundary,
  isWebGLAvailable,
} from "../components/GNMViewportFallback";

type EditorTab = "identity" | "hair" | "color" | "material" | "pose" | "scene";

const MAX_MATCH_DIM = 1024;

function resizeImageToJpegDataUrl(source: HTMLImageElement | HTMLVideoElement): {
  dataUrl: string;
  mimeType: string;
} {
  const srcW =
    source instanceof HTMLVideoElement ? source.videoWidth : source.naturalWidth;
  const srcH =
    source instanceof HTMLVideoElement ? source.videoHeight : source.naturalHeight;
  const scale = Math.min(1, MAX_MATCH_DIM / Math.max(srcW, srcH, 1));
  const targetW = Math.max(1, Math.round(srcW * scale));
  const targetH = Math.max(1, Math.round(srcH * scale));
  const canvas = document.createElement("canvas");
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Could not prepare image canvas.");
  }
  ctx.drawImage(source, 0, 0, targetW, targetH);
  return {
    dataUrl: canvas.toDataURL("image/jpeg", 0.86),
    mimeType: "image/jpeg",
  };
}

function readFileAsResizedDataUrl(file: File): Promise<{
  dataUrl: string;
  mimeType: string;
}> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read selected image file."));
    reader.onload = () => {
      const rawUrl = String(reader.result || "");
      const img = new Image();
      img.onerror = () => reject(new Error("Could not decode selected image file."));
      img.onload = () => {
        try {
          resolve(resizeImageToJpegDataUrl(img));
        } catch (err) {
          reject(err);
        }
      };
      img.src = rawUrl;
    };
    reader.readAsDataURL(file);
  });
}

interface GNMAppearanceEditorProps {
  appearance: GNMAppearanceConfig;
  onChange: (next: GNMAppearanceConfig) => void;
  onOpenOrchestrator: () => void;
}

const StudioEnvironment = () => {
  const { gl, scene } = useThree();
  useEffect(() => {
    const rawGl = gl.getContext();
    if (!rawGl || rawGl.isContextLost()) return;
    const pmrem = new THREE.PMREMGenerator(gl);
    const roomEnv = new RoomEnvironment();
    const target = pmrem.fromScene(roomEnv, 0.04);
    const prev = scene.environment;
    scene.environment = target.texture;
    roomEnv.dispose();
    pmrem.dispose();
    return () => {
      scene.environment = prev;
      target.dispose();
    };
  }, [gl, scene]);
  return null;
};

const SnapshotBridge = ({
  captureRef,
}: {
  captureRef: { current: (() => string | null) | null };
}) => {
  const { gl, scene, camera } = useThree();
  useEffect(() => {
    captureRef.current = () => {
      gl.render(scene, camera);
      return gl.domElement.toDataURL("image/png");
    };
    return () => {
      captureRef.current = null;
    };
  }, [gl, scene, camera, captureRef]);
  return null;
};

const SliderField = ({
  label,
  value,
  min,
  max,
  step = 0.01,
  displayValue,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  displayValue?: string;
  onChange: (val: number) => void;
}) => (
  <label className="block space-y-1.5">
    <div className="flex items-center justify-between text-xs">
      <span className="text-slate-300 truncate">{label}</span>
      <span className="font-mono tabular-nums text-slate-400">
        {displayValue ?? value.toFixed(2)}
      </span>
    </div>
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(e) => onChange(parseFloat(e.target.value))}
      className="w-full h-1.5 accent-indigo-500 bg-slate-800 rounded-lg cursor-pointer"
    />
  </label>
);

const ColorField = ({
  label,
  value,
  swatches,
  onChange,
}: {
  label: string;
  value: string;
  swatches?: string[];
  onChange: (hex: string) => void;
}) => (
  <div className="space-y-2">
    <div className="flex items-center justify-between">
      <span className="text-xs text-slate-300">{label}</span>
      <div className="flex items-center gap-2">
        <span className="font-mono tabular-nums text-[11px] text-slate-400 uppercase">
          {value}
        </span>
        <input
          type="color"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="w-7 h-7 rounded cursor-pointer border border-white/15 bg-transparent p-0"
          aria-label={label}
        />
      </div>
    </div>
    {swatches && (
      <div className="flex flex-wrap gap-1.5">
        {swatches.map((hex) => (
          <button
            key={hex}
            type="button"
            onClick={() => onChange(hex)}
            title={hex}
            className={`w-6 h-6 rounded-md border transition ${
              value.toLowerCase() === hex.toLowerCase()
                ? "border-white scale-110"
                : "border-white/15 hover:border-white/50"
            }`}
            style={{ backgroundColor: hex }}
          />
        ))}
      </div>
    )}
  </div>
);

export default function GNMAppearanceEditor({
  appearance,
  onChange,
  onOpenOrchestrator,
}: GNMAppearanceEditorProps) {
  const [webglOk, setWebglOk] = useState(() => isWebGLAvailable());
  const [contextLost, setContextLost] = useState(false);
  const [resetSignal, setResetSignal] = useState(0);
  const [model, setModel] = useState<GNMHeadMeta | null>(null);
  const [progress, setProgress] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<EditorTab>("identity");
  const [identitySeed, setIdentitySeed] = useState(1);
  const [savedLooks, setSavedLooks] = useState<SavedGNMLook[]>(() => loadSavedLooks());
  const [lookName, setLookName] = useState("");
  const [notice, setNotice] = useState<string | null>(null);

  // Photo appearance matching state
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [photoMime, setPhotoMime] = useState<string>("image/jpeg");
  const [isMatching, setIsMatching] = useState(false);
  const [matchError, setMatchError] = useState<string | null>(null);
  const [matchSummary, setMatchSummary] = useState<string | null>(null);
  const [previousAppearance, setPreviousAppearance] = useState<GNMAppearanceConfig | null>(null);
  const [webcamStream, setWebcamStream] = useState<MediaStream | null>(null);
  const [webcamError, setWebcamError] = useState<string | null>(null);

  const controlsRef = useRef<OrbitControlsImpl | null>(null);
  const captureRef = useRef<(() => string | null) | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const webcamVideoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    return () => {
      if (webcamStream) {
        webcamStream.getTracks().forEach((t) => t.stop());
      }
    };
  }, [webcamStream]);

  useEffect(() => {
    let cancelled = false;
    loadGNMHeadModel("/api/gnm-model", (loaded, total) => {
      if (!cancelled && total > 0) setProgress(Math.min(1, loaded / total));
    })
      .then((m) => {
        if (!cancelled) {
          setModel(getGNMHeadMeta(m));
          setProgress(1);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : String(err));
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const flashNotice = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => {
      setNotice((cur) => (cur === msg ? null : cur));
    }, 2400);
  };

  const update = (patch: Partial<GNMAppearanceConfig>) => {
    onChange({ ...appearance, ...patch });
  };

  const applyBaseLook = (mode: GNMLookMode) => {
    update({
      lookMode: mode,
      ...BASE_LOOK_STYLES[mode],
    });
  };

  const applyIdentityPreset = (preset: GNMIdentityPreset, seed = identitySeed) => {
    if (!model) return;
    const coeffs = buildIdentityPresetCoeffs(model.identityDim, preset, seed);
    update({
      identityPreset: preset,
      identityCoeffs: coeffs,
    });
  };

  const applyLightingPreset = (preset: GNMLightingPreset) => {
    const cfg = LIGHTING_PRESETS[preset];
    update({
      lightingPreset: preset,
      keyIntensity: cfg.keyIntensity,
      rimColor: cfg.rimColor,
    });
  };

  const handleResetView = () => {
    setResetSignal((n) => n + 1);
    if (controlsRef.current) {
      controlsRef.current.target.set(0, 0, 0);
      controlsRef.current.object.position.set(0, 0.12, 4.4);
      controlsRef.current.update();
    }
  };

  const handleSnapshot = () => {
    const dataUrl = captureRef.current?.();
    if (!dataUrl) {
      flashNotice("Renderer not ready");
      return;
    }
    const a = document.createElement("a");
    a.href = dataUrl;
    a.download = `gnm-appearance-${appearance.lookMode}.png`;
    a.click();
    flashNotice("Snapshot downloaded");
  };

  const handleSaveLook = () => {
    const trimmed = lookName.trim();
    if (!trimmed) {
      flashNotice("Enter a look name first");
      return;
    }
    const newLook: SavedGNMLook = {
      id: `${Date.now()}`,
      name: trimmed,
      createdAt: new Date().toLocaleDateString(),
      config: JSON.parse(JSON.stringify(appearance)),
    };
    const next = [newLook, ...savedLooks];
    setSavedLooks(next);
    saveSavedLooks(next);
    setLookName("");
    flashNotice(`Saved "${trimmed}"`);
  };

  const handleDeleteLook = (id: string) => {
    const next = savedLooks.filter((l) => l.id !== id);
    setSavedLooks(next);
    saveSavedLooks(next);
  };

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(appearance, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `gnm-appearance-${appearance.lookMode}.json`;
    a.click();
    URL.revokeObjectURL(url);
    flashNotice("Exported appearance JSON");
  };

  const handleImportJson = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    file
      .text()
      .then((text) => {
        const parsed = JSON.parse(text) as Partial<GNMAppearanceConfig>;
        onChange({
          ...DEFAULT_APPEARANCE,
          ...parsed,
          identityCoeffs: parsed.identityCoeffs || {},
          expressions: parsed.expressions || {},
        });
        flashNotice("Imported appearance");
      })
      .catch(() => flashNotice("Invalid JSON file"))
      .finally(() => {
        e.target.value = "";
      });
  };

  const stopWebcam = () => {
    if (webcamStream) {
      webcamStream.getTracks().forEach((t) => t.stop());
      setWebcamStream(null);
    }
    setWebcamError(null);
  };

  const runPhotoMatch = async (dataUrl: string, mimeType: string) => {
    setIsMatching(true);
    setMatchError(null);
    setMatchSummary(null);
    try {
      const res = await fetch("/api/match-appearance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ imageData: dataUrl, mimeType }),
      });
      const payload = (await res.json().catch(() => ({}))) as {
        appearance?: Partial<GNMAppearanceConfig>;
        summary?: string;
        error?: string;
      };
      if (!res.ok || !payload.appearance) {
        throw new Error(payload.error || `Request failed (${res.status})`);
      }

      setPreviousAppearance(JSON.parse(JSON.stringify(appearance)));
      onChange({
        ...appearance,
        ...payload.appearance,
        identityCoeffs: payload.appearance.identityCoeffs || {},
        expressions: payload.appearance.expressions || {},
      });
      setMatchSummary(payload.summary || "Matched portrait appearance.");
      flashNotice("Appearance matched to photo");
    } catch (err) {
      setMatchError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsMatching(false);
    }
  };

  const handlePhotoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    stopWebcam();
    setMatchError(null);
    setMatchSummary(null);
    try {
      const resized = await readFileAsResizedDataUrl(file);
      setPhotoPreview(resized.dataUrl);
      setPhotoMime(resized.mimeType);
      await runPhotoMatch(resized.dataUrl, resized.mimeType);
    } catch (err) {
      setMatchError(err instanceof Error ? err.message : "Could not load photo.");
    }
  };

  const handleStartWebcam = async () => {
    setWebcamError(null);
    setMatchError(null);
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices ||
      !navigator.mediaDevices.getUserMedia
    ) {
      setWebcamError("Camera capture is not available in this browser.");
      return;
    }
    try {
      if (navigator.mediaDevices.enumerateDevices) {
        const devices = await navigator.mediaDevices.enumerateDevices();
        if (devices.length > 0 && !devices.some((d) => d.kind === "videoinput")) {
          setWebcamError("No camera detected on this device.");
          return;
        }
      }
      const stream = await navigator.mediaDevices.getUserMedia({ video: true });
      setWebcamStream(stream);
    } catch (err) {
      const name = err instanceof Error ? err.name : "";
      if (name === "NotFoundError" || name === "DevicesNotFoundError") {
        setWebcamError("No camera detected on this device.");
      } else if (name === "NotAllowedError" || name === "PermissionDeniedError") {
        setWebcamError("Camera permission denied.");
      } else {
        setWebcamError(err instanceof Error ? err.message : "Camera unavailable.");
      }
    }
  };

  const handleCaptureWebcam = async () => {
    const video = webcamVideoRef.current;
    if (!video || video.videoWidth === 0) {
      setWebcamError("Camera stream is still starting.");
      return;
    }
    try {
      const resized = resizeImageToJpegDataUrl(video);
      stopWebcam();
      setPhotoPreview(resized.dataUrl);
      setPhotoMime(resized.mimeType);
      await runPhotoMatch(resized.dataUrl, resized.mimeType);
    } catch (err) {
      setMatchError(err instanceof Error ? err.message : "Capture failed.");
    }
  };

  const handleUndoMatch = () => {
    if (!previousAppearance) return;
    onChange(previousAppearance);
    setPreviousAppearance(null);
    setMatchSummary(null);
    flashNotice("Reverted previous look");
  };

  const lighting = LIGHTING_PRESETS[appearance.lightingPreset];
  const backdrop = BACKDROP_STYLES[appearance.backdrop];

  // Pick curated real identity indices from model.identityNames (head_000..011 + eye/teeth)
  const identitySliders = useMemo(() => {
    if (!model) return [];
    const list: { index: number; label: string }[] = [];
    for (let i = 0; i < Math.min(12, model.identityDim); i++) {
      list.push({
        index: i,
        label: `Head Shape ${String(i + 1).padStart(2, "0")}`,
      });
    }
    model.identityNames.forEach((name, idx) => {
      if (idx >= 12 && (name.startsWith("eyeball") || name.startsWith("teeth_000") || name.startsWith("teeth_001"))) {
        list.push({
          index: idx,
          label: name
            .replace(/_/g, " ")
            .replace(/\b\w/g, (c) => c.toUpperCase()),
        });
      }
    });
    return list;
  }, [model]);

  return (
    <div className="max-w-[1440px] mx-auto px-6 py-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
      {/* Left: Live 3D GNM Viewport */}
      <div className="lg:col-span-7 xl:col-span-8 flex flex-col">
        <div
          className={`relative rounded-xl border border-white/10 overflow-hidden h-[560px] lg:h-[calc(100vh-140px)] min-h-[540px] ${backdrop.bgClass}`}
        >
          {/* Top-left subtle info */}
          <div
            className={`absolute top-4 left-5 z-10 pointer-events-none flex items-center gap-2 text-xs font-mono ${
              backdrop.lightText ? "text-slate-300" : "text-slate-700"
            }`}
          >
            <span className="font-semibold">GNM v4.0</span>
            <span aria-hidden="true">·</span>
            <span>
              {model
                ? `${model.vertexCount.toLocaleString()} vertices · ${model.expressionDim} expressions`
                : loadError
                ? "Load error"
                : `Loading ${Math.round(progress * 100)}%`}
            </span>
          </div>

          {/* Top-right viewport utilities */}
          <div className="absolute top-3 right-3 z-10 flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => update({ showWireframe: !appearance.showWireframe })}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition whitespace-nowrap ${
                appearance.showWireframe
                  ? "bg-indigo-600 text-white border-indigo-500"
                  : "bg-slate-950/90 text-slate-200 border-white/15 hover:bg-slate-900"
              }`}
            >
              <Grid className="w-3.5 h-3.5" />
              Wireframe
            </button>
            <button
              type="button"
              onClick={handleResetView}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-950/90 text-slate-200 border border-white/15 hover:bg-slate-900 transition whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset View
            </button>
            <button
              type="button"
              onClick={handleSnapshot}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-950/90 text-slate-200 border border-white/15 hover:bg-slate-900 transition whitespace-nowrap"
            >
              <Camera className="w-3.5 h-3.5" />
              Snapshot
            </button>
          </div>

          {!webglOk || contextLost ? (
            <GNMCanvas2DFallback
              modelReady={Boolean(model)}
              appearance={appearance}
              transparency={1}
              captureRef={captureRef}
              resetSignal={resetSignal}
            />
          ) : (
            <SceneErrorBoundary
              onError={() => setWebglOk(false)}
              fallback={
                <GNMCanvas2DFallback
                  modelReady={Boolean(model)}
                  appearance={appearance}
                  transparency={1}
                  captureRef={captureRef}
                  resetSignal={resetSignal}
                />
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
                  const rawGl = gl.getContext();
                  if (!rawGl || rawGl.isContextLost() || rawGl.getContextAttributes() === null) {
                    setContextLost(true);
                  }
                }}
              >
                <color attach="background" args={[backdrop.bgHex]} />
                <PerspectiveCamera makeDefault position={[0, 0.12, 4.4]} fov={36} />
                <StudioEnvironment />
                <SnapshotBridge captureRef={captureRef} />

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

                {model && (
                  <GNMAvatarMesh
                    transparency={1}
                    appearance={appearance}
                    scale={8.6}
                  />
                )}

                <OrbitControls
                  ref={controlsRef}
                  enablePan={false}
                  enableDamping
                  minDistance={2.2}
                  maxDistance={6.8}
                  minPolarAngle={Math.PI / 4}
                  maxPolarAngle={Math.PI / 1.35}
                />
              </Canvas>
            </SceneErrorBoundary>
          )}

          {/* Bottom-left notice / helper */}
          <div className="absolute bottom-3 left-5 right-5 z-10 flex items-center justify-between pointer-events-none">
            <span
              className={`text-xs ${
                backdrop.lightText ? "text-slate-400" : "text-slate-600"
              }`}
            >
              Drag to orbit · Scroll to zoom · Changes sync to Orchestrator
            </span>
            {notice && (
              <span className="px-3 py-1 rounded-md bg-slate-950/92 border border-indigo-400/40 text-xs text-indigo-200">
                {notice}
              </span>
            )}
          </div>

          {!model && (
            <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
              <div className="w-64 px-5 py-4 rounded-xl bg-slate-950/92 border border-white/10 text-center">
                {loadError ? (
                  <p className="text-xs text-rose-400">
                    Failed to load GNM model: {loadError}
                  </p>
                ) : (
                  <>
                    <p className="text-xs text-slate-200 mb-2">
                      Loading Google GNM v4.0 ({Math.round(progress * 100)}%)
                    </p>
                    <div className="h-1.5 bg-slate-800 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-indigo-500 transition-all duration-150"
                        style={{ width: `${Math.max(4, Math.round(progress * 100))}%` }}
                      />
                    </div>
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Right: Appearance Studio Inspector */}
      <aside className="lg:col-span-5 xl:col-span-4 rounded-xl bg-slate-900 border border-slate-800 flex flex-col h-[620px] lg:h-[calc(100vh-140px)] min-h-[540px] overflow-hidden">
        <div className="px-5 pt-5 pb-4 border-b border-slate-800 space-y-3.5">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-white tracking-tight">
                Appearance Editor
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Match a photo, style hair, shape, and lighting
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                onChange({ ...DEFAULT_APPEARANCE });
                setPreviousAppearance(null);
                setMatchSummary(null);
                flashNotice("Reset to default look");
              }}
              className="px-3 py-1.5 text-xs text-slate-300 border border-slate-700 rounded-lg hover:bg-slate-800 hover:text-white transition whitespace-nowrap shrink-0"
            >
              Reset All
            </button>
          </div>

          {/* Match Appearance from Photo */}
          <div className="rounded-lg bg-slate-950 border border-slate-800 p-3 space-y-2.5">
            <div className="flex items-center gap-3">
              {photoPreview ? (
                <div className="relative w-11 h-11 rounded-md overflow-hidden border border-white/15 shrink-0">
                  <img
                    src={photoPreview}
                    alt="Portrait reference"
                    className="w-full h-full object-cover"
                  />
                </div>
              ) : (
                <div className="w-11 h-11 rounded-md bg-slate-900 border border-slate-800 flex items-center justify-center shrink-0">
                  <ImagePlus className="w-4 h-4 text-indigo-400" />
                </div>
              )}

              <div className="min-w-0 flex-1">
                <div className="text-xs font-medium text-slate-100">
                  Match from Photo
                </div>
                <div className="text-[11px] text-slate-400 truncate">
                  {isMatching
                    ? "Analyzing skin, eyes, hair, and shape..."
                    : matchSummary
                    ? matchSummary
                    : "Upload or capture a portrait photo"}
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  disabled={isMatching}
                  onClick={() => photoInputRef.current?.click()}
                  className="px-2.5 py-1.5 rounded-md bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium transition disabled:opacity-50 whitespace-nowrap flex items-center gap-1.5"
                >
                  {isMatching ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Upload className="w-3.5 h-3.5" />
                  )}
                  {photoPreview ? "Replace" : "Upload"}
                </button>
                <button
                  type="button"
                  disabled={isMatching}
                  onClick={webcamStream ? stopWebcam : handleStartWebcam}
                  title={webcamStream ? "Close camera" : "Capture from camera"}
                  className="p-1.5 rounded-md bg-slate-900 border border-slate-700 text-slate-300 hover:text-white transition disabled:opacity-50"
                >
                  {webcamStream ? (
                    <X className="w-3.5 h-3.5" />
                  ) : (
                    <Camera className="w-3.5 h-3.5" />
                  )}
                </button>
                <input
                  ref={photoInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={handlePhotoSelect}
                  className="hidden"
                />
              </div>
            </div>

            {webcamStream && (
              <div className="space-y-2 pt-1">
                <video
                  ref={(el) => {
                    webcamVideoRef.current = el;
                    if (el && el.srcObject !== webcamStream) {
                      el.srcObject = webcamStream;
                    }
                  }}
                  autoPlay
                  playsInline
                  muted
                  className="w-full h-36 object-cover rounded-md bg-black border border-slate-800"
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={handleCaptureWebcam}
                    className="flex-1 py-1.5 rounded-md bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium transition"
                  >
                    Capture &amp; Match
                  </button>
                  <button
                    type="button"
                    onClick={stopWebcam}
                    className="px-3 py-1.5 rounded-md bg-slate-900 border border-slate-700 text-slate-300 text-xs hover:text-white transition"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {(matchError || webcamError) && (
              <p className="text-[11px] text-rose-400 leading-snug">
                {matchError || webcamError}
              </p>
            )}

            {photoPreview && !isMatching && !webcamStream && (
              <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-800/80">
                <button
                  type="button"
                  onClick={() => runPhotoMatch(photoPreview, photoMime)}
                  className="text-[11px] text-indigo-300 hover:text-indigo-200 transition whitespace-nowrap"
                >
                  Re-match photo
                </button>
                <div className="flex items-center gap-3">
                  {previousAppearance && (
                    <button
                      type="button"
                      onClick={handleUndoMatch}
                      className="flex items-center gap-1 text-[11px] text-slate-300 hover:text-white transition whitespace-nowrap"
                    >
                      <Undo2 className="w-3 h-3" />
                      Undo match
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setPhotoPreview(null);
                      setMatchSummary(null);
                      setMatchError(null);
                    }}
                    className="text-[11px] text-slate-500 hover:text-slate-300 transition whitespace-nowrap"
                  >
                    Clear
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Segmented Inspector Tabs */}
          <div className="grid grid-cols-6 gap-1 p-1 bg-slate-950 rounded-lg">
            {(
              [
                ["identity", "Identity"],
                ["hair", "Hair"],
                ["color", "Color"],
                ["material", "Material"],
                ["pose", "Pose"],
                ["scene", "Scene"],
              ] as [EditorTab, string][]
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                className={`py-1.5 px-1 text-[11px] font-medium rounded-md transition whitespace-nowrap ${
                  activeTab === id
                    ? "bg-indigo-600 text-white"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Scrollable Controls */}
        <div className="flex-1 overflow-y-auto px-5 py-5 space-y-6">
          {activeTab === "identity" && (
            <>
              <section className="space-y-3">
                <h3 className="text-xs font-semibold text-slate-200">
                  Identity Presets
                </h3>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    ["default", "sculpted", "soft", "angular"] as GNMIdentityPreset[]
                  ).map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      disabled={!model}
                      onClick={() => applyIdentityPreset(preset)}
                      className={`py-2 px-3 rounded-lg text-xs font-medium border capitalize transition ${
                        appearance.identityPreset === preset
                          ? "bg-indigo-600/20 border-indigo-400 text-indigo-100"
                          : "bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-600"
                      } disabled:opacity-50`}
                    >
                      {preset}
                    </button>
                  ))}
                  <button
                    type="button"
                    disabled={!model}
                    onClick={() => {
                      const nextSeed = identitySeed + 1;
                      setIdentitySeed(nextSeed);
                      applyIdentityPreset("randomized", nextSeed);
                    }}
                    className="col-span-2 py-2 px-3 rounded-lg text-xs font-medium bg-slate-950 border border-slate-700 text-slate-200 hover:border-indigo-400 transition flex items-center justify-center gap-1.5 disabled:opacity-50"
                  >
                    <Shuffle className="w-3.5 h-3.5 text-indigo-400" />
                    Randomize Shape
                  </button>
                </div>
              </section>

              <section className="space-y-4 pt-4 border-t border-slate-800">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-slate-200">
                    Principal Shape Components
                  </h3>
                  <button
                    type="button"
                    onClick={() =>
                      update({ identityPreset: "default", identityCoeffs: {} })
                    }
                    className="text-xs text-slate-400 hover:text-white transition"
                  >
                    Zero All
                  </button>
                </div>
                <div className="space-y-3.5">
                  {identitySliders.map((item) => {
                    const value = appearance.identityCoeffs[item.index] ?? 0;
                    return (
                      <SliderField
                        key={item.index}
                        label={item.label}
                        value={value}
                        min={-3}
                        max={3}
                        step={0.05}
                        onChange={(v) =>
                          update({
                            identityPreset: "randomized",
                            identityCoeffs: {
                              ...appearance.identityCoeffs,
                              [item.index]: v,
                            },
                          })
                        }
                      />
                    );
                  })}
                </div>
              </section>
            </>
          )}

          {activeTab === "hair" && (
            <>
              <section className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-slate-200">
                    Hair Style
                  </h3>
                  <button
                    type="button"
                    onClick={() =>
                      update({
                        hairStyle: "none",
                      })
                    }
                    className="text-xs text-slate-400 hover:text-white transition"
                  >
                    Remove Hair
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {HAIR_STYLES.map((style) => {
                    const active = appearance.hairStyle === style.id;
                    return (
                      <button
                        key={style.id}
                        type="button"
                        onClick={() =>
                          update({ hairStyle: style.id as GNMHairStyle })
                        }
                        className={`text-left p-2.5 rounded-lg border transition ${
                          active
                            ? "bg-indigo-600/20 border-indigo-400 text-white"
                            : "bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-600"
                        }`}
                      >
                        <div className="text-xs font-medium">{style.label}</div>
                        <div className="text-[11px] text-slate-400 mt-0.5 leading-tight">
                          {style.description}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </section>

              <section className="space-y-5 pt-4 border-t border-slate-800">
                <h3 className="text-xs font-semibold text-slate-200">
                  Hair Color
                </h3>
                <ColorField
                  label="Base Color"
                  value={appearance.hairColor}
                  swatches={HAIR_SWATCHES}
                  onChange={(hairColor) => update({ hairColor })}
                />
                <ColorField
                  label="Highlight & Sheen"
                  value={appearance.hairHighlightColor}
                  onChange={(hairHighlightColor) =>
                    update({ hairHighlightColor })
                  }
                />
              </section>

              <section className="space-y-4 pt-4 border-t border-slate-800">
                <h3 className="text-xs font-semibold text-slate-200">
                  Finish &amp; Fit
                </h3>
                <SliderField
                  label="Roughness"
                  value={appearance.hairRoughness}
                  min={0.18}
                  max={0.95}
                  onChange={(hairRoughness) => update({ hairRoughness })}
                />
                <SliderField
                  label="Volume / Fit"
                  value={appearance.hairScale}
                  min={0.92}
                  max={1.16}
                  step={0.01}
                  displayValue={`${Math.round(appearance.hairScale * 100)}%`}
                  onChange={(hairScale) => update({ hairScale })}
                />
              </section>
            </>
          )}

          {activeTab === "color" && (
            <>
              <section className="space-y-3">
                <h3 className="text-xs font-semibold text-slate-200">
                  Base Palette
                </h3>
                <div className="grid grid-cols-3 gap-2">
                  {(["digital", "natural", "porcelain"] as GNMLookMode[]).map(
                    (mode) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => applyBaseLook(mode)}
                        className={`py-2 px-3 rounded-lg text-xs font-medium border capitalize transition ${
                          appearance.lookMode === mode
                            ? "bg-indigo-600 text-white border-indigo-500"
                            : "bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-600"
                        }`}
                      >
                        {mode}
                      </button>
                    )
                  )}
                </div>
              </section>

              <section className="space-y-5 pt-4 border-t border-slate-800">
                <h3 className="text-xs font-semibold text-slate-200">
                  Skin & Lips
                </h3>
                <ColorField
                  label="Skin Base"
                  value={appearance.skinColor}
                  swatches={SKIN_SWATCHES}
                  onChange={(skinColor) => update({ skinColor })}
                />
                <ColorField
                  label="Lip Tint"
                  value={appearance.lipColor}
                  swatches={LIP_SWATCHES}
                  onChange={(lipColor) => update({ lipColor })}
                />
                <SliderField
                  label="Lip Blend Strength"
                  value={appearance.lipStrength}
                  min={0}
                  max={1}
                  displayValue={`${Math.round(appearance.lipStrength * 100)}%`}
                  onChange={(lipStrength) => update({ lipStrength })}
                />
              </section>

              <section className="space-y-5 pt-4 border-t border-slate-800">
                <h3 className="text-xs font-semibold text-slate-200">
                  Eyes
                </h3>
                <ColorField
                  label="Iris Color"
                  value={appearance.irisColor}
                  swatches={IRIS_SWATCHES}
                  onChange={(irisColor) => update({ irisColor })}
                />
                <ColorField
                  label="Sclera"
                  value={appearance.scleraColor}
                  onChange={(scleraColor) => update({ scleraColor })}
                />
                <ColorField
                  label="Pupil"
                  value={appearance.pupilColor}
                  onChange={(pupilColor) => update({ pupilColor })}
                />
              </section>

              <section className="space-y-5 pt-4 border-t border-slate-800">
                <h3 className="text-xs font-semibold text-slate-200">
                  Oral Cavity
                </h3>
                <ColorField
                  label="Teeth"
                  value={appearance.teethColor}
                  onChange={(teethColor) => update({ teethColor })}
                />
                <ColorField
                  label="Gums"
                  value={appearance.gumsColor}
                  onChange={(gumsColor) => update({ gumsColor })}
                />
                <ColorField
                  label="Tongue"
                  value={appearance.tongueColor}
                  onChange={(tongueColor) => update({ tongueColor })}
                />
              </section>
            </>
          )}

          {activeTab === "material" && (
            <>
              <section className="space-y-4">
                <h3 className="text-xs font-semibold text-slate-200">
                  Surface Finish
                </h3>
                <SliderField
                  label="Roughness"
                  value={appearance.roughness}
                  min={0.08}
                  max={0.95}
                  onChange={(roughness) => update({ roughness })}
                />
                <SliderField
                  label="Metalness"
                  value={appearance.metalness}
                  min={0}
                  max={0.95}
                  onChange={(metalness) => update({ metalness })}
                />
                <SliderField
                  label="Clearcoat"
                  value={appearance.clearcoat}
                  min={0}
                  max={1}
                  onChange={(clearcoat) => update({ clearcoat })}
                />
                <SliderField
                  label="Skin Sheen"
                  value={appearance.sheen}
                  min={0}
                  max={1}
                  onChange={(sheen) => update({ sheen })}
                />
                <ColorField
                  label="Sheen Tint"
                  value={appearance.sheenColor}
                  onChange={(sheenColor) => update({ sheenColor })}
                />
              </section>

              <section className="space-y-4 pt-4 border-t border-slate-800">
                <h3 className="text-xs font-semibold text-slate-200">
                  Ocular Optics
                </h3>
                <SliderField
                  label="Iris Glow"
                  value={appearance.eyeEmissive}
                  min={0}
                  max={1.5}
                  onChange={(eyeEmissive) => update({ eyeEmissive })}
                />
                <SliderField
                  label="Cornea Gloss"
                  value={appearance.corneaOpacity}
                  min={0}
                  max={0.6}
                  onChange={(corneaOpacity) => update({ corneaOpacity })}
                />
              </section>

              <section className="space-y-4 pt-4 border-t border-slate-800">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-200">
                    Topology Wireframe
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      update({ showWireframe: !appearance.showWireframe })
                    }
                    className={`px-3 py-1 rounded-md text-xs font-medium border transition ${
                      appearance.showWireframe
                        ? "bg-indigo-600 text-white border-indigo-500"
                        : "bg-slate-950 text-slate-300 border-slate-700"
                    }`}
                  >
                    {appearance.showWireframe ? "Shown" : "Hidden"}
                  </button>
                </div>
                <ColorField
                  label="Wireframe Color"
                  value={appearance.wireframeColor}
                  onChange={(wireframeColor) => update({ wireframeColor })}
                />
              </section>
            </>
          )}

          {activeTab === "pose" && (
            <>
              <section className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-slate-200">
                    Expression Presets
                  </h3>
                  <button
                    type="button"
                    onClick={() =>
                      update({
                        expressionPreset: "neutral",
                        expressions: {},
                        headYaw: 0,
                        headPitch: 0,
                        gazeX: 0,
                        gazeY: 0,
                      })
                    }
                    className="text-xs text-slate-400 hover:text-white transition"
                  >
                    Reset Pose
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      "neutral",
                      "smile",
                      "focused",
                      "surprised",
                      "expressive",
                    ] as GNMExpressionPreset[]
                  ).map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() =>
                        update({ expressionPreset: preset, expressions: {} })
                      }
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium border capitalize transition ${
                        appearance.expressionPreset === preset
                          ? "bg-indigo-600 text-white border-indigo-500"
                          : "bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-600"
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </section>

              <section className="space-y-4 pt-4 border-t border-slate-800">
                <h3 className="text-xs font-semibold text-slate-200">
                  Head & Gaze
                </h3>
                <SliderField
                  label="Head Turn (Yaw)"
                  value={appearance.headYaw}
                  min={-0.65}
                  max={0.65}
                  onChange={(headYaw) => update({ headYaw })}
                />
                <SliderField
                  label="Head Tilt (Pitch)"
                  value={appearance.headPitch}
                  min={-0.45}
                  max={0.45}
                  onChange={(headPitch) => update({ headPitch })}
                />
                <SliderField
                  label="Gaze Horizontal"
                  value={appearance.gazeX}
                  min={-0.8}
                  max={0.8}
                  onChange={(gazeX) => update({ gazeX })}
                />
                <SliderField
                  label="Gaze Vertical"
                  value={appearance.gazeY}
                  min={-0.6}
                  max={0.6}
                  onChange={(gazeY) => update({ gazeY })}
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => update({ autoBlink: !appearance.autoBlink })}
                    className={`flex-1 py-2 px-3 rounded-lg text-xs font-medium border transition ${
                      appearance.autoBlink
                        ? "bg-indigo-600/20 border-indigo-400 text-indigo-100"
                        : "bg-slate-950 border-slate-800 text-slate-400"
                    }`}
                  >
                    Auto-Blink: {appearance.autoBlink ? "On" : "Off"}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      update({ followPointer: !appearance.followPointer })
                    }
                    className={`flex-1 py-2 px-3 rounded-lg text-xs font-medium border transition ${
                      appearance.followPointer
                        ? "bg-indigo-600/20 border-indigo-400 text-indigo-100"
                        : "bg-slate-950 border-slate-800 text-slate-400"
                    }`}
                  >
                    Follow Pointer: {appearance.followPointer ? "On" : "Off"}
                  </button>
                </div>
              </section>

              {EXPRESSION_GROUPS.map((group) => (
                <section
                  key={group.label}
                  className="space-y-3.5 pt-4 border-t border-slate-800"
                >
                  <h3 className="text-xs font-semibold text-slate-200">
                    {group.label}
                  </h3>
                  {group.keys.map((key) => {
                    const value = appearance.expressions[key] ?? 0;
                    return (
                      <SliderField
                        key={key}
                        label={formatExpressionLabel(key)}
                        value={value}
                        min={0}
                        max={1}
                        step={0.02}
                        displayValue={`${Math.round(value * 100)}%`}
                        onChange={(v) =>
                          update({
                            expressions: {
                              ...appearance.expressions,
                              [key]: v,
                            },
                          })
                        }
                      />
                    );
                  })}
                </section>
              ))}
            </>
          )}

          {activeTab === "scene" && (
            <>
              <section className="space-y-4">
                <h3 className="text-xs font-semibold text-slate-200">
                  Lighting Rig
                </h3>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    ["studio", "warm", "cool", "dramatic"] as GNMLightingPreset[]
                  ).map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => applyLightingPreset(preset)}
                      className={`py-2 px-3 rounded-lg text-xs font-medium border transition ${
                        appearance.lightingPreset === preset
                          ? "bg-indigo-600 text-white border-indigo-500"
                          : "bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-600"
                      }`}
                    >
                      {LIGHTING_PRESETS[preset].label}
                    </button>
                  ))}
                </div>
                <SliderField
                  label="Key Light Intensity"
                  value={appearance.keyIntensity}
                  min={0.5}
                  max={3.5}
                  onChange={(keyIntensity) => update({ keyIntensity })}
                />
                <ColorField
                  label="Rim Light Color"
                  value={appearance.rimColor}
                  onChange={(rimColor) => update({ rimColor })}
                />
              </section>

              <section className="space-y-3 pt-4 border-t border-slate-800">
                <h3 className="text-xs font-semibold text-slate-200">
                  Backdrop
                </h3>
                <div className="grid grid-cols-3 gap-2">
                  {(["obsidian", "slate", "studio"] as GNMBackdropMode[]).map(
                    (mode) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => update({ backdrop: mode })}
                        className={`py-2 px-2.5 rounded-lg text-xs font-medium border transition whitespace-nowrap ${
                          appearance.backdrop === mode
                            ? "bg-indigo-600 text-white border-indigo-500"
                            : "bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-600"
                        }`}
                      >
                        {BACKDROP_STYLES[mode].label}
                      </button>
                    )
                  )}
                </div>
              </section>

              <section className="space-y-3 pt-4 border-t border-slate-800">
                <h3 className="text-xs font-semibold text-slate-200">
                  Saved Looks
                </h3>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={lookName}
                    onChange={(e) => setLookName(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && handleSaveLook()}
                    placeholder="Look name (e.g. Obsidian Default)"
                    className="flex-1 min-w-0 bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-indigo-500"
                  />
                  <button
                    type="button"
                    onClick={handleSaveLook}
                    className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-500 transition whitespace-nowrap shrink-0"
                  >
                    <Save className="w-3.5 h-3.5" />
                    Save
                  </button>
                </div>

                {savedLooks.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    No saved looks yet. Your active changes persist automatically.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-800 border border-slate-800 rounded-lg overflow-hidden">
                    {savedLooks.map((look) => (
                      <div
                        key={look.id}
                        className="flex items-center justify-between gap-2 px-3 py-2.5 bg-slate-950"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            onChange({ ...look.config });
                            flashNotice(`Loaded "${look.name}"`);
                          }}
                          className="text-left min-w-0 flex-1 hover:text-indigo-300 transition"
                        >
                          <div className="text-xs font-medium text-slate-200 truncate">
                            {look.name}
                          </div>
                          <div className="text-[11px] text-slate-500 capitalize">
                            {look.config.lookMode} ·{" "}
                            {HAIR_STYLES.find((h) => h.id === look.config.hairStyle)?.label || "No Hair"}{" "}
                            · {look.createdAt}
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteLook(look.id)}
                          aria-label={`Delete ${look.name}`}
                          className="p-1.5 text-slate-500 hover:text-rose-400 transition"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex gap-2 pt-2">
                  <button
                    type="button"
                    onClick={handleExportJson}
                    className="flex-1 flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-slate-950 border border-slate-700 text-xs text-slate-200 hover:border-slate-500 transition"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Export JSON
                  </button>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="flex-1 flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-slate-950 border border-slate-700 text-xs text-slate-200 hover:border-slate-500 transition"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    Import JSON
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="application/json"
                    onChange={handleImportJson}
                    className="hidden"
                  />
                </div>
              </section>
            </>
          )}
        </div>

        {/* Sticky footer inside panel */}
        <div className="px-5 py-3.5 border-t border-slate-800 bg-slate-900 flex items-center justify-between gap-3">
          <span className="text-xs text-slate-400">Saved automatically</span>
          <button
            type="button"
            onClick={onOpenOrchestrator}
            className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-500 transition whitespace-nowrap"
          >
            Done Editing
          </button>
        </div>
      </aside>
    </div>
  );
}
