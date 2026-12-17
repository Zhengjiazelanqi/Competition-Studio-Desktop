import { useEffect, useState } from "react";
import { request } from "./request";
import type { FileRecord } from "./contracts";
import type { Language } from "./language";
import { TrainingCenter } from "./board-training";

type Reference = {
  id: string;
  original_filename: string;
  category: string;
  system: string;
  split: string;
  pixels: number[];
  palette: string[];
  hero_area_estimate: number;
  composition: string;
  product: string;
  information: string;
  language: string;
  principle: string;
};
type System = {
  name: string;
  fit: string[];
  grid: string;
  type: string;
  spacing: string;
  hero: string;
  modules: string;
  priority: string;
  avoid: string;
  colors: Record<string,string>;
  sources: string[];
};
type Library = { references: Reference[]; systems: Record<string, System> };
type Asset = { path: string; role: string; heading: string; caption: string };
type Spec = {
  title: string; lead: string; category: string; paper: string; orientation: string;
  pages: number; style: string; assets: Asset[]; custom_mm: number[]; dpi: number; min_effective_dpi: number;
};
type Revision = {
  series: string; revision: number; receiptSha256: string; output: string; technical_pass: boolean;
  plan: Spec & { reference_basis: {id:string; principle:string}[]; system:System; shot_review:{role:string;status:string}[] };
  checks: { page:number; millimeters:number[]; pixels:number[]; min_image_dpi:number }[];
  correction?: string;
  delta?: {previous_hero_fraction:number; current_hero_fraction:number; previous_min_dpi:number; current_min_dpi:number};
  review?: {decision:string; reference_verdict?:string; comparisons:{id:string; observation:string}[]; items:Record<string,Observation>};
  raster_qa?: {status:string};
  feedback: { id:string; time:string; message:string; user_acceptance:string }[];
};
type Observation = { status: string; observation: string };
const tabs = [
  ["Reference Library", "参考图库"], ["Design System", "设计系统"], ["Board Generator", "生成展板"],
  ["Quality Review", "质量评审"], ["Revision History", "版本历史"], ["User Feedback", "用户反馈"],
  ["Training Center", "训练中心"],
] as const;
const categories = ["消费","家居","医疗","装备","交通"];
const roles: Record<string,string> = {hero:"主视觉",detail:"局部",form:"外形",state:"状态",context:"使用场景",diagram:"结构证据"};
const criteria: Record<string,string> = {
  hero:"主视觉",realism:"产品真实性",hierarchy:"信息层级",repetition:"图片重复",innovation:"创新表达",
  density:"文字密度",diagram:"图解清晰度",scale:"尺度",palette:"色彩统一",resolution:"有效分辨率",
};
const labels: Record<string,string> = {
  observed_pass:"画面已核对",needs_revision:"需修订",unverified:"未验证",not_applicable:"不适用",
  USER_ACCEPTED:"用户已验收",USER_REVISION_REQUESTED:"用户要求修改",USER_REJECTED:"用户否定",
};
const emptyAsset = (role: string): Asset => ({path:"", role, heading:"", caption:""});
const emptySpec = (): Spec => ({
  title:"",lead:"",category:"消费",paper:"A2",orientation:"portrait",pages:1,style:"auto",
  assets:[emptyAsset("hero"),emptyAsset("detail")],custom_mm:[420,594],dpi:300,min_effective_dpi:150,
});
const versionKey = (r: Revision) => r.series + "/" + r.revision;

export function BoardImage({payload, alt, className}: {payload: Record<string,unknown>; alt:string; className?:string}) {
  const [result,setResult] = useState<{key:string;src?:string;error?:string}|null>(null);
  const key = JSON.stringify(payload);
  useEffect(() => {
    let live = true;
    request("boardMedia",JSON.parse(key)).then(src=>{if(live)setResult({key,src});})
      .catch(error=>{if(live)setResult({key,error:String(error)});});
    return ()=>{live=false;};
  },[key]);
  // A previous request's image/error must never acquire the new version's label.
  if (result?.key !== key) return <p className="tiny">读取图片…</p>;
  if (result.error) return <p className="warning-text">{result.error}</p>;
  return result.src ? <img className={className} src={result.src} alt={alt}/> : <p className="tiny">读取图片…</p>;
}

function ReferenceNotes({item, en}: {item: Reference; en: boolean}) {
  const facts = [
    [en?"Composition":"页面构成",item.composition], [en?"Product":"产品视觉",item.product],
    [en?"Content":"信息表达",item.information], [en?"Style":"视觉语言",item.language],
    [en?"Design principle":"迁移原则",item.principle],
  ];
  return <>
    <p className="tiny">{item.pixels.join(" × ")} · {en?"Hero area ≈ ":"主视觉区域约 "}{item.hero_area_estimate}% · {en?"Award unverified":"获奖信息未核验"}</p>
    <dl className="board-observations">
      {facts.map(([key,value])=><div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}
    </dl>
  </>;
}

export function BoardCenter({project, files, language}: {project?:string; files:FileRecord[]; language?:Language}) {
  const en = language === "en";
  const [tab,setTab] = useState<string>("Reference Library");
  const [library,setLibrary] = useState<Library|null>(null);
  const [error,setError] = useState("");
  const [notice,setNotice] = useState("");
  const [busy,setBusy] = useState(false);
  const [filter,setFilter] = useState("");
  const [query,setQuery] = useState("");
  const [offset,setOffset] = useState(0);
  const [ref,setRef] = useState<Reference|null>(null);
  const [full,setFull] = useState(false);
  const [spec,setSpec] = useState<Spec>(emptySpec);
  const [versions,setVersions] = useState<Revision[]>([]);
  const [selected,setSelected] = useState("");
  const [previous,setPrevious] = useState<Revision|null>(null);
  const [correction,setCorrection] = useState("");
  const [adjustment,setAdjustment] = useState("standard");
  const [page,setPage] = useState(1);
  const [fullBoard,setFullBoard] = useState(false);
  const [compare,setCompare] = useState("");
  const [comparison,setComparison] = useState("");
  const [referenceVerdict,setReferenceVerdict] = useState("unverified");
  const [reviewAgain,setReviewAgain] = useState(false);
  const [observations,setObservations] = useState<Record<string,Observation>>({});
  const [viewed,setViewed] = useState(false);
  const [decision,setDecision] = useState("revise");
  const [feedback,setFeedback] = useState("");
  const [missing,setMissing] = useState<{role:string;shot:string}[]>([]);
  const [libraryError,setLibraryError] = useState("");
  const loadLibrary = () => {
    setLibraryError("");
    request("boardLibrary").then(setLibrary).catch(e=>setLibraryError(String(e)));
  };
  useEffect(()=>{loadLibrary();},[]);
  useEffect(()=>{
    let live=true;
    setVersions([]);setSelected("");setPrevious(null);setSpec(emptySpec());setMissing([]);
    if (project) request("boardStatus",{project}).then(value=>{if(live)setVersions(value);})
      .catch(e=>{if(live)setError(String(e));});
    return ()=>{live=false;};
  },[project]);
  const chosen = versions.find(r=>versionKey(r)===selected) || versions[0];
  const ready = chosen?.review?.decision === "ready_for_user_review" && chosen.review.reference_verdict === "comparable";
  const identity = chosen ? {project,series:chosen.series,revision:chosen.revision,receiptSha256:chosen.receiptSha256} : null;
  useEffect(()=>{setPage(1);setFullBoard(false);setViewed(false);setObservations({});setComparison("");setFeedback("");setCompare("");setReferenceVerdict("unverified");setReviewAgain(false);setDecision("revise");},[chosen?.receiptSha256]);
  const rows = (library?.references || []).filter(r=>(!filter||r.category===filter) &&
    [r.id,r.original_filename,r.composition,r.product,r.language,r.information,r.principle,library?.systems[r.system]?.name]
      .join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  const pageRows = rows.slice(offset,offset+9);
  const showReference = ref && pageRows.some(row=>row.id===ref.id);
  const single = showReference && pageRows.length===1;
  const images = files.filter(f=>/\.(png|jpe?g|webp)$/i.test(f.ext));
  const run = async (operation:()=>Promise<void>) => {
    if (busy) return;
    setError("");setNotice("");setBusy(true);
    try { await operation(); } catch (e) { setError(String(e)); } finally {setBusy(false);}
  };
  const refresh = async () => {if(project)setVersions(await request("boardStatus",{project}));};
  const changeAsset = (index:number,change:Partial<Asset>) =>
    setSpec({...spec,assets:spec.assets.map((asset,i)=>i===index?{...asset,...change}:asset)});
  const chooseVersion = (r:Revision) => setSelected(versionKey(r));
  const switchTab = (value:string) => {setTab(value);setError("");setNotice("");};

  return <section className="board-center" aria-label="竞赛展板中心">
    <div className="section-heading">
      <h2>{en ? "Competition boards" : "竞赛展板中心"}</h2>
      {chosen && <span className="tiny board-active-version" title={chosen.plan.title}>{chosen.plan.title} · v{chosen.revision}</span>}
    </div>
    <nav className="board-tabs" aria-label={en?"Board tools":"展板功能"}>{tabs.map(([key,label])=>
      <button key={key} aria-pressed={tab===key} onClick={()=>switchTab(key)}>{en ? key : label}</button>)}</nav>
    {error && <p className="warning-text" role="alert">{error}</p>}
    {notice && <p className="muted" role="status">{notice}</p>}
    {["Reference Library","Design System"].includes(tab) && !library && (libraryError ?
      <div className="board-toolbar"><p role="alert" className="warning-text">{libraryError}</p>
        <button onClick={loadLibrary}>{en ? "Retry" : "重新读取"}</button></div>
      : <p role="status">{en ? "Loading…" : "正在读取参考图库…"}</p>)}
    {tab==="Training Center" && <TrainingCenter image={BoardImage} language={language}/>}
    {tab==="Reference Library" && <>
      <div className="board-toolbar">
        <label>{en ? "Category" : "分类"} <select value={filter} onChange={e=>{setFilter(e.target.value);setOffset(0);}}>
          <option value="">{en ? "All" : "全部"}</option>{categories.map(c=><option key={c}>{c}</option>)}
        </select></label>
        <label>{en ? "Search references" : "搜索参考"} <input type="search" value={query} onChange={e=>{setQuery(e.target.value);setOffset(0);}} placeholder={en?"ID, file or visual style":"编号、文件名、视觉特征"}/></label>
        {library && <span>{rows.length} {en ? "references" : "张参考"}</span>}
      </div>
      {library && !rows.length && <p className="muted">{en ? "No matching references." : "没有匹配的参考，请尝试其他分类或关键词。"}</p>}
      <div className={"board-reference-browser" + (showReference?" has-preview":"") + (single?" single-reference":"")}>
      <div className="board-reference-results">
      <div className="board-reference-grid">{pageRows.map(row=><button key={row.id} onClick={()=>{setRef(row);setFull(false);}} aria-pressed={ref?.id===row.id}>
        <BoardImage payload={{id:row.id}} alt={row.id+" 展板缩略图"}/>
        <span>{row.id} · {row.category}</span>
        <small>{library?.systems[row.system]?.name} · {row.split==="review_holdout"?(en?"Review holdout":"评审留出"):(en?"Reference":"生成参考")}</small>
      </button>)}</div>
      {rows.length>9 && <div className="board-toolbar"><button disabled={!offset} onClick={()=>{setOffset(offset-9);setRef(null);}}>{en?"Previous":"上一页"}</button><span>{offset+1}–{Math.min(offset+9,rows.length)} / {rows.length}</span><button disabled={offset+9>=rows.length} onClick={()=>{setOffset(offset+9);setRef(null);}}>{en?"Next":"下一页"}</button></div>}
      {single && <ReferenceNotes item={ref} en={en}/>}
      </div>
      {showReference && <article className="board-reference-detail">
        <div className="section-heading"><h3>{ref.id} · {ref.original_filename}</h3>
          <button onClick={()=>setRef(null)}>{en?"Close preview":"收起预览"}</button></div>
        <div className="board-toolbar"><button onClick={()=>setFull(!full)}>{full?(en?"Show thumbnail":"显示缩略图"):(en?"Load original":"载入原图")}</button><button onClick={()=>run(async()=>{await request("boardOpen",{id:ref.id,original:true});})}>{en?"Reveal original":"在文件夹查看原图"}</button></div>
        <BoardImage payload={{id:ref.id,original:full}} alt={ref.id+" 完整展板"} className="board-large-image"/>
        {!single && <ReferenceNotes item={ref} en={en}/>}
      </article>}
      </div>
    </>}
    {tab==="Design System" && <div className="board-system-list">{Object.values(library?.systems||{}).map(system=>
      <article key={system.name}><h3>{system.name}</h3><p>{system.fit.join(" · ")}</p>
        <div className="board-toolbar">{Object.entries(system.colors).map(([role,color])=><span key={role}><span className="board-swatch" style={{backgroundColor:color}}/> {role} {color}</span>)}</div>
        <dl className="board-observations">{([["网格",system.grid],["字阶",system.type],["间距",system.spacing],["主视觉",system.hero],["模块",system.modules],["阅读优先级",system.priority],["避免",system.avoid]]).map(([key,value])=><div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl>
        <p className="tiny">来源 {system.sources.join(" · ")}</p>
      </article>)}</div>}
    {!project && !["Reference Library","Design System","Training Center"].includes(tab) && <p className="muted">从顶部选择项目后继续。</p>}
    {tab==="Board Generator" && project && <form className="board-form" onSubmit={e=>{e.preventDefault();void run(async()=>{
      const r=await request("boardGenerate",{project,spec,...(previous?{series:previous.series,revision:previous.revision,receiptSha256:previous.receiptSha256,correction,adjustment}:{})});
      if(r.status==="NEEDS_USER_REVIEW"){setNotice("已保留现版。请根据质量评审确认未解决的问题和下一步。");return;}
      setMissing(r.plan.missing||[]);
      if(r.status==="needs_assets"){setNotice("请先补足必需素材。");return;}
      setPrevious(null);setSelected("");await refresh();setTab("Quality Review");setNotice("已生成新版本。请查看完整页面并评审。");
    });}}>
      <p className="muted">使用项目中已登记的图片制作本地评审版。所需镜头进入缺口清单，并沿用 Launcher 的渲染审批与预算。</p>
      <div className="board-form-grid">
        <label>产品名称<input required maxLength={62} value={spec.title} onChange={e=>setSpec({...spec,title:e.target.value})}/></label>
        <label>产品类别<select value={spec.category} onChange={e=>setSpec({...spec,category:e.target.value})}>{categories.map(c=><option key={c}>{c}</option>)}</select></label>
        <label>页面规格<select value={spec.paper} onChange={e=>setSpec({...spec,paper:e.target.value})}>{["A1","A2","A3","custom"].map(p=><option key={p} value={p}>{p==="custom"?"自定义":p}</option>)}</select></label>
        <label>方向<select value={spec.orientation} onChange={e=>setSpec({...spec,orientation:e.target.value})}><option value="portrait">竖版</option><option value="landscape">横版</option></select></label>
        <label>页数<select value={spec.pages} onChange={e=>setSpec({...spec,pages:Number(e.target.value)})}><option value={1}>单页</option><option value={2}>双页</option></select></label>
        <label>设计方向<select value={spec.style} onChange={e=>setSpec({...spec,style:e.target.value})}><option value="auto">自动选择</option>{Object.entries(library?.systems||{}).map(([k,s])=><option key={k} value={k}>{s.name}</option>)}</select></label>
        <label>导出 DPI<input type="number" min={150} max={300} value={spec.dpi} onChange={e=>setSpec({...spec,dpi:Number(e.target.value)})}/></label>
        <label>素材有效 DPI 下限<input type="number" min={72} max={600} value={spec.min_effective_dpi} onChange={e=>setSpec({...spec,min_effective_dpi:Number(e.target.value)})}/></label>
        {spec.paper==="custom" && spec.custom_mm.map((v,i)=><label key={i}>边长 {i+1}（mm）<input type="number" min={100} max={1200} value={v} onChange={e=>setSpec({...spec,custom_mm:spec.custom_mm.map((n,j)=>i===j?Number(e.target.value):n)})}/></label>)}
      </div>
      <label>定位与叙事<textarea required maxLength={160} rows={2} value={spec.lead} onChange={e=>setSpec({...spec,lead:e.target.value})} placeholder="产品是什么，解决什么问题，画面如何证明"/></label>
      {spec.assets.map((asset,i)=><fieldset key={i}><legend>证据图 {i+1}</legend>
        <div className="board-form-grid">
          <label>项目素材<select required value={asset.path} onChange={e=>changeAsset(i,{path:e.target.value})}><option value="">选择文件</option>{images.map(f=><option key={f.path} value={f.path}>{f.name}</option>)}</select></label>
          <label>图像任务<select value={asset.role} onChange={e=>changeAsset(i,{role:e.target.value})}>{Object.entries(roles).map(([k,v])=><option value={k} key={k}>{v}</option>)}</select></label>
          <label>图注标题<input required maxLength={34} value={asset.heading} onChange={e=>changeAsset(i,{heading:e.target.value})}/></label>
        </div>
        <label>图像证明了什么<textarea required maxLength={130} rows={2} value={asset.caption} onChange={e=>changeAsset(i,{caption:e.target.value})}/></label>
        <button type="button" onClick={()=>setSpec({...spec,assets:spec.assets.filter((_,n)=>n!==i)})}>移除这张</button>
      </fieldset>)}
      <div className="board-toolbar"><button type="button" disabled={spec.assets.length>=6*spec.pages} onClick={()=>setSpec({...spec,assets:[...spec.assets,emptyAsset("state")]})}>添加证据图</button></div>
      {previous && <><p>基于 v{previous.revision} 修订</p>{adjustment!=="automatic" && <label>问题与修改动作<textarea required rows={2} maxLength={1500} value={correction} onChange={e=>setCorrection(e.target.value)}/></label>}
        <label>布局调整<select value={adjustment} onChange={e=>setAdjustment(e.target.value)}><option value="standard">保留布局比例</option><option value="hero_emphasis">放大主视觉</option><option value="evidence_emphasis">加强辅助证据</option>{previous.review && <option value="automatic">按评审自动调整</option>}</select></label></>}
      <button type="submit" disabled={busy}>{busy?"正在生成…":previous?"生成修订版":"生成评审展板"}</button>
      {missing.length>0 && <ul>{missing.map((m,i)=><li key={i}>{m.role} · {m.shot}</li>)}</ul>}
    </form>}
    {["Quality Review","Revision History","User Feedback"].includes(tab) && project && <>
      <div className="board-toolbar"><button disabled={busy} onClick={()=>run(refresh)}>刷新版本</button>
        {!!versions.length && <label>选择版本<select value={chosen ? versionKey(chosen) : ""} onChange={e=>setSelected(e.target.value)}>{versions.map(r=><option key={versionKey(r)} value={versionKey(r)}>{r.plan.title} · {r.series.slice(0,6)} · v{r.revision}</option>)}</select></label>}
      </div>
      {!chosen && <p className="muted">这个项目暂无展板版本。</p>}
    </>}
    {tab==="Quality Review" && chosen && identity && <>
      <p><strong>{chosen.review?.decision==="needs_revision"?"视觉需修订":ready?"视觉复评已完成，待用户验收":"视觉质量待验证"}</strong> · {chosen.technical_pass?"文件规格通过":"文件规格需修订"}</p>
      {!!chosen.feedback.length && <p>历史用户决定 · {labels[chosen.feedback.at(-1)?.user_acceptance || ""]}</p>}
      <p className="tiny">自动画面检查 {chosen.raster_qa?.status==="passed"?"通过":chosen.raster_qa?"需复查":"待核对"} · 检查实际页面、源图一致性、文字边界和有效 DPI</p>
      <p className="tiny">{chosen.plan.system.name} · 生成依据 {chosen.plan.reference_basis.map(r=>r.id).join("、")}</p>
      <div className="board-toolbar">
        <label>页 <select value={page} onChange={e=>setPage(Number(e.target.value))}>{chosen.checks.map(c=><option key={c.page}>{c.page}</option>)}</select></label>
        <button onClick={()=>setFullBoard(!fullBoard)}>{fullBoard?"显示预览":"载入全分辨率页面"}</button>
        <button onClick={()=>run(async()=>{await request("boardOpen",{...identity,name:"board.pdf"});})}>定位 PDF</button>
        <button onClick={()=>run(async()=>{await request("boardOpen",{...identity,name:"board-"+String(page).padStart(2,"0")+".png"});})}>定位全分辨率 PNG</button>
        <button onClick={()=>run(async()=>{await request("boardOpen",{...identity,name:"board-"+String(page).padStart(2,"0")+".svg"});})}>定位可编辑 SVG</button>
      </div>
      <p>{chosen.checks[page-1]?.millimeters.join(" × ")} mm · {chosen.checks[page-1]?.pixels.join(" × ")} px · 最低素材有效 DPI {chosen.checks[page-1]?.min_image_dpi}</p>
      <div className="board-review-images">
        <BoardImage payload={{...identity,name:(fullBoard?"board-":"preview-")+String(page).padStart(2,"0")+(fullBoard?".png":".jpg")}} alt={"展板第 "+page+" 页"} className="board-large-image"/>
        {compare && <BoardImage payload={{id:compare}} alt={compare+" 留出参考"} className="board-large-image"/>}
      </div>
      {!!chosen.plan.shot_review?.filter(x=>x.status==="missing").length && <p className="tiny">素材缺口 {chosen.plan.shot_review.filter(x=>x.status==="missing").map(x=>roles[x.role] || x.role).join("、")}</p>}
      {chosen.review && !reviewAgain ? <>
        <dl className="board-observations">{Object.entries(chosen.review.items).map(([k,v])=><div key={k}><dt>{criteria[k]} · {labels[v.status]}</dt><dd>{v.observation}</dd></div>)}</dl>
        {chosen.review.comparisons.map(r=><p key={r.id}>{r.id} · {r.observation}</p>)}
        <button onClick={()=>setReviewAgain(true)}>重新进行参考对照复评</button>
      </> : <form className="board-form" onSubmit={e=>{e.preventDefault();void run(async()=>{
        await request("boardReview",{...identity,viewed,review:{items:observations,reference_verdict:referenceVerdict,comparisons:[{id:compare,observation:comparison}]}});
        await refresh();setReviewAgain(false);setNotice("已记录视觉评审，绑定到当前版本。");
      });}}>
        <label>留出参考<select required value={compare} onChange={e=>setCompare(e.target.value)}><option value="">选择独立参考</option>{library?.references.filter(r=>r.split==="review_holdout").map(r=><option key={r.id} value={r.id}>{r.id} · {r.category}</option>)}</select></label>
        <label>整体对照结论<select value={referenceVerdict} onChange={e=>setReferenceVerdict(e.target.value)}><option value="unverified">尚未验证</option><option value="below_reference">低于参考水准</option><option value="comparable">画面表现可比，提交用户验收</option></select></label>
        <label>参考对照观察（指出页码、位置、差距及修改动作）<textarea required maxLength={1500} rows={2} value={comparison} onChange={e=>setComparison(e.target.value)}/></label>
        <div className="board-form-grid">{Object.entries(criteria).map(([key,label])=><fieldset key={key}><legend>{label}</legend>
          <select aria-label={label+"评审状态"} value={observations[key]?.status||"unverified"} onChange={e=>setObservations({...observations,[key]:{status:e.target.value,observation:observations[key]?.observation||""}})}>{["observed_pass","needs_revision","unverified","not_applicable"].map(s=><option key={s} value={s}>{labels[s]}</option>)}</select>
          <textarea aria-label={label+"观察"} required maxLength={1500} rows={2} value={observations[key]?.observation||""} onChange={e=>setObservations({...observations,[key]:{status:observations[key]?.status||"unverified",observation:e.target.value}})}/>
        </fieldset>)}</div>
        <label className="board-check"><input type="checkbox" checked={viewed} onChange={e=>setViewed(e.target.checked)}/>已查看该版本全部页面和留出参考</label>
        <button disabled={busy||!viewed}>保存视觉评审</button>
      </form>}
    </>}
    {tab==="Revision History" && chosen && <>
      <div className="board-version-list">{versions.filter(r=>r.series===chosen.series).map(r=><article key={versionKey(r)}>
        <h3>v{r.revision}</h3><p>{r.correction||"初版"} · {r.technical_pass?"规格通过":"规格需修订"}</p>
        {r.delta && <p className="tiny">主图实际占比 {Math.round(r.delta.previous_hero_fraction*100)}% → {Math.round(r.delta.current_hero_fraction*100)}% · 最低有效 DPI {r.delta.previous_min_dpi} → {r.delta.current_min_dpi}</p>}
        <button onClick={()=>{chooseVersion(r);setTab("Quality Review");}}>查看此版</button>
      </article>)}</div>
      {chosen.revision<3 && !versions.some(r=>r.series===chosen.series&&r.revision>chosen.revision) && <button onClick={()=>{
        setPrevious(chosen);setCorrection("");setAdjustment("standard");
        setSpec({...chosen.plan,assets:chosen.plan.assets.map(a=>({path:a.path,role:a.role,heading:a.heading,caption:a.caption})),custom_mm:chosen.plan.custom_mm||[420,594]});setTab("Board Generator");
      }}>从此版本修订</button>}
    </>}
    {tab==="User Feedback" && chosen && identity && <form className="board-form" onSubmit={e=>{e.preventDefault();void run(async()=>{
      await request("boardFeedback",{...identity,decision,message:feedback});await refresh();setFeedback("");setNotice("已记录当前版本的项目反馈和候选经验。");
    });}}>
      <p className="muted">反馈绑定当前版本及文件哈希。后续 Agent 会读取本项目的候选经验。</p>
      {chosen.feedback.map(f=><article key={f.id}><strong>{labels[f.user_acceptance]}</strong><p>{f.message}</p></article>)}
      <label>评审决定<select value={decision} onChange={e=>setDecision(e.target.value)}><option value="revise">要求修改</option><option value="reject">否定此版</option><option value="accept" disabled={!ready}>确认视觉验收</option></select></label>
      {!ready && <p className="muted">完成当前版本的参考对照复评后，可记录视觉验收。</p>}
      <label>反馈原文<textarea required maxLength={4000} rows={3} value={feedback} onChange={e=>setFeedback(e.target.value)}/></label>
      <button disabled={busy || (decision==="accept" && !ready)}>记录此版本反馈</button>
    </form>}
  </section>;
}
