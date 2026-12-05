package net.fractalsynapse.assistant;

import android.content.Context;
import android.media.MediaRecorder;
import android.os.Build;
import java.io.File;
import java.io.IOException;
import java.nio.file.Files;

final class Recording implements AutoCloseable {
    private final File file;
    private final MediaRecorder recorder;
    private boolean active;

    @SuppressWarnings("deprecation")
    Recording(Context context) throws IOException {
        file = File.createTempFile("assistant-voice-", ".m4a", context.getCacheDir());
        recorder = Build.VERSION.SDK_INT >= 31 ? new MediaRecorder(context) : new MediaRecorder();
        try {
            recorder.setAudioSource(MediaRecorder.AudioSource.MIC);
            recorder.setAudioChannels(1);
            recorder.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4);
            recorder.setAudioEncoder(MediaRecorder.AudioEncoder.AAC);
            recorder.setAudioEncodingBitRate(48000);
            recorder.setAudioSamplingRate(16000);
            recorder.setOutputFile(file.getAbsolutePath());
            recorder.prepare();
            recorder.start();
            active = true;
        } catch (IOException | RuntimeException error) {
            close();
            throw error;
        }
    }

    byte[] finish() throws IOException {
        try {
            stop();
            if (file.length() < 64 || file.length() > 240000) throw new IOException("Record a short spoken answer");
            return Files.readAllBytes(file.toPath());
        } finally {
            close();
        }
    }

    private void stop() {
        if (!active) return;
        active = false;
        recorder.stop();
    }

    @Override public void close() {
        try { stop(); }
        catch (RuntimeException ignored) { }
        finally {
            recorder.release();
            file.delete();
        }
    }
}
