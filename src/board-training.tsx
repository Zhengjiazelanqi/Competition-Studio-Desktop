import { useEffect, useState, type ComponentType } from "react";
import type { Language } from "./language";
import { request } from "./request";

type Feedback = {id:string; decision:string; revision:number; message:string; time:string};
type Finding = {weight:number; criteria:Record<string,{status:string; observation:string}>};
type Version = {
  revision:number; receipt_sha256:string; diagnostic:number; correction?:string; previews:string[];
  comparisons:{id:string; observation:string}[]; findings:Record<string,Finding>;
  delta?:{previous_hero_fraction:number; current_hero_fraction:number; previous_min_dpi:number; current_min_dpi:number};
};
type Case = {
  id:string; title?:string; product_category:string; status:string; current_level:string; levels:Record<string,string>;
  versions:Version[]; feedback:Feedback[]; observed_fix?:string; layout_observation?:string; reference_ids?:string[];
  best_revision?:number; disposition?:string; revision_count?:number; last_updated?:string; error?:string;
};
type Training = {passed_level:number; reference_count:number; reference_total:number; levels:Record<string,string>;
  experience_sources:string[]; sample_observations:Record<string,string>; cases:Case[]};
const status:Record<string,string> = {
  PASSED:"通过", FAILED:"未通过", AWAITING_USER_REVIEW:"待用户验收", BLOCKED:"证据受阻", IN_PROGRESS:"待修订",
  NOT_STARTED:"未开始", observed_pass:"已核对", unverified:"未验证", not_applicable:"不适用", needs_revision:"需修订",
  accept:"用户认可", revise:"用户要求修改", reject:"用户否定",
};
const dimensions:Record<string,string> = {
  hero_realism:"产品主视觉与真实感", hierarchy_readability:"信息层级与可读性", layout_rhythm:"版式、留白与视觉节奏",
  innovation_function:"创新点与功能表达", image_delivery:"图像质量与交付规范",
};
const categories:Record<string,string> = {consumer_electronics:"消费电子", home_assistive:"家居／辅助", machinery_transport:"机械／交通"};
const criteria:Record<string,string> = {
  hero:"主视觉",realism:"真实感",scale:"尺度",hierarchy:"信息层级",density:"文字密度",
  palette:"视觉统一",repetition:"图片重复",innovation:"创新表达",diagram:"图解",resolution:"交付分辨率",
};
type Image = ComponentType<{payload:Record<string,unknown>;alt:string}>;

export function TrainingCenter({image:Preview, historyOnly=false, language}: {image?:Image;historyOnly?:boolean;language?:Language}) {
  const t=(zh:string,en:string)=>language==="en"?en:zh;
  const [data,setData]=useState<Training|null>(null);
  const [error,setError]=useState("");
  const [chosen,setChosen]=useState("");
  const [revision,setRevision]=useState(0);
  const [message,setMessage]=useState("");
  const [decision,setDecision]=useState("");
  const [saved,setSaved]=useState(false);
  const [busy,setBusy]=useState(false);
  const load=async()=>setData(await request("boardTraining"));
  useEffect(()=>{
    let live=true;
    request("boardTraining").then(value=>{if(live)setData(value);}).catch(e=>{if(live)setError(String(e));});
    return ()=>{live=false;};
  },[]);
  const item=data?.cases.find(c=>c.id===chosen)||data?.cases[0];
  const final=item?.versions.at(-1);
  const version=item?.versions.find(v=>v.revision===revision)||final;
  const before=item?.versions.find(v=>v.revision===(version?.revision||0)-1);
  async function submit(){
    if(busy || historyOnly || !item || item.levels.L4!=="PASSED" || !final?.receipt_sha256 || version!==final || !decision || !message.trim())return;
    setBusy(true);setError("");setSaved(false);
    try{
      await request("boardTraining",{case:item.id,receipt_sha256:final.receipt_sha256,decision,message});
      setMessage("");setDecision("");setSaved(true);await load();
    }catch(e){setError(String(e));}finally{setBusy(false);}
  }
  return <section className="board-training" aria-label={historyOnly?t("展板训练经验","Board training history"):t("展板训练中心","Board training")}>
    <h3>{historyOnly?t("展板训练经验","Board training history"):t("展板训练与验收","Board training and acceptance")}</h3>
    {error&&<p role="alert" className="warning-text">{error}</p>}
    {!data&&!error&&<p role="status">正在校验展板证据…</p>}
    {data&&<>
      <p>参考分析已验证 {data.reference_count} / {data.reference_total} 张 · {data.passed_level?`已通过 L${data.passed_level}`:"暂无已通过等级"}</p>
      <p className="muted">依据 {data.experience_sources.join(" · ")}。评分反映已验证观察，L5 取决于实际用户决定。</p>
      {historyOnly?<>{data.cases.map(c=><article key={c.id}>
        <h4>{c.title||c.id} · {status[c.status]??c.status}</h4>
        <p>{c.reference_ids?.join("、")}</p>
        <p>{c.layout_observation}</p>
        {c.feedback.length?c.feedback.map(f=><p key={f.id}>v{f.revision} · {status[f.decision]??f.decision} · {f.message}</p>):<p className="muted">暂无用户反馈。</p>}
      </article>)}</>:<>
        <ol className="board-training-levels">{Object.entries(data.levels).map(([key,title],i)=>
          <li key={key}><strong>{key} {title}</strong><span>{data.passed_level>i?"已通过":key==="L5"&&data.passed_level===4?"待用户验收":"待通过"}</span></li>)}</ol>
        <details><summary>参考图抽样复核</summary>{Object.entries(data.sample_observations).map(([id,note])=><p key={id}>{id} · {note}</p>)}</details>
        <div className="board-toolbar"><label>{t("测试案例","Case")} <select disabled={busy} value={item?.id||""} onChange={e=>{setChosen(e.target.value);setRevision(0);setMessage("");setDecision("");setSaved(false);}}>
          {data.cases.map(c=><option value={c.id} key={c.id}>{c.title||c.id} · {status[c.status]??c.status}</option>)}
        </select></label>
        {item&&<span>{categories[item.product_category]} · 当前 {item.current_level} · {status[item.status]??item.status}</span>}</div>
        {item?.error&&<p className="warning-text">{item.error}</p>}
        {item&&version&&final&&<>
          <p>{item.layout_observation}</p>
          <p className="muted">{item.observed_fix}</p>
          <p className="tiny">修订 {item.revision_count} 次 · 推荐保留 v{item.best_revision} · {item.last_updated}</p>
          <div className="board-toolbar"><label>{t("训练版本","Version")} <select disabled={busy} value={version.revision} onChange={e=>setRevision(Number(e.target.value))}>
            {item.versions.map(v=><option key={v.revision} value={v.revision}>v{v.revision}</option>)}
          </select></label><button onClick={()=>request("boardOpen",{trainingCase:item.id,revision:version.revision,name:"board.pdf"}).catch(e=>setError(String(e)))}>{t("在文件夹查看 PDF","Show PDF in folder")}</button></div>
          {Preview&&<div className="board-training-pair">{[before,version].filter((v):v is Version=>!!v).map(v=><figure key={v.revision}>
            <figcaption>v{v.revision} · {v===before?"修改前":"所选版本"}</figcaption>
            {v.previews.map(name=><Preview key={name} payload={{trainingCase:item.id,revision:v.revision,name}} alt={`训练展板 v${v.revision} ${name}`}/>)}
          </figure>)}</div>}
          {version.correction&&<p>{version.correction}</p>}
          {version.delta&&<p className="tiny">主图占比 {Math.round(version.delta.previous_hero_fraction*100)}% → {Math.round(version.delta.current_hero_fraction*100)}% · 最低有效 DPI {version.delta.previous_min_dpi} → {version.delta.current_min_dpi}</p>}
          <details><summary>评审证据 · 诊断 {version.diagnostic} / 100</summary>
            {version.comparisons.map(c=><p key={c.id}>{c.id} · {c.observation}</p>)}
            {Object.entries(version.findings).map(([key,row])=><div key={key}><h4>{dimensions[key]} · {row.weight}%</h4>
              {Object.entries(row.criteria).map(([k,v])=><p key={k}>{criteria[k]} · {status[v.status]??v.status} · {v.observation}</p>)}
            </div>)}
          </details>
          {item.levels.L4==="PASSED"&&<form className="board-form" onSubmit={e=>{e.preventDefault();void submit();}}>
            <h4>L5 用户验收 · v{final.revision}</h4>
            <label>{t("验收决定","Decision")} <select required disabled={busy||version!==final} value={decision} onChange={e=>{setDecision(e.target.value);setSaved(false);}}>
              <option value="">选择决定</option><option value="accept">认可此版本</option><option value="revise">要求修改</option><option value="reject">否定此版本</option>
            </select></label>
            <label>{t("验收意见","Feedback")}<textarea required disabled={busy||version!==final} maxLength={4000} rows={3} value={message} onChange={e=>setMessage(e.target.value)}/></label>
            <button disabled={busy||!final.receipt_sha256||!decision||!message.trim()||version!==final}>{t("保存 v"+final.revision+" 的用户决定","Save decision for v"+final.revision)}</button>
            {version!==final&&<p className="muted">请切回最终版查看并确认。</p>}
            {saved&&<p role="status">已保存版本绑定的用户决定。</p>}
          </form>}
          {item.feedback.length>0&&<details open><summary>历史反馈</summary>{item.feedback.map(f=><p key={f.id}>v{f.revision} · {status[f.decision]??f.decision} · {f.message} · {f.time}</p>)}</details>}
        </>}
      </>}
    </>}
  </section>;
}
