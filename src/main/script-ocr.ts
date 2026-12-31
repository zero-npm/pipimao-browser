import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { recognizeLinuxImage } from './linux-ocr.ts';
// Windows Runtime OCR stays on this machine; only the cropped image is written to a temporary file.
const script = String.raw`$ErrorActionPreference='Stop'
[Console]::InputEncoding=[Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
try {
 Add-Type -AssemblyName System.Runtime.WindowsRuntime
 $null=[Windows.Storage.StorageFile,Windows.Storage,ContentType=WindowsRuntime]
 $null=[Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime]
 $null=[Windows.Graphics.Imaging.BitmapDecoder,Windows.Foundation,ContentType=WindowsRuntime]
 $null=[Windows.Storage.Streams.IRandomAccessStream,Windows.Storage.Streams,ContentType=WindowsRuntime]
 $asTask=([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {$_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation' + [char]96 + '1'})[0]
 function Await($operation,[type]$type) { $task=$asTask.MakeGenericMethod($type).Invoke($null,@($operation));$task.Wait();return $task.Result }
 $request=[Console]::In.ReadToEnd()|ConvertFrom-Json
 $file=Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($request.path)) ([Windows.Storage.StorageFile])
 $stream=Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
 try {
  $decoder=Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
  $bitmap=Await ($decoder.GetSoftwareBitmapAsync([Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8,[Windows.Graphics.Imaging.BitmapAlphaMode]::Premultiplied)) ([Windows.Graphics.Imaging.SoftwareBitmap])
  try {
   $engine=[Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
   if($null -eq $engine){throw 'OCR language unavailable'}
   $result=Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
   $lines=@();if($request.detailed){foreach($line in $result.Lines){$words=@();foreach($word in $line.Words){$r=$word.BoundingRect;$words+=@{text=$word.Text;x=$r.X;y=$r.Y;width=$r.Width;height=$r.Height}};$lines+=@{text=$line.Text;words=$words}}}
   @{available=$true;text=$result.Text;lines=$lines}|ConvertTo-Json -Compress -Depth 8
  } finally {$bitmap.Dispose()}
 } finally {$stream.Dispose()}
} catch { @{available=$false;text='';message='Windows OCR 不可用，请手动确认输入'}|ConvertTo-Json -Compress }
`;
let activeOcr=0;
type OcrResult=Awaited<ReturnType<typeof recognizePlatformImage>>;
export async function recognizeImage(image:Buffer,timeout:number,signal:AbortSignal,detailed=false):Promise<OcrResult>{
  if(signal.aborted)throw Error('脚本已停止');
  if(activeOcr>=2)return{available:false,text:'',message:'本机 OCR 正忙，请稍后重试'};
  activeOcr++;
  try{return await recognizePlatformImage(image,timeout,signal,detailed);}finally{activeOcr--;}
}
async function recognizePlatformImage(
  image: Buffer,
  timeout: number,
  signal: AbortSignal,
  detailed = false,
): Promise<{
  available: boolean;
  text: string;
  message?: string;
  lines?: {
    text: string;
    words: {
      text: string;
      x: number;
      y: number;
      width: number;
      height: number;
    }[];
  }[];
}> {
  if (process.platform !== "win32" && process.platform !== "linux")
    return {
      available: false,
      text: "",
      message: "当前系统不支持 Windows OCR",
    };
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "pipimao-ocr-")),
    file = path.join(folder, "image.png");
  let child: ReturnType<typeof spawn> | undefined;
  try {
    if (signal.aborted) throw Error("脚本已停止");
    await fs.writeFile(file, image);
    if(process.platform==='linux')return await recognizeLinuxImage(file,timeout,signal);
    return await new Promise((resolve, reject) => {
      let output = "",
        settled = false;
      const finish = (error?: Error, value?: any) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal.removeEventListener("abort", abort);
        child?.kill();
        if (error) reject(error);
        else resolve(value);
      };
      const abort = () => finish(Error("脚本已停止"));
      const timer = setTimeout(
        () =>
          finish(undefined, {
            available: false,
            text: "",
            message: "OCR 超时，请手动确认输入",
          }),
        Math.max(100, timeout),
      );
      signal.addEventListener("abort", abort, { once: true });
      child = spawn(
        path.join(
          process.env.SystemRoot || "C:/Windows",
          "System32/WindowsPowerShell/v1.0/powershell.exe",
        ),
        [
          "-NoProfile",
          "-NonInteractive",
          "-WindowStyle",
          "Hidden",
          "-EncodedCommand",
          Buffer.from(script, "utf16le").toString("base64"),
        ],
        { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] },
      );
      child.stdout!.setEncoding("utf8");
      child.stdout!.on("data", (part) => {
        output += part;
        if (output.length > (detailed ? 400000 : 20000))
          finish(undefined, {
            available: false,
            text: "",
            message: "OCR 结果过长",
          });
      });
      child.stderr!.resume();
      child.on("error", () =>
        finish(undefined, {
          available: false,
          text: "",
          message: "无法启动本机 OCR",
        }),
      );
      child.on("exit", () => {
        try {
          const r = JSON.parse(output.replace(/^\uFEFF/, ""));
          finish(undefined, {
            available: r.available === true,
            text: String(r.text || "").slice(0, detailed ? 100000 : 128),
            lines:
              detailed && Array.isArray(r.lines)
                ? r.lines.slice(0, 1500)
                : undefined,
            message: r.message,
          });
        } catch {
          finish(undefined, {
            available: false,
            text: "",
            message: "无法读取 OCR 结果",
          });
        }
      });
      child.stdin!.on("error", () => {});
      child.stdin!.end(JSON.stringify({ path: file, detailed }));
      if (signal.aborted) abort();
    });
  } finally {
    child?.kill();
    if (
      path.resolve(path.dirname(folder)) === path.resolve(os.tmpdir()) &&
      path.basename(folder).startsWith("pipimao-ocr-")
    )
      await fs.rm(folder, {
        recursive: true,
        force: true,
        maxRetries: 5,
        retryDelay: 100,
      });
  }
}
