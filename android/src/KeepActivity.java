package online.underkeep.game;

import android.app.*;
import android.content.*;
import android.graphics.Color;
import android.net.Uri;
import android.os.*;
import android.provider.Settings;
import android.view.*;
import android.webkit.*;
import android.widget.Toast;
import java.io.ByteArrayInputStream;
import java.util.concurrent.*;
import org.json.JSONObject;

public final class KeepActivity extends Activity {
    private static final String ROOT = "https://appassets.androidplatform.net/underkeep/";
    private static final ScheduledExecutorService IO = Executors.newSingleThreadScheduledExecutor();
    private WebView web;
    private Updates updates;
    private volatile GamePack active;
    private volatile GamePack staged;
    private ScheduledFuture<?> polling;
    private boolean foreground, offered, ready, awaitingPermission, recovering;

    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        web = new WebView(this);
        web.setBackgroundColor(Color.rgb(8,8,11));
        setContentView(web);
        web.setOnApplyWindowInsetsListener((v, insets) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets cut = insets.getInsets(WindowInsets.Type.displayCutout() |
                        WindowInsets.Type.systemBars());
                v.setPadding(cut.left, cut.top, cut.right, cut.bottom);
            }
            return insets;
        });
        immersive();
        WebSettings settings = web.getSettings();
        // Make the installed APK version independent of the downloaded HTML release.
        try {
            String version = getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
            settings.setUserAgentString(settings.getUserAgentString() + " UnderkeepAPK/" + version + " UnderkeepLauncherInfo/1");
        } catch (android.content.pm.PackageManager.NameNotFoundException ignored) {}
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView w, WebResourceRequest r) {
                if (r.getUrl().toString().equals(ROOT + "launcher-info")) {
                    if (r.isForMainFrame() && r.hasGesture() && home())
                        LauncherIcon.show(KeepActivity.this);
                    return true;
                }
                return !r.getUrl().toString().startsWith(ROOT);
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView w, WebResourceRequest r) {
                Uri uri = r.getUrl();
                if (!uri.toString().startsWith(ROOT) || !"GET".equals(r.getMethod())) return missing();
                String path = uri.getPath().substring("/underkeep/".length());
                if (path.isEmpty()) path = "index.html";
                if (r.isForMainFrame() && (path.equals("game.html") || path.equals("index.html"))) {
                    // Swap only at a page boundary. A raid never changes assets underneath the player.
                    GamePack next = staged;
                    if (next != null) { active = next; staged = null; }
                }
                byte[] data = active.files.get(path);
                if (data == null) return missing();
                String type = path.endsWith(".js") ? "application/javascript" :
                        path.endsWith(".css") ? "text/css" : path.endsWith(".html") ? "text/html" :
                        path.endsWith(".webp") ? "image/webp" : path.endsWith(".svg") ? "image/svg+xml" :
                        path.endsWith(".png") ? "image/png" : path.endsWith(".webmanifest") ? "application/manifest+json" :
                        path.endsWith(".ttf") ? "font/ttf" : "application/octet-stream";
                return new WebResourceResponse(type, type.startsWith("text") || path.endsWith(".js") ?
                        "UTF-8" : null, new ByteArrayInputStream(data));
            }
            @Override public void onPageFinished(WebView w, String url) {
                if (!url.startsWith(ROOT)) return;
                if (home()) { web.clearHistory(); offer(); }
                boolean game = url.startsWith(ROOT+"game.html");
                String check = game ? "!!window.__underkeep" : "!!document.querySelector('.launch') && !!document.querySelector('.apk[hidden]')";
                w.evaluateJavascript(check, result -> {
                    if ("false".equals(result) && url.equals(w.getUrl()) && !recovering) recover(game);
                });
            }
        });
        IO.execute(() -> {
            try {
                updates = new Updates(this);
                active = updates.initial();
                runOnUiThread(() -> {
                    if (isDestroyed()) return;
                    web.loadUrl(ROOT);
                    poll();
                });
            } catch (Exception e) { runOnUiThread(this::failed); }
        });
    }

    private static WebResourceResponse missing() {
        return new WebResourceResponse("text/plain","UTF-8",404,"Missing",null,
                new ByteArrayInputStream(new byte[0]));
    }

    private void recover(boolean game) {
        recovering = true;
        IO.execute(() -> {
            try {
                active = updates.recover(active.hash);
                staged = null;
                runOnUiThread(() -> {
                    if (isDestroyed()) return;
                    toast("Reopening the built-in game.");
                    web.loadUrl(ROOT + (game ? "game.html" : ""));
                });
            } catch (Exception e) { runOnUiThread(this::failed); }
        });
    }

    private void failed() {
        if (!isDestroyed()) new AlertDialog.Builder(this).setIcon(getApplicationInfo().icon).setTitle("Unable to load Underkeep")
                .setMessage("Update Android System WebView and reopen the game.")
                .setPositiveButton("Close", (d,i) -> finish()).show();
    }

    private void poll() {
        if (!foreground || active == null || polling != null) return;
        polling = IO.scheduleWithFixedDelay(() -> {
            try {
                JSONObject info;
                try {
                    info = updates.release();
                } catch (Exception offline) {
                    if (updates.ready()) notifyReady();
                    throw offline;
                }
                // Prefer the latest release over an older APK waiting in the cache.
                try {
                    if (updates.checkApk(info)) notifyReady();
                } catch (Exception e) {
                    android.util.Log.i("Underkeep", "APK update deferred", e);
                }
                GamePack next = updates.checkGame(info);
                if (next != null) {
                    staged = next;
                    runOnUiThread(() -> toast("Game update ready for your next launch."));
                }
            } catch (Exception e) {
                // The complete local game remains available while offline or during a deployment.
                android.util.Log.i("Underkeep", "Update deferred", e);
            }
        }, 0, 20, TimeUnit.MINUTES);
    }

    private boolean home() {
        String url = web.getUrl();
        return url != null && (url.equals(ROOT) || url.startsWith(ROOT+"index.html") || url.startsWith(ROOT+"#"));
    }

    private void notifyReady() { runOnUiThread(() -> { ready = true; offer(); }); }

    private void offer() {
        if (!foreground || offered || !ready || !home() || isDestroyed()) return;
        offered = true;
        new AlertDialog.Builder(this).setIcon(getApplicationInfo().icon).setTitle("Underkeep update downloaded")
                .setMessage("Install the new Android version? Your saved dungeon stays on this device.")
                .setNegativeButton("Later", null)
                .setPositiveButton("Install", (dialog,i) -> {
                    if (getPackageManager().canRequestPackageInstalls()) install();
                    else {
                        awaitingPermission = true;
                        try {
                            startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                                    Uri.parse("package:"+getPackageName())));
                        } catch (ActivityNotFoundException e) { toast("Allow installs from Underkeep in Settings."); }
                    }
                }).show();
    }

    private void install() {
        IO.execute(() -> {
            try { updates.install(); }
            catch (Exception e) { runOnUiThread(() -> toast("Installation deferred. Reopen Underkeep to retry.")); }
        });
    }

    private void toast(String message) {
        if (foreground && !isDestroyed()) Toast.makeText(this, message, Toast.LENGTH_LONG).show();
    }
    private void immersive() {
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_FULLSCREEN |
                View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
    }
    @Override public void onWindowFocusChanged(boolean focus) {
        super.onWindowFocusChanged(focus);
        if (focus) immersive();
    }
    @Override protected void onResume() {
        super.onResume();
        foreground = true;
        web.onResume();
        poll();
        if (awaitingPermission) {
            awaitingPermission = false;
            if (getPackageManager().canRequestPackageInstalls()) install();
        }
    }
    @Override protected void onPause() {
        foreground = false;
        if (polling != null) { polling.cancel(false); polling = null; }
        web.evaluateJavascript("window.__underkeep && window.__underkeep.hud && window.__underkeep.hud.onSave && window.__underkeep.hud.onSave()", null);
        web.onPause();
        super.onPause();
    }
    @Override public void onBackPressed() {
        if (home()) {
            web.evaluateJavascript("!!document.querySelector('dialog[open]')", open -> {
                if ("true".equals(open)) web.evaluateJavascript("document.querySelector('dialog[open]').close()",null);
                else finish();
            });
        } else web.evaluateJavascript("window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',code:'Escape'}))",null);
    }
    @Override protected void onDestroy() {
        web.destroy();
        super.onDestroy();
    }
}
