package cn.woodhxxy.pipimao;

import android.content.*;
import android.net.Uri;
import android.os.*;
import android.provider.*;
import android.webkit.*;
import okhttp3.*;
import org.json.*;
import java.io.*;
import java.net.*;
import java.util.*;
import java.util.concurrent.*;

/** Account-local, explicitly confirmed GET downloads. No automatic network retries. */
final class AccountDownloads {
    final ExecutionService owner;final Map<String,Job> jobs=new HashMap<>();
    AccountDownloads(ExecutionService owner){this.owner=owner;}
    void offered(ExecutionService.Window window,String url,String ua,String disposition,String mime,long length,String method)throws Exception{
        if(!method.equals("GET")||!url.startsWith("http")){owner.emit("pipimaoAndroidNotice",owner.object("text","当前内核未交出下载响应流，不能安全重发这个表单或临时文件请求"));return;}
        String name=URLUtil.guessFileName(url,disposition,mime).replaceAll("[\\\\/\\p{Cntrl}]","_");if(name.isBlank()||name.equals(".")||name.equals(".."))name="download.bin";if(name.length()>160)name=name.substring(0,160);
        JSONObject source=owner.object("id",UUID.randomUUID().toString(),"profile",window.profile,"private",window.privateMode,"url",url,"ua",ua,"mime",mime==null?"application/octet-stream":mime,"name",name,"referrer",window.web.getUrl(),"time",System.currentTimeMillis());
        Job job=new Job(source);jobs.put(job.id,job);job.publish(true);
    }
    void action(JSONObject input)throws Exception{
        String id=input.getString("id"),action=input.getString("action");Job job=jobs.get(id);
        if(job==null){JSONObject source=input.optJSONObject("source");if(source==null||!source.optString("id").equals(id))throw new IllegalStateException("下载会话已失效，请回到原网页重新下载");job=new Job(source);jobs.put(id,job);}
        if(action.equals("pause")){if(!job.running)return;job.paused=true;if(job.call!=null)job.call.cancel();return;}
        if(action.equals("cancel")){if(job.status.equals("completed"))throw new IllegalStateException("已完成的文件不能作为未完成下载取消");job.cancelled=true;job.paused=false;if(job.call!=null)job.call.cancel();if(!job.running){job.status="cancelled";job.discardPartial();job.publish(false);}return;}
        if(!Set.of("retry","resume").contains(action))throw new IllegalArgumentException("未知下载操作");
        if(job.running)throw new IllegalStateException("下载仍在运行，请先暂停或等待");
        if(jobs.values().stream().filter(value->value.running).count()>=2)throw new IllegalStateException("本账号已有两个下载正在进行");
        OkHttpClient client=client();
        if(action.equals("retry")){boolean previousMediaStore=job.mediaStore;String previousNotice=job.storageNotice;Uri destination;job.mediaStore=false;job.storageNotice="";try{destination=createDestination(input,job);}catch(Exception error){job.mediaStore=previousMediaStore;job.storageNotice=previousNotice;throw error;}if(destination==null)throw new IOException("无法创建下载文件");job.discardPartial();job.received=0;job.validator="";job.uri=destination;job.owned=input.optString("destination").isEmpty();}
        else if(job.uri==null)throw new IllegalStateException("下载文件已失效，请重试");
        if(job.received>0&&job.validator.isEmpty())throw new IllegalStateException("网站未提供可靠的续传标识，请明确重试从头下载");
        job.paused=false;job.cancelled=false;job.running=true;job.status="progressing";job.publish(false);final Job selected=job;
        owner.io.execute(()->selected.run(client));
    }
    OkHttpClient client()throws Exception{
        OkHttpClient.Builder builder=owner.client.newBuilder().callTimeout(0,TimeUnit.SECONDS).followRedirects(false).followSslRedirects(false).retryOnConnectionFailure(false).readTimeout(30,TimeUnit.SECONDS);
        ProfileProxy settings=owner.accountProxy;String server=settings==null?"":settings.saved.optString("server");
        if(!server.isEmpty()){
            if(!settings.saved.optString("bypass").isBlank())throw new IllegalStateException("当前下载适配不能应用此代理绕过规则，未改走直连");
            URI endpoint=new URI(server);boolean socks=endpoint.getScheme().startsWith("socks");
            if(endpoint.getScheme().equals("https")||(socks&&!settings.saved.optString("username").isEmpty()))throw new IllegalStateException("此代理需要浏览器托管下载，未改走直连");
            builder.proxy(new java.net.Proxy(socks?java.net.Proxy.Type.SOCKS:java.net.Proxy.Type.HTTP,new InetSocketAddress(endpoint.getHost(),endpoint.getPort())));
            if(!settings.saved.optString("username").isEmpty())builder.proxyAuthenticator((route,response)->response.request().header("Proxy-Authorization")!=null||(response.request().isHttps()&&!response.request().method().equals("CONNECT"))?null:response.request().newBuilder().header("Proxy-Authorization",Credentials.basic(settings.saved.optString("username"),settings.password)).build());
        }
        return builder.build();
    }
    Uri createDestination(JSONObject input,Job job)throws Exception{
        if(input.optBoolean("localFallback")){
            if(!input.optString("destination").isEmpty()||input.optString("directory").startsWith("content://"))throw new IOException("不能替换用户明确选定的保存位置");
            File directory=new File(owner.getFilesDir(),"downloads");if(!directory.isDirectory()&&!directory.mkdirs())throw new IOException("无法创建应用本地下载目录");
            File file=File.createTempFile("download-",".bin",directory);
            try{Uri uri=androidx.core.content.FileProvider.getUriForFile(owner,owner.getPackageName()+".downloads",file,job.source.getString("name"));job.storageNotice="公共下载目录不可用，已存入应用本地；卸载应用会删除文件。";return uri;}
            catch(Exception error){file.delete();throw error;}
        }
        String selected=input.optString("destination");if(!selected.isEmpty()){Uri uri=Uri.parse(selected);if(!"content".equals(uri.getScheme()))throw new IOException("请选择本机授权的保存位置");return uri;}
        String directory=input.optString("directory");
        if(directory.startsWith("content://")){Uri tree=Uri.parse(directory);return DocumentsContract.createDocument(owner.getContentResolver(),DocumentsContract.buildDocumentUriUsingTree(tree,DocumentsContract.getTreeDocumentId(tree)),job.mime(),job.source.getString("name"));}
        String standard=android.os.Environment.getExternalStoragePublicDirectory(android.os.Environment.DIRECTORY_DOWNLOADS).getAbsolutePath()+"/皮皮猫";
        String legacy=owner.getExternalFilesDir(android.os.Environment.DIRECTORY_DOWNLOADS).getAbsolutePath();
        if(!directory.equals(standard)&&!directory.equals(legacy))throw new IOException("下载目录来自其他设备或未获授权，请重新选择本机目录");
        if(android.os.Build.VERSION.SDK_INT<29)throw new IOException("PIPIMAO_PUBLIC_STORAGE_UNAVAILABLE:请确认使用本地下载或选择保存位置");
        ContentValues values=new ContentValues();values.put(MediaStore.Downloads.DISPLAY_NAME,job.source.getString("name"));values.put(MediaStore.Downloads.MIME_TYPE,job.mime());values.put(MediaStore.Downloads.RELATIVE_PATH,android.os.Environment.DIRECTORY_DOWNLOADS+"/皮皮猫");values.put(MediaStore.Downloads.IS_PENDING,1);values.put(MediaStore.Downloads.DATE_EXPIRES,System.currentTimeMillis()/1000+86400);
        try{
            Uri uri=owner.getContentResolver().insert(MediaStore.Downloads.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY),values);
            if(uri==null)throw new IllegalStateException("系统未创建下载文件");job.mediaStore=true;return uri;
        }catch(android.database.sqlite.SQLiteException|IllegalStateException|SecurityException error){
            android.util.Log.w("Pipimao","公共下载目录初始化失败，等待用户选择本地保存",error);
            throw new IOException("PIPIMAO_PUBLIC_STORAGE_UNAVAILABLE:系统下载目录无法创建文件",error);
        }
    }
    static String origin(String url)throws Exception{URI uri=new URI(url);return uri.getScheme()+"://"+uri.getHost()+":"+(uri.getPort()<0?(uri.getScheme().equals("https")?443:80):uri.getPort());}
    void close(){for(Job job:jobs.values())if(job.call!=null)job.call.cancel();}
    final class Job {
        final JSONObject source;final String id;volatile Call call;volatile boolean running,paused,cancelled;Uri uri;long received=0,total=0,lastPublished=0;String validator="",status="interrupted",storageNotice="";boolean owned=false,mediaStore=false;
        Job(JSONObject source)throws Exception{this.source=source;this.id=source.getString("id");if(owner.accountProxy==null||!source.getString("profile").equals(owner.accountProxy.profile))throw new IllegalStateException("下载账号空间不匹配");owner.webUrl(source.getString("url"));}
        String mime(){String mime=source.optString("mime");return mime.matches("[\\w.+-]+/[\\w.+-]+")?mime:"application/octet-stream";}
        void discardPartial(){if(!status.equals("completed")&&owned&&uri!=null)try{owner.getContentResolver().delete(uri,null,null);}catch(Exception ignored){}}
        void publish(boolean offered){try{owner.emit("pipimaoAndroidDownload",owner.object("source",source,"offered",offered,"record",owner.object("id",id,"name",source.getString("name"),"url",source.getString("url"),"path",uri==null?"":uri.toString(),"storageNotice",storageNotice,"received",received,"total",total,"status",status,"time",source.getLong("time"),"private",source.optBoolean("private"))));}catch(Exception ignored){}}
        void acceptCookies(String url,List<String> cookies)throws Exception{
            if(cookies.isEmpty())return;CountDownLatch accepted=new CountDownLatch(cookies.size());owner.main.post(()->{for(String cookie:cookies)android.webkit.CookieManager.getInstance().setCookie(url,cookie,value->accepted.countDown());});if(!accepted.await(10,TimeUnit.SECONDS))throw new IOException("下载 Cookie 更新超时");
        }
        void run(OkHttpClient client){
            try{
                String url=source.getString("url");
                for(int hop=0;hop<=5;hop++){
                    if(paused||cancelled)throw new IOException("下载已停止");
                    Request.Builder request=new Request.Builder().url(owner.webUrl(url)).header("User-Agent",source.optString("ua")).header("Accept-Encoding","identity");
                    String cookie=android.webkit.CookieManager.getInstance().getCookie(url),referrer=source.optString("referrer");
                    if(cookie!=null&&!cookie.isEmpty()){String site=referrer.startsWith("http")?referrer:source.getString("url");if(!origin(url).equals(origin(site)))throw new IOException("跨来源下载无法安全恢复此账号 Cookie，未发送请求");request.header("Cookie",cookie);}
                    if(!referrer.isEmpty()&&!(referrer.startsWith("https:")&&url.startsWith("http:")))request.header("Referer",origin(referrer).equals(origin(url))?referrer:origin(referrer)+"/");
                    if(received>0){request.header("Range","bytes="+received+"-");request.header("If-Range",validator);}
                    call=client.newCall(request.build());try(Response response=call.execute()){
                        acceptCookies(url,response.headers("Set-Cookie"));
                        if(Set.of(301,302,303,307,308).contains(response.code())){String target=response.header("Location");if(target==null||hop==5)throw new IOException("下载重定向无效或过多");String next=new URL(new URL(url),target).toString();if(url.startsWith("https:")&&!next.startsWith("https:"))throw new IOException("下载拒绝 HTTPS 降级");url=next;continue;}
                        if(response.code()!=200&&response.code()!=206)throw new IOException("下载返回 HTTP "+response.code());
                        if(!response.header("Content-Encoding","identity").equalsIgnoreCase("identity"))throw new IOException("下载响应不是可安全续传的原始字节流");
                        long offset=received;
                        if(response.code()==206){String range=response.header("Content-Range","");java.util.regex.Matcher match=java.util.regex.Pattern.compile("bytes (\\d+)-(\\d+)/(\\d+)").matcher(range);if(!match.matches()||Long.parseLong(match.group(1))!=offset)throw new IOException("下载续传范围不匹配");total=Long.parseLong(match.group(3));}
                        else {received=0;total=response.body()==null?0:response.body().contentLength();}
                        if(total>1024L*1024*1024)throw new IOException("下载文件超过 1 GiB 预算");
                        String tag=response.header("ETag","");if(tag.startsWith("W/"))tag="";String nextValidator=tag.isEmpty()?response.header("Last-Modified",""):tag;
                        if(response.code()==206&&offset>0&&!validator.equals(nextValidator))throw new IOException("续传文件标识已变化，未拼接内容");validator=nextValidator;
                        ParcelFileDescriptor descriptor=owner.getContentResolver().openFileDescriptor(uri,received>0?"rw":"rwt");if(descriptor==null)throw new IOException("无法写入下载文件");
                        try(ParcelFileDescriptor.AutoCloseOutputStream output=new ParcelFileDescriptor.AutoCloseOutputStream(descriptor);InputStream input=response.body().byteStream()){
                            if(received>0){output.getChannel().truncate(received);output.getChannel().position(received);}byte[] buffer=new byte[65536];int count;
                            while((count=input.read(buffer))!=-1){if(paused||cancelled)throw new IOException("下载已停止");if(received+count>1024L*1024*1024)throw new IOException("下载文件超过预算");output.write(buffer,0,count);received+=count;if(SystemClock.elapsedRealtime()-lastPublished>250){lastPublished=SystemClock.elapsedRealtime();publish(false);}}
                            if(total>=0&&received!=total)throw new IOException("下载文件长度未确认，未标记完成");
                        }
                        if(mediaStore){ContentValues done=new ContentValues();done.put(MediaStore.Downloads.IS_PENDING,0);done.putNull(MediaStore.Downloads.DATE_EXPIRES);owner.getContentResolver().update(uri,done,null,null);}
                        status="completed";return;
                    }
                }
            }catch(Exception error){status=cancelled?"cancelled":paused?"paused":"interrupted";if(!cancelled&&!paused)try{owner.emit("pipimaoAndroidNotice",owner.object("text","下载未完成："+error.getMessage()));}catch(Exception ignored){}}
            finally{call=null;if(cancelled)discardPartial();running=false;publish(false);}
        }
    }
}
