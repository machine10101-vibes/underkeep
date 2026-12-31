package online.underkeep.game;

import java.io.*;
import java.nio.file.*;
import java.util.*;
import java.util.zip.*;

/** Run on the JDK with the exact class used on the phone. */
public final class PackTest {
    private static void check(boolean ok) {
        if (!ok) throw new AssertionError();
    }
    private static void reject(byte[] pack, String hash) throws Exception {
        try { new GamePack(pack, hash); }
        catch (IOException expected) { return; }
        throw new AssertionError("Invalid game accepted");
    }
    public static void main(String[] args) throws Exception {
        byte[] pack = Files.readAllBytes(Paths.get(args[0]));
        GamePack current = new GamePack(pack, args[1]);
        File cache = new File(args[2], "current.zip");
        GamePack.store(cache, pack);
        reject(Arrays.copyOf(pack, pack.length / 2), current.hash);
        reject(pack, "000000");
        check(GamePack.load(cache, current.hash).hash.equals(current.hash));
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        try (ZipOutputStream archive = new ZipOutputStream(out)) {
            for (String path : current.files.keySet()) {
                archive.putNextEntry(new ZipEntry(path));
                archive.write(current.files.get(path));
                if (path.equals("game.html")) archive.write("<!-- update -->".getBytes("UTF-8"));
                archive.closeEntry();
            }
        }
        byte[] newer = out.toByteArray();
        GamePack staged = new GamePack(newer, GamePack.digest(newer));
        GamePack.store(cache, newer);
        check(!current.hash.equals(staged.hash));
        check(GamePack.load(cache, staged.hash).hash.equals(staged.hash));
        check(!Arrays.equals(current.files.get("game.html"),staged.files.get("game.html")));
        out.reset();
        try (ZipOutputStream archive = new ZipOutputStream(out)) {
            archive.putNextEntry(new ZipEntry("../outside"));
            archive.write(1);
        }
        reject(out.toByteArray(), null);
        reject(new byte[0], null);
        try {
            GamePack.read(new ByteArrayInputStream(pack), 100);
            throw new AssertionError("Size limit ignored");
        } catch (IOException expected) { }
        System.out.println("Initial pack, truncated transfer, digest mismatch, offline reuse, atomic upgrade, bad ZIP and size checks passed");
    }
}
