// Metro must resolve a platform-specific implementation. Keep a visible error
// for any future platform that does not provide one.
export const STUDY_CHARACTER_VOICE_REVISION = (() => {
  throw new Error('No study-character voice revision adapter is configured for this platform.');
})();
