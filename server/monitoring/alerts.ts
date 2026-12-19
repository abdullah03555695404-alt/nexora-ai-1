const recent = new Map<string, number>();
const DEDUPE_MS = 5 * 60_000;

/** Send a minimal operational alert. Never include request bodies, tokens, or provider secrets. */
export async function notifyOpsAlert(event: string, detail: string): Promise<void> {
  const safeEvent = event.replace(/[^a-z0-9_.-]/gi, '_').slice(0, 80);
  const safeDetail = detail.replace(/[\r\n\t]+/g, ' ').replace(/Bearer\s+[^\s,;]+/gi, 'Bearer [REDACTED]').replace(/(access_token|refresh_token|page_access_token|api[_-]?key|secret|password)\s*[:=]\s*[^\s&,;]+/gi, '$1=[REDACTED]').slice(0, 240);
  const now = Date.now();
  const last = recent.get(safeEvent) || 0;
  if (now - last < DEDUPE_MS) return;
  recent.set(safeEvent, now);
  if (recent.size > 200) {
    for (const [key, at] of recent) if (now - at > DEDUPE_MS) recent.delete(key);
  }
  const raw = (process.env.NEXORA_ALERT_WEBHOOK_URL || '').trim();
  if (!raw) return;
  let url: URL;
  try {
    url = new URL(raw);
    if (url.protocol !== 'https:' || url.username || url.password) return;
  } catch {
    process.stderr.write('[alerts] invalid webhook URL; alert delivery disabled\\n');
    return;
  }
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: '[NEXORA AI] ' + safeEvent + ': ' + safeDetail }),
      signal: AbortSignal.timeout(5000)
    });
    if (!response.ok) process.stderr.write('[alerts] webhook delivery failed with HTTP ' + response.status + '\\n');
  } catch {
    process.stderr.write('[alerts] webhook delivery failed\\n');
  }
}
