import { useEffect, useState, useMemo } from 'react';
import { RefreshCw, Check, X, FileText, GitCompareArrows } from 'lucide-react';
import type { Language } from './language';
import { request } from './request';
import { TrainingCenter } from './board-training';
const domains:Record<string,string>={modeling:'建模',rendering:'渲染',board:'展板'};
const decisions:Record<string,string>={active:'默认继承',confirmed:'用户确认规则',candidate:'候选，未默认继承',rejected:'用户已停用'};
type Citation={source:string;locator:string;source_version:string;quote:string;quote_truncated?:boolean};
type Rule={id:string;claim:string;action:string;domain:string;scope:string;scope_note:string;stages:string[];priority:string;basis_type:string;acceptance_status:string;derivation:string;effective_decision:string;failure_case:boolean;rule_sha256:string;original_feedback:Citation[];sources:string[];applies_to:string[];check:{method:string};review?:{timestamp:string;message:string;decision:string}};
type Library={rules:Rule[];revision:number;sources:Record<string,{path:string;original_path:string;sha256:string;verification:string}>;comparisons:{id:string;title:string;before:string;after:string;note:string;rule_ids:string[]}[];history:{revision:number;rule_id:string;decision:string;message:string;timestamp:string}[]};
function Comparison({item,en}:{en:boolean;item:Library['comparisons'][number]}){
  const [urls,setUrls]=useState<string[]>([]),[error,setError]=useState(''),[loading,setLoading]=useState(false);
  async function load(){setLoading(true);setError('');try{setUrls(await Promise.all([item.before,item.after].map(id=>request('experienceMedia',{id}))));}catch(e){setError(String(e));}finally{setLoading(false);}}
  return <section className="memory-comparison"><h3><GitCompareArrows size={16}/>{item.title}</h3><p>{item.note}</p><p className="tiny">关联规则：{item.rule_ids.join(' · ')}。历史版本对比不等于用户接受或实物验证。</p>
    {!urls.length && <button disabled={loading} onClick={load}>{en ? (loading?'Verifying…':'Load registered images') : (loading?'正在校验图像…':'载入已登记的对比图片')}</button>}
    {error&&<p role="alert" className="warning-text">{error}</p>}
    {!!urls.length&&<div className="memory-image-pair">{urls.map((url,i)=><figure key={i}><img src={url} alt={`${item.title} · ${i?'修改后':'修改前'}`} onError={()=>setError('历史图像解码失败')}/><figcaption>{i?'修改后':'修改前'} · {i?item.after:item.before}</figcaption></figure>)}</div>}
  </section>;
}
type LegacyRule = Pick<Rule, "id" | "claim" | "action" | "scope" | "sources"> & { verification: string };
type Catalog = {
  specialist: Library;
  rules: {rules: LegacyRule[]; sources: Record<string, {verification?:string;copy_path?:string}>};
  workflow: string;
};
const terminology:Record<string,[string,string]> = {
  cmf_presentation:["色彩、材料与工艺展示","CMF presentation"], concepts:["概念方案","Concepts"],
  detail_design:["细节设计","Detail design"], parametric_modeling:["参数化建模","Parametric modeling"],
  presentation:["展板与说明","Presentation"], shape_validation:["形体验证","Shape validation"],
  child_product:["儿童产品","Children’s product"], digital_product:["数字产品","Digital product"],
  industrial_product:["工业产品","Industrial product"], service:["服务","Service"],
  AGENT_INFERENCE:["Agent 推断","Agent inference"], HISTORICAL_REPORTED:["历史报告","Historical report"],
  USER_EXPLICIT:["用户明确反馈","Direct feedback"], critical:["关键","Critical"], reference:["参考","Reference"], required:["必要","Required"],
  verified_snapshot_bytes:["快照哈希匹配","Snapshot hash verified"],
};
const term = (key:string,en:boolean) => terminology[key]?.[en ? 1 : 0] ?? key;
const categories = [
  ["all","全部专业经验","All specialist rules"],
  ["modeling","建模经验","Modeling"], ["rendering","渲染经验","Rendering"], ["board","展板经验","Boards"],
  ["explicit","用户明确反馈","Direct user feedback"], ["failure","历史失败案例","Past failures"],
  ["candidate","待确认候选","Candidates"], ["comparison","改进前后版本对比","Before and after"],
  ["history","规则审阅版本历史","Review history"], ["legacy","既有跨项目经验","Legacy rules"],
  ["workflow","加载与质量门槛说明","Quality requirements"],
] as const;
const scopeLabel = (scope: string, en: boolean) => scope === "project_only" ? (en ? "Project only" : "仅本项目")
  : scope === "cross_project" ? (en ? "Conditional reuse" : "跨项目，按条件适用") : scope;
const domainLabel = (key:string, en:boolean) => en ? key : domains[key] ?? key;
const decisionLabel = (key:string, en:boolean) => en ? key : decisions[key] ?? key;

export function ExperienceLibrary({search,language}: {search:string; language?:Language}) {
  const en = language === "en";
  const t = (zh:string, english:string) => en ? english : zh;
  const [data,setData] = useState<Catalog>();
  const [error,setError] = useState("");
  const [filter,setFilter] = useState("all");
  const [selected,setSelected] = useState("");
  const [scope,setScope] = useState("");
  const [stage,setStage] = useState("");
  const [drafts,setDrafts] = useState<Record<string,string>>({});
  const [busy,setBusy] = useState(false);
  const [notice,setNotice] = useState("");
  const [training,setTraining] = useState(false);
  const load = async () => {
    setError("");
    setBusy(true);
    try { setData(await request("experience")); }
    catch (e) { setError(String(e)); }
    finally { setBusy(false); }
  };
  useEffect(()=>{void load();},[]);
  const library = data?.specialist;
  const query = search.trim().toLowerCase();
  const indices = useMemo(() => library?.rules.map(r=>({
    rule:r,
    text:JSON.stringify([r,domains[r.domain],decisions[r.effective_decision],scopeLabel(r.scope,false),
      [...r.stages,...r.applies_to,r.priority,r.basis_type].map(k=>terminology[k]),r.sources.map(id=>library.sources[id])]).toLowerCase(),
  })) ?? [],[library]);
  const rules = indices.filter(({rule:r,text}) =>
    (filter==="all" || filter==="explicit" && r.basis_type==="USER_EXPLICIT" ||
      filter==="failure" && r.failure_case || filter==="candidate" && r.effective_decision==="candidate" || r.domain===filter)
    && (!scope || scope===r.scope) && (!stage || r.stages.includes(stage)) && text.includes(query)
  ).map(row=>row.rule);
  const scopeOptions = [...new Set(library?.rules.map(r=>r.scope))];
  const stageOptions = [...new Set(library?.rules.flatMap(r=>r.stages))];
  const rule = rules.find(r=>r.id===selected) ?? rules[0];
  const draftId = rule ? rule.id+"-"+rule.rule_sha256 : "";
  const message = drafts[draftId] ?? "";
  const canReview = !busy && !error && !!message.trim();
  const browsingRules = !["legacy","workflow","history","comparison"].includes(filter);
  const matches = (row:unknown) => JSON.stringify(row).toLowerCase().includes(query);
  const legacy = data?.rules.rules.filter(matches) ?? [];
  const history = library?.history.filter(matches).reverse() ?? [];
  const comparisons = library?.comparisons.filter(matches) ?? [];
  const noMatch = <p className="muted" role="status">{t("没有符合条件的记录，请调整筛选或清空搜索。","No matches. Change the filters or clear the search.")}</p>;
  async function review(decision:string) {
    if (!rule || !library || !canReview) return;
    setBusy(true);
    setNotice("");
    try {
      await request("experienceReview",{rule:rule.id,decision,message,revision:library.revision});
      setDrafts(prev=>({...prev,[draftId]:""}));
      setNotice(rule.id+" · "+t("审阅已保存到 Agent 的版本历史，仅影响后续新项目。","Review recorded by Agent for future projects."));
      await load();
    } catch (e) { setError(String(e)); }
    finally { setBusy(false); }
  }
  return <>
    <div className="memory-intro">
      <div><h2>{t("专业经验库","Specialist experience")}</h2>
        <p>{t("按阶段查找设计规则，核对适用范围和原始反馈。审阅规则不会验收历史成果。","Check each rule’s scope and original feedback. Reviewing a rule does not approve past deliverables.")}</p>
      </div>
      <button disabled={busy} onClick={load}><RefreshCw size={14}/>{t("刷新来源","Refresh sources")}</button>
    </div>
    {error && <p className="warning-text" role="alert">{t("经验读取或保存失败，请刷新来源后再审阅。","Could not read or save. Refresh before reviewing.")} {error}</p>}
    {notice && <p className="notice" role="status">{notice}</p>}
    <div className="memory-toolbar">
      <label>{t("经验分类","Category")}
        <select aria-label={t("经验分类","Category")} value={filter} onChange={e=>setFilter(e.target.value)}>
          {categories.map(([key,zh,english])=><option value={key} key={key}>{t(zh,english)}</option>)}
        </select>
      </label>
      {browsingRules && <>
        <label>{t("适用范围","Scope")}
          <select value={scope} onChange={e=>setScope(e.target.value)}>
            <option value="">{t("全部范围","All scopes")}</option>
            {scopeOptions.map(s=><option key={s} value={s}>{scopeLabel(s,en)}</option>)}
          </select>
        </label>
        <label>{t("适用阶段","Stage")}
          <select value={stage} onChange={e=>setStage(e.target.value)}>
            <option value="">{t("全部阶段","All stages")}</option>
            {stageOptions.map(s=><option key={s} value={s}>{term(s,en)}</option>)}
          </select>
        </label>
        {(scope||stage||filter!=="all") && <button onClick={()=>{setScope("");setStage("");setFilter("all");}}>{t("重置筛选","Reset filters")}</button>}
      </>}
      {library && <span className="tiny">{browsingRules && rules.length+" / "+library.rules.length+" · "}{t("审阅版本","Revision")} {library.revision}</span>}
    </div>
    {!data&&!error&&<p className="muted" role="status">{t("正在读取官方经验接口并验证来源哈希…","Verifying sources…")}</p>}
    {filter==="workflow"&&data&&<pre className="document-text">{data.workflow}</pre>}
    {filter==="legacy"&&data&&<div className="memory-legacy">
      {Object.entries(data.rules.sources).filter(([,source])=>source.verification==="verified_copy").map(([id,source])=>
        <p key={id} className="tiny break" title={source.copy_path}>{id} · {t("已核对副本，原路径缺失","Verified copy, original missing")}</p>
      )}
      {legacy.length ? legacy.map(r=><details key={r.id}>
        <summary>{r.id} · {r.claim}</summary><p>{r.action}</p>
        <p className="tiny">{r.scope} · {r.verification} · {t("既有规则只读","Read only")}</p>
        {r.sources.map(s=><pre key={s}>{JSON.stringify(data.rules.sources[s],null,2)}</pre>)}
      </details>) : noMatch}
    </div>}
    {filter==="comparison"&&library&&(comparisons.length ? comparisons.map(c=><Comparison key={JSON.stringify([c.id,c.before,c.after,library.revision])} item={c} en={en}/>) : noMatch)}
    {filter==="history"&&library&&<div className="memory-history">
      <h3>{t("持久化审阅记录","Review history")}</h3>
      {!library.history.length ? <p className="muted">{t("尚无用户审阅。继续任务、会话确认和 Agent 报告均不计为验收。","No user reviews. Agent reports do not count as acceptance.")}</p>
        : !history.length ? noMatch : history.map(h=><article key={h.revision}>
          <strong>{t("版本","Revision")} {h.revision} · {h.rule_id} · {decisionLabel(h.decision,en)}</strong>
          <p>{h.message}</p><small>{h.timestamp}</small>
        </article>)}
    </div>}
    {browsingRules && library && (!rule ? noMatch : <div className="memory-layout">
      <div className="memory-index" role="navigation" aria-label={t("专业经验规则","Specialist rules")}>
        {rules.map(r=><button key={r.id} aria-current={r.id===rule.id?"true":undefined} onClick={()=>setSelected(r.id)}>
          <span className="mono">{r.id} · {domainLabel(r.domain,en)}</span>
          <strong>{r.claim}</strong>
          <small>{decisionLabel(r.effective_decision,en)} · {scopeLabel(r.scope,en)}</small>
        </button>)}
      </div>
      <article className="memory-detail" key={draftId}>
        <div className="rule-meta"><span className="mono">{rule.id}</span><span>{domainLabel(rule.domain,en)}</span>
          <span>{scopeLabel(rule.scope,en)}</span><span>{decisionLabel(rule.effective_decision,en)}</span></div>
        <h3>{rule.claim}</h3>
        {rule.action && rule.action!==rule.check.method && <p>{rule.action}</p>}
        <h4>{t("执行检查","Verification")}</h4><p>{rule.check.method}</p>
        <dl className="memory-facts">
          <dt>{t("适用阶段","Stages")}</dt><dd>{rule.stages.map(s=>term(s,en)).join(" · ")}</dd>
          <dt>{t("适用范围","Scope")}</dt><dd>{rule.applies_to.map(s=>term(s,en)).join(" · ")}<br/>{rule.scope_note}</dd>
          <dt>{t("优先级","Priority")}</dt><dd>{term(rule.priority,en)}</dd>
          <dt>{t("来源可信度","Evidence")}</dt><dd>{term(rule.basis_type,en)}</dd>
          <dt>{t("用户接受状态","Acceptance")}</dt>
          <dd>{rule.acceptance_status==="USER_ACCEPTED_VERSION_SELECTION_ONLY"
            ? t("只接受过该版本方向，未验收成果质量","Only the version direction was accepted.")
            : t("没有历史成果验收证据","No evidence of past acceptance.")}</dd>
        </dl>
        <details className="memory-sources" open>
          <summary><FileText size={14}/>{t("原始反馈与来源证据","Original feedback and sources")}</summary>
          {rule.original_feedback.map((c,i)=><div key={i}>
            <p className="mono break">{c.locator}</p>
            <p className="tiny">{c.source} · {c.source_version}</p>
            <blockquote>{c.quote}{c.quote_truncated?t("…（节选，完整原文见证据快照）","… (excerpt)"):""}</blockquote>
          </div>)}
          {[...new Set([...rule.sources,...rule.original_feedback.map(c=>c.source)])].map(id=>{
            const source = library.sources[id];
            return <div key={id} className="memory-source-record">
              <strong>{id}</strong>
              {source ? <p className="tiny break">
                {t("来源","Source")} · {source.original_path}<br/>{t("快照","Snapshot")} · {source.path}
                <br/>{t("校验","Verification")} · {term(source.verification,en)}<br/>SHA-256 · {source.sha256}
              </p> : <p className="muted">{t("来源未验证","Unverified source")}</p>}
            </div>;
          })}
        </details>
        <details>
          <summary>{t("推导与版本边界","Derivation and rule version")}</summary>
          <p>{rule.derivation}</p><p className="mono break">{t("规则","Rule")} SHA-256 · {rule.rule_sha256}</p>
          {rule.review&&<p>{t("最近审阅","Latest review")} · {rule.review.timestamp}<br/>{rule.review.message}</p>}
        </details>
        <form className="memory-review" onSubmit={e=>e.preventDefault()}>
          <h4>{t("审阅这条经验","Review rule")} · {rule.id}</h4>
          <p className="tiny">{t("确认或停用只改变后续项目的规则选择。已保存的项目快照、审批、预算和官方要求不变。","Changes apply to future projects. Existing snapshots, approvals, budgets and competition requirements remain unchanged.")}</p>
          <label>{t("审阅原文","Comments")}<textarea aria-label={t("经验审阅原文","Rule review comments")} disabled={busy} rows={3} value={message} maxLength={10000}
            onChange={e=>setDrafts({...drafts,[draftId]:e.target.value})} placeholder={t("写下你确认、否定或暂缓这条规则的理由","Explain your decision")}/></label>
          <div className="button-group">
            <button type="button" disabled={!canReview} onClick={()=>review("confirmed")}><Check size={14}/>{t("确认规则","Confirm rule")}</button>
            <button type="button" disabled={!canReview} onClick={()=>review("rejected")}><X size={14}/>{t("停用规则","Disable rule")}</button>
            <button type="button" disabled={!canReview} onClick={()=>review("candidate")}>{t("保留候选","Keep as candidate")}</button>
          </div>
        </form>
      </article>
    </div>)}
    <details className="memory-training" onToggle={event=>setTraining(event.currentTarget.open)}>
      <summary>{t("展板训练与用户反馈","Board training and user feedback")}</summary>
      {training && <TrainingCenter historyOnly language={language}/>}
    </details>
  </>;
}
export function InheritedRules({project,domain,language}:{project:string;domain:'modeling'|'visual';language?:Language}){
  const en=language==='en';
  const [data,setData]=useState<any>(null),[error,setError]=useState('');
  async function load(){try{setData(await request('inherited',{project}));setError('');}catch(e){setError(String(e));}}
  useEffect(()=>{let live=true;setData(null);setError('');request('inherited',{project}).then(r=>{if(live)setData(r);}).catch(e=>{if(live)setError(String(e));});return()=>{live=false;};},[project]);
  const rules:Rule[]=(data?.rules||[]).filter((r:Rule)=>domain==='modeling'?r.domain==='modeling':['rendering','board'].includes(r.domain));
  return <section className="inherited-rules"><div className="section-heading"><h2>{en ? (domain==='modeling'?'Inherited modeling rules':'Inherited rendering and board rules') : '本项目继承的'+(domain==='modeling'?'建模':'渲染与展板')+'规则'}</h2><button onClick={load}><RefreshCw size={14}/>{en?"Refresh":"刷新记录"}</button></div>
    {error?<p className="warning-text" role="alert">继承记录不可读取：{error}</p>:!data?<p className="muted">正在读取此项目的真实经验快照…</p>:data.schema_version!==2?<p className="muted">{data.status==='launcher_only'?'独立 Launcher 项目未登记 Agent 经验快照。':'此旧工作区没有专业经验快照；本次升级未修改其文件，也未补造继承或执行记录。'}</p>:<>
      <p className="tiny">类型：{term(data.context?.project_type,en)??(en?'Unknown':'未知')} · 规则版本：{data.review_revision} · {rules.length} 条适用规则。加载不等于执行，报告不等于独立设计验收。</p>
      {data.check_report_error&&<p className="warning-text">检查报告尚未通过证据校验：{data.check_report_error}</p>}
      <div className="inherited-table"><table><thead><tr><th>Rule ID／规则</th><th>检查状态</th><th>来源</th></tr></thead><tbody>{rules.map(r=>{const check=data.checks?.find((c:any)=>c.rule_id===r.id);return <tr key={r.id}><td><span className="mono">{r.id}</span><br/>{r.claim}</td><td>{check?`报告：${check.status}`:'未记录／未验证'}</td><td><details><summary>证据与检查方法</summary><p>{r.action}</p><p>{r.check?.method}</p><p className="tiny">{r.scope_note}</p>{r.original_feedback.map((s,i)=><p className="tiny break" key={i}>{s.locator}</p>)}</details></td></tr>;})}</tbody></table></div>
      {!rules.length&&<p className="muted">当前产品类型没有此专业领域的默认规则。</p>}
      </>}
      {domain==='visual' && !!data?.board_feedback_candidates?.length && <div>
        <h3>展板候选经验</h3>
        {data.board_feedback_candidates.map((entry:{id:string; version:number; message:string; user_acceptance:string})=>
          <article key={entry.id}><p className="tiny">v{entry.version} · {entry.user_acceptance} · 仅当前项目</p><p>{entry.message}</p></article>)}
      </div>}
  </section>;
}
