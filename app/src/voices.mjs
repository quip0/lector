// The voices, in the order they are offered. `speed` is how many times faster
// than listening each one is made on a MacBook Air M5, until the app has timed
// it itself. engine/engine.py holds the other half of each entry.
export const VOICES = [
  { id: 'man', name: 'OmniVoice Man', about: 'British, low and unhurried. Reads any language.', langs: null, speed: 2, color: '#b79bff' },
  { id: 'older', name: 'OmniVoice Older man', about: 'British, low and aged. Reads any language.', langs: null, speed: 2, color: '#ff9f8a' },
  { id: 'voxcpm', name: 'VoxCPM2 Man', about: 'British, warm and low.', langs: ['en', 'fr', 'de', 'es', 'it', 'pt', 'zh', 'ja', 'ko', 'ru'], speed: 0.7, color: '#7fe0a8' },
  { id: 'breeze', name: 'Breeze Man', about: 'British, warm and calm. The slowest to make by far.', langs: ['en', 'zh'], speed: 0.3, color: '#ff8fc7' },
  { id: 'spencer', name: 'Spencer', about: 'British, light and patient. By far the quickest. English only.', langs: ['en'], speed: 40, color: '#ffc061' },
];
export const voiceOf = id => VOICES.find(v => v.id === id) || VOICES[0];
export const canRead = (v, lang) => !v.langs || v.langs.includes(lang);
