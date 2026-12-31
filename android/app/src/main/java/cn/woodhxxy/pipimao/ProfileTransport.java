package cn.woodhxxy.pipimao;

import android.os.*;
import java.util.*;

/** Bounded chunks avoid Android Binder's transaction limit for HTML and previews. */
final class ProfileTransport {
    static final int PART=48*1024,MAX=8*1024*1024;
    static void send(Messenger target,Message message)throws RemoteException{
        String json=message.getData().getString("json");
        if(json==null||json.length()<=PART){target.send(message);return;}
        if(json.length()>MAX)throw new IllegalArgumentException("独立账号消息超过8 MiB预算");
        String token=UUID.randomUUID().toString();int total=(json.length()+PART-1)/PART;
        for(int index=0;index<total;index++){
            Message part=Message.obtain(null,10);Bundle data=new Bundle();data.putInt("kind",message.what);data.putString("name",message.getData().getString("name"));
            data.putString("token",token);data.putInt("index",index);data.putInt("total",total);data.putString("json",json.substring(index*PART,Math.min(json.length(),(index+1)*PART)));
            part.setData(data);part.replyTo=message.replyTo;target.send(part);
        }
    }
    static final class Collector {
        final Map<String,Item> items=new HashMap<>();int bytes=0;
        Message accept(Message message){
            if(message.what!=10)return message;
            long now=SystemClock.elapsedRealtime();
            for(var entry:new ArrayList<>(items.entrySet()))if(now-entry.getValue().created>30000){bytes-=entry.getValue().text.length()*2;items.remove(entry.getKey());}
            Bundle data=message.getData();String token=data.getString("token"),text=data.getString("json");int index=data.getInt("index"),total=data.getInt("total");
            if(text==null||text.length()>PART||total<1||total>(MAX+PART-1)/PART||index<0||index>=total)throw new IllegalArgumentException("独立账号消息分块无效");
            Item item=items.get(token);
            if(item==null){if(index!=0||items.size()>=8)throw new IllegalArgumentException("独立账号消息队列已满");item=new Item(total,data.getInt("kind"),data.getString("name"),message.replyTo);items.put(token,item);}
            if(item.next!=index||item.total!=total||bytes+text.length()*2>16*1024*1024)throw new IllegalArgumentException("独立账号消息顺序或总大小无效");
            item.text.append(text);bytes+=text.length()*2;item.next++;
            if(item.next!=item.total)return null;
            items.remove(token);bytes-=item.text.length()*2;Message result=Message.obtain(null,item.kind);Bundle value=new Bundle();value.putString("json",item.text.toString());value.putString("name",item.name);result.setData(value);result.replyTo=item.reply;return result;
        }
    }
    static final class Item {
        final int total,kind;final String name;final Messenger reply;final long created=SystemClock.elapsedRealtime();
        final StringBuilder text=new StringBuilder();int next=0;
        Item(int total,int kind,String name,Messenger reply){this.total=total;this.kind=kind;this.name=name;this.reply=reply;}
    }
}
