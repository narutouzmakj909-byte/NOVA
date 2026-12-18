# NOVA anime voice, personality and emotions (Phase 5)

Gemini stays NOVA's brain: it does all the reasoning and writes every reply. Nothing in this phase calls an AI model.
This phase adds a separate layer that decides how a reply *sounds* and how NOVA's face *reacts*.

## What it does
- **Character** (`lib/persona.js` for the text-chat prompt, `src/persona/Persona.js` for the Gemini Live instruction; a test keeps them identical):
  warm, curious, playful, expressive; gentle teasing but never mean, romantic or possessive; honest about uncertainty; never claims to be human; never pressures
  the user to keep talking; calm and serious for health, safety, money, legal and emotional topics; short natural sentences, no emojis, stage directions or markdown (replies may be read aloud).
- **Emotion reading** (`src/persona/EmotionEngine.js`): offline, deterministic keyword + punctuation + emoji analysis (English, plus a basic Somali starter set) giving one of
  neutral, happy, excited, playful, caring, sad, worried, surprised, confused, with an intensity. Weak evidence = neutral = no reaction. It is an approximation, not mind reading.
- **Anime voice director** (`src/voice/anime/`): cleans a reply for speaking (`SpeechText.js`: no markdown, links, code, emoji, `[happy]` labels or `*giggles*`), reads the emotion
  of each sentence, groups sentences into short segments, and gives each segment a delivery (`AnimeVoice.js`: speed, stability and style, scaled by the user's Expressiveness slider and
  clamped to what the server accepts). The voice engine speaks each segment with its own delivery.
- **Avatar** (`src/avatar/AvatarState.js`, `AvatarController.js`): five new short-lived emotional states (excited, playful, caring, sad, worried) next to happy, surprised and confused,
  built only from expressions the VRM really has (there is no blush preset). The face changes right before each segment plays. NOVA never looks angry at the user.
- **Gemini Live voice** (the Home screen): Gemini speaks with its own voice (Live can only answer in audio). The avatar still reacts: each finished sentence of the live transcript is analysed
  (`EmotionStream.js`) and the matching expression is shown. The Live instruction carries the character.
- **Typed replies** that are not read aloud: one reaction for the whole reply.

## Controls (NOVA Control > Voice)
- **Anime delivery** on/off (default on). Off = the previous plain delivery (text is still cleaned for speaking).
- **Hear an emotion** + **Play**: speaks a sample line through exactly the path real replies use, so you can hear every delivery on your phone.

## Honest limits
- ElevenLabs offers speed, stability and style only (no emotion tags), so "emotion" means those three controls chosen per sentence. It makes the voice more lively, not a different actress.
  The voice's timbre is whichever ElevenLabs voice is selected (NOVA, LUNA or KAEL profiles, or a custom id).
- The Somali voice reader has no style controls: it gets cleaned text and the avatar still shows the feeling.
- Emotion reading is keyword-based; subtle sarcasm or unusual wording will read as neutral. Somali coverage is a starter list.
- Gemini Live (spoken conversation) cannot be re-voiced: re-voicing would need a push-to-talk mode (speech to text, Gemini text, anime voice) that gives up Live's low latency. Not built; the pieces here are reusable for it.
- Not yet verified on a real device: how the segments *sound* with the real ElevenLabs voice, and how the new expressions *look* on the real VRM models.

## Tuning
`DELIVERY` in `src/voice/anime/AnimeVoice.js` is the table of target delivery per emotion; `StateProfiles` in `AvatarState.js` holds the faces. Lexicons are at the top of `EmotionEngine.js`.

## Check on the phone
1. NOVA Control > Hear an emotion: play Excited, Sad, Worried: they should clearly differ in pace and energy, and the avatar (Home) should change expression.
2. Send a chat message with the speaker on; a happy reply should sound livelier than a factual one.
3. Talk to NOVA on Home (Gemini Live): while she speaks, her face should follow what she says.
4. Turn Anime delivery off: everything should sound like before.
