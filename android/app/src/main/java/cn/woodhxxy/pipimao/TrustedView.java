package cn.woodhxxy.pipimao;

import android.content.Context;
import android.webkit.*;
import android.net.Uri;
import androidx.webkit.*;
import java.util.Set;
import java.util.function.Consumer;

final class TrustedView {
    static final String ORIGIN = "https://appassets.androidplatform.net";
    static WebView create(Context context, Consumer<String> receive) {
        WebView view = new WebView(context);
        WebSettings s=view.getSettings();
        s.setJavaScriptEnabled(true); s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false); s.setAllowContentAccess(false);
        s.setSupportMultipleWindows(false); s.setTextZoom(100);
        WebViewAssetLoader loader = new WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(context)).build();
        view.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                WebResourceResponse asset=loader.shouldInterceptRequest(r.getUrl());
                if(asset!=null){asset.setResponseHeaders(java.util.Map.of("cache-control","no-store"));return asset;}return new WebResourceResponse("text/plain","UTF-8",403,"Forbidden",java.util.Map.of(),new java.io.ByteArrayInputStream(new byte[0]));
            }
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                return !r.getUrl().toString().startsWith(ORIGIN+"/assets/");
            }
            @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
                receive.accept("{\"method\":\"runtime.crashed\"}");return true;
            }
        });
        if(!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)){
            view.addJavascriptInterface(new NativePort(view,receive),"PipimaoNative");return view;
        }
        WebViewCompat.addWebMessageListener(view,"PipimaoNative",Set.of(ORIGIN),(v,message,origin,main,reply)->{
            if(main&&origin.toString().equals(ORIGIN)&&message.getData()!=null)receive.accept(message.getData());
        });
        return view;
    }
    public static final class NativePort {
        final WebView view;final Consumer<String> receive;
        NativePort(WebView view,Consumer<String> receive){this.view=view;this.receive=receive;}
        @JavascriptInterface public void postMessage(String message){if(message!=null&&message.length()<=8*1024*1024)new android.os.Handler(android.os.Looper.getMainLooper()).post(()->{if(view.getUrl()!=null&&view.getUrl().startsWith(ORIGIN+"/assets/"))receive.accept(message);});}
    }
    static void deliver(WebView view,String name,Object value) {
        if(view!=null)view.evaluateJavascript("globalThis."+name+"&&globalThis."+name+"("+value+")",null);
    }
}
