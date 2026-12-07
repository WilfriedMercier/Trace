package fr.trace.app;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import androidx.annotation.NonNull;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "Connectivity")
public class ConnectivityPlugin extends Plugin {
    private ConnectivityManager manager;
    private boolean callbackRegistered;
    private final ConnectivityManager.NetworkCallback callback = new ConnectivityManager.NetworkCallback() {
        @Override
        public void onAvailable(@NonNull Network network) {
            publishStatus(null);
        }

        @Override
        public void onCapabilitiesChanged(@NonNull Network network, @NonNull NetworkCapabilities capabilities) {
            publishStatus(null);
        }

        @Override
        public void onLost(@NonNull Network network) {
            publishStatus(network);
        }
    };

    @Override
    public void load() {
        manager = (ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
        if (manager == null) {
            Log.e("TraceConnectivity", "Connectivity service is unavailable");
            return;
        }
        try {
            manager.registerDefaultNetworkCallback(callback, new Handler(Looper.getMainLooper()));
            callbackRegistered = true;
        } catch (RuntimeException error) {
            Log.e("TraceConnectivity", "Unable to monitor connectivity", error);
        }
    }

    private boolean isOnline(Network lostNetwork) {
        if (manager == null) throw new IllegalStateException("Connectivity service is unavailable");
        Network network = manager.getActiveNetwork();
        if (network == null || network.equals(lostNetwork)) return false;
        NetworkCapabilities capabilities = manager.getNetworkCapabilities(network);
        return capabilities != null
            && capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            && capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED);
    }

    private JSObject status(boolean online) {
        JSObject result = new JSObject();
        result.put("online", online);
        return result;
    }

    private void publishStatus(Network lostNetwork) {
        try {
            getBridge().triggerWindowJSEvent("trace-network-status", status(isOnline(lostNetwork)).toString());
        } catch (SecurityException | IllegalStateException error) {
            Log.e("TraceConnectivity", "Unable to read connectivity", error);
            getBridge().triggerWindowJSEvent("trace-network-status", status(false).toString());
        }
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        try {
            call.resolve(status(isOnline(null)));
        } catch (SecurityException | IllegalStateException error) {
            call.reject("Unable to read connectivity", error);
        }
    }

    @Override
    protected void handleOnDestroy() {
        if (callbackRegistered) manager.unregisterNetworkCallback(callback);
    }
}
