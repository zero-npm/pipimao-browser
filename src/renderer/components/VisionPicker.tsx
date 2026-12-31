import { useEffect, useRef, useState } from "react";
import type { AdvancedStep } from "../../shared/advanced-scripts";
import {
  colorAt,
  locate,
  packTemplate,
  regionBox,
  type Box,
  type Hit,
} from "../../shared/vision";
import { imagePixels } from "../../shared/canvas-pixels";
import { checkTemplatePng } from "../../shared/template-png.mjs";

type Params = AdvancedStep["params"];
export function VisionPicker({
  type,
  p,
  update,
}: {
  type: string;
  p: Params;
  update: (patch: Params) => void;
}) {
  const [frame, setFrame] = useState<ImageData | null>(null),
    [mode, setMode] = useState("point");
  const [start, setStart] = useState<{ x: number; y: number } | null>(null),
    [hit, setHit] = useState<Hit | null>(null);
  const [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const latestUpdate=useRef(update),fileVersion=useRef(0);
  latestUpdate.current=update;
  const [pickerId] = useState(() => crypto.randomUUID());
  const hasTarget = ["if-visual", "wait-visual", "click-visual"].includes(type);
  const template = hasTarget && p.source === "template";
  useEffect(() => {
    setStart(null);
    setHit(null);
    setMessage("");
    setMode(
      type === "read-color" || (hasTarget && !template) ? "point" : "region",
    );
  }, [type, template, hasTarget]);
  useEffect(() => {
    if (!frame || !canvas.current) return;
    const ctx = canvas.current.getContext("2d")!;
    ctx.putImageData(frame, 0, 0);
    const outline = (b: Box, color: string) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(1, frame.width / 320);
      ctx.strokeRect(b.x, b.y, b.width, b.height);
    };
    if (type !== "read-color") {
      try {
        outline(regionBox(frame, String(p.region)), "#0ba9ae");
      } catch {}
    }
    if (start) outline({ ...start, width: 4, height: 4 }, "#ff5825");
    if (hit) {
      outline(hit, "#ff5825");
      outline(
        { x: hit.tapX - 2, y: hit.tapY - 2, width: 4, height: 4 },
        "#ff5825",
      );
    }
  }, [frame, start, hit, p.region, type]);
  const sample = (x: number, y: number) => {
    if (!frame) return;
    const percent = (v: number) => Math.round(v * 1000000) / 10000;
    try {
      setHit(null);
      if (mode === "point") {
        const color = colorAt(frame, x, y);
        update(
          type === "read-color"
            ? {
                x: percent((x + 0.5) / frame.width),
                y: percent((y + 0.5) / frame.height),
              }
            : { color },
        );
        setMessage("取样颜色 " + color);
        return;
      }
      if (!start) {
        setStart({ x, y });
        setMessage(mode==="offset"?"再点一次，选取辅助色点":"再点一次，确定对角");
        return;
      }
      if(mode==="offset"){
        setStart(null);
        const main=colorAt(frame,start.x,start.y);
        if(p.offsets && main!==String(p.color).toUpperCase())throw Error("请从同一主色点添加辅助色点，或先清空辅助色点");
        const offsets=String(p.offsets||"").split(";").filter(Boolean);
        if(offsets.length>=16)throw Error("最多支持 16 个辅助色点");
        if(start.x===x && start.y===y)throw Error("辅助色点需与主色点错开");
        offsets.push([x-start.x,y-start.y,colorAt(frame,x,y)].join(","));
        update({color:main,offsets:offsets.join(";")});
        setMessage("已添加辅助色点");return;
      }
      const box = {
        x: Math.min(x, start.x),
        y: Math.min(y, start.y),
        width: Math.abs(x - start.x) + 1,
        height: Math.abs(y - start.y) + 1,
      };
      setStart(null);
      if (mode === "template")
        update({
          template: packTemplate(frame, box),
          referenceWidth: frame.width,
        });
      else {
        const left = percent(box.x / frame.width),
          top = percent(box.y / frame.height);
        update({
          region: [
            left,
            top,
            +(percent((box.x + box.width) / frame.width) - left).toFixed(4),
            +(percent((box.y + box.height) / frame.height) - top).toFixed(4),
          ].join(","),
        });
      }
      setMessage(mode === "template" ? "模板已截取" : "识别选区已更新");
    } catch (e) {
      setMessage((e as Error).message);
    }
  };
  return (
    <div className="vision-tools">
      <button
        type="button"
        className="secondary-button"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setStart(null);
          setHit(null);
          setFrame(null);
          try {
            const url = await window.pipimao.capturePreview();
            if (!url) throw Error("请打开目标网页后再取样");
            setFrame(await imagePixels(url));
            setMessage("已冻结当前网页画面");
          } catch (e) {
            setMessage((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? "正在取帧…" : frame ? "重新截图" : "截取当前网页"}
      </button>
      {template && (
        <label>
          导入 PNG 模板（最大 64 × 64 像素）
          <input
            type="file"
            accept="image/png"
            data-vision-picker={pickerId}
            onChange={async (e) => {
              const input=e.currentTarget,version=++fileVersion.current;
              const f = e.target.files?.[0];
              e.target.value = "";
              if (!f) return;
              const url = URL.createObjectURL(f);
              try {
                if (f.size > 512 * 1024)
                  throw Error("请选择 512 KiB 以内的 PNG 文件");
                checkTemplatePng(
                  new Uint8Array(await f.slice(0, 33).arrayBuffer()),
                );
                const img = await imagePixels(url);
                if(!input.isConnected || version!==fileVersion.current)return;
                latestUpdate.current({
                  template: packTemplate(img, {
                    x: 0,
                    y: 0,
                    width: img.width,
                    height: img.height,
                  }),
                  referenceWidth: 0,
                  relativeScale: false,
                });
                setMessage("模板已导入");
              } catch (e) {
                setMessage((e as Error).message);
              } finally {
                URL.revokeObjectURL(url);
              }
            }}
          />
        </label>
      )}
      {template && (
        <small>
          {p.template
            ? "已选模板 " + String(p.template).split(":")[0]
            : "尚未选择模板"}
        </small>
      )}
      {frame && (
        <>
          <label>
            截图操作
            <select
              value={mode}
              onChange={(e) => {
                setMode(e.target.value);
                setStart(null);
                setHit(null);
              }}
            >
              {hasTarget && !template && <option value="offset">依次点选主色和辅助色点</option>}
              {(type === "read-color" || (hasTarget && !template)) && (
                <option value="point">点选取色</option>
              )}
              {type !== "read-color" && (
                <option value="region">点选两角设置区域</option>
              )}
              {template && <option value="template">点选两角截取模板</option>}
            </select>
          </label>
          <canvas
            ref={canvas}
            aria-label="冻结的目标网页画面"
            width={frame.width}
            height={frame.height}
            style={{
              display: "block",
              width: "100%",
              height: "auto",
              cursor: "crosshair",
            }}
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              sample(
                Math.min(
                  frame.width - 1,
                  Math.floor(
                    ((e.clientX - rect.left) * frame.width) / rect.width,
                  ),
                ),
                Math.min(
                  frame.height - 1,
                  Math.floor(
                    ((e.clientY - rect.top) * frame.height) / rect.height,
                  ),
                ),
              );
            }}
          />
          {hasTarget && (
            <button
              type="button"
              className="secondary-button"
              onClick={() => {
                try {
                  const n = Number(p.index) || 1,
                    hits = locate(frame, p, Math.max(2, n)),
                    match = hits[n - 1];
                  setHit(match ?? null);
                  setMessage(
                    !match
                      ? "未找到指定目标"
                      : hits.length > 1 && !Number(p.index)
                        ? "找到多个目标，默认点击会停止"
                        : "已匹配，预计点击像素 " +
                          match.tapX +
                          ", " +
                          match.tapY +
                          (match.score === undefined
                            ? ""
                            : "，相似度 " +
                              (match.score * 100).toFixed(1) +
                              "%"),
                  );
                } catch (e) {
                  setHit(null);
                  setMessage((e as Error).message);
                }
              }}
            >
              在截图中测试
            </button>
          )}
        </>
      )}
      {message && <p role="status">{message}</p>}
    </div>
  );
}
