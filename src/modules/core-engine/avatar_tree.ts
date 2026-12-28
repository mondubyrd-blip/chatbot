/**
 * AvatarTree TypeScript implementation for the Digital Soul Core Engine.
 * 
 * Manages loading, plugging in, unplugging, and tracking status of avatar modules
 * (Perception, Cognition, Expression, Visual Manifestation).
 * 
 * Includes robust error handling to catch plugin failure exceptions, log errors,
 * maintain current visual state, or gracefully degrade to stable core defaults (0.2 opacity).
 */

export type ModuleType = "core" | "stt_input" | "llm_cognition" | "tts_voice" | "human_rig";

export interface AvatarState {
  opacity: number;
  activeModules: string[];
  statuses: Record<string, "ACTIVE" | "FAILED" | "MISSING" | "UNPLUGGED" | "DEGRADED">;
  errors: Record<string, string>;
}

export class AvatarTree {
  private static readonly CORE_MODULE = "core";
  private static readonly NON_CORE_MODULES = ["stt_input", "llm_cognition", "tts_voice", "human_rig"];

  private activeModulesSet: Set<string> = new Set([AvatarTree.CORE_MODULE]);
  private opacityLevel: number = 0.2;
  private loadedModules: Map<string, unknown> = new Map();
  private statuses: Record<string, "ACTIVE" | "FAILED" | "MISSING" | "UNPLUGGED" | "DEGRADED"> = {
    core: "ACTIVE",
  };
  private errors: Record<string, string> = {};

  constructor(initialModules?: string[]) {
    if (initialModules) {
      initialModules.forEach((mod) => this.plugIn(mod));
    } else {
      this.recalculateOpacity();
    }
  }

  public get opacity(): number {
    return this.opacityLevel;
  }

  public get activeModules(): string[] {
    return Array.from(this.activeModulesSet);
  }

  public getModuleStatus(moduleName: string): string {
    return this.statuses[moduleName.toLowerCase()] || "UNPLUGGED";
  }

  public getModuleError(moduleName: string): string | undefined {
    return this.errors[moduleName.toLowerCase()];
  }

  /**
   * Attempts to plug in and activate a module within the avatar tree.
   * Catches any loader exceptions or missing dependencies, logs the error,
   * preserves current visual opacity, or gracefully degrades if necessary.
   */
  public plugIn(
    moduleName: string,
    loaderFn?: () => unknown
  ): boolean {
    const cleanName = moduleName?.trim().toLowerCase();
    if (!cleanName) {
      console.error("[AvatarTree] Plugin error: Empty or invalid module name provided.");
      this.preserveOrDegradeState("invalid_name");
      return false;
    }

    const previousOpacity = this.opacityLevel;
    console.log(`[AvatarTree] Attempting to plug in module '${cleanName}'...`);

    try {
      // 1. Execute loader if provided
      let instance: unknown = null;
      if (loaderFn) {
        instance = loaderFn();
        if (instance === undefined || instance === null) {
          throw new Error(`Loader function for module '${cleanName}' returned null or undefined.`);
        }
      }

      // 2. Validate module name
      if (cleanName !== AvatarTree.CORE_MODULE && !AvatarTree.NON_CORE_MODULES.includes(cleanName)) {
        throw new Error(`Unknown module '${cleanName}'. Allowed modules: ${[AvatarTree.CORE_MODULE, ...AvatarTree.NON_CORE_MODULES].join(", ")}`);
      }

      // 3. Add to active modules & recalculate opacity
      this.activeModulesSet.add(cleanName);
      this.recalculateOpacity();

      this.loadedModules.set(cleanName, instance || true);
      this.statuses[cleanName] = "ACTIVE";
      delete this.errors[cleanName];

      console.log(`[AvatarTree] Successfully plugged in '${cleanName}'. New Opacity: ${this.opacityLevel.toFixed(2)}`);
      return true;
    } catch (err: unknown) {
      const errorMessage = err instanceof Error ? err.message : String(err);
      console.error(`[AvatarTree] Failed to plug in module '${cleanName}':`, errorMessage);

      this.statuses[cleanName] = "FAILED";
      this.errors[cleanName] = errorMessage;

      // Maintain visual state safely
      this.preserveOrDegradeState(cleanName, previousOpacity);
      return false;
    }
  }

  /**
   * Safely unplugs a module from the avatar tree.
   */
  public unplug(moduleName: string): boolean {
    const cleanName = moduleName?.trim().toLowerCase();
    console.log(`[AvatarTree] Attempting to unplug module '${cleanName}'...`);

    try {
      if (cleanName === AvatarTree.CORE_MODULE) {
        throw new Error("The core Root LLM module cannot be deactivated.");
      }

      if (!AvatarTree.NON_CORE_MODULES.includes(cleanName)) {
        throw new Error(`Unknown module '${cleanName}'.`);
      }

      this.activeModulesSet.delete(cleanName);
      this.recalculateOpacity();

      this.loadedModules.delete(cleanName);
      this.statuses[cleanName] = "UNPLUGGED";
      delete this.errors[cleanName];

      console.log(`[AvatarTree] Successfully unplugged '${cleanName}'. New Opacity: ${this.opacityLevel.toFixed(2)}`);
      return true;
    } catch (err: unknown) {
      const errorMessage = err instanceof Error ? err.message : String(err);
      console.error(`[AvatarTree] Failed to unplug module '${cleanName}':`, errorMessage);

      this.errors[cleanName] = errorMessage;
      this.preserveOrDegradeState(cleanName);
      return false;
    }
  }

  /**
   * Gracefully degrades avatar visual state to stable default (Core active, 0.2 opacity).
   */
  public degradeToDefault(): void {
    console.warn("[AvatarTree] Gracefully degrading AvatarTree to stable default state (Core active @ 0.2 opacity).");

    AvatarTree.NON_CORE_MODULES.forEach((mod) => {
      if (this.activeModulesSet.has(mod)) {
        this.activeModulesSet.delete(mod);
        this.loadedModules.delete(mod);
        this.statuses[mod] = "DEGRADED";
      }
    });

    this.activeModulesSet.add(AvatarTree.CORE_MODULE);
    this.statuses[AvatarTree.CORE_MODULE] = "ACTIVE";
    this.recalculateOpacity();
    console.log(`[AvatarTree] Avatar visual state safely restored to default (opacity=${this.opacityLevel.toFixed(2)}).`);
  }

  private preserveOrDegradeState(moduleName: string, previousOpacity?: number): void {
    try {
      console.log(`[AvatarTree] Maintaining current visual state following module issue with '${moduleName}'. Opacity remains: ${this.opacityLevel.toFixed(2)}`);
    } catch {
      this.degradeToDefault();
    }
  }

  private recalculateOpacity(): void {
    const activeNonCoreCount = Array.from(this.activeModulesSet).filter(
      (mod) => mod !== AvatarTree.CORE_MODULE && AvatarTree.NON_CORE_MODULES.includes(mod)
    ).length;

    const fraction = activeNonCoreCount / AvatarTree.NON_CORE_MODULES.length;
    this.opacityLevel = Number((0.2 + fraction * 0.8).toFixed(4));
  }

  public getStateSummary(): AvatarState {
    return {
      opacity: this.opacityLevel,
      activeModules: this.activeModules,
      statuses: { ...this.statuses },
      errors: { ...this.errors },
    };
  }
}
