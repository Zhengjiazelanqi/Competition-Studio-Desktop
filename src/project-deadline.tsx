import { useState } from "react";
import { CalendarDays } from "lucide-react";
import type { Project } from "./contracts";
import { request } from "./request";

export function ProjectDeadline({
  project,
  onRefresh,
  disabled = false,
  english = false,
  compact = false,
}: {
  project: Project;
  onRefresh: () => Promise<unknown>;
  disabled?: boolean;
  english?: boolean;
  compact?: boolean;
}) {
  const title = english ? "Deadline" : "截止日期";
  const label = english ? (project.deadline ? "Edit" : "Set") : project.deadline ? "修改" : "设置";
  const [editing, setEditing] = useState(false),
    [value, setValue] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const save = async (date: string | null) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await request("deadline", { project: project.id, date });
      await onRefresh();
      setEditing(false);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div
      className="project-deadline"
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <div className="deadline-display">
        {!compact && <CalendarDays size={14} />}
        <span>
          {!compact && title + (english ? " · " : "：")}
          <strong>{project.deadline || (english ? "Unset" : "未设置")}</strong>
          {project.deadlineTimezone ? `（${project.deadlineTimezone}）` : ""}
        </span>
        <button
          className="link"
          disabled={disabled || busy}
          aria-label={`${project.name} ${label}${english ? " deadline" : "截止日期"}`}
          onClick={() => {
            setValue(
              project.manualDeadline ||
                (/^\d{4}-\d{2}-\d{2}$/.test(project.deadline || "") ? project.deadline! : ""),
            );
            setError("");
            setEditing(!editing);
          }}
        >
          {editing ? (english ? "Close" : "收起") : label}
        </button>
      </div>
      {project.deadlineSource && (
        <small>
          {
            (english
              ? { manual: "Local", official: "Official", draft: "Intake" }
              : { manual: "本地设置", official: "官方记录", draft: "新建项目表单" })[project.deadlineSource]
          }
        </small>
      )}
      {editing && (
        <form
          className="deadline-editor"
          onSubmit={(event) => {
            event.preventDefault();
            save(value);
          }}
        >
          <label>
            {title}
            <input
              type="date"
              aria-label={`${project.name} ${title}`}
              value={value}
              disabled={busy}
              required
              onChange={(event) => setValue(event.target.value)}
            />
          </label>
          <p className="tiny">
            {english
              ? "Local display only. Check the competition rules for the cutoff and time zone."
              : "仅修改本地日期，截止时刻与时区请核对赛事规则。"}
          </p>
          <div className="deadline-actions">
            <button type="submit" disabled={busy || !value}>
              {english ? "Save date" : "保存日期"}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setEditing(false);
                setError("");
              }}
            >
              {english ? "Cancel" : "取消"}
            </button>
            {project.manualDeadline && (
              <button type="button" disabled={busy} onClick={() => save(null)}>
                {english ? "Restore source date" : "恢复来源日期"}
              </button>
            )}
          </div>
        </form>
      )}
      {error && (
        <p className="connection-error-text" role="alert">
          日期保存或刷新失败：{error}
        </p>
      )}
    </div>
  );
}
