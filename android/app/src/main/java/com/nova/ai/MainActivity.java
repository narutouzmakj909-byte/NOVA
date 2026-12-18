package com.nova.ai;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(android.os.Bundle savedInstanceState) {
        registerPlugin(NovaAlarmPlugin.class);
        registerPlugin(NovaSecureStoragePlugin.class);
        registerPlugin(NovaAudioRoutePlugin.class);
        super.onCreate(savedInstanceState);
    }
}
