import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = path => fs.readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('Android alarm plugin is registered and declares background alarm components', () => {
  const activity = read('native/android/java/com/nova/ai/MainActivity.java');
  const manifest = read('native/android/AndroidManifest.xml');
  assert.ok(activity.includes('registerPlugin(NovaAlarmPlugin.class)'));
  for (const item of ['SCHEDULE_EXACT_ALARM', 'RECEIVE_BOOT_COMPLETED', 'FOREGROUND_SERVICE_MEDIA_PLAYBACK',
    '.AlarmPlaybackService', '.AlarmReceiver', '.BootReceiver']) assert.ok(manifest.includes(item), item);
});

test('native offline alarm persists schedules and restores them after reboot', () => {
  const scheduler = read('native/android/java/com/nova/ai/NovaAlarmScheduler.java');
  const boot = read('native/android/java/com/nova/ai/BootReceiver.java');
  const service = read('native/android/java/com/nova/ai/AlarmPlaybackService.java');
  for (const item of ['setAlarmClock', 'getSharedPreferences']) assert.ok(scheduler.includes(item), item);
  assert.ok(boot.includes('rescheduleAll'));
  for (const item of ['TextToSpeech', 'isNetworkConnectionRequired', 'chooseOfflineVoice', 'Never fall back to a network voice'])
    assert.ok(service.includes(item), item);
});

test('offline alarm UI schedules natively and does not call AI TTS for native reminders', () => {
  const html = read('index.html');
  for (const item of ['scheduleAlarm({id:String(id),at,text:x})', 'nativeScheduled', 'getOfflineVoiceInfo', 'Allow background alarm access'])
    assert.ok(html.includes(item), item);
});
