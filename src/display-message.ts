// Translate at the display boundary; execution records remain unchanged.
export function displayMessage(text: string, error = false): string {
  if (/usageLimitExceeded|usage[_ ]limit|hit your usage limit|insufficient_quota|quota exceeded/i.test(text)) {
    return '当前账户的使用额度已达上限。请在账户设置中查看用量，等待额度恢复或补充额度后，再继续任务。';
  }
  if (/rate[_ ]limit|too many requests|HTTP\s*429/i.test(text)) {
    return '请求过于频繁，已触发服务限流。请稍后再试。';
  }
  if (/unauthorized|authentication failed|invalid[_ ]api[_ ]key|token expired|HTTP\s*401/i.test(text)) {
    return '身份验证失败或登录已失效。请检查账户登录状态及服务凭据后重试。';
  }
  if (/permission denied|access denied|forbidden|HTTP\s*403/i.test(text)) {
    return '当前操作被拒绝。请检查账户及文件访问权限后重试。';
  }
  if (/timed?\s*out|timeout/i.test(text)) return '请求超时，尚未确认操作结果。请先核对任务状态，再决定是否重试。';
  if (/network|\b(econn\w+|enotfound|eai_again)\b|socket hang up|failed to fetch|fetch failed|error sending request|transport error|stream.{0,25}(disconnect|closed|reset)|connection.{0,25}(refused|reset|closed|failed|lost)/i.test(text)) {
    return '连接服务失败或连接已中断。请检查网络和服务状态，并重新核对任务状态。';
  }
  const technicalError = error || /codexErrorInfo|["']error["']\s*:/.test(text);
  if (technicalError) {
    const clean = text.replace(/^(?:Error:\s*|Error invoking remote method '[^']+':\s*)+/g, '').trim();
    if (!/[\u3400-\u9fff]/.test(clean) || /codexErrorInfo|["']error["']\s*:/.test(clean)) {
      return '操作失败，暂时无法识别具体原因。请重新核对任务状态；详细记录已保留在原始日志中。';
    }
    return clean;
  }
  return text;
}
