// 운영 중인 시트에 새 탭 · 열을 추가한다(Apps Script admin.upgrade). 여러 번 실행해도 안전하다.
import { call } from './api.mjs';
console.log(await call({ action: 'ping' }));
console.log(await call({ action: 'admin.upgrade', agent: 'migration' }));
