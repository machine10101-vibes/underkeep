package online.underkeep.game;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.*;
import android.content.pm.*;
import android.graphics.drawable.Drawable;
import android.os.Process;
import android.provider.Settings;
import android.util.Log;
import java.util.List;
import static android.content.pm.PackageManager.*;

final class LauncherIcon {
    // Preserve the existing registration. Only repair a pre-Android 13 test
    // installation interrupted between the two writes in 1.1.8.
    static void reconcile(Activity game) {
        PackageManager pm = game.getPackageManager();
        String pkg = game.getPackageName();
        ComponentName primary = new ComponentName(pkg, pkg + ".UnderkeepAppLauncher");
        ComponentName alternate = new ComponentName(pkg, pkg + ".DungeonHeart");
        try {
            boolean primaryActive = pm.getComponentEnabledSetting(primary) != COMPONENT_ENABLED_STATE_DISABLED;
            boolean alternateActive = pm.getComponentEnabledSetting(alternate) == COMPONENT_ENABLED_STATE_ENABLED;
            if (primaryActive && alternateActive)
                pm.setComponentEnabledSetting(alternate, COMPONENT_ENABLED_STATE_DEFAULT, DONT_KILL_APP);
        } catch (RuntimeException e) {
            Log.w("Underkeep", "Unable to reconcile launcher entries", e);
        }
    }

    // Show the image Android actually supplies to launchers, never a bundled
    // preview. No device details are sent to the WebView or off the phone.
    static void show(Activity game) {
        AlertDialog.Builder dialog = new AlertDialog.Builder(game)
            .setTitle("Android launcher icon").setPositiveButton("Done", null);
        String home = "System default";
        String details = "Launcher entry unavailable";
        try {
            LauncherApps apps = game.getSystemService(LauncherApps.class);
            List<LauncherActivityInfo> entries = apps.getActivityList(game.getPackageName(), Process.myUserHandle());
            if (!entries.isEmpty()) {
                LauncherActivityInfo entry = entries.get(0);
                Drawable image = entry.getIcon(game.getResources().getDisplayMetrics().densityDpi);
                if (image != null) dialog.setIcon(image);
                details = entry.getComponentName().getShortClassName() + " (" + entries.size() + " active)";
            }
            Intent intent = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME);
            PackageManager pm = game.getPackageManager();
            ResolveInfo owner = pm.resolveActivity(intent, MATCH_DEFAULT_ONLY);
            if (owner != null && !"android".equals(owner.activityInfo.packageName))
                home = owner.loadLabel(pm) + " (" + owner.activityInfo.packageName + ")";
        } catch (RuntimeException e) {
            Log.w("Underkeep", "Launcher details unavailable", e);
        }
        dialog.setMessage("Android entry " + details + "\nHome app · " + home +
            "\n\nIf the image above differs from the drawer, check the Home app’s icon theme. Keep your game and Home app data intact.");
        Intent preferences = new Intent(Settings.ACTION_HOME_SETTINGS);
        if (preferences.resolveActivity(game.getPackageManager()) != null)
            dialog.setNeutralButton("Home settings", (d,i) -> {
                try { game.startActivity(preferences); }
                catch (ActivityNotFoundException | SecurityException ignored) {}
            });
        dialog.show();
    }
}
