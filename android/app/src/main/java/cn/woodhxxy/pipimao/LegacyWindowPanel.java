package cn.woodhxxy.pipimao;

import android.content.Context;
import android.graphics.PixelFormat;
import android.os.Bundle;
import android.os.IBinder;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.webkit.WebView;
import android.widget.FrameLayout;

/** API 28–29: an application child window hosted by the account process. */
final class LegacyWindowPanel {
    final WebView web;
    final WindowManager manager;
    FrameLayout frame;
    IBinder parentToken;
    LegacyWindowPanel(WebView web){
        this.web=web;
        manager=(WindowManager)web.getContext().getSystemService(Context.WINDOW_SERVICE);
    }
    void update(Bundle data){
        IBinder token=data.getBinder("token");
        if(token==null){close();return;}
        if(token!=parentToken)close();
        int width=data.getInt("width"),height=data.getInt("height");
        WindowManager.LayoutParams bounds=new WindowManager.LayoutParams(
                data.getInt("clip"),height,WindowManager.LayoutParams.TYPE_APPLICATION_PANEL,
                WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL|WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
                PixelFormat.OPAQUE);
        bounds.gravity=Gravity.TOP|Gravity.LEFT;
        bounds.x=data.getInt("x");bounds.y=data.getInt("y");bounds.token=token;
        bounds.softInputMode=WindowManager.LayoutParams.SOFT_INPUT_ADJUST_PAN;
        if(frame==null){
            FrameLayout fresh=new FrameLayout(web.getContext());
            fresh.addView(web,new FrameLayout.LayoutParams(width,height));
            try{manager.addView(fresh,bounds);}catch(RuntimeException error){fresh.removeView(web);throw error;}
            frame=fresh;parentToken=token;
        }else{
            web.setLayoutParams(new FrameLayout.LayoutParams(width,height));
            manager.updateViewLayout(frame,bounds);
        }
    }
    void close(){
        if(frame==null)return;
        frame.removeView(web);
        if(frame.isAttachedToWindow())manager.removeViewImmediate(frame);
        parentToken=null;frame=null;
    }
}
