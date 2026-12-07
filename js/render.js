// 라벨 문서를 캔버스에 그리고 인쇄용 흑백 마스크를 만든다 (브라우저 전용).
// 화면 미리보기와 인쇄가 같은 함수를 쓰므로, 보이는 그대로 인쇄된다.
// 외부 라이브러리(전역): qrcode (qrcode-generator), JsBarcode
import { labelDots, rgbaToGray, thresholdMask, floydSteinberg } from "./doc.js";
import { fillTemplate } from "./csv.js";

const imageCache = new Map(); // src -> HTMLImageElement

export function loadImage(src) {
  if (!src) return Promise.resolve(null);
  if (imageCache.has(src)) return Promise.resolve(imageCache.get(src));
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => { imageCache.set(src, img); resolve(img); };
    img.onerror = () => reject(new Error("이미지를 읽을 수 없습니다"));
    img.src = src;
  });
}

export async function preloadImages(doc) {
  await Promise.all(doc.objects.filter((o) => o.type === "image" && o.src).map((o) => loadImage(o.src).catch(() => null)));
}

function fontString(o) {
  return `${o.bold ? "bold " : ""}${o.size}px ${o.font}`;
}

/**
 * @returns {{canvas: HTMLCanvasElement, boxes: Map<string,{x,y,w,h}>, errors: Map<string,string>}}
 * boxes: 객체별 실제 그려진 영역 (선택/끌기용)
 */
export function renderDoc(doc, { row = null } = {}) {
  const { width, height } = labelDots(doc);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, width, height);
  ctx.imageSmoothingEnabled = false;
  const boxes = new Map();
  const errors = new Map();

  for (const o of doc.objects) {
    try {
      boxes.set(o.id, drawObject(ctx, o, row));
    } catch (e) {
      errors.set(o.id, e.message || String(e));
      const b = { x: o.x, y: o.y, w: o.w || o.size || 40, h: o.h || o.size || 40 };
      ctx.strokeStyle = "#000";
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(b.x + 0.5, b.y + 0.5, b.w, b.h);
      ctx.setLineDash([]);
      boxes.set(o.id, b);
    }
  }
  return { canvas, boxes, errors };
}

function drawObject(ctx, o, row) {
  switch (o.type) {
    case "text": return drawText(ctx, o, fillTemplate(o.text ?? "", row));
    case "qr": return drawQr(ctx, o, fillTemplate(o.value ?? "", row));
    case "barcode": return drawBarcode(ctx, o, fillTemplate(o.value ?? "", row));
    case "image": return drawImage(ctx, o);
    case "box": return drawBox(ctx, o);
  }
  return { x: o.x, y: o.y, w: 0, h: 0 };
}

/** 폭에 맞춤: 상자 폭(w)보다 넓으면 글자 크기를 줄인다 (o.size 는 최대 크기) */
function fitText(ctx, o, lines) {
  if (!(o.fit && o.w > 0)) return o;
  let size = o.size;
  for (; size > 6; size--) {
    ctx.font = fontString({ ...o, size });
    if (Math.max(...lines.map((l) => ctx.measureText(l).width)) <= o.w) break;
  }
  return { ...o, size };
}

/** 첫 줄 기준선: o.y 에서 이만큼 아래 (글꼴의 "가Ag" 높이) */
function baselineOffset(ctx, o) {
  const m = ctx.measureText("가Ag");
  return Math.ceil(m.actualBoundingBoxAscent || o.size * 0.8);
}

let measureCanvas = null;
/**
 * 한 줄 텍스트 객체가 실제로 칠하는 세로 범위 (o.y 기준). drawText 와 같은 계산.
 * @returns {{top: number, bottom: number}}
 */
export function textInk(o, text = o.text) {
  measureCanvas ??= document.createElement("canvas");
  const ctx = measureCanvas.getContext("2d");
  const line = String(text ?? "");
  o = fitText(ctx, o, [line]);
  ctx.font = fontString(o);
  ctx.textBaseline = "alphabetic";
  const base = baselineOffset(ctx, o);
  const m = ctx.measureText(line);
  return { top: base - Math.ceil(m.actualBoundingBoxAscent), bottom: base + Math.ceil(m.actualBoundingBoxDescent) };
}

function drawText(ctx, o, text) {
  const lines = String(text).split("\n");
  o = fitText(ctx, o, lines);
  ctx.font = fontString(o);
  ctx.fillStyle = "#000";
  ctx.textBaseline = "alphabetic";
  const ascent = baselineOffset(ctx, o);
  const lineH = Math.ceil(o.size * 1.15);
  let maxW = 0;
  for (const l of lines) maxW = Math.max(maxW, ctx.measureText(l).width);
  const boxW = o.w > 0 ? o.w : Math.ceil(maxW);
  lines.forEach((l, i) => {
    const lw = ctx.measureText(l).width;
    let x = o.x;
    if (o.align === "center") x = o.x + (boxW - lw) / 2;
    else if (o.align === "right") x = o.x + boxW - lw;
    ctx.fillText(l, Math.round(x), o.y + ascent + i * lineH);
  });
  return { x: o.x, y: o.y, w: boxW, h: Math.max(lineH * lines.length, o.size) };
}

function drawQr(ctx, o, value) {
  if (!value) throw new Error("QR 값이 비어 있습니다");
  if (typeof qrcode === "undefined") throw new Error("QR 라이브러리를 불러오지 못했습니다");
  const q = qrcode(0, o.ecc || "M");
  q.addData(value);
  q.make();
  const n = q.getModuleCount();
  const quiet = 2;
  const mod = Math.max(1, Math.floor(o.size / (n + 2 * quiet)));
  const total = mod * (n + 2 * quiet);
  ctx.fillStyle = "#fff";
  ctx.fillRect(o.x, o.y, total, total);
  ctx.fillStyle = "#000";
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (q.isDark(r, c)) ctx.fillRect(o.x + (c + quiet) * mod, o.y + (r + quiet) * mod, mod, mod);
    }
  }
  return { x: o.x, y: o.y, w: total, h: total };
}

function drawBarcode(ctx, o, value) {
  if (!value) throw new Error("바코드 값이 비어 있습니다");
  if (typeof JsBarcode === "undefined") throw new Error("바코드 라이브러리를 불러오지 못했습니다");
  const textH = o.showText ? 22 : 0;
  const barH = Math.max(10, o.h - textH);
  let tmp = null;
  // 가장 굵은 막대 폭(정수 도트)부터 줄여 가며 o.w 안에 들어가는 것을 고른다 (늘리면 흐려진다)
  for (let mw = 4; mw >= 1; mw--) {
    const c = document.createElement("canvas");
    JsBarcode(c, value, {
      format: o.format || "CODE128", width: mw, height: barH, displayValue: !!o.showText,
      fontSize: 18, font: "Arial", textMargin: 2, margin: 0, background: "#ffffff", lineColor: "#000000",
    });
    tmp = c;
    if (c.width <= o.w || mw === 1) break;
  }
  ctx.drawImage(tmp, o.x, o.y);
  return { x: o.x, y: o.y, w: tmp.width, h: tmp.height };
}

function drawImage(ctx, o) {
  const img = o.src ? imageCache.get(o.src) : null;
  if (!img) {
    ctx.strokeStyle = "#000";
    ctx.setLineDash([4, 3]);
    ctx.strokeRect(o.x + 0.5, o.y + 0.5, o.w, o.h);
    ctx.setLineDash([]);
    return { x: o.x, y: o.y, w: o.w, h: o.h };
  }
  const w = Math.max(1, Math.round(o.w)), h = Math.max(1, Math.round(o.h));
  const t = document.createElement("canvas");
  t.width = w; t.height = h;
  const tc = t.getContext("2d", { willReadFrequently: true });
  tc.fillStyle = "#fff";
  tc.fillRect(0, 0, w, h);
  tc.imageSmoothingQuality = "high";
  tc.drawImage(img, 0, 0, w, h);
  const id = tc.getImageData(0, 0, w, h);
  const gray = rgbaToGray(id.data);
  const mask = o.dither ? floydSteinberg(gray, w, h, o.threshold ?? 128) : thresholdMask(gray, w, h, o.threshold ?? 128);
  for (let i = 0; i < mask.length; i++) {
    const v = mask[i] ? 0 : 255;
    id.data[i * 4] = id.data[i * 4 + 1] = id.data[i * 4 + 2] = v;
    id.data[i * 4 + 3] = 255;
  }
  tc.putImageData(id, 0, 0);
  ctx.drawImage(t, o.x, o.y);
  return { x: o.x, y: o.y, w, h };
}

function drawBox(ctx, o) {
  ctx.fillStyle = "#000";
  if (o.fill) {
    ctx.fillRect(o.x, o.y, o.w, o.h);
  } else {
    const l = Math.max(1, o.line | 0);
    ctx.fillRect(o.x, o.y, o.w, l);
    ctx.fillRect(o.x, o.y + o.h - l, o.w, l);
    ctx.fillRect(o.x, o.y, l, o.h);
    ctx.fillRect(o.x + o.w - l, o.y, l, o.h);
  }
  return { x: o.x, y: o.y, w: o.w, h: o.h };
}

/** 렌더링 결과 -> 인쇄용 검정 마스크 (글자 가장자리는 기준값 128) */
export function canvasToMask(canvas) {
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return thresholdMask(rgbaToGray(data), canvas.width, canvas.height, 128);
}

/** 마스크를 흑백 미리보기 캔버스로 */
export function maskToCanvas(mask, width, height) {
  const c = document.createElement("canvas");
  c.width = width; c.height = height;
  const ctx = c.getContext("2d");
  const id = ctx.createImageData(width, height);
  for (let i = 0; i < mask.length; i++) {
    const v = mask[i] ? 0 : 255;
    id.data[i * 4] = id.data[i * 4 + 1] = id.data[i * 4 + 2] = v;
    id.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(id, 0, 0);
  return c;
}
