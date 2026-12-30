package local.together.flight;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebMessageCompat;
import androidx.webkit.WebViewAssetLoader;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

public final class MainActivity extends Activity {
    private static final String ASSET_ORIGIN = "https://appassets.androidplatform.net";
    private static final String START_URL = ASSET_ORIGIN + "/assets/www/index.html";
    private static final int REQUEST_PICK_FILE = 41;
    private static final int REQUEST_CREATE_BACKUP = 42;
    private static final int MAX_BACKUP_BYTES = 512 * 1024;
    private static final String FILE_BRIDGE_ORIGIN = "https://appassets.androidplatform.net";

    private WebView webView;
    private ValueCallback<Uri[]> pendingFileChooser;
    private String pendingBackupJson;
    private boolean backHandling;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        configureEdgeToEdge();

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.rgb(246, 244, 237));
        webView = new WebView(this);
        webView.setBackgroundColor(Color.rgb(246, 244, 237));
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
        root.addView(webView, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT));
        setContentView(root);
        applySafeInsets(root);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setAllowUniversalAccessFromFileURLs(false);
        settings.setAllowContentAccess(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setSupportMultipleWindows(false);
        settings.setMediaPlaybackRequiresUserGesture(true);

        WebViewAssetLoader assetLoader = new WebViewAssetLoader.Builder()
                .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this))
                .build();
        installOriginLimitedBridge();
        webView.setWebViewClient(new LocalOnlyWebViewClient(assetLoader));
        webView.setWebChromeClient(new LocalFileChooser());
        webView.setDownloadListener((url, userAgent, contentDisposition, mimeType, contentLength) -> {
            // Page backups use the app's explicit create-document bridge. Never hand a page URL
            // to another app or browser as a fallback download path.
        });

        if (savedInstanceState != null && webView.restoreState(savedInstanceState) != null) {
            // WebView state and DOM storage are both retained when Android recreates the Activity.
        } else {
            webView.loadUrl(START_URL);
        }
    }

    private void configureEdgeToEdge() {
        Window window = getWindow();
        window.setStatusBarColor(Color.TRANSPARENT);
        window.setNavigationBarColor(Color.rgb(246, 244, 237));
        window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        if (android.os.Build.VERSION.SDK_INT >= 29) {
            window.setStatusBarContrastEnforced(false);
            window.setNavigationBarContrastEnforced(false);
        }
        if (android.os.Build.VERSION.SDK_INT >= 30) {
            window.setDecorFitsSystemWindows(false);
        } else {
            window.getDecorView().setSystemUiVisibility(
                    View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                            | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                            | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
        }
    }

    private void applySafeInsets(View root) {
        root.setOnApplyWindowInsetsListener((view, windowInsets) -> {
            if (android.os.Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets system = windowInsets.getInsets(
                        WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                android.graphics.Insets ime = windowInsets.getInsets(WindowInsets.Type.ime());
                root.setPadding(
                        Math.max(system.left, ime.left),
                        Math.max(system.top, ime.top),
                        Math.max(system.right, ime.right),
                        Math.max(system.bottom, ime.bottom));
            } else {
                root.setPadding(
                        windowInsets.getSystemWindowInsetLeft(),
                        windowInsets.getSystemWindowInsetTop(),
                        windowInsets.getSystemWindowInsetRight(),
                        windowInsets.getSystemWindowInsetBottom());
            }
            return WindowInsets.CONSUMED;
        });
        root.requestApplyInsets();
    }

    private void installOriginLimitedBridge() {
        Set<String> allowedOrigins = java.util.Collections.singleton(FILE_BRIDGE_ORIGIN);
        boolean listenerSupported = WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER);
        boolean documentStartSupported = WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT);
        if (!listenerSupported || !documentStartSupported) {
            return;
        }

        WebViewCompat.addWebMessageListener(webView, "FlightAndroidHost", allowedOrigins,
                (view, message, sourceOrigin, isMainFrame, replyProxy) -> {
                    if (!isMainFrame || !isTrustedOrigin(sourceOrigin)) return;
                    handleBridgeMessage(message, replyProxy);
                });
        WebViewCompat.addDocumentStartJavaScript(webView,
                "(function(){"
                        + "if(location.origin!==" + JSONObject.quote(ASSET_ORIGIN) + ")return;"
                        + "const host=window.FlightAndroidHost;"
                        + "if(!host)return;"
                        + "Object.defineProperty(window,'FlightAndroid',{configurable:false,enumerable:false,writable:false,value:Object.freeze({"
                        + "exportBackup:function(filename,json){"
                        + "try{host.postMessage(JSON.stringify({type:'exportBackup',filename:String(filename||''),json:String(json||'')}));}"
                        + "catch(e){window.dispatchEvent(new CustomEvent('flight-backup-result',{detail:{ok:false,error:'bridge-unavailable'}}));}"
                        + "}"
                        + "})});"
                        + "})();",
                allowedOrigins);
    }

    private static boolean isTrustedOrigin(Uri origin) {
        return origin != null
                && "https".equalsIgnoreCase(origin.getScheme())
                && "appassets.androidplatform.net".equalsIgnoreCase(origin.getHost())
                && origin.getPort() == -1
                && origin.getUserInfo() == null;
    }

    private void handleBridgeMessage(WebMessageCompat message, JavaScriptReplyProxy replyProxy) {
        if (message == null || message.getData() == null) return;
        try {
            JSONObject request = new JSONObject(message.getData());
            if (!"exportBackup".equals(request.optString("type"))) return;
            beginBackupExport(request.optString("filename"), request.optString("json"));
        } catch (JSONException exception) {
            dispatchBackupResult(false, false, "invalid-request");
        }
    }

    private void beginBackupExport(String requestedFilename, String json) {
        if (pendingBackupJson != null) {
            dispatchBackupResult(false, false, "busy");
            return;
        }
        if (json == null) {
            dispatchBackupResult(false, false, "invalid-json");
            return;
        }
        byte[] payload = json.getBytes(StandardCharsets.UTF_8);
        if (payload.length > MAX_BACKUP_BYTES) {
            dispatchBackupResult(false, false, "too-large");
            return;
        }
        try {
            new JSONObject(json);
        } catch (JSONException exception) {
            dispatchBackupResult(false, false, "invalid-json");
            return;
        }

        String filename = safeBackupFilename(requestedFilename);
        pendingBackupJson = json;
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("application/json");
        intent.putExtra(Intent.EXTRA_TITLE, filename);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        try {
            startActivityForResult(intent, REQUEST_CREATE_BACKUP);
        } catch (ActivityNotFoundException | SecurityException exception) {
            pendingBackupJson = null;
            dispatchBackupResult(false, false, "picker-unavailable");
        }
    }

    private static String safeBackupFilename(String requestedFilename) {
        String candidate = requestedFilename == null ? "" : requestedFilename.replace('\\', '/');
        int slash = candidate.lastIndexOf('/');
        if (slash >= 0) candidate = candidate.substring(slash + 1);
        StringBuilder clean = new StringBuilder();
        for (int i = 0; i < candidate.length() && clean.length() < 120; i++) {
            char value = candidate.charAt(i);
            if (!Character.isISOControl(value)) clean.append(value);
        }
        String filename = clean.toString().trim();
        if (filename.isEmpty() || ".json".equalsIgnoreCase(filename)) {
            filename = "一起飞行备份";
        }
        if (!filename.toLowerCase(java.util.Locale.ROOT).endsWith(".json")) filename += ".json";
        return filename;
    }

    private void dispatchBackupResult(boolean ok, boolean cancelled, String error) {
        if (webView == null) return;
        Uri current = Uri.parse(webView.getUrl() == null ? "" : webView.getUrl());
        if (!isTrustedOrigin(current)) return;
        JSONObject detail = new JSONObject();
        try {
            detail.put("ok", ok);
            if (cancelled) detail.put("cancelled", true);
            if (error != null) detail.put("error", error);
        } catch (JSONException ignored) {
            return;
        }
        String script = "window.dispatchEvent(new CustomEvent('flight-backup-result',{detail:"
                + detail + "}));";
        runOnUiThread(() -> {
            if (webView != null) webView.evaluateJavascript(script, null);
        });
    }

    private final class LocalFileChooser extends WebChromeClient {
        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> filePathCallback,
                                         FileChooserParams fileChooserParams) {
            if (pendingFileChooser != null) {
                filePathCallback.onReceiveValue(null);
                return true;
            }
            pendingFileChooser = filePathCallback;
            Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.setType("*/*");
            intent.putExtra(Intent.EXTRA_MIME_TYPES, acceptedMimeTypes(fileChooserParams));
            intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE,
                    fileChooserParams != null && fileChooserParams.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            try {
                startActivityForResult(intent, REQUEST_PICK_FILE);
                return true;
            } catch (ActivityNotFoundException | SecurityException exception) {
                finishPendingFileChooser(null);
                return false;
            }
        }
    }

    private static String[] acceptedMimeTypes(WebChromeClient.FileChooserParams params) {
        LinkedHashSet<String> types = new LinkedHashSet<>();
        if (params != null) {
            String[] requested = params.getAcceptTypes();
            if (requested != null) {
                for (String value : requested) {
                    if (value == null) continue;
                    for (String item : value.split(",")) {
                        String type = normalizeMimeType(item.trim());
                        if (type != null) types.add(type);
                    }
                }
            }
        }
        if (types.isEmpty()) {
            types.add("image/*");
            types.add("application/json");
        }
        return types.toArray(new String[0]);
    }

    private static String normalizeMimeType(String value) {
        String candidate = value.toLowerCase(java.util.Locale.ROOT);
        if (candidate.startsWith("image/")) return candidate;
        if (candidate.equals("application/json") || candidate.equals("text/json")
                || candidate.equals(".json") || candidate.endsWith(".json")) {
            return "application/json";
        }
        if (candidate.equals("*/*")) return candidate;
        return null;
    }

    private void finishPendingFileChooser(Uri[] result) {
        ValueCallback<Uri[]> callback = pendingFileChooser;
        pendingFileChooser = null;
        if (callback != null) callback.onReceiveValue(result);
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQUEST_PICK_FILE) {
            finishPendingFileChooser(extractSelectedUris(resultCode, data));
            return;
        }
        if (requestCode == REQUEST_CREATE_BACKUP) {
            finishBackupExport(resultCode, data);
        }
    }

    private static Uri[] extractSelectedUris(int resultCode, Intent data) {
        if (resultCode != RESULT_OK || data == null) return null;
        List<Uri> selected = new ArrayList<>();
        if (data.getClipData() != null) {
            for (int i = 0; i < data.getClipData().getItemCount(); i++) {
                Uri uri = data.getClipData().getItemAt(i).getUri();
                if (uri != null) selected.add(uri);
            }
        } else if (data.getData() != null) {
            selected.add(data.getData());
        }
        return selected.isEmpty() ? null : selected.toArray(new Uri[0]);
    }

    private void finishBackupExport(int resultCode, Intent data) {
        String json = pendingBackupJson;
        pendingBackupJson = null;
        if (json == null) return;
        Uri destination = resultCode == RESULT_OK && data != null ? data.getData() : null;
        if (destination == null) {
            dispatchBackupResult(false, true, null);
            return;
        }
        try (OutputStream output = getContentResolver().openOutputStream(destination, "w")) {
            if (output == null) throw new IOException("Document provider did not open the destination");
            output.write(json.getBytes(StandardCharsets.UTF_8));
            output.flush();
            dispatchBackupResult(true, false, null);
        } catch (IOException | SecurityException exception) {
            dispatchBackupResult(false, false, "write-failed");
        }
    }

    @Override
    public void onBackPressed() {
        if (backHandling || webView == null) return;
        backHandling = true;
        webView.evaluateJavascript(
                "(function(){var d=document.querySelector('dialog[open]');if(!d)return false;"
                        + "d.dispatchEvent(new Event('cancel',{cancelable:true}));"
                        + "if(d.open)d.close();return true;})()",
                result -> {
                    boolean closedDialog = "true".equals(result);
                    if (!closedDialog) {
                        if (webView != null && webView.canGoBack()) webView.goBack();
                        else finish();
                    }
                    backHandling = false;
                });
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        if (webView != null) webView.saveState(outState);
        super.onSaveInstanceState(outState);
    }

    @Override
    protected void onDestroy() {
        if (pendingFileChooser != null) finishPendingFileChooser(null);
        if (webView != null) {
            webView.stopLoading();
            webView.setWebChromeClient(null);
            webView.setWebViewClient(null);
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }

    private static final class LocalOnlyWebViewClient extends WebViewClient {
        private final WebViewAssetLoader assetLoader;

        LocalOnlyWebViewClient(WebViewAssetLoader assetLoader) {
            this.assetLoader = assetLoader;
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            return !isTrustedOrigin(request.getUrl());
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, String url) {
            return !isTrustedOrigin(Uri.parse(url));
        }

        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            return intercept(request.getUrl());
        }

        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, String url) {
            return intercept(Uri.parse(url));
        }

        private WebResourceResponse intercept(Uri uri) {
            String scheme = uri.getScheme();
            if (scheme != null && (scheme.equalsIgnoreCase("blob")
                    || scheme.equalsIgnoreCase("data")
                    || scheme.equalsIgnoreCase("about"))) {
                return null;
            }
            if (!isTrustedOrigin(uri)) return blockedResponse();
            WebResourceResponse response = assetLoader.shouldInterceptRequest(uri);
            return response == null ? blockedResponse() : response;
        }

        private static WebResourceResponse blockedResponse() {
            WebResourceResponse response = new WebResourceResponse(
                    "text/plain", "UTF-8", 403, "Blocked", null,
                    new java.io.ByteArrayInputStream(new byte[0]));
            response.setResponseHeaders(java.util.Collections.singletonMap("Cache-Control", "no-store"));
            return response;
        }
    }
}
