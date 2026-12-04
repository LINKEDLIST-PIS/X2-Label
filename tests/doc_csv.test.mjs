import test from "node:test";
import assert from "node:assert/strict";
import { parseCsv, fillTemplate, placeholders } from "../js/csv.js";
import {
  newDoc, makeObject, sanitizeForStorage, validateDoc, parseUG1, ug1Objects, floydSteinberg, thresholdMask, rgbaToGray, labelDots,
  alignDelta, ALIGN_MARGIN, clampMove, growLimit,
} from "../js/doc.js";

test("가장자리에 막히게: 이동량을 라벨 안으로 줄임, 라벨보다 크면 0 에 맞춤", () => {
  const label = { width: 320, height: 240 };
  const box = { x: 10, y: 20, w: 100, h: 50 };
  assert.deepEqual(clampMove(box, -50, -50, label), { dx: -10, dy: -20 });
  assert.deepEqual(clampMove(box, 500, 500, label), { dx: 210, dy: 170 });
  assert.deepEqual(clampMove(box, 5, 6, label), { dx: 5, dy: 6 });
  const big = { x: 30, y: 0, w: 400, h: 50 };
  assert.deepEqual(clampMove(big, 10, 0, label), { dx: -30, dy: 0 });
  assert.deepEqual(growLimit(box, label), { dx: 210, dy: 170 });
  assert.deepEqual(growLimit(big, label), { dx: 0, dy: 190 });
});

test("정렬: 실제 그려진 영역 기준, 가장자리는 여백 적용, 가운데는 여백 무시", () => {
  const label = { width: 320, height: 240 };
  const box = { x: 50, y: 30, w: 100, h: 40 };
  const at = (kind, m = 0) => { const d = alignDelta(box, label, kind, m); return { x: box.x + d.dx, y: box.y + d.dy }; };
  assert.deepEqual(at("left"), { x: 0, y: 30 });
  assert.deepEqual(at("left", ALIGN_MARGIN), { x: 16, y: 30 });
  assert.deepEqual(at("right", ALIGN_MARGIN), { x: 320 - 16 - 100, y: 30 });
  assert.deepEqual(at("hcenter", ALIGN_MARGIN), { x: 110, y: 30 });
  assert.deepEqual(at("top", ALIGN_MARGIN), { x: 50, y: 16 });
  assert.deepEqual(at("bottom"), { x: 50, y: 200 });
  assert.deepEqual(at("vcenter"), { x: 50, y: 100 });
  assert.throws(() => alignDelta(box, label, "diagonal"));
});

test("CSV: 따옴표, 따옴표 안 쉼표/줄바꿈, \"\" 이스케이프, BOM, CRLF", () => {
  const text = "﻿이름,코드,메모\r\n사과,A01,\"빨강, 작음\"\r\n\"배\",B02,\"두 줄\n메모\"\r\n\"따옴표 \"\"표시\"\"\",C03,\r\n";
  const { headers, records } = parseCsv(text);
  assert.deepEqual(headers, ["이름", "코드", "메모"]);
  assert.equal(records.length, 3);
  assert.equal(records[0].메모, "빨강, 작음");
  assert.equal(records[1].메모, "두 줄\n메모");
  assert.equal(records[2].이름, '따옴표 "표시"');
  assert.equal(records[2].메모, "");
});

test("템플릿 치환: {{열}}, 공백 허용, 없는 열은 그대로", () => {
  const row = { 이름: "사과", 코드: "A01" };
  assert.equal(fillTemplate("{{ 이름 }}-{{코드}}-{{없음}}", row), "사과-A01-{{없음}}");
  assert.equal(fillTemplate("{{이름}}", null), "{{이름}}");
  assert.deepEqual(placeholders("{{a}} x {{ b }}"), ["a", "b"]);
});

test("저장할 때 민감 객체(PIN)의 값은 비운다", () => {
  const doc = newDoc(40, 30);
  doc.objects = ug1Objects("UG1:AABBCC112233:918273", doc);
  doc.objects.push(makeObject("text", doc));
  const saved = JSON.stringify(sanitizeForStorage(doc));
  assert.ok(!saved.includes("918"), "PIN 이 남으면 안 됨");
  assert.ok(!saved.includes("AABBCC112233"));
  assert.ok(saved.includes("텍스트"), "일반 객체는 유지");
  // 원본은 그대로
  assert.equal(doc.objects[0].value, "UG1:AABBCC112233:918273");
});

test("UG1 파싱과 라벨 배치 (40x30, 가장자리 2 mm 안쪽)", () => {
  assert.deepEqual(parseUG1(" ug1:aabbcc112233:918273 "), {
    payload: "UG1:AABBCC112233:918273", mac: "AABBCC112233", pin: "918273", id: "112233",
  });
  assert.equal(parseUG1("UG2:AABBCC112233:918273"), null);
  assert.equal(parseUG1("UG1:AABBCC11223:918273"), null);
  const doc = newDoc(40, 30);
  const objs = ug1Objects("UG1:AABBCC112233:918273", doc);
  const { width, height } = labelDots(doc);
  const qr = objs[0];
  assert.equal(qr.type, "qr");
  assert.ok(qr.x >= 16 && qr.y >= 16 && qr.x + qr.size <= width - 16 && qr.y + qr.size <= height - 16);
  assert.ok(objs.every((o) => o.sensitive));
  assert.ok(objs.some((o) => o.text === "918 273"));
  assert.ok(objs.some((o) => o.text === "112233"));
  assert.throws(() => ug1Objects("nope", doc));
});

test("validateDoc: 형식/크기 검사", () => {
  assert.throws(() => validateDoc({}));
  assert.throws(() => validateDoc({ label: { w: 80, h: 30 }, objects: [] }), /크기/);
  assert.throws(() => validateDoc({ label: { w: 40, h: 30 }, objects: [{ type: "script" }] }));
  const ok = validateDoc({ label: { w: 40, h: 30 }, objects: [{ type: "text", text: "a" }] });
  assert.ok(ok.objects[0].id);
});

test("흑백 변환: 기준값과 디더링", () => {
  const w = 20, h = 20;
  const gray = new Uint8ClampedArray(w * h).fill(128);
  const fs = floydSteinberg(gray, w, h);
  const ratio = fs.reduce((a, b) => a + b, 0) / (w * h);
  assert.ok(ratio > 0.4 && ratio < 0.6, `50% 회색은 절반쯤 검정이어야 함 (${ratio})`);
  assert.equal(thresholdMask(Uint8ClampedArray.from([0, 127, 128, 255]), 4, 1).join(""), "1100");
  // 투명 픽셀은 흰색
  assert.equal(rgbaToGray(Uint8ClampedArray.from([0, 0, 0, 0]))[0], 255);
});
