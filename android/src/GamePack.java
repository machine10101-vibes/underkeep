package online.underkeep.game;

import java.io.*;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.security.MessageDigest;
import java.util.*;
import java.util.zip.*;

/** One immutable snapshot per document. No ZIP entry is written to a filesystem path. */
final class GamePack {
    static final int LIMIT = 12 * 1024 * 1024;
    final String hash;
    final Map<String, byte[]> files = new HashMap<>();

    static byte[] read(InputStream in, int limit) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[16384];
        for (int n; (n = in.read(buf)) != -1;) {
            if (out.size() + n > limit) throw new IOException("Download exceeds limit");
            out.write(buf, 0, n);
        }
        return out.toByteArray();
    }

    static String digest(byte[] data) throws Exception {
        StringBuilder s = new StringBuilder();
        for (byte b : MessageDigest.getInstance("SHA-256").digest(data))
            s.append(String.format(Locale.ROOT, "%02x", b & 255));
        return s.toString();
    }

    GamePack(byte[] bytes, String expected) throws Exception {
        hash = digest(bytes);
        if (expected != null && !hash.equals(expected)) throw new IOException("Snapshot digest mismatch");
        int remaining = 32 * 1024 * 1024;
        try (ZipInputStream zip = new ZipInputStream(new ByteArrayInputStream(bytes))) {
            for (ZipEntry e; (e = zip.getNextEntry()) != null;) {
                String path = e.getName();
                if (files.size() >= 512 || files.containsKey(path) || path.contains("..") ||
                    !path.matches("(index|game)\\.html|(?:art|assets)/[A-Za-z0-9_.\\-/]+"))
                    throw new IOException("Invalid game resource");
                byte[] data = read(zip, remaining);
                remaining -= data.length;
                files.put(path, data);
            }
        }
        for (String page : new String[]{"index.html","game.html"}) {
            if (!files.containsKey(page)) throw new IOException("Missing page");
            String html = new String(files.get(page), "UTF-8");
            java.util.regex.Matcher m = java.util.regex.Pattern.compile(
                "(?:src|href)=\"/underkeep/((?:assets|art)/[^\"]+)\"").matcher(html);
            boolean script = false;
            while (m.find()) {
                if (!files.containsKey(m.group(1))) throw new IOException("Missing asset");
                if (m.group(1).endsWith(".js")) script = true;
            }
            if (!script) throw new IOException("Missing entry point");
        }
    }

    static void store(File target, byte[] bytes) throws IOException {
        File tmp = File.createTempFile("stage-", ".tmp", target.getParentFile());
        try {
            try (FileOutputStream out = new FileOutputStream(tmp)) {
                out.write(bytes);
                out.getFD().sync();
            }
            Files.move(tmp.toPath(), target.toPath(), StandardCopyOption.ATOMIC_MOVE,
                    StandardCopyOption.REPLACE_EXISTING);
        } finally { tmp.delete(); }
    }

    static GamePack load(File file, String expected) throws Exception {
        try (FileInputStream in = new FileInputStream(file)) {
            return new GamePack(read(in, LIMIT), expected);
        }
    }
}
