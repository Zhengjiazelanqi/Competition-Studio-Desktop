import {useState} from 'react';
import type {Project} from './contracts';
import {request} from './request';

type Plan={root:string;competition:string;totalBytes:number;files:{path:string;bytes:number;sha256:string;source:boolean;suggestedFinal:boolean}[]};
export function ProjectArchive({project,onDone,english=false}:{project:Project;onDone:()=>Promise<unknown>;english?:boolean}){
 const [plan,setPlan]=useState<Plan|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[competition,setCompetition]=useState(''),[work,setWork]=useState(''),[finals,setFinals]=useState<string[]>([]),[submitted,setSubmitted]=useState(false);
 const text=(zh:string,en:string)=>english?en:zh;
 async function preview(){setBusy(true);setError('');try{const p:Plan=await request('archivePreview',{project:project.id});setPlan(p);setCompetition(p.competition);setFinals(p.files.filter(f=>f.suggestedFinal).map(f=>f.path));}catch(e){setError(String(e));}finally{setBusy(false);}}
 async function archive(){if(!plan)return;setBusy(true);setError('');try{const result=await request('archiveProject',{project:project.id,competition,work,submitted,finalFiles:finals,manifest:Object.fromEntries(plan.files.map(f=>[f.path,f.sha256]))});if(result.archived){setPlan(null);await onDone();}}catch(e){setError(String(e));}finally{setBusy(false);}}
 return <section className="project-archive">
 <button disabled={busy} onClick={preview}>{busy?text('正在处理…','Working…'):text('已提交，整理归档','Submitted · organize archive')}</button>
 {plan&&<form className="archive-editor" onSubmit={e=>{e.preventDefault();archive();}}>
 <h3>{text('整理最终归档','Organize final archive')}</h3>
 <p>{text('完整项目将移至“项目记录/原始项目”，保留内部结构；选中的最终文件与可识别源文件另行整理副本。项目文件夹之外的素材不会移动。','The complete project moves into project records with its internal structure preserved. Selected final files and recognized source files get organized copies. External files stay in place.')}</p>
 <label>{text('比赛名称','Competition name')}<input required value={competition} disabled={busy} onChange={e=>setCompetition(e.target.value)}/></label>
 <label>{text('作品名称','Work title')}<input required value={work} disabled={busy} onChange={e=>setWork(e.target.value)}/></label>
 <p className="path">{text('归档位置：','Destination: ')}{plan.root}\{new Date().getFullYear()}-{competition||'比赛名称'}-{work||'作品名称'}</p>
 <fieldset disabled={busy}><legend>{text('选择实际提交的最终文件（至少一项）','Select submitted final files (at least one)')}</legend>
 <div className="archive-files">{plan.files.map(f=><label key={f.path}><input type="checkbox" checked={finals.includes(f.path)} onChange={e=>setFinals(current=>e.target.checked?[...current,f.path]:current.filter(p=>p!==f.path))}/><span className="path">{f.path}</span><small>{Math.ceil(f.bytes/1024)} KB</small></label>)}</div></fieldset>
 <p>{text('原始项目文件数：','Original files: ')}{plan.files.length} · {Math.ceil(plan.totalBytes/1048576)} MB</p>
 <label><input type="checkbox" checked={submitted} disabled={busy} onChange={e=>setSubmitted(e.target.checked)}/>{text('我已完成比赛提交，确认将项目文件夹移至上述归档目录','I have submitted the entry and confirm moving the project folder to this archive')}</label>
 <div className="modal-actions"><button type="button" disabled={busy} onClick={()=>setPlan(null)}>{text('取消','Cancel')}</button><button type="submit" disabled={busy||!submitted||!finals.length||!work.trim()||!competition.trim()}>{busy?text('正在整理并校验…','Organizing and verifying…'):text('确认整理并移动','Confirm archive and move')}</button></div>
 </form>}
 {error&&<p role="alert" className="connection-error-text">{error}</p>}
 </section>;
}
