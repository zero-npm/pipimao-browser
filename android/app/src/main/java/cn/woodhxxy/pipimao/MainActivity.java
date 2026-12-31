package cn.woodhxxy.pipimao;

import android.app.*;
import android.content.*;
import android.os.*;
import android.view.*;
import android.webkit.*;
import android.widget.*;
import org.json.*;
import java.util.ArrayList;

public final class MainActivity extends Activity {
    WebView ui; FrameLayout root,websiteClip;
    ExecutionService service;
    ActivityFiles files;
    ValueCallback<android.net.Uri[]> pngSelection;
    boolean foreground;
    SurfaceView remoteView;String remoteId="";ProfileBindings.Connection remoteConnection;int remoteWidth,remoteHeight;
    final ArrayList<String> queued=new ArrayList<>();
    private ExecutionBinding binding;
    private static final class ExecutionBinding implements ServiceConnection {
        ExecutionService connected;
        MainActivity owner;
        void attach(MainActivity next){
            owner=next;
            if(connected!=null)next.useService(connected);
        }
        public void onServiceConnected(ComponentName name,IBinder binder){
            connected=((ExecutionService.LocalBinder)binder).service();
            if(owner!=null)owner.useService(connected);
        }
        public void onServiceDisconnected(ComponentName name){connected=null;if(owner!=null)owner.service=null;}
    }
    void useService(ExecutionService connected){
        service=connected;service.attach(this);service.foregroundChanged(this,foreground);
        for(String request:queued)service.invokeUi(request);
        queued.clear();
    }
    @Override public Object onRetainNonConfigurationInstance(){return binding;}
    @Override public void onCreate(Bundle saved){
        super.onCreate(saved);root=new FrameLayout(this);root.setFitsSystemWindows(true);setContentView(root);
        files=new ActivityFiles(this);
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG);
        ui=TrustedView.create(this,request->{if(service!=null)service.invokeUi(request);else queued.add(request);});
        ui.setWebChromeClient(new WebChromeClient(){
            @Override public boolean onShowFileChooser(WebView view,ValueCallback<android.net.Uri[]> result,FileChooserParams params){
                if(pngSelection!=null)pngSelection.onReceiveValue(null);
                pngSelection=result;
                try{
                    String[] accepts=params.getAcceptTypes();String type=accepts.length==1&&accepts[0].contains("/")?accepts[0]:"*/*";
                    startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(type).putExtra(Intent.EXTRA_ALLOW_MULTIPLE,params.getMode()==FileChooserParams.MODE_OPEN_MULTIPLE),97);
                }
                catch(ActivityNotFoundException error){pngSelection=null;result.onReceiveValue(null);}
                return true;
            }
        });
        root.addView(ui,new FrameLayout.LayoutParams(-1,-1));
        websiteClip=new FrameLayout(this);websiteClip.setClipChildren(true);websiteClip.setClipToPadding(true);
        root.addView(websiteClip,new FrameLayout.LayoutParams(0,0));
        ui.loadUrl(TrustedView.ORIGIN+"/assets/ui/index.html");
        binding=(ExecutionBinding)getLastNonConfigurationInstance();
        if(binding==null){
            binding=new ExecutionBinding();
            getApplicationContext().bindService(new Intent(this,ExecutionService.class),binding,BIND_AUTO_CREATE);
        }
        binding.attach(this);
        if(Build.VERSION.SDK_INT>=33&&checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)!=android.content.pm.PackageManager.PERMISSION_GRANTED)
            requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS},72);
    }
    void sendUi(JSONObject value){TrustedView.deliver(ui,"pipimaoAndroidReceive",value);}
    boolean fullScreen=false;
    boolean confirmingDownload=false;
    void confirmDownload(String request,JSONObject value)throws Exception{
        if(confirmingDownload)throw new IllegalStateException("已有下载正在等待确认，请稍后在下载页重试");
        String host=new java.net.URI(value.getString("url")).getHost();confirmingDownload=true;
        new AlertDialog.Builder(this).setTitle("保存下载文件").setMessage(value.optString("name")+"\n"+host+"\n\n当前内核保存文件需要重新请求下载地址，是否继续？")
            .setNegativeButton("取消",(dialog,which)->{confirmingDownload=false;if(service!=null)service.reply(request,false);})
            .setPositiveButton("继续下载",(dialog,which)->{confirmingDownload=false;if(service!=null)service.reply(request,true);})
            .setOnCancelListener(dialog->{confirmingDownload=false;if(service!=null)service.reply(request,false);}).show();
    }
    void viewDownload(JSONObject value)throws Exception{
        android.net.Uri uri=android.net.Uri.parse(value.getString("path"));if(!"content".equals(uri.getScheme()))throw new IllegalArgumentException("下载位置已失效");
        boolean local=(getPackageName()+".downloads").equals(uri.getAuthority());
        if(value.optString("action").equals("show")&&!local){startActivity(new Intent(android.app.DownloadManager.ACTION_VIEW_DOWNLOADS));return;}
        new AlertDialog.Builder(this).setTitle(local&&value.optString("action").equals("show")?"文件位于应用本地存储":"使用系统应用打开下载文件？").setMessage(value.optString("name")+(local?"\n\n应用本地文件；卸载应用会删除。可使用系统应用打开后另存或分享。":""))
            .setNegativeButton("取消",null).setPositiveButton("打开",(dialog,which)->{try{startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(uri,value.optString("mime","application/octet-stream")).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));}catch(Exception error){Toast.makeText(this,"没有可打开此文件的应用",Toast.LENGTH_LONG).show();}}).show();
    }
    void confirmLocalDownload(String request,JSONObject value){
        if(confirmingDownload)throw new IllegalStateException("已有下载正在等待确认");confirmingDownload=true;
        new AlertDialog.Builder(this).setTitle("系统下载目录不可用").setMessage(value.optString("name")+"\n\n是否保存到应用本地存储？文件可在下载页打开；卸载应用会删除这些文件。不会自动改换你选择的目录。")
            .setNegativeButton("取消下载",(dialog,which)->{confirmingDownload=false;if(service!=null)service.reply(request,false);})
            .setPositiveButton("保存到应用本地",(dialog,which)->{confirmingDownload=false;if(service!=null)service.reply(request,true);})
            .setOnCancelListener(dialog->{confirmingDownload=false;if(service!=null)service.reply(request,false);}).show();
    }
    void fullscreen(){fullScreen=!fullScreen;if(Build.VERSION.SDK_INT<30){getWindow().getDecorView().setSystemUiVisibility(fullScreen?View.SYSTEM_UI_FLAG_FULLSCREEN|View.SYSTEM_UI_FLAG_HIDE_NAVIGATION|View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY:View.SYSTEM_UI_FLAG_VISIBLE);return;}WindowInsetsController controller=getWindow().getInsetsController();if(controller!=null){controller.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);if(fullScreen)controller.hide(WindowInsets.Type.systemBars());else controller.show(WindowInsets.Type.systemBars());}}
    @Override protected void onActivityResult(int request,int status,Intent result){
        super.onActivityResult(request,status,result);
        if(request!=97){files.result(request,status,result);return;}
        if(pngSelection==null)return;
        java.util.ArrayList<android.net.Uri> selected=new java.util.ArrayList<>();
        if(status==RESULT_OK&&result!=null){
            if(result.getClipData()!=null){if(result.getClipData().getItemCount()>32){Toast.makeText(this,"一次最多选择32个文件",Toast.LENGTH_LONG).show();pngSelection.onReceiveValue(null);pngSelection=null;return;}for(int i=0;i<result.getClipData().getItemCount();i++){android.net.Uri uri=result.getClipData().getItemAt(i).getUri();if(uri!=null&&"content".equals(uri.getScheme()))selected.add(uri);}}
            else if(result.getData()!=null&&"content".equals(result.getData().getScheme()))selected.add(result.getData());
        }
        pngSelection.onReceiveValue(selected.isEmpty()?null:selected.toArray(new android.net.Uri[0]));
        pngSelection=null;
    }
    void display(WebView web,JSONObject layout,JSONObject panel){
        websiteClip.removeAllViews();
        if(!layout.optBoolean("visible")||web==null){websiteClip.setVisibility(View.GONE);return;}
        if(web.getParent() instanceof android.view.ViewGroup parent)parent.removeView(web);
        float density=getResources().getDisplayMetrics().density;
        int x=Math.round((float)layout.optDouble("x")*density),y=Math.round((float)layout.optDouble("y")*density);
        int width=Math.round((float)layout.optDouble("width")*density),height=Math.round((float)layout.optDouble("height")*density);
        int clipped=panel.optBoolean("open")?Math.max(0,width-Math.round((float)panel.optDouble("width")*density)):width;
        FrameLayout.LayoutParams bounds=new FrameLayout.LayoutParams(clipped,height);bounds.leftMargin=x;bounds.topMargin=y;
        websiteClip.setLayoutParams(bounds);websiteClip.setVisibility(View.VISIBLE);
        websiteClip.addView(web,new FrameLayout.LayoutParams(width,height));
    }
    void displayRemote(ProfileBindings.Connection connection,String id,JSONObject layout,JSONObject panel){
        if(Build.VERSION.SDK_INT<30){displayPanel(connection,id,layout,panel);return;}
        if(!layout.optBoolean("visible")||connection==null){websiteClip.setVisibility(View.GONE);return;}
        float density=getResources().getDisplayMetrics().density;
        int width=Math.round((float)layout.optDouble("width")*density),height=Math.round((float)layout.optDouble("height")*density);
        int clipped=panel.optBoolean("open")?Math.max(0,width-Math.round((float)panel.optDouble("width")*density)):width;
        FrameLayout.LayoutParams bounds=new FrameLayout.LayoutParams(clipped,height);bounds.leftMargin=Math.round((float)layout.optDouble("x")*density);bounds.topMargin=Math.round((float)layout.optDouble("y")*density);
        websiteClip.setLayoutParams(bounds);websiteClip.setVisibility(View.VISIBLE);
        boolean changed=!id.equals(remoteId)||connection!=remoteConnection||width!=remoteWidth||height!=remoteHeight;
        remoteId=id;remoteConnection=connection;remoteWidth=width;remoteHeight=height;
        if(remoteView==null){
            websiteClip.removeAllViews();remoteView=new SurfaceView(this);remoteView.setZOrderOnTop(true);remoteView.setFocusable(true);remoteView.setFocusableInTouchMode(true);
            remoteView.getHolder().addCallback(new SurfaceHolder.Callback(){
                public void surfaceCreated(SurfaceHolder holder){attachRemote();}
                public void surfaceChanged(SurfaceHolder holder,int format,int width,int height){}
                public void surfaceDestroyed(SurfaceHolder holder){}
            });
            websiteClip.addView(remoteView,new FrameLayout.LayoutParams(clipped,height));
        }else{remoteView.setLayoutParams(new FrameLayout.LayoutParams(clipped,height));if(changed&&remoteView.getHolder().getSurface().isValid())attachRemote();}
    }
    JSONObject panelLayout,panelOptions;
    void displayPanel(ProfileBindings.Connection connection,String id,JSONObject layout,JSONObject panel){
        if(remoteConnection!=null&&(remoteConnection!=connection||!remoteId.equals(id)))remoteConnection.panel(remoteId,null,0,0,0,0,0);
        remoteId=id;remoteConnection=connection;panelLayout=layout;panelOptions=panel;
        updatePanel();
    }
    void updatePanel(){
        if(remoteConnection==null||panelLayout==null)return;
        IBinder token=root.getWindowToken();
        float density=getResources().getDisplayMetrics().density;
        int width=Math.round((float)panelLayout.optDouble("width")*density);
        int height=Math.round((float)panelLayout.optDouble("height")*density);
        int clip=width-(panelOptions.optBoolean("open")?Math.round((float)panelOptions.optDouble("width")*density):0);
        int[] location=new int[2];ui.getLocationInWindow(location);
        int x=location[0]+Math.round((float)panelLayout.optDouble("x")*density);
        int y=location[1]+Math.round((float)panelLayout.optDouble("y")*density);
        if(!foreground||!panelLayout.optBoolean("visible")||clip<=0||height<=0)token=null;
        remoteConnection.panel(remoteId,token,x,y,width,height,clip);
    }
    void attachRemote(){try{if(remoteConnection!=null&&remoteView.getHostToken()!=null)remoteConnection.surface(remoteId,remoteView.getHostToken(),remoteWidth,remoteHeight);}catch(Exception e){android.util.Log.e("Pipimao","独立窗口显示失败",e);}}
    void acceptSurface(String id,android.view.SurfaceControlViewHost.SurfacePackage surface){if(surface==null)return;if(remoteView!=null&&id.equals(remoteId))remoteView.setChildSurfacePackage(surface);else surface.release();}
    @Override public void onBackPressed(){if(service!=null)service.invokeUi("{\"id\":\"native-back\",\"method\":\"action\",\"args\":[\"back\"]}");else super.onBackPressed();}
    @Override protected void onStart(){super.onStart();foreground=true;if(Build.VERSION.SDK_INT<30)root.post(this::updatePanel);if(service!=null)service.foregroundChanged(this,true);}
    @Override protected void onStop(){foreground=false;if(Build.VERSION.SDK_INT<30)updatePanel();if(service!=null)service.foregroundChanged(this,false);super.onStop();}
    @Override protected void onDestroy(){
        if(pngSelection!=null){pngSelection.onReceiveValue(null);pngSelection=null;}
        if(service!=null)service.detach(this);
        binding.owner=null;
        if(!isChangingConfigurations())getApplicationContext().unbindService(binding);
        websiteClip.removeAllViews();ui.destroy();super.onDestroy();
    }
}
