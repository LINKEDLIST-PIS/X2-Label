// 라벨 문서 모델과 순수 계산 함수 (DOM 의존 없음, Node 테스트 대상)
import { DOTS_PER_MM } from "./protocol.js";

/** 공식 앱의 X2 라벨 크기 목록 (가로 x 세로 mm) */
export const LABEL_PRESETS = [
  [40, 30], [20, 10], [25, 15], [30, 15], [30, 20], [30, 30], [40, 20], [40, 40],
  [40, 60], [40, 80], [45, 75], [50, 15], [50, 20], [50, 30], [50, 40],
];
export const MAX_WIDTH_MM = 50;

export const FONTS = [
  ["맑은 고딕", "'Malgun Gothic', sans-serif"],
  ["Arial", "Arial, Helvetica, sans-serif"],
  ["고정폭", "Consolas, 'Courier New', monospace"],
  ["바탕", "Batang, serif"],
];

let seq = 0;
export const newId = () => `o${Date.now().toString(36)}${(seq++).toString(36)}`;

export function newDoc(w = 40, h = 30) {
  return { version: 1, label: { w, h }, objects: [] };
}

export function labelDots(doc) {
  return { width: Math.round(doc.label.w * DOTS_PER_MM), height: Math.round(doc.label.h * DOTS_PER_MM) };
}

/** 새 객체 기본값. 라벨 가운데 근처에 둔다. */
export function makeObject(type, doc) {
  const { width, height } = labelDots(doc);
  const base = { id: newId(), type, x: 16, y: 16 };
  switch (type) {
    case "text":
      return { ...base, text: "텍스트", size: 32, bold: true, font: FONTS[0][1], align: "left", w: 0 };
    case "qr": {
      const size = Math.min(160, height - 32, width - 32);
      return { ...base, value: "https://example.com", size, ecc: "M" };
    }
    case "barcode":
      return { ...base, value: "123456789012", format: "CODE128", w: Math.min(260, width - 32), h: 80, showText: true };
    case "image":
      return { ...base, src: "", w: Math.min(160, width - 32), h: Math.min(120, height - 32), dither: true, threshold: 128 };
    case "box":
      return { ...base, w: width - 32, h: height - 32, line: 3, fill: false };
    default:
      throw new Error("알 수 없는 객체 " + type);
  }
}

/** 저장/내보내기용 복사본. sensitive 객체의 값(PIN 이 든 QR 등)은 비운다. */
export function sanitizeForStorage(doc) {
  const copy = JSON.parse(JSON.stringify(doc));
  for (const o of copy.objects) {
    if (o.sensitive) {
      if ("value" in o) o.value = "";
      if ("text" in o) o.text = "";
    }
  }
  return copy;
}

export function validateDoc(d) {
  if (!d || typeof d !== "object" || !d.label || !Array.isArray(d.objects)) throw new Error("라벨 파일 형식이 아닙니다");
  const w = Number(d.label.w), h = Number(d.label.h);
  if (!(w > 0 && w <= MAX_WIDTH_MM && h > 0 && h <= 200)) throw new Error("라벨 크기가 올바르지 않습니다");
  const types = new Set(["text", "qr", "barcode", "image", "box"]);
  for (const o of d.objects) if (!types.has(o.type)) throw new Error("알 수 없는 객체: " + o.type);
  return { version: 1, label: { w, h }, objects: d.objects.map((o) => ({ ...o, id: o.id || newId() })) };
}

// ------------------------------------------------------------------ 정렬
/** 정렬 기본 여백: 2 mm (프린터 위치 오차 ±0.5 mm 를 흡수) */
export const ALIGN_MARGIN = 2 * DOTS_PER_MM;

/**
 * 객체를 라벨 기준으로 정렬할 때 옮길 양 (도트).
 * box: 실제로 그려진 영역 {x, y, w, h}, kind: left|hcenter|right|top|vcenter|bottom
 * margin: left/right/top/bottom 에 둘 여백 (가운데 정렬에는 쓰지 않음)
 */
export function alignDelta(box, { width, height }, kind, margin = 0) {
  switch (kind) {
    case "left": return { dx: margin - box.x, dy: 0 };
    case "hcenter": return { dx: Math.round((width - box.w) / 2) - box.x, dy: 0 };
    case "right": return { dx: width - margin - box.w - box.x, dy: 0 };
    case "top": return { dx: 0, dy: margin - box.y };
    case "vcenter": return { dx: 0, dy: Math.round((height - box.h) / 2) - box.y };
    case "bottom": return { dx: 0, dy: height - margin - box.h - box.y };
  }
  throw new Error("알 수 없는 정렬 " + kind);
}

/**
 * 이동량(dx, dy)을 그려진 영역(box)이 라벨 밖으로 나가지 않게 줄인다.
 * 객체가 라벨보다 크면 왼쪽/위 끝(0)에 맞춘다.
 */
export function clampMove(box, dx, dy, { width, height }) {
  const nx = Math.min(Math.max(box.x + dx, 0), Math.max(0, width - box.w));
  const ny = Math.min(Math.max(box.y + dy, 0), Math.max(0, height - box.h));
  return { dx: nx - box.x, dy: ny - box.y };
}

/**
 * x 또는 y 숫자 입력값을 그려진 영역이 라벨 안에 있도록 맞춘다.
 * box: 지금 그려진 영역, cur: 지금 객체 좌표(o.x 또는 o.y), axis: "x" | "y"
 */
export function clampCoord(value, axis, box, cur, { width, height }) {
  const off = (axis === "x" ? box.x : box.y) - cur; // 객체 좌표와 그려진 영역의 차이 (보통 0)
  const size = axis === "x" ? box.w : box.h;
  const limit = axis === "x" ? width : height;
  const v = Math.min(Math.max(value + off, 0), Math.max(0, limit - size));
  return v - off;
}

/** 8 방향 손잡이 이름 */
export const HANDLES = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

/**
 * 손잡이(handle)를 (dx, dy) 만큼 끌었을 때의 새 영역. 반대쪽 변은 고정된다.
 * keepRatio: 모서리 손잡이에서 원래 비율 유지 (변 손잡이는 늘 자유)
 * bounds: {width, height} 를 주면 라벨 밖으로 나가지 않게 한다
 */
export function resizeRect(box, handle, dx, dy, { keepRatio = false, bounds = null, min = 8 } = {}) {
  let left = box.x, top = box.y, right = box.x + box.w, bottom = box.y + box.h;
  const W = bounds ? bounds.width : Infinity, H = bounds ? bounds.height : Infinity;
  const lo = bounds ? 0 : -Infinity;
  const hasW = handle.includes("w"), hasE = handle.includes("e");
  const hasN = handle.includes("n"), hasS = handle.includes("s");
  if (hasW) left = Math.min(Math.max(left + dx, lo), right - min);
  if (hasE) right = Math.max(Math.min(right + dx, W), left + min);
  if (hasN) top = Math.min(Math.max(top + dy, lo), bottom - min);
  if (hasS) bottom = Math.max(Math.min(bottom + dy, H), top + min);

  const corner = (hasW || hasE) && (hasN || hasS);
  if (keepRatio && corner && box.w > 0 && box.h > 0) {
    const ratio = box.h / box.w;
    let w = right - left;
    // 고정된 모서리에서 쓸 수 있는 최대 높이 -> 폭 제한
    const maxH = hasS ? H - top : bottom - lo;
    w = Math.max(min, Math.min(w, Math.floor(maxH / ratio)));
    const h = Math.max(min, Math.round(w * ratio));
    if (hasW) left = right - w; else right = left + w;
    if (hasN) top = bottom - h; else bottom = top + h;
  }
  return { x: Math.round(left), y: Math.round(top), w: Math.round(right - left), h: Math.round(bottom - top) };
}

/** 크기 조절(오른쪽 아래 모서리)로 늘릴 수 있는 최대량 */
export function growLimit(box, { width, height }) {
  return { dx: Math.max(0, width - (box.x + box.w)), dy: Math.max(0, height - (box.y + box.h)) };
}

// ------------------------------------------------------------------ Umbrella Guard QR 라벨 (UG1)
const UG1 = /^UG1:([0-9A-F]{12}):(\d{6})$/;

export function parseUG1(raw) {
  const m = UG1.exec(String(raw).trim().toUpperCase());
  return m ? { payload: m[0], mac: m[1], pin: m[2], id: m[1].slice(-6) } : null;
}

/** UG1 문자열(23 글자, ECC M)의 QR 칸 수 (버전 2) */
const UG1_QR_MODULES = 25;

/**
 * UG1 값으로 QR 라벨 객체들을 만든다 (QR 왼쪽, ID/PIN 오른쪽, 가장자리 2 mm 여백). 모두 sensitive.
 * measure(o) -> {top, bottom} (o.y 기준 실제 글자 범위)를 주면 tools/make_qr.py 와 같게 세로로 배치한다.
 */
export function ug1Objects(raw, doc, measure = null) {
  const p = parseUG1(raw);
  if (!p) throw new Error("UG1 형식이 아닙니다. 예: UG1:884AEA72C66C:123456");
  const { width, height } = labelDots(doc);
  const m = 2 * DOTS_PER_MM;
  // QR 은 칸 크기가 정수라 o.size 보다 작게 그려진다. 실제 크기(칸 × 29)로 배치한다 (25 칸 + 여백 2 칸씩)
  const cells = UG1_QR_MODULES + 4;
  const cell = Math.max(1, Math.floor(Math.min(height - 2 * m, Math.round(width * 0.55)) / cells));
  const size = cell * cells;
  const tx = m + size + 4;
  const tw = width - m - tx;
  const font = FONTS[1][1];
  const lines = [
    // [글자, 최대 크기, 굵게, 아래 여백] (make_qr.py 와 같은 값)
    ["UMBRELLA", 20, true, 10],
    ["ID", 15, false, 0],
    [p.id, 22, true, 12],
    ["PIN", 15, false, 0],
    [`${p.pin.slice(0, 3)} ${p.pin.slice(3)}`, 26, true, 0],
  ];
  const texts = lines.map(([text, sz, bold]) => ({
    id: newId(), type: "text", x: tx, y: 0, w: tw, align: "center", text, size: sz, bold, font, fit: true, sensitive: true,
  }));
  if (measure) {
    // 줄마다 실제 글자 높이 + 4 + 아래 여백을 쌓고, 묶음 전체를 라벨 세로 가운데에 둔다
    const inks = texts.map((o) => measure(o));
    const total = inks.reduce((s, k, i) => s + (k.bottom - k.top) + 4 + lines[i][3], 0) - 4;
    let y = Math.floor((height - total) / 2);
    texts.forEach((o, i) => {
      o.y = y - inks[i].top;
      y += inks[i].bottom - inks[i].top + 4 + lines[i][3];
    });
  } else {
    // 글자 크기를 잴 수 없을 때 (단위 테스트 등): 고정 간격
    const top = Math.round((height - 168) / 2);
    [0, 34, 54, 96, 118].forEach((dy, i) => (texts[i].y = top + dy));
  }
  return [
    { id: newId(), type: "qr", x: m, y: Math.floor((height - size) / 2), size, value: p.payload, ecc: "M", sensitive: true },
    ...texts,
  ];
}

// ------------------------------------------------------------------ 흑백 변환
/** gray(0 검정 ~ 255 흰색) -> 검정 마스크. 단순 기준값 */
export function thresholdMask(gray, width, height, threshold = 128) {
  const out = new Uint8Array(width * height);
  for (let i = 0; i < out.length; i++) out[i] = gray[i] < threshold ? 1 : 0;
  return out;
}

/** Floyd-Steinberg 디더링 -> 검정 마스크 (사진/그라데이션용) */
export function floydSteinberg(gray, width, height, threshold = 128) {
  const buf = Float32Array.from(gray);
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const old = buf[i];
      const black = old < threshold;
      out[i] = black ? 1 : 0;
      const err = old - (black ? 0 : 255);
      if (x + 1 < width) buf[i + 1] += (err * 7) / 16;
      if (y + 1 < height) {
        if (x > 0) buf[i + width - 1] += (err * 3) / 16;
        buf[i + width] += (err * 5) / 16;
        if (x + 1 < width) buf[i + width + 1] += err / 16;
      }
    }
  }
  return out;
}

/** RGBA -> 밝기 (투명은 흰색으로) */
export function rgbaToGray(rgba) {
  const n = rgba.length / 4;
  const g = new Uint8ClampedArray(n);
  for (let i = 0; i < n; i++) {
    const a = rgba[i * 4 + 3] / 255;
    const l = 0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2];
    g[i] = Math.round(l * a + 255 * (1 - a));
  }
  return g;
}
