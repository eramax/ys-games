package com.ysgames.app;

import android.content.Context;
import android.content.res.AssetManager;
import android.net.ConnectivityManager;
import android.net.NetworkCapabilities;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

public class GameDownloader {
    private static final String TAG = "GameDownloader";
    public static final String REMOTE_BASE = "https://ys-games.vercel.app/";
    public static final String REMOTE_VERSION_URL = REMOTE_BASE + "version.json";

    public interface ProgressListener {
        void onProgress(int percent, String message);
    }

    public interface CompleteListener {
        void onComplete(boolean success, String message);
    }

    private final Context context;

    public GameDownloader(Context context) {
        this.context = context.getApplicationContext();
    }

    public File getWwwDir() {
        return new File(context.getFilesDir(), "www");
    }

    public boolean isCached() {
        return new File(getWwwDir(), "index.html").exists()
                && new File(getWwwDir(), "games.json").exists();
    }

    public int getCachedVersion() {
        return context.getSharedPreferences("ys_games", Context.MODE_PRIVATE)
                .getInt("cached_version", 0);
    }

    private void setCachedVersion(int version) {
        context.getSharedPreferences("ys_games", Context.MODE_PRIVATE)
                .edit().putInt("cached_version", version).apply();
    }

    /** Version baked into the APK assets (www/version.json). */
    public int getBundledVersion() {
        try {
            String json = readAssetText("www/version.json");
            return new JSONObject(json).getInt("version");
        } catch (Exception e) {
            Log.w(TAG, "bundled version read failed", e);
            return 0;
        }
    }

    /**
     * Copy bundled assets into filesDir when missing or older than the APK bundle.
     * Ensures newly installed APKs show new games even offline / without remote update.
     */
    public boolean ensureSeededFromAssets() {
        int bundled = getBundledVersion();
        int cached = getCachedVersion();
        if (isCached() && cached >= bundled && bundled > 0) {
            return false;
        }
        try {
            File wwwDir = getWwwDir();
            copyAssetTree("www", wwwDir);
            if (bundled > 0) setCachedVersion(bundled);
            Log.i(TAG, "seeded assets www → " + wwwDir + " v" + bundled);
            return true;
        } catch (Exception e) {
            Log.e(TAG, "seed from assets failed", e);
            return false;
        }
    }

    public static boolean isNetworkAvailable(Context context) {
        ConnectivityManager cm = (ConnectivityManager) context.getSystemService(Context.CONNECTIVITY_SERVICE);
        if (cm == null) return false;
        android.net.Network network = cm.getActiveNetwork();
        if (network == null) return false;
        NetworkCapabilities caps = cm.getNetworkCapabilities(network);
        return caps != null && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
    }

    /** Download if remote version is newer than cached. */
    public void download(ProgressListener progress, CompleteListener complete) {
        download(false, progress, complete);
    }

    /**
     * Download remote games.
     * @param force when true, re-download even if versions match (user tapped Update).
     *              Never downgrade below the APK-bundled version number.
     */
    public void download(boolean force, ProgressListener progress, CompleteListener complete) {
        new Thread(() -> {
            try {
                notifyProgress(progress, 0, "جاري التحقق من التحديث...");
                String json = httpGet(REMOTE_VERSION_URL);
                JSONObject manifest = new JSONObject(json);
                int version = manifest.getInt("version");
                String baseUrl = manifest.optString("baseUrl", REMOTE_BASE);
                if (baseUrl == null || baseUrl.isEmpty()) baseUrl = REMOTE_BASE;
                if (!baseUrl.endsWith("/")) baseUrl = baseUrl + "/";

                int cached = getCachedVersion();
                int bundled = getBundledVersion();
                // Don't overwrite a fresher local/bundled pack with an older remote site
                if (version < bundled) {
                    ensureSeededFromAssets();
                    notifyProgress(progress, 100, "نسخة التطبيق أحدث من الموقع");
                    if (complete != null) complete.onComplete(true, "أنت على أحدث نسخة (مدمجة)");
                    return;
                }
                if (!force && isCached() && version <= cached) {
                    notifyProgress(progress, 100, "أنت على أحدث نسخة");
                    if (complete != null) complete.onComplete(true, "لا يوجد تحديث");
                    return;
                }

                JSONArray files = manifest.getJSONArray("files");
                List<String> fileList = new ArrayList<>();
                for (int i = 0; i < files.length(); i++) {
                    fileList.add(files.getString(i));
                }

                File wwwDir = getWwwDir();
                if (!wwwDir.exists() && !wwwDir.mkdirs()) {
                    throw new Exception("تعذر إنشاء مجلد التخزين");
                }

                int total = fileList.size();
                for (int i = 0; i < total; i++) {
                    String rel = fileList.get(i);
                    int pct = (int) ((i / (float) total) * 100);
                    notifyProgress(progress, pct, "تحميل: " + rel);
                    downloadFile(baseUrl + rel, new File(wwwDir, rel));
                }

                setCachedVersion(Math.max(version, bundled));
                notifyProgress(progress, 100, "اكتمل التحميل");
                if (complete != null) complete.onComplete(true, "تم تحميل الألعاب بنجاح");
            } catch (Exception e) {
                Log.e(TAG, "download failed", e);
                // Keep bundled content usable if remote fails mid-way
                ensureSeededFromAssets();
                if (complete != null) {
                    complete.onComplete(isCached(), e.getMessage() != null ? e.getMessage() : "فشل التحميل");
                }
            }
        }).start();
    }

    /** Check remote version only (for auto-update decisions). */
    public void checkRemoteVersion(CompleteListener complete) {
        new Thread(() -> {
            try {
                String json = httpGet(REMOTE_VERSION_URL);
                int version = new JSONObject(json).getInt("version");
                int cached = getCachedVersion();
                boolean needs = version > cached;
                if (complete != null) {
                    complete.onComplete(needs, String.valueOf(version));
                }
            } catch (Exception e) {
                Log.w(TAG, "remote version check failed", e);
                if (complete != null) complete.onComplete(false, "0");
            }
        }).start();
    }

    private void notifyProgress(ProgressListener progress, int percent, String message) {
        if (progress != null) progress.onProgress(percent, message);
    }

    private String readAssetText(String path) throws Exception {
        try (InputStream in = context.getAssets().open(path)) {
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        }
    }

    private void copyAssetTree(String assetPath, File destDir) throws Exception {
        AssetManager am = context.getAssets();
        String[] children = am.list(assetPath);
        if (children == null) return;

        // Empty list usually means a file (not a directory)
        if (children.length == 0) {
            copyAssetFile(assetPath, destDir);
            return;
        }

        if (!destDir.exists() && !destDir.mkdirs()) {
            throw new Exception("mkdir failed: " + destDir);
        }
        for (String name : children) {
            String childAsset = assetPath + "/" + name;
            String[] sub = am.list(childAsset);
            if (sub != null && sub.length > 0) {
                copyAssetTree(childAsset, new File(destDir, name));
            } else {
                copyAssetFile(childAsset, new File(destDir, name));
            }
        }
    }

    private void copyAssetFile(String assetPath, File dest) throws Exception {
        File parent = dest.getParentFile();
        if (parent != null && !parent.exists() && !parent.mkdirs()) {
            throw new Exception("mkdir failed: " + parent);
        }
        try (InputStream in = context.getAssets().open(assetPath);
             FileOutputStream out = new FileOutputStream(dest)) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
        }
    }

    private static String httpGet(String urlStr) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) new URL(urlStr).openConnection();
        conn.setConnectTimeout(15000);
        conn.setReadTimeout(30000);
        conn.setRequestProperty("Cache-Control", "no-cache");
        conn.setRequestProperty("Pragma", "no-cache");
        try (InputStream in = conn.getInputStream()) {
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        } finally {
            conn.disconnect();
        }
    }

    private static void downloadFile(String urlStr, File dest) throws Exception {
        File parent = dest.getParentFile();
        if (parent != null && !parent.exists()) parent.mkdirs();
        HttpURLConnection conn = (HttpURLConnection) new URL(urlStr).openConnection();
        conn.setConnectTimeout(15000);
        conn.setReadTimeout(60000);
        conn.setRequestProperty("Cache-Control", "no-cache");
        conn.setRequestProperty("Pragma", "no-cache");
        try (InputStream in = new BufferedInputStream(conn.getInputStream());
             FileOutputStream out = new FileOutputStream(dest)) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
        } finally {
            conn.disconnect();
        }
    }
}
