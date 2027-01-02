package online.underkeep.game;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.*;
import android.content.pm.*;
import android.graphics.drawable.Drawable;
import android.os.Process;
import android.util.Log;
import android.view.Gravity;
import android.widget.*;
import java.io.*;
import java.util.List;
import java.util.zip.*;

/** Compare the installed APK bytes with the Android launcher lookup locally. */
final class LauncherIcon {
    private static Drawable packagedIcon(Activity game) {
        // Bypass PackageManager, resource caches and theme overrides for this column.
        try (ZipFile apk = new ZipFile(game.getPackageCodePath())) {
            ZipEntry png = apk.getEntry("res/mipmap-xxxhdpi-v4/fortress.png");
            if (png != null) {
                try (InputStream in = apk.getInputStream(png)) {
                    return Drawable.createFromStream(in, "fortress.png");
                }
            }
        } catch (IOException e) {
            Log.w("Underkeep", "Cannot inspect the installed APK", e);
        }
        return null;
    }

    private static void column(LinearLayout row, String label, Drawable icon) {
        Context game = row.getContext();
        int size = Math.round(72 * game.getResources().getDisplayMetrics().density);
        LinearLayout panel = new LinearLayout(game);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setGravity(Gravity.CENTER);
        ImageView image = new ImageView(game);
        image.setImageDrawable(icon);
        panel.addView(image, size, size);
        TextView title = new TextView(game);
        title.setGravity(Gravity.CENTER);
        title.setText(icon == null ? label + "\nUnavailable" : label);
        panel.addView(title);
        row.addView(panel, new LinearLayout.LayoutParams(0, -2, 1));
    }

    static void show(Activity game) {
        String home = "System default";
        String details = "Launcher entry unavailable";
        Drawable icon = null;
        try {
            LauncherApps apps = game.getSystemService(LauncherApps.class);
            List<LauncherActivityInfo> entries = apps.getActivityList(game.getPackageName(), Process.myUserHandle());
            if (!entries.isEmpty()) {
                LauncherActivityInfo entry = entries.get(0);
                details = entry.getComponentName().getShortClassName() + " (" + entries.size() + " active)";
                icon = entry.getIcon(game.getResources().getDisplayMetrics().densityDpi);
            }
            Intent intent = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME);
            PackageManager pm = game.getPackageManager();
            ResolveInfo owner = pm.resolveActivity(intent, PackageManager.MATCH_DEFAULT_ONLY);
            if (owner != null && !"android".equals(owner.activityInfo.packageName))
                home = owner.loadLabel(pm) + " (" + owner.activityInfo.packageName + ")";
        } catch (RuntimeException e) {
            Log.w("Underkeep", "Launcher details unavailable", e);
        }
        LinearLayout row = new LinearLayout(game);
        column(row, "Installed APK", packagedIcon(game));
        column(row, "Android launcher", icon);
        new AlertDialog.Builder(game).setTitle("Underkeep icon")
            .setMessage(details + "\nHome app · " + home)
            .setView(row).setPositiveButton("Done", null).show();
    }
}
