import React from "react";
import { questionChoices, questionFields, applyQuestionField } from "./questions";

export function QuestionAnswer({question,value,number,onChange}:{question:string;value:string;number:number;onChange:(value:string)=>void}) {
  const choices=questionChoices(question),fields=questionFields(question);
  const lines=value.split(/\r?\n/).map(line=>line.trim());
  return <>
    {!!choices.length&&<div className="question-choices" role="group" aria-label={`问题 ${number} 的选项`}>
      {choices.map(choice=><button type="button" key={choice.id} aria-label={`${choice.id} ${choice.label}`} aria-pressed={value.trim()===choice.value} onClick={()=>onChange(choice.value)}><span>{choice.id}</span>{choice.label}</button>)}
      <p className="tiny">选项来自本轮 Agent 问题；选择后可修改或补充，不会自动发送。</p>
    </div>}
    {!!fields.length&&<div className="question-confirmations">
      <p className="tiny">请按实际情况逐项选择；这些是回答选项，工作台尚未替你检测或确认状态。</p>
      {fields.map(field=><fieldset key={field.id}><legend>{field.label}</legend><div className="question-choices">
        {field.choices.map(choice=><button type="button" key={choice.id} aria-label={`${field.label}：${choice.label}`} aria-pressed={lines.includes(choice.value)} onClick={()=>onChange(applyQuestionField(value,field,choice))}><span>{choice.id}</span>{choice.label}</button>)}
      </div></fieldset>)}
    </div>}
    <textarea className="question-answer" aria-label={`问题 ${number} 的回答`} placeholder={choices.length||fields.length?"选择上方选项，或直接填写、补充你的回答":"填写你的回答"} rows={fields.length?5:3} value={value} onChange={event=>onChange(event.target.value)}/>
  </>;
}
