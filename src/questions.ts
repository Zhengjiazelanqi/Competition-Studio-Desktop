export type QuestionChoice = { id: string; label: string; value: string };
export type QuestionField = { id: string; label: string; choices: QuestionChoice[] };

/** Display only options explicitly present in the actual Agent question. */
export function questionChoices(question: string): QuestionChoice[] {
  const unique = (choices: QuestionChoice[]) => [...new Map(choices.map(choice => [choice.id, choice])).values()].slice(0, 12);
  const lines = unique([...question.matchAll(/^\s*([A-Z](?:\d{1,2})?)\s*[.、:：)）]\s*(\S[^\r\n]*)$/gm)]
    .map(match => ({id: match[1], label: match[2].trim(), value: `${match[1]}. ${match[2].trim()}`})));
  if (lines.length >= 2) return lines;
  const named = unique([...question.matchAll(/\b([A-Z]\d{1,2})\s*[「“]([^」”\r\n]{1,100})[」”]/g)]
    .map(match => ({id: match[1], label: match[2], value: `${match[1]}「${match[2]}」`})));
  return named.length >= 2 ? named : [];
}

/** Known binary/status predicates become unanswered controls, never detected facts. */
export function questionFields(question: string): QuestionField[] {
  if(questionChoices(question).length || !/(?:Rhino|犀牛)/i.test(question))return [];
  const fields: QuestionField[]=[];
  if(/(?:Rhino|犀牛)\s*(?:当前|现在)?\s*是否\s*(?:已经|已|正在)?\s*打开(?:[，,。；;？?\s]|$)|是否\s*(?:已经|已)?\s*打开\s*(?:Rhino|犀牛)/i.test(question))fields.push({id:'rhino-open',label:'Rhino 是否已打开',choices:[
    {id:'A',label:'已打开',value:'Rhino 已打开。'},
    {id:'B',label:'尚未打开',value:'Rhino 尚未打开。'},
    {id:'C',label:'不确定',value:'不确定 Rhino 当前是否已打开。'},
  ]});
  if(/(?:是否|有没有|确认)[^。！？?；\n]{0,45}(?:运行|启动)[^。！？?；\n]{0,15}mcpstart|mcpstart[^。！？?；\n]{0,20}(?:是否|有没有)[^。！？?；\n]{0,12}(?:运行|启动)/i.test(question))fields.push({id:'rhino-mcp',label:'mcpstart 是否已运行',choices:[
    {id:'A',label:'已运行 mcpstart',value:'已在 Rhino 命令行运行 mcpstart。'},
    {id:'B',label:'尚未运行',value:'尚未在 Rhino 命令行运行 mcpstart。'},
    {id:'C',label:'不确定',value:'不确定 mcpstart 是否已运行。'},
  ]});
  if(/(?:窗口|前台|展示|查看)/.test(question)&&/(?:还是|或者|或选择)[^。！？?；\n]{0,12}后台|后台[^。！？?；\n]{0,12}(?:还是|或者)[^。！？?；\n]{0,30}(?:窗口|前台)|选择[^。！？?；\n]{0,40}(?:窗口|前台)[^。！？?；\n]{0,40}后台/.test(question))fields.push({id:'rhino-display',label:'Rhino 显示方式',choices:[
    {id:'A',label:'在窗口中查看',value:'需要在 Rhino 窗口中查看模型和操作过程。'},
    {id:'B',label:'后台处理',value:'选择后台处理，不需要展示 Rhino 窗口。'},
  ]});
  return fields;
}

export function applyQuestionField(answer:string,field:QuestionField,choice:QuestionChoice):string {
  const lines=answer.split(/\r?\n/).filter(line=>!field.choices.some(option=>option.value===line.trim()));
  return [...lines.filter(line=>line.trim()),choice.value].join('\n');
}
