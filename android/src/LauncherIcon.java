package online.underkeep.game;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ShortcutInfo;
import android.content.pm.ShortcutManager;
import android.graphics.BitmapFactory;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.Icon;
import android.widget.ImageView;
import android.widget.Toast;

/** Show Android's installed icon independently of the downloadable game pack. */
final class LauncherIcon {
    static void show(Activity app) {
        Drawable icon;
        try {
            icon = app.getPackageManager().getActivityIcon(app.getComponentName());
        } catch (PackageManager.NameNotFoundException e) {
            icon = app.getApplicationInfo().loadIcon(app.getPackageManager());
        }
        int size = Math.round(136 * app.getResources().getDisplayMetrics().density);
        ImageView preview = new ImageView(app);
        preview.setImageDrawable(icon);
        preview.setScaleType(ImageView.ScaleType.FIT_CENTER);
        preview.setAdjustViewBounds(true);
        preview.setMinimumHeight(size);
        preview.setMaxHeight(size);
        preview.setContentDescription("Installed Underkeep icon");
        AlertDialog.Builder dialog = new AlertDialog.Builder(app).setTitle("App icon")
                .setMessage("Android supplies this icon for Underkeep. Your launcher may apply its own theme or keep an older image.")
                .setView(preview).setNegativeButton("Close", null);
        ShortcutManager shortcuts = app.getSystemService(ShortcutManager.class);
        if (shortcuts != null && shortcuts.isRequestPinShortcutSupported()) {
            dialog.setPositiveButton("Add home shortcut", (d, i) -> pin(app, shortcuts));
        }
        dialog.show();
    }

    private static void pin(Activity app, ShortcutManager shortcuts) {
        // A dedicated bitmap avoids reusing a cached activity icon. Pinning is
        // user-initiated and goes through the launcher's confirmation flow.
        try {
            ShortcutInfo shortcut = new ShortcutInfo.Builder(app, "underkeep-home")
                    .setShortLabel("Underkeep")
                    .setIcon(Icon.createWithBitmap(BitmapFactory.decodeResource(
                            app.getResources(), R.mipmap.shortcut_art)))
                    .setIntent(Intent.makeMainActivity(app.getComponentName()))
                    .build();
            if (shortcuts.requestPinShortcut(shortcut, null)) return;
        } catch (IllegalStateException | IllegalArgumentException | SecurityException ignored) {
            // Launcher unavailable or pinning restricted by the current profile.
        }
        Toast.makeText(app, "Your launcher could not add the shortcut.", Toast.LENGTH_LONG).show();
    }
}
