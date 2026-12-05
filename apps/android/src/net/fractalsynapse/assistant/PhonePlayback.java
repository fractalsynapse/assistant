package net.fractalsynapse.assistant;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaPlayer;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;

final class PhonePlayback {
    private final Context context;
    private final AudioManager audio;
    private final AudioAttributes attributes = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_MEDIA)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
            .build();
    private final AudioFocusRequest focus = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
            .setAudioAttributes(attributes)
            .setOnAudioFocusChangeListener(change -> {
                if (change == AudioManager.AUDIOFOCUS_LOSS || change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) stop();
            }).build();
    private MediaPlayer player;
    private boolean hasFocus;

    PhonePlayback(Context context) {
        this.context = context;
        audio = context.getSystemService(AudioManager.class);
    }

    boolean active() { return player != null; }

    void play(byte[] speech, Runnable started, Runnable finished, Runnable failed) {
        stop();
        if (speech.length < 44) { failed.run(); return; }
        MediaPlayer pending = new MediaPlayer();
        player = pending;
        try {
            pending.setAudioAttributes(attributes);
            setData(pending, speech);
            pending.setOnPreparedListener(ready -> {
                if (player != ready) return;
                hasFocus = audio.requestAudioFocus(focus) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
                try {
                    // A system voice interaction window may play while the underlying activity owns focus.
                    ready.start();
                    started.run();
                } catch (RuntimeException error) {
                    stop();
                    failed.run();
                }
            });
            pending.setOnCompletionListener(done -> {
                if (player != done) return;
                stop();
                finished.run();
            });
            pending.setOnErrorListener((failedPlayer, what, extra) -> {
                if (player != failedPlayer) return true;
                stop();
                failed.run();
                return true;
            });
            pending.prepareAsync();
        } catch (IOException | RuntimeException error) {
            stop();
            failed.run();
        }
    }

    private void setData(MediaPlayer player, byte[] speech) throws IOException {
        File file = File.createTempFile("assistant-playback-", ".wav", context.getCacheDir());
        try {
            try (FileOutputStream output = new FileOutputStream(file)) { output.write(speech); }
            try (FileInputStream input = new FileInputStream(file)) { player.setDataSource(input.getFD()); }
        } finally {
            file.delete();
        }
    }

    void stop() {
        MediaPlayer current = player;
        player = null;
        if (current != null) current.release();
        if (hasFocus) {
            hasFocus = false;
            audio.abandonAudioFocusRequest(focus);
        }
    }
}
