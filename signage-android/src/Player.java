package uk.co.bonappetitcafe.signage.chromebook;

import android.app.*;
import android.app.admin.DevicePolicyManager;
import android.net.Uri;
import android.net.*;
import java.io.*;
import java.net.*;
import java.util.*;
import android.graphics.*;
import android.os.Bundle;
import android.os.Build;
import android.content.Intent;
import android.provider.Settings;
import android.media.MediaPlayer;
import android.view.*;
import android.webkit.*;
import android.widget.*;

public final class Player extends Activity {
    private static final String ORIGINAL = "studio.bonappetitcafe.co.uk";
    private static final String CHROMEBOOK = "chromebook-player.ligerasynergy.co.uk";
    private static final String NEXT = "signage-next.bonappetitcafeuk.workers.dev";
    private static final String[] STUDIO_HOSTS = {ORIGINAL, NEXT, CHROMEBOOK};
    private static final String[] STUDIO_NAMES = {"Bon Appetit Café (default)", "Ligera Synergy Next", "Chromebook server"};
    private String host, playerUrl;
    private WebView web;
    private FrameLayout root;
    private LinearLayout error;
    private FrameLayout local;
    private boolean loaded, foreground;
    private int failures;
    private final Runnable reconnect = () -> {
        if (foreground && error != null && local == null) retryPlayer();
    };

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        // 1.1 always used the Chromebook origin. Keep WebView storage scoped
        // to that origin until the operator explicitly selects another studio.
        android.content.SharedPreferences prefs = getPreferences(0);
        String initial = prefs.contains("started") || prefs.contains("local") ? CHROMEBOOK : ORIGINAL;
        host = prefs.getString("studioHost", initial);
        if (!Arrays.asList(STUDIO_HOSTS).contains(host)) host = ORIGINAL;
        prefs.edit().putString("studioHost",host).apply();
        playerUrl = "https://" + host + "/android-player.html";
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if (Build.VERSION.SDK_INT >= 31) {
            try { getWindow().setHideOverlayWindows(true); }
            catch (SecurityException ignored) { /* Some TV builds omit overlay controls. */ }
        }
        immerse();
        root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);
        setContentView(root);
        if (Build.VERSION.SDK_INT >= 28) {
            WindowManager.LayoutParams lp = getWindow().getAttributes();
            lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            getWindow().setAttributes(lp);
        }
        recoverLocal();
        if (managed() || getPreferences(0).getBoolean("started", false)) openPlayer();
        else new AlertDialog.Builder(this).setTitle("Welcome to Ligera Synergy Signage")
            .setMessage("Pin this display to keep the player on screen. Android will show how to unpin it. You can also open the player first and press Back for options.")
            .setPositiveButton("Pin display", (d,w) -> { openPlayer(); pin(); })
            .setNegativeButton("Open player", (d,w) -> openPlayer())
            .setOnCancelListener(d -> openPlayer()).show();
    }

    private final Runnable heartbeat = new Runnable() {
        @Override public void run() {
            if (!foreground || !CHROMEBOOK.equals(host)) return;
            if (web != null && playerUrl.equals(web.getUrl()) && local == null)
                web.evaluateJavascript("window.ligeraWake && window.ligeraWake()",null);
            ui.postDelayed(this,15000);
        }
    };
    private void createWeb() {
        web = new WebView(this);
        root.addView(web, 0, new FrameLayout.LayoutParams(-1,-1));
        WebSettings settings = web.getSettings();
        WebView.setWebContentsDebuggingEnabled(false);
        android.webkit.CookieManager.getInstance().setAcceptThirdPartyCookies(web, false);
        web.setFilterTouchesWhenObscured(true);
        web.setBackgroundColor(Color.BLACK);
        settings.setJavaScriptEnabled(true);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        if (Build.VERSION.SDK_INT >= 26) settings.setSafeBrowsingEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                if (view != web) return true;
                disposeWeb();
                if (!isFinishing() && !isDestroyed()) showError();
                return true;
            }
            @Override public void onPageCommitVisible(WebView v, String url) {
                if (v == web && error == null && playerUrl.equals(url)) failures = 0;
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                String url = request.getUrl().toString();
                boolean html = url.equals(playerUrl);
                if (!html && !url.equals("https://" + host + "/android-player.js")) return null;
                try {
                    Map<String,String> headers = new HashMap<>();
                    headers.put("Content-Security-Policy","base-uri 'none'; object-src 'none'; frame-ancestors 'none'; script-src 'self'");
                    headers.put("Cache-Control","no-store");
                    headers.put("Referrer-Policy","no-referrer");
                    return new WebResourceResponse(html ? "text/html" : "application/javascript","UTF-8",
                        200,"OK",headers,getAssets().open(html ? "android-player.html" : "android-player.js"));
                } catch (IOException e) {
                    return new WebResourceResponse("text/plain","UTF-8",null);
                }
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest r) {
                return r.isForMainFrame() && !allowed(r.getUrl());
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return !allowed(Uri.parse(url));
            }
            @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
                if (v == web && r.isForMainFrame()) showError();
            }
            @Override public void onReceivedHttpError(WebView v, WebResourceRequest r, WebResourceResponse e) {
                if (v == web && r.isForMainFrame() && e.getStatusCode() >= 400) showError();
            }
        });
    }
    private void disposeWeb() {
        if (web == null) return;
        WebView old = web;
        web = null;
        root.removeView(old);
        old.destroy();
    }
    private void retryPlayer() {
        ui.removeCallbacks(reconnect);
        if (error != null) { root.removeView(error); error = null; }
        try {
            if (web == null) createWeb();
            web.loadUrl(playerUrl);
        } catch (RuntimeException unavailable) {
            disposeWeb();
            showError();
        }
    }
    private boolean allowed(Uri u) {
        return "https".equalsIgnoreCase(u.getScheme()) && host.equalsIgnoreCase(u.getHost())
            && (u.getPort() == -1 || u.getPort() == 443) && u.getUserInfo() == null
            && ("/android-player.html".equals(u.getPath()) || "/player.html".equals(u.getPath()) || "/tv".equals(u.getPath()));
    }
    private void openPlayer() {
        getPreferences(0).edit().putBoolean("started", true).apply();
        if (!loaded) { loaded = true; if (local == null) retryPlayer(); }
    }
    private boolean managed() {
        DevicePolicyManager policy = getSystemService(DevicePolicyManager.class);
        return policy != null && policy.isLockTaskPermitted(getPackageName());
    }
    private int lockState() {
        return getSystemService(ActivityManager.class).getLockTaskModeState();
    }
    private void pin() {
        if (lockState() == ActivityManager.LOCK_TASK_MODE_NONE) {
            try { startLockTask(); }
            catch (SecurityException | IllegalStateException e) { Toast.makeText(this, "Android could not lock this display. Check the device kiosk settings.", Toast.LENGTH_LONG).show(); }
        }
    }
    @Override protected void onResume() {
        super.onResume();
        foreground = true;
        ui.post(heartbeat);
        immerse();
        if (managed() && !getSystemService(KeyguardManager.class).isKeyguardLocked()) pin();
        if (web != null) web.onResume();
        if (error != null) ui.postDelayed(reconnect, 1000);
        if (local != null && local.getChildCount() == 0) nextLocal();
    }
    @Override protected void onPause() {
        foreground = false;
        ui.removeCallbacks(heartbeat);
        ui.removeCallbacks(reconnect);
        if (web != null) web.onPause();
        super.onPause();
    }
    private void selectHome() {
        try { startActivity(new Intent(Settings.ACTION_HOME_SETTINGS)); }
        catch (android.content.ActivityNotFoundException | SecurityException e) {
            toast("Select Ligera Studio Player in Settings → Default apps → Home, if supported.");
        }
    }
    private void immerse() {
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController bars = getWindow().getInsetsController();
            if (bars != null) {
                bars.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                bars.hide(WindowInsets.Type.systemBars());
                return;
            }
        }
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
            | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
            | View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
    }
    @Override public void onWindowFocusChanged(boolean focus) {
        super.onWindowFocusChanged(focus);
        if (focus) {
            immerse();
            if (foreground && managed() && !getSystemService(KeyguardManager.class).isKeyguardLocked()) pin();
        }
    }
    private void showError() {
        if (error != null || local != null) return;
        error = new LinearLayout(this);
        error.setOrientation(LinearLayout.VERTICAL);
        error.setGravity(Gravity.CENTER);
        error.setBackgroundColor(0xff173b37);
        TextView title = new TextView(this);
        title.setText("Retrying player automatically. Check Android System WebView.");
        title.setTextSize(22);
        error.addView(title);
        Button retry = new Button(this);
        retry.setText("Retry connection");
        retry.setOnClickListener(v -> retryPlayer());
        if (foreground) ui.postDelayed(reconnect, 1000L << Math.min(5, failures++));
        error.addView(retry);
        root.addView(error);
        retry.requestFocus();
    }
    private final android.os.Handler ui = new android.os.Handler(android.os.Looper.getMainLooper());
    private int session, playId;
    private LocalTransfer transfer;
    private AlertDialog transferDialog;

    private File[] loop;
    private int cursor;
    private File folder(String name) { return new File(getFilesDir(), name); }
    private void discard(File dir) {
        File[] files = dir.listFiles();
        if (files != null) for (File f : files) f.delete();
        dir.delete();
    }
    private void recoverLocal() {
        File active = folder("playlist"), old = folder("previous");
        if (!active.exists()) old.renameTo(active);
        if (active.exists()) discard(old);
        File[] dirs = getFilesDir().listFiles(f -> f.getName().startsWith("incoming-"));
        if (dirs != null) for (File f : dirs) discard(f);
        if (getPreferences(0).getBoolean("local",false)) startLocal();
    }
    // One decoder at a time. TextureView keeps its last frame while a successor loads.
    private MediaPlayer decoder;
    private void releaseDecoder() {
        MediaPlayer old = decoder;
        decoder = null;
        if (old != null) old.release();
    }
    private void clearLocal() {
        playId++;
        releaseDecoder();
        if (local != null) local.removeAllViews();
    }
    private void stopLocal() {
        clearLocal();
        if (local != null) root.removeView(local);
        local = null;
    }
    private void cloud() {
        stopLocal();
        getPreferences(0).edit().putBoolean("local",false).apply();
        retryPlayer();
    }
    private void startLocal() {
        File[] files = folder("playlist").listFiles();
        if (files == null || files.length == 0) { toast("No local playlist saved."); return; }
        Arrays.sort(files);
        loop = files;
        cursor = 0;
        getPreferences(0).edit().putBoolean("local",true).apply();
        ui.removeCallbacks(reconnect);
        if (error != null) { root.removeView(error); error = null; }
        disposeWeb();
        stopLocal();
        local = new FrameLayout(this);
        root.addView(local);
        if (foreground) nextLocal();
    }
    private void reveal(View next) {
        next.setAlpha(1f);
        for (int i=local.getChildCount()-1; i>=0; i--)
            if (local.getChildAt(i) != next) local.removeViewAt(i);
    }
    private void nextLocal() {
        int id = ++playId;
        releaseDecoder();
        File file = loop[cursor];
        cursor = (cursor+1) % loop.length;
        Runnable next = () -> { if (id == playId) nextLocal(); };
        if (file.getName().endsWith(".mp4") || file.getName().endsWith(".webm")) {
            TextureView video = new TextureView(this);
            video.setAlpha(0.01f); // Keep texture updates flowing until first frame.
            Runnable skip = () -> {
                if (id != playId) return;
                if (video.getAlpha() < 1f) local.removeView(video);
                ui.postDelayed(next, 1500);
            };
            video.setSurfaceTextureListener(new TextureView.SurfaceTextureListener() {
                private int width, height;
                private boolean visible;
                private long lastFrame;
                private final Runnable watchdog = new Runnable() {
                    @Override public void run() {
                        if (id != playId) return;
                        if (android.os.SystemClock.uptimeMillis() - lastFrame >= 30000) skip.run();
                        else ui.postDelayed(this, 15000);
                    }
                };
                private void fit() {
                    if (width<1 || height<1 || video.getWidth()<1 || video.getHeight()<1) return;
                    float w=video.getWidth(), h=video.getHeight();
                    float scale=Math.min(w/width,h/height);
                    Matrix m=new Matrix();
                    m.setScale(scale*width/w,scale*height/h,w/2,h/2);
                    video.setTransform(m);
                }
                @Override public void onSurfaceTextureAvailable(SurfaceTexture texture, int w, int h) {
                    if (id != playId) return;
                    try {
                        releaseDecoder();
                        MediaPlayer mp = decoder = new MediaPlayer();
                        Surface surface = new Surface(texture);
                        try { mp.setSurface(surface); } finally { surface.release(); }
                        mp.setDataSource(file.getAbsolutePath());
                        mp.setVolume(0,0);
                        mp.setLooping(loop.length == 1);
                        mp.setOnVideoSizeChangedListener((p,x,y) -> { width=x; height=y; fit(); });
                        mp.setOnPreparedListener(p -> {
                            if (decoder == p && id == playId) {
                                try { p.start(); } catch (IllegalStateException e) { skip.run(); }
                            }
                        });
                        mp.setOnCompletionListener(p -> { if (decoder == p) ui.post(next); });
                        mp.setOnErrorListener((p,a,b) -> { if (decoder == p) skip.run(); return true; });
                        mp.prepareAsync();
                    } catch (IOException | RuntimeException badVideo) { skip.run(); }
                }
                @Override public void onSurfaceTextureSizeChanged(SurfaceTexture t,int w,int h) { fit(); }
                @Override public void onSurfaceTextureUpdated(SurfaceTexture t) {
                    lastFrame = android.os.SystemClock.uptimeMillis();
                    if (!visible && id == playId) {
                        ui.postDelayed(watchdog, 30000);
                        visible=true;
                        video.post(() -> { if (id == playId) reveal(video); });
                    }
                }
                @Override public boolean onSurfaceTextureDestroyed(SurfaceTexture t) {
                    if (id == playId) releaseDecoder();
                    return true;
                }
            });
            local.addView(video);
            ui.postDelayed(() -> { if (id == playId && video.getAlpha()<1f) skip.run(); },20000);
        } else {
            new Thread(() -> {
                BitmapFactory.Options opts = new BitmapFactory.Options();
                opts.inJustDecodeBounds = true;
                BitmapFactory.decodeFile(file.getPath(),opts);
                opts.inJustDecodeBounds = false;
                opts.inSampleSize = 1;
                long pixels = Math.min(8294400L, Runtime.getRuntime().maxMemory()/24);
                while (opts.outWidth/opts.inSampleSize > 4096 || opts.outHeight/opts.inSampleSize > 4096 ||
                    (long)(opts.outWidth/opts.inSampleSize)*(opts.outHeight/opts.inSampleSize)>pixels)
                    opts.inSampleSize *= 2;
                Bitmap bitmap = BitmapFactory.decodeFile(file.getPath(),opts);
                ui.post(() -> {
                    if (id != playId) return;
                    if (bitmap == null) { ui.postDelayed(next,1500); return; }
                    ImageView image = new ImageView(this);
                    image.setScaleType(ImageView.ScaleType.FIT_CENTER);
                    image.setImageBitmap(bitmap);
                    local.addView(image);
                    reveal(image);
                    if (loop.length > 1) ui.postDelayed(next,10000);
                });
            }).start();
        }
    }
    private void toast(String msg) { Toast.makeText(this,msg,Toast.LENGTH_LONG).show(); }
    @Override public void onBackPressed() {
        if (lockState() != ActivityManager.LOCK_TASK_MODE_NONE) return;
        new AlertDialog.Builder(this).setTitle("Display options")
            .setItems(new String[]{"Receive over Wi-Fi","Play local playlist","Return to studio","Pin display","Exit player","Switch studio","Choose Home app for startup"},
                (d,i) -> {
                    if (i==0) receive();
                    if (i==1) startLocal();
                    if (i==2) cloud();
                    if (i==3) pin();
                    if (i==4) finish();
                    if (i==5) chooseStudio();
                    if (i==6) selectHome();
                }).show();
    }
    private void chooseStudio() {
        int selected = Arrays.asList(STUDIO_HOSTS).indexOf(host);
        new AlertDialog.Builder(this).setTitle("Switch studio")
            .setSingleChoiceItems(STUDIO_NAMES, selected, (dialog, index) -> {
                dialog.dismiss();
                String target = STUDIO_HOSTS[index];
                if (target.equals(host)) return;
                new AlertDialog.Builder(this).setTitle("Switch studio?")
                    .setMessage("Connect to " + target + " instead of " + host + "? Each studio has a separate pairing.")
                    .setNegativeButton("Cancel", null)
                    .setPositiveButton("Switch", (a,b) -> {
                        getPreferences(0).edit().putString("studioHost", target).putBoolean("local", false).apply();
                        recreate();
                    }).show();
            }).setNegativeButton("Cancel", null).show();
    }
    private InetAddress localAddress() throws IOException {
        ConnectivityManager cm = getSystemService(ConnectivityManager.class);
        for (Network n : cm.getAllNetworks()) {
            NetworkCapabilities caps = cm.getNetworkCapabilities(n);
            LinkProperties props = cm.getLinkProperties(n);
            if (caps == null || props == null || !caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)
                || caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) continue;
            for (LinkAddress a : props.getLinkAddresses())
                if (a.getAddress() instanceof Inet4Address && a.getAddress().isSiteLocalAddress()) return a.getAddress();
        }
        throw new IOException("Connect to a private Wi-Fi network first.");
    }
    private void cancelTransfer() {
        session++;
        if (transfer != null) transfer.close();
        transfer = null;
        if (transferDialog != null) transferDialog.dismiss();
        transferDialog = null;
    }
    private void receive() {
        cancelTransfer();
        int id = session;
        File dir = folder("incoming-" + UUID.randomUUID());
        if (!dir.mkdir()) { toast("Storage unavailable."); return; }
        transferDialog = new AlertDialog.Builder(this).setTitle("Receive over Wi-Fi")
            .setMessage("Starting…").setNegativeButton("Cancel",(d,i) -> cancelTransfer())
            .setOnCancelListener(d -> cancelTransfer()).show();
        ui.postDelayed(() -> { if (id==session) { cancelTransfer(); toast("Transfer expired."); } },300000);
        new Thread(() -> {
            try (Scanner scanner = new Scanner(getAssets().open("send.html"),"UTF-8").useDelimiter("\\A");
                 LocalTransfer receiver = new LocalTransfer(localAddress(),dir,scanner.next())) {
                ui.post(() -> {
                    if (id!=session) { receiver.close(); return; }
                    transfer = receiver;
                    transferDialog.setMessage("On the same trusted Wi-Fi, open\nhttp://" + receiver.address +
                        "\n\nDisplay code  " + receiver.code + "\n\nExpires in 5 minutes. Uploads are unencrypted.");
                });
                String peer = receiver.receive();
                validate(dir);
                ui.post(() -> {
                    if (id!=session) { discard(dir); return; }
                    cancelTransfer();
                    transferDialog = new AlertDialog.Builder(this).setTitle("Play these files?")
                        .setMessage(dir.list().length + " files from " + peer + ". Replace the local playlist on this display?")
                        .setNegativeButton("Discard",(d,i) -> discard(dir))
                        .setOnDismissListener(d -> discard(dir))
                        .setPositiveButton("Replace and play",(d,i) -> {
                            File active=folder("playlist"), old=folder("previous");
                            discard(old);
                            if (active.exists() && !active.renameTo(old)) { toast("Cannot replace playlist."); return; }
                            if (!dir.renameTo(active)) { old.renameTo(active); toast("Storage unavailable."); return; }
                            startLocal();
                            discard(old);
                        }).show();
                });
            } catch (Exception e) {
                discard(dir);
                ui.post(() -> { if (id==session) { cancelTransfer(); toast("Check private Wi-Fi, media format and free space. Previous playlist kept."); } });
            }
        }).start();
    }
    private void validate(File dir) throws IOException {
        for (File f : dir.listFiles()) {
            if (f.getName().endsWith(".mp4") || f.getName().endsWith(".webm")) {
                android.media.MediaMetadataRetriever r = new android.media.MediaMetadataRetriever();
                try {
                    r.setDataSource(f.getPath());
                    if (!"yes".equals(r.extractMetadata(android.media.MediaMetadataRetriever.METADATA_KEY_HAS_VIDEO)))
                        throw new IOException("Invalid video");
                } finally { r.release(); }
            } else {
                BitmapFactory.Options o = new BitmapFactory.Options();
                o.inJustDecodeBounds = true;
                BitmapFactory.decodeFile(f.getPath(),o);
                if (o.outWidth<=0 || o.outHeight<=0 || o.outWidth>16384 || o.outHeight>16384)
                    throw new IOException("Invalid image");
            }
        }
    }
    @Override protected void onStop() {
        cancelTransfer();
        if (local != null) clearLocal();
        super.onStop();
    }
    @Override protected void onDestroy() {
        cancelTransfer();
        stopLocal();
        ui.removeCallbacksAndMessages(null);
        disposeWeb();
        super.onDestroy();
    }
}
