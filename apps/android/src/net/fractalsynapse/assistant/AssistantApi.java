package net.fractalsynapse.assistant;

import android.util.Base64;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLSocketFactory;
import org.json.JSONObject;

final class AssistantApi {
    static final class Failure extends IOException {
        final int status;
        Failure(int status, String message) { super(message); this.status = status; }
    }

    private final String origin;
    private final String token;
    private final SSLSocketFactory testTrust;

    AssistantApi(Deployment deployment, String origin, String token) throws Exception {
        this.origin = Deployment.origin(origin);
        this.token = token;
        testTrust = deployment.testTrust(this.origin);
    }

    SessionStore.Session pair(String name, String passcode) throws Exception {
        Response response = request("/v1/sessions", new JSONObject().put("device", name).put("passcode", passcode));
        return session(response);
    }

    String authMode() throws Exception { return request("/v1/auth", null).json.getString("mode"); }

    Challenge beginEnrollment(String name) throws Exception {
        return new Challenge(request("/v1/pair/start", new JSONObject().put("device", name)).json);
    }

    SessionStore.Session finishEnrollment(Challenge challenge) throws Exception {
        Response response = request("/v1/pair/redeem", new JSONObject()
                .put("id", challenge.id).put("proof", challenge.proof));
        return response.status == 202 ? null : session(response);
    }

    private SessionStore.Session session(Response response) throws IOException {
        if (response.cookie == null || !response.cookie.startsWith("__Host-assistant=")) {
            throw new IOException("The Assistant did not issue a device session");
        }
        return new SessionStore.Session(origin, response.cookie.split("[=;]", 3)[1]);
    }

    static final class Challenge {
        final String id;
        final String code;
        final String proof;

        Challenge(JSONObject json) throws Exception {
            id = json.getString("id");
            code = json.getString("code");
            proof = json.getString("proof");
            if (!id.matches("[a-f0-9-]{36}") || !code.matches("[0-9]{6}") || !proof.matches("[A-Za-z0-9_-]{43}")) {
                throw new IOException("Invalid enrollment challenge");
            }
        }
    }

    Inbox snapshot() throws Exception { return new Inbox(request("/v1/snapshot", null).json); }

    private static JSONObject recording(String operation, byte[] audio) throws Exception {
        return new JSONObject().put("id", operation).put("format", "mp4")
                .put("audio", Base64.encodeToString(audio, Base64.NO_WRAP));
    }

    String answer(Inbox.Question question, String operation, byte[] audio, boolean playHere) throws Exception {
        JSONObject input = recording(operation, audio).put("taskId", question.taskId)
                .put("questionId", question.id).put("revision", question.revision);
        if (playHere) input.put("playHere", true);
        return request("/v1/voice/reply", input).json.getString("outcome");
    }

    Turn talk(String operation, byte[] audio) throws Exception {
        return new Turn(request("/v1/voice/talk", recording(operation, audio)).json);
    }

    Turn notice(Inbox.Task task) throws Exception {
        return new Turn(request("/v1/voice/notice", new JSONObject().put("taskId", task.id)
                .put("revision", task.revision)).json);
    }

    static final class Turn {
        final String outcome;
        final String heard;
        final String text;
        final byte[] audio;

        Turn(JSONObject response) {
            outcome = response.optString("outcome");
            heard = response.optString("heard");
            text = response.optString("text");
            audio = Base64.decode(response.optString("audio"), Base64.NO_WRAP);
        }
    }

    void revoke(String id) throws Exception { request("/v1/devices/revoke", new JSONObject().put("id", id)); }

    private Response request(String path, JSONObject payload) throws Exception {
        HttpsURLConnection connection = (HttpsURLConnection) new URL(origin + path).openConnection();
        connection.setInstanceFollowRedirects(false);
        connection.setConnectTimeout(7000);
        connection.setReadTimeout(payload == null || path.equals("/v1/pair/redeem") ? 7000 : 47000);
        if (testTrust != null) connection.setSSLSocketFactory(testTrust);
        if (token != null) connection.setRequestProperty("Cookie", "__Host-assistant=" + token);
        try {
            if (payload != null) {
                byte[] bytes = payload.toString().getBytes(StandardCharsets.UTF_8);
                connection.setRequestMethod("POST");
                connection.setRequestProperty("Origin", origin);
                connection.setRequestProperty("Content-Type", "application/json");
                connection.setFixedLengthStreamingMode(bytes.length);
                connection.setDoOutput(true);
                try (OutputStream stream = connection.getOutputStream()) { stream.write(bytes); }
            }
            int status = connection.getResponseCode();
            if (status < 200 || status >= 300) {
                JSONObject error = json(connection.getErrorStream(), 8192);
                throw new Failure(status, error.optString("error", "Assistant request failed (" + status + ")"));
            }
            return new Response(status, json(connection.getInputStream(), 4 * 1024 * 1024), connection.getHeaderField("Set-Cookie"));
        } finally {
            connection.disconnect();
        }
    }

    private static JSONObject json(InputStream stream, int limit) throws Exception {
        if (stream == null) return new JSONObject();
        try (InputStream body = stream) {
            byte[] bytes = Inputs.read(body, limit);
            return bytes.length == 0 ? new JSONObject() : new JSONObject(new String(bytes, StandardCharsets.UTF_8));
        }
    }

    private static final class Response {
        final int status;
        final JSONObject json;
        final String cookie;
        Response(int status, JSONObject json, String cookie) {
            this.status = status;
            this.json = json;
            this.cookie = cookie;
        }
    }
}
