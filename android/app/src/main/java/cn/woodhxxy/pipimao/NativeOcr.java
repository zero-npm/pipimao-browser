package cn.woodhxxy.pipimao;

import android.graphics.*;
import android.util.Base64;
import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.text.*;
import com.google.mlkit.vision.text.chinese.ChineseTextRecognizerOptions;
import java.util.*;
import org.json.*;

/** Bundled on-device model; image bytes never leave the application. */
final class NativeOcr {
    final ExecutionService owner;
    final TextRecognizer recognizer=TextRecognition.getClient(new ChineseTextRecognizerOptions.Builder().build());
    final Set<String> jobs=new HashSet<>();
    int inFlight=0;
    NativeOcr(ExecutionService owner){this.owner=owner;}
    void recognize(String id,JSONObject data)throws Exception{
        if(inFlight>=2)throw new IllegalStateException("本机 OCR 正忙，请稍后重试");
        String image=data.getString("image"),prefix="data:image/png;base64,";
        if(!image.startsWith(prefix)||image.length()>12*1024*1024)throw new IllegalArgumentException("OCR 仅接受预算内的 PNG 图片");
        byte[] bytes=Base64.decode(image.substring(prefix.length()),Base64.DEFAULT);
        BitmapFactory.Options bounds=new BitmapFactory.Options();bounds.inJustDecodeBounds=true;BitmapFactory.decodeByteArray(bytes,0,bytes.length,bounds);
        if(bounds.outWidth<1||bounds.outHeight<1||bounds.outWidth>4096||bounds.outHeight>4096||(long)bounds.outWidth*bounds.outHeight>8*1024*1024)throw new IllegalArgumentException("OCR 图片尺寸超过预算");
        Bitmap bitmap=BitmapFactory.decodeByteArray(bytes,0,bytes.length);
        if(bitmap==null)throw new IllegalArgumentException("无法解码 OCR 图片");
        jobs.add(id);inFlight++;
        try{
            recognizer.process(InputImage.fromBitmap(bitmap,0)).addOnCompleteListener(task->{
                try{
                    if(!jobs.remove(id))return;
                    if(!task.isSuccessful()){owner.reply(id,owner.object("available",false,"text","","message","本机 OCR 不可用，请手动核对输入"));return;}
                    Text result=task.getResult();JSONArray lines=new JSONArray();int words=0;
                    for(Text.TextBlock block:result.getTextBlocks())for(Text.Line line:block.getLines()){
                        if(lines.length()>=1500)throw new IllegalStateException("OCR 文字超过数量预算");
                        JSONArray elements=new JSONArray();
                        for(Text.Element element:line.getElements()){
                            if(++words>10000)throw new IllegalStateException("OCR 文字超过数量预算");
                            Rect r=element.getBoundingBox();if(r==null)continue;
                            elements.put(owner.object("text",element.getText(),"x",r.left,"y",r.top,"width",r.width(),"height",r.height()));
                        }
                        lines.put(owner.object("text",line.getText(),"words",elements));
                    }
                    if(result.getText().length()>64000)throw new IllegalStateException("OCR 文字超过长度预算");
                    owner.reply(id,owner.object("available",true,"text",result.getText(),"lines",lines,"width",bitmap.getWidth(),"height",bitmap.getHeight(),"engine","ML Kit Chinese (bundled)"));
                }catch(Exception error){owner.error(id,error.getMessage());}finally{inFlight--;bitmap.recycle();}
            });
        }catch(Exception error){jobs.remove(id);inFlight--;bitmap.recycle();throw error;}
    }
    void cancel(String id){jobs.remove(id);}
    void close(){jobs.clear();recognizer.close();}
}
