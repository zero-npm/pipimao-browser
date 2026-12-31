package cn.woodhxxy.pipimao;

import android.webkit.*;
import androidx.webkit.*;
import org.json.*;
import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.util.Set;

/** Untrusted plugin gets only the five validated automation actions, never app RPC. */
final class PluginSandbox {
    final ExecutionService owner;final String job,request;final WebView web;JavaScriptReplyProxy reply;
    int calls=0;boolean completed=false,started=false;
    PluginSandbox(ExecutionService owner,String request,JSONObject data)throws Exception{
        this.owner=owner;this.request=request;job=data.getString("job");
        if(!WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE))throw new IllegalStateException("请更新 WebView 后使用隔离插件");
        ProfileStore store=ProfileStore.getInstance();
        for(String name:store.getAllProfileNames()){
            if(name.matches("plugin-[0-9a-fA-F-]{36}") && !owner.plugins.containsKey(name.substring(7)))retireProfile(name);
        }
        web=new WebView(owner);WebViewCompat.setProfile(web,"plugin-"+job);
        WebSettings settings=web.getSettings();settings.setJavaScriptEnabled(true);settings.setAllowFileAccess(false);settings.setAllowContentAccess(false);settings.setDomStorageEnabled(false);settings.setSupportMultipleWindows(false);
        String origin="https://plugin-"+job+".invalid";
        String entry=origin+"/";
        byte[] document=("<!doctype html><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none';script-src 'unsafe-eval' 'unsafe-inline';base-uri 'none';form-action 'none'\"><title>插件沙箱</title>").getBytes(StandardCharsets.UTF_8);
        WebViewCompat.addWebMessageListener(web,"PluginChannel",Set.of(origin),(view,message,source,main,proxy)->{
            if(!main||!source.toString().equals(origin))return;
            try{
                JSONObject value=new JSONObject(message.getData());String type=value.optString("type");reply=proxy;
                if(type.equals("call")){
                    String method=value.optString("method");
                    if(completed||++calls>1000||!Set.of("getText","clickText","submitForm","navigate","delay","legacy").contains(method))throw new IllegalStateException("插件请求已拒绝");
                    value.put("job",job);TrustedView.deliver(owner.runtime,"pipimaoAndroidPluginCall",value);
                }else if(type.equals("done")){completed=true;owner.reply(request,null);}
                else if(type.equals("error")){completed=true;owner.error(request,"插件执行失败；未自动重试："+value.optString("message").substring(0,Math.min(1000,value.optString("message").length())));}
            }catch(Exception e){completed=true;owner.error(request,"插件请求无效；未自动重试");}
        });
        web.setWebViewClient(new WebViewClient(){
            @Override public WebResourceResponse shouldInterceptRequest(WebView v,WebResourceRequest r){
                if(r.isForMainFrame() && "GET".equals(r.getMethod()) && entry.equals(r.getUrl().toString()))
                    return new WebResourceResponse("text/html","UTF-8",new ByteArrayInputStream(document));
                return ExecutionService.blocked();
            }
            @Override public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest r){return true;}
            @Override public boolean onRenderProcessGone(WebView v,RenderProcessGoneDetail detail){owner.error(request,"插件进程已退出");return true;}
            @Override public void onPageFinished(WebView view,String url){
                if(started || !entry.equals(url))return;started=true;
                try{
                    String api="(()=>{const pending=new Map();let sequence=0;PluginChannel.onmessage=e=>{const m=JSON.parse(e.data),p=pending.get(m.sequence);if(!p)return;pending.delete(m.sequence);m.error?p.reject(Error(m.error)):p.resolve(m.value)};const call=(method,payload)=>new Promise((resolve,reject)=>{const id=String(++sequence);pending.set(id,{resolve,reject});PluginChannel.postMessage(JSON.stringify({type:'call',sequence:id,method,payload}))});return Object.freeze(Object.fromEntries(['getText','clickText','submitForm','navigate','delay','legacy'].map(method=>[method,payload=>call(method,payload)])))})()";
                    String run="(async(api,argument)=>{'use strict';\n"+data.getString("code")+"\n})("+api+","+JSONObject.quote(data.optString("argument"))+").then(()=>PluginChannel.postMessage(JSON.stringify({type:'done'})),error=>PluginChannel.postMessage(JSON.stringify({type:'error',message:String(error&&error.message||error).slice(0,1000)})))";
                    view.evaluateJavascript(run,null);
                }catch(Exception e){owner.error(request,"插件无法执行");}
            }
        });
        web.setWebChromeClient(new WebChromeClient(){@Override public void onPermissionRequest(PermissionRequest request){request.deny();}});
        web.setDownloadListener((url,ua,disposition,mime,length)->{});
        web.loadUrl(entry);
    }
    void response(JSONObject data){if(reply!=null)reply.postMessage(data.toString());}
    static void retireProfile(String name){
        try{ProfileStore.getInstance().deleteProfile(name);}
        catch(IllegalStateException inUse){/* WebView can release the profile after destroy returns. Retry at the next launch. */}
    }
    void close(){
        completed=true;
        web.stopLoading();
        web.destroy();
        owner.main.postDelayed(()->retireProfile("plugin-"+job),500);
    }
}
