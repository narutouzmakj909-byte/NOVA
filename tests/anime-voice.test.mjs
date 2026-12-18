import test from 'node:test';
import assert from 'node:assert/strict';

import { analyzeEmotion } from '../src/persona/EmotionEngine.js';
import { cleanForSpeech } from '../src/voice/anime/SpeechText.js';
import { AnimeVoiceDirector } from '../src/voice/anime/AnimeVoice.js';

test('detects clear English excitement', () => {
  assert.equal(analyzeEmotion('Amazing! Great news!').emotion, 'excited');
});

test('detects Somali excitement', () => {
  assert.equal(analyzeEmotion('Hambalyo, aad u fiican!').emotion, 'excited');
});

test('uses neutral when emotional evidence is weak', () => {
  assert.equal(analyzeEmotion('The meeting starts tomorrow.').emotion, 'neutral');
});

test('cleans markdown links and emoji for speech', () => {
  const result = cleanForSpeech('**Hello** [website](https://example.com) 😊');
  assert.ok(result.includes('Hello'));
  assert.ok(!result.includes('https://'));
  assert.ok(!result.includes('😊'));
});

test('creates emotion-aware speech segments', () => {
  const director = new AnimeVoiceDirector({ settings: { anime: true } });
  const parts = director.plan('Amazing! I am worried about this.');

  assert.ok(parts.length > 0);
  assert.ok(parts.some(part => part.emotion === 'excited'));
  assert.ok(parts.every(part => typeof part.text === 'string' && part.text.length > 0));
  assert.ok(parts.every(part => part.style && typeof part.style.speed === 'number'));
});

test('disables emotional delivery when Anime Voice is off', () => {
  const director = new AnimeVoiceDirector({ settings: { anime: false } });
  const parts = director.plan('Amazing!');

  assert.ok(parts.length > 0);
  assert.ok(parts.every(part => !part.style));
});
