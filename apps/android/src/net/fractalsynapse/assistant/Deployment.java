package net.fractalsynapse.assistant;

import android.content.Context;
import java.io.InputStream;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.cert.Certificate;
import java.security.cert.CertificateFactory;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLSocketFactory;
import javax.net.ssl.TrustManagerFactory;

final class Deployment {
    private final Context context;
    final String defaultOrigin;

    Deployment(Context context) {
        this.context = context.getApplicationContext();
        defaultOrigin = readAsset("default-origin");
    }

    static String origin(String value) {
        URI uri = URI.create(value.trim());
        String path = uri.getRawPath();
        if (!"https".equals(uri.getScheme()) || uri.getHost() == null || uri.getUserInfo() != null
                || uri.getRawQuery() != null || uri.getRawFragment() != null
                || !(path == null || path.isEmpty() || path.equals("/"))) {
            throw new IllegalArgumentException("Enter an HTTPS origin, such as https://assistant.example.com");
        }
        return "https://" + uri.getRawAuthority().toLowerCase(java.util.Locale.ROOT);
    }

    SSLSocketFactory testTrust(String origin) throws Exception {
        if (!origin.equals(defaultOrigin)) return null;
        try (InputStream asset = context.getAssets().open("local-server.der")) {
            Certificate cert = CertificateFactory.getInstance("X.509").generateCertificate(asset);
            KeyStore store = KeyStore.getInstance(KeyStore.getDefaultType());
            store.load(null, null);
            store.setCertificateEntry("local-assistant", cert);
            TrustManagerFactory factory = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
            factory.init(store);
            SSLContext tls = SSLContext.getInstance("TLS");
            tls.init(null, factory.getTrustManagers(), null);
            return tls.getSocketFactory();
        } catch (java.io.FileNotFoundException missing) {
            return null;
        }
    }

    private String readAsset(String name) {
        try (InputStream stream = context.getAssets().open(name)) {
            return origin(new String(Inputs.read(stream, 2048), StandardCharsets.UTF_8));
        } catch (java.io.IOException | IllegalArgumentException error) {
            return "";
        }
    }
}
