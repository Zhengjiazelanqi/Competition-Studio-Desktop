import { useEffect, useEffectEvent, useRef, useState } from "react";
import {
  ArrowUpRight,
  Blend,
  Box,
  ChevronLeft,
  ChevronRight,
  Columns2,
  FileImage,
  Grid2X2,
  Hand,
  ImageOff,
  Maximize,
  Minus,
  MousePointer2,
  Plus,
  RotateCcw,
  Scan,
  SquareDashedMousePointer,
  X,
} from "lucide-react";
import type { FileRecord } from "./contracts";
import { request } from "./request";
import "./studio-canvas.css";

type Point = { x: number; y: number };
export type CanvasRegion = Point & { w: number; h: number };

type CanvasProps = {
  project: string;
  files: FileRecord[];
  active: FileRecord;
  compare?: FileRecord;
  blind?: boolean;
  region?: CanvasRegion;
  onRegion?: (region?: CanvasRegion) => void;
  onSelect: (file: FileRecord) => void;
  onPreview: (file: FileRecord) => void;
  onBrowse: () => void;
  en: boolean;
  onPalette: (colors: string[]) => void;
  onCover: (url: string) => void;
};

const framesPerPage = 5;
const keyOf = (file: FileRecord) => JSON.stringify([file.path, file.modified, file.bytes]);
const label = (title: string) => ({ title, "aria-label": title });

function thumbnail(image: HTMLImageElement) {
  const canvas = document.createElement("canvas");
  const ratio = Math.min(1, 280 / Math.max(image.naturalWidth, image.naturalHeight));
  canvas.width = Math.max(1, Math.round(image.naturalWidth * ratio));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * ratio));
  const context = canvas.getContext("2d")!;
  context.imageSmoothingQuality = "high";
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas;
}

// Count visible hues, then favour colors which are both frequent and distinct.
// Do not add substitute swatches for a single-color or transparent image.
function inspectFrame(canvas: HTMLCanvasElement) {
  const { width, height } = canvas;
  const pixels = canvas.getContext("2d")!.getImageData(0, 0, width, height).data;
  const bins = new Map<number, { rgb: number[]; count: number; distance: number }>();
  let left = width,
    top = height,
    right = 0,
    bottom = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] > 8) {
      const x = (i / 4) % width,
        y = Math.floor(i / 4 / width);
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x + 1);
      bottom = Math.max(bottom, y + 1);
    }
    if (pixels[i + 3] < 128) continue;
    const r = pixels[i],
      g = pixels[i + 1],
      b = pixels[i + 2];
    const id = (r >> 4) * 256 + (g >> 4) * 16 + (b >> 4);
    const bin = bins.get(id);
    if (bin) bin.count++;
    else bins.set(id, { rgb: [r, g, b], count: 1, distance: Infinity });
  }
  const choices = [...bins.values()].sort((a, b) => b.count - a.count);
  const selected: string[] = [];
  let pick = choices[0];
  while (pick && selected.length < 5) {
    const { rgb } = pick;
    selected.push(
      "#" +
        rgb
          .map((n) => n.toString(16).padStart(2, "0"))
          .join("")
          .toUpperCase(),
    );
    for (const item of choices) {
      const d = item.rgb.reduce((sum, n, j) => sum + (n - rgb[j]) ** 2, 0);
      item.distance = Math.min(item.distance, d);
    }
    // Preserve small colored features against large neutral areas of a product render.
    const score = (item: typeof pick) => {
      const chroma = Math.max(...item.rgb) - Math.min(...item.rgb);
      return item.distance * Math.sqrt(item.count) * (1 + chroma / 48);
    };
    pick = choices.reduce((a, b) => (score(a) > score(b) ? a : b));
    if (!pick.distance) break;
  }
  // Fit the visible object, leaving a margin for translucent shadows. This only
  // adjusts the viewport. Opaque images and the full preview stay untouched.
  const extent = Math.max((right - left) / width, (bottom - top) / height);
  const scale = Math.max(1, Math.min(1.35, 0.92 / extent));
  const x = 50 * (1 - (left + right) / width);
  const y = 50 * (1 - (top + bottom) / height);
  return { colors: selected, transform: `scale(${scale}) translate(${x}%, ${y}%)` };
}

export function StudioCanvas(props: CanvasProps) {
  const { project, files, active, onSelect, onBrowse, onCover, en, blind } = props;
  const [grid, setGrid] = useState(true);
  const [thumbs, setThumbs] = useState(() => new Map<string, string>());
  const activeKey = keyOf(active);
  const index = Math.max(
    0,
    files.findIndex((f) => f.path === active.path),
  );
  const start = index - (index % framesPerPage);
  const visible = files.slice(start, start + framesPerPage);
  const pageKey = JSON.stringify(visible.map(keyOf));

  function remember(key: string, url: string) {
    setThumbs((previous) => {
      const next = new Map(previous);
      next.delete(key);
      next.set(key, url);
      if (next.size > 40) next.delete(next.keys().next().value!);
      return next;
    });
  }

  // Only decode the four other visible frames, one at a time, after the main
  // image settles. A snapshot refresh can supply a new array with identical files.
  const ready = thumbs.has(activeKey);
  useEffect(() => {
    if (!ready || blind) return;
    let live = true;
    const image = new Image();
    image.crossOrigin = "anonymous";
    async function loadFrames() {
      for (const file of visible) {
        const key = keyOf(file);
        if (thumbs.has(key)) continue;
        try {
          const url = await request("asset", { project, path: file.path });
          if (!live) return;
          image.src = url;
          await image.decode();
          if (!live) return;
          remember(key, thumbnail(image).toDataURL("image/webp", 0.85));
        } catch {
          if (!live) return;
          remember(key, "");
        }
      }
    }
    void loadFrames();
    return () => {
      live = false;
      image.removeAttribute("src");
    };
  }, [project, pageKey, activeKey, ready, blind]);

  return (
    <div className="b-art">
      <Artwork
        key={activeKey}
        {...props}
        grid={grid}
        toggleGrid={() => setGrid(!grid)}
        onCover={(url) => {
          remember(activeKey, url);
          if (url) onCover(url);
        }}
      />
      {!blind && (
        <div className="b-film">
          <div className="b-film-caption">
            <strong>{en ? "Views" : "视图"}</strong>
            <span>
              {index + 1} / {files.length}
            </span>
            {files.length > framesPerPage && (
              <>
                <button
                  {...label(en ? "Previous set" : "上一组视图")}
                  disabled={!start}
                  onClick={() => onSelect(files[start - framesPerPage])}
                >
                  <ChevronLeft size={16} />
                </button>
                <button
                  {...label(en ? "Next set" : "下一组视图")}
                  disabled={start + framesPerPage >= files.length}
                  onClick={() => onSelect(files[start + framesPerPage])}
                >
                  <ChevronRight size={16} />
                </button>
              </>
            )}
            <button className="b-browse" onClick={onBrowse}>
              {en ? "Collection" : "浏览作品"} <ArrowUpRight size={14} />
            </button>
          </div>
          <div className="frames">
            {visible.map((file, i) => {
              const key = keyOf(file);
              const thumb = thumbs.get(key);
              return (
                <button
                  key={key}
                  className="frame"
                  title={file.name}
                  aria-pressed={start + i === index}
                  data-frame={start + i}
                  onClick={() => onSelect(file)}
                >
                  <span className="frame-image">
                    {thumb ? (
                      <img src={thumb} alt="" />
                    ) : thumb === "" ? (
                      <ImageOff size={18} />
                    ) : (
                      <FileImage size={18} />
                    )}
                  </span>
                  <small>
                    {file.name.replace(/^\d+[_ -]+(?=.)/, "").replace(/\.jpe?g$|\.png$/i, "") || file.name}
                  </small>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

type Tool = "select" | "pan" | "region";
type Drag = { box: DOMRect; start: Point; origin: Point; pointerId: number };
const center = { x: 0, y: 0 };
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

// Both the pointer and the image rect are in viewport pixels. The rect already
// incorporates the CSS fit, centering of transparent renders, pan and zoom.
function rectangle({ box, start }: Drag, event: React.PointerEvent): CanvasRegion {
  const left = (start.x - box.left) / box.width;
  const top = (start.y - box.top) / box.height;
  const right = clamp((event.clientX - box.left) / box.width, 0, 1);
  const bottom = clamp((event.clientY - box.top) / box.height, 0, 1);
  return {
    x: Math.min(left, right),
    y: Math.min(top, bottom),
    w: Math.abs(left - right),
    h: Math.abs(top - bottom),
  };
}

type PaneProps = {
  project: string;
  file: FileRecord;
  side: "A" | "B";
  en: boolean;
  blind?: boolean;
  comparing: boolean;
  overlay: boolean;
  opacity: number;
  zoom: number;
  offset: Point;
  tool: Tool;
  region?: CanvasRegion;
  onPan: (offset: Point) => void;
  onTrace: (region?: CanvasRegion) => void;
  onRegion?: CanvasProps["onRegion"];
  onPreview: CanvasProps["onPreview"];
  onFrame?: (url: string, colors: string[]) => void;
};

function ImagePane({
  project,
  file,
  en,
  side,
  blind,
  comparing,
  overlay,
  opacity,
  zoom,
  offset,
  tool,
  region,
  onPan,
  onTrace,
  onRegion,
  onPreview,
  onFrame,
}: PaneProps) {
  const primary = side === "A";
  const [source, setSource] = useState("");
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [cors, setCors] = useState(true);
  const [fit, setFit] = useState<{ aspect: number; transform?: string }>();
  const image = useRef<HTMLImageElement>(null);
  const drag = useRef<Drag | null>(null);
  const missing = useEffectEvent(() => onFrame?.("", []));
  const name = blind ? (en ? "View " : "作品 ") + side : file.name;
  useEffect(() => {
    let live = true;
    request("asset", { project, path: file.path })
      .then((url) => {
        if (!url) throw new Error("Missing image");
        if (live) setSource(url);
      })
      .catch(() => {
        if (!live) return;
        setFailed(true);
        missing();
      });
    return () => {
      live = false;
    };
  }, [project, file.path, retry]);

  function loaded(img: HTMLImageElement) {
    const aspect = img.naturalWidth / img.naturalHeight;
    setFit({ aspect });
    if (!onFrame) return;
    // Some older asset protocols allow display but not pixel reads.
    if (!cors) return onFrame("", []);
    try {
      const frame = thumbnail(img);
      const { colors, transform } = inspectFrame(frame);
      setFit({ aspect, transform });
      onFrame(frame.toDataURL("image/webp", 0.85), colors);
    } catch {
      onFrame("", []);
    }
  }

  function startDrag(event: React.PointerEvent<HTMLDivElement>) {
    if (tool === "select" || !event.isPrimary || event.button !== 0 || !fit || !image.current) return;
    const target = tool === "pan" ? image.current.closest(".b-object")! : image.current;
    const box = target.getBoundingClientRect();
    const start = { x: event.clientX, y: event.clientY };
    if (!box.width || !box.height) return;
    if (
      tool === "region" &&
      (!primary || start.x < box.left || start.x > box.right || start.y < box.top || start.y > box.bottom)
    )
      return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { box, start, origin: offset, pointerId: event.pointerId };
  }
  function move(event: React.PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d || d.pointerId !== event.pointerId) return;
    if (tool === "region") onTrace(rectangle(d, event));
    if (tool === "pan") {
      // Fractions of the fitted image keep both views aligned when the viewport
      // or the second image has a different aspect ratio.
      const limit = 0.5;
      onPan({
        x: clamp(d.origin.x + (event.clientX - d.start.x) / d.box.width, -limit, limit),
        y: clamp(d.origin.y + (event.clientY - d.start.y) / d.box.height, -limit, limit),
      });
    }
  }
  function endDrag(event: React.PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d || d.pointerId !== event.pointerId) return;
    drag.current = null;
    if (tool !== "region") return;
    const r = rectangle(d, event);
    onTrace();
    if (r.w * d.box.width >= 3 && r.h * d.box.height >= 3) onRegion?.(r);
  }
  const canPreview = tool === "select" && !blind && !(overlay && !primary);
  const geometry: React.CSSProperties | undefined = fit
    ? {
        width: "min(100cqw, " + 100 * fit.aspect + "cqh)",
        aspectRatio: fit.aspect,
        transform: "scale(" + zoom / 100 + ") translate(" + offset.x * 100 + "%," + offset.y * 100 + "%)",
      }
    : undefined;

  const frameTransform = comparing ? undefined : fit?.transform;
  return (
    <div
      className="b-zone"
      data-side={side}
      onPointerDown={startDrag}
      onPointerMove={move}
      onPointerUp={endDrag}
      onLostPointerCapture={() => {
        if (!drag.current) return;
        drag.current = null;
        if (tool === "region") onTrace();
      }}
    >
      {failed ? (
        <div className="b-missing" role="status">
          <ImageOff size={28} />
          {comparing && side + " · "}
          {en ? "Unable to load this view" : "无法读取这张图片"}
          <button
            onClick={() => {
              setFailed(false);
              setSource("");
              setFit(undefined);
              setCors(true);
              setRetry((n) => n + 1);
            }}
          >
            <RotateCcw size={14} />
            {en ? "Retry" : "重试"}
          </button>
        </div>
      ) : source ? (
        <div className="b-window" style={overlay && !primary ? { opacity: opacity / 100 } : undefined}>
          <div className="b-object" style={geometry}>
            <button
              className="main-image"
              style={{ transform: frameTransform }}
              disabled={!canPreview}
              onClick={() => onPreview(file)}
              aria-label={canPreview ? (en ? "Preview " : "预览 ") + name : name}
            >
              <img
                ref={image}
                key={String(cors)}
                crossOrigin={cors ? "anonymous" : undefined}
                src={source}
                decoding="async"
                draggable={false}
                alt={name}
                onLoad={(event) => loaded(event.currentTarget)}
                onError={() => {
                  if (cors) setCors(false);
                  else {
                    setFailed(true);
                    setFit(undefined);
                    onFrame?.("", []);
                  }
                }}
              />
            </button>
          </div>
        </div>
      ) : (
        <span role="status">{en ? "Loading image…" : "正在读取图片…"}</span>
      )}
      {region && geometry && (primary || !overlay) && (
        <div className="b-window b-overlay-box" aria-hidden="true">
          <div className="b-region-anchor" style={geometry}>
            <div className="b-region-fit" style={{ transform: frameTransform }}>
              <div
                className="b-region"
                style={{
                  left: region.x * 100 + "%",
                  top: region.y * 100 + "%",
                  width: region.w * 100 + "%",
                  height: region.h * 100 + "%",
                }}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Artwork({
  project,
  active,
  compare,
  blind,
  en,
  onPreview,
  onPalette,
  onCover,
  region,
  onRegion,
  grid,
  toggleGrid,
}: CanvasProps & { grid: boolean; toggleGrid: () => void }) {
  const [zoom, setZoom] = useState(100);
  const [offset, setOffset] = useState(center);
  const [tool, setTool] = useState<Tool>("select");
  const [trace, setTrace] = useState<CanvasRegion>();
  const [opacity, setOpacity] = useState(50);
  const [blend, setBlend] = useState(false);
  const overlay = !!compare && blend;
  const reset = () => {
    setTool("select");
    setOffset(center);
    setZoom(100);
    setTrace(undefined);
  };
  const controls = {
    project,
    en,
    blind,
    comparing: !!compare,
    overlay,
    opacity,
    zoom,
    offset,
    tool,
    region: trace ?? region,
    onPan: setOffset,
    onTrace: setTrace,
    onRegion,
    onPreview,
  };
  return (
    <div
      className={"b-canvas" + (grid ? " grid-on" : "") + (tool === "pan" ? " move-on" : "")}
      data-compare={compare ? (overlay ? "overlay" : "split") : undefined}
      data-tool={tool}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          setTool("select");
          setTrace(undefined);
        }
      }}
    >
      {compare ? (
        <div className="b-comparison" role="group" aria-label={en ? "Compare views" : "对比视图"}>
          <div className="b-side-name">
            <strong>A</strong>
            {!blind && <span title={active.name}>{active.name}</span>}
          </div>
          <div className="b-modes">
            <button
              {...label(en ? "Side by side" : "并排对比")}
              aria-pressed={!overlay}
              onClick={() => setBlend(false)}
            >
              <Columns2 size={16} />
              <span>{en ? "Split" : "并排"}</span>
            </button>
            <button
              {...label(en ? "Overlay" : "叠加对比")}
              aria-pressed={overlay}
              onClick={() => setBlend(true)}
            >
              <Blend size={16} />
              <span>{en ? "Overlay" : "叠加"}</span>
            </button>
            {overlay && (
              <label className="b-opacity">
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={opacity}
                  aria-label={en ? "B opacity" : "B 图不透明度"}
                  aria-valuetext={opacity + "%"}
                  onChange={(event) => setOpacity(Number(event.target.value))}
                />
                <span>B {opacity}%</span>
              </label>
            )}
          </div>
          <div className="b-side-name">
            <strong>B</strong>
            {!blind && <span title={compare.name}>{compare.name}</span>}
          </div>
        </div>
      ) : (
        <>
          <div className="b-canvas-title" title={blind ? undefined : active.name}>
            <Box size={15} />
            <span>{blind ? (en ? "View A" : "作品 A") : active.name}</span>
          </div>
          {!blind && (
            <button
              className="b-large"
              {...label(en ? "Full preview" : "预览原图")}
              onClick={() => onPreview(active)}
            >
              <Maximize size={15} />
            </button>
          )}
        </>
      )}
      <ImagePane
        {...controls}
        file={active}
        side="A"
        onFrame={(url, colors) => {
          onCover(url);
          onPalette(colors);
        }}
      />
      {compare && <ImagePane key={keyOf(compare)} {...controls} file={compare} side="B" />}
      <div className="b-controls" role="group" aria-label={en ? "Canvas controls" : "画布工具"}>
        <button
          {...label(en ? "Select" : "选择")}
          aria-pressed={tool === "select"}
          onClick={() => setTool("select")}
        >
          <MousePointer2 />
        </button>
        <button
          {...label(en ? "Pan" : "移动画布")}
          aria-pressed={tool === "pan"}
          onClick={() => setTool("pan")}
        >
          <Hand />
        </button>
        {onRegion && (
          <button
            {...label(en ? "Mark region" : "框选区域")}
            aria-pressed={tool === "region"}
            onClick={() => setTool("region")}
          >
            <SquareDashedMousePointer />
          </button>
        )}
        {onRegion && region && (
          <button {...label(en ? "Clear region" : "清除选区")} onClick={() => onRegion()}>
            <X />
          </button>
        )}
        <i />
        <button {...label(en ? "Zoom out" : "缩小")} onClick={() => setZoom(zoom - 20)} disabled={zoom <= 40}>
          <Minus />
        </button>
        <button className="b-scale" {...label(en ? "Reset view" : "重置视图")} onClick={reset}>
          {zoom}%
        </button>
        <button {...label(en ? "Zoom in" : "放大")} onClick={() => setZoom(zoom + 20)} disabled={zoom >= 220}>
          <Plus />
        </button>
        <i />
        <button {...label(en ? "Toggle grid" : "切换网格")} onClick={toggleGrid} aria-pressed={grid}>
          <Grid2X2 />
        </button>
        <button {...label(en ? "Fit to screen" : "适应窗口")} onClick={reset}>
          <Scan />
        </button>
      </div>
    </div>
  );
}
