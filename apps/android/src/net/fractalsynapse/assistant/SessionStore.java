package net.fractalsynapse.assistant;

import android.content.Context;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.AtomicFile;
import android.util.Base64;
import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import org.json.JSONObject;

final class SessionStore {
    private static final String KEY = "assistant-device-session";
    private final AtomicFile file;

    static final class Session {
        final String origin;
        final String token;

        Session(String origin, String token) {
            this.origin = Deployment.origin(origin);
            if (!token.matches("[A-Za-z0-9_-]{43}")) throw new IllegalArgumentException("Invalid device session");
            this.token = token;
        }
    }

    SessionStore(Context context) {
        file = new AtomicFile(new File(context.getNoBackupFilesDir(), "device-session"));
    }

    Session read() {
        try {
            JSONObject value = new JSONObject(new String(file.readFully(), StandardCharsets.UTF_8));
            String origin = Deployment.origin(value.getString("origin"));
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, secret(), new GCMParameterSpec(128, decode(value.getString("iv"))));
            cipher.updateAAD(origin.getBytes(StandardCharsets.UTF_8));
            return new Session(origin, new String(cipher.doFinal(decode(value.getString("token"))), StandardCharsets.UTF_8));
        } catch (Exception error) {
            return null;
        }
    }

    void write(Session session) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, secret());
        cipher.updateAAD(session.origin.getBytes(StandardCharsets.UTF_8));
        JSONObject value = new JSONObject().put("origin", session.origin)
                .put("iv", encode(cipher.getIV()))
                .put("token", encode(cipher.doFinal(session.token.getBytes(StandardCharsets.UTF_8))));
        FileOutputStream stream = file.startWrite();
        try {
            stream.write(value.toString().getBytes(StandardCharsets.UTF_8));
            file.finishWrite(stream);
        } catch (Exception error) {
            file.failWrite(stream);
            throw error;
        }
    }

    void clear() { file.delete(); }

    private static SecretKey secret() throws Exception {
        KeyStore keys = KeyStore.getInstance("AndroidKeyStore");
        keys.load(null);
        SecretKey existing = (SecretKey) keys.getKey(KEY, null);
        if (existing != null) return existing;
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(KEY,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return generator.generateKey();
    }

    private static byte[] decode(String value) { return Base64.decode(value, Base64.NO_WRAP); }
    private static String encode(byte[] value) { return Base64.encodeToString(value, Base64.NO_WRAP); }
}
