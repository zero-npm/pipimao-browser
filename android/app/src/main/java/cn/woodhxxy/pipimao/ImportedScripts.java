package cn.woodhxxy.pipimao;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
import org.json.*;

final class ImportedScripts {
    static String relative(String value)throws IOException{
        if(value.isEmpty()||value.length()>1024||value.startsWith("/")||value.contains("\\"))throw new IOException("导入路径无效");
        for(String part:value.split("/",-1))if(part.isEmpty()||part.equals(".")||part.equals("..")||part.matches(".*[\\p{Cntrl}<>:\"|?*].*")||part.matches(".*[. ]$")||part.matches("(?i)(con|prn|aux|nul|com[1-9]|lpt[1-9])(\\..*)?"))throw new IOException("导入文件名无效");
        return value;
    }
    static void rewrite(Object value,File root)throws Exception{
        if(value instanceof JSONObject obj){
            for(Iterator<String> it=obj.keys();it.hasNext();){String key=it.next();
                Object item=obj.get(key);
                if(Set.of("filePath","thenFile","elseFile").contains(key)&&item instanceof String s&&s.startsWith("pipimao-import://"))obj.put(key,new File(root,relative(s.substring(17))).getAbsolutePath());
                else rewrite(item,root);
            }
        }else if(value instanceof JSONArray a)for(int i=0;i<a.length();i++)rewrite(a.get(i),root);
    }
    static JSONObject install(ExecutionService owner,JSONObject data)throws Exception{
        JSONArray files=data.getJSONArray("files");if(files.length()<1||files.length()>32)throw new IOException("导入文件数量无效");
        File root=new File(owner.getFilesDir(),"scripts/converted-"+UUID.randomUUID());if(!root.mkdirs())throw new IOException("无法创建转换目录");
        try{
            long total=0;Set<String> names=new HashSet<>();String entry=relative(data.getString("entry"));JSONObject config=null;
            for(int i=0;i<files.length();i++){
                JSONObject item=files.getJSONObject(i);String name=relative(item.getString("name"));if(!names.add(name.toLowerCase(Locale.ROOT)))throw new IOException("文件名重复");
                String text=item.getString("text");byte[] original=text.getBytes(StandardCharsets.UTF_8);total+=original.length;if(original.length>1024*1024||total>4*1024*1024)throw new IOException("导入超过大小限制");
                if(name.toLowerCase(Locale.ROOT).endsWith(".json")){JSONObject doc=new JSONObject(text);if(!doc.optString("format").equals("pipimao-script-set"))throw new IOException("转换脚本格式无效");rewrite(doc,root);text=doc.toString(2);if(name.equals(entry))config=doc.getJSONObject("config");}
                else if(!name.toLowerCase(Locale.ROOT).matches(".*\\.(js|zdjs)$"))throw new IOException("只保存转换后的JSON和明文插件");
                File target=new File(root,name);target.getParentFile().mkdirs();Files.write(target.toPath(),text.getBytes(StandardCharsets.UTF_8),StandardOpenOption.CREATE_NEW);
            }
            if(config==null)throw new IOException("主脚本不存在");
            return new JSONObject().put("root",root.getAbsolutePath()).put("filePath",new File(root,entry).getAbsolutePath()).put("config",config);
        }catch(Exception error){remove(owner,root.getAbsolutePath());throw error;}
    }
    static void remove(ExecutionService owner,String value)throws IOException{
        File root=new File(value).getCanonicalFile(),parent=new File(owner.getFilesDir(),"scripts").getCanonicalFile();
        if(!parent.equals(root.getParentFile())||!root.getName().matches("converted-[0-9a-fA-F-]{36}"))throw new IOException("不能删除非转换目录");
        if(root.exists())try(var paths=Files.walk(root.toPath())){for(Path p:paths.sorted(Comparator.reverseOrder()).collect(java.util.stream.Collectors.toList()))Files.delete(p);}
    }
}
