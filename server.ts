import express from "express";
import { createServer as createViteServer } from "vite";
import path from "path";
import { fileURLToPath } from "url";
import axios from "axios";
import fs from "fs";
import { GoogleGenAI } from "@google/genai";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.use(express.json({ limit: "50mb" }));
  app.use(express.urlencoded({ limit: "50mb", extended: true }));

  // In-memory registry for modules
  let activeModules = {
    core: true, // Root is always active
    stt_input: false,
    llm_cognition: false,
    tts_voice: false,
    human_rig: false,
  };

  // Function to scan modules and update registry
  const scanModules = () => {
    const modulesPath = path.join(process.cwd(), "src", "modules");
    if (fs.existsSync(modulesPath)) {
      const folders = fs.readdirSync(modulesPath);
      activeModules.stt_input = folders.includes("perception-layer");
      activeModules.llm_cognition = folders.includes("cognition-layer");
      activeModules.tts_voice = folders.includes("expression-layer");
      activeModules.human_rig = folders.includes("visual-manifestation");
    }
  };

  // Initial scan
  scanModules();

  // API to get module status
  app.get("/api/modules", (req, res) => {
    scanModules(); // Re-scan on every request to reflect "completeness"
    res.json(activeModules);
  });

  // Official Google GNM v4.0 OpenXR Head model cache
  const GNM_MODEL_URL =
    "https://huggingface.co/google/gnm-v4/resolve/main/v4_0/gnm_openxr_head.npz";
  const GNM_CACHE_DIR = path.join(process.cwd(), ".cache", "gnm");
  const GNM_CACHE_PATH = path.join(GNM_CACHE_DIR, "gnm_openxr_head.npz");
  let gnmDownloadPromise: Promise<string> | null = null;

  const ensureGnmModelCached = async (): Promise<string> => {
    if (fs.existsSync(GNM_CACHE_PATH)) {
      const stat = fs.statSync(GNM_CACHE_PATH);
      if (stat.size > 1_000_000) {
        return GNM_CACHE_PATH;
      }
    }
    if (!gnmDownloadPromise) {
      gnmDownloadPromise = (async () => {
        fs.mkdirSync(GNM_CACHE_DIR, { recursive: true });
        const tmpPath = `${GNM_CACHE_PATH}.tmp`;
        const response = await axios.get(GNM_MODEL_URL, {
          responseType: "stream",
          timeout: 120000,
        });
        await new Promise<void>((resolve, reject) => {
          const writer = fs.createWriteStream(tmpPath);
          response.data.pipe(writer);
          writer.on("finish", resolve);
          writer.on("error", reject);
          response.data.on("error", reject);
        });
        fs.renameSync(tmpPath, GNM_CACHE_PATH);
        console.log(`Cached Google GNM v4.0 OpenXR Head to ${GNM_CACHE_PATH}`);
        return GNM_CACHE_PATH;
      })().finally(() => {
        gnmDownloadPromise = null;
      });
    }
    return gnmDownloadPromise;
  };

  // API to serve Google's official GNM v4.0 OpenXR Head parametric model (.npz)
  // Supports ?meta=1 and ?start=&end= (plus HTTP Range) so responses stay under 32 MiB proxy caps.
  app.get("/api/gnm-model", async (req, res) => {
    try {
      const modelPath = await ensureGnmModelCached();
      const stat = fs.statSync(modelPath);
      const totalSize = stat.size;

      if (req.query.meta === "1") {
        res.setHeader("Cache-Control", "public, max-age=3600");
        res.json({ size: totalSize, version: "4.0", variant: "openxr_head" });
        return;
      }

      let start: number | null = null;
      let end: number | null = null;

      if (req.query.start !== undefined && req.query.end !== undefined) {
        start = Math.max(0, parseInt(String(req.query.start), 10));
        end = Math.min(totalSize - 1, parseInt(String(req.query.end), 10));
      } else if (req.headers.range) {
        const match = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range);
        if (match) {
          start = parseInt(match[1], 10);
          end = match[2] ? Math.min(totalSize - 1, parseInt(match[2], 10)) : totalSize - 1;
        }
      }

      res.setHeader("Accept-Ranges", "bytes");
      res.setHeader("Content-Type", "application/octet-stream");
      res.setHeader("Cache-Control", "public, max-age=86400");

      if (start !== null && end !== null && Number.isFinite(start) && Number.isFinite(end) && start <= end && start < totalSize) {
        const chunkSize = end - start + 1;
        res.status(206);
        res.setHeader("Content-Range", `bytes ${start}-${end}/${totalSize}`);
        res.setHeader("Content-Length", String(chunkSize));
        fs.createReadStream(modelPath, { start, end }).pipe(res);
        return;
      }

      res.setHeader("Content-Length", String(totalSize));
      fs.createReadStream(modelPath).pipe(res);
    } catch (error) {
      console.error("Failed to fetch/serve Google GNM v4.0 model:", error);
      res.status(502).send("Failed to load Google GNM v4.0 model");
    }
  });

  // API to serve the legacy 3D Human Rig model
  app.get("/api/human-rig-model", async (req, res) => {
    try {
      const modelUrl = "https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Models/master/2.0/CesiumMan/glTF-Binary/CesiumMan.glb";
      const response = await axios.get(modelUrl, {
        responseType: "stream"
      });
      res.setHeader("Content-Type", "model/gltf-binary");
      response.data.pipe(res);
    } catch (error) {
      console.error("Failed to proxy human rig model:", error);
      res.status(500).send("Failed to load model");
    }
  });

  // Proxy the uploaded image for Three.js texture loading
  app.get("/api/avatar-image", async (req, res) => {
    const localPath = path.join(process.cwd(), "public", "avatar.png");
    if (fs.existsSync(localPath)) {
      res.setHeader("Content-Type", "image/png");
      fs.createReadStream(localPath).pipe(res);
    } else {
      try {
        const response = await axios.get("https://images.unsplash.com/photo-1539571696357-5a69c17a67c6?auto=format&fit=crop&w=1200&q=90", {
          responseType: "stream"
        });
        res.setHeader("Content-Type", response.headers["content-type"] || "image/jpeg");
        response.data.pipe(res);
      } catch (error) {
        console.error("Failed to proxy avatar image:", error);
        res.status(500).send("Failed to load image");
      }
    }
  });

  // API to toggle modules
  app.post("/api/modules/toggle", (req, res) => {
    const { module } = req.body;
    if (module in activeModules) {
      activeModules[module as keyof typeof activeModules] = !activeModules[module as keyof typeof activeModules];
      res.json({ success: true, activeModules });
    } else {
      res.status(400).json({ error: "Invalid module" });
    }
  });

  // API to save generated avatar
  app.post("/api/save-avatar", (req, res) => {
    let { base64Data } = req.body;
    if (!base64Data) {
      return res.status(400).json({ error: "No data provided" });
    }

    try {
      // Strip base64 prefix if present
      if (base64Data.includes(",")) {
        base64Data = base64Data.split(",")[1];
      }

      const buffer = Buffer.from(base64Data, 'base64');
      const outputPath = path.join(process.cwd(), "public", "avatar.png");
      
      // Ensure public directory exists
      if (!fs.existsSync(path.join(process.cwd(), "public"))) {
        fs.mkdirSync(path.join(process.cwd(), "public"), { recursive: true });
      }
      
      fs.writeFileSync(outputPath, buffer);
      console.log(`Avatar saved to ${outputPath} (${buffer.length} bytes)`);
      res.json({ success: true, path: "/api/avatar-image" });
    } catch (error) {
      console.error("Failed to save avatar:", error);
      res.status(500).json({ error: "Failed to save image: " + (error as Error).message });
    }
  });

  // Shared server-side Gemini client for photo appearance matching
  const ALLOWED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
  const ALLOWED_HAIR_STYLES = new Set([
    "none",
    "buzz",
    "short_crop",
    "fade",
    "parted",
    "curly",
    "dreadlocks",
    "bob",
    "long",
    "bun",
  ]);
  const ALLOWED_IDENTITY_PRESETS = new Set(["default", "sculpted", "soft", "angular"]);
  const ALLOWED_EXPRESSIONS = new Set(["neutral", "smile", "focused", "surprised"]);
  const HEX_RE = /^#[0-9a-fA-F]{6}$/;

  const getGeminiClient = () => {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      const err = new Error("GEMINI_API_KEY is not configured. Check Settings > Secrets.");
      (err as Error & { status?: number }).status = 500;
      throw err;
    }
    return new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { "User-Agent": "aistudio-build" } },
    });
  };

  const clampNum = (value: unknown, min: number, max: number, fallback: number): number => {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, n));
  };

  const safeHex = (value: unknown, fallback: string): string => {
    if (typeof value === "string" && HEX_RE.test(value.trim())) {
      return value.trim().toLowerCase();
    }
    return fallback;
  };

  // Match uploaded portrait photo to GNM v4.0 appearance parameters
  app.post("/api/match-appearance", async (req, res) => {
    try {
      const rawData = typeof req.body?.imageData === "string" ? req.body.imageData : "";
      if (!rawData) {
        return res.status(400).json({ error: "No image data provided." });
      }

      let mimeType =
        typeof req.body?.mimeType === "string" ? req.body.mimeType.toLowerCase().trim() : "image/jpeg";
      let base64 = rawData.trim();

      const dataUrlMatch = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/s.exec(base64);
      if (dataUrlMatch) {
        mimeType = dataUrlMatch[1].toLowerCase();
        base64 = dataUrlMatch[2];
      }

      if (!ALLOWED_IMAGE_TYPES.has(mimeType)) {
        return res.status(400).json({
          error: "Unsupported image format. Please upload a JPEG, PNG, or WebP portrait photo.",
        });
      }

      const decodedBytes = Buffer.byteLength(base64, "base64");
      if (decodedBytes < 100 || decodedBytes > 10 * 1024 * 1024) {
        return res.status(400).json({
          error: "Image size must be between 100 bytes and 10 MB.",
        });
      }

      const ai = getGeminiClient();
      const interaction = await ai.interactions.create({
        model: "gemini-helium",
        store: false,
        system_instruction:
          "You analyze portrait photos strictly for visible 3D avatar styling colors, hairstyle choice, subtle head structure preset, and expression preset. Estimate realistic hex colors under balanced neutral studio lighting (avoid extreme dark shadows or specular blown-out pixels). Map the visible hair to the closest available style enum. Keep the summary concise (one short sentence describing matched colors, hair, and expression).",
        input: [
          {
            type: "image",
            mime_type: mimeType,
            data: base64,
          },
          {
            type: "text",
            text: "Match this portrait photo to our 3D GNM head appearance parameters and return JSON matching the schema.",
          },
        ],
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: {
            type: "object",
            properties: {
              skinColor: { type: "string", description: "Matched skin base hex color (#rrggbb)." },
              lipColor: { type: "string", description: "Matched natural lip hex color (#rrggbb)." },
              lipStrength: { type: "number", description: "Lip tint blend strength between 0.35 and 0.85." },
              irisColor: { type: "string", description: "Matched eye iris hex color (#rrggbb)." },
              scleraColor: { type: "string", description: "Soft off-white sclera hex color (#rrggbb)." },
              pupilColor: { type: "string", description: "Dark pupil hex color (#rrggbb)." },
              hairStyle: {
                type: "string",
                enum: [
                  "none",
                  "buzz",
                  "short_crop",
                  "fade",
                  "parted",
                  "curly",
                  "dreadlocks",
                  "bob",
                  "long",
                  "bun",
                ],
                description: "Closest matching 3D hairstyle.",
              },
              hairColor: { type: "string", description: "Matched base hair hex color (#rrggbb)." },
              hairHighlightColor: {
                type: "string",
                description: "Subtle hair highlight/sheen hex color (#rrggbb), slightly lighter than hairColor.",
              },
              hairRoughness: {
                type: "number",
                description: "Hair surface roughness between 0.30 (glossy) and 0.85 (matte/coily).",
              },
              roughness: {
                type: "number",
                description: "Skin surface roughness between 0.38 and 0.72.",
              },
              sheen: {
                type: "number",
                description: "Soft skin sheen between 0.15 and 0.5.",
              },
              identityPreset: {
                type: "string",
                enum: ["default", "sculpted", "soft", "angular"],
                description: "Closest broad facial contour preset.",
              },
              headShapeCoeffs: {
                type: "array",
                items: { type: "number" },
                description: "Up to 6 subtle shape adjustments between -1.8 and 1.8.",
              },
              expressionPreset: {
                type: "string",
                enum: ["neutral", "smile", "focused", "surprised"],
                description: "Closest visible facial expression.",
              },
              summary: {
                type: "string",
                description: "One concise sentence summarizing the matched visual look.",
              },
            },
            required: [
              "skinColor",
              "lipColor",
              "lipStrength",
              "irisColor",
              "hairStyle",
              "hairColor",
              "hairHighlightColor",
              "hairRoughness",
              "roughness",
              "identityPreset",
              "expressionPreset",
              "summary",
            ],
          },
        },
      });

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        return res.status(502).json({
          error: "Model returned an empty response while analyzing the portrait.",
        });
      }

      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(rawText) as Record<string, unknown>;
      } catch {
        return res.status(502).json({
          error: "Model returned invalid appearance data. Please try another portrait photo.",
        });
      }

      const hairStyleRaw = typeof parsed.hairStyle === "string" ? parsed.hairStyle : "short_crop";
      const hairStyle = ALLOWED_HAIR_STYLES.has(hairStyleRaw) ? hairStyleRaw : "short_crop";
      const identityRaw = typeof parsed.identityPreset === "string" ? parsed.identityPreset : "default";
      const identityPreset = ALLOWED_IDENTITY_PRESETS.has(identityRaw) ? identityRaw : "default";
      const exprRaw = typeof parsed.expressionPreset === "string" ? parsed.expressionPreset : "neutral";
      const expressionPreset = ALLOWED_EXPRESSIONS.has(exprRaw) ? exprRaw : "neutral";

      const identityCoeffs: Record<number, number> = {};
      if (Array.isArray(parsed.headShapeCoeffs)) {
        parsed.headShapeCoeffs.slice(0, 8).forEach((val, idx) => {
          const n = Number(val);
          if (Number.isFinite(n)) {
            identityCoeffs[idx] = Number(Math.max(-2.0, Math.min(2.0, n)).toFixed(2));
          }
        });
      }

      const appearance = {
        lookMode: "natural",
        skinColor: safeHex(parsed.skinColor, "#d9a98d"),
        lipColor: safeHex(parsed.lipColor, "#b66865"),
        lipStrength: clampNum(parsed.lipStrength, 0.25, 0.9, 0.65),
        scleraColor: safeHex(parsed.scleraColor, "#eceae4"),
        irisColor: safeHex(parsed.irisColor, "#4b6e8d"),
        pupilColor: safeHex(parsed.pupilColor, "#0b0d12"),
        hairStyle,
        hairColor: safeHex(parsed.hairColor, "#2b211a"),
        hairHighlightColor: safeHex(parsed.hairHighlightColor, "#5c4637"),
        hairRoughness: clampNum(parsed.hairRoughness, 0.25, 0.92, 0.55),
        roughness: clampNum(parsed.roughness, 0.32, 0.78, 0.52),
        metalness: 0.02,
        clearcoat: 0.1,
        sheen: clampNum(parsed.sheen, 0.1, 0.55, 0.34),
        eyeEmissive: 0,
        corneaOpacity: 0.22,
        identityPreset,
        identityCoeffs,
        expressionPreset,
        expressions: {},
      };

      const summary =
        typeof parsed.summary === "string" && parsed.summary.trim().length > 0
          ? parsed.summary.trim()
          : `Matched ${hairStyle.replace("_", " ")} hair, skin tone, and ${expressionPreset} expression.`;

      res.json({ appearance, summary });
    } catch (error) {
      const err = error as Error & { status?: number };
      console.error("Failed to match appearance:", err);
      const status = typeof err.status === "number" && err.status >= 400 && err.status < 600 ? err.status : 500;
      const msg = err.message || "Failed to analyze portrait photo.";
      if (status === 429 || /RESOURCE_EXHAUSTED/i.test(msg)) {
        return res.status(429).json({
          error: "Rate limit reached while matching appearance. Wait a moment and try again.",
        });
      }
      if (status === 403 || /PERMISSION_DENIED|API_KEY_INVALID/i.test(msg)) {
        return res.status(status).json({
          error: "Gemini API key error. Check Settings > Secrets and try again.",
        });
      }
      res.status(status).json({ error: msg });
    }
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
