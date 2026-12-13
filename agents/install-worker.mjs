// 워커 설치: node agents/install-worker.mjs [대상 폴더] [--no-start]
// 워커 코드를 개발 폴더 밖에 복사하고, 로그인하면 자동으로 켜져 죽으면 다시 켜지는 launchd 에이전트로 등록한다.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = process.argv.slice(2).filter((a) => !a.startsWith('--'))[0];
const target = path.resolve(arg || '/Users/Shared/sales-agents/gana-sales-worker');
const noStart = process.argv.includes('--no-start');
const LABEL = 'org.uengine.gana-sales-worker';
if (target === root || target.startsWith(root + path.sep)) { console.error('워커 폴더는 개발 폴더 밖이어야 함'); process.exit(1); }
fs.mkdirSync(path.join(target, 'logs'), { recursive: true });
for (const f of ['worker.mjs', 'lib.mjs', 'tts.mjs']) fs.copyFileSync(path.join(root, 'agents/worker', f), path.join(target, f));
const cfgPath = path.join(target, 'config.json');
if (!fs.existsSync(cfgPath)) fs.copyFileSync(path.join(root, 'agents/worker/config.json'), cfgPath); // 이미 있으면 사용자가 고친 설정을 보존
const plist = path.join(os.homedir(), 'Library/LaunchAgents', LABEL + '.plist');
fs.mkdirSync(path.dirname(plist), { recursive: true });
const x = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
fs.writeFileSync(plist, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key><array>
    <string>/usr/bin/caffeinate</string><string>-is</string>
    <string>${x(process.execPath)}</string><string>${x(path.join(target, 'worker.mjs'))}</string>
  </array>
  <key>WorkingDirectory</key><string>${x(target)}</string>
  <key>EnvironmentVariables</key><dict>
    <key>PATH</key><string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
    <key>HOME</key><string>${x(os.homedir())}</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>15</integer>
  <key>StandardOutPath</key><string>${x(path.join(target, 'logs/worker.log'))}</string>
  <key>StandardErrorPath</key><string>${x(path.join(target, 'logs/worker.log'))}</string>
</dict></plist>
`);
console.log('설치:', target, '\nlaunchd:', plist);
if (!noStart) {
  const uid = String(process.getuid());
  const loaded = () => { try { execFileSync('launchctl', ['print', `gui/${uid}/${LABEL}`], { stdio: 'ignore' }); return true; } catch { return false; } };
  const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  if (loaded()) { try { execFileSync('launchctl', ['bootout', `gui/${uid}/${LABEL}`], { stdio: 'ignore' }); } catch { /* 무시 */ } for (let i = 0; i < 20 && loaded(); i++) sleepSync(500); }
  for (let i = 0; ; i++) { try { execFileSync('launchctl', ['bootstrap', `gui/${uid}`, plist], { stdio: 'pipe' }); break; } catch (e) { if (i >= 5) throw e; sleepSync(1000); } }
  execFileSync('launchctl', ['kickstart', '-k', `gui/${uid}/${LABEL}`], { stdio: 'inherit' });
  console.log('워커를 켰습니다. 로그:', path.join(target, 'logs/worker.log'));
}
