// CSV 파싱과 {{열이름}} 치환. DOM 의존 없음.

/** RFC 4180 수준의 CSV 파서 (따옴표, 따옴표 안 쉼표/줄바꿈, "" 이스케이프). 첫 줄은 머리글. */
export function parseCsv(text) {
  text = text.replace(/^﻿/, "");
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.length > 1 || row[0] !== "") rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== "" || row.length) { row.push(field); rows.push(row); }
  if (!rows.length) return { headers: [], records: [] };
  const headers = rows[0].map((h) => h.trim());
  const records = rows.slice(1).map((r) => Object.fromEntries(headers.map((h, i) => [h, r[i] ?? ""])));
  return { headers, records };
}

/** "{{이름}}" 을 row 값으로 바꾼다. 없는 열은 그대로 둔다. row 가 없으면 원문 그대로. */
export function fillTemplate(text, row) {
  if (!row || typeof text !== "string") return text;
  return text.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (m, key) => (key in row ? String(row[key]) : m));
}

/** 템플릿 안에서 쓰인 {{열이름}} 목록 */
export function placeholders(text) {
  if (typeof text !== "string") return [];
  return [...text.matchAll(/\{\{\s*([^}]+?)\s*\}\}/g)].map((m) => m[1]);
}
