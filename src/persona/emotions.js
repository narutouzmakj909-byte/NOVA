// The emotions NOVA can show. One list, used by the analyser, the voice director and the avatar.
// "neutral" means: no reaction. Anger is deliberately absent: NOVA never turns on the user.
export const EMOTIONS = Object.freeze(['neutral', 'happy', 'excited', 'playful', 'caring', 'sad', 'worried', 'surprised', 'confused']);

// Emotion -> avatar state (src/avatar/AvatarState.js). These are short-lived reactions on top of the real application state.
export const EMOTION_AVATAR_STATE = Object.freeze({
  happy: 'HAPPY', excited: 'EXCITED', playful: 'PLAYFUL', caring: 'CARING',
  sad: 'SAD', worried: 'WORRIED', surprised: 'SURPRISED', confused: 'CONFUSED'
});

export const isEmotion = value => EMOTIONS.includes(value);
