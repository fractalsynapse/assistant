package net.fractalsynapse.assistant;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;

final class Inputs {
    static byte[] read(InputStream stream, int limit) throws IOException {
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        byte[] buffer = new byte[8192];
        int count;
        while ((count = stream.read(buffer)) != -1) {
            if (output.size() + count > limit) throw new IOException("Assistant data is too large");
            output.write(buffer, 0, count);
        }
        return output.toByteArray();
    }
}
