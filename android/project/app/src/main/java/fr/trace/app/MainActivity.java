package fr.trace.app;

import android.content.Intent;
import android.os.Bundle;
import android.view.View;
import androidx.activity.EdgeToEdge;
import androidx.activity.OnBackPressedCallback;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.JSObject;

public class MainActivity extends BridgeActivity {
    private boolean keyboardVisible;
    private boolean resumed;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(OfflineMapsPlugin.class);
        registerPlugin(ConnectivityPlugin.class);
        registerPlugin(DeepLinkPlugin.class);
        registerPlugin(FileExportPlugin.class);
        super.onCreate(savedInstanceState);
        rememberLink(getIntent());
        OnBackPressedCallback backCallback = new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (bridge != null) {
                    bridge.triggerWindowJSEvent("trace-android-back");
                }
            }
        };
        getOnBackPressedDispatcher().addCallback(this, backCallback);
        EdgeToEdge.enable(this);
        View decor = getWindow().getDecorView();
        decor.getViewTreeObserver().addOnGlobalLayoutListener(() -> {
            WindowInsetsCompat insets = ViewCompat.getRootWindowInsets(decor);
            if (insets == null) return;
            boolean visible = insets.isVisible(WindowInsetsCompat.Type.ime());
            if (keyboardVisible && !visible && resumed && hasWindowFocus() && bridge != null) {
                bridge.triggerWindowJSEvent("trace-keyboard-hidden");
            }
            keyboardVisible = visible;
        });
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        String url = rememberLink(intent);
        if (url != null && bridge != null) {
            JSObject data = new JSObject();
            data.put("url", url);
            bridge.triggerWindowJSEvent("trace-deep-link", data.toString());
            DeepLinkPlugin.pendingUrl = null;
        }
    }

    private String rememberLink(Intent intent) {
        if (intent == null || !Intent.ACTION_VIEW.equals(intent.getAction()) || intent.getData() == null) {
            return null;
        }
        DeepLinkPlugin.pendingUrl = intent.getData().toString();
        return DeepLinkPlugin.pendingUrl;
    }

    @Override
    public void onPause() {
        resumed = false;
        if (bridge != null) {
            bridge.triggerWindowJSEvent("trace-app-pause");
        }
        super.onPause();
    }

    @Override
    public void onResume() {
        super.onResume();
        resumed = true;
        if (bridge != null) {
            bridge.triggerWindowJSEvent("trace-app-resume");
        }
    }
}
