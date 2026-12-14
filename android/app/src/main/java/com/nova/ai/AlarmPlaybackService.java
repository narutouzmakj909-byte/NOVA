package com.nova.ai;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.speech.tts.Voice;
import androidx.core.app.NotificationCompat;

import java.util.Locale;
import java.util.Set;

public class AlarmPlaybackService extends Service {
    private static final String CHANNEL = "nova_offline_alarm";
    private static final int NOTIFICATION_ID = 7301;
    private TextToSpeech tts;
    private PowerManager.WakeLock wakeLock;
    private String pendingText = "";
    private boolean initialized = false;

    @Override
    public void onCreate() {
        super.onCreate();
        createChannel();
        PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
        if (pm != null) {
            wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "NOVA:OfflineAlarm");
            wakeLock.acquire(3 * 60 * 1000L);
        }
        tts = new TextToSpeech(getApplicationContext(), status -> {
            initialized = status == TextToSpeech.SUCCESS;
            if (initialized) speakPending();
            else stopSelf();
        });
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null || AlarmReceiver.ACTION_STOP.equals(intent.getAction())) {
            stopSelf();
            return START_NOT_STICKY;
        }
        pendingText = intent.getStringExtra("text");
        if (pendingText == null) pendingText = "NOVA reminder.";
        startForeground(NOTIFICATION_ID, buildNotification(pendingText));
        if (initialized) speakPending();
        return START_NOT_STICKY;
    }

    private void speakPending() {
        if (!initialized || pendingText == null || pendingText.trim().isEmpty()) return;
        try {
            tts.setAudioAttributes(new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ALARM)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                    .build());
            Voice localVoice = chooseOfflineVoice(tts.getVoices());
            // Never fall back to a network voice: if no local voice is installed, fail safely.
            if (localVoice == null || localVoice.isNetworkConnectionRequired()) {
                stopSelf();
                return;
            }
            tts.setVoice(localVoice);
            tts.setSpeechRate(0.94f);
            tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                @Override public void onStart(String utteranceId) {}
                @Override public void onDone(String utteranceId) { stopSelf(); }
                @Override public void onError(String utteranceId) { stopSelf(); }
            });
            String text = pendingText;
            pendingText = "";
            tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, "nova-alarm-" + System.currentTimeMillis());
        } catch (Exception e) {
            stopSelf();
        }
    }

    public static Voice chooseOfflineVoice(Set<Voice> voices) {
        if (voices == null || voices.isEmpty()) return null;
        Voice somaliFemale = null, somaliLocal = null, anyFemale = null, anyLocal = null;
        for (Voice voice : voices) {
            if (voice == null || voice.isNetworkConnectionRequired()) continue;
            String name = voice.getName() == null ? "" : voice.getName().toLowerCase(Locale.ROOT);
            boolean female = name.contains("female") || name.contains("woman") || name.contains("girl");
            boolean somali = voice.getLocale() != null && "so".equalsIgnoreCase(voice.getLocale().getLanguage());
            if (somali && female && somaliFemale == null) somaliFemale = voice;
            else if (somali && somaliLocal == null) somaliLocal = voice;
            else if (female && anyFemale == null) anyFemale = voice;
            else if (anyLocal == null) anyLocal = voice;
        }
        if (somaliFemale != null) return somaliFemale;
        if (anyFemale != null) return anyFemale;
        if (somaliLocal != null) return somaliLocal;
        return anyLocal;
    }

    private Notification buildNotification(String text) {
        Intent stop = new Intent(this, AlarmReceiver.class).setAction(AlarmReceiver.ACTION_STOP);
        PendingIntent stopPending = PendingIntent.getBroadcast(this, 7302, stop,
                PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0));
        Intent snooze = new Intent(this, AlarmReceiver.class).setAction(AlarmReceiver.ACTION_SNOOZE).putExtra("text", text);
        PendingIntent snoozePending = PendingIntent.getBroadcast(this, 7304, snooze,
                PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0));
        Intent open = getPackageManager().getLaunchIntentForPackage(getPackageName());
        PendingIntent openPending = PendingIntent.getActivity(this, 7303, open,
                PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0));
        return new NotificationCompat.Builder(this, CHANNEL)
                .setSmallIcon(getApplicationInfo().icon)
                .setContentTitle("NOVA · Reminder")
                .setContentText(text.length() > 110 ? text.substring(0, 107) + "…" : text)
                .setCategory(NotificationCompat.CATEGORY_ALARM)
                .setPriority(NotificationCompat.PRIORITY_MAX)
                .setOngoing(true)
                .setAutoCancel(false)
                .setContentIntent(openPending)
                .addAction(android.R.drawable.ic_lock_idle_alarm, "Snooze 5 min", snoozePending)
                .addAction(android.R.drawable.ic_media_pause, "Stop", stopPending)
                .build();
    }

    private void createChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(CHANNEL, "NOVA offline alarms", NotificationManager.IMPORTANCE_HIGH);
            channel.setDescription("Offline reminder speech and alarm notifications");
            channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (manager != null) manager.createNotificationChannel(channel);
        }
    }

    @Override
    public void onDestroy() {
        if (tts != null) { try { tts.stop(); tts.shutdown(); } catch (Exception ignored) {} }
        if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) stopForeground(STOP_FOREGROUND_REMOVE);
        else stopForeground(true);
        super.onDestroy();
    }

    @Override public IBinder onBind(Intent intent) { return null; }
}
