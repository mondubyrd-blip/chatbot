/**
 * Expression Layer Logic
 * Handles TTS and Lip Sync data generation
 */

export interface Viseme {
  id: number;
  value: number; // intensity 0-1
  time: number; // start time in ms
}

export interface LipSyncData {
  visemes: Viseme[];
  totalDuration: number;
}

export class ExpressionManager {
  public speak(text: string, onEnd?: () => void) {
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.pitch = 0.9; // Slightly deeper for realism
    utterance.rate = 0.95;
    utterance.onend = onEnd || null;
    window.speechSynthesis.speak(utterance);
    
    return this.generateLipSync(text);
  }

  public generateLipSync(text: string): LipSyncData {
    // Simple rule-based viseme generator for simulation
    const visemes: Viseme[] = [];
    const words = text.split(" ");
    let currentTime = 0;
    const timePerChar = 80; // average ms per character

    for (const word of words) {
      for (let i = 0; i < word.length; i++) {
        const char = word[i].toLowerCase();
        let visemeId = 0;
        let value = 0.5 + Math.random() * 0.5;

        if (/[aeiou]/.test(char)) {
          visemeId = 1; // Open
        } else if (/[bmp]/.test(char)) {
          visemeId = 3; // Closed
        } else if (/[fvw]/.test(char)) {
          visemeId = 2; // Rounded
        } else {
          visemeId = 0; // Neutral
          value = 0.1;
        }

        visemes.push({
          id: visemeId,
          value: value,
          time: currentTime
        });
        currentTime += timePerChar;
      }
      currentTime += 100; // space
    }

    return {
      visemes,
      totalDuration: currentTime
    };
  }
}
