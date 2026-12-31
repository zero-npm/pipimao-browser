package cn.woodhxxy.pipimao;

import android.content.*;
import android.os.*;
import android.view.SurfaceControlViewHost;
import org.json.*;
import java.util.*;

/** One Android process per account profile: Cookie, proxy and storage stay independent. */
final class ProfileBindings {
    final ExecutionService owner;
    final Map<String,Connection> profiles=new HashMap<>();
    final Map<String,JSONObject> definitions=new HashMap<>();
    final Map<String,JSONObject> proxies=new HashMap<>();
    final Map<String,Connection> authRoutes=new HashMap<>();
    final BitSet slots=new BitSet(100);
    ProfileBindings(ExecutionService owner){this.owner=owner;}
    Connection profile(String name)throws Exception{
        Connection value=profiles.get(name);if(value!=null)return value;
        if(!name.matches("[a-zA-Z0-9_-]{1,100}"))throw new IllegalArgumentException("账号空间无效");
        int slot=slots.nextClearBit(0);if(slot>=100)throw new IllegalStateException("本机独立账号空间已达到100个上限");
        slots.set(slot);value=new Connection(name,slot);profiles.put(name,value);
        Intent intent=new Intent().setClassName(owner,ExecutionService.class.getPackage().getName()+".Profile"+slot);
        if(!owner.bindService(intent,value,Context.BIND_AUTO_CREATE|Context.BIND_IMPORTANT)){profiles.remove(name);slots.clear(slot);throw new IllegalStateException("无法启动独立账号空间");}
        owner.main.postDelayed(value.initTimeout,60000);
        return value;
    }
    void forward(String id,String method,JSONObject data)throws Exception{
        String window=data.optString("id"),name=data.optString("profile");
        JSONObject definition=definitions.get(window);
        if(name.isEmpty()&&definition!=null)name=definition.optString("profile");
        if(name.isEmpty())throw new IllegalStateException("窗口账号空间不存在");
        if(!window.isEmpty()&&data.has("profile"))definitions.putIfAbsent(window,data);
        profile(name).send(id,method,data);
    }
    boolean route(String id,String method,JSONObject data)throws Exception{
        if(method.equals("download.release")){JSONObject definition=definitions.remove(data.getString("id"));if(definition!=null){Connection connection=profiles.get(definition.optString("profile"));if(connection!=null){connection.closedWindow=true;connection.releaseIfUnused();}}owner.reply(id,null);return true;}
        if(method.equals("profile.ready")||method.equals("download")){forward(id,method,data);return true;}
        if(method.equals("web.auth")){Connection connection=authRoutes.remove(data.getString("id"));if(connection!=null)connection.send(id,method,data);else owner.reply(id,null);return true;}
        if(method.equals("web.layout")){
            JSONObject definition=definitions.get(data.optString("id"));
            if(owner.activity!=null)owner.activity.displayRemote(definition==null?null:profile(definition.getString("profile")),data.getString("id"),data.getJSONObject("layout"),data.getJSONObject("panel"));
            owner.reply(id,null);return true;
        }
        if(method.equals("web.create")){definitions.put(data.getString("id"),data);forward(id,method,data);return true;}
        if(method.equals("web.close")){
            String window=data.getString("id");JSONObject definition=definitions.get(window);
            if(definition!=null){Connection connection=profile(definition.getString("profile"));definitions.remove(window);connection.closeRequests.add(id);connection.send(id,method,data);}else owner.reply(id,null);return true;
        }
        if(method.equals("web.clear")){
            for(Connection connection:profiles.values())connection.send("clear-"+UUID.randomUUID(),method,data);
            owner.reply(id,null);return true;
        }
        if(method.startsWith("web.")||method.startsWith("cookies.")){forward(id,method,data);return true;}
        if(method.equals("proxy.set")||method.equals("proxy.get")){forward(id,method,data);return true;}
        return false;
    }
    void close(){for(Connection value:profiles.values())try{owner.main.removeCallbacks(value.initTimeout);owner.unbindService(value);}catch(Exception ignored){}profiles.clear();slots.clear();}
    final class Connection implements ServiceConnection {
        final String name;final int slot;Messenger remote;boolean ready=false,closedWindow=false;
        final Set<String> pending=new HashSet<>(),closeRequests=new HashSet<>();
        final ProfileTransport.Collector chunks=new ProfileTransport.Collector();
        final ArrayList<Message> queued=new ArrayList<>();
        final Runnable initTimeout=()->failInit("独立账号启动超时，请重新打开窗口");
        void failInit(String reason){
            if(profiles.get(name)!=this)return;
            owner.main.removeCallbacks(initTimeout);
            profiles.remove(name);
            slots.clear(slot);
            owner.unbindService(this);
            for(String id:pending)owner.error(id,reason);
            queued.clear();pending.clear();closeRequests.clear();
        }
        public void onNullBinding(ComponentName component){failInit("系统未能绑定独立账号");}
        public void onBindingDied(ComponentName component){failInit("独立账号连接已失效，请重新打开窗口");}
        final Messenger receive=new Messenger(new Handler(Looper.getMainLooper(),this::receive));
        boolean receive(Message message){
            try{
                message=chunks.accept(message);if(message==null)return true;
                Bundle bundle=message.getData();
                if(profiles.get(name)!=this)return true;
                if(message.what==6){failInit("独立账号初始化失败，请检查 WebView 和代理设置");return true;}
                if(message.what==0){owner.main.removeCallbacks(initTimeout);ready=true;for(Message item:new ArrayList<>(queued))ProfileTransport.send(remote,item);queued.clear();return true;}
                if(message.what==2){JSONObject value=new JSONObject(bundle.getString("json"));String id=value.getString("id");pending.remove(id);if(value.has("error"))owner.error(id,value.getString("error"));else owner.reply(id,value.opt("value"));if(closeRequests.remove(id))closedWindow=true;releaseIfUnused();return true;}
                if(message.what==3){String name=bundle.getString("name");JSONObject value=new JSONObject(bundle.getString("json"));if(name.equals("pipimaoAndroidAuth"))authRoutes.put(value.getString("id"),this);owner.emit(name,value);return true;}
                if(message.what==5&&owner.activity!=null){SurfaceControlViewHost.SurfacePackage surface=bundle.getParcelable("surface");owner.activity.acceptSurface(bundle.getString("id"),surface);return true;}
            }catch(Exception e){android.util.Log.e("Pipimao","账号空间消息失败",e);}
            return true;
        }
        Connection(String name,int slot){this.name=name;this.slot=slot;}
        void releaseIfUnused(){if(closedWindow&&pending.isEmpty()&&definitions.values().stream().noneMatch(definition->name.equals(definition.optString("profile")))){owner.unbindService(this);profiles.remove(name);slots.clear(slot);}}
        public void onServiceConnected(ComponentName component,IBinder binder){owner.main.removeCallbacks(initTimeout);owner.main.postDelayed(initTimeout,60000);remote=new Messenger(binder);try{Message start=Message.obtain(null,0);Bundle value=new Bundle();value.putString("profile",name);value.putInt("slot",slot);start.setData(value);start.replyTo=receive;remote.send(start);}catch(Exception e){onServiceDisconnected(component);}}
        public void onServiceDisconnected(ComponentName component){ready=false;remote=null;for(String id:pending)owner.error(id,"独立账号进程已退出，当前操作需核对；不会自动重试");pending.clear();queued.clear();for(var entry:definitions.entrySet())if(name.equals(entry.getValue().optString("profile")))try{owner.emit("pipimaoAndroidWebsite",new JSONObject().put("id",entry.getKey()).put("state",new JSONObject().put("error","独立账号进程已退出，请核对网页后重新打开").put("loading",false)));}catch(Exception ignored){}}
        void send(String id,String method,JSONObject data)throws Exception{
            if(!method.equals("cancel"))pending.add(id);
            Message request=Message.obtain(null,1);Bundle bundle=new Bundle();bundle.putString("json",new JSONObject().put("id",id).put("method",method).put("data",data).toString());request.setData(bundle);request.replyTo=receive;
            if(ready)ProfileTransport.send(remote,request);else queued.add(request);
        }
        void panel(String id,IBinder token,int x,int y,int width,int height,int clip){
            Message request=Message.obtain(null,4);Bundle values=new Bundle();
            values.putString("id",id);values.putBinder("token",token);values.putInt("x",x);values.putInt("y",y);
            values.putInt("width",width);values.putInt("height",height);values.putInt("clip",clip);
            request.setData(values);request.replyTo=receive;
            try{if(ready)ProfileTransport.send(remote,request);else queued.add(request);}catch(RemoteException e){owner.error(id,"旧版窗口连接已断开");}
        }
        void surface(String id,IBinder token,int width,int height)throws Exception{
            Message request=Message.obtain(null,4);Bundle value=new Bundle();value.putString("id",id);value.putBinder("token",token);value.putInt("width",width);value.putInt("height",height);request.setData(value);request.replyTo=receive;if(ready)ProfileTransport.send(remote,request);else queued.add(request);
        }
    }
}
