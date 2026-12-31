package cn.woodhxxy.pipimao;

import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.ColorSpace;
import android.graphics.HardwareRenderer;
import android.graphics.PixelFormat;
import android.graphics.RenderNode;
import android.hardware.HardwareBuffer;
import android.media.Image;
import android.media.ImageReader;
import android.webkit.WebView;
import java.io.IOException;

/** Capture only the account WebView, including its accelerated canvas layers. */
final class WebFrame {
    static Bitmap capture(WebView web, int x, int y, int width, int height) throws IOException {
        if (!web.isHardwareAccelerated()) {
            Bitmap bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888);
            Canvas canvas = new Canvas(bitmap);
            canvas.translate(-x, -y);
            web.draw(canvas);
            return bitmap;
        }
        long usage = HardwareBuffer.USAGE_GPU_COLOR_OUTPUT | HardwareBuffer.USAGE_GPU_SAMPLED_IMAGE;
        try (ImageReader frames = ImageReader.newInstance(width, height, PixelFormat.RGBA_8888, 2, usage)) {
            HardwareRenderer renderer = new HardwareRenderer();
            RenderNode node = new RenderNode("Account WebView capture");
            try {
                renderer.setSurface(frames.getSurface());
                renderer.setContentRoot(node);
                node.setPosition(0, 0, width, height);
                Canvas canvas = node.beginRecording();
                try {
                    canvas.drawColor(Color.WHITE);
                    canvas.translate(-web.getScrollX() - x, -web.getScrollY() - y);
                    web.draw(canvas);
                } finally {
                    node.endRecording();
                }
                renderer.createRenderRequest().setWaitForPresent(true).syncAndDraw();
                try (Image image = frames.acquireNextImage()) {
                    if (image == null) throw new IOException("未收到网页渲染帧");
                    try (HardwareBuffer buffer = image.getHardwareBuffer()) {
                        if (buffer == null) throw new IOException("无法读取网页渲染缓冲区");
                        Bitmap frame = Bitmap.wrapHardwareBuffer(buffer, ColorSpace.get(ColorSpace.Named.SRGB));
                        if (frame == null) throw new IOException("无法读取网页像素");
                        try {
                            Bitmap copy = frame.copy(Bitmap.Config.ARGB_8888, false);
                            if (copy == null) throw new IOException("无法复制网页像素");
                            return copy;
                        } finally {
                            frame.recycle();
                        }
                    }
                }
            } finally {
                renderer.destroy();
                node.discardDisplayList();
            }
        }
    }
}
