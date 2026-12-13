import fs from 'node:fs';
const cfg = JSON.parse(fs.readFileSync(new URL('../local.config.json', import.meta.url), 'utf8'));
export async function call(body, key = cfg.agentKey) {
  const res = await fetch(cfg.apiUrl, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ key, ...body }) });
  const j = await res.json();
  if (!j.ok) throw new Error(`${body.action} ${body.tab || ''}: ${j.code} ${j.error}`);
  return j.data;
}
