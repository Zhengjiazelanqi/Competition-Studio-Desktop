import React, { useState, useEffect, useRef } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import * as pdfjs from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { request as api } from "./request";
pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
export default function PdfPreview({ url }: { url: string }) {
  const [doc, setDoc] = useState<pdfjs.PDFDocumentProxy | null>(null),
    [page, setPage] = useState(1),
    [error, setError] = useState(""),
    [mm, setMm] = useState("");
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let live = true;
    let task: pdfjs.PDFDocumentLoadingTask | undefined;
    api("pdfBytes", { url })
      .then((bytes) => {
        if (!live) return;
        task = pdfjs.getDocument({ data: new Uint8Array(bytes) });
        return task.promise;
      })
      .then((d) => {
        if (live && d) setDoc(d);
      })
      .catch((e) => {
        if (live) setError(String(e));
      });
    return () => {
      live = false;
      task?.destroy();
    };
  }, [url]);
  useEffect(() => {
    if (!doc) return;
    let render: pdfjs.RenderTask | undefined;
    let live = true;
    doc
      .getPage(page)
      .then((p) => {
        if (!live || !canvas.current) return;
        const box = p.getViewport({ scale: 1 });
        setMm(((box.width / 72) * 25.4).toFixed(1) + " × " + ((box.height / 72) * 25.4).toFixed(1) + " mm");
        const viewport = p.getViewport({
          scale: Math.min(1.6, 1000 / box.width),
        });
        const c = canvas.current;
        c.width = viewport.width;
        c.height = viewport.height;
        render = p.render({ canvas: c, viewport });
        return render.promise;
      })
      .catch((e) => {
        if (live) setError(String(e));
      });
    return () => {
      live = false;
      render?.cancel();
    };
  }, [doc, page]);
  return (
    <div className="pdf-preview">
      <div className="pdf-controls">
        <button aria-label="上一页" disabled={page <= 1} onClick={() => setPage(page - 1)}>
          <ChevronLeft size={15} />
        </button>
        <span>
          {page} / {doc?.numPages || "…"} 页 · {mm}
        </span>
        <button aria-label="下一页" disabled={!doc || page >= doc.numPages} onClick={() => setPage(page + 1)}>
          <ChevronRight size={15} />
        </button>
      </div>
      {error ? (
        <p role="alert" className="warning-text">
          PDF 无法解析：{error}
        </p>
      ) : (
        <canvas ref={canvas} />
      )}
    </div>
  );
}
