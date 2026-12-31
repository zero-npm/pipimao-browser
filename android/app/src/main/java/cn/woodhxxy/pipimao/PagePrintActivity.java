package cn.woodhxxy.pipimao;

import android.app.Activity;
import android.os.*;
import android.print.*;
import android.widget.Toast;

/** Prints the existing account WebView through Android's normal print lifecycle. */
public class PagePrintActivity extends Activity {
    static boolean printing=false;
    boolean ownsPrint=false;
    void failure(String message){ExecutionService service=ExecutionService.instance;if(service!=null)try{service.emit("pipimaoAndroidNotice",service.object("text",message));}catch(Exception ignored){}Toast.makeText(this,message,Toast.LENGTH_LONG).show();finish();}
    @Override public void onCreate(Bundle saved){
        super.onCreate(saved);
        if(printing){failure("已有网页正在打印");return;}
        try{
            ExecutionService service=ExecutionService.instance;
            ExecutionService.Window window=service==null?null:service.windows.get(getIntent().getStringExtra("windowId"));
            if(service==null||!service.profileMode()||window==null)throw new IllegalStateException("打印窗口已关闭");
            service.webUrl(window.web.getUrl());
            PrintDocumentAdapter original=window.web.createPrintDocumentAdapter("皮皮猫网页");printing=true;ownsPrint=true;
            PrintDocumentAdapter adapter=new PrintDocumentAdapter(){
                @Override public void onStart(){original.onStart();}
                @Override public void onLayout(PrintAttributes oldValue,PrintAttributes newValue,CancellationSignal signal,LayoutResultCallback callback,Bundle extras){original.onLayout(oldValue,newValue,signal,callback,extras);}
                @Override public void onWrite(PageRange[] pages,ParcelFileDescriptor output,CancellationSignal signal,WriteResultCallback callback){original.onWrite(pages,output,signal,callback);}
                @Override public void onFinish(){try{original.onFinish();}finally{printing=false;finish();}}
            };
            PrintManager manager=(PrintManager)getSystemService(PRINT_SERVICE);if(manager==null)throw new IllegalStateException("系统打印服务不可用");
            manager.print("皮皮猫网页",adapter,null);
        }catch(Exception error){failure("无法打印当前网页："+error.getMessage());}
    }
    @Override protected void onDestroy(){if(ownsPrint)printing=false;super.onDestroy();}
}
