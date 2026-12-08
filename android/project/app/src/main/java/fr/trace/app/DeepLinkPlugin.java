package fr.trace.app;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

// Hands the magic link that launched the app to the web layer.
@CapacitorPlugin(name = "DeepLink")
public class DeepLinkPlugin extends Plugin {
    static String pendingUrl;

    @PluginMethod
    public void getPending(PluginCall call) {
        JSObject result = new JSObject();
        result.put("url", pendingUrl);
        pendingUrl = null;
        call.resolve(result);
    }
}
