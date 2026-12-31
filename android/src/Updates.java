package online.underkeep.game;

import android.app.PendingIntent;
import android.content.*;
import android.content.pm.*;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import org.json.JSONObject;
import java.io.*;
import java.net.URL;
import javax.net.ssl.HttpsURLConnection;

/** The WebView has no native bridge. Only this client can fetch and stage releases. */
final class Updates {
    private static final String BASE = "https://machine10101-vibes.github.io/underkeep/";
    private final Context app;
    private final SharedPreferences prefs;
    private final int code;
    private final File apk;
    private final File cache;
    private final String key;
    private String installedHash;

    Updates(Context context) throws Exception {
        app = context.getApplicationContext();
        prefs = app.getSharedPreferences("updates", Context.MODE_PRIVATE);
        code = app.getPackageManager().getPackageInfo(app.getPackageName(), 0).versionCode;
        key = "pack-" + code;
        cache = new File(app.getFilesDir(), key + ".zip");
        apk = new File(app.getCacheDir(), "underkeep.apk");
    }

    GamePack bundled() throws Exception {
        try (InputStream in = app.getAssets().open("underkeep-game.zip")) {
            return new GamePack(GamePack.read(in, GamePack.LIMIT), null);
        }
    }

    GamePack initial() throws Exception {
        GamePack pack;
        try {
            pack = GamePack.load(cache, prefs.getString(key, ""));
        } catch (Exception e) {
            pack = bundled();
        }
        installedHash = pack.hash;
        return pack;
    }

    GamePack recover(String bad) throws Exception {
        prefs.edit().putString("rejected", bad).remove(key).commit();
        cache.delete();
        GamePack pack = bundled();
        installedHash = pack.hash;
        return pack;
    }

    private byte[] fetch(String path, String tag, int limit) throws Exception {
        HttpsURLConnection conn = (HttpsURLConnection)new URL(BASE + path + "?v=" + tag).openConnection();
        conn.setInstanceFollowRedirects(false);
        conn.setUseCaches(false);
        conn.setConnectTimeout(8000);
        conn.setReadTimeout(20000);
        try {
            if (conn.getResponseCode() != 200) throw new IOException("Update unavailable");
            try (InputStream in = conn.getInputStream()) { return GamePack.read(in, limit); }
        } finally { conn.disconnect(); }
    }

    JSONObject release() throws Exception {
        JSONObject info = new JSONObject(new String(fetch("android.json",
                Long.toString(System.currentTimeMillis()), 4096), "UTF-8"));
        if (info.getInt("format") != 1 || !info.getString("game").matches("[0-9a-f]{64}"))
            throw new IOException("Unknown release");
        return info;
    }

    GamePack checkGame(JSONObject info) throws Exception {
        String hash = info.getString("game");
        if (info.getInt("code") < code || hash.equals(installedHash) ||
            hash.equals(prefs.getString("rejected", ""))) return null;
        byte[] bytes = fetch("underkeep-game.zip", hash, GamePack.LIMIT);
        GamePack next = new GamePack(bytes, hash);
        GamePack.store(cache, bytes);
        prefs.edit().putString(key, hash).remove("rejected").commit();
        installedHash = hash;
        return next;
    }

    boolean checkApk(JSONObject info) throws Exception {
        int next = info.getInt("code");
        if (next <= code) return false;
        String hash = info.getString("apk");
        if (!hash.matches("[0-9a-f]{64}")) return false;
        if (!apk.exists() || !hash.equals(prefs.getString("apk", "")) || !valid(next)) {
            byte[] bytes = fetch("downloads/Underkeep.apk", hash, 32 * 1024 * 1024);
            if (!GamePack.digest(bytes).equals(hash)) throw new IOException("APK digest mismatch");
            GamePack.store(apk, bytes);
            if (!valid(next)) {
                apk.delete();
                throw new IOException("Unexpected APK identity");
            }
            prefs.edit().putString("apk", hash).putInt("next", next).commit();
        }
        return true;
    }

    private boolean valid(int next) throws Exception {
        PackageManager pm = app.getPackageManager();
        PackageInfo candidate = pm.getPackageArchiveInfo(apk.getAbsolutePath(), PackageManager.GET_SIGNATURES);
        PackageInfo current = pm.getPackageInfo(app.getPackageName(), PackageManager.GET_SIGNATURES);
        return candidate != null && next > code && candidate.versionCode == next &&
            app.getPackageName().equals(candidate.packageName) &&
            candidate.signatures != null && candidate.signatures.length == 1 &&
            current.signatures.length == 1 && current.signatures[0].equals(candidate.signatures[0]);
    }

    boolean ready() throws Exception {
        return apk.isFile() && valid(prefs.getInt("next", 0));
    }

    void install() throws Exception {
        if (!ready()) throw new IOException("Update unavailable");
        PackageInstaller installer = app.getPackageManager().getPackageInstaller();
        PackageInstaller.SessionParams options = new PackageInstaller.SessionParams(
                PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        options.setAppPackageName(app.getPackageName());
        options.setSize(apk.length());
        int id = installer.createSession(options);
        try (PackageInstaller.Session session = installer.openSession(id)) {
            try (FileInputStream in = new FileInputStream(apk);
                 OutputStream out = session.openWrite("base.apk", 0, apk.length())) {
                byte[] buffer = new byte[32768];
                for (int n; (n = in.read(buffer)) != -1;) out.write(buffer, 0, n);
                session.fsync(out);
            }
            int flags = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= 31) flags |= PendingIntent.FLAG_MUTABLE;
            PendingIntent callback = PendingIntent.getBroadcast(app, id,
                    new Intent(app, InstallResult.class), flags);
            session.commit(callback.getIntentSender());
        } catch (Exception e) {
            installer.abandonSession(id);
            throw e;
        }
    }
}
