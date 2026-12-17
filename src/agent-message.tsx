import type {Language} from "./language";
import {agentResult} from "./agent-result";
import {displayMessage} from "./display-message";

export function AgentMessage({text,source,invocation,error = false,language}: {language?:Language;text:string;source?:string;invocation?:string;error?:boolean}) {
  const en=language==="en";
  const citation={"data-cite-source":source,"data-cite-invocation":invocation,"data-cite-role":"Agent"};
  const result=agentResult(text);
  const translated = displayMessage(result?.message || text, error);
  if (translated !== (result?.message || text)) return <p {...citation}>{translated}</p>;
  if (!result) return <p {...citation}>{text}</p>;
  return <div className="agent-readable-result">
    <p {...citation}>{displayMessage(result.message)}</p>
    {!!result.questions.length && <div><strong>{en?"Open questions":"待确认事项"}</strong><ul>{result.questions.map((question,index)=><li key={index}>{question}</li>)}</ul></div>}
    {!!result.outputs.length && <details className="agent-result-files"><summary>{en?`Related files (${result.outputs.length})`:`相关文件（${result.outputs.length}）`}</summary><ul>{result.outputs.map((file,index)=><li key={index} title={file}>{file.replaceAll("\\","/").split("/").pop() || file}</li>)}</ul></details>}
    <details className="agent-result-raw"><summary>{en?"Raw record":"查看原始记录"}</summary><pre>{text}</pre></details>
  </div>;
}
