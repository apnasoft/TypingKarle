package com.typingkarle.app;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.Dialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Message;
import android.util.Log;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.JsResult;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import java.io.IOException;
import java.io.InputStream;
import java.util.Locale;

/**
 * TypingKarle Android app.
 *
 * The web app (the same Vite build that ships to https://typingkarle.vercel.app) is bundled in
 * assets/www/ and served to the WebView from the real production origin via shouldInterceptRequest.
 * Bundled files load instantly and offline; anything missing from the APK (API calls, Supabase,
 * Google sign-in, billing) simply falls through to the network as usual. Keeping the real origin
 * also means Supabase redirect URLs, localStorage sessions and OAuth callbacks work unchanged.
 *
 * Google sign-in opens a popup window; the WebView turns that into a full-screen dialog WebView
 * that shares the same asset loader, so the oauth-callback.html page posts the code back to the
 * opener exactly as it does in a desktop browser. External links open in the system browser.
 */
public class MainActivity extends Activity {

    private static final String TAG = "TypingKarle";
    private static final String APP_HOST = "typingkarle.vercel.app";
    private static final String START_URL = "https://typingkarle.vercel.app/index.html";
    private static final String ASSET_ROOT = "www";
    private static final int BG_COLOR = 0xFFF8F9FA;

    private WebView webView;
    private FrameLayout root;
    private Dialog popupDialog;
    private WebView popupWebView;

    // ------------------------------------------------------------------
    // Lifecycle
    // ------------------------------------------------------------------

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        WebView.setWebContentsDebuggingEnabled(true);

        root = new FrameLayout(this);
        root.setBackgroundColor(BG_COLOR);
        setContentView(root);

        setupEdgeToEdge();

        webView = new WebView(this);
        configureWebView(webView, false);
        webView.setBackgroundColor(BG_COLOR);
        root.addView(webView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        webView.loadUrl(START_URL);
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) {
            webView.resumeTimers();
            webView.onResume();
        }
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (webView != null) {
            webView.onPause();
            webView.pauseTimers();
        }
    }

    @Override
    protected void onDestroy() {
        closePopup();
        if (webView != null) {
            ViewGroup parent = (ViewGroup) webView.getParent();
            if (parent != null) parent.removeView(webView);
            webView.stopLoading();
            webView.loadUrl("about:blank");
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }

    @Override
    public void onBackPressed() {
        if (popupDialog != null && popupDialog.isShowing()) {
            closePopup();
            return;
        }
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
            return;
        }
        super.onBackPressed();
    }

    // ------------------------------------------------------------------
    // Window insets (edge-to-edge on Android 11+, classic fit below)
    // ------------------------------------------------------------------

    private void applyInsetsPadding(View v) {
        if (Build.VERSION.SDK_INT >= 30) {
            v.setOnApplyWindowInsetsListener((view, insets) -> {
                Insets i = insets.getInsets(WindowInsets.Type.systemBars()
                        | WindowInsets.Type.displayCutout()
                        | WindowInsets.Type.ime());
                view.setPadding(i.left, i.top, i.right, i.bottom);
                return insets;
            });
        }
    }

    @SuppressWarnings("deprecation")
    private static void lightSystemBars(Window window) {
        if (Build.VERSION.SDK_INT >= 30) {
            window.setDecorFitsSystemWindows(false);
            WindowInsetsController controller = window.getInsetsController();
            if (controller != null) {
                int light = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                        | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                controller.setSystemBarsAppearance(light, light);
            }
        } else {
            // Below Android 11 the decor already fits system bars and adjustResize handles the IME.
            int flags = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
            if (Build.VERSION.SDK_INT >= 26) flags |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            window.getDecorView().setSystemUiVisibility(flags);
        }
    }

    private void setupEdgeToEdge() {
        lightSystemBars(getWindow());
        applyInsetsPadding(root);
    }

    // ------------------------------------------------------------------
    // WebView configuration
    // ------------------------------------------------------------------

    @SuppressLint("SetJavaScriptEnabled")
    private void configureWebView(WebView wv, boolean popup) {
        WebSettings s = wv.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setJavaScriptCanOpenWindowsAutomatically(true);
        s.setSupportMultipleWindows(true);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setTextZoom(100);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        if (Build.VERSION.SDK_INT >= 26) s.setSafeBrowsingEnabled(true);

        // Google rejects embedded WebViews that advertise "; wv" in their User-Agent.
        String ua = s.getUserAgentString();
        if (ua != null && ua.contains("; wv")) {
            s.setUserAgentString(ua.replace("; wv", ""));
        }

        wv.setBackgroundColor(BG_COLOR);
        wv.setOverScrollMode(View.OVER_SCROLL_NEVER);
        wv.setWebViewClient(new AppWebViewClient(popup));
        wv.setWebChromeClient(new AppChromeClient(popup));
        wv.setDownloadListener((url, userAgent, contentDisposition, mimetype, contentLength) -> {
            try {
                openExternally(Uri.parse(url));
            } catch (Exception ignored) {
            }
        });
    }

    // ------------------------------------------------------------------
    // Bundled asset server
    // ------------------------------------------------------------------

    private boolean isAppHost(String host) {
        return host != null && APP_HOST.equalsIgnoreCase(host);
    }

    private static boolean isOAuthHost(String host) {
        if (host == null) return false;
        String h = host.toLowerCase(Locale.ROOT);
        if (APP_HOST.equals(h)) return true;
        return h.equals("supabase.co") || h.endsWith(".supabase.co")
                || h.equals("google.com") || h.endsWith(".google.com")
                || h.equals("google.co.in") || h.endsWith(".google.co.in")
                || h.equals("googleusercontent.com") || h.endsWith(".googleusercontent.com")
                || h.equals("gstatic.com") || h.endsWith(".gstatic.com")
                || h.equals("youtube.com") || h.endsWith(".youtube.com")
                || h.equals("googleapis.com") || h.endsWith(".googleapis.com");
    }

    /**
     * Serves a file from assets/www when the URL belongs to the production origin and the file is
     * bundled. Returns null for anything else so the WebView loads it from the network instead.
     */
    private WebResourceResponse serveAsset(Uri uri) {
        if (uri == null || !isAppHost(uri.getHost())) return null;
        String path = uri.getPath();
        if (path == null) return null;
        while (path.startsWith("/")) path = path.substring(1);
        if (path.isEmpty()) path = "index.html";
        if (path.contains("..") || path.contains("\\")) return null;

        String assetName = null;
        InputStream in = openAsset(ASSET_ROOT + "/" + path);
        if (in != null) {
            assetName = path;
        } else {
            // Extension-less SPA routes fall back to index.html; API paths keep going to the server.
            int slash = path.lastIndexOf('/');
            String last = slash >= 0 ? path.substring(slash + 1) : path;
            if (!last.contains(".")) {
                in = openAsset(ASSET_ROOT + "/index.html");
                if (in != null) assetName = "index.html";
            }
        }
        if (in == null) return null;

        String mime = guessMime(assetName);
        String encoding = isTextMime(mime) ? "utf-8" : null;
        return new WebResourceResponse(mime, encoding, in);
    }

    private InputStream openAsset(String name) {
        try {
            return getAssets().open(name);
        } catch (IOException e) {
            return null;
        }
    }

    private static boolean isTextMime(String mime) {
        return mime.startsWith("text/")
                || mime.equals("application/json")
                || mime.equals("application/manifest+json")
                || mime.equals("application/xml")
                || mime.equals("image/svg+xml");
    }

    private static String guessMime(String name) {
        String n = name.toLowerCase(Locale.ROOT);
        if (n.endsWith(".html") || n.endsWith(".htm")) return "text/html";
        if (n.endsWith(".css")) return "text/css";
        if (n.endsWith(".js") || n.endsWith(".mjs")) return "text/javascript";
        if (n.endsWith(".json")) return "application/json";
        if (n.endsWith(".webmanifest")) return "application/manifest+json";
        if (n.endsWith(".svg")) return "image/svg+xml";
        if (n.endsWith(".png")) return "image/png";
        if (n.endsWith(".jpg") || n.endsWith(".jpeg")) return "image/jpeg";
        if (n.endsWith(".webp")) return "image/webp";
        if (n.endsWith(".gif")) return "image/gif";
        if (n.endsWith(".ico")) return "image/x-icon";
        if (n.endsWith(".woff")) return "font/woff";
        if (n.endsWith(".woff2")) return "font/woff2";
        if (n.endsWith(".ttf") || n.endsWith(".ttc")) return "font/ttf";
        if (n.endsWith(".otf")) return "font/otf";
        if (n.endsWith(".eot")) return "application/vnd.ms-fontobject";
        if (n.endsWith(".mp3")) return "audio/mpeg";
        if (n.endsWith(".m4a") || n.endsWith(".aac")) return "audio/mp4";
        if (n.endsWith(".wav")) return "audio/wav";
        if (n.endsWith(".ogg") || n.endsWith(".oga")) return "audio/ogg";
        if (n.endsWith(".wasm")) return "application/wasm";
        if (n.endsWith(".xml")) return "application/xml";
        if (n.endsWith(".txt") || n.endsWith(".md")) return "text/plain";
        return "application/octet-stream";
    }

    // ------------------------------------------------------------------
    // Navigation helpers
    // ------------------------------------------------------------------

    /**
     * Returns true when the WebView should NOT load the URL itself.
     */
    private boolean handleNavigation(Uri uri, boolean popup) {
        if (uri == null) return false;
        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
        String host = uri.getHost();
        if (scheme.equals("http") || scheme.equals("https")) {
            if (isAppHost(host)) return false; // served from bundled assets
            if (popup && isOAuthHost(host)) return false; // keep the sign-in chain inside the popup
            openExternally(uri);
            if (popup) closePopup();
            return true;
        }
        if (scheme.equals("about") || scheme.equals("javascript")
                || scheme.equals("data") || scheme.equals("blob")) {
            return false;
        }
        if (scheme.equals("intent")) {
            try {
                startActivity(Intent.parseUri(uri.toString(), Intent.URI_INTENT_SCHEME));
            } catch (Exception e) {
                Toast.makeText(this, "No app can open this link", Toast.LENGTH_SHORT).show();
            }
            return true;
        }
        openExternally(uri);
        return true;
    }

    private void openExternally(Uri uri) {
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, uri);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(intent);
        } catch (ActivityNotFoundException e) {
            Toast.makeText(this, "No app can open this link", Toast.LENGTH_SHORT).show();
        } catch (Exception e) {
            Log.w(TAG, "Could not open " + uri, e);
        }
    }

    private void cancelGoogleSignIn() {
        if (webView != null) {
            webView.evaluateJavascript(
                    "(function(){try{if(window.__twGoogleCancel)window.__twGoogleCancel();}catch(e){}})()",
                    null);
        }
    }

    private void closePopup() {
        Dialog d = popupDialog;
        if (d != null && d.isShowing()) {
            d.dismiss();
            return;
        }
        popupDialog = null;
        WebView child = popupWebView;
        popupWebView = null;
        if (child != null) {
            try {
                child.stopLoading();
                child.loadUrl("about:blank");
                child.destroy();
            } catch (Exception ignored) {
            }
        }
    }

    // ------------------------------------------------------------------
    // WebViewClient
    // ------------------------------------------------------------------

    private class AppWebViewClient extends WebViewClient {
        private final boolean popup;

        AppWebViewClient(boolean popup) {
            this.popup = popup;
        }

        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            if (uri != null && isAppHost(uri.getHost())) return serveAsset(uri);
            return null;
        }

        @SuppressWarnings("deprecation")
        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, String url) {
            Uri uri = Uri.parse(url);
            if (isAppHost(uri.getHost())) return serveAsset(uri);
            return null;
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            return handleNavigation(request.getUrl(), popup);
        }

        @SuppressWarnings("deprecation")
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, String url) {
            return handleNavigation(Uri.parse(url), popup);
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            super.onPageFinished(view, url);
            if (!popup) Log.d(TAG, "Page finished: " + url);
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            super.onReceivedError(view, request, error);
            if (request.isForMainFrame()) {
                Log.w(TAG, "Load error " + error.getErrorCode() + " for " + request.getUrl());
            }
        }
    }

    // ------------------------------------------------------------------
    // WebChromeClient (popups for Google sign-in, JS dialogs)
    // ------------------------------------------------------------------

    private class AppChromeClient extends WebChromeClient {
        private final boolean popup;

        AppChromeClient(boolean popup) {
            this.popup = popup;
        }

        @Override
        public boolean onCreateWindow(WebView view, boolean isDialog, boolean isUserGesture, Message resultMsg) {
            if (popup) return false; // no nested popups inside the sign-in window

            if (popupDialog != null) closePopup();

            WebView child = new WebView(MainActivity.this);
            configureWebView(child, true);
            child.setBackgroundColor(Color.WHITE);
            popupWebView = child;

            final Dialog dialog = new Dialog(MainActivity.this, android.R.style.Theme_Material_Light_NoActionBar);
            FrameLayout wrap = new FrameLayout(MainActivity.this);
            wrap.setBackgroundColor(BG_COLOR);
            wrap.addView(child, new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
            applyInsetsPadding(wrap);
            dialog.setContentView(wrap);
            dialog.setCancelable(true);
            dialog.setCanceledOnTouchOutside(false);
            dialog.setOnShowListener(d -> {
                Window dw = dialog.getWindow();
                if (dw != null) {
                    lightSystemBars(dw);
                    dw.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
                }
            });
            dialog.setOnDismissListener(d -> {
                boolean wasCurrent = popupWebView == child;
                if (wasCurrent) {
                    popupWebView = null;
                    popupDialog = null;
                }
                try {
                    child.stopLoading();
                    child.loadUrl("about:blank");
                    child.destroy();
                } catch (Exception ignored) {
                }
                if (wasCurrent) cancelGoogleSignIn();
            });
            popupDialog = dialog;

            WebView.WebViewTransport transport = (WebView.WebViewTransport) resultMsg.obj;
            transport.setWebView(child);
            resultMsg.sendToTarget();

            dialog.show();
            return true;
        }

        @Override
        public void onCloseWindow(WebView window) {
            if (window == popupWebView) {
                closePopup();
            } else {
                super.onCloseWindow(window);
            }
        }

        @Override
        public boolean onJsAlert(WebView view, String url, String message, final JsResult result) {
            if (isFinishing()) {
                result.cancel();
                return true;
            }
            new AlertDialog.Builder(MainActivity.this)
                    .setMessage(message)
                    .setPositiveButton(android.R.string.ok, (d, w) -> result.confirm())
                    .setOnCancelListener(d -> result.cancel())
                    .show();
            return true;
        }

        @Override
        public boolean onJsConfirm(WebView view, String url, String message, final JsResult result) {
            if (isFinishing()) {
                result.cancel();
                return true;
            }
            new AlertDialog.Builder(MainActivity.this)
                    .setMessage(message)
                    .setPositiveButton(android.R.string.ok, (d, w) -> result.confirm())
                    .setNegativeButton(android.R.string.cancel, (d, w) -> result.cancel())
                    .setOnCancelListener(d -> result.cancel())
                    .show();
            return true;
        }
    }
}
