// data/clean/*.json 을 시트에 올린다(탭 전체 교체). 이미 데이터가 있으면 --force 없이는 중단.
import fs from 'node:fs';
import { call } from './api.mjs';
const order = ['고객', '담당자', '제품가격', '계약', '유지보수', '청구', '영업기회', 'CS이력'];
const force = process.argv.includes('--force');
if (!force) for (const tab of order) {
  const cur = await call({ action: 'list', tab, limit: 1 });
  if (cur.length) { console.error(`${tab} 탭에 이미 데이터가 있음. 덮어쓰려면 --force`); process.exit(1); }
}
for (const tab of order) {
  const rows = JSON.parse(fs.readFileSync(`data/clean/${tab}.json`, 'utf8'));
  const r = await call({ action: 'replaceAll', agent: 'migration', tab, rows });
  console.log(tab.padEnd(8), r.count, '행 업로드');
}
