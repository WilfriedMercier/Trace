package fr.trace.app;

import android.os.StatFs;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "OfflineMaps")
public class OfflineMapsPlugin extends Plugin {
    @PluginMethod
    public void getAvailableStorage(PluginCall call) {
        try {
            StatFs storage = new StatFs(getContext().getFilesDir().getAbsolutePath());
            JSObject result = new JSObject();
            result.put("availableBytes", storage.getAvailableBytes());
            call.resolve(result);
        } catch (IllegalArgumentException | SecurityException error) {
            call.reject("Impossible de vérifier l’espace disponible.", error);
        }
    }
}
