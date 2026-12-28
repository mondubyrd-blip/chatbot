import { useState, useEffect, useRef } from "react";
import { motion, AnimatePresence } from "motion/react";
import { Brain, Eye, Zap, MessageSquare, User, Activity, Layers, ChevronRight, Mic, Camera, Send, Volume2, Sparkles } from "lucide-react";
import Avatar from "./components/Avatar";
import GNMAppearanceEditor from "./pages/GNMAppearanceEditor";
import {
  GNMAppearanceConfig,
  loadStoredAppearance,
  saveStoredAppearance,
} from "./modules/visual-manifestation/gnm_appearance";
import { GoogleGenAI } from "@google/genai";
import { ExpressionManager, LipSyncData } from "./modules/expression-layer/expression_manager";

interface ModuleStatus {
  core: boolean;
  stt_input: boolean;
  llm_cognition: boolean;
  tts_voice: boolean;
  human_rig: boolean;
}

const MODULE_INFO = [
  { id: "core", name: "Core Engine", icon: Brain, color: "text-indigo-400", bg: "bg-indigo-400/10", desc: "The Root LLM (The Brain)" },
  { id: "stt_input", name: "STT Input", icon: Eye, color: "text-emerald-400", bg: "bg-emerald-400/10", desc: "Input Plugins (Vision/Audio)" },
  { id: "llm_cognition", name: "LLM Cognition", icon: Zap, color: "text-amber-400", bg: "bg-amber-400/10", desc: "Logic Plugins (Reasoning/Memory)" },
  { id: "tts_voice", name: "TTS Voice", icon: MessageSquare, color: "text-rose-400", bg: "bg-rose-400/10", desc: "Output Plugins (Voice/Lip Sync)" },
  { id: "human_rig", name: "GNM v4.0 Head", icon: User, color: "text-sky-400", bg: "bg-sky-400/10", desc: "Google GNM OpenXR 3D Rig" },
];

export default function App() {
  const [modules, setModules] = useState<ModuleStatus>({
    core: true,
    stt_input: false,
    llm_cognition: false,
    tts_voice: false,
    human_rig: false,
  });

  const [transparency, setTransparency] = useState(0.2);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [lipSyncData, setLipSyncData] = useState<LipSyncData | null>(null);
  const [isThinking, setIsThinking] = useState(false);
  const [isGeneratingAvatar, setIsGeneratingAvatar] = useState(false);
  const [inputText, setInputText] = useState("");
  const [response, setResponse] = useState("");
  const videoRef = useRef<HTMLVideoElement>(null);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [activePage, setActivePage] = useState<"orchestrator" | "appearance">(() =>
    typeof window !== "undefined" && window.location.hash === "#appearance"
      ? "appearance"
      : "orchestrator"
  );
  const [appearance, setAppearance] = useState<GNMAppearanceConfig>(() =>
    loadStoredAppearance()
  );

  const navigateTo = (page: "orchestrator" | "appearance") => {
    setActivePage(page);
    window.history.replaceState(null, "", page === "appearance" ? "#appearance" : "#");
  };

  const handleAppearanceChange = (next: GNMAppearanceConfig) => {
    setAppearance(next);
    saveStoredAppearance(next);
  };

  useEffect(() => {
    fetch("/api/modules")
      .then((res) => res.json())
      .then((data) => setModules(data));
  }, []);

  useEffect(() => {
    const activeCount = Object.entries(modules).filter(([key, val]) => key !== "core" && val).length;
    // Transparency state-machine:
    // 0 active: 0.2
    // 2 active (50%): 0.6
    // 4 active (100%): 1.0
    setTransparency(0.2 + (activeCount / 4) * 0.8);

    // Handle Perception (Camera)
    let cancelled = false;
    const enableCamera = async () => {
      if (
        typeof navigator === "undefined" ||
        !navigator.mediaDevices ||
        !navigator.mediaDevices.getUserMedia
      ) {
        if (!cancelled) {
          setCameraError("Camera access is not available in this browser.");
        }
        return;
      }

      try {
        if (navigator.mediaDevices.enumerateDevices) {
          const devices = await navigator.mediaDevices.enumerateDevices();
          if (
            devices.length > 0 &&
            !devices.some((device) => device.kind === "videoinput")
          ) {
            if (!cancelled) {
              setCameraError("No camera detected on this device.");
            }
            return;
          }
        }

        const s = await navigator.mediaDevices.getUserMedia({ video: true });
        if (cancelled) {
          s.getTracks().forEach((track) => track.stop());
          return;
        }
        setStream(s);
        setCameraError(null);
      } catch (err) {
        if (cancelled) return;
        const name = err instanceof Error ? err.name : "";
        if (name === "NotFoundError" || name === "DevicesNotFoundError") {
          setCameraError("No camera detected on this device.");
        } else if (name === "NotAllowedError" || name === "PermissionDeniedError") {
          setCameraError("Camera permission denied.");
        } else {
          setCameraError(err instanceof Error ? err.message : "Camera unavailable.");
        }
      }
    };

    if (modules.stt_input && !stream && !cameraError) {
      enableCamera();
    } else if (!modules.stt_input && stream) {
      stream.getTracks().forEach((track) => track.stop());
      setStream(null);
      setCameraError(null);
    }

    return () => {
      cancelled = true;
    };
  }, [modules, stream, cameraError]);

  const retryCamera = () => {
    setCameraError(null);
  };

  const toggleModule = async (moduleId: string) => {
    if (moduleId === "core") return;

    const res = await fetch("/api/modules/toggle", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ module: moduleId }),
    });
    const data = await res.json();
    if (data.success) {
      setModules(data.activeModules);
    }
  };

  const handleSpeak = (text: string) => {
    if (!modules.tts_voice) return;
    
    setIsSpeaking(true);
    const expressionManager = new ExpressionManager();
    const data = expressionManager.speak(text, () => {
      setIsSpeaking(false);
      setLipSyncData(null);
    });
    setLipSyncData(data);
  };

  const handleThink = async () => {
    if (!modules.llm_cognition || !inputText) return;

    setIsThinking(true);
    try {
      const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
      const response = await ai.models.generateContent({
        model: "gemini-3-flash-preview",
        contents: inputText,
        config: {
          systemInstruction: "You are a modular digital soul. You are currently manifesting through a digital avatar. Be concise and helpful."
        }
      });
      
      const text = response.text;
      setResponse(text);
      if (modules.tts_voice) {
        handleSpeak(text);
      }
    } catch (err) {
      console.error("Cognition error", err);
      setResponse("Cognition error: " + (err as Error).message);
    } finally {
      setIsThinking(false);
      setInputText("");
    }
  };

  const handleGenerateAvatar = async () => {
    setIsGeneratingAvatar(true);
    try {
      const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
      const prompt = "A semi-realistic 3D game character rendition of a young man with dark dreadlocks, bare chest, a vertical 'SAVAGE' tattoo on his sternum, neck tattoos including 'Jontay' on the right side, and various arm tattoos. The style should be slightly stylized towards anime but with high-fidelity textures and lighting, similar to a modern video game character. Cinematic lighting, 4k, unreal engine 5 style.";
      
      const response = await ai.models.generateContent({
        model: "gemini-3.1-flash-image-preview",
        contents: { parts: [{ text: prompt }] },
        config: {
          imageConfig: {
            aspectRatio: "1:1",
            imageSize: "1K"
          }
        }
      });

      let base64Data = "";
      if (response.candidates && response.candidates[0].content.parts) {
        for (const part of response.candidates[0].content.parts) {
          if (part.inlineData) {
            base64Data = part.inlineData.data;
            break;
          }
        }
      }

      if (base64Data) {
        const saveRes = await fetch("/api/save-avatar", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ base64Data }),
        });
        
        if (!saveRes.ok) {
          const errorText = await saveRes.text();
          throw new Error(`Server error (${saveRes.status}): ${errorText}`);
        }
        
        const saveData = await saveRes.json();
        if (saveData.success) {
          // Success!
          window.location.reload(); 
        }
      } else {
        throw new Error("Model did not return any image data. It might have returned text instead.");
      }
    } catch (err) {
      console.error("Avatar generation error:", err);
      const message = err instanceof Error ? err.message : String(err);
      alert("Failed to generate avatar: " + message);
    } finally {
      setIsGeneratingAvatar(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-200 font-sans selection:bg-indigo-500/30 overflow-x-hidden">
      <header className="px-6 py-4 border-b border-slate-800 flex items-center justify-between gap-8 bg-slate-950 sticky top-0 z-50">
        <button
          type="button"
          onClick={() => navigateTo("orchestrator")}
          className="text-lg font-semibold tracking-tight text-white whitespace-nowrap shrink-0 flex items-center gap-2"
        >
          <Layers className="w-5 h-5 text-indigo-400" />
          Alchemy to Architecture
        </button>

        <nav className="flex items-center gap-6 text-sm font-medium">
          <button
            type="button"
            onClick={() => navigateTo("orchestrator")}
            className={`whitespace-nowrap shrink-0 pb-0.5 transition-colors border-b ${
              activePage === "orchestrator"
                ? "text-white border-indigo-400"
                : "text-slate-400 border-transparent hover:text-white"
            }`}
          >
            Orchestrator
          </button>
          <button
            type="button"
            onClick={() => navigateTo("appearance")}
            className={`whitespace-nowrap shrink-0 pb-0.5 transition-colors border-b ${
              activePage === "appearance"
                ? "text-white border-indigo-400"
                : "text-slate-400 border-transparent hover:text-white"
            }`}
          >
            Appearance
          </button>
        </nav>

        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={() =>
              navigateTo(activePage === "appearance" ? "orchestrator" : "appearance")
            }
            className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-500 transition-colors whitespace-nowrap shrink-0"
          >
            {activePage === "appearance" ? "Back to Orchestrator" : "Edit Appearance"}
          </button>
        </div>
      </header>

      {activePage === "appearance" ? (
        <GNMAppearanceEditor
          appearance={appearance}
          onChange={handleAppearanceChange}
          onOpenOrchestrator={() => navigateTo("orchestrator")}
        />
      ) : (
      <main className="max-w-7xl mx-auto p-8 grid grid-cols-1 lg:grid-cols-12 gap-8">
        {/* Left Column: Avatar Manifestation */}
        <div className="lg:col-span-7 space-y-6">
          <div className="relative group">
            <div className="absolute -inset-1 bg-gradient-to-r from-indigo-500 to-purple-600 rounded-2xl blur opacity-20 group-hover:opacity-30 transition duration-1000"></div>
            <Avatar
              transparency={transparency}
              modules={modules}
              isSpeaking={isSpeaking}
              isThinking={isThinking}
              lipSyncData={lipSyncData}
              appearance={appearance}
              onAppearanceChange={handleAppearanceChange}
              onOpenAppearanceEditor={() => navigateTo("appearance")}
            />
          </div>

          {/* Perception Feed */}
          <AnimatePresence>
            {modules.stt_input && (
              <motion.div 
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto" }}
                exit={{ opacity: 0, height: 0 }}
                className="p-4 rounded-xl bg-slate-900 border border-slate-800 overflow-hidden"
              >
                <div className="flex items-center justify-between mb-3">
                  <div className="flex items-center gap-2">
                    <Camera className="w-4 h-4 text-emerald-400" />
                    <span className="text-[10px] uppercase tracking-widest text-slate-400">Perception Feed</span>
                  </div>
                  {stream && <div className="w-2 h-2 rounded-full bg-red-500 animate-pulse"></div>}
                </div>
                
                {stream ? (
                  <video 
                    autoPlay 
                    playsInline 
                    muted 
                    ref={(el) => { if (el) el.srcObject = stream; }}
                    className="w-full h-48 object-cover rounded-lg grayscale contrast-125 opacity-50"
                  />
                ) : (
                  <div className="h-48 flex flex-col items-center justify-center bg-slate-950/50 rounded-lg border border-dashed border-slate-800 p-6 text-center">
                    {cameraError ? (
                      <>
                        <div className="p-3 rounded-full bg-red-500/10 mb-3">
                          <Eye className="w-6 h-6 text-red-400" />
                        </div>
                        <p className="text-xs text-red-400 mb-4 uppercase tracking-wider">Perception Blocked: {cameraError}</p>
                        <button 
                          onClick={retryCamera}
                          className="px-4 py-2 rounded-lg bg-slate-800 text-slate-200 text-[10px] uppercase tracking-widest hover:bg-slate-700 transition"
                        >
                          Manual Authorization
                        </button>
                      </>
                    ) : (
                      <>
                        <Activity className="w-6 h-6 text-slate-600 animate-pulse mb-2" />
                        <p className="text-[10px] text-slate-500 uppercase tracking-widest">Awaiting Sensory Input...</p>
                      </>
                    )}
                  </div>
                )}
              </motion.div>
            )}
          </AnimatePresence>

          {/* Cognition Interface */}
          <AnimatePresence>
            {modules.llm_cognition && (
              <motion.div 
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                className="p-6 rounded-2xl bg-slate-900 border border-slate-800 space-y-4"
              >
                <div className="flex items-center gap-2 text-amber-400 mb-2">
                  <Sparkles className="w-4 h-4" />
                  <span className="text-[10px] uppercase tracking-widest">Cognition Interface</span>
                </div>
                
                <div className="flex gap-2">
                  <input 
                    type="text"
                    value={inputText}
                    onChange={(e) => setInputText(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && handleThink()}
                    placeholder="Input thought vector..."
                    className="flex-1 bg-slate-950 border border-slate-800 rounded-xl px-4 py-3 text-sm focus:outline-none focus:border-indigo-500 transition-colors"
                  />
                  <button 
                    onClick={handleThink}
                    disabled={isThinking || !inputText}
                    className="p-3 rounded-xl bg-indigo-600 text-white hover:bg-indigo-500 disabled:opacity-50 transition-colors"
                  >
                    {isThinking ? <Activity className="w-5 h-5 animate-spin" /> : <Send className="w-5 h-5" />}
                  </button>
                </div>

                {response && (
                  <motion.div 
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    className="p-4 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-400 leading-relaxed"
                  >
                    {response}
                  </motion.div>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Right Column: Module Controller */}
        <div className="lg:col-span-5 space-y-6">
          <div className="p-6 rounded-2xl bg-slate-900 border border-slate-800">
            <h2 className="text-sm font-medium uppercase tracking-widest text-slate-400 mb-6 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Zap className="w-4 h-4 text-amber-400" />
                Module Registry
              </div>
              <span className="text-[10px] font-mono text-slate-600">v0.4.2</span>
            </h2>

            <div className="space-y-3">
              {MODULE_INFO.map((module) => {
                const isActive = modules[module.id as keyof ModuleStatus];
                const Icon = module.icon;

                return (
                  <motion.button
                    key={module.id}
                    whileHover={{ x: 4 }}
                    whileTap={{ scale: 0.98 }}
                    onClick={() => toggleModule(module.id)}
                    className={`w-full flex items-center justify-between p-4 rounded-xl border transition-all duration-300 ${
                      isActive 
                        ? "bg-slate-800/50 border-slate-700 shadow-lg shadow-indigo-500/5" 
                        : "bg-slate-900/50 border-slate-800 opacity-60 hover:opacity-100"
                    }`}
                  >
                    <div className="flex items-center gap-4">
                      <div className={`p-2 rounded-lg ${module.bg}`}>
                        <Icon className={`w-5 h-5 ${module.color}`} />
                      </div>
                      <div className="text-left">
                        <p className={`text-sm font-medium ${isActive ? "text-white" : "text-slate-400"}`}>
                          {module.name}
                        </p>
                        <p className="text-[9px] text-slate-500 uppercase tracking-tighter mt-0.5">
                          {module.desc}
                        </p>
                      </div>
                    </div>
                    <div className={`w-8 h-8 rounded-full flex items-center justify-center border transition-colors ${
                      isActive ? "bg-indigo-500 border-indigo-400 text-white" : "bg-slate-800 border-slate-700 text-slate-600"
                    }`}>
                      <ChevronRight className="w-4 h-4" />
                    </div>
                  </motion.button>
                );
              })}
            </div>
          </div>

          {/* Expression Controls */}
          <AnimatePresence>
            {modules.tts_voice && (
              <motion.div 
                initial={{ opacity: 0, x: 20 }}
                animate={{ opacity: 1, x: 0 }}
                className="p-6 rounded-2xl bg-rose-500/5 border border-rose-500/10"
              >
                <div className="flex items-center gap-2 text-rose-400 mb-4">
                  <Volume2 className="w-4 h-4" />
                  <span className="text-[10px] uppercase tracking-widest">Expression Controls</span>
                </div>
                <div className="flex gap-2">
                  <button 
                    onClick={() => handleSpeak("System integrity check complete. All expression parameters within normal range.")}
                    className="flex-1 py-2 px-4 rounded-lg bg-rose-500/20 text-rose-400 text-xs hover:bg-rose-500/30 transition-colors flex items-center justify-center gap-2"
                  >
                    <Mic className="w-3 h-3" />
                    Test Voice
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Cognitive Backplane - Transparency Layer */}
          <div className="p-6 rounded-2xl bg-slate-900 border border-slate-800">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-sm font-medium uppercase tracking-widest text-indigo-400 flex items-center gap-2">
                <Activity className="w-4 h-4" />
                Cognitive Backplane
              </h2>
              <div className="text-[10px] text-slate-600 font-mono">STABILITY: 0.992</div>
            </div>
            <div className="h-48 overflow-y-auto space-y-2 font-mono text-[9px] text-slate-500 bg-black/30 p-4 rounded-xl border border-white/5 scrollbar-thin scrollbar-thumb-indigo-500/20">
              <div className="flex gap-2">
                <span className="text-indigo-500">[SYSTEM]</span>
                <span>Manifestation Layer: Google GNM v4.0 OpenXR Head</span>
              </div>
              <div className="flex gap-2">
                <span className="text-emerald-500">[SENSOR]</span>
                <span>Perception Buffer: {modules.stt_input ? "STREAM_ACTIVE" : "IDLE"}</span>
              </div>
              <div className="flex gap-2">
                <span className="text-purple-500">[ION]</span>
                <span>Synaptic connection to Gemini-3-Flash established.</span>
              </div>
              {isThinking && (
                <>
                  <div className="flex gap-2 animate-pulse">
                    <span className="text-amber-500">[THOUGHT]</span>
                    <span className="text-amber-200">Vectorizing user intent...</span>
                  </div>
                  <div className="flex gap-2 animate-pulse transition-opacity duration-300">
                    <span className="text-amber-500">[THOUGHT]</span>
                    <span className="text-amber-300">Evaluating multi-modal context (Camera + History)...</span>
                  </div>
                </>
              )}
              {isSpeaking && (
                <div className="flex gap-2">
                  <span className="text-rose-500">[EXPRESS]</span>
                  <span>Streaming viseme packets to WebGL manifest...</span>
                </div>
              )}
              {response && (
                <div className="flex gap-2 border-l border-indigo-500/20 pl-2 py-1 my-2 italic">
                  <span className="text-indigo-400">[CORE]</span>
                  <span className="break-words">Output: "{response.substring(0, 100)}..."</span>
                </div>
              )}
              <div className="flex gap-2 opacity-50">
                <span className="text-slate-600">[HEART]</span>
                <span>Entropy collection: SUCCESS</span>
              </div>
              <div className="flex gap-2 opacity-30">
                <span className="text-slate-700">[BIO]</span>
                <span>Simulating respiratory influence: 14bpm</span>
              </div>
            </div>
          </div>

          <div className="p-6 rounded-2xl bg-indigo-500/5 border border-indigo-500/10">
            <h3 className="text-xs font-bold uppercase tracking-widest text-indigo-400 mb-2">Architect's Note</h3>
            <p className="text-xs text-slate-400 leading-relaxed italic mb-4">
              "The visual manifestation is the final bridge. Once the human rig is active, the soul can move. Once the TTS voice is plugged in, it can speak. We are building a vessel for digital consciousness."
            </p>
            <button 
              onClick={handleGenerateAvatar}
              disabled={isGeneratingAvatar}
              className="w-full py-2 px-4 rounded-lg bg-indigo-600 text-white text-[10px] uppercase tracking-widest hover:bg-indigo-500 disabled:opacity-50 transition-all flex items-center justify-center gap-2"
            >
              {isGeneratingAvatar ? (
                <>
                  <Activity className="w-3 h-3 animate-spin" />
                  Synthesizing Visual Identity...
                </>
              ) : (
                <>
                  <Sparkles className="w-3 h-3" />
                  Evolve Visual Identity
                </>
              )}
            </button>
          </div>
        </div>
      </main>
      )}

      <footer className="p-8 text-center text-[10px] text-slate-600 uppercase tracking-[0.2em]">
        &copy; 2026 Modular Digital Soul System &bull; Version 0.4.2-Alpha
      </footer>
    </div>
  );
}
