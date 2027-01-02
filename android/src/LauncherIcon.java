package online.underkeep.game;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.*;
import android.content.pm.*;
import android.graphics.drawable.Drawable;
import android.os.Build;
import android.os.Process;
import android.provider.Settings;
import android.util.Log;
import java.util.Arrays;
import java.util.List;
import static android.content.pm.PackageManager.*;

final class LauncherIcon {
    // A package-changed event for an already active component did not invalidate
    // every launcher cache. Change the actual MAIN/LAUNCHER component once.
    static void migrate(Activity game) {
        PackageManager pm = game.getPackageManager();
        String pkg = game.getPackageName();
        ComponentName old = new ComponentName(pkg, pkg + ".UnderkeepAppLauncher");
        ComponentName next = new ComponentName(pkg, pkg + ".DungeonHeart");
        try {
            PackageInfo app = pm.getPackageInfo(pkg, 0);
            if (app.firstInstallTime == app.lastUpdateTime) return;
            boolean added = pm.getComponentEnabledSetting(next) == COMPONENT_ENABLED_STATE_ENABLED;
            boolean removed = pm.getComponentEnabledSetting(old) == COMPONENT_ENABLED_STATE_DISABLED;
            if (added && removed) return;
            if (Build.VERSION.SDK_INT >= 33) {
                pm.setComponentEnabledSettings(Arrays.asList(
                    new ComponentEnabledSetting(next, COMPONENT_ENABLED_STATE_ENABLED, DONT_KILL_APP),
                    new ComponentEnabledSetting(old, COMPONENT_ENABLED_STATE_DISABLED, DONT_KILL_APP)));
            } else {
                // Older Android cannot commit both changes atomically. Always add
                // first, and finish an interrupted migration on the next launch.
                if (!added) pm.setComponentEnabledSetting(next, COMPONENT_ENABLED_STATE_ENABLED, DONT_KILL_APP);
                if (!removed) pm.setComponentEnabledSetting(old, COMPONENT_ENABLED_STATE_DISABLED, DONT_KILL_APP);
            }
        } catch (NameNotFoundException | RuntimeException e) {
            Log.w("Underkeep", "Unable to finish launcher migration", e);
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
