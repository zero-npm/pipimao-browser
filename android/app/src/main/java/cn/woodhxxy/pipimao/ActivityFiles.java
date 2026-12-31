package cn.woodhxxy.pipimao;

import android.app.*;
import android.content.*;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.provider.OpenableColumns;
import java.io.*;
import java.nio.*;
import java.nio.charset.*;
import java.nio.file.Files;
import java.util.*;
import org.json.*;

/** SAF grants are copied into a bounded app-private script library. */
final class ActivityFiles {
    final MainActivity activity;String id,method;JSONObject data;
    ActivityFiles(MainActivity activity){this.activity=activity;}
    void open(String request,String operation,JSONObject value)throws Exception{
        if(id!=null)throw new IllegalStateException("已有文件选择正在进行，请先完成或取消");
        id=request;method=operation;data=value;Intent intent;
        if(operation.equals("files.downloadPath")){intent=new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);}
        else if(operation.equals("files.download")){intent=new Intent(Intent.ACTION_CREATE_DOCUMENT).setType(value.optString("mime","application/octet-stream")).addCategory(Intent.CATEGORY_OPENABLE).putExtra(Intent.EXTRA_TITLE,value.optString("name","下载文件"));}
        else if(operation.equals("files.choose")){
            new AlertDialog.Builder(activity).setTitle("导入本机脚本").setItems(new String[]{"选择文件","授权文件夹（包含子脚本和插件）"},(dialog,index)->{
                Intent picker=index==0?new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("*/*").addCategory(Intent.CATEGORY_OPENABLE):new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
                activity.startActivityForResult(picker,81+index);
            }).setOnCancelListener(dialog->finish(null,null)).show();return;
        }else if(operation.endsWith("export")||operation.equals("files.export")){
            intent=new Intent(Intent.ACTION_CREATE_DOCUMENT).setType("application/json").addCategory(Intent.CATEGORY_OPENABLE).putExtra(Intent.EXTRA_TITLE,value.optString("name","皮皮猫书签.json"));
        }else intent=new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("application/json").addCategory(Intent.CATEGORY_OPENABLE);
        activity.startActivityForResult(intent,80);
    }
    void result(int request,int status,Intent result){
        if(request<80||request>82||id==null)return;
        if(status!=Activity.RESULT_OK||result==null||result.getData()==null){finish(null,null);return;}
        Uri uri=result.getData();
        try{
            if(method.equals("files.downloadPath")){
                activity.getContentResolver().takePersistableUriPermission(uri,Intent.FLAG_GRANT_READ_URI_PERMISSION|Intent.FLAG_GRANT_WRITE_URI_PERMISSION);finish(uri.toString(),null);return;
            }
            if(method.equals("files.download")){int flags=result.getFlags()&(Intent.FLAG_GRANT_READ_URI_PERMISSION|Intent.FLAG_GRANT_WRITE_URI_PERMISSION);if((result.getFlags()&Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)!=0)activity.getContentResolver().takePersistableUriPermission(uri,flags);finish(uri.toString(),null);return;}
            if(method.endsWith("export")||method.equals("files.export")){
                String text=data.has("text")?data.getString("text"):new JSONObject().put("version",1).put("bookmarks",data.getJSONArray("records")).toString(2);
                try(OutputStream out=activity.getContentResolver().openOutputStream(uri,"wt")){if(out==null)throw new IOException("无法写入所选文件");out.write(text.getBytes(StandardCharsets.UTF_8));}
                finish(new JSONObject().put("filePath",uri.toString()).put("name",name(uri)),null);return;
            }
            if(method.startsWith("library.")){
                JSONObject input=new JSONObject(text(read(uri,5*1024*1024)));finish(input.getJSONArray("bookmarks"),null);return;
            }
            File root=new File(activity.getFilesDir(),"scripts/"+UUID.randomUUID());if(!root.mkdirs())throw new IOException("无法创建本机脚本库");
            if(request==82){
                activity.getContentResolver().takePersistableUriPermission(uri,Intent.FLAG_GRANT_READ_URI_PERMISSION);
                ArrayList<File> options=new ArrayList<>();long[] budget={0,0};
                copyTree(uri,DocumentsContract.getTreeDocumentId(uri),root,0,options,budget);
                String kind=data.optString("kind");options.removeIf(file->{String lower=file.getName().toLowerCase(Locale.ROOT);return kind.equals("plugin")?!(lower.endsWith(".js")||lower.endsWith(".zdjs")):!lower.endsWith(".json");});
                if(options.isEmpty())throw new IOException("文件夹中没有对应脚本文件");
                String[] labels=options.stream().map(file->root.toPath().relativize(file.toPath()).toString()).toArray(String[]::new);
                new AlertDialog.Builder(activity).setTitle("选择脚本文件").setItems(labels,(dialog,index)->{try{selected(options.get(index));}catch(Exception e){finish(null,e.getMessage());}}).setOnCancelListener(dialog->finish(null,null)).show();
            }else{
                String name=name(uri);validateName(name);File target=new File(root,name);byte[] bytes=read(uri,data.optString("kind").equals("plugin")?256*1024:1024*1024);text(bytes);Files.write(target.toPath(),bytes);selected(target);
            }
        }catch(Exception e){finish(null,e.getMessage());}
    }
    void selected(File file)throws Exception{
        String name=file.getName().toLowerCase(Locale.ROOT),kind=data.optString("kind");
        if(kind.equals("plugin")?!name.endsWith(".js")&&!name.endsWith(".zdjs"):!name.endsWith(".json"))throw new IOException("请选择对应的 JSON 脚本或明文 JS 插件");
        byte[] bytes=Files.readAllBytes(file.toPath());finish(new JSONObject().put("filePath",file.getAbsolutePath()).put("name",file.getName()).put("text",text(bytes)).put("bytes",bytes.length),null);
    }
    void copyTree(Uri tree,String parent,File target,int depth,List<File> files,long[] budget)throws Exception{
        if(depth>8)throw new IOException("脚本文件夹嵌套不能超过8层");
        Uri children=DocumentsContract.buildChildDocumentsUriUsingTree(tree,parent);
        try(Cursor cursor=activity.getContentResolver().query(children,new String[]{DocumentsContract.Document.COLUMN_DOCUMENT_ID,DocumentsContract.Document.COLUMN_DISPLAY_NAME,DocumentsContract.Document.COLUMN_MIME_TYPE},null,null,null)){
            if(cursor==null)throw new IOException("无法读取授权文件夹");
            while(cursor.moveToNext()){
                String key=cursor.getString(0),name=cursor.getString(1),mime=cursor.getString(2);validateName(name);File destination=new File(target,name);
                if(mime.equals(DocumentsContract.Document.MIME_TYPE_DIR)){if(!destination.mkdirs())throw new IOException("无法复制脚本文件夹");copyTree(tree,key,destination,depth+1,files,budget);continue;}
                String lower=name.toLowerCase(Locale.ROOT);if(!lower.endsWith(".json")&&!lower.endsWith(".js")&&!lower.endsWith(".zdjs"))continue;
                if(++budget[0]>32)throw new IOException("一次最多导入32个脚本与插件文件，请选择更小的文件夹");
                byte[] bytes=read(DocumentsContract.buildDocumentUriUsingTree(tree,key),lower.endsWith(".json")?1024*1024:256*1024);budget[1]+=bytes.length;
                if(budget[1]>4*1024*1024)throw new IOException("脚本库导入总大小不能超过4 MiB");text(bytes);Files.write(destination.toPath(),bytes);files.add(destination);
            }
        }
    }
    byte[] read(Uri uri,int limit)throws Exception{
        try(InputStream in=activity.getContentResolver().openInputStream(uri);ByteArrayOutputStream out=new ByteArrayOutputStream()){
            if(in==null)throw new IOException("无法读取所选文件");byte[] buffer=new byte[8192];int count;
            while((count=in.read(buffer))!=-1){if(out.size()+count>limit)throw new IOException("所选文件超过大小限制");out.write(buffer,0,count);}return out.toByteArray();
        }
    }
    static String text(byte[] bytes)throws CharacterCodingException{return StandardCharsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT).onUnmappableCharacter(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(bytes)).toString();}
    String name(Uri uri){try(Cursor cursor=activity.getContentResolver().query(uri,new String[]{OpenableColumns.DISPLAY_NAME},null,null,null)){if(cursor!=null&&cursor.moveToFirst())return cursor.getString(0);}return "脚本.json";}
    static void validateName(String name)throws IOException{if(name==null||name.isEmpty()||name.equals(".")||name.equals("..")||name.contains("/")||name.contains("\\")||name.indexOf('\0')>=0)throw new IOException("文件名无效");}
    void finish(Object value,String error){String request=id;id=null;method=null;data=null;if(activity.service!=null){if(error!=null)activity.service.error(request,error);else activity.service.reply(request,value);}}
}
