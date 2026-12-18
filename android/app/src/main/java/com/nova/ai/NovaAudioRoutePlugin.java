package com.nova.ai;

import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.os.Build;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "NovaAudioRoute")
public class NovaAudioRoutePlugin extends Plugin {
    private AudioManager audio;
    private int previousMode = AudioManager.MODE_NORMAL;
    private boolean previousSpeaker = false;
    private AudioDeviceInfo previousDevice = null;
    private boolean routing = false;

    private AudioManager manager() {
        if (audio == null) {
            audio = (AudioManager) getContext()
                .getSystemService(android.content.Context.AUDIO_SERVICE);
        }
        return audio;
    }

    @PluginMethod
    public void setSpeaker(PluginCall call) {
        try {
            AudioManager am = manager();
            if (am == null) {
                call.reject("Android audio service unavailable.");
                return;
            }

            if (!routing) {
                previousMode = am.getMode();
                previousSpeaker = am.isSpeakerphoneOn();
                if (Build.VERSION.SDK_INT >= 31) {
                    previousDevice = am.getCommunicationDevice();
                }
                routing = true;
            }

            am.setMode(AudioManager.MODE_IN_COMMUNICATION);

            if (Build.VERSION.SDK_INT >= 31) {
                AudioDeviceInfo speaker = null;
                for (AudioDeviceInfo device : am.getAvailableCommunicationDevices()) {
                    if (device.getType() == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER) {
                        speaker = device;
                        break;
                    }
                }
                if (speaker == null || !am.setCommunicationDevice(speaker)) {
                    restoreRoute();
                    call.reject("Android loudspeaker is unavailable.");
                    return;
                }
            } else {
                am.setSpeakerphoneOn(true);
            }

            call.resolve();
        } catch (Exception error) {
            restoreRoute();
            call.reject("Could not enable loudspeaker.");
        }
    }

    @PluginMethod
    public void restore(PluginCall call) {
        restoreRoute();
        call.resolve();
    }

    private void restoreRoute() {
        if (!routing || audio == null) return;
        try {
            if (Build.VERSION.SDK_INT >= 31) {
                if (previousDevice != null) {
                    audio.setCommunicationDevice(previousDevice);
                } else {
                    audio.clearCommunicationDevice();
                }
            } else {
                audio.setSpeakerphoneOn(previousSpeaker);
            }
            audio.setMode(previousMode);
        } catch (Exception ignored) {
        }
        routing = false;
        previousDevice = null;
    }

    @Override
    protected void handleOnDestroy() {
        restoreRoute();
        super.handleOnDestroy();
    }
}
