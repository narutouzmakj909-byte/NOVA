package com.nova.ai;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.nio.charset.StandardCharsets;
import java.security.KeyStore;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

@CapacitorPlugin(name = "NovaSecureStorage")
public class NovaSecureStoragePlugin extends Plugin {
    private static final String STORE = "nova_private_secure";
    private static final String KEY_ALIAS = "nova_nouh_token_key";
    private static final String TOKEN_KEY = "nouh_access_token";

    private SecretKey getSecretKey() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);

        if (store.containsAlias(KEY_ALIAS)) {
            return ((KeyStore.SecretKeyEntry) store.getEntry(KEY_ALIAS, null))
                    .getSecretKey();
        }

        KeyGenerator generator = KeyGenerator.getInstance(
                KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");

        generator.init(new KeyGenParameterSpec.Builder(
                KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setRandomizedEncryptionRequired(true)
                .build());

        return generator.generateKey();
    }

    @PluginMethod
    public void setToken(PluginCall call) {
        String token = call.getString("token");

        if (token == null || !token.matches("(?i)^[a-f0-9]{64}$")) {
            call.reject("Invalid token format.");
            return;
        }

        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, getSecretKey());

            byte[] encrypted = cipher.doFinal(
                    token.getBytes(StandardCharsets.UTF_8));

            String iv = Base64.encodeToString(
                    cipher.getIV(), Base64.NO_WRAP);
            String data = Base64.encodeToString(
                    encrypted, Base64.NO_WRAP);

            SharedPreferences prefs = getContext().getSharedPreferences(
                    STORE, Context.MODE_PRIVATE);

            boolean saved = prefs.edit()
                    .putString("iv", iv)
                    .putString(TOKEN_KEY, data)
                    .commit();

            if (!saved) {
                call.reject("Secure token storage failed.");
                return;
            }

            call.resolve();
        } catch (Exception error) {
            call.reject("Secure token storage unavailable.");
        }
    }

    @PluginMethod
    public void getToken(PluginCall call) {
        try {
            SharedPreferences prefs = getContext().getSharedPreferences(
                    STORE, Context.MODE_PRIVATE);

            String ivValue = prefs.getString("iv", null);
            String dataValue = prefs.getString(TOKEN_KEY, null);

            if (ivValue == null || dataValue == null) {
                JSObject result = new JSObject();
                result.put("token", "");
                call.resolve(result);
                return;
            }

            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(
                    Cipher.DECRYPT_MODE,
                    getSecretKey(),
                    new GCMParameterSpec(
                            128, Base64.decode(ivValue, Base64.NO_WRAP)));

            byte[] decrypted = cipher.doFinal(
                    Base64.decode(dataValue, Base64.NO_WRAP));

            String token = new String(
                    decrypted, StandardCharsets.UTF_8);

            if (!token.matches("(?i)^[a-f0-9]{64}$")) {
                call.reject("Stored token is invalid.");
                return;
            }

            JSObject result = new JSObject();
            result.put("token", token);
            call.resolve(result);
        } catch (Exception error) {
            call.reject("Secure token retrieval failed.");
        }
    }

    @PluginMethod
    public void clearToken(PluginCall call) {
        try {
            SharedPreferences prefs = getContext().getSharedPreferences(
                    STORE, Context.MODE_PRIVATE);

            boolean cleared = prefs.edit()
                    .remove("iv")
                    .remove(TOKEN_KEY)
                    .commit();

            if (!cleared) {
                call.reject("Secure token removal failed.");
                return;
            }

            KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore");
            keyStore.load(null);
            if (keyStore.containsAlias(KEY_ALIAS)) {
                keyStore.deleteEntry(KEY_ALIAS);
            }

            call.resolve();
        } catch (Exception error) {
            call.reject("Secure token removal failed.");
        }
    }
}
