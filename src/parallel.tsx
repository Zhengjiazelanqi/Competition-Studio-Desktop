import React, { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AlertTriangle, ArrowUpRight, Layers3, RefreshCw, Play } from "lucide-react";
import type { Detail, Job, Project, Snapshot } from "./contracts";
import { jobDisplayStatus } from "./contracts";
import { isStartBlocked, request, subscribeRequestIssues } from "./request";
import { availableLevels, effectiveModel, modelError as validateModel, type CatalogModel } from "./model-selection";
import type { Language } from "./language";
import "./tasks.css";
import { pollAfter } from "./poll";
import config from "../backend/parallel_tasks.json";
import {ProjectDeadline} from "./project-deadline";

type Draft = { workType: string; note: string; model: string; effort: string };
type Check = { detail?: Detail; error?: string; checkedAt: string };
type Receipt = { status: "sending" | "started" | "unknown"; message: string; job?: string };
const taskTitles:Record<string,string>={brief:"Rule review",research:"Research",concepts:"Concept exploration"};
const stamp = (value?: string,en=false) => value ? new Date(value).toLocaleString(en?"en":"zh-CN", { hour12: false }) : en?"Not checked":"尚未校验";
const labels: Record<string,string> = {starting:"正在启动",running:"执行中",paused:"已暂停",control_error:"暂停控制异常",UNKNOWN:"状态待核对",supervision_lost:"Agent 进程仍在运行 · 监督已断开",finished:"进程已退出",failed:"进程失败",reconciled:"正式结果已核对",interrupted:"中断已核对"};
const stages: Record<string,string> = {brief_intake:"规则整理",research:"研究",concepts:"概念设计"};
export function parallelMessage(draft: Draft) {
  const task = config.tasks.find(task => task.id === draft.workType)!;
  return `并行文字任务：${task.name}\n${task.instruction}\n\n我的补充要求：\n${draft.note.trim() || "无"}\n\n本次范围：${config.scope}`;
}

export function ParallelWorkbench({ language, active, projects, jobs, preferences, search, onOpen, onRefresh }: {
  language?:Language; active: boolean; projects: Project[]; jobs: Job[]; preferences?: Snapshot["preferences"]; search: string;
  onOpen: (id: string) => void; onRefresh: () => Promise<void>;
}) {
  const en=language==="en";
  const defaults=effectiveModel(preferences);
  const modelDefaults={model:defaults.model,effort:defaults.reasoningEffort};
  const follow=en?"Follow Codex":"跟随 Codex 默认";
  const title=en?"Parallel tasks":"多项目任务台";
  const [selected,setSelected] = useState<string[]>([]), [drafts,setDrafts] = useState<Record<string,Draft>>({});
  const [checks,setChecks] = useState<Record<string,Check>>({}), [receipts,setReceipts] = useState<Record<string,Receipt>>({});
  const [models,setModels] = useState<CatalogModel[]>([]), [confirmed,setConfirmed] = useState(false), [sending,setSending] = useState(false);
  const [checking,setChecking] = useState(false), [feedback,setFeedback] = useState("");
  const sendingRef = useRef(false), generation = useRef<Record<string,number>>({}), mounted = useRef(true);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
  useEffect(()=>{
    setConfirmed(false);
    if(!active)return;let live=true;
    request("models").then(value=>{if(live)setModels(value.models);}).catch(error=>{if(live)setFeedback((en?"Unable to read model catalog · ":"模型目录读取失败，可保留默认设置或填写模型标识：")+String(error));});
    return()=>{live=false;};
  },[active,en]);
  useSyncExternalStore(subscribeRequestIssues,()=>projects.filter(p=>isStartBlocked(p.id)).map(p=>p.id).join("\n"));
  const latestCheck=useRef(0);
  async function inspect(ids: string[],fresh=false) {
    const sequence=++latestCheck.current;
    setChecking(true);
    const result: Record<string,Check> = {};
    await Promise.all(ids.map(async id=>{
      const version=(generation.current[id]||0)+1;generation.current[id]=version;
      try { result[id]={detail:await request("detail",{project:id,includeFiles:false},{fresh}),checkedAt:new Date().toISOString()}; }
      catch(error){result[id]={error:String(error),checkedAt:new Date().toISOString()};}
      if(mounted.current && generation.current[id]===version)setChecks(current=>({...current,[id]:result[id]}));
    }));
    if(mounted.current && latestCheck.current===sequence)setChecking(false);
    return result;
  }
  const selectionKey=selected.join("\n");
  useEffect(()=>{
    if(!active||!selected.length||sendingRef.current)return;
    return pollAfter(async()=>{if(!sendingRef.current)await inspect(selected);},20000);
  },[active,selectionKey,sending]);
  const visible=projects.filter(project=>(project.name+" "+project.id).toLowerCase().includes(search.toLowerCase()));
  const activeFor=(id:string)=>jobs.find(job=>job.run===id&&["starting","running","UNKNOWN"].includes(job.status));
  function reason(id:string,record=checks[id]):string {
    if(projects.find(project=>project.id===id)?.kind!=="run")return en?"Launcher projects are read-only":"独立 Launcher 项目仅可查看";
    if(isStartBlocked(id))return en?"Unconfirmed launch. Review before retrying.":"启动结果待核对，请进入单项目处理";
    const job=activeFor(id);if(job)return job.status==="UNKNOWN"?(en?"Launch unconfirmed":"启动结果待核对，请进入单项目处理"):(en?"Already running":"已有任务执行中");
    if(record?.error)return record.error;
    if(!record?.detail)return en?"Checking readiness…":"等待就绪校验";
    if(record.detail.id!==id||record.detail.kind!=="run")return en?"Project identity mismatch":"项目信息不匹配，请重新校验";
    return record.detail.parallelBlocker===null?"":record.detail.parallelBlocker||(en?"Parallel checks unavailable":"当前服务尚未提供并行校验");
  }
  function modelError(draft:Draft) {
    return validateModel({model:draft.model,reasoningEffort:draft.effort},models,en);
  }
  function toggle(project:Project) {
    setConfirmed(false);setFeedback("");
    if(selected.includes(project.id)){setSelected(ids=>ids.filter(id=>id!==project.id));return;}
    if(selected.length>=4){setFeedback(en?"Select up to four projects per batch.":"每批最多选择4个项目；已运行的任务会继续。");return;}
    setSelected(ids=>[...ids,project.id]);
    setDrafts(current=>current[project.id]?current:{...current,[project.id]:{workType:["research","concepts"].includes(project.stage||"")?project.stage!:"brief",note:"",...modelDefaults}});
  }
  function change(id:string,patch:Partial<Draft>){setDrafts(current=>({...current,[id]:{...current[id],...patch}}));setConfirmed(false);}
  const ready=selected.filter(id=>!reason(id)&&drafts[id]&&!modelError(drafts[id]));
  async function submit(){
    if(sendingRef.current||!confirmed||!selected.length||selected.length>4||ready.length!==selected.length)return;
    sendingRef.current=true;setSending(true);setConfirmed(false);setFeedback("");
    const plan=selected.map(id=>({id,draft:{...drafts[id]}})),batchId=crypto.randomUUID().replaceAll("-","");
    try{
      const fresh=await inspect(plan.map(row=>row.id),true);
      if(plan.some(row=>reason(row.id,fresh[row.id]))){setFeedback(en?"Readiness changed. No tasks were submitted. Review each project.":"就绪状态发生变化，本批尚未启动。请处理标注原因后重新核对。");return;}
      let started=0,uncertain=0;
      // Each request still uses the existing wrapper and per-run launch locks.
      // Request submission is ordered; the resulting workers run independently.
      for(const {id,draft} of plan){
        setReceipts(current=>({...current,[id]:{status:"sending",message:en?"Submitting":"正在提交"}}));
        try{
          const result=await request("start",{project:id,message:parallelMessage(draft),timeout:3600,model:draft.model,reasoningEffort:draft.effort,
            mode:"text_parallel",batchId,workType:draft.workType,note:draft.note,scopeConfirmed:true});
          if(typeof result.job!=="string")throw new Error("未收到可核对的任务ID，请检查任务记录");
          started++;setReceipts(current=>({...current,[id]:{status:"started",message:en?"Submitted to Agent":"已交给 Agent",job:result.job}}));
          setSelected(ids=>ids.filter(value=>value!==id));
          setDrafts(current=>{const next={...current};delete next[id];return next;});
        }catch(error){uncertain++;setReceipts(current=>({...current,[id]:{status:"unknown",message:(en?"Submission unconfirmed · ":"未提交或结果待核对：")+String(error)}}));}
      }
      setFeedback(en?`Submitted ${started} · Unconfirmed ${uncertain}. Submission does not confirm completion.`:`已交给 Agent ${started} 个项目${uncertain?`；${uncertain} 个未提交或待核对，请查看逐项结果`:""}。这表示已提交执行，不代表项目完成。`);
      try{await onRefresh();}catch(error){setFeedback(current=>current+(en?" Refresh failed · ":" 状态刷新失败：")+String(error));}
    }finally{sendingRef.current=false;if(mounted.current)setSending(false);}
  }
  return <section className="parallel-workbench" aria-label={title}>
    <div className="parallel-intro"><Layers3 size={22}/><div><h2>{title}</h2><p>{en?"Review and submit up to four text tasks. Each project retains its own budget, approvals and history.":"选择项目，分别配置文字任务，再核对提交。每批最多4个；各项目沿用自己的预算、审批和执行记录。"}</p></div></div>
    <p className="parallel-boundary">{en?"For research, rule reviews and written concepts only. Open individual projects for modeling, rendering, questions and approvals.":"此入口用于规则核对、资料研究和文字概念预研。建模、渲染、待答问题及审批请进入单项目处理。"}</p>
    {feedback&&<p role="status" className="parallel-feedback">{feedback}</p>}
    <div className="parallel-layout">
      <section className="parallel-projects" aria-label={en?"Available projects":"可选项目"}><div className="section-heading"><h3>{en?"Readiness":"项目与就绪状态"}</h3><span className="tiny">{en?"Selected":"已选"} {selected.length} / 4</span></div><div className="parallel-project-list">
        {!visible.length&&<p className="muted">{en?"No matching projects. Create a competition or import an Agent run.":"没有匹配的项目。先新建竞赛或导入已有 Agent run。"}</p>}
        {visible.map(project=>{
          const checked=selected.includes(project.id),blocker=reason(project.id),job=activeFor(project.id);
          return <article className="parallel-project" key={project.id}>
            <label><input type="checkbox" aria-label={`${en?"Select project":"选择项目"} ${project.name} · ${project.id}`} checked={checked} disabled={sending||!checked&&(project.kind!=="run"||!!job||isStartBlocked(project.id))} onChange={()=>toggle(project)}/><span><strong>{project.name}</strong><small className="path break">{project.id}</small></span></label>
            <ProjectDeadline english={en} project={project} onRefresh={onRefresh} disabled={sending}/>
            {checks[project.id]?.detail&&<p className="tiny">{en?"Stage · ":"当前阶段："}{(!en && stages[checks[project.id].detail?.state?.current_stage])||checks[project.id].detail?.state?.current_stage||(en?"Unknown":"尚无可读取阶段")}</p>}
            <p className={checks[project.id]?.error?"connection-error-text":"tiny"}>{blocker||(en?"Ready for text tasks":"已校验，可提交文字任务")}</p>
            <div className="parallel-row-footer"><span className="tiny">{stamp(checks[project.id]?.checkedAt,en)}</span><button className="link" disabled={sending} onClick={()=>onOpen(project.id)}>{en?"View project":"单项目查看"} <ArrowUpRight size={13}/></button></div>
            {receipts[project.id]&&<p className={receipts[project.id].status==="unknown"?"connection-error-text":"tiny"}>{receipts[project.id].message}{receipts[project.id].job&&` · ${receipts[project.id].job!.slice(0,10)}`}</p>}
          </article>;
        })}
      </div></section>
      <section className="parallel-config" aria-label={en?"Selected tasks":"所选项目任务"}><div className="section-heading"><h3>{en?"Batch tasks":"本次任务"}</h3><button disabled={!selected.length||checking||sending} onClick={()=>{setFeedback("");setConfirmed(false);inspect(selected,true);}}><RefreshCw size={14}/>{en?(checking?"Checking…":"Refresh readiness"):checking?"正在校验…":"刷新就绪状态"}</button></div>
        {!selected.length&&<div className="parallel-empty"><h3>{en?"Select a project first":"先选择要操作的项目"}</h3><p>{en?"Review the task, model and message here. Projects remain idle until submission.":"所选项目会在这里分别显示任务、模型和发送内容。不会自动启动任何项目。"}</p></div>}
        <datalist id="parallel-models">{models.map(model=><option key={model.id} value={model.id}>{model.name}</option>)}</datalist>
        {selected.map(id=>{const draft=drafts[id],project=projects.find(project=>project.id===id);if(!draft)return null;
          const known=models.find(model=>model.id===draft.model);
          const levels=availableLevels(known);
          const unsupported=Boolean(draft.effort && !levels.includes(draft.effort));
          const customized=draft.model!==modelDefaults.model || draft.effort!==modelDefaults.effort;
          return <article className="parallel-task" key={id}><h4>{project?.name||id}</h4><p className="path break tiny">{id}</p>
            {reason(id)&&<p className="parallel-blocked"><AlertTriangle size={14}/>{reason(id)}</p>}
            <label>{en?"Text task":"文字任务"}<select aria-label={`${project?.name} ${en?"Text task":"文字任务"}`} value={draft.workType} disabled={sending} onChange={event=>change(id,{workType:event.target.value})}>{config.tasks.map(task=><option value={task.id} key={task.id}>{en?taskTitles[task.id]:task.name}</option>)}</select></label>
            <div className="parallel-model-row"><label>{en?"Execution model":"执行模型"}<input aria-label={`${project?.name} ${en?"Execution model":"执行模型"}`} list="parallel-models" placeholder={follow} value={draft.model} disabled={sending} onChange={event=>change(id,{model:event.target.value})}/></label>
              <label>{en?"Reasoning":"推理强度"}<select aria-label={`${project?.name} ${en?"Reasoning":"推理强度"}`} value={unsupported?"__unsupported__":draft.effort} disabled={sending} onChange={event=>change(id,{effort:event.target.value})}>
                <option value="">{follow}</option>
                {unsupported&&<option value="__unsupported__" disabled>{draft.effort} · {en?"Unsupported":"不可用"}</option>}
                {levels.map(value=><option key={value} value={value}>{value}</option>)}</select></label></div>
            {customized&&<button className="link" disabled={sending} onClick={()=>change(id,modelDefaults)}>{en?"Restore default":"恢复工作台选择"} · {modelDefaults.model||"Codex"} / {modelDefaults.effort||follow}</button>}
            {modelError(draft)&&<p role="alert" className="connection-error-text">{modelError(draft)}</p>}
            <label>{en?"Additional instructions (optional)":"本项目补充要求（可选）"}<textarea aria-label={`${project?.name} ${en?"Additional instructions":"补充要求"}`} rows={3} maxLength={10000} placeholder={en?"For this project only. Omit passwords and keys.":"只填写本项目的要求；不要输入密码或密钥。"} value={draft.note} disabled={sending} onChange={event=>change(id,{note:event.target.value})}/></label>
            <details className="parallel-preview"><summary>{en?"Review complete message":"核对完整发送内容"}</summary><pre>{parallelMessage(draft)}</pre>
              {checks[id]?.detail?.nextAction==="run"&&Object.values(checks[id]?.detail?.draft||{}).some(Boolean)&&<><p>{en?"The saved form will also be included.":"新项目启动时还会附带已保存的项目表单："}</p><pre>{JSON.stringify(checks[id]?.detail?.draft,null,2)}</pre></>}
            </details>
          </article>;
        })}
        {!!selected.length&&<p className="tiny">{en?"Local model listings do not confirm account access. The Agent validates each request.":"模型目录来自本机缓存，不代表账号授权；最终仍由现有 Agent 校验。"}</p>}
      </section>
    </div>
    <div className="parallel-submit"><label className="check"><input type="checkbox" checked={confirmed} disabled={sending||!selected.length} onChange={event=>setConfirmed(event.target.checked)}/>{en?"I reviewed each message and authorize research and text tasks only.":"我已逐项核对发送内容，仅授权资料与文字任务"}</label><button className="primary" disabled={sending||checking||!confirmed||!selected.length||ready.length!==selected.length} onClick={submit}><Play size={15}/>{en?(sending?"Submitting…":`Start ${selected.length} projects`):sending?"正在逐项提交…":`并行启动 ${selected.length} 个项目`}</button><p className="tiny">{en?`Ready ${ready.length} / ${selected.length}. Rechecked before submission. No automatic retries. Tasks run independently.`:`就绪 ${ready.length} / 已选 ${selected.length}。提交前再次校验；失败不自动重试，已启动任务不会因其他项目失败而停止。`}</p></div>
    <section className="parallel-jobs"><div className="section-heading"><h3>{en?"Desktop task history":"桌面任务记录"}</h3><span className="tiny">{en?"Supervisor records":"来自真实监督记录"}</span></div>
      {!jobs.length?<p className="muted">{en?"No task records.":"暂无桌面任务记录。"}</p>:<div className="table-wrap"><table><thead><tr><th>{en?"Project":"比赛 / 项目"}</th><th>{en?"Action":"操作"}</th><th>{en?"Status":"状态"}</th><th>{en?"Task":"任务"}</th></tr></thead><tbody>{[...jobs].sort((a,b)=>b.startedAt.localeCompare(a.startedAt)).slice(0,20).map(job=><tr key={job.id}><td><button className="link" onClick={()=>onOpen(job.run)}>{projects.find(project=>project.id===job.run)?.name||job.run}</button></td><td>{(en?taskTitles[job.workType||""]:config.tasks.find(task=>task.id===job.workType)?.name)||job.action}</td><td><span className={`status ${["failed","UNKNOWN"].includes(job.status)?"bad":"neutral"}`}>{(!en&&labels[jobDisplayStatus(job)])||jobDisplayStatus(job)}</span></td><td className="mono">{job.id.slice(0,10)}{job.batchId&&<small>{en?"Batch":"批次"} {job.batchId.slice(0,8)}</small>}</td></tr>)}</tbody></table></div>}
    </section>
  </section>;
}
