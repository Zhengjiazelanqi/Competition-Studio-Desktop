export type ReceiptStore = {getItem(key:string):string|null;setItem(key:string,value:string):void};
type Pending={requestId:string;unknown:boolean};
type JobProof={id?:string;run?:string;clientRequestId?:string;status?:string;endedAt?:string|null;reconciledAt?:string};
const KEY="studio.pendingStartReceipts.v1";
export function createStartGate(store:ReceiptStore,changed:()=>void,id:()=>string) {
  let records:Record<string,Pending>={};
  try {const raw=store.getItem(KEY);if(raw)records=JSON.parse(raw);} catch {throw new Error("Cannot read pending start receipts");}
  if(!records || typeof records!=="object" || Array.isArray(records) ||
     Object.values(records).some(r=>!r || typeof r.requestId!=="string" || typeof r.unknown!=="boolean"))throw new Error("Invalid pending start receipts");
  function persist(){store.setItem(KEY,JSON.stringify(records));changed();}
  function remove(project:string){delete records[project];persist();}
  function jobs(snapshot:unknown):JobProof[]{return snapshot && typeof snapshot==="object" && Array.isArray((snapshot as any).jobs)?(snapshot as any).jobs:[];}
  return {
    blocked:(project:string)=>Object.hasOwn(records,project),
    reconcile(snapshot:unknown){
      for(const [project,record] of Object.entries(records)){
        if(!record.unknown)continue;
        const proof=jobs(snapshot).find(j=>j.run===project&&j.clientRequestId===record.requestId);
        if(proof && ((["reconciled","interrupted"].includes(proof.status||"")&&!!proof.reconciledAt) ||
           (["finished","failed"].includes(proof.status||"")&&!!proof.endedAt)))remove(project);
      }
    },
    async start(payload:Record<string,unknown>,send:(op:string,p?:unknown)=>Promise<any>){
      const project=payload.project;
      if(typeof project!=="string"||!project)throw new Error("Missing requested project");
      if(Object.hasOwn(records,project))throw new Error("请求结果未确认，请先核对原请求的运行记录，勿重复发送。");
      const requestId=id();
      records[project]={requestId,unknown:true};
      try{persist();}catch(error){delete records[project];throw error;}
      let receipt:any;
      try{receipt=await send("start",{...payload,clientRequestId:requestId});}
      catch(error){changed();throw error;}
      if(receipt?.startRejectedBeforeDispatch===true&&receipt.clientRequestId===requestId){
        remove(project);throw new Error(String(receipt.error||"Start rejected before dispatch"));
      }
      if(typeof receipt?.job!=="string")throw new Error("请求结果未确认：缺少任务回执。请核对运行记录。");
      const snapshot=await send("snapshot");
      const matches=jobs(snapshot).filter(j=>j.id===receipt.job);
      if(matches.length!==1||matches[0].run!==project||matches[0].clientRequestId!==requestId)
        throw new Error("请求结果未确认：任务回执与请求项目不一致。请核对运行记录。");
      remove(project);
      return receipt;
    }
  };
}
