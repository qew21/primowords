import { speak as systemSpeak, type SpeechOptions } from 'expo-speech';

export { stop } from 'expo-speech';

export function speak(text: string, options: SpeechOptions = {}) {
  // On iOS the system speech session handles mixing/ducking and stays independent
  // of the app's shared playback session and its activation/deactivation.
  systemSpeak(text, { ...options, useApplicationAudioSession: false });
}
