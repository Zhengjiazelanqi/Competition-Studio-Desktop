import React, { useState, useRef, useEffect } from "react";
import { GalleryHorizontalEnd } from "lucide-react";
import type { FileRecord } from "./contracts";
import { request as api } from "./request";
import { PdfPreview } from "./dialogs";
type WorkspaceProgressProps = {
  project: string;
  files?: FileRecord[];
  onPreview: (file: FileRecord) => void;
};

export function WorkspaceProgress({
  open,
  setOpen,
  english,
  ...props
}: WorkspaceProgressProps & { open: boolean; setOpen: (v: boolean) => void; english: boolean }) {
  const toggle = useRef<HTMLButtonElement>(null);
  return (
    <div
      className="workspace-progress-dock"
      onKeyDown={(event) => {
        if (!open || event.key !== "Escape") return;
        event.stopPropagation();
        setOpen(false);
        toggle.current?.focus();
      }}
    >
      <button
        ref={toggle}
        type="button"
        className="workspace-progress-toggle"
        title={english ? "Recent work" : "成果速览"}
        aria-expanded={open}
        aria-controls="workspace-progress-panel"
        onClick={() => setOpen(!open)}
      >
        <GalleryHorizontalEnd size={16} aria-hidden="true" />
        <span>{english ? "Recent work" : "成果速览"}</span>
      </button>
      <div id="workspace-progress-panel" hidden={!open}>
        {open && <OverviewProgress english={english} {...props} />}
      </div>
    </div>
  );
}

function OverviewProgress({
  project,
  files,
  onPreview,
  english: en,
}: WorkspaceProgressProps & { english: boolean }) {
  const board = files
    ?.filter(
      (file) =>
        !file.frame && [".png", ".jpg", ".jpeg", ".pdf"].includes(file.ext) &&
        (/board|展板|presentation/i.test(file.name) ||
          (file.ext === ".pdf" && /[\\/]presentation[\\/]/i.test(file.path))),
    )
    .sort((a, b) => b.modified.localeCompare(a.modified))[0];
  const [images, setImages] = useState<{ id: string; url: string | null }[]>();
  const [imageError, setImageError] = useState(false);
  useEffect(() => {
    let live = true;
    let loading = false;
    let previous = "";
    async function refresh() {
      if (loading) return;
      loading = true;
      try {
        const history: { id: string; createdAt: number }[] = await api("imageHistory");
        if (!live) return;
        const newest = history.slice(0, 3);
        const signature = JSON.stringify(newest.map(({ id, createdAt }) => [id, createdAt]));
        if (signature !== previous) {
          const tiles = await Promise.all(
            newest.map(async ({ id }) => ({
              id,
              url: await api("imagePreview", { id }).catch(() => null),
            })),
          );
          if (!live) return;
          setImages(tiles);
          if (tiles.every((tile) => tile.url)) previous = signature;
        }
        setImageError(false);
      } catch {
        if (live) setImageError(true);
      } finally {
        loading = false;
      }
    }
    void refresh();
    const timer = setInterval(() => {
      if (!document.hidden) void refresh();
    }, 8000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, []);
  return (
    <section className="overview-progress" aria-labelledby="overview-progress-title">
      <h2 id="overview-progress-title">{en ? "Recent work" : "成果速览"}</h2>
      <div className="overview-progress-content">
        <div>
          <h3>{en ? "Project board" : "当前项目展板"}</h3>
          {board ? (
            <OverviewBoard
              en={en}
              key={project + board.path + board.modified}
              file={board}
              project={project}
              onPreview={onPreview}
            />
          ) : (
            <p className="tiny">
              {!project
                ? en
                  ? "Select a workspace to view a board."
                  : "选择工作区后查看展板。"
                : !files
                  ? en
                    ? "Waiting for project files."
                    : "等待项目文件记录。"
                  : en
                    ? "No board to preview."
                    : "暂无可预览的展板。"}
            </p>
          )}
        </div>
        <div>
          <h3>
            {en ? "Recent images" : "最近生成的图片"} <small>{en ? "Workspace" : "工作台"}</small>
          </h3>
          {imageError && (
            <p className="tiny" role="status">
              {en ? "Image history unavailable." : "暂时无法读取生图历史。"}
            </p>
          )}
          {images?.length ? (
            <ul className="overview-recent-images">
              {images.map(({ id, url }) => (
                <li key={id}>
                  {url ? (
                    <img src={url} alt={id} title={id} />
                  ) : (
                    <span className="tiny">{en ? "Preview unavailable" : "预览无法打开"}</span>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            !imageError && (
              <p className="tiny">
                {images
                  ? en
                    ? "No generated images yet."
                    : "暂无生成图片。"
                  : en
                    ? "Loading image history…"
                    : "正在读取生图历史…"}
              </p>
            )
          )}
        </div>
      </div>
    </section>
  );
}

function OverviewBoard({
  file,
  project,
  onPreview,
  en,
}: {
  en: boolean;
  file: FileRecord;
  project: string;
  onPreview: (file: FileRecord) => void;
}) {
  const [url, setUrl] = useState("");
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    api("asset", { project, path: file.path })
      .then((value) => {
        if (live) setUrl(value);
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, [project, file.path]);
  return (
    <div className="overview-board">
      <button onClick={() => onPreview(file)} title={file.name}>
        {en ? "Open preview · " : "打开大图 · "}
        {file.name}
      </button>
      {failed ? (
        <p className="tiny">{en ? "Board preview unavailable." : "展板预览无法打开。"}</p>
      ) : url ? (
        file.ext === ".pdf" ? (
          <PdfPreview url={url} />
        ) : (
          <img src={url} alt="当前项目展板预览" onError={() => setFailed(true)} />
        )
      ) : (
        <p className="tiny">{en ? "Loading board…" : "正在加载展板…"}</p>
      )}
    </div>
  );
}
