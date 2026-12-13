// 에이전트 작업 폴더 설치: node agents/install-workspace.mjs <대상 폴더>
// agents/workspace/ 의 프롬프트 · 도구를 복사하고, 시트 스키마를 만들고, 에이전트 키만 .sheet-config.json 에 넣는다.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const target = path.resolve(process.argv[2] || '');
if (!process.argv[2]) { console.error('사용법: node agents/install-workspace.mjs <대상 폴더>'); process.exit(1); }
if (target === root || target.startsWith(root + path.sep)) { console.error('작업 폴더는 개발 폴더 밖이어야 함'); process.exit(1); }
const copy = (from, to) => { fs.mkdirSync(to, { recursive: true }); for (const e of fs.readdirSync(from, { withFileTypes: true })) { const a = path.join(from, e.name), b = path.join(to, e.name); e.isDirectory() ? copy(a, b) : fs.copyFileSync(a, b); } };
copy(path.join(root, 'agents/workspace'), target);
const src = fs.readFileSync(path.join(root, 'apps-script/Schema.gs'), 'utf8');
const { TABS, AGENT_WRITE } = vm.runInNewContext(src + '\n;({ TABS, AGENT_WRITE })');
fs.writeFileSync(path.join(target, 'tools/schema.json'), JSON.stringify({ TABS, AGENT_WRITE }, null, 1));
const local = JSON.parse(fs.readFileSync(path.join(root, 'local.config.json'), 'utf8'));
fs.writeFileSync(path.join(target, '.sheet-config.json'), JSON.stringify({ apiUrl: local.apiUrl, agentKey: local.agentKey }, null, 2), { mode: 0o600 });
if (fs.existsSync(path.join(target, 'package.json'))) {
  execFileSync('npm', ['install', '--omit=dev', '--no-audit', '--no-fund', '--silent'], { cwd: target, stdio: 'inherit' });
}
console.log('설치 완료:', target);
