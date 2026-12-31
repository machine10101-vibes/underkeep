package online.underkeep.game;

import android.content.*;
import android.content.pm.PackageInstaller;
import android.widget.Toast;

public final class InstallResult extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent result) {
        int status = result.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            Intent confirm = result.getParcelableExtra(Intent.EXTRA_INTENT);
            if (confirm != null) {
                context.startActivity(confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                return;
            }
        }
        if (status != PackageInstaller.STATUS_SUCCESS)
            Toast.makeText(context, "Update postponed. Your dungeon is still available.", Toast.LENGTH_LONG).show();
    }
}
