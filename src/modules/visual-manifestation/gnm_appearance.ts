export type GNMLookMode = "digital" | "natural" | "porcelain";
export type GNMExpressionPreset =
  | "neutral"
  | "smile"
  | "focused"
  | "surprised"
  | "expressive";
export type GNMIdentityPreset =
  | "default"
  | "sculpted"
  | "soft"
  | "angular"
  | "randomized";
export type GNMLightingPreset = "studio" | "warm" | "cool" | "dramatic";
export type GNMBackdropMode = "obsidian" | "slate" | "studio";
export type GNMHairStyle =
  | "none"
  | "buzz"
  | "short_crop"
  | "fade"
  | "parted"
  | "curly"
  | "dreadlocks"
  | "bob"
  | "long"
  | "bun";

export interface GNMHairStyleOption {
  id: GNMHairStyle;
  label: string;
  description: string;
}

export interface GNMAppearanceConfig {
  // Base look label
  lookMode: GNMLookMode;

  // Identity shape
  identityPreset: GNMIdentityPreset;
  identityCoeffs: Record<number, number>;

  // Anatomical colors
  skinColor: string;
  lipColor: string;
  lipStrength: number;
  scleraColor: string;
  irisColor: string;
  pupilColor: string;
  teethColor: string;
  gumsColor: string;
  tongueColor: string;

  // Surface material response
  roughness: number;
  metalness: number;
  clearcoat: number;
  sheen: number;
  sheenColor: string;
  eyeEmissive: number;
  corneaOpacity: number;
  showWireframe: boolean;
  wireframeColor: string;

  // Hair styling
  hairStyle: GNMHairStyle;
  hairColor: string;
  hairHighlightColor: string;
  hairRoughness: number;
  hairScale: number;

  // Pose & expressions
  expressionPreset: GNMExpressionPreset;
  expressions: Record<string, number>;
  headYaw: number;
  headPitch: number;
  gazeX: number;
  gazeY: number;
  autoBlink: boolean;
  followPointer: boolean;

  // Studio lighting & backdrop
  lightingPreset: GNMLightingPreset;
  keyIntensity: number;
  rimColor: string;
  backdrop: GNMBackdropMode;
}

export interface SavedGNMLook {
  id: string;
  name: string;
  createdAt: string;
  config: GNMAppearanceConfig;
}

export const APPEARANCE_STORAGE_KEY = "gnm_appearance_config_v2";
export const SAVED_LOOKS_STORAGE_KEY = "gnm_saved_looks_v1";

export const BASE_LOOK_STYLES: Record<
  GNMLookMode,
  Pick<
    GNMAppearanceConfig,
    | "skinColor"
    | "lipColor"
    | "lipStrength"
    | "scleraColor"
    | "irisColor"
    | "pupilColor"
    | "teethColor"
    | "gumsColor"
    | "tongueColor"
    | "roughness"
    | "metalness"
    | "clearcoat"
    | "sheen"
    | "sheenColor"
    | "eyeEmissive"
    | "corneaOpacity"
    | "wireframeColor"
  >
> = {
  digital: {
    skinColor: "#2e3550",
    lipColor: "#515a85",
    lipStrength: 0.72,
    scleraColor: "#1c2238",
    irisColor: "#7c86ff",
    pupilColor: "#e0e7ff",
    teethColor: "#9aa5c4",
    gumsColor: "#3a385c",
    tongueColor: "#493e66",
    roughness: 0.36,
    metalness: 0.52,
    clearcoat: 0.45,
    sheen: 0.4,
    sheenColor: "#6366f1",
    eyeEmissive: 0.55,
    corneaOpacity: 0.2,
    wireframeColor: "#818cf8",
  },
  natural: {
    skinColor: "#d9a98d",
    lipColor: "#b66865",
    lipStrength: 0.68,
    scleraColor: "#eceae4",
    irisColor: "#4b6e8d",
    pupilColor: "#0b0d12",
    teethColor: "#e6e1d3",
    gumsColor: "#be6e70",
    tongueColor: "#b96168",
    roughness: 0.5,
    metalness: 0.02,
    clearcoat: 0.12,
    sheen: 0.35,
    sheenColor: "#f2cbb8",
    eyeEmissive: 0,
    corneaOpacity: 0.22,
    wireframeColor: "#94a3b8",
  },
  porcelain: {
    skinColor: "#d8dce6",
    lipColor: "#bfc5d4",
    lipStrength: 0.6,
    scleraColor: "#e8ebf2",
    irisColor: "#5f6e8a",
    pupilColor: "#1e2330",
    teethColor: "#edf0f7",
    gumsColor: "#c2c7d4",
    tongueColor: "#b5bac8",
    roughness: 0.42,
    metalness: 0.02,
    clearcoat: 0.35,
    sheen: 0.08,
    sheenColor: "#e2e8f0",
    eyeEmissive: 0,
    corneaOpacity: 0.24,
    wireframeColor: "#64748b",
  },
};

export const DEFAULT_APPEARANCE: GNMAppearanceConfig = {
  lookMode: "natural",
  identityPreset: "sculpted",
  identityCoeffs: {
    0: 0.9,
    1: -0.5,
    2: 0.7,
    3: -0.35,
    4: 0.45,
    5: -0.25,
  },
  ...BASE_LOOK_STYLES.natural,
  skinColor: "#c89774",
  lipColor: "#a0665e",
  lipStrength: 0.62,
  scleraColor: "#ebe7df",
  irisColor: "#6e4f35",
  pupilColor: "#0c0a09",
  teethColor: "#e8e2d5",
  gumsColor: "#b46767",
  tongueColor: "#b25e62",
  roughness: 0.48,
  metalness: 0.02,
  clearcoat: 0.14,
  sheen: 0.32,
  sheenColor: "#e8bfa0",
  eyeEmissive: 0,
  corneaOpacity: 0.24,
  showWireframe: false,
  hairStyle: "dreadlocks",
  hairColor: "#1d1714",
  hairHighlightColor: "#4a3326",
  hairRoughness: 0.74,
  hairScale: 1.0,
  expressionPreset: "neutral",
  expressions: {},
  headYaw: 0,
  headPitch: 0,
  gazeX: 0,
  gazeY: 0,
  autoBlink: true,
  followPointer: true,
  lightingPreset: "studio",
  keyIntensity: 2.3,
  rimColor: "#d8c7b8",
  backdrop: "obsidian",
};

export const LIGHTING_PRESETS: Record<
  GNMLightingPreset,
  {
    label: string;
    keyColor: string;
    keyIntensity: number;
    keyPos: [number, number, number];
    hemiSky: string;
    hemiGround: string;
    hemiIntensity: number;
    rimColor: string;
    rimIntensity: number;
    fillColor: string;
    fillIntensity: number;
  }
> = {
  studio: {
    label: "Studio",
    keyColor: "#fff4e6",
    keyIntensity: 2.2,
    keyPos: [3.5, 4.5, 4.5],
    hemiSky: "#c7d2fe",
    hemiGround: "#1e1b4b",
    hemiIntensity: 0.9,
    rimColor: "#818cf8",
    rimIntensity: 1.15,
    fillColor: "#a5b4fc",
    fillIntensity: 0.45,
  },
  warm: {
    label: "Warm",
    keyColor: "#ffd8b0",
    keyIntensity: 2.6,
    keyPos: [4.2, 3.6, 3.5],
    hemiSky: "#fde68a",
    hemiGround: "#291e1a",
    hemiIntensity: 0.72,
    rimColor: "#fb923c",
    rimIntensity: 0.95,
    fillColor: "#93c5fd",
    fillIntensity: 0.35,
  },
  cool: {
    label: "Cool",
    keyColor: "#e0f2fe",
    keyIntensity: 2.1,
    keyPos: [-3.8, 4.4, 4.0],
    hemiSky: "#bae6fd",
    hemiGround: "#0f172a",
    hemiIntensity: 0.88,
    rimColor: "#38bdf8",
    rimIntensity: 1.25,
    fillColor: "#a5b4fc",
    fillIntensity: 0.4,
  },
  dramatic: {
    label: "Dramatic",
    keyColor: "#fef3c7",
    keyIntensity: 2.9,
    keyPos: [5.0, 2.8, 1.5],
    hemiSky: "#475569",
    hemiGround: "#09090b",
    hemiIntensity: 0.38,
    rimColor: "#6366f1",
    rimIntensity: 1.85,
    fillColor: "#64748b",
    fillIntensity: 0.18,
  },
};

export const BACKDROP_STYLES: Record<
  GNMBackdropMode,
  { label: string; bgClass: string; bgHex: string; lightText: boolean }
> = {
  obsidian: {
    label: "Obsidian",
    bgClass: "bg-[#060812]",
    bgHex: "#060812",
    lightText: true,
  },
  slate: {
    label: "Slate",
    bgClass: "bg-slate-900",
    bgHex: "#0f172a",
    lightText: true,
  },
  studio: {
    label: "Studio Gray",
    bgClass: "bg-zinc-200",
    bgHex: "#e4e4e7",
    lightText: false,
  },
};

export const SKIN_SWATCHES = [
  "#f4d8c8",
  "#e8bea2",
  "#d9a98d",
  "#c89774",
  "#b87f5e",
  "#8c583c",
  "#5a3726",
  "#d8dce6",
  "#2e3550",
  "#1f2433",
];

export const IRIS_SWATCHES = [
  "#7c86ff",
  "#38bdf8",
  "#4b6e8d",
  "#5c7c57",
  "#8f6742",
  "#6e4f35",
  "#4e3829",
  "#a78bfa",
  "#e2e8f0",
];

export const LIP_SWATCHES = [
  "#c97a76",
  "#b66865",
  "#a0665e",
  "#9a4f50",
  "#7a3e48",
  "#a47166",
  "#bfc5d4",
  "#515a85",
  "#394163",
];

export const HAIR_STYLES: GNMHairStyleOption[] = [
  { id: "none", label: "None", description: "Bare sculpted head" },
  { id: "buzz", label: "Buzz", description: "Tight close-cropped cap" },
  { id: "short_crop", label: "Short Crop", description: "Layered textured top" },
  { id: "fade", label: "Fade", description: "Tapered sides, full crown" },
  { id: "parted", label: "Parted", description: "Swept side-parted locks" },
  { id: "curly", label: "Curly", description: "Voluminous natural coils" },
  { id: "dreadlocks", label: "Dreadlocks", description: "Shoulder-length sculpted locs" },
  { id: "bob", label: "Bob", description: "Chin-length draped cut" },
  { id: "long", label: "Long", description: "Flowing layered lengths" },
  { id: "bun", label: "Bun", description: "Pulled back into a knot" },
];

export const HAIR_SWATCHES = [
  "#1a1816",
  "#2b211a",
  "#433024",
  "#6b442a",
  "#7f3723",
  "#b98b56",
  "#dcd3c0",
  "#9ca3af",
  "#1f2336",
  "#4f46e5",
];

export const EXPRESSION_PRESETS: Record<
  GNMExpressionPreset,
  Record<string, number>
> = {
  neutral: {},
  smile: {
    lip_corner_puller_l: 0.85,
    lip_corner_puller_r: 0.85,
    cheek_raiser_l: 0.55,
    cheek_raiser_r: 0.55,
    outer_brow_raiser_l: 0.15,
    outer_brow_raiser_r: 0.15,
    jaw_drop: 0.12,
  },
  focused: {
    brow_lowerer_l: 0.72,
    brow_lowerer_r: 0.72,
    lid_tightener_l: 0.35,
    lid_tightener_r: 0.35,
    lip_pressor_l: 0.3,
    lip_pressor_r: 0.3,
    chin_raiser_t: 0.25,
  },
  surprised: {
    inner_brow_raiser_l: 0.9,
    inner_brow_raiser_r: 0.9,
    outer_brow_raiser_l: 0.85,
    outer_brow_raiser_r: 0.85,
    upper_lid_raiser_l: 0.85,
    upper_lid_raiser_r: 0.85,
    jaw_drop: 0.72,
    lip_funneler_lt: 0.35,
    lip_funneler_lb: 0.35,
    lip_funneler_rt: 0.35,
    lip_funneler_rb: 0.35,
  },
  expressive: {
    lip_corner_puller_l: 0.55,
    lip_corner_puller_r: 0.25,
    inner_brow_raiser_l: 0.55,
    outer_brow_raiser_r: 0.45,
    jaw_drop: 0.28,
    lip_stretcher_l: 0.35,
    lip_stretcher_r: 0.2,
    tongue_out: 0.15,
  },
};

export const EXPRESSION_GROUPS: { label: string; keys: string[] }[] = [
  {
    label: "Brows & Eyes",
    keys: [
      "brow_lowerer_l",
      "brow_lowerer_r",
      "inner_brow_raiser_l",
      "inner_brow_raiser_r",
      "outer_brow_raiser_l",
      "outer_brow_raiser_r",
      "eyes_closed_l",
      "eyes_closed_r",
      "upper_lid_raiser_l",
      "upper_lid_raiser_r",
      "lid_tightener_l",
      "lid_tightener_r",
    ],
  },
  {
    label: "Jaw & Mouth",
    keys: [
      "jaw_drop",
      "jaw_thrust",
      "jaw_sideways_left",
      "jaw_sideways_right",
      "mouth_left",
      "mouth_right",
      "lip_corner_puller_l",
      "lip_corner_puller_r",
      "lip_corner_depressor_l",
      "lip_corner_depressor_r",
      "lip_pucker_l",
      "lip_pucker_r",
      "lip_stretcher_l",
      "lip_stretcher_r",
      "lips_toward",
      "upper_lip_raiser_l",
      "upper_lip_raiser_r",
      "lower_lip_depressor_l",
      "lower_lip_depressor_r",
    ],
  },
  {
    label: "Cheeks, Nose & Chin",
    keys: [
      "cheek_puff_l",
      "cheek_puff_r",
      "cheek_raiser_l",
      "cheek_raiser_r",
      "cheek_suck_l",
      "cheek_suck_r",
      "dimpler_l",
      "dimpler_r",
      "nose_wrinkler_l",
      "nose_wrinkler_r",
      "chin_raiser_b",
      "chin_raiser_t",
    ],
  },
  {
    label: "Tongue",
    keys: [
      "tongue_out",
      "tongue_left",
      "tongue_right",
      "tongue_up",
      "tongue_down",
    ],
  },
];

export function formatExpressionLabel(key: string): string {
  return key
    .replace(/_/g, " ")
    .replace(/\bl\b/g, "(L)")
    .replace(/\br\b/g, "(R)")
    .replace(/\blt\b/g, "(LT)")
    .replace(/\blb\b/g, "(LB)")
    .replace(/\brt\b/g, "(RT)")
    .replace(/\brb\b/g, "(RB)")
    .replace(/\bt\b/g, "(Top)")
    .replace(/\bb\b/g, "(Bot)")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function buildIdentityPresetCoeffs(
  dim: number,
  preset: GNMIdentityPreset,
  seed = 1
): Record<number, number> {
  const map: Record<number, number> = {};
  if (preset === "default") return map;

  if (preset === "sculpted") {
    [1.8, -0.9, 1.4, -0.8, 0.9, -0.6, 0.5, 0.7, -0.4, 0.6].forEach((w, i) => {
      if (i < dim) map[i] = w;
    });
    return map;
  }
  if (preset === "soft") {
    [-1.4, 1.2, -0.8, 1.0, -0.7, 0.5, -0.5, 0.3, 0.6, -0.3].forEach((w, i) => {
      if (i < dim) map[i] = w;
    });
    return map;
  }
  if (preset === "angular") {
    [1.2, -1.6, 0.6, 1.4, -1.1, 0.9, 0.8, -0.9, 0.5, 0.7].forEach((w, i) => {
      if (i < dim) map[i] = w;
    });
    return map;
  }
  let s = Math.max(1, Math.floor(seed * 9973)) % 2147483647;
  const nextRand = () => {
    s = (s * 48271) % 2147483647;
    return (s - 1) / 2147483646;
  };
  for (let i = 0; i < Math.min(dim, 24); i++) {
    const decay = Math.exp(-i * 0.08);
    map[i] = Number(((nextRand() * 2 - 1) * 2.1 * decay).toFixed(2));
  }
  return map;
}

export function loadStoredAppearance(): GNMAppearanceConfig {
  try {
    const raw = localStorage.getItem(APPEARANCE_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_APPEARANCE };
    const parsed = JSON.parse(raw) as Partial<GNMAppearanceConfig>;
    return {
      ...DEFAULT_APPEARANCE,
      ...parsed,
      identityCoeffs: parsed.identityCoeffs || {},
      expressions: parsed.expressions || {},
    };
  } catch {
    return { ...DEFAULT_APPEARANCE };
  }
}

export function saveStoredAppearance(config: GNMAppearanceConfig): void {
  try {
    localStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadSavedLooks(): SavedGNMLook[] {
  try {
    const raw = localStorage.getItem(SAVED_LOOKS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveSavedLooks(looks: SavedGNMLook[]): void {
  try {
    localStorage.setItem(SAVED_LOOKS_STORAGE_KEY, JSON.stringify(looks));
  } catch {
    // Ignore storage quota errors
  }
}
