# NOVA 3.0 — Voice Switch and Offline Alarm update

## User-supplied ElevenLabs voice presets

| Profile | ElevenLabs voice | Voice ID | Role |
|---|---|---|---|
| NOVA | Kurumin | `UiDW9qKjB9LaJDdoINsZ` | Female |
| LUNA | Anna Kim | `uyVNoMrnUku1dZyVEXwD` | Female |
| KAEL | Alan | `MnXpgT0t34GbXS2z7PH2` | Male |

The selected profile and each profile's voice ID persist locally. ElevenLabs IDs require an available provider account/API quota; they are not offline speech assets.

## Android offline alarm implementation

The existing Reminders page now schedules native Android alarms through the `NovaAlarm` Capacitor plugin:
- Exact alarm scheduling through Android `AlarmManager.setAlarmClock`.
- Reminder text is stored in Android app preferences, independent of the AI backend.
- A foreground media-playback service uses Android `TextToSpeech` locally when the alarm fires.
- A locally installed, non-network voice is selected, preferring a Somali female voice when Android exposes one, then another local female voice, then a local fallback.
- A high-priority alarm notification provides Stop and Snooze 5 min actions.
- Alarm definitions are rescheduled after device reboot or app replacement.
- Exact-alarm permission is requested through Android settings on Android 12+.
- The native alarm service never falls back to network TTS. If no local voice is installed, speech fails safely.
- The browser-only fallback is not represented as a background alarm.

### Offline voice limitation

Android TTS voices depend on the phone's installed speech engine and downloaded voice data. The code can prefer a locally installed female voice and report the selected voice metadata, but it cannot guarantee that a Somali female offline voice exists on every phone. If the device has no such voice, it uses another local voice if available; the UI reports the language and whether the voice name appears female. Install compatible offline voice data in Android Text-to-speech settings. The three ElevenLabs IDs cannot be used by this offline alarm service.

## Preserved behavior

- The existing Home Screen and current navigation structure were not redesigned or replaced.
- Existing Tasks, Chat, Avatar, provider, and realtime voice code paths remain in the archive.
- `www/` and Android packaged web assets are rebuilt from the root frontend.

## Verification

Executed in the build sandbox:
- `npm test`: **180 / 180 passed**.
- `npm run check`: passed.
- `npm run check:lock`: passed.
- `npm run build:www`: passed.
- Android packaged web assets copied from `www/`.

Not verified:
- Android Java/Gradle compilation or APK installation: Gradle 8.11.1 could not be downloaded because the build environment had no DNS/network access; no Android SDK was configured.
- Alarm firing while app is backgrounded or after reboot on a physical phone.
- Actual offline voice gender/language and Somali pronunciation on the target device.
- Live ElevenLabs playback for the three IDs.
- Full browser/GPU visual checks and end-to-end Android tests.

This update does not claim that every NOVA 3.0 roadmap item is complete. Remaining release work is listed in `NOVA_3_0_PROGRESS_REPORT.md`.
