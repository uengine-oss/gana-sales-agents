// 원본 엑셀을 셀 형식 정보와 함께 JSON으로 덤프한다 (분석용). 사용법: node dump-raw.mjs <xlsx> <out.json>
import ExcelJS from 'exceljs';
import fs from 'node:fs';
const [,, src, out] = process.argv;
const wb = new ExcelJS.Workbook();
await wb.xlsx.readFile(src);
const res = {};
wb.eachSheet((ws) => {
  const rows = [];
  ws.eachRow({ includeEmpty: true }, (row, n) => {
    const cells = [];
    for (let c = 1; c <= ws.columnCount; c++) {
      const cell = row.getCell(c);
      let v = cell.value;
      if (v && typeof v === 'object' && !(v instanceof Date)) v = v.result ?? v.text ?? JSON.stringify(v);
      cells.push({ v: v instanceof Date ? { date: v.toISOString() } : v, fmt: cell.numFmt || '' });
    }
    rows.push({ n, cells });
  });
  res[ws.name] = rows;
});
fs.writeFileSync(out, JSON.stringify(res));
console.log(Object.entries(res).map(([k, v]) => k + ':' + v.length).join(' '));
