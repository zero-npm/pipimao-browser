package cn.woodhxxy.pipimao;

import android.util.AtomicFile;
import androidx.webkit.*;
import org.json.*;
import java.io.*;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;

/** ProxyController is process-wide; this object only lives in an account process. */
final class ProfileProxy {
    final ExecutionService owner;final String profile;
    JSONObject saved=new JSONObject();String password="";
    ProfileProxy(ExecutionService owner,String profile)throws Exception{
        this.owner=owner;this.profile=profile;File file=file();
        if(file.isFile()){saved=new JSONObject(new String(Files.readAllBytes(file.toPath()),StandardCharsets.UTF_8));if(!saved.optString("encryptedPassword").isEmpty())try{password=DeviceSecrets.decrypt(saved.getString("encryptedPassword"));}catch(Exception ignored){}}
    }
    File file(){return new File(owner.getFilesDir(),"proxy-"+profile+".json");}
    JSONObject settings()throws JSONException{return new JSONObject().put("server",saved.optString("server")).put("bypass",saved.optString("bypass")).put("username",saved.optString("username")).put("hasPassword",!saved.optString("encryptedPassword").isEmpty());}
    void apply(JSONObject value,boolean persist,Runnable complete,java.util.function.Consumer<Exception> failed)throws Exception{
        String server=value.optString("server").trim();
        if(!server.isEmpty()&&!server.matches("^(https?|socks5?)://[^\\s/@:]+:\\d{1,5}$"))throw new IllegalArgumentException("格式应为 http://主机:端口 或 socks5://主机:端口");
        if(!server.isEmpty()){int port=new URI(server).getPort();if(port<1||port>65535)throw new IllegalArgumentException("代理端口必须在1–65535之间");}
        if(!server.isEmpty()&&!WebViewFeature.isFeatureSupported(WebViewFeature.PROXY_OVERRIDE))throw new IllegalStateException("当前 WebView 不支持本账号代理，请更新 Android System WebView");
        JSONObject next=new JSONObject(saved.toString()).put("server",server).put("bypass",value.optString("bypass").substring(0,Math.min(512,value.optString("bypass").length()))).put("username",value.optString("username").substring(0,Math.min(256,value.optString("username").length())));
        String nextPassword=password;if(value.has("password")){nextPassword=value.optString("password");next.put("encryptedPassword",nextPassword.isEmpty()?"":DeviceSecrets.encrypt(nextPassword));}
        final String secret=nextPassword;
        Runnable applied=()->{saved=next;password=secret;try{
            if(persist){AtomicFile target=new AtomicFile(file());FileOutputStream stream=target.startWrite();try{stream.write(saved.toString().getBytes(StandardCharsets.UTF_8));target.finishWrite(stream);}catch(Exception e){target.failWrite(stream);throw e;}}
            complete.run();
        }catch(Exception e){failed.accept(e);}};
        if(server.isEmpty()){if(WebViewFeature.isFeatureSupported(WebViewFeature.PROXY_OVERRIDE))ProxyController.getInstance().clearProxyOverride(owner.main::post,applied);else applied.run();}
        else{
            ProxyConfig.Builder config=new ProxyConfig.Builder().addProxyRule(server);
            for(String bypass:next.optString("bypass").split("[;,]"))if(!bypass.isBlank())config.addBypassRule(bypass.trim());
            ProxyController.getInstance().setProxyOverride(config.build(),owner.main::post,applied);
        }
    }
    String host(){try{return new URI(saved.optString("server")).getHost();}catch(Exception e){return null;}}
}
