import test from "node:test";
import assert from "node:assert/strict";
import {
  packBits, shiftMask, rasterCommand, buildX2Job, parseStatus, parseBattery, parseAscii, DENSITY_LEVELS,
} from "../js/protocol.js";

const hex = (u8) => Array.from(u8, (b) => b.toString(16).padStart(2, "0")).join(" ");

test("packBits: MSB 먼저, 1 = 검정, 줄마다 바이트 경계", () => {
  // 10 x 2: 첫 줄은 0번, 9번 픽셀 검정 / 둘째 줄은 모두 검정
  const w = 10, h = 2;
  const m = new Uint8Array(w * h);
  m[0] = 1; m[9] = 1;
  for (let x = 0; x < w; x++) m[w + x] = 1;
  const { bytesPerRow, data } = packBits(m, w, h);
  assert.equal(bytesPerRow, 2);
  assert.equal(hex(data), "80 40 ff c0");
});

test("shiftMask: 음수는 왼쪽/위, 넘친 부분은 버림", () => {
  const w = 4, h = 3;
  const m = new Uint8Array(w * h);
  m[1 * w + 1] = 1; // (1,1)
  const s = shiftMask(m, w, h, -1, -1);
  assert.equal(s[0], 1);
  assert.equal(s.reduce((a, b) => a + b, 0), 1);
  const out = shiftMask(m, w, h, 5, 0);
  assert.equal(out.reduce((a, b) => a + b, 0), 0);
});

test("rasterCommand: 1D 76 30 00 + 가로 바이트, 세로 줄 (리틀 엔디언)", () => {
  const packed = { bytesPerRow: 40, data: new Uint8Array(40 * 240) };
  const r = rasterCommand(packed, 240);
  assert.equal(hex(r.subarray(0, 8)), "1d 76 30 00 28 00 f0 00");
  assert.equal(r.length, 8 + 9600);
});

test("buildX2Job: 한 장 작업이 Python 도구(실기기 인쇄 성공)와 같은 바이트", () => {
  const raster = Uint8Array.from([0xaa, 0xbb]);
  const job = buildX2Job(raster, { densityValue: 8, index: 0, total: 1 });
  assert.equal(
    hex(job),
    "1f 80 02 20 1f 70 02 08 1f c0 01 00 1f 11 51 aa bb 1f 12 20 00 1f c0 01 01 1f 11 50",
  );
});

test("buildX2Job: 여러 장 - 농도/첫 위치 맞춤은 첫 장만, 중간 장은 1F 11 60", () => {
  const r = Uint8Array.from([0x00]);
  const first = hex(buildX2Job(r, { index: 0, total: 3 }));
  const mid = hex(buildX2Job(r, { index: 1, total: 3 }));
  const last = hex(buildX2Job(r, { index: 2, total: 3 }));
  assert.ok(first.startsWith("1f 80 02 20 1f 70 02 08 1f c0 01 00 1f 11 51"));
  assert.ok(first.endsWith("1f 11 60"));
  assert.equal(mid, "1f 80 02 20 1f c0 01 00 00 1f 12 20 00 1f c0 01 01 1f 11 60");
  assert.ok(last.endsWith("1f c0 01 01 1f 11 50"));
});

test("농도 단계 1~5 -> 2, 5, 8, 11, 15 (앱과 같음)", () => {
  assert.deepEqual(Object.values(DENSITY_LEVELS), [2, 5, 8, 11, 15]);
});

test("응답 해석: 상태, 배터리, 펌웨어", () => {
  assert.deepEqual(parseStatus(Uint8Array.from([0x00])), { ok: true, text: "정상" });
  assert.equal(parseStatus(Uint8Array.from([0xff, 0x01])).text, "용지 없음");
  assert.equal(parseStatus(new Uint8Array()).text, "응답 없음");
  // 앞 작업의 인쇄 완료(AA)가 늦게 와서 앞에 붙은 경우
  assert.deepEqual(parseStatus(Uint8Array.from([0xaa, 0x00])), { ok: true, text: "정상" });
  assert.equal(parseStatus(Uint8Array.from([0xaa])).text, "응답 없음");
  assert.equal(parseBattery(Uint8Array.from([0x00, 0x64])), 100);
  assert.equal(parseAscii(Uint8Array.from([0x56, 0x31, 0x2e, 0x35, 0x2e, 0x32])), "V1.5.2");
});
