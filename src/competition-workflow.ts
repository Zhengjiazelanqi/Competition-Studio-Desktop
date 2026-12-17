// Presentation only: the Launcher remains the source of stage and approval state.
export const COMPETITION_STEPS = [
  {
    id: "rules",
    title: "确认比赛规则",
    stages: ["brief_intake"],
    description: "核对资格、主题、截止时间、作品规格、评审标准及原创与 AI 使用要求，整理参赛清单。",
    english: {
      title: "Check the rules",
      description:
        "Confirm eligibility, theme, deadline, formats, judging criteria, originality and AI rules. Prepare a submission checklist.",
    },
  },
  {
    id: "research",
    title: "选题与研究",
    stages: ["research"],
    description: "明确目标用户、使用场景和要解决的问题，研究现有方案，形成设计命题。",
    english: {
      title: "Research",
      description:
        "Identify users, context and the problem to solve. Compare existing solutions and define the design brief.",
    },
  },
  {
    id: "concept",
    title: "提出并筛选概念",
    stages: ["concepts", "concept_approval"],
    description: "比较不同概念的价值、创新点与可行性，确认主方案后再推进。",
    english: {
      title: "Select a concept",
      description:
        "Compare the value, originality and feasibility of each concept. Confirm the preferred direction.",
    },
  },
  {
    id: "board-draft",
    title: "制作展板初稿",
    stages: [],
    description:
      "按比赛模板制作仅含栏目名和占位框的可编辑初稿，保留版式预览。根据已确认的方案推进深化、建模与渲染。涉及新增授权或尚未确定的选择时，在待办中确认。",
    english: {
      title: "Draft the board",
      description:
        "Create an editable template with headings and placeholders. Save a layout preview. Continue with the confirmed design and check pending actions for any new decisions or permissions.",
    },
  },
  {
    id: "development",
    title: "深化方案",
    stages: ["detail_design", "jury_review", "iteration"],
    description: "完善功能、尺寸、人机、结构、材料、工艺与使用流程；结合评审意见反复迭代。",
    english: {
      title: "Refine the design",
      description:
        "Review function, dimensions, ergonomics, structure, materials, manufacturing and use. Incorporate feedback.",
    },
  },
  {
    id: "model",
    title: "建模与验证",
    stages: ["parametric_modeling", "shape_validation"],
    description: "建立模型，检查比例、装配、运动与制造逻辑，按需要制作样机或做使用测试。",
    english: {
      title: "Model and verify",
      description:
        "Build the model, check proportions, assembly, motion and manufacturing constraints, then prototype or test as needed.",
    },
  },
  {
    id: "visual",
    title: "完成视觉表达",
    stages: ["cmf_presentation"],
    description: "制作渲染图、场景图、细节图和必要的结构图，清楚展示产品及核心价值。",
    english: {
      title: "Create visuals",
      description:
        "Prepare renders, scenes, close-ups and structural diagrams that explain the product and its main benefits.",
    },
  },
  {
    id: "boards",
    title: "回填展板并定稿",
    stages: ["presentation"],
    description: "用真实渲染图与验证素材替换占位内容，复核文字、排版和比赛规格。",
    english: {
      title: "Finalize the board",
      description:
        "Replace placeholders with renders and verification evidence. Check text, layout and entry specifications.",
    },
  },
  {
    id: "submission",
    title: "检查并提交",
    stages: ["final_approval"],
    description: "核对尺寸、格式、命名、匿名要求、附件及截止时间。最终审批通过后，仍需实际提交并保存回执。",
    english: {
      title: "Check and submit",
      description:
        "Verify dimensions, format, file names, anonymity, attachments and deadline. After approval, submit the entry and save the receipt.",
    },
  },
  {
    id: "followup",
    title: "跟进后续评审",
    stages: [],
    description: "提交后关注补充材料、入围答辩、实物寄送或展览通知。此环节需根据赛事通知人工确认。",
    english: {
      title: "Follow up",
      description:
        "Check the organizer’s notices for extra materials, interviews, shipping or exhibitions. Confirm each milestone manually.",
    },
  },
] as const;

export type CompetitionStep = (typeof COMPETITION_STEPS)[number];
export type WorkflowState = {
  current_stage?: string;
  stages?: Record<string, { status?: string }>;
};

const STAGE_STATUS: Record<string, string> = {
  pending: "待开展",
  in_progress: "进行中",
  passed: "已通过",
  skipped: "已跳过",
  partial: "待完善",
  failed: "未通过",
};
const EN_STAGE_STATUS: Record<string, string> = {
  pending: "Pending",
  in_progress: "In progress",
  passed: "Passed",
  skipped: "Skipped",
  partial: "Needs work",
  failed: "Failed",
};
export function stageRecordLabel(status?: string, en = false) {
  if (en) return (status && EN_STAGE_STATUS[status]) || "Unverified";
  return (status && STAGE_STATUS[status]) || "状态未确认";
}

export function competitionStepStatus(step: CompetitionStep, state: WorkflowState | null, en = false) {
  const current = step.stages.some((stage) => stage === state?.current_stage);
  const statuses = step.stages.map((stage) => state?.stages?.[stage]?.status);
  const complete = statuses.length > 0 && statuses.every((status) => status === "passed");
  if (step.id === "board-draft")
    return { current: false, complete: false, label: en ? "Check draft file" : "以初稿文件为准" };
  if (step.id === "followup")
    return { current: false, complete: false, label: en ? "Awaiting confirmation" : "待人工确认" };
  // Approval is evidence for the gate only, never evidence of an actual submission.
  if (step.id === "submission" && complete)
    return {
      current,
      complete: false,
      label: en ? "Approved · submission unverified" : "审批已通过 · 提交待确认",
    };
  if (current)
    return {
      current,
      complete,
      label:
        (en ? "Current · " : "当前阶段 · ") +
        stageRecordLabel(state?.stages?.[state?.current_stage || ""]?.status, en),
    };
  if (complete) return { current, complete, label: en ? "Passed" : "已通过" };
  if (statuses.some((status) => status === "failed"))
    return { current, complete, label: en ? "Failed checks" : "存在未通过项" };
  if (statuses.some((status) => status === "partial"))
    return { current, complete, label: en ? "Needs work" : "待完善" };
  if (statuses.some((status) => status === "in_progress"))
    return { current, complete, label: en ? "In progress" : "有进行中记录" };
  if (statuses.some((status) => status === "skipped"))
    return { current, complete, label: en ? "Skipped steps · incomplete" : "含跳过项 · 未全部通过" };
  if (statuses.some((status) => status === "passed"))
    return { current, complete, label: en ? "Partially passed" : "部分通过" };
  if (statuses.every((status) => status === "pending"))
    return { current, complete, label: en ? "Pending" : "待开展" };
  return { current, complete, label: en ? "Unverified" : "状态未确认" };
}
