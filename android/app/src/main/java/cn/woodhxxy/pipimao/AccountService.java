package cn.woodhxxy.pipimao;

import org.json.JSONObject;
import okhttp3.*;
import java.io.File;
import java.io.InputStream;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.Set;
import java.util.concurrent.TimeUnit;

final class AccountService {
    private final ExecutionService owner;
    private final String origin;
    private final File cache;
    private final OkHttpClient http=new OkHttpClient.Builder()
        .followRedirects(false).followSslRedirects(false).retryOnConnectionFailure(false)
        .callTimeout(20,TimeUnit.SECONDS).build();
    AccountService(ExecutionService owner) throws Exception {
        this.owner=owner;
        File testOrigin=new File(owner.getFilesDir(),"account-test-origin");
        if(BuildConfig.DEBUG && testOrigin.isFile()){
            origin=new String(Files.readAllBytes(testOrigin.toPath()),StandardCharsets.UTF_8).trim();
            if(!origin.matches("http://127\\.0\\.0\\.1:[0-9]{1,5}"))throw new IllegalArgumentException("测试服务地址无效");
        } else origin="https://browser.example.invalid";
        cache=new File(owner.getFilesDir(),"account-"+HttpUrl.get(origin).port()+".bin");
    }
    void request(String id,String method,JSONObject args) {
        owner.io.execute(()->{
            try{
                Object value;
                if(method.equals("account.load")){
                    value=cache.isFile()?new JSONObject(DeviceSecrets.decrypt(new String(Files.readAllBytes(cache.toPath()),StandardCharsets.UTF_8))):JSONObject.NULL;
                }else if(method.equals("account.save")){
                    if(args.isNull("cache"))Files.deleteIfExists(cache.toPath());
                    else{
                        File next=new File(cache.getPath()+".next");
                        Files.write(next.toPath(),DeviceSecrets.encrypt(args.getJSONObject("cache").toString()).getBytes(StandardCharsets.UTF_8));
                        Files.move(next.toPath(),cache.toPath(),StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING);
                    }
                    value=JSONObject.NULL;
                }else{
                    String action=args.getString("action");
                    if(!Set.of("promotions","login","logout","register").contains(action))throw new IllegalArgumentException("账号操作无效");
                    Request.Builder request=new Request.Builder().url(origin+"/api/device/"+action);
                    if(args.has("token"))request.header("Authorization","Bearer "+args.getString("token"));
                    request.post(RequestBody.create(args.getJSONObject("body").toString(),MediaType.get("application/json")));
                    try(Response result=http.newCall(request.build()).execute();
                        InputStream input=result.body().byteStream()){
                        ByteArrayOutputStream bytes=new ByteArrayOutputStream();
                        byte[] buf=new byte[2048];int count;
                        while((count=input.read(buf))!=-1){
                            int limit=action.equals("promotions")?256*1024:Set.of("bookmarks","history","scripts").contains(action)?5*1024*1024+1024:16384;
                            if(bytes.size()+count>limit)throw new IllegalStateException("账号服务响应过大");
                            bytes.write(buf,0,count);
                        }
                        value=new JSONObject().put("status",result.code()).put("value",new JSONObject(bytes.toString("UTF-8")));
                    }
                }
                owner.main.post(()->owner.reply(id,value));
            }catch(Exception error){owner.main.post(()->owner.error(id,"账号服务暂时不可用，请检查网络或本机存储"));}
        });
    }
}
