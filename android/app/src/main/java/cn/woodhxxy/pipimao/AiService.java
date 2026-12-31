package cn.woodhxxy.pipimao;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.concurrent.TimeUnit;
import org.json.JSONObject;
import okhttp3.*;

final class AiService {
    private final ExecutionService owner;
    private final File file;
    private final java.util.Set<String> pending=java.util.concurrent.ConcurrentHashMap.newKeySet();
    private final java.util.Set<String> cancelled=java.util.concurrent.ConcurrentHashMap.newKeySet();
    void cancel(String id){if(pending.contains(id))cancelled.add(id);}
    private final OkHttpClient client=new OkHttpClient.Builder().followRedirects(false).followSslRedirects(false)
        .retryOnConnectionFailure(false).callTimeout(90,TimeUnit.SECONDS).readTimeout(90,TimeUnit.SECONDS).build();
    AiService(ExecutionService owner){this.owner=owner;file=new File(owner.getFilesDir(),"ai-settings-v1.bin");}
    private JSONObject read()throws Exception{
        return file.isFile()?new JSONObject(DeviceSecrets.decrypt(new String(Files.readAllBytes(file.toPath()),StandardCharsets.UTF_8))):
            new JSONObject().put("endpoint","").put("model","").put("apiKey","");
    }
    void request(String id,String method,JSONObject data){
        if(method.equals("ai.request"))pending.add(id);
        owner.io.execute(()->{
            try{
                JSONObject saved=read();
                if(method.equals("ai.save")){
                    String key=data.has("apiKey")?data.getString("apiKey"):saved.optString("apiKey");
                    saved=new JSONObject().put("endpoint",data.getString("endpoint")).put("model",data.getString("model")).put("apiKey",key);
                    File next=new File(file.getPath()+".next");
                    Files.write(next.toPath(),DeviceSecrets.encrypt(saved.toString()).getBytes(StandardCharsets.UTF_8));
                    Files.move(next.toPath(),file.toPath(),StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING);
                    owner.main.post(()->owner.reply(id,JSONObject.NULL));
                }else if(method.equals("ai.load")){
                    JSONObject result=new JSONObject().put("endpoint",saved.optString("endpoint")).put("model",saved.optString("model")).put("hasKey",!saved.optString("apiKey").isEmpty());
                    owner.main.post(()->owner.reply(id,result));
                }else if(method.equals("ai.request")){
                    if(cancelled.contains(id))throw new IOException("Cancelled");
                    String endpoint=saved.getString("endpoint"),key=saved.optString("apiKey");
                    if(!endpoint.equals(data.getString("endpoint"))||key.isEmpty())throw new IOException("AI configuration changed");
                    HttpUrl url=HttpUrl.get(endpoint);
                    if(!url.username().isEmpty()||!url.password().isEmpty()||url.query()!=null||url.fragment()!=null)throw new IOException("Invalid AI endpoint");
                    Request request=new Request.Builder().url(url).header("Authorization","Bearer "+key)
                        .post(RequestBody.create(data.getString("body"),MediaType.get("application/json; charset=utf-8"))).build();
                    Call call=client.newCall(request);owner.calls.put(id,call);if(cancelled.contains(id))call.cancel();
                    call.enqueue(new Callback(){
                        public void onFailure(Call call,IOException error){
                            owner.calls.remove(id);
                            owner.main.post(()->owner.error(id,"AI 接口连接失败、已取消或超时"));
                        }
                        public void onResponse(Call call,Response response){
                            try(response){
                                ByteArrayOutputStream bytes=new ByteArrayOutputStream();
                                InputStream input=response.body().byteStream();byte[] block=new byte[8192];int size;
                                while((size=input.read(block))!=-1){if(bytes.size()+size>1024*1024)throw new IOException("AI response too large");bytes.write(block,0,size);}
                                JSONObject result=new JSONObject().put("status",response.code()).put("text",bytes.toString("UTF-8"));
                                owner.main.post(()->owner.reply(id,result));
                            }catch(Exception error){owner.main.post(()->owner.error(id,"AI 响应未完整读取，请检查模型接口"));}
                            finally{owner.calls.remove(id);}
                        }
                    });
                }else throw new IOException("Unknown AI operation");
            }catch(Exception error){owner.main.post(()->owner.error(id,"AI 接口或本机配置不可用，请检查地址、网络和存储"));}
            finally{pending.remove(id);cancelled.remove(id);}
        });
    }
}
