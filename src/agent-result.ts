export function agentResult(text: string): {message: string; questions: string[]; outputs: string[]} | null {
  const source=text.trim().replace(/^```(?:json)?\s*\n([\s\S]*?)\n```$/i,"$1");
  try {
    const value=JSON.parse(source);
    if (!value || typeof value!=="object" || typeof value.message!=="string" || !value.message.trim()) return null;
    return {message:value.message,questions:Array.isArray(value.questions) ? value.questions.filter((v:unknown)=>typeof v==="string") : [],outputs:Array.isArray(value.outputs) ? value.outputs.filter((v:unknown)=>typeof v==="string") : []};
  } catch {
    // Activity tails can end inside a long file list; retain the complete message if present.
    if (!source.startsWith("{")) return null;
    const match=source.match(/"message"\s*:\s*("(?:[^"\\]|\\.)*")/);
    if (!match) return null;
    try {const message=JSON.parse(match[1]);return message.trim() ? {message,questions:[],outputs:[]} : null;} catch {return null;}
  }
}
