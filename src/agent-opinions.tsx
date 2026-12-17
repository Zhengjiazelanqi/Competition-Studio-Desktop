import {useEffect,useRef} from "react";
import {MessageSquare, X} from "lucide-react";
import {request} from "./request";
import type {Detail,LiveSteering} from "./contracts";
import {QuoteCards,useConversationReferences} from "./conversation-references";
import {withConversationQuotes} from "./conversation-quotes";

import {useTaskDraft} from "./task-drafts";
import type {Language} from "./language";

export function AgentOpinions({detail,busy,act,steering,jobId,language}: {language?:Language;detail:Detail;busy:boolean;act:(fn:()=>Promise<unknown>,success?:string)=>Promise<unknown>;steering?:LiveSteering;jobId?:string}) {
  const en=language==="en";
  const {draft,patch}=useTaskDraft(detail.id);
  const text=draft.opinion;
  const setText=(opinion:string)=>patch({opinion});
  const title=en?"Feedback for Agent":"给 Agent 的意见";
  const references=useConversationReferences();
  const input=useRef<HTMLTextAreaElement>(null);
  const referenceKey=references.quotes.map(quote=>quote.id).join("|");
  useEffect(()=>{if(references.quotes.length){input.current?.focus({preventScroll:true});input.current?.scrollIntoView({block:"nearest"});}},[referenceKey]);
  const submission=withConversationQuotes(text,references.quotes);
  const hasInput=!!text.trim() || references.quotes.length>0;
  const tooLong=submission.length>10000;
  const liveSending=useRef(false);
  const sendLive=async()=>{
    if(liveSending.current || busy || !steering?.available || !jobId || !hasInput || tooLong)return;
    liveSending.current=true;
    try {await act(async()=>{await request("steer",{project:detail.id,job:jobId,threadId:steering.threadId,expectedTurnId:steering.turnId,text:submission});setText("");references.clear();},"意见已进入本轮实时通道，等待执行器确认；请查看下面的接收状态，勿重复发送。");}
    finally {liveSending.current=false;}
  };
  const records=detail.notes.filter(n=>n.kind==="agent_opinion");
  const pending=records.filter(n=>n.status==="pending");
  return <section className="agent-opinions" aria-label={title}>
    <div className="section-heading"><h2><MessageSquare size={17}/>{title}</h2><span className="tiny">{pending.length} {en?"pending":"条待提交"}</span></div>
    <p className="tiny">{en?"Live feedback goes to the current turn. It cannot reverse a tool action or grant approval.":"实时意见发送到正在执行的同一轮，不创建新任务。Agent 会在后续处理时接收意见；已经发出的工具动作不会撤销，意见也不代表自动审批。"}</p>
    <p className="tiny" role="status">{steering?.reason || (en?"Live feedback has not been confirmed for this turn.":"本轮实时通道尚未确认；新启动的任务支持实时意见，旧任务不能临时接管。")}</p>
    <p className="tiny">{en?"Select and quote text above to include it with your feedback.":"可选中前面的 Agent 正文或项目对话，点击“引用选中文字”，再补充你的意见。"}</p>
    <QuoteCards busy={busy}/>
    <textarea ref={input} aria-label={en?"Feedback for Agent":"补充给 Agent 的意见"} value={text} maxLength={10000} rows={3} disabled={busy || detail.kind!=="run"}
      onChange={event=>setText(event.target.value)} placeholder={en?"Keep the approved dimensions and simplify cleaning.":"例如：优先优化拆洗方式，保留已确认的外形尺寸。"}/>
    <div className="progress-summary-footer"><span className="tiny">{submission.length} / 10000 {en?"including quotes":"字（含引用）"} · {en?(tooLong?"Shorten your message or quotes":hasInput?"Unsent":"Write feedback"):tooLong ? "超出长度，请精简正文或引用" : hasInput ? "尚未发送" : "请输入要补充的意见"}</span><div className="button-row">
      <button className="primary" disabled={busy || !hasInput || tooLong || !jobId || !steering?.available} onClick={sendLive}>{en?"Send to current turn":"立即发送给本轮 Agent"}</button>
      <button disabled={busy || !hasInput || tooLong || detail.kind!=="run"} onClick={()=>act(async()=>{await request("opinion",{project:detail.id,action:"save",text:submission});setText("");references.clear();},"意见仅保存为下一轮输入，未发送给本轮 Agent。")}>{en?"Save for next turn":"保存意见，下一轮附带"}</button></div></div>
    {!!steering?.requests.length && <div aria-label={en?"Live feedback history":"本轮实时意见记录"} className="live-opinion-records">{steering.requests.map(note=><article key={note.id}>
      <strong>{((en?{pending:"Pending",sending:"Sending",accepted:"Delivered to Agent",rejected:"Rejected",unknown:"Unconfirmed"}:{pending:"等待通道确认",sending:"已发送，等待确认",accepted:"已交给本轮 Agent",rejected:"本轮未接收",unknown:"是否接收尚未确认"}) as Record<string,string>)[note.status] || (en?"Unknown":"接收状态未知")}</strong>
      <p>{note.text}</p><small>{note.message}</small>
    </article>)}</div>}
    {!!pending.length && <ul className="opinion-list">{pending.map(note=><li key={note.id}><div><strong>{en?"Pending":"待提交"}</strong><p>{note.text}</p></div><button aria-label={`${en?"Withdraw":"撤回意见"} ${note.id}`} disabled={busy} onClick={()=>act(()=>request("opinion",{project:detail.id,action:"withdraw",id:note.id}),"意见已撤回，不会在下一轮附带。")}><X size={14}/>{en?"Withdraw":"撤回"}</button></li>)}</ul>}
    {records.some(n=>n.status!=="pending") && <details><summary>{en?"Submission and withdrawal history":"意见提交与撤回记录"}</summary>{records.filter(n=>n.status!=="pending").map(note=><div className="opinion-history" key={note.id}><strong>{en?(note.status==="submitted"?"Submitted · Read status unknown":"Withdrawn"):note.status==="submitted" ? "已提交本轮 · 不代表 Agent 已读取" : "已撤回"}</strong><p>{note.text}</p>{note.job && <small>{en?"Task ":"任务编号："}{note.job}</small>}</div>)}</details>}
  </section>;
}
