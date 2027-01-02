package online.underkeep.game;

import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.util.Log;

/** Ask PackageManager to notify the launcher again, independently of the install.
 * The sole launcher activity stays enabled throughout. Never create a shortcut. */
public final class LauncherRefresh extends BroadcastReceiver {
    private static final String KEY = "dungeon-heart-117";

    @Override public void onReceive(Context context, Intent intent) {
        if (Intent.ACTION_MY_PACKAGE_REPLACED.equals(intent.getAction())) refresh(context, false);
    }

    static void onLaunch(Context context) {
        refresh(context, true);
    }

    private static void refresh(Context context, boolean launching) {
        SharedPreferences prefs = context.getSharedPreferences("launcher", Context.MODE_PRIVATE);
        int phase = prefs.getInt(KEY, 0);
        if (phase == 2 || (phase == 1 && !launching)) return;
        PackageManager pm = context.getPackageManager();
        ComponentName component = new ComponentName(context, UnderkeepAppLauncher.class);
        try {
            int state = pm.getComponentEnabledSetting(component);
            // The manifest default is enabled. Explicitly enable on replacement,
            // then return to that default once the user opens the updated APK.
            // If Android skipped the receiver, request the refresh at launch.
            if (phase == 0 && state == PackageManager.COMPONENT_ENABLED_STATE_DEFAULT) {
                pm.setComponentEnabledSetting(component, PackageManager.COMPONENT_ENABLED_STATE_ENABLED,
                        PackageManager.DONT_KILL_APP);
                prefs.edit().putInt(KEY, 1).apply();
            } else if (phase == 1 && state == PackageManager.COMPONENT_ENABLED_STATE_ENABLED) {
                pm.setComponentEnabledSetting(component, PackageManager.COMPONENT_ENABLED_STATE_DEFAULT,
                        PackageManager.DONT_KILL_APP);
                prefs.edit().putInt(KEY, 2).apply();
            }
        } catch (IllegalArgumentException | SecurityException e) {
            Log.w("Underkeep", "System declined launcher refresh", e);
        }
    }
}
