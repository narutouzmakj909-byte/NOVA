package com.nova.ai;

import android.content.Intent;
import android.content.Context;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.speech.tts.TextToSpeech;
import android.speech.tts.Voice;
import java.util.Locale;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

@CapacitorPlugin(name = "NovaAlarm")
public class NovaAlarmPlugin extends Plugin {
    @PluginMethod
    public void scheduleAlarm(PluginCall call) {
        String id = call.getString("id");
        String text = call.getString("text");
        Long atValue = call.getLong("at");
        long at = atValue == null ? 0L : atValue;
        if (id == null || id.trim().isEmpty() || text == null || text.trim().isEmpty() ||
                text.length() > 3500 || at <= System.currentTimeMillis()) {
            call.reject("Provide a unique alarm id, reminder text (maximum 3500 characters), and a future time.", "INVALID_ALARM");
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            android.app.AlarmManager manager = (android.app.AlarmManager) getContext().getSystemService(Context.ALARM_SERVICE);
            if (manager == null || !manager.canScheduleExactAlarms()) {
                call.reject("Allow exact alarms for NOVA, then add this alarm again.", "EXACT_ALARM_PERMISSION_REQUIRED");
                return;
            }
        }
        try {
            JSONObject alarm = new JSONObject();
            alarm.put("id", id);
            alarm.put("text", text.trim());
            alarm.put("at", at);
            NovaAlarmScheduler.saveAndSchedule(getContext(), alarm);
            JSObject result = new JSObject();
            result.put("scheduled", true);
            result.put("id", id);
            result.put("at", at);
            call.resolve(result);
        } catch (Exception e) {
            call.reject("Could not schedule the alarm: " + e.getMessage(), "ALARM_SCHEDULE_FAILED");
        }
    }

    @PluginMethod
    public void cancelAlarm(PluginCall call) {
        String id = call.getString("id");
        if (id == null || id.trim().isEmpty()) {
            call.reject("An alarm id is required.", "INVALID_ALARM_ID");
            return;
        }
        NovaAlarmScheduler.cancel(getContext(), id);
        call.resolve();
    }

    @PluginMethod
    public void requestExactAlarmPermission(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            android.app.AlarmManager manager = (android.app.AlarmManager) getContext().getSystemService(Context.ALARM_SERVICE);
            if (manager != null && !manager.canScheduleExactAlarms()) {
                Intent intent = new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,
                        Uri.parse("package:" + getContext().getPackageName()));
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getActivity().startActivity(intent);
                JSObject result = new JSObject();
                result.put("openedSettings", true);
                call.resolve(result);
                return;
            }
        }
        JSObject result = new JSObject();
        result.put("openedSettings", false);
        result.put("granted", true);
        call.resolve(result);
    }

    @PluginMethod
    public void getOfflineVoiceInfo(PluginCall call) {
        final TextToSpeech[] holder = new TextToSpeech[1];
        holder[0] = new TextToSpeech(getContext(), status -> {
            try {
                if (status != TextToSpeech.SUCCESS) {
                    call.reject("Android Text-to-speech is not available on this device.", "TTS_UNAVAILABLE");
                    return;
                }
                Voice voice = AlarmPlaybackService.chooseOfflineVoice(probeVoices(holder[0]));
                JSObject result = new JSObject();
                result.put("available", voice != null);
                if (voice != null) {
                    String name = voice.getName() == null ? "" : voice.getName();
                    String language = voice.getLocale() == null ? "" : voice.getLocale().toLanguageTag();
                    String lower = name.toLowerCase(Locale.ROOT);
                    result.put("voiceName", name);
                    result.put("language", language);
                    result.put("offline", !voice.isNetworkConnectionRequired());
                    result.put("femaleNameMatch", lower.contains("female") || lower.contains("woman") || lower.contains("girl"));
                    result.put("somali", voice.getLocale() != null && "so".equalsIgnoreCase(voice.getLocale().getLanguage()));
                }
                call.resolve(result);
            } finally {
                if (holder[0] != null) holder[0].shutdown();
            }
        });
    }

    private java.util.Set<Voice> probeVoices(TextToSpeech probe) {
        try { return probe.getVoices(); } catch (Exception ignored) { return java.util.Collections.emptySet(); }
    }

    @PluginMethod
    public void stopAlarm(PluginCall call) {
        getContext().stopService(new Intent(getContext(), AlarmPlaybackService.class));
        call.resolve();
    }
}
