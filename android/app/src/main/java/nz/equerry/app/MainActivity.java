package nz.equerry.app;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.WindowInsets;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import androidx.documentfile.provider.DocumentFile;
import androidx.webkit.WebViewAssetLoader;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

/**
 * Equerry on the phone: the app's web files (assets/, from web/) in a WebView, plus
 * one folder on the phone, picked once, that a sync app keeps matched with
 * OneDrive's "Equerry sync". The page reads and writes it through
 * window.EquerryAndroid (see js/androidfolder.js).
 */
public class MainActivity extends Activity {
    private static final String HOST = "appassets.androidplatform.net";
    private static final String START = "https://" + HOST + "/www/index.html";
    private static final int PICK_FOLDER = 1;
    private static final int PICK_FILE = 2;

    private WebView web;
    private WebViewAssetLoader assets;
    private SharedPreferences prefs;
    private ValueCallback<Uri[]> fileCallback;

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        prefs = getSharedPreferences("equerry", MODE_PRIVATE);
        assets = new WebViewAssetLoader.Builder()
                .setDomain(HOST)
                .addPathHandler("/www/", new WebViewAssetLoader.AssetsPathHandler(this))
                .build();

        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        web.addJavascriptInterface(new Bridge(), "EquerryAndroid");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
                // /www/x is assets/x (the web files are copied there at build time).
                return assets.shouldInterceptRequest(req.getUrl());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                Uri u = req.getUrl();
                if (HOST.equals(u.getHost())) return false;
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, u));
                } catch (ActivityNotFoundException e) {
                    // nothing can open it
                }
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> cb, FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = cb;
                try {
                    startActivityForResult(params.createIntent(), PICK_FILE);
                } catch (ActivityNotFoundException e) {
                    fileCallback = null;
                    return false;
                }
                return true;
            }
        });
        // Android 15 draws apps under the status and navigation bars: keep the page clear of them.
        web.setOnApplyWindowInsetsListener((View v, WindowInsets in) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                Insets b = in.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.ime());
                v.setPadding(b.left, b.top, b.right, b.bottom);
            } else {
                v.setPadding(in.getSystemWindowInsetLeft(), in.getSystemWindowInsetTop(), in.getSystemWindowInsetRight(), in.getSystemWindowInsetBottom());
            }
            return in;
        });
        setContentView(web);
        if (saved == null) web.loadUrl(START);
        else web.restoreState(saved);
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        super.onActivityResult(req, res, data);
        if (req == PICK_FILE) {
            if (fileCallback != null) fileCallback.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(res, data));
            fileCallback = null;
        } else if (req == PICK_FOLDER) {
            boolean ok = false;
            if (res == RESULT_OK && data != null && data.getData() != null) {
                Uri tree = data.getData();
                try {
                    getContentResolver().takePersistableUriPermission(tree, Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
                    prefs.edit().putString("folder", tree.toString()).apply();
                    ok = true;
                } catch (SecurityException e) {
                    // not kept: ask again next time
                }
            }
            web.evaluateJavascript("window.EquerryFolderPicked && EquerryFolderPicked(" + ok + ")", null);
        }
    }

    private DocumentFile folder() {
        String t = prefs.getString("folder", null);
        if (t == null) return null;
        DocumentFile d = DocumentFile.fromTreeUri(this, Uri.parse(t));
        return d != null && d.canRead() ? d : null;
    }

    private DocumentFile find(DocumentFile dir, String name) {
        for (DocumentFile f : dir.listFiles()) if (name.equals(f.getName()) && f.isFile()) return f;
        return null;
    }

    private static boolean safeName(String n) {
        return n != null && n.endsWith(".json") && !n.contains("/") && !n.startsWith(".") && n.length() < 80;
    }

    private class Bridge {
        @JavascriptInterface
        public boolean hasFolder() {
            return folder() != null;
        }

        @JavascriptInterface
        public String folderName() {
            DocumentFile d = folder();
            return d == null || d.getName() == null ? "" : d.getName();
        }

        @JavascriptInterface
        public void pickFolder() {
            runOnUiThread(() -> {
                Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
                i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
                startActivityForResult(i, PICK_FOLDER);
            });
        }

        @JavascriptInterface
        public void forgetFolder() {
            String t = prefs.getString("folder", null);
            if (t != null) {
                try {
                    getContentResolver().releasePersistableUriPermission(Uri.parse(t), Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
                } catch (SecurityException e) {
                    // already gone
                }
            }
            prefs.edit().remove("folder").apply();
        }

        @JavascriptInterface
        public String list() {
            try {
                DocumentFile d = folder();
                if (d == null) return "ERR:No folder";
                JSONArray out = new JSONArray();
                for (DocumentFile f : d.listFiles()) {
                    String n = f.getName();
                    if (!f.isFile() || !safeName(n)) continue;
                    JSONObject o = new JSONObject();
                    o.put("name", n);
                    o.put("size", f.length());
                    o.put("modified", f.lastModified());
                    out.put(o);
                }
                return out.toString();
            } catch (Exception e) {
                return "ERR:" + e.getMessage();
            }
        }

        @JavascriptInterface
        public String read(String name) {
            try {
                DocumentFile d = folder();
                if (d == null) return "ERR:No folder";
                DocumentFile f = safeName(name) ? find(d, name) : null;
                if (f == null) return "ERR:No such file";
                try (InputStream in = getContentResolver().openInputStream(f.getUri())) {
                    ByteArrayOutputStream buf = new ByteArrayOutputStream();
                    byte[] b = new byte[65536];
                    int n;
                    while ((n = in.read(b)) > 0) buf.write(b, 0, n);
                    return buf.toString("UTF-8");
                }
            } catch (Exception e) {
                return "ERR:" + e.getMessage();
            }
        }

        @JavascriptInterface
        public String write(String name, String text) {
            try {
                DocumentFile d = folder();
                if (d == null) return "ERR:No folder";
                if (!safeName(name)) return "ERR:Bad name";
                DocumentFile f = find(d, name);
                if (f == null) f = d.createFile("application/octet-stream", name);
                if (f == null) return "ERR:Could not create " + name;
                try (OutputStream out = getContentResolver().openOutputStream(f.getUri(), "wt")) {
                    out.write(text.getBytes(StandardCharsets.UTF_8));
                }
                return "ok";
            } catch (Exception e) {
                return "ERR:" + e.getMessage();
            }
        }
    }
}
