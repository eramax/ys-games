package com.ysgames.app;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.util.Log;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.File;

public class MainActivity extends Activity {
    private static final String TAG = "MainActivity";
    private static final String PUBLIC_HOST = "ys-games.vercel.app";

    private WebView mWebView;
    private GameDownloader downloader;
    /** Pending deep-link path+query to open after portal is ready. */
    private Uri pendingDeepLink;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        requestWindowFeature(Window.FEATURE_NO_TITLE);
        getWindow().setFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN,
                WindowManager.LayoutParams.FLAG_FULLSCREEN);

        downloader = new GameDownloader(this);
        mWebView = new WebView(this);
        WebSettings webSettings = mWebView.getSettings();
        webSettings.setJavaScriptEnabled(true);
        webSettings.setDomStorageEnabled(true);
        webSettings.setAllowFileAccess(true);
        webSettings.setAllowContentAccess(true);
        webSettings.setDatabaseEnabled(true);
        webSettings.setUseWideViewPort(true);
        webSettings.setLoadWithOverviewMode(true);
        webSettings.setMediaPlaybackRequiresUserGesture(false);
        // Relative module imports under file:// need same-origin file access
        try {
            webSettings.setAllowFileAccessFromFileURLs(true);
            webSettings.setAllowUniversalAccessFromFileURLs(true);
        } catch (Throwable ignored) {
            /* API may hide these */
        }
        mWebView.setKeepScreenOn(true);

        mWebView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return handleNav(view, url);
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (request == null || request.getUrl() == null) return false;
                return handleNav(view, request.getUrl().toString());
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                int ver = downloader.getCachedVersion();
                if (ver > 0) {
                    view.evaluateJavascript(
                            "if(window.YSApp){YSApp.setMeta({cachedVersion:" + ver + "});}", null);
                }
            }
        });

        mWebView.addJavascriptInterface(new WebAppBridge(this, mWebView), "AndroidBridge");
        setContentView(mWebView);

        pendingDeepLink = extractDeepLink(getIntent());
        bootstrap();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        Uri link = extractDeepLink(intent);
        if (link != null) {
            if (downloader.isCached()) {
                openDeepLink(link);
            } else {
                pendingDeepLink = link;
                bootstrap();
            }
        }
    }

    /**
     * Map navigation: keep local file:// content; rewrite public HTTPS game URLs to local files
     * so multiplayer shares open inside the app; leave other http(s) to the system browser.
     */
    private boolean handleNav(WebView view, String url) {
        if (url == null) return false;
        if (url.startsWith("file://") || url.startsWith("javascript:") || url.startsWith("about:")) {
            return false;
        }
        Uri uri = Uri.parse(url);
        String scheme = uri.getScheme();
        if ("ysgames".equalsIgnoreCase(scheme)) {
            openDeepLink(uri);
            return true;
        }
        if ("https".equalsIgnoreCase(scheme) || "http".equalsIgnoreCase(scheme)) {
            String host = uri.getHost();
            if (PUBLIC_HOST.equalsIgnoreCase(host)) {
                if (openPublicSiteLocally(uri)) return true;
                // Fall through: load remote page inside WebView for pages we don't bundle
                view.loadUrl(url);
                return true;
            }
            // External sites → system browser
            try {
                startActivity(new Intent(Intent.ACTION_VIEW, uri));
            } catch (Exception e) {
                Log.w(TAG, "cannot open external url", e);
            }
            return true;
        }
        return false;
    }

    private Uri extractDeepLink(Intent intent) {
        if (intent == null) return null;
        String action = intent.getAction();
        if (Intent.ACTION_VIEW.equals(action) && intent.getData() != null) {
            return intent.getData();
        }
        return null;
    }

    public void bootstrap() {
        // Always prefer fresher APK-bundled games over a stale private cache
        downloader.ensureSeededFromAssets();

        if (downloader.isCached()) {
            if (pendingDeepLink != null) {
                Uri link = pendingDeepLink;
                pendingDeepLink = null;
                openDeepLink(link);
            } else {
                loadPortal();
            }
            // Background: pull remote if newer (needs network)
            maybeAutoUpdate();
            return;
        }

        if (GameDownloader.isNetworkAvailable(this)) {
            loadUpdatingPage();
            downloader.download(
                    (percent, message) -> runJs("onGamesUpdateProgress(" + percent + ",'" + escapeJs(message) + "')"),
                    (ok, message) -> {
                        runJs("onGamesUpdateComplete(" + ok + ",'" + escapeJs(message) + "')");
                        if (ok || downloader.isCached()) {
                            runOnUiThread(() -> {
                                if (pendingDeepLink != null) {
                                    Uri link = pendingDeepLink;
                                    pendingDeepLink = null;
                                    openDeepLink(link);
                                } else {
                                    loadPortal();
                                }
                            });
                        } else {
                            runOnUiThread(this::loadOfflinePage);
                        }
                    }
            );
        } else {
            loadOfflinePage();
        }
    }

    private void maybeAutoUpdate() {
        if (!GameDownloader.isNetworkAvailable(this)) return;
        downloader.checkRemoteVersion((needsUpdate, remoteVerStr) -> {
            if (!needsUpdate) return;
            Log.i(TAG, "auto-update available remote=" + remoteVerStr);
            downloader.download(
                    (percent, message) -> { /* silent progress */ },
                    (ok, message) -> {
                        if (ok) {
                            runOnUiThread(() -> {
                                // Refresh portal so games list picks up new games.json
                                // (skip if mid multiplayer deep-link game)
                                String cur = mWebView.getUrl();
                                if (cur != null && cur.contains("scotland-yard")) return;
                                loadPortal();
                            });
                        }
                    }
            );
        });
    }

    public void loadPortal() {
        File index = new File(downloader.getWwwDir(), "index.html");
        if (index.exists()) {
            mWebView.loadUrl("file://" + index.getAbsolutePath() + "?app=true");
        } else {
            loadOfflinePage();
        }
    }

    /**
     * Open a deep link (https://ys-games.vercel.app/... or ysgames://...) against local www files.
     */
    public void openDeepLink(Uri uri) {
        if (uri == null) {
            loadPortal();
            return;
        }
        if (!downloader.isCached()) {
            pendingDeepLink = uri;
            bootstrap();
            return;
        }

        String rel = resolveLocalRelativePath(uri);
        if (rel == null) {
            loadPortal();
            return;
        }

        File target = new File(downloader.getWwwDir(), rel);
        if (!target.isFile()) {
            Log.w(TAG, "deep link target missing: " + target);
            loadPortal();
            return;
        }

        StringBuilder q = new StringBuilder("app=true");
        String encoded = uri.getEncodedQuery();
        if (encoded != null && !encoded.isEmpty()) {
            q.append('&').append(encoded);
        }
        String url = "file://" + target.getAbsolutePath() + "?" + q;
        Log.i(TAG, "openDeepLink → " + url);
        mWebView.loadUrl(url);
    }

    private boolean openPublicSiteLocally(Uri uri) {
        String rel = resolveLocalRelativePath(uri);
        if (rel == null) return false;
        File target = new File(downloader.getWwwDir(), rel);
        if (!target.isFile()) return false;
        StringBuilder q = new StringBuilder("app=true");
        String encoded = uri.getEncodedQuery();
        if (encoded != null && !encoded.isEmpty()) {
            q.append('&').append(encoded);
        }
        mWebView.loadUrl("file://" + target.getAbsolutePath() + "?" + q);
        return true;
    }

    /**
     * Map deep-link URI → relative path under www/.
     * https://ys-games.vercel.app/games/scotland-yard.html?...
     * ysgames://play/scotland-yard?host=...
     * ysgames://join?host=...
     */
    static String resolveLocalRelativePath(Uri uri) {
        if (uri == null) return null;
        String scheme = uri.getScheme();
        if ("ysgames".equalsIgnoreCase(scheme)) {
            String host = uri.getHost(); // play | join | open
            String path = uri.getPath(); // /scotland-yard or /games/foo.html
            if ("join".equalsIgnoreCase(host) || path == null || path.isEmpty() || "/".equals(path)) {
                return "games/scotland-yard.html";
            }
            String p = path.startsWith("/") ? path.substring(1) : path;
            if (p.isEmpty()) return "games/scotland-yard.html";
            if (!p.contains(".")) p = p + ".html";
            if (!p.startsWith("games/")) p = "games/" + p;
            return p;
        }

        String path = uri.getPath();
        if (path == null || path.isEmpty() || "/".equals(path)) {
            return "index.html";
        }
        String rel = path.startsWith("/") ? path.substring(1) : path;
        // strip trailing slash
        if (rel.endsWith("/")) rel = rel.substring(0, rel.length() - 1);
        if (rel.isEmpty()) return "index.html";
        return rel;
    }

    private void loadOfflinePage() {
        mWebView.loadUrl("file:///android_asset/www/apk-shell/offline.html");
    }

    private void loadUpdatingPage() {
        mWebView.loadUrl("file:///android_asset/www/apk-shell/loading.html");
    }

    private void runJs(String js) {
        runOnUiThread(() -> mWebView.evaluateJavascript(js, null));
    }

    private static String escapeJs(String s) {
        if (s == null) return "";
        return s.replace("\\", "\\\\").replace("'", "\\'").replace("\n", " ");
    }

    @Override
    public void onBackPressed() {
        if (mWebView.canGoBack()) {
            mWebView.goBack();
        } else {
            super.onBackPressed();
        }
    }
}
