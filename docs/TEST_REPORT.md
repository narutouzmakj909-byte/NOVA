# NOVA 3.0 — Test report (2026-12-12)

## Latest executed checks

| Command / check | Result |
|---|---|
| `npm test` | **180 / 180 passed** |
| `npm run check` | Passed — JavaScript syntax OK |
| `npm run check:lock` | Passed — package-lock consistent with package.json |
| `npm run build:www` | Passed |
| Android packaged web assets vs `www/` | Identical (36 files) |
| Android manifest XML parse | Passed |
| Android `assembleDebug` | **Not completed** — Gradle wrapper could not download Gradle 8.11.1 because the build environment had no DNS/network access; no Android SDK was configured |

## New test coverage in this update

- The three supplied ElevenLabs IDs are the default NOVA/LUNA/KAEL voice profiles.
- Voice profile selection persists after reload and sends the selected `voice_id` to the existing TTS request path.
- The Android `NovaAlarm` plugin is registered in `MainActivity`.
- Android manifest includes exact-alarm, boot recovery, and foreground media-playback declarations.
- Native alarm scheduler persists alarms, uses `AlarmManager.setAlarmClock`, and restores alarms through the boot receiver.
- Offline alarm speech uses Android `TextToSpeech` and rejects network-required voices; no AI TTS endpoint is called for native Android reminders.
- The reminders UI schedules native alarms and checks installed offline voice metadata.

## Not verified on physical hardware

- Java/Gradle compilation and APK generation.
- Actual background alarm firing, lock-screen behavior, reboot recovery, and snooze on an Android phone.
- Which female offline TTS voices are installed on the user's device, whether Somali offline speech data is available, and Somali pronunciation quality.
- Live ElevenLabs playback for all three supplied IDs.
- Gemini Live and other live provider calls.
- Full UI visual checks, GPU/VRM rendering, accessibility, and performance measurements.

A passing JavaScript test suite does not prove native Android runtime behavior. Install and test a debug APK on a device before treating the alarm feature as release-ready.
