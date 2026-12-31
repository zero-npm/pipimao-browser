package cn.woodhxxy.pipimao;

import android.app.*;
import android.content.*;
import android.graphics.*;
import android.os.*;
import android.util.Base64;
import android.view.*;
import android.webkit.*;
import androidx.webkit.*;
import org.json.*;
import okhttp3.*;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.*;
import java.util.concurrent.*;

/** Owns local execution independently of the Activity; no cloud dependency. */
public class ExecutionService extends Service {
    final Handler main=new Handler(Looper.getMainLooper());
    final ExecutorService io=Executors.newFixedThreadPool(4);
    AccountService accountService;
    final Map<String,Window> windows=new HashMap<>();
    final Map<String,PluginSandbox> plugins=new HashMap<>();
    final Map<String,java.net.CookieManager> httpCookies=new HashMap<>();
    final Map<String,Call> calls=new ConcurrentHashMap<>();
    final Map<String,Runnable> timers=new HashMap<>();
    final ArrayList<String> uiQueue=new ArrayList<>();
    WebView runtime; MainActivity activity; JSONObject lastState;NativeOcr ocr;AccountDownloads downloads;static ExecutionService instance;int profileSlot=-1;
    boolean initialized=false,foreground=false;
    ProfileBindings profiles;ProfileProxy accountProxy;
    final Map<String,HttpAuthHandler> authHandlers=new HashMap<>();
    private final Set<String> requestedHosts=new HashSet<>();
    private boolean hostHistoryFull;
    synchronized void rememberHost(String host){
        if(host==null || hostHistoryFull)return;
        if(requestedHosts.size()<2048 || requestedHosts.contains(host))requestedHosts.add(host);
        else hostHistoryFull=true;
    }
    // With incomplete history never auto-submit saved proxy credentials.
    synchronized boolean mayAuthenticateProxy(String host){return !hostHistoryFull && !requestedHosts.contains(host);}
    final Set<String> proxyAuthTried=new HashSet<>();
    Messenger profileReceiver;
    final Map<String,Messenger> profileReplies=new HashMap<>();
    final Map<String,SurfaceControlViewHost> surfaces=new HashMap<>();
    final Map<String,Message> pendingSurfaces=new HashMap<>();
    protected boolean profileMode(){return false;}
    final ProfileTransport.Collector profileChunks=new ProfileTransport.Collector();
    final Messenger profileMessenger=new Messenger(new Handler(Looper.getMainLooper(),message->{
        try{
            message=profileChunks.accept(message);if(message==null)return true;
            Bundle values=message.getData();
            if(message.what==0){WebView.setDataDirectorySuffix(values.getString("profile"));profileSlot=values.getInt("slot",-1);WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG);ServiceWorkerController.getInstance().setServiceWorkerClient(new ServiceWorkerClient(){@Override public WebResourceResponse shouldInterceptRequest(WebResourceRequest request){if(request.getUrl().getHost()!=null)rememberHost(request.getUrl().getHost());return null;}});profileReceiver=message.replyTo;accountProxy=new ProfileProxy(this,values.getString("profile"));
                Runnable initialized=()->{try{profileReceiver.send(Message.obtain(null,0));}catch(Exception ignored){}};
                // A fresh profile process has no process-wide proxy override to clear.
                if(accountProxy.saved.optString("server").isEmpty())initialized.run();
                else accountProxy.apply(accountProxy.saved,false,initialized,error->profileInitFailed(profileReceiver));
                return true;}
            if(message.what==1){String json=values.getString("json");JSONObject input=new JSONObject(json);if(!input.optString("method").equals("cancel"))profileReplies.put(input.optString("id"),message.replyTo);request(json);return true;}
            if(message.what==4){String id=values.getString("id");Window window=windows.get(id);
                // The activity can publish its surface before the account has created its WebView.
                if(window==null){pendingSurfaces.put(id,Message.obtain(message));return true;}
                attachSurface(window,message);
                return true;
            }
        }catch(Exception e){if(message!=null && message.what==0)profileInitFailed(message.replyTo);android.util.Log.e("Pipimao","独立账号宿主失败",e);}
        return true;
    }));
    private void profileInitFailed(Messenger parent){
        if(parent!=null)try{parent.send(Message.obtain(null,6));}catch(RemoteException ignored){}
    }
    private void attachSurface(Window window,Message request) throws RemoteException {
        Bundle values=request.getData();
        String id=values.getString("id");
        if(Build.VERSION.SDK_INT<30){window.panel.update(values);return;}
        SurfaceControlViewHost previous=surfaces.remove(id);
        if(previous!=null)previous.release();
        if(window.web.getParent() instanceof ViewGroup parent)parent.removeView(window.web);
        SurfaceControlViewHost host=new SurfaceControlViewHost(this,getSystemService(android.hardware.display.DisplayManager.class).getDisplay(0),values.getBinder("token"));
        host.setView(window.web,values.getInt("width"),values.getInt("height"));
        surfaces.put(id,host);
        Message result=Message.obtain(null,5);
        Bundle reply=new Bundle();
        reply.putString("id",id);
        reply.putParcelable("surface",host.getSurfacePackage());
        result.setData(reply);
        request.replyTo.send(result);
    }
    PowerManager.WakeLock wakeLock;
    AiService aiService;
    final OkHttpClient client=new OkHttpClient.Builder().followRedirects(false).followSslRedirects(false)
        .retryOnConnectionFailure(false).callTimeout(30,TimeUnit.SECONDS).build();
    final class LocalBinder extends Binder{ExecutionService service(){return ExecutionService.this;}}
    @Override public IBinder onBind(Intent intent){return profileMode()?profileMessenger.getBinder():new LocalBinder();}
    @Override public void onCreate(){
        super.onCreate();instance=this;if(profileMode())return;try{DeviceSecrets.initialize();}catch(Exception error){android.util.Log.e("Pipimao","本机凭据密钥不可用",error);}profiles=new ProfileBindings(this);NotificationManager manager=getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel("execution","本地脚本运行",NotificationManager.IMPORTANCE_LOW));
        wakeLock=((PowerManager)getSystemService(POWER_SERVICE)).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK,"pipimao:execution");
        runtime=TrustedView.create(this,this::request);
        runtime.getSettings().setJavaScriptCanOpenWindowsAutomatically(false);
        runtime.loadUrl(TrustedView.ORIGIN+"/assets/runtime/index.html");
    }
    @Override public int onStartCommand(Intent intent,int flags,int id){
        if(intent!=null&&"stop".equals(intent.getAction())){
            emit("pipimaoAndroidStopAll",new JSONObject());
        }
        return START_NOT_STICKY;
    }
    void attach(MainActivity value){activity=value;if(lastState!=null)value.sendUi(lastState);}
    void foregroundChanged(MainActivity owner, boolean visible){
        if(activity==owner)try{emit("pipimaoAndroidForeground",object("visible",visible));}catch(JSONException error){throw new IllegalStateException(error);}
    }
    void detach(MainActivity value){if(activity==value){activity.websiteClip.removeAllViews();activity=null;}}
    void invokeUi(String request){
        if(!initialized){uiQueue.add(request);return;}
        try{TrustedView.deliver(runtime,"pipimaoAndroidInvoke",new JSONObject(request));}catch(Exception e){error("ui",e.getMessage());}
    }
    void reply(String id,Object value){
        if(profileMode()){profileReply(id,value,null);return;}
        try{JSONObject result=new JSONObject().put("id",id).put("value",value==null?JSONObject.NULL:value);TrustedView.deliver(runtime,"pipimaoAndroidNativeReceive",result);}catch(Exception ignored){}
    }
    void error(String id,String message){
        if(profileMode()){profileReply(id,null,message==null||message.isEmpty()?"网页执行结果未确认，请核对当前页面":message);return;}
        try{TrustedView.deliver(runtime,"pipimaoAndroidNativeReceive",new JSONObject().put("id",id).put("error",message==null?"原生操作失败":message));}catch(Exception ignored){}
    }
    void profileReply(String id,Object value,String error){
        Messenger target=profileReplies.remove(id);if(target==null)return;
        try{Message message=Message.obtain(null,2);Bundle data=new Bundle();data.putString("json",error==null?object("id",id,"value",value==null?JSONObject.NULL:value).toString():object("id",id,"error",error).toString());message.setData(data);ProfileTransport.send(target,message);}catch(Exception ignored){}
    }
    void emit(String name,JSONObject value){
        if(!profileMode()){TrustedView.deliver(runtime,name,value);return;}
        if(profileReceiver==null)return;
        try{Message message=Message.obtain(null,3);Bundle data=new Bundle();data.putString("name",name);data.putString("json",value.toString());message.setData(data);ProfileTransport.send(profileReceiver,message);}catch(Exception ignored){}
    }
    android.webkit.CookieManager cookieManager(String profile){return profileMode()?android.webkit.CookieManager.getInstance():ProfileStore.getInstance().getOrCreateProfile(profile).getCookieManager();}
    JSONObject object(Object...values)throws JSONException{JSONObject result=new JSONObject();for(int i=0;i<values.length;i+=2)result.put((String)values[i],values[i+1]);return result;}
    void request(String text){
        String id="unknown";
        try{
            JSONObject request=new JSONObject(text);id=request.optString("id");final String requestId=id;String method=request.optString("method");JSONObject d=request.optJSONObject("data");if(d==null)d=new JSONObject();
            if(!profileMode()&&profiles.route(requestId,method,d))return;
            switch(method){
                case "ai.load", "ai.save", "ai.request" -> {
                    if(profileMode())throw new IllegalStateException("AI 请求由主应用发起");
                    if(aiService==null)aiService=new AiService(this);
                    aiService.request(id,method,d);
                }
                case "account.load", "account.save", "account.request" -> {
                    if(profileMode())throw new IllegalStateException("账号请求只能由应用发起");
                    if(accountService==null)accountService=new AccountService(this);
                    accountService.request(id,method,d);
                }
                case "initialize" -> {
                    JSONObject saved=null;File file=new File(getFilesDir(),"state.json");if(file.exists())saved=new JSONObject(new String(Files.readAllBytes(file.toPath()),StandardCharsets.UTF_8));
                    boolean isolated=WebViewFeature.isFeatureSupported(WebViewFeature.JS_INJECTION_IN_FRAME_AND_WORLD),profiles=WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE);
                    android.content.pm.PackageInfo provider=WebView.getCurrentWebViewPackage();
                    reply(id,object("foreground",activity!=null&&activity.foreground,"data",saved==null?JSONObject.NULL:saved,"debug",BuildConfig.DEBUG,"userAgent",WebSettings.getDefaultUserAgent(this),"downloadPath",android.os.Environment.getExternalStoragePublicDirectory(android.os.Environment.DIRECTORY_DOWNLOADS).getAbsolutePath()+"/皮皮猫","legacyDownloadPath",getExternalFilesDir(android.os.Environment.DIRECTORY_DOWNLOADS).getAbsolutePath(),"capabilities",object("browser",true,"isolated",isolated,"profiles",true,"legacyDom",!isolated&&WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER),"plugins",profiles,"webViewVersion",provider==null?"":provider.versionName)));
                }
                case "storage.write" -> {File file=new File(getFilesDir(),"state.json"),tmp=new File(getFilesDir(),"state.json.tmp");Files.write(tmp.toPath(),d.getJSONObject("data").toString().getBytes(StandardCharsets.UTF_8));Files.move(tmp.toPath(),file.toPath(),java.nio.file.StandardCopyOption.REPLACE_EXISTING,java.nio.file.StandardCopyOption.ATOMIC_MOVE);reply(id,null);}
                case "ui.publish" -> {lastState=d;initialized=true;if(activity!=null)activity.sendUi(d);for(String queued:new ArrayList<>(uiQueue))invokeUi(queued);uiQueue.clear();reply(id,null);}
                case "ui.reply" -> {if(activity!=null)activity.sendUi(d);reply(id,null);}
                case "ui.fatal" -> {android.util.Log.e("Pipimao",d.optString("message"));reply(id,null);}
                case "tasks.active" -> {active(d.optBoolean("active"),d.optBoolean("awake",true));reply(id,null);}
                case "timer.schedule" -> {String key=d.getString("timer");long delay=Math.max(1,d.optLong("delay"));Runnable action=()->{timers.remove(key);TrustedView.deliver(runtime,"pipimaoAndroidTimer",JSONObject.quote(key));};Runnable old=timers.put(key,action);if(old!=null)main.removeCallbacks(old);main.postDelayed(action,delay);}
                case "timer.cancel" -> {Runnable action=timers.remove(d.getString("timer"));if(action!=null)main.removeCallbacks(action);}
                case "http" -> http(id,d);
                case "ocr.recognize" -> {if(ocr==null)ocr=new NativeOcr(this);ocr.recognize(id,d);}
                case "download" -> {if(downloads==null)downloads=new AccountDownloads(this);downloads.action(d);reply(id,null);}
                case "download.confirm" -> {if(activity==null)throw new IllegalStateException("请返回应用确认下载");activity.confirmDownload(id,d);}
                case "download.localConfirm" -> {if(activity==null)throw new IllegalStateException("系统下载目录不可用，请返回应用选择保存位置");activity.confirmLocalDownload(id,d);}
                case "library.confirmClear" -> {
                    if(activity==null)throw new IllegalStateException("请返回应用确认清空");
                    String label=d.optString("kind").equals("history")?"浏览历史":"书签";
                    String message="清空本机全部"+label+"？";
                    new android.app.AlertDialog.Builder(activity).setMessage(message)
                        .setPositiveButton("清空",(dialog,which)->reply(requestId,true))
                        .setNegativeButton("取消",(dialog,which)->reply(requestId,false))
                        .setOnCancelListener(dialog->reply(requestId,false)).show();
                }
                case "download.view" -> {if(activity==null)throw new IllegalStateException("请先返回应用查看文件");activity.viewDownload(d);reply(id,null);}
                case "web.print" -> {Window w=window(d);webUrl(w.web.getUrl());if(profileSlot<0||profileSlot>=100)throw new IllegalStateException("打印账号空间无效");startActivity(new Intent().setClassName(this,ExecutionService.class.getPackage().getName()+".ProfilePrintActivity"+profileSlot).putExtra("windowId",w.id).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));reply(id,null);}
                case "activity.action" -> {if(activity==null)throw new IllegalStateException("请先返回应用");if(!d.optString("action").equals("fullscreen"))throw new IllegalArgumentException("未知系统操作");activity.fullscreen();reply(id,null);}
                case "plugin.run" -> {String job=d.getString("job");if(plugins.containsKey(job))throw new IllegalStateException("插件已在执行");plugins.put(job,new PluginSandbox(this,id,d));}
                case "plugin.reply" -> {PluginSandbox plugin=plugins.get(d.getString("job"));if(plugin!=null)plugin.response(d);reply(id,null);}
                case "plugin.close" -> {PluginSandbox plugin=plugins.remove(d.getString("job"));if(plugin!=null)plugin.close();reply(id,null);}
                case "cookies.header" -> {String profile=d.getString("profile"),url=d.getString("url");if(profileMode()&&accountProxy!=null&&!accountProxy.saved.optString("server").isEmpty())throw new IllegalStateException("BROWSER_REQUIRED: 当前账号的代理通过浏览器执行");if(profileMode()||WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)){String value=cookieManager(profile).getCookie(url);reply(id,value==null?"":value);}else{List<String> values=jar(profile).get(new URI(url),Map.of()).get("Cookie");reply(id,values==null?"":String.join("; ",values));}}
                case "cookies.accept" -> {String profile=d.getString("profile"),url=d.getString("url");JSONArray values=d.getJSONArray("values");if(values.length()>100)throw new IllegalArgumentException("Cookie 响应超过数量限制");for(int i=0;i<values.length();i++)if(values.getString(i).length()>8192)throw new IllegalArgumentException("Cookie 响应超过大小限制");android.webkit.CookieManager jar=cookieManager(profile);if(values.length()==0){reply(id,null);break;}java.util.concurrent.atomic.AtomicInteger remaining=new java.util.concurrent.atomic.AtomicInteger(values.length());for(int i=0;i<values.length();i++)jar.setCookie(url,values.getString(i),accepted->{if(remaining.decrementAndGet()==0){jar.flush();reply(requestId,null);}});}

                case "cookies.clear" -> {String profile=d.getString("profile");if(profileMode()||WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE))cookieManager(profile).removeAllCookies(value->reply(requestId,null));else{jar(profile).getCookieStore().removeAll();reply(id,null);}}
                case "web.create" -> {
                    String key=d.getString("id");
                    if(!windows.containsKey(key))windows.put(key,new Window(key,d));
                    Message surface=pendingSurfaces.remove(key);
                    if(surface!=null)attachSurface(windows.get(key),surface);
                    reply(id,null);
                }
                case "web.layout" -> {Window w=windows.get(d.optString("id"));if(activity!=null)activity.display(w==null?null:w.web,d.getJSONObject("layout"),d.getJSONObject("panel"));reply(id,null);}
                case "web.navigate","web.reload","web.history" -> {Window w=window(d);if(w.waiting!=null)throw new IllegalStateException("当前窗口已有导航，未重复执行");w.waiting=id;w.navigationStarted=false;
                    if(method.equals("web.navigate"))w.web.loadUrl(webUrl(d.getString("url")));
                    if(method.equals("web.reload"))w.reload();
                    if(method.equals("web.history"))w.history(d.getInt("offset"));

                }
                case "web.record.control" -> {window(d).recordControl(requestId,d);}
                case "web.execute" -> {Window w=window(d);if(d.optString("world").equals("isolated")){
                    if(w.proxy==null||!w.isolatedReady)throw new IllegalStateException("WEB_DOCUMENT_NOT_READY");
                    final String key=id;w.proxy.executeJavaScript(d.getString("code"),new WebViewOutcomeReceiver<String,JavaScriptExecutionException>(){public void onResult(String value){try{reply(key,new JSONTokener(value).nextValue());}catch(Exception e){error(key,e.getMessage());}}public void onError(JavaScriptExecutionException e){error(key,e.getMessage());}});
                }else{if(d.optString("world").equals("legacy-dom")&&(!w.legacyDom||!w.legacyReady))throw new IllegalStateException("WEB_DOCUMENT_NOT_READY");
                final String key=id;w.web.evaluateJavascript(d.getString("code"),value->{try{reply(key,new JSONTokener(value).nextValue());}catch(Exception e){error(key,e.getMessage());}});}}
                case "web.capture" -> {
                    Window w=window(d);
                    JSONObject rect=d.optJSONObject("rect"),selection=d.optJSONObject("selection");
                    if(w.web.isAttachedToWindow() && w.web.isShown()){
                        // A committed navigation may precede its first drawable frame.
                        w.web.postVisualStateCallback(0,new WebView.VisualStateCallback(){
                            @Override public void onComplete(long ignored){
                                if(profileMode()&&!profileReplies.containsKey(requestId))return;
                                try {
                                    if(windows.get(w.id)!=w)throw new IOException("截图时网页已关闭");
                                    reply(requestId,capture(w.web,rect,selection));
                                } catch(Exception e){error(requestId,e.getMessage());}
                            }
                        });
                        w.web.invalidate();
                    }else reply(id,capture(w.web,rect,selection));
                }
                case "web.renderState" -> {
                    if(!BuildConfig.DEBUG)throw new IllegalStateException("仅调试构建可读取渲染诊断");
                    WebView view=window(d).web;
                    reply(id,object("attached",view.isAttachedToWindow(),"shown",view.isShown(),
                        "windowVisibility",view.getWindowVisibility(),"hardware",view.isHardwareAccelerated(),
                        "hasSurfaceHost",surfaces.containsKey(d.optString("id"))));
                }
                case "web.close" -> {
                    String key=d.getString("id");
                    pendingSurfaces.remove(key);
                    if(Build.VERSION.SDK_INT>=30){SurfaceControlViewHost surface=surfaces.remove(key);if(surface!=null)surface.release();}
                    Window w=windows.remove(key);if(w!=null&&w.panel!=null)w.panel.close();
                    if(w!=null){if(w.web.getParent() instanceof ViewGroup group)group.removeView(w.web);w.web.destroy();}
                    reply(id,null);
                }
                case "web.action" -> {Window w=window(d);switch(d.optString("action")){case "back"->w.history(-1);case "forward"->w.history(1);case "reload"->w.reload();case "stop"->{w.web.stopLoading();w.resend=false;}}reply(id,null);}
                case "web.find" -> {Window w=window(d);if(d.optBoolean("next"))w.web.findNext(d.optBoolean("forward",true));else {w.findQuery=d.optString("text");if(w.findQuery.isEmpty())w.web.clearMatches();else w.web.findAllAsync(w.findQuery);}reply(id,null);}
                case "web.zoom" -> {window(d).web.getSettings().setTextZoom((int)Math.round(d.optDouble("zoom",1)*100));reply(id,null);}
                case "web.mobile" -> {window(d).web.getSettings().setUseWideViewPort(!d.optBoolean("mobile"));reply(id,null);}
                case "web.ua" -> {window(d).web.getSettings().setUserAgentString(d.optString("ua").isEmpty()?null:d.getString("ua"));reply(id,null);}
                case "web.tap" -> {Window w=window(d);float scale=w.web.getScale(),x=(float)d.getDouble("x")*scale,y=(float)d.getDouble("y")*scale;long time=SystemClock.uptimeMillis();MotionEvent down=MotionEvent.obtain(time,time,MotionEvent.ACTION_DOWN,x,y,0),up=MotionEvent.obtain(time,time+20,MotionEvent.ACTION_UP,x,y,0);try{w.web.dispatchTouchEvent(down);w.web.dispatchTouchEvent(up);}finally{down.recycle();up.recycle();}reply(id,null);}
                case "web.clear" -> {String kind=d.optString("kind");for(Window w:windows.values())if(kind.equals("cache"))w.web.clearCache(true);else if(kind.equals("cookies"))cookieManager("").removeAllCookies(null);reply(id,null);}
                case "notice" -> {if(activity!=null)android.widget.Toast.makeText(activity,d.optString("text"),android.widget.Toast.LENGTH_LONG).show();reply(id,null);}
                case "profile.ready" -> reply(id,null);
                case "proxy.get" -> reply(id,accountProxy.settings());
                case "proxy.set" -> {if(!profileMode())throw new IllegalStateException("代理必须在独立账号进程内应用");accountProxy.apply(d,!d.optBoolean("private"),()->{proxyAuthTried.clear();try{reply(requestId,accountProxy.settings());}catch(Exception e){error(requestId,e.getMessage());}},failure->error(requestId,failure.getMessage()));}
                case "web.auth" -> {HttpAuthHandler handler=authHandlers.remove(d.getString("id"));JSONObject value=d.optJSONObject("value");if(handler!=null){if(value==null)handler.cancel();else handler.proceed(value.getString("username"),value.getString("password"));}reply(id,null);}

                case "files.installConverted" -> reply(id,ImportedScripts.install(this,d));
                case "files.removeConverted" -> {ImportedScripts.remove(this,d.getString("root"));reply(id,null);}
                case "files.choose","files.export","files.downloadPath","files.download","library.import","library.export" -> {if(activity==null)throw new IllegalStateException("请先返回应用选择文件");activity.files.open(requestId,method,d);}
                case "files.read" -> {
                    String input=d.getString("file");
                    if(input.matches("^[A-Za-z]:.*")||input.contains("\\"))throw new IOException("脚本路径来自其他设备，请在本机重新选择文件或导入保留相对路径的文件夹");
                    File root=new File(getFilesDir(),"scripts").getCanonicalFile(),file=new File(input);
                    if(!file.isAbsolute()){String parent=d.optString("parent");if(parent.isEmpty())throw new IOException("请选择完整脚本路径");file=new File(new File(parent).getParentFile(),input);}
                    file=file.getCanonicalFile();
                    if(!file.toPath().startsWith(root.toPath())||!file.isFile())throw new IOException("脚本路径没有本机文件授权或文件不存在，请重新导入");
                    boolean plugin=d.optString("kind").equals("plugin");String name=file.getName().toLowerCase(Locale.ROOT);
                    if(plugin?!name.endsWith(".js")&&!name.endsWith(".zdjs"):!name.endsWith(".json"))throw new IOException("请选择 JSON 脚本或明文 JS 插件");
                    long limit=plugin?256*1024:1024*1024;if(file.length()>limit)throw new IOException("脚本文件超过大小预算");
                    byte[] bytes=Files.readAllBytes(file.toPath());if(bytes.length>limit)throw new IOException("脚本文件超过大小预算");
                    reply(id,object("text",ActivityFiles.text(bytes),"filePath",file.getAbsolutePath(),"name",file.getName(),"bytes",bytes.length));
                }
                case "cancel" -> {String key=d.getString("id");if(aiService!=null)aiService.cancel(key);if(ocr!=null)ocr.cancel(key);if(!profileMode())for(ProfileBindings.Connection connection:profiles.profiles.values())connection.send("cancel-"+UUID.randomUUID(),"cancel",d);else profileReplies.remove(key);for(PluginSandbox plugin:new ArrayList<>(plugins.values()))if(plugin.request.equals(key)){plugins.remove(plugin.job);plugin.close();}Call call=calls.remove(key);if(call!=null)call.cancel();for(Window w:windows.values())if(key.equals(w.waiting)){w.web.stopLoading();w.waiting=null;w.resend=false;} }
                case "runtime.crashed" -> {for(Call call:calls.values())call.cancel();calls.clear();active(false);stopSelf();}
                default -> throw new UnsupportedOperationException("Android 宿主能力尚未完成："+method);
            }
        }catch(Exception e){for(Window w:windows.values())if(id.equals(w.waiting)){w.waiting=null;w.resend=false;}error(id,e.getMessage());}
    }
    java.net.CookieManager jar(String profile){return httpCookies.computeIfAbsent(profile,key->new java.net.CookieManager(null,java.net.CookiePolicy.ACCEPT_ORIGINAL_SERVER));}
    Window window(JSONObject data)throws Exception{Window value=windows.get(data.getString("id"));if(value==null)throw new IllegalStateException("网页窗口不存在");return value;}
    String webUrl(String value)throws Exception{URI uri=new URI(value);if(!Set.of("http","https").contains(uri.getScheme())||uri.getUserInfo()!=null)throw new IllegalArgumentException("仅支持不含账号密码的 HTTP(S) 地址");return value;}
    void http(String id,JSONObject d)throws Exception{
        String url=webUrl(d.getString("url")),method=d.getString("method");Request.Builder builder=new Request.Builder().url(url);JSONObject headers=d.getJSONObject("headers");
        for(String name:keys(headers))if(!Set.of("accept-encoding","host","content-length","connection").contains(name.toLowerCase(Locale.ROOT)))builder.header(name,headers.getString(name));
        byte[] body=Base64.decode(d.optString("bodyBase64",""),Base64.DEFAULT);
        if(!Set.of("GET","POST","PUT","PATCH","DELETE","HEAD").contains(method))throw new IllegalArgumentException("HTTP 方法不受支持");
        builder.method(method,Set.of("POST","PUT","PATCH").contains(method)||(method.equals("DELETE")&&d.has("bodyBase64"))?RequestBody.create(body,null):null);
        Call call=client.newCall(builder.build());calls.put(id,call);int limit=d.optInt("maxResponseBytes",2*1024*1024);
        io.execute(()->{try(Response response=call.execute()){
            ByteArrayOutputStream bytes=new ByteArrayOutputStream();byte[] block=new byte[8192];int count;InputStream stream=response.body()==null?new ByteArrayInputStream(new byte[0]):response.body().byteStream();
            while((count=stream.read(block))!=-1){if(bytes.size()+count>limit)throw new IOException("HTTP 响应超过大小预算");bytes.write(block,0,count);}
            JSONObject h=new JSONObject();for(String name:response.headers().names())h.put(name.toLowerCase(Locale.ROOT),new JSONArray(response.headers(name)));
            JSONObject value=object("status",response.code(),"headers",h,"bodyBase64",Base64.encodeToString(bytes.toByteArray(),Base64.NO_WRAP));
            main.post(()->reply(id,value));
        }catch(Exception e){main.post(()->error(id,e.getMessage()));}finally{calls.remove(id);}});
    }
    Object capture(WebView web,JSONObject rect,JSONObject selection)throws Exception{
        int width=web.getWidth(),height=web.getHeight();
        if(width<=0||height<=0){
            width=getResources().getDisplayMetrics().widthPixels;
            height=getResources().getDisplayMetrics().heightPixels;
            web.layout(0,0,width,height);
        }
        int x=0,y=0,right=width,bottom=height;
        if(selection!=null){
            boolean point=selection.has("point");
            JSONArray values=selection.getJSONArray(point?"point":"region");
            double left=values.getDouble(0),top=values.getDouble(1);
            x=Math.min(width-1,(int)Math.floor(width*left/100));
            y=Math.min(height-1,(int)Math.floor(height*top/100));
            right=point?x+1:Math.min(width,(int)Math.ceil(width*(left+values.getDouble(2))/100));
            bottom=point?y+1:Math.min(height,(int)Math.ceil(height*(top+values.getDouble(3))/100));
        }else if(rect!=null){
            double scale=web.getScale(),left=rect.getDouble("x"),top=rect.getDouble("y");
            x=Math.max(0,(int)Math.ceil(left*scale));
            y=Math.max(0,(int)Math.ceil(top*scale));
            right=Math.min(width,(int)Math.floor((left+rect.getDouble("width"))*scale));
            bottom=Math.min(height,(int)Math.floor((top+rect.getDouble("height"))*scale));
        }
        if(x<0||y<0||right<=x||bottom<=y)throw new IOException("截图目标已离开网页可见范围");
        if((long)(right-x)*(bottom-y)>8_000_000)throw new IOException("截图超过大小预算");
        Bitmap image=WebFrame.capture(web,x,y,right-x,bottom-y);
        try {
            ByteArrayOutputStream out=new ByteArrayOutputStream();
            if(!image.compress(Bitmap.CompressFormat.PNG,100,out))throw new IOException("截图编码失败");
            String url="data:image/png;base64,"+Base64.encodeToString(out.toByteArray(),Base64.NO_WRAP);
            if(selection==null)return url;
            return object("image",url,"crop",object("x",x,"y",y,"fullWidth",width,"fullHeight",height));
        }finally{image.recycle();}
    }
    void active(boolean active){active(active,active);}
    void active(boolean active,boolean awake){
        if(active&&!foreground){Intent stop=new Intent(this,ExecutionService.class).setAction("stop");PendingIntent action=PendingIntent.getService(this,1,stop,PendingIntent.FLAG_IMMUTABLE);Notification notice=new Notification.Builder(this,"execution").setSmallIcon(android.R.drawable.ic_media_play).setContentTitle("皮皮猫本地任务正在运行").setContentText("点击停止可终止脚本和下载任务").setOngoing(true).addAction(new Notification.Action.Builder(null,"停止任务",action).build()).build();startService(new Intent(this,ExecutionService.class));startForeground(1,notice);foreground=true;}
        if(active){if(awake&&!wakeLock.isHeld())wakeLock.acquire();if(!awake&&wakeLock.isHeld())wakeLock.release();}
        if(!active&&foreground){if(wakeLock.isHeld())wakeLock.release();stopForeground(STOP_FOREGROUND_REMOVE);foreground=false;stopSelf();}
    }
    final class Window {
        final String id,profile;final boolean privateMode; final WebView web; JavaScriptReplyProxy proxy;String waiting,recordingToken="",recordWaiting,findQuery="";boolean recordClosing=false,resend=false,navigationStarted=false;
        LegacyWindowPanel panel;
        boolean legacyDom,legacyReady,isolatedReady;
        int documentGeneration;
        String legacyScript;
        long lastInput;
        int captureBudget;
        final Map<String,String> requestMethods=Collections.synchronizedMap(new LinkedHashMap<>());
        void requested(WebResourceRequest request){synchronized(requestMethods){String url=request.getUrl().toString(),old=requestMethods.get(url),method=request.getMethod();requestMethods.put(url,old==null||old.equals(method)?method:"UNKNOWN");while(requestMethods.size()>256)requestMethods.remove(requestMethods.keySet().iterator().next());}}
        void reload(){
            resend=true;
            web.reload();
        }
        boolean hasHistory(int offset){
            WebBackForwardList entries=web.copyBackForwardList();
            int index=entries.getCurrentIndex()+offset;
            return index>=0&&index<entries.getSize();
        }
        void history(int offset)throws Exception{
            if(!hasHistory(offset))throw new IllegalArgumentException("没有相应历史记录");
            if(web.canGoBackOrForward(offset)){
                web.goBackOrForward(offset);
            }else if(proxy!=null){
                // The toolbar can skip script-created entries. The DOM History API
                // traverses the requested entry in Chromium's own session history.
                if(offset!=-1&&offset!=1)throw new IllegalArgumentException("无效的历史方向");
                final String request=waiting;
                proxy.executeJavaScript("history.go("+offset+")",new WebViewOutcomeReceiver<String,JavaScriptExecutionException>(){
                    public void onResult(String value){}
                    public void onError(JavaScriptExecutionException e){
                        if(request!=null&&request.equals(waiting)){waiting=null;error(request,e.getMessage());}
                    }
                });
            }else throw new IllegalStateException("网页尚未就绪，无法切换历史记录");
        }
        Window(String id,JSONObject options)throws Exception{
            this.id=id;
            profile=options.getString("profile");privateMode=options.optBoolean("private");
            if(!profileMode())throw new IllegalStateException("网页必须在独立账号进程中创建");
            web=new WebView(ExecutionService.this);
            if(Build.VERSION.SDK_INT<30)panel=new LegacyWindowPanel(web);
            web.setDownloadListener((url,ua,disposition,mime,length)->{try{if(downloads==null)downloads=new AccountDownloads(ExecutionService.this);downloads.offered(this,url,ua,disposition,mime,length,requestMethods.getOrDefault(url,"UNKNOWN"));if(waiting!=null){String request=waiting;waiting=null;event(true);reply(request,null);}}catch(Exception error){try{emit("pipimaoAndroidNotice",object("text","无法开始下载："+error.getMessage()));}catch(Exception ignored){}}});
            web.setFindListener((index,matches,done)->{if(done)try{emit("pipimaoAndroidFind",object("id",id,"query",findQuery,"index",index,"matches",matches));}catch(Exception ignored){}});
            WebSettings s=web.getSettings();s.setJavaScriptEnabled(true);s.setDomStorageEnabled(true);s.setAllowFileAccess(false);s.setAllowContentAccess(false);s.setTextZoom(100);s.setMediaPlaybackRequiresUserGesture(true);s.setSupportMultipleWindows(false);
            s.setUseWideViewPort(!options.optBoolean("mobile",true));
            s.setTextZoom((int)Math.round(options.optDouble("zoom",1)*100));
            if(!options.optString("ua").isEmpty())s.setUserAgentString(options.getString("ua"));
            if(!profileMode()&&WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE))WebViewCompat.setProfile(web,options.getString("profile"));
            if(WebViewFeature.isFeatureSupported(WebViewFeature.JS_INJECTION_IN_FRAME_AND_WORLD)){
                JavaScriptExecutionWorld world=WebViewCompat.getExecutionWorld(web,"pipimao-script");
                WebViewCompat.addWebMessageListener(web,"PipimaoDom",Set.of("*"),world,(v,message,origin,main,reply)->{if(main)recordMessage(message.getData(),reply);});
                String recorder=readAsset("runtime/recorder.js");
                WebViewCompat.addJavaScriptOnEvent(web,recorder,WebViewCompat.INJECTION_EVENT_DOCUMENT_START,Set.of("*"),world);
            }
            else if(WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)){
                legacyDom=true;
                legacyScript=readAsset("runtime/legacy-page.js");
                WebViewCompat.addWebMessageListener(web,"PipimaoCapture",Set.of("*"),(view,msg,origin,mainFrame,sender)->{
                    if(!mainFrame||!("https".equals(origin.getScheme())||"http".equals(origin.getScheme()))||recordingToken.isEmpty()||!legacyReady)return;
                    try{
                        String text=msg.getData();if(text==null||text.length()>65536)return;
                        JSONObject payload=new JSONObject(text);
                        if(payload.optBoolean("flushed")&&recordWaiting!=null){
                            String done=recordWaiting;recordWaiting=null;
                            if(recordClosing){recordingToken="";recordClosing=false;}reply(done,null);return;
                        }
                        if(captureBudget<=0||SystemClock.uptimeMillis()-lastInput>5000)return;
                        String type=payload.optJSONObject("step")==null?"":payload.getJSONObject("step").optString("type");
                        if(!payload.has("warning")&&!type.equals("click-text")&&!type.equals("submit-form"))return;
                        captureBudget--;
                        emit("pipimaoAndroidRecordingEvent",object("id",id,"channel","recorder:event","args",new JSONArray().put(recordingToken).put(payload)));
                    }catch(Exception ignored){}
                });
                web.setOnTouchListener((v,e)->{if(e.getActionMasked()==MotionEvent.ACTION_DOWN||e.getActionMasked()==MotionEvent.ACTION_UP){lastInput=SystemClock.uptimeMillis();captureBudget=6;}return false;});
                web.setOnKeyListener((v,key,e)->{lastInput=SystemClock.uptimeMillis();captureBudget=6;return false;});
            }
            final String windowNavigation=readAsset("runtime/window-navigation.js");
            final boolean earlyNavigation=WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT);
            if(earlyNavigation)WebViewCompat.addDocumentStartJavaScript(web,windowNavigation,Set.of("*"));
            web.setWebChromeClient(new WebChromeClient(){@Override public void onReceivedTitle(WebView v,String title){event(false);}});
            web.setWebViewClient(new WebViewClient(){
                @Override public WebResourceResponse shouldInterceptRequest(WebView v,WebResourceRequest request){
                    requested(request);
                    String url=request.getUrl().toString();rememberHost(request.getUrl().getHost());if(!url.startsWith("http://")&&!url.startsWith("https://"))return blocked();
                    if(url.startsWith(TrustedView.ORIGIN))return blocked();
                    return null;
                }
                @Override public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest r){requested(r);String scheme=r.getUrl().getScheme();return !("http".equals(scheme)||"https".equals(scheme))||r.getUrl().toString().startsWith(TrustedView.ORIGIN);}
                @Override public void onPageStarted(WebView v,String url,Bitmap icon){navigationStarted=true;proxy=null;documentGeneration++;legacyReady=false;isolatedReady=false;if(!earlyNavigation)v.evaluateJavascript(windowNavigation,null);event(false,true);}
                @Override public void onFormResubmission(WebView v,Message dontResend,Message allowResend){
                    boolean allowed=resend;resend=false;
                    if(allowed)allowResend.sendToTarget();else {dontResend.sendToTarget();if(waiting!=null){String key=waiting;waiting=null;error(key,"历史表单页需要重新提交，请明确刷新后重试；未自动重发");}}
                }
                @Override public void onPageFinished(WebView v,String url){if(url.equals(web.getUrl())){
                    if(legacyDom){int generation=documentGeneration;
                        String start=recordingToken.isEmpty()?"":";globalThis.pipimaoCompatRecord('start')";
                        web.evaluateJavascript(legacyScript+start+";true",value->{
                            if(generation!=documentGeneration)return;
                            legacyReady="true".equals(value);finishNavigation();
                        });
                    }else finishNavigation();
                }}
                @Override public void onReceivedHttpAuthRequest(WebView v,HttpAuthHandler handler,String host,String realm){
                    String proxyHost=accountProxy==null?null:accountProxy.host(),key=host+"|"+realm;
                    if(proxyHost!=null&&proxyHost.equalsIgnoreCase(host)&&mayAuthenticateProxy(proxyHost)&&!accountProxy.saved.optString("username").isEmpty()&&!accountProxy.password.isEmpty()&&proxyAuthTried.size()<256&&proxyAuthTried.add(key)){
                        handler.proceed(accountProxy.saved.optString("username"),accountProxy.password);return;
                    }
                    if(authHandlers.size()>=10){handler.cancel();return;}String request=UUID.randomUUID().toString();authHandlers.put(request,handler);
                    try{emit("pipimaoAndroidAuth",object("id",request,"windowId",id,"host",host,"realm",realm,"proxy",proxyHost!=null&&proxyHost.equalsIgnoreCase(host)));}catch(Exception e){handler.cancel();authHandlers.remove(request);}
                }
                @Override public void onReceivedError(WebView v,WebResourceRequest r,WebResourceError e){if(r.isForMainFrame()&&waiting!=null){String key=waiting;waiting=null;error(key,"网页加载失败："+e.getErrorCode());}}
                @Override public boolean onRenderProcessGone(WebView v,RenderProcessGoneDetail detail){if(waiting!=null)error(waiting,"网页进程已退出");waiting=null;try{emit("pipimaoAndroidWebsite",object("id",id,"state",object("loading",false,"error","网页进程已退出，请重新打开页面")));}catch(Exception ignored){}windows.remove(id);web.destroy();return true;}
            });
            web.layout(0,0,getResources().getDisplayMetrics().widthPixels,getResources().getDisplayMetrics().heightPixels);
        }
        void finishNavigation(){
            resend=false;
            event(true);
            if(waiting!=null){String key=waiting;waiting=null;reply(key,null);}
        }
        void recordControl(String request,JSONObject data)throws Exception{
            if(legacyDom){
                String command=data.getString("command"),token=data.getString("token");
                if(!Set.of("start","finish","flush","discard").contains(command))throw new IllegalArgumentException("录制命令无效");
                if(!command.equals("start")&&!token.equals(recordingToken))throw new IllegalStateException("录制已失效");
                if(!legacyReady)throw new IllegalStateException("请等待网页加载后再操作录制");
                boolean starting=command.equals("start");
                if(starting)recordingToken=token;
                else{
                    recordWaiting=request;recordClosing=!command.equals("flush");
                    lastInput=SystemClock.uptimeMillis();captureBudget=1;
                    main.postDelayed(()->{if(request.equals(recordWaiting)){
                        recordWaiting=null;if(recordClosing){recordingToken="";recordClosing=false;}
                        error(request,"最后一个录制动作未确认，请检查预览");
                    }},1200);
                }
                web.evaluateJavascript("globalThis.pipimaoCompatRecord("+JSONObject.quote(command)+");true",value->{
                    if(starting){
                        if("true".equals(value))reply(request,null);
                        else{recordingToken="";error(request,"网页录制器未就绪");}
                    }
                });
                return;
            }
            if(proxy==null)throw new IllegalStateException("隔离录制世界尚未就绪");
            String command=data.getString("command"),token=data.getString("token");
            if(command.equals("start")){recordingToken=token;proxy.postMessage(object("channel","recorder:control","value",object("command",command,"token",token)).toString());reply(request,null);return;}
            if(!recordingToken.equals(token))throw new IllegalStateException("录制已失效");
            recordWaiting=request;proxy.postMessage(object("channel","recorder:control","value",object("command",command,"token",token)).toString());
            recordClosing=!command.equals("flush");
        }
        void recordMessage(String text,JavaScriptReplyProxy source){
            try{
                boolean firstReady=proxy!=source;
                if("ready".equals(text)){if(proxy==null)proxy=source;if(firstReady&&!recordingToken.isEmpty())source.postMessage(object("channel","recorder:control","value",object("command","start","token",recordingToken)).toString());return;}
                if(text==null||text.length()>256*1024)return;JSONObject message=new JSONObject(text);
                if("document-loaded".equals(message.optString("type"))){
                    if(message.optString("url").equals(web.getUrl())){
                        proxy=source;isolatedReady=true;
                        if(waiting!=null&&navigationStarted)finishNavigation();
                    }
                    return;
                }
                if(!message.optString("type").equals("recorder"))return;
                String channel=message.optString("channel");
                if(channel.equals("recorder:ready")){source.postMessage(object("invoke",message.getString("invoke"),"value",recordingToken).toString());return;}
                JSONArray args=message.optJSONArray("args");if(args==null)return;
                if(channel.equals("recorder:flushed")){if(!recordingToken.equals(args.optString(0)))return;if(recordClosing){recordingToken="";recordClosing=false;}if(recordWaiting!=null){String request=recordWaiting;recordWaiting=null;reply(request,null);}return;}
                if(recordingToken.isEmpty()||!recordingToken.equals(args.optString(0))||!Set.of("recorder:event","recorder:canvas").contains(channel))return;
                message.put("id",id);emit("pipimaoAndroidRecordingEvent",message);
            }catch(Exception ignored){}
        }
        void event(boolean loaded){event(loaded,false);}
        void event(boolean loaded,boolean started){try{emit("pipimaoAndroidWebsite",object("id",id,"loaded",loaded,"started",started,"back",hasHistory(-1),"forward",hasHistory(1),"state",object("url",web.getUrl()==null?"":web.getUrl(),"title",web.getTitle()==null?"":web.getTitle(),"mode","web","loading",!loaded)));}catch(Exception ignored){}}
    }
    String readAsset(String name)throws IOException{try(InputStream in=getAssets().open(name);ByteArrayOutputStream out=new ByteArrayOutputStream()){byte[] buffer=new byte[8192];int count;while((count=in.read(buffer))!=-1)out.write(buffer,0,count);return out.toString("UTF-8");}}
    static WebResourceResponse blocked(){return new WebResourceResponse("text/plain","UTF-8",403,"Forbidden",Map.of(),new ByteArrayInputStream(new byte[0]));}
    static List<String> keys(JSONObject value){ArrayList<String> result=new ArrayList<>();value.keys().forEachRemaining(result::add);return result;}
    static List<String> strings(JSONArray array)throws JSONException{ArrayList<String> list=new ArrayList<>();for(int i=0;i<array.length();i++)list.add(array.getString(i));return list;}
    @Override public boolean onUnbind(Intent intent){if(profileMode())stopSelf();return false;}
    @Override public void onDestroy(){if(downloads!=null)downloads.close();if(ocr!=null)ocr.close();for(Call call:calls.values())call.cancel();for(Runnable timer:timers.values())main.removeCallbacks(timer);for(PluginSandbox plugin:plugins.values())plugin.close();plugins.clear();for(Window w:windows.values()){if(w.panel!=null)w.panel.close();w.web.destroy();}windows.clear();if(Build.VERSION.SDK_INT>=30)for(SurfaceControlViewHost surface:surfaces.values())surface.release();surfaces.clear();if(profiles!=null)profiles.close();if(runtime!=null)runtime.destroy();if(wakeLock!=null&&wakeLock.isHeld())wakeLock.release();io.shutdownNow();super.onDestroy();if(profileMode())android.os.Process.killProcess(android.os.Process.myPid());}
}
