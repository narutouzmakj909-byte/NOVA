// Reads the emotion in a piece of text. A small, deterministic keyword/punctuation/emoji analyser (English + basic Somali):
// no network, no model, the same text always gives the same answer. It is an approximation, not mind reading: when the
// evidence is weak the answer is "neutral" and NOVA simply does not react.
import { EMOTIONS } from './emotions.js';

const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const lexicon = list => new RegExp(`(?<![\\p{L}\\p{N}])(?:${list.map(esc).join('|')})(?![\\p{L}\\p{N}])`, 'giu');

// Words and phrases that carry an emotion. Somali entries are a basic starter set (not exhaustive).
const LEX = {
  excited: lexicon(['amazing', 'awesome', 'fantastic', 'incredible', 'wow', 'yay', 'hooray', 'woohoo', "can't wait", "let's go", 'congratulations', 'congrats', 'great news', 'so cool', 'brilliant', 'epic', 'thrilled', 'hambalyo', 'aad u fiican', 'cajiib']),
  happy: lexicon(['glad', 'happy', 'wonderful', 'delighted', 'pleased', 'perfect', 'enjoy', 'enjoyed', 'love it', 'love that', 'good news', 'nice', 'thank you', 'thanks', "you're welcome", 'welcome', 'faraxsan', 'farxad', 'wanaagsan', 'mahadsanid', 'mahad celin']),
  playful: lexicon(['haha', 'hehe', 'lol', 'teasing', 'tease', 'kidding', 'just kidding', 'silly', 'oops', 'gotcha', 'ooh', 'cheeky', 'naughty', 'fun fact', 'dhoolla caddayn']),
  caring: lexicon(["here for you", 'take care', "don't worry", 'no worries', "it's okay", "it's ok", 'take your time', 'be gentle', 'feel better', 'proud of you', "you've got this", 'i understand', 'that sounds hard', 'that sounds tough', 'you are not alone', "you're not alone", 'ha welwelin', 'ha ka welwelin', 'waan kuu joogaa', 'waan ku caawin']),
  sad: lexicon(['sad', 'sadly', 'unfortunately', 'regret', 'lonely', 'heartbroken', 'disappointed', 'passed away', 'sorry to hear', 'so sorry', 'my condolences', 'i miss', 'murugo', 'murugsan', 'waan ka xumahay', 'ka xumahay']),
  worried: lexicon(['worried', 'worry', 'concerned', 'concern', 'careful', 'warning', 'danger', 'dangerous', 'risky', 'afraid', 'scared', 'be careful', 'urgent', 'emergency', 'failed', 'went wrong', "couldn't connect", "can't connect", 'make sure you', 'walaac', 'welwel', 'khatar', 'digniin']),
  surprised: lexicon(['surprise', 'surprised', 'surprising', 'unexpected', 'unexpectedly', 'suddenly', 'whoa', 'no way', 'shocked', 'unbelievable', 'wait, what', 'oh my', 'yaab', 'waan la yaabay', 'lama filaan']),
  confused: lexicon(['confused', 'unclear', 'not sure', "don't understand", "didn't understand", "didn't catch", "couldn't find", "can't find", 'unable to find', 'could you clarify', 'what do you mean', 'unsure', 'not certain', 'hmm', 'ma fahmin', 'ma hubo', 'ma helin', 'fadlan sii cadee'])
};
const POSITIVE = ['excited', 'happy', 'playful'];
const NEGATOR = /(?<![\p{L}\p{N}])(?:not|never|no|isn't|aren't|wasn't|don't|doesn't|didn't|can't|won't|hardly|ma)\s+(?:\p{L}+\s+)?$/iu;

// Emoji, by the feeling they show.
const EMOJI = [
  ['happy', /[😊😄😁🙂☺😀😃🥳]/gu], ['excited', /[🎉🤩✨🚀🔥]/gu], ['playful', /[😂🤣😜😉😏😝😋]/gu],
  ['caring', /[🥰😍💕❤💖🤗]/gu], ['sad', /[😢😭😔😞🥺]/gu], ['worried', /[😟😰😨😧⚠]/gu],
  ['surprised', /[😮😲🤯😳]/gu], ['confused', /[🤔😕😵❓]/gu]
];
// Order decides ties, so the answer is always the same.
const PRIORITY = ['excited', 'happy', 'playful', 'caring', 'sad', 'worried', 'surprised', 'confused'];

const MAX_ANALYSED = 4000;   // long texts: only the start decides, and the work stays bounded

export function analyzeEmotion(text) {
  const empty = { emotion: 'neutral', intensity: 0, confidence: 0, scores: {} };
  const raw = typeof text === 'string' ? text.slice(0, MAX_ANALYSED) : '';
  if (!raw.trim()) return empty;
  const scores = Object.fromEntries(PRIORITY.map(e => [e, 0]));
  const add = (emotion, amount) => { scores[emotion] += amount; };

  for (const [emotion, re] of Object.entries(LEX)) {
    re.lastIndex = 0;
    let hits = 0, match;
    while ((match = re.exec(raw)) && hits < 3) {
      hits++;
      const negated = POSITIVE.includes(emotion) && NEGATOR.test(raw.slice(Math.max(0, match.index - 16), match.index));
      if (negated) add('sad', 2); else add(emotion, 2);   // "not happy" reads as sad
    }
  }
  const bangs = Math.min(3, (raw.match(/!/g) || []).length);
  if (bangs) { add('excited', 0.5 * bangs); add('happy', 0.3 * bangs); }
  if (/[?!]{2,}/.test(raw) && /[?]/.test(raw) && /[!]/.test(raw)) add('surprised', 1.5);
  if (/(?<![\p{L}])[A-Z]{3,}(?![\p{L}])/u.test(raw)) add('excited', 1);
  for (const [emotion, re] of EMOJI) { const n = Math.min(2, (raw.match(re) || []).length); if (n) add(emotion, 2 * n); }

  let best = 'neutral', top = 0, second = 0;
  for (const emotion of PRIORITY) {
    const s = scores[emotion];
    if (s > top) { second = top; top = s; best = emotion; } else if (s > second) second = s;
  }
  if (top < 2) return { ...empty, scores };
  return { emotion: best, intensity: Math.min(1, +(0.25 + top * 0.12).toFixed(2)), confidence: +(top / (top + second + 1)).toFixed(2), scores };
}

// Sentences, keeping their punctuation (same idea as the voice engine's chunker).
export function splitSentences(text) {
  return (String(text || '').match(/[^.!?\n]+[.!?]*[\s"')\]]*/g) || []).map(s => s.trim()).filter(Boolean);
}

export { EMOTIONS };
