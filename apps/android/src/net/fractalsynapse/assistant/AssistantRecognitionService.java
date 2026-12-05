package net.fractalsynapse.assistant;

import android.content.Intent;
import android.speech.RecognitionService;
import android.speech.SpeechRecognizer;

public final class AssistantRecognitionService extends RecognitionService {
    @Override protected void onStartListening(Intent intent, Callback callback) {
        // Android expects this component in the assistant metadata. Audio belongs to the visible session.
        try { callback.error(SpeechRecognizer.ERROR_CLIENT); }
        catch (android.os.RemoteException ignored) { }
    }

    @Override protected void onStopListening(Callback callback) { }
    @Override protected void onCancel(Callback callback) { }
}
