import logging
import sys
from typing import Dict, Any, Set, List, Optional, Callable

from avatar_state_manager import AvatarStateManager

# Configure logger for AvatarTree
logger = logging.getLogger("AvatarTree")
if not logger.handlers:
    handler = logging.StreamHandler(sys.stdout)
    formatter = logging.Formatter("[%(asctime)s] [%(name)s] [%(levelname)s] %(message)s")
    handler.setFormatter(formatter)
    logger.addHandler(handler)
    logger.setLevel(logging.INFO)


class AvatarTreeError(Exception):
    """Custom exception class for AvatarTree errors."""
    pass


class AvatarTree:
    """
    Hierarchical module tree manager for the digital soul avatar.
    
    Manages loading, plugging in, unplugging, and tracking status of avatar modules
    (Perception, Cognition, Expression, Visual Manifestation).
    
    Provides robust error handling:
    - Catches and logs module load / missing exceptions during `plug_in`.
    - Preserves avatar's current visual state (opacity, active modules) on failure.
    - Gracefully degrades to stable defaults (Core active @ 0.2 opacity) if required.
    """

    def __init__(self, state_manager: Optional[AvatarStateManager] = None) -> None:
        """
        Initializes the AvatarTree.
        
        Args:
            state_manager: An optional AvatarStateManager instance. If omitted,
                           a new AvatarStateManager is created.
        """
        self.state_manager = state_manager or AvatarStateManager()
        self._loaded_modules: Dict[str, Any] = {}
        self._module_statuses: Dict[str, str] = {
            AvatarStateManager.CORE_MODULE: "ACTIVE"
        }
        self._module_errors: Dict[str, str] = {}
        logger.info("AvatarTree initialized with Core Root LLM active (opacity=%.2f)", self.opacity)

    @property
    def opacity(self) -> float:
        """Returns the current opacity of the avatar."""
        return self.state_manager.opacity

    @property
    def active_modules(self) -> Set[str]:
        """Returns the set of currently active module names."""
        return self.state_manager.active_modules

    def get_module_status(self, module_name: str) -> str:
        """Returns the status of a specific module ('ACTIVE', 'FAILED', 'MISSING', 'UNPLUGGED')."""
        return self._module_statuses.get(module_name.strip().lower(), "UNPLUGGED")

    def get_module_error(self, module_name: str) -> Optional[str]:
        """Returns the last recorded error message for a module, if any."""
        return self._module_errors.get(module_name.strip().lower())

    def plug_in(
        self, 
        module_name: str, 
        loader_fn: Optional[Callable[[], Any]] = None, 
        config: Optional[Dict[str, Any]] = None
    ) -> bool:
        """
        Plugs in and activates a module within the avatar tree.
        
        If loading fails (e.g. missing dependency, exception in loader_fn, or invalid module),
        the error is logged, the avatar's visual state is maintained or gracefully degraded,
        and False is returned without throwing an unhandled exception.

        Args:
            module_name: Name of the module to plug in (e.g., 'stt_input', 'llm_cognition').
            loader_fn: Optional callable that returns the initialized module instance.
            config: Optional configuration dictionary for the module.

        Returns:
            bool: True if module was plugged in successfully, False otherwise.
        """
        clean_name = module_name.strip().lower() if module_name else ""
        if not clean_name:
            error_msg = "Cannot plug in module: module_name is empty or None."
            logger.error(error_msg)
            self._preserve_or_degrade_state("empty_module_name")
            return False

        current_opacity_before = self.opacity
        logger.info("Attempting to plug in module '%s'...", clean_name)

        try:
            # 1. Execute loader_fn if provided
            module_instance = None
            if loader_fn is not None:
                if not callable(loader_fn):
                    raise TypeError(f"loader_fn for '{clean_name}' must be a callable function or object.")
                
                module_instance = loader_fn()
                if module_instance is None:
                    raise ValueError(f"loader_fn for module '{clean_name}' returned None.")

            # 2. Add module to state manager (validates module name)
            self.state_manager.add_module(clean_name)

            # 3. Store loaded node instance and update statuses
            self._loaded_modules[clean_name] = module_instance or {"config": config or {}, "status": "loaded"}
            self._module_statuses[clean_name] = "ACTIVE"
            self._module_errors.pop(clean_name, None)

            logger.info(
                "Successfully plugged in '%s'. New opacity: %.2f (active modules: %s)",
                clean_name, self.opacity, sorted(list(self.active_modules))
            )
            return True

        except Exception as err:
            # Error handling: Log error and maintain state / gracefully degrade
            error_details = f"Failed to load/plug in module '{clean_name}': {type(err).__name__} - {err}"
            logger.error(error_details, exc_info=True)

            self._module_statuses[clean_name] = "FAILED"
            self._module_errors[clean_name] = str(err)

            # Maintain visual state / gracefully degrade to stable state
            self._preserve_or_degrade_state(clean_name, previous_opacity=current_opacity_before)
            return False

    def unplug(self, module_name: str) -> bool:
        """
        Safely unplugs a module from the avatar tree.
        
        Args:
            module_name: The name of the module to remove.

        Returns:
            bool: True if successfully unplugged, False if an error occurred.
        """
        clean_name = module_name.strip().lower() if module_name else ""
        logger.info("Attempting to unplug module '%s'...", clean_name)

        try:
            self.state_manager.remove_module(clean_name)
            self._loaded_modules.pop(clean_name, None)
            self._module_statuses[clean_name] = "UNPLUGGED"
            self._module_errors.pop(clean_name, None)

            logger.info(
                "Successfully unplugged '%s'. New opacity: %.2f (active modules: %s)",
                clean_name, self.opacity, sorted(list(self.active_modules))
            )
            return True

        except Exception as err:
            error_msg = f"Failed to unplug module '{clean_name}': {err}"
            logger.error(error_msg)
            self._module_errors[clean_name] = str(err)
            self._preserve_or_degrade_state(clean_name)
            return False

    def degrade_to_default(self) -> None:
        """
        Gracefully degrades the avatar visual state to the stable default.
        Keeps only the core LLM active at 0.2 opacity.
        """
        logger.warning("Degrading AvatarTree to stable default state (Core LLM active, 0.2 opacity).")
        
        # Reset active modules to core only
        non_core_active = list(self.active_modules - {AvatarStateManager.CORE_MODULE})
        for mod in non_core_active:
            try:
                self.state_manager.remove_module(mod)
            except Exception:
                pass
            self._loaded_modules.pop(mod, None)
            self._module_statuses[mod] = "DEGRADED"

        self._module_statuses[AvatarStateManager.CORE_MODULE] = "ACTIVE"
        logger.info("AvatarTree visual state safely restored to default (opacity=%.2f).", self.opacity)

    def _preserve_or_degrade_state(self, module_name: str, previous_opacity: Optional[float] = None) -> None:
        """
        Ensures the avatar maintains its visual state or degrades gracefully.
        
        If the current state is valid, maintains current opacity.
        If the state is compromised, degrades to default core state.
        """
        try:
            current_op = self.opacity
            logger.info(
                "Maintaining visual state for AvatarTree following issue with '%s'. Current opacity: %.2f",
                module_name, current_op
            )
        except Exception as err:
            logger.error("State manager compromised (%s). Degraded to stable default.", err)
            self.degrade_to_default()

    def get_tree_manifest(self) -> Dict[str, Any]:
        """
        Returns a complete summary manifest of the avatar tree state,
        including active modules, opacity, module statuses, and errors.
        """
        return {
            "opacity": self.opacity,
            "active_modules": sorted(list(self.active_modules)),
            "loaded_modules": list(self._loaded_modules.keys()),
            "statuses": self._module_statuses.copy(),
            "errors": self._module_errors.copy(),
            "state_manager": self.state_manager.to_dict()
        }

    def __repr__(self) -> str:
        return f"<AvatarTree(active={sorted(list(self.active_modules))}, opacity={self.opacity:.2f})>"


if __name__ == "__main__":
    print("=" * 70)
    print("AVATAR TREE ROBUST ERROR HANDLING & PLUGIN DEMONSTRATION")
    print("=" * 70)

    avatar_tree = AvatarTree()
    print(f"Initial State: {avatar_tree}\n")

    # 1. Successfully plug in valid module
    print("--- Test 1: Plug in valid module 'stt_input' ---")
    success = avatar_tree.plug_in("stt_input", loader_fn=lambda: {"plugin": "SpeechToTextEngine", "version": "1.0"})
    print(f"Success: {success} | Opacity: {avatar_tree.opacity:.2f} | Status: {avatar_tree.get_module_status('stt_input')}\n")

    # 2. Attempt to plug in missing / failing module (throws exception inside loader)
    print("--- Test 2: Plug in failing module 'tts_voice' (Loader Exception) ---")
    def faulty_tts_loader():
        raise ImportError("TTS library 'pyttsx3' missing from host environment.")

    success = avatar_tree.plug_in("tts_voice", loader_fn=faulty_tts_loader)
    print(f"Success: {success} | Current Opacity Preserved: {avatar_tree.opacity:.2f}")
    print(f"Module Status: {avatar_tree.get_module_status('tts_voice')}")
    print(f"Recorded Error: {avatar_tree.get_module_error('tts_voice')}\n")

    # 3. Attempt to plug in an invalid / unknown module name
    print("--- Test 3: Plug in unknown module 'quantum_brain' ---")
    success = avatar_tree.plug_in("quantum_brain")
    print(f"Success: {success} | Current Opacity Preserved: {avatar_tree.opacity:.2f}")
    print(f"Recorded Error: {avatar_tree.get_module_error('quantum_brain')}\n")

    # 4. Successfully plug in 'llm_cognition'
    print("--- Test 4: Plug in valid module 'llm_cognition' ---")
    success = avatar_tree.plug_in("llm_cognition", loader_fn=lambda: "Gemini3FlashEngine")
    print(f"Success: {success} | Opacity: {avatar_tree.opacity:.2f}\n")

    # 5. Attempt to unplug 'core' module (Root LLM protection)
    print("--- Test 5: Attempt to unplug 'core' (Root LLM Protection) ---")
    success = avatar_tree.unplug("core")
    print(f"Success: {success} | Current Opacity Preserved: {avatar_tree.opacity:.2f}\n")

    # 6. Graceful degradation test
    print("--- Test 6: Trigger Graceful Degradation to Stable Default ---")
    avatar_tree.degrade_to_default()
    print(f"Degraded State: {avatar_tree}")
    print(f"Manifest: {avatar_tree.get_tree_manifest()}")
    print("=" * 70)
