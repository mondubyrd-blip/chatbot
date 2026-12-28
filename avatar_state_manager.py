from typing import Dict, Any, Set, List, Optional

class AvatarStateManager:
    """
    Manages the state of the digital soul avatar.
    
    This class serves as the central hub for the avatar's state, tracking:
    - Active modules (e.g., core, speech-to-text, text-to-speech, LLM, rigging)
    - Dynamic opacity levels based on the completeness of active modules
    - Any associated metadata or auxiliary data
    """
    
    # Define the known modules in the architecture
    CORE_MODULE = "core"
    NON_CORE_MODULES = {
        "stt_input",       # Perception: Input (Vision/Audio)
        "llm_cognition",   # Cognition: Reasoning & Memory (Gemini)
        "tts_voice",       # Expression: Output (Voice & Lip Sync)
        "human_rig"        # Visual Manifestation: 3D/2D Body
    }
    
    def __init__(
        self, 
        initial_modules: Optional[List[str]] = None, 
        associated_data: Optional[Dict[str, Any]] = None
    ) -> None:
        """
        Initializes the AvatarStateManager.
        
        Args:
            initial_modules: List of module names to activate on startup.
                             The 'core' module is always active by default.
            associated_data: Dictionary of initial associated data/metadata.
        """
        # 'core' is the root of the soul and must always be active
        self._active_modules: Set[str] = {self.CORE_MODULE}
        
        self._associated_data: Dict[str, Any] = associated_data or {}
        self._opacity: float = 0.2
        
        if initial_modules:
            for module in initial_modules:
                self.add_module(module)
        else:
            self._recalculate_opacity()

    def _recalculate_opacity(self) -> None:
        """
        Recalculates the opacity level of the avatar based on module completeness.
        
        The formula matches the frontend state machine:
        - 0 active non-core modules: opacity = 0.2
        - 4 active non-core modules: opacity = 1.0
        Formula: opacity = 0.2 + (active_non_core_count / total_non_core_count) * 0.8
        """
        active_non_core = self._active_modules.intersection(self.NON_CORE_MODULES)
        active_count = len(active_non_core)
        total_count = len(self.NON_CORE_MODULES)
        
        if total_count > 0:
            fraction = active_count / total_count
            self._opacity = round(0.2 + fraction * 0.8, 4)
        else:
            self._opacity = 1.0

    @property
    def opacity(self) -> float:
        """Returns the current opacity level of the avatar (float between 0.2 and 1.0)."""
        return self._opacity

    @property
    def active_modules(self) -> Set[str]:
        """Returns a set of all currently active modules."""
        return self._active_modules.copy()

    @property
    def associated_data(self) -> Dict[str, Any]:
        """Returns a copy of the associated metadata."""
        return self._associated_data.copy()

    def add_module(self, module_name: str) -> None:
        """
        Activates a module by name.
        
        Args:
            module_name: The name of the module to activate (e.g., 'stt_input').
            
        Raises:
            ValueError: If the module is not recognized.
        """
        clean_name = module_name.strip().lower()
        if clean_name != self.CORE_MODULE and clean_name not in self.NON_CORE_MODULES:
            raise ValueError(
                f"Unknown module '{module_name}'. "
                f"Allowed modules: {list(self.NON_CORE_MODULES) + [self.CORE_MODULE]}"
            )
            
        if clean_name not in self._active_modules:
            self._active_modules.add(clean_name)
            self._recalculate_opacity()

    def remove_module(self, module_name: str) -> None:
        """
        Deactivates a module by name.
        
        Args:
            module_name: The name of the module to deactivate.
            
        Raises:
            ValueError: If trying to remove the core module, or if the module is unknown.
        """
        clean_name = module_name.strip().lower()
        if clean_name == self.CORE_MODULE:
            raise ValueError("The 'core' module is the Root LLM and cannot be deactivated.")
            
        if clean_name not in self.NON_CORE_MODULES:
            raise ValueError(f"Unknown module '{module_name}'.")
            
        if clean_name in self._active_modules:
            self._active_modules.remove(clean_name)
            self._recalculate_opacity()

    def update_associated_data(self, key: str, value: Any) -> None:
        """
        Updates or adds an associated data field.
        
        Args:
            key: The name of the state metadata field.
            value: The value to associate with the key.
        """
        self._associated_data[key] = value

    def remove_associated_data(self, key: str) -> None:
        """
        Removes an associated data key.
        
        Args:
            key: The name of the state metadata field to remove.
        """
        if key in self._associated_data:
            del self._associated_data[key]

    def to_dict(self) -> Dict[str, Any]:
        """
        Serializes the current avatar state into a dictionary.
        
        Returns:
            A dictionary containing the current state details.
        """
        return {
            "active_modules": sorted(list(self._active_modules)),
            "opacity": self._opacity,
            "associated_data": self._associated_data,
            "completeness_percentage": round((self._opacity - 0.2) / 0.8 * 100, 1)
        }

    def __repr__(self) -> str:
        return f"<AvatarStateManager(modules={sorted(list(self._active_modules))}, opacity={self._opacity})>"


if __name__ == "__main__":
    print("=" * 60)
    print("AVATAR STATE MANAGER DEMONSTRATION")
    print("=" * 60)
    
    # Initialize state manager with core module active and some default meta
    manager = AvatarStateManager(
        associated_data={
            "avatar_name": "Aether",
            "voice_pitch": 1.1,
            "model_version": "0.4.2-Alpha"
        }
    )
    
    print(f"Initial State:\n{manager}")
    print(f"Full details: {manager.to_dict()}\n")
    
    print("-" * 40)
    print("1. Activating 'stt_input' (Perception Layer)...")
    manager.add_module("stt_input")
    print(f"Current Opacity: {manager.opacity} (Expected: 0.4)")
    print(f"Current State: {manager}\n")
    
    print("-" * 40)
    print("2. Activating remaining modules ('llm_cognition', 'tts_voice')...")
    manager.add_module("llm_cognition")
    manager.add_module("tts_voice")
    print(f"Current Opacity: {manager.opacity} (Expected: 0.8)")
    print(f"State Dictionary: {manager.to_dict()}\n")
    
    print("-" * 40)
    print("3. Completing the manifest - Activating 'human_rig' (Body)...")
    manager.add_module("human_rig")
    print(f"Current Opacity: {manager.opacity} (Expected: 1.0)")
    print(f"State Dictionary: {manager.to_dict()}\n")
    
    print("-" * 40)
    print("4. Updating associated metadata...")
    manager.update_associated_data("current_expression", "smiling")
    manager.update_associated_data("last_vocalization", "Greetings, traveler.")
    print(f"Updated metadata: {manager.associated_data}\n")
    
    print("-" * 40)
    print("5. Deactivating 'stt_input'...")
    manager.remove_module("stt_input")
    print(f"Current Opacity: {manager.opacity} (Expected: 0.8)")
    print(f"Final State: {manager.to_dict()}\n")
    
    print("-" * 40)
    print("6. Error Handling Verification:")
    try:
        manager.remove_module("core")
    except ValueError as e:
        print(f"Caught expected error: {e}")
        
    try:
        manager.add_module("cybernetic_arm")
    except ValueError as e:
        print(f"Caught expected error: {e}")
    print("=" * 60)
