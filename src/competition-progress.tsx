import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import {
  COMPETITION_STEPS,
  competitionStepStatus,
  stageRecordLabel,
  type WorkflowState,
} from "./competition-workflow";

export function CompetitionProgress({
  state,
  stale,
  stageLabels,
  en = false,
}: {
  en?: boolean;
  state: WorkflowState | null;
  stale: boolean;
  stageLabels: Record<string, string>;
}) {
  const currentIndex = COMPETITION_STEPS.findIndex((step) =>
    step.stages.some((stage) => stage === state?.current_stage),
  );
  const [selected, setSelected] = useState(currentIndex >= 0 ? currentIndex : 0);
  useEffect(() => {
    if (currentIndex >= 0) setSelected(currentIndex);
  }, [currentIndex]);
  const step = COMPETITION_STEPS[selected];
  const title = (index: number) =>
    en ? COMPETITION_STEPS[index].english.title : COMPETITION_STEPS[index].title;
  return (
    <section
      className="competition-progress"
      aria-label={en ? "Competition workflow progress" : "参赛流程进度"}
    >
      <div className="section-heading">
        <h3>{en ? "Competition workflow" : "参赛流程"}</h3>
        <span className="tiny">
          {en ? "Select a step to see the instructions and records." : "点击步骤查看说明与记录"}
        </span>
      </div>
      <p className="competition-position" aria-live="polite">
        {currentIndex >= 0
          ? en
            ? `${stale ? "Last record" : "Current position"} · Step ${currentIndex + 1} · ${title(currentIndex)}`
            : `${stale ? "上次记录" : "当前位置"}：第 ${currentIndex + 1} 步 · ${COMPETITION_STEPS[currentIndex].title}`
          : en
            ? state?.current_stage
              ? `No matching workflow step for ${state.current_stage}`
              : "Current stage unverified"
            : state?.current_stage
              ? `当前阶段尚未对应参赛步骤：${state.current_stage}`
              : "当前阶段尚未确认"}
      </p>
      <ol className="competition-steps">
        {COMPETITION_STEPS.map((item, index) => {
          const status = competitionStepStatus(item, state, en);
          return (
            <li
              key={item.id}
              className={status.current && !stale ? "is-current" : ""}
              aria-current={status.current && !stale ? "step" : undefined}
            >
              <button
                type="button"
                aria-pressed={selected === index}
                aria-controls="competition-step-detail"
                onClick={() => setSelected(index)}
              >
                <span
                  className={`competition-step-number ${status.complete && !stale ? "is-passed" : ""}`}
                  aria-hidden="true"
                >
                  {status.complete && !stale ? <Check size={15} /> : index + 1}
                </span>
                <span className="competition-step-copy">
                  <strong>{title(index)}</strong>
                  <small>
                    {stale ? (en ? "Last record · " : "上次记录 · ") : ""}
                    {status.label}
                  </small>
                </span>
              </button>
            </li>
          );
        })}
      </ol>
      <div
        className="competition-step-detail"
        id="competition-step-detail"
        role="region"
        aria-label={en ? "Step details" : "步骤说明"}
      >
        <h4>
          {en ? `Step ${selected + 1}` : `第 ${selected + 1} 步`} · {title(selected)}
        </h4>
        <p>{en ? step.english.description : step.description}</p>
        {!!step.stages.length && (
          <ul aria-label={en ? "Stage records" : "对应阶段记录"}>
            {step.stages.map((stage) => (
              <li key={stage}>
                <span>{stageLabels[stage] || stage}</span>
                <span>
                  {stageRecordLabel(state?.stages?.[stage]?.status, en)}
                  {stale ? (en ? " (last record)" : "（上次记录）") : ""}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <p className="tiny">
        {en
          ? "Check project files for the board draft. Design, modeling and review may repeat. Confirm submission and later milestones using receipts and organizer notices."
          : "展板初稿没有独立阶段记录，请查看项目文件。方案深化、建模验证与评审可往返迭代；提交及赛后进展以回执和赛事通知为准。"}
      </p>
    </section>
  );
}
