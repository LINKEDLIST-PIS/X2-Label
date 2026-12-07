// X2 라벨 편집기 화면
import { DENSITY_LEVELS, DOTS_PER_MM, packBits, shiftMask, rasterCommand, buildX2Job } from "./protocol.js";
import { X2Printer } from "./printer.js";
import { TauriPrinter } from "./tauri-printer.js";
import { parseCsv, placeholders } from "./csv.js";
import {
  LABEL_PRESETS, MAX_WIDTH_MM, FONTS, newDoc, labelDots, makeObject, sanitizeForStorage, validateDoc,
  ug1Objects, newId, alignDelta, ALIGN_MARGIN, clampMove, growLimit, clampCoord, resizeRect, HANDLES,
} from "./doc.js";
import { renderDoc, preloadImages, loadImage, canvasToMask, maskToCanvas, textInk } from "./render.js";

const $ = (id) => document.getElementById(id);
/** index.html 의 <meta name="app-version"> 과 같아야 한다 (다르면 예전 파일이 캐시된 것) */
const APP_VERSION = "2026.12.07-2";
const KEY = { doc: "x2lw.doc", tpl: "x2lw.templates", settings: "x2lw.settings" };
const DEFAULT_OFFSET = { x: -2, y: 0 }; // X2 + 40x30 라벨 실측 (2026-12-05 눈금 라벨 2차 확인)

// ------------------------------------------------------------------ 저장소 (실패해도 동작)
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { log("저장 실패: " + e.message, true); return false; } },
};

const settings = Object.assign(
  { density: 3, zoom: 2, offsets: {}, alignMargin: true, clamp: true, autoConnect: true, portInfo: null, portName: null },
  store.get(KEY.settings, {}),
);
const saveSettings = () => store.set(KEY.settings, settings);

const state = {
  doc: loadInitialDoc(),
  selected: null,
  mono: false,
  csv: null,
  rowIdx: 0,
  render: null,
  printing: false,
  cancel: false,
};

function loadInitialDoc() {
  try { return validateDoc(store.get(KEY.doc, null)); } catch { return newDoc(40, 30); }
}

// 데스크톱 앱(Tauri)에서는 앱 안의 포트 목록으로, 브라우저에서는 Web Serial 로 연결한다
const DESKTOP = TauriPrinter.supported();
const printer = DESKTOP ? new TauriPrinter() : new X2Printer();

// ------------------------------------------------------------------ 로그
function log(msg, err = false) {
  const el = $("log");
  const line = document.createElement("div");
  if (err) line.className = "err";
  line.textContent = `${new Date().toLocaleTimeString()}  ${msg}`;
  el.prepend(line);
  while (el.childElementCount > 60) el.lastChild.remove();
}

// ------------------------------------------------------------------ 라벨 크기
function sizeKey() { return `${state.doc.label.w}x${state.doc.label.h}`; }
function offsets() { return settings.offsets[sizeKey()] ?? DEFAULT_OFFSET; }

function initPresets() {
  const sel = $("labelPreset");
  for (const [w, h] of LABEL_PRESETS) sel.add(new Option(`${w} × ${h} mm`, `${w}x${h}`));
  sel.add(new Option("직접 입력", "custom"));
  syncPresetUi();
  sel.addEventListener("change", () => {
    if (sel.value === "custom") { $("customSize").hidden = false; return; }
    const [w, h] = sel.value.split("x").map(Number);
    setLabelSize(w, h);
  });
  for (const id of ["labelW", "labelH"]) {
    $(id).addEventListener("change", () => {
      const w = Number($("labelW").value), h = Number($("labelH").value);
      if (w >= 10 && w <= MAX_WIDTH_MM && h >= 10 && h <= 200) setLabelSize(w, h);
      else log(`라벨 크기는 가로 10~${MAX_WIDTH_MM} mm, 세로 10~200 mm 입니다`, true);
    });
  }
}

function syncPresetUi() {
  const key = sizeKey();
  const sel = $("labelPreset");
  const preset = [...sel.options].some((o) => o.value === key);
  sel.value = preset ? key : "custom";
  $("customSize").hidden = preset;
  $("labelW").value = state.doc.label.w;
  $("labelH").value = state.doc.label.h;
  const { width, height } = labelDots(state.doc);
  $("sizeInfo").textContent = `${state.doc.label.w} × ${state.doc.label.h} mm · ${width} × ${height} 도트`;
  $("offX").value = offsets().x;
  $("offY").value = offsets().y;
}

function setLabelSize(w, h) {
  state.doc.label = { w, h };
  syncPresetUi();
  changed();
}

// ------------------------------------------------------------------ 그리기
function currentRow() {
  return state.csv ? state.csv.records[state.rowIdx] ?? null : null;
}

let renderToken = 0;
async function redraw() {
  const token = ++renderToken;
  await preloadImages(state.doc);
  if (token !== renderToken) return;
  state.render = renderDoc(state.doc, { row: currentRow() });
  paint();
}

function paint() {
  const r = state.render;
  if (!r) return;
  const z = settings.zoom;
  const view = $("view");
  const { width, height } = r.canvas;
  view.width = Math.round(width * z);
  view.height = Math.round(height * z);
  const ctx = view.getContext("2d");
  ctx.imageSmoothingEnabled = false;
  const src = state.mono ? maskToCanvas(canvasToMask(r.canvas), width, height) : r.canvas;
  ctx.drawImage(src, 0, 0, view.width, view.height);

  // 오류 객체 표시 (인쇄되지 않음)
  ctx.strokeStyle = "#dc2626";
  ctx.lineWidth = 2;
  for (const id of r.errors.keys()) {
    const b = r.boxes.get(id);
    if (b) ctx.strokeRect(b.x * z, b.y * z, b.w * z, b.h * z);
  }
  // 선택 표시와 크기 조절 손잡이
  const sel = state.selected && obj(state.selected);
  const b = sel && r.boxes.get(sel.id);
  if (b) {
    ctx.strokeStyle = "#2563eb";
    ctx.setLineDash([6, 4]);
    ctx.strokeRect(b.x * z - 1, b.y * z - 1, b.w * z + 2, b.h * z + 2);
    ctx.setLineDash([]);
    for (const h of handlesFor(sel, b)) {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(h.x * z - 6, h.y * z - 6, 12, 12);
      ctx.fillStyle = "#2563eb";
      ctx.fillRect(h.x * z - 5, h.y * z - 5, 10, 10);
    }
  }
}

/** 이미지와 상자는 8 방향, 나머지(텍스트/QR/바코드)는 오른쪽 아래 하나 */
const EIGHT_WAY = new Set(["image", "box"]);
function handlesFor(o, b) {
  const pts = {
    nw: [b.x, b.y], n: [b.x + b.w / 2, b.y], ne: [b.x + b.w, b.y], e: [b.x + b.w, b.y + b.h / 2],
    se: [b.x + b.w, b.y + b.h], s: [b.x + b.w / 2, b.y + b.h], sw: [b.x, b.y + b.h], w: [b.x, b.y + b.h / 2],
  };
  const names = EIGHT_WAY.has(o.type) ? HANDLES : ["se"];
  return names.map((name) => ({ name, x: pts[name][0], y: pts[name][1] }));
}

const HANDLE_CURSOR = { nw: "nwse-resize", se: "nwse-resize", ne: "nesw-resize", sw: "nesw-resize", n: "ns-resize", s: "ns-resize", e: "ew-resize", w: "ew-resize" };

/** 화면 좌표 p(도트) 근처의 선택 객체 손잡이 */
function handleAt(p) {
  const o = state.selected && obj(state.selected);
  const b = o && state.render?.boxes.get(o.id);
  if (!b) return null;
  const tol = 10 / settings.zoom;
  return handlesFor(o, b).find((h) => Math.abs(p.x - h.x) <= tol && Math.abs(p.y - h.y) <= tol) ?? null;
}

let saveTimer = 0;
function changed({ props = false } = {}) {
  redraw();
  if (props) renderProps();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => store.set(KEY.doc, sanitizeForStorage(state.doc)), 400);
}

// ------------------------------------------------------------------ 선택, 끌기, 크기 조절
const obj = (id) => state.doc.objects.find((o) => o.id === id);

function select(id) {
  state.selected = id;
  renderProps();
  paint();
}

function hitTest(x, y) {
  const r = state.render;
  if (!r) return null;
  for (let i = state.doc.objects.length - 1; i >= 0; i--) {
    const o = state.doc.objects[i];
    const b = r.boxes.get(o.id);
    if (!(b && x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h)) continue;
    // 채우기 없는 상자는 선 근처만 잡는다 (테두리 상자가 안쪽 객체 선택을 막지 않게)
    if (o.type === "box" && !o.fill) {
      const pad = Math.max(o.line || 1, 2) + 4 / settings.zoom + 2;
      const nearEdge = x - b.x <= pad || b.x + b.w - x <= pad || y - b.y <= pad || b.y + b.h - y <= pad;
      if (!nearEdge) continue;
    }
    return o.id;
  }
  return null;
}

let drag = null;
function initPointer() {
  const view = $("view");
  const pos = (e) => {
    const rect = view.getBoundingClientRect();
    return { x: (e.clientX - rect.left) / settings.zoom, y: (e.clientY - rect.top) / settings.zoom };
  };
  view.addEventListener("pointerdown", (e) => {
    view.focus();
    const p = pos(e);
    const handle = handleAt(p);
    if (handle) {
      const sel = obj(state.selected);
      drag = { mode: "resize", handle: handle.name, id: sel.id, start: p, orig: { ...sel }, box: { ...state.render.boxes.get(sel.id) } };
    } else {
      const id = hitTest(p.x, p.y);
      select(id);
      if (id) drag = { mode: "move", id, start: p, orig: { ...obj(id) }, box: { ...state.render.boxes.get(id) } };
    }
    if (drag) view.setPointerCapture(e.pointerId);
  });
  view.addEventListener("pointermove", (e) => {
    const p = pos(e);
    if (!drag) {
      const h = handleAt(p);
      view.style.cursor = h ? HANDLE_CURSOR[h.name] : hitTest(p.x, p.y) ? "move" : "default";
      return;
    }
    const o = obj(drag.id);
    let dx = Math.round(p.x - drag.start.x), dy = Math.round(p.y - drag.start.y);
    const clamp = settings.clamp && !e.altKey; // Alt 를 누르면 잠깐 해제
    if (drag.mode === "move") {
      if (clamp) ({ dx, dy } = clampMove(drag.box, dx, dy, labelDots(state.doc)));
      o.x = drag.orig.x + dx;
      o.y = drag.orig.y + dy;
    } else if (EIGHT_WAY.has(o.type)) {
      // 반대쪽 변 고정. 이미지 모서리는 비율 유지 (Shift: 자유)
      const r = resizeRect(drag.box, drag.handle, dx, dy, {
        keepRatio: o.type === "image" && !e.shiftKey,
        bounds: clamp ? labelDots(state.doc) : null,
      });
      Object.assign(o, r);
    } else {
      resizeObject(o, drag.orig, drag.box, dx, dy, e.shiftKey, clamp ? growLimit(drag.box, labelDots(state.doc)) : null);
    }
    redraw();
  });
  const end = () => {
    if (!drag) return;
    drag = null;
    changed({ props: true });
  };
  view.addEventListener("pointerup", end);
  view.addEventListener("pointercancel", end);

  view.addEventListener("keydown", (e) => {
    const o = state.selected && obj(state.selected);
    if (!o) return;
    const step = e.shiftKey ? DOTS_PER_MM : 1;
    const moves = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (moves[e.key]) {
      let [dx, dy] = moves[e.key];
      const b = state.render?.boxes.get(o.id);
      if (settings.clamp && !e.altKey && b) ({ dx, dy } = clampMove(b, dx, dy, labelDots(state.doc)));
      o.x += dx;
      o.y += dy;
      changed({ props: true });
      e.preventDefault();
    } else if (e.key === "Delete" || e.key === "Backspace") {
      removeSelected();
      e.preventDefault();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "d") {
      duplicateSelected();
      e.preventDefault();
    }
  });
}

/** limit: 가장자리에 막히게 할 때 늘릴 수 있는 최대량 {dx, dy} (없으면 제한 없음) */
function resizeObject(o, orig, box, dx, dy, freeAspect, limit = null) {
  const min = 8;
  if (limit) {
    dx = Math.min(dx, limit.dx);
    dy = Math.min(dy, limit.dy);
  }
  switch (o.type) {
    case "qr": {
      // 정사각형이라 가로/세로 중 여유가 적은 쪽까지만 키운다.
      // 그려지는 크기는 모듈 칸 단위로 내림되어 o.size 보다 작으므로, 그려진 크기(box.w) 기준으로 계산한다.
      let grow = Math.max(dx, dy);
      if (limit) grow = Math.min(grow, limit.dx, limit.dy);
      o.size = Math.max(16, box.w + grow);
      break;
    }
    case "text": {
      const h = Math.max(min, box.h + dy);
      o.size = Math.max(8, Math.round((orig.size * h) / box.h));
      if (orig.w > 0) o.w = Math.max(min, orig.w + dx);
      break;
    }
    case "image":
      if (freeAspect) {
        o.w = Math.max(min, orig.w + dx);
        o.h = Math.max(min, orig.h + dy);
      } else {
        // 비율 유지: 가로와 세로 제한을 모두 지키는 폭
        let w = orig.w + dx;
        if (limit) w = Math.min(w, Math.floor(((orig.h + limit.dy) * orig.w) / orig.h));
        o.w = Math.max(min, w);
        o.h = Math.max(min, Math.round((o.w * orig.h) / orig.w));
      }
      break;
    default:
      o.w = Math.max(min, orig.w + dx);
      o.h = Math.max(min, orig.h + dy);
  }
}

function addObject(type) {
  const o = makeObject(type, state.doc);
  state.doc.objects.push(o);
  select(o.id);
  changed({ props: true });
  if (type === "image") pickImage(o);
}

function removeSelected() {
  const i = state.doc.objects.findIndex((o) => o.id === state.selected);
  if (i < 0) return;
  state.doc.objects.splice(i, 1);
  state.selected = null;
  changed({ props: true });
}

function duplicateSelected() {
  const o = obj(state.selected);
  if (!o) return;
  const c = { ...JSON.parse(JSON.stringify(o)), id: newId(), x: o.x + 8, y: o.y + 8 };
  state.doc.objects.push(c);
  select(c.id);
  changed({ props: true });
}

function moveLayer(dir) {
  const a = state.doc.objects;
  const i = a.findIndex((o) => o.id === state.selected);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= a.length) return;
  [a[i], a[j]] = [a[j], a[i]];
  changed();
}

// ------------------------------------------------------------------ 속성 패널
function field(label, html) {
  return `<label>${label}</label>${html}`;
}
const num = (prop, v, attrs = "") => `<input type="number" data-prop="${prop}" value="${v ?? 0}" ${attrs}>`;
const chk = (prop, v) => `<input type="checkbox" data-prop="${prop}" ${v ? "checked" : ""}>`;
const sel = (prop, v, opts) =>
  `<select data-prop="${prop}">${opts.map(([t, val]) => `<option value="${val}" ${String(val) === String(v) ? "selected" : ""}>${t}</option>`).join("")}</select>`;
const area = (prop, v) => `<textarea data-prop="${prop}" spellcheck="false">${escapeHtml(v ?? "")}</textarea>`;

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

const TYPE_NAMES = { text: "텍스트", qr: "QR", barcode: "바코드", image: "이미지", box: "상자/선" };

function renderProps() {
  const el = $("props");
  const o = state.selected && obj(state.selected);
  if (!o) { el.innerHTML = `<p class="muted">객체를 선택하세요.</p>`; return; }
  let h = `<div class="formgrid">` + field("종류", `<span>${TYPE_NAMES[o.type]}</span>`) + field("x", num("x", o.x)) + field("y", num("y", o.y));
  const sensitive = o.sensitive;
  switch (o.type) {
    case "text":
      h += field("내용", sensitive ? `<span class="muted">(숨김)</span>` : area("text", o.text));
      h += field("글꼴", sel("font", o.font, FONTS));
      h += field("크기", num("size", o.size, 'min="6" max="400"'));
      h += field("굵게", chk("bold", o.bold));
      h += field("정렬", sel("align", o.align, [["왼쪽", "left"], ["가운데", "center"], ["오른쪽", "right"]]));
      h += field("상자 폭", num("w", o.w, 'min="0"') + ` <span class="small muted">0 = 자동</span>`);
      h += field("폭에 맞춤", chk("fit", o.fit) + ` <span class="small muted">상자 폭보다 길면 글자를 줄임</span>`);
      break;
    case "qr":
      h += field("값", sensitive ? `<span class="muted">(숨김)</span>` : area("value", o.value));
      h += field("크기", num("size", o.size, 'min="16"'));
      h += field("오류 복원", sel("ecc", o.ecc, [["L (7%)", "L"], ["M (15%)", "M"], ["Q (25%)", "Q"], ["H (30%)", "H"]]));
      break;
    case "barcode":
      h += field("값", area("value", o.value));
      h += field("형식", sel("format", o.format, [["CODE128", "CODE128"], ["EAN-13", "EAN13"], ["EAN-8", "EAN8"], ["UPC-A", "UPC"], ["CODE39", "CODE39"], ["ITF-14", "ITF14"]]));
      h += field("최대 폭", num("w", o.w, 'min="8"'));
      h += field("높이", num("h", o.h, 'min="8"'));
      h += field("글자 표시", chk("showText", o.showText));
      break;
    case "image":
      h += field("파일", `<button data-action="pick">이미지 선택</button>`);
      h += field("폭", num("w", o.w, 'min="8"'));
      h += field("높이", num("h", o.h, 'min="8"'));
      h += field("디더링", chk("dither", o.dither) + ` <span class="small muted">사진/그라데이션</span>`);
      h += field("기준값", `<input type="range" min="10" max="245" data-prop="threshold" value="${o.threshold ?? 128}">`);
      break;
    case "box":
      h += field("폭", num("w", o.w, 'min="1"'));
      h += field("높이", num("h", o.h, 'min="1"'));
      h += field("선 두께", num("line", o.line, 'min="1" max="40"'));
      h += field("채우기", chk("fill", o.fill));
      break;
  }
  h += `</div>`;
  if (sensitive) h += `<p class="sens">민감 정보(PIN): 화면에 표시하지 않고, 저장/내보내기 시 값이 비워집니다.</p>`;
  const err = state.render?.errors.get(o.id);
  if (err) h += `<p class="sens">오류: ${escapeHtml(err)}</p>`;
  const used = placeholders(o.text ?? o.value ?? "");
  if (used.length) h += `<p class="hint">CSV 열: ${used.map(escapeHtml).join(", ")}</p>`;
  h += `<h3 class="subhead">라벨 기준 정렬</h3>
    <div class="align-grid">
      <button data-align="left" title="왼쪽">⇤ 왼쪽</button>
      <button data-align="hcenter" title="가로 가운데">↔ 가운데</button>
      <button data-align="right" title="오른쪽">오른쪽 ⇥</button>
      <button data-align="top" title="위">⤒ 위</button>
      <button data-align="vcenter" title="세로 가운데">↕ 가운데</button>
      <button data-align="bottom" title="아래">⤓ 아래</button>
    </div>
    <label class="small"><input type="checkbox" data-setting="alignMargin" ${settings.alignMargin ? "checked" : ""}>
      가장자리 정렬 시 2 mm 여백 두기</label>`;
  h += `<div class="props-actions">
      <button data-action="up" title="앞으로">▲</button><button data-action="down" title="뒤로">▼</button>
      <button data-action="dup" title="복제 (Ctrl+D)">복제</button><button data-action="del" title="삭제 (Delete)">삭제</button></div>`;
  el.innerHTML = h;
}

/** 선택한 객체를 라벨 기준으로 정렬 (실제로 그려진 크기 기준) */
function alignSelected(kind) {
  const o = state.selected && obj(state.selected);
  const b = o && state.render?.boxes.get(o.id);
  if (!b) return;
  const { dx, dy } = alignDelta(b, labelDots(state.doc), kind, settings.alignMargin ? ALIGN_MARGIN : 0);
  o.x += dx;
  o.y += dy;
  changed({ props: true });
}

function initProps() {
  const el = $("props");
  el.addEventListener("input", (e) => {
    const t = e.target;
    if (t.dataset.setting) {
      settings[t.dataset.setting] = t.checked;
      saveSettings();
      return;
    }
    const prop = t.dataset.prop;
    const o = state.selected && obj(state.selected);
    if (!prop || !o) return;
    let v = t.type === "checkbox" ? t.checked : t.type === "number" || t.type === "range" ? Number(t.value) : t.value;
    if (t.type === "number" && (t.value === "" || Number.isNaN(v))) return; // 입력 중 ("-" 등)
    // 가장자리에 막히게: x/y 입력도 그려진 영역이 라벨 안에 있도록 맞춘다
    if ((prop === "x" || prop === "y") && settings.clamp) {
      const b = state.render?.boxes.get(o.id);
      if (b) {
        const clamped = clampCoord(v, prop, b, prop === "x" ? b.x : b.y, labelDots(state.doc));
        if (clamped !== v) { v = clamped; t.value = String(v); }
      }
    }
    o[prop] = v;
    changed();
  });
  el.addEventListener("click", (e) => {
    const align = e.target.closest?.("[data-align]")?.dataset.align;
    if (align) return alignSelected(align);
    const a = e.target.dataset?.action;
    const o = state.selected && obj(state.selected);
    if (!a || !o) return;
    if (a === "del") removeSelected();
    else if (a === "dup") duplicateSelected();
    else if (a === "up") moveLayer(1);
    else if (a === "down") moveLayer(-1);
    else if (a === "pick") pickImage(o);
  });
}

// ------------------------------------------------------------------ 이미지
function pickImage(o) {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = "image/*";
  input.onchange = async () => {
    const f = input.files?.[0];
    if (!f) return;
    try {
      const src = await downscaleToDataUrl(f, 1000);
      const img = await loadImage(src);
      const { width, height } = labelDots(state.doc);
      const scale = Math.min((width - 32) / img.width, (height - 32) / img.height, 1);
      o.src = src;
      o.w = Math.max(8, Math.round(img.width * scale));
      o.h = Math.max(8, Math.round(img.height * scale));
      changed({ props: true });
    } catch (e) {
      log(e.message, true);
    }
  };
  input.click();
}

/** 큰 사진은 저장 공간을 아끼기 위해 긴 변 maxSide 로 줄여 PNG data URL 로 */
async function downscaleToDataUrl(file, maxSide) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error("이미지를 읽을 수 없습니다")); i.src = url; });
    const s = Math.min(1, maxSide / Math.max(img.width, img.height));
    const c = document.createElement("canvas");
    c.width = Math.round(img.width * s);
    c.height = Math.round(img.height * s);
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL("image/png");
  } finally {
    URL.revokeObjectURL(url);
  }
}

// ------------------------------------------------------------------ UG1
function initUg1() {
  $("btnUg1").addEventListener("click", () => {
    const input = $("ug1Input");
    try {
      const objs = ug1Objects(input.value, state.doc, textInk);
      if (state.doc.objects.length && !confirm("지금 라벨의 객체를 지우고 우산 QR 라벨로 바꿀까요?")) return;
      if (sizeKey() !== "40x30") log("우산 QR 라벨은 40 × 30 mm 기준으로 배치됩니다. 크기를 확인하세요.");
      state.doc.objects = objs;
      state.selected = null;
      input.value = "";
      changed({ props: true });
      log("우산 QR 라벨을 만들었습니다. (PIN 은 저장되지 않습니다)");
    } catch (e) {
      log(e.message, true);
    }
  });
}

// ------------------------------------------------------------------ 템플릿
function templates() { return store.get(KEY.tpl, {}); }

function refreshTplList(selectName) {
  const list = $("tplList");
  list.innerHTML = "";
  for (const name of Object.keys(templates()).sort()) list.add(new Option(name, name));
  if (selectName) list.value = selectName;
}

function initTemplates() {
  refreshTplList();
  $("btnTplSave").addEventListener("click", () => {
    const name = $("tplName").value.trim() || $("tplList").value;
    if (!name) return log("템플릿 이름을 입력하세요", true);
    const all = templates();
    if (all[name] && !confirm(`'${name}' 을(를) 덮어쓸까요?`)) return;
    all[name] = sanitizeForStorage(state.doc);
    if (store.set(KEY.tpl, all)) { refreshTplList(name); log(`템플릿 저장: ${name}`); }
  });
  const load = () => {
    const name = $("tplList").value;
    const t = name && templates()[name];
    if (!t) return;
    try {
      state.doc = validateDoc(JSON.parse(JSON.stringify(t)));
      state.selected = null;
      $("tplName").value = name;
      syncPresetUi();
      changed({ props: true });
      log(`템플릿 불러옴: ${name}`);
    } catch (e) { log(e.message, true); }
  };
  $("btnTplLoad").addEventListener("click", load);
  $("tplList").addEventListener("dblclick", load);
  $("btnTplDelete").addEventListener("click", () => {
    const name = $("tplList").value;
    if (!name || !confirm(`'${name}' 템플릿을 삭제할까요?`)) return;
    const all = templates();
    delete all[name];
    store.set(KEY.tpl, all);
    refreshTplList();
  });
  $("btnExport").addEventListener("click", () => {
    const name = ($("tplName").value.trim() || "label").replace(/[\\/:*?"<>|]/g, "_");
    const blob = new Blob([JSON.stringify(sanitizeForStorage(state.doc), null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${name}.x2label.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
  $("btnImport").addEventListener("click", () => $("importFile").click());
  $("importFile").addEventListener("change", async (e) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    try {
      state.doc = validateDoc(JSON.parse(await f.text()));
      state.selected = null;
      $("tplName").value = f.name.replace(/\.x2label\.json$|\.json$/i, "");
      syncPresetUi();
      changed({ props: true });
      log(`가져옴: ${f.name}`);
    } catch (err) { log("가져오기 실패: " + err.message, true); }
  });
  $("btnClear").addEventListener("click", () => {
    if (!state.doc.objects.length || !confirm("라벨의 모든 객체를 지울까요?")) return;
    state.doc.objects = [];
    state.selected = null;
    changed({ props: true });
  });
}

// ------------------------------------------------------------------ CSV
function initCsv() {
  $("btnCsv").addEventListener("click", () => $("csvFile").click());
  $("csvFile").addEventListener("change", async (e) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    try {
      const csv = parseCsv(await f.text());
      if (!csv.records.length) throw new Error("데이터 행이 없습니다");
      state.csv = csv;
      state.rowIdx = 0;
      $("csvInfo").textContent = `${f.name}: ${csv.records.length} 행, 열: ${csv.headers.join(", ")}`;
      updateCsvUi();
      changed();
      log(`CSV 열기: ${csv.records.length} 행`);
    } catch (err) { log("CSV 읽기 실패: " + err.message, true); }
  });
  $("btnCsvClear").addEventListener("click", () => {
    state.csv = null;
    $("csvInfo").textContent = "";
    updateCsvUi();
    changed();
  });
  $("csvPrev").addEventListener("click", () => { state.rowIdx = Math.max(0, state.rowIdx - 1); updateCsvUi(); redraw(); });
  $("csvNext").addEventListener("click", () => { state.rowIdx = Math.min(state.csv.records.length - 1, state.rowIdx + 1); updateCsvUi(); redraw(); });
}

function updateCsvUi() {
  const has = !!state.csv;
  $("csvNav").hidden = !has;
  $("csvAllWrap").hidden = !has;
  $("btnCsvClear").disabled = !has;
  if (has) $("csvPos").textContent = `${state.rowIdx + 1} / ${state.csv.records.length}`;
}

// ------------------------------------------------------------------ 프린터
function setStatus(text, kind = "") {
  const chip = $("printerStatus");
  chip.textContent = text;
  chip.className = "chip " + kind;
}

function updatePrinterButtons() {
  const c = printer.connected;
  const busy = state.printing || state.connecting;
  $("btnConnect").textContent = c ? "연결 끊기" : "프린터 연결";
  $("btnConnect").disabled = busy;
  $("btnChoose").disabled = busy;
  $("portSelect").disabled = busy;
  $("btnPorts").disabled = busy;
  $("btnInfo").disabled = !c || busy;
  // 인쇄 버튼은 끊겨 있어도 누를 수 있다 (기억한 포트로 다시 연결한 뒤 인쇄)
  $("btnPrint").disabled = busy;
  $("btnCalib").disabled = busy;
  $("btnFeed").disabled = busy;
  $("btnCancel").hidden = !state.printing;
}

/** 기억한 포트: 브라우저가 권한을 기억하는 포트 중 마지막에 쓴 것 (없으면 첫 번째) */
async function rememberedPort() {
  if (DESKTOP) return $("portSelect").value || null;
  const ports = await X2Printer.grantedPorts();
  if (!ports.length) return null;
  const want = settings.portInfo;
  return ports.find((p) => JSON.stringify(p.getInfo()) === want) ?? ports[0];
}

/**
 * 프린터에 연결한다.
 * choose: 브라우저 선택 창으로 고른다 (버튼 클릭 안에서만 가능)
 * quiet: 기억한 포트가 없거나 실패해도 선택 창을 띄우지 않고 조용히 false
 */
async function connectPrinter({ choose = false, quiet = false } = {}) {
  if (printer.connected && !choose) return true;
  if (state.connecting) return false;
  state.connecting = true;
  updatePrinterButtons();
  try {
    if (printer.connected) await printer.disconnect();
    let port = choose ? null : await rememberedPort();
    if (!port && quiet) return false;
    if (!port && DESKTOP) {
      log("프린터 포트가 없습니다. Windows 에서 X2 를 블루투스로 페어링한 뒤 ↻ 를 누르세요.", true);
      return false;
    }
    setStatus("연결 중…");
    const opened = await printer.connect(port ?? undefined); // undefined -> 선택 창
    if (DESKTOP) {
      settings.portName = opened;
      log(`${opened} 에 연결했습니다`);
    } else {
      settings.portInfo = JSON.stringify(opened.getInfo());
      log(port ? "기억한 프린터 포트에 연결했습니다" : "프린터 포트를 열었습니다");
    }
    saveSettings();
    await refreshInfo();
    return true;
  } catch (e) {
    setStatus("연결 안 됨", quiet ? "" : "err");
    if (e?.name === "NotFoundError") return false; // 선택 창에서 취소
    const reason = String(e?.message ?? e).replace(/[.\s]+$/, "");
    const busyPort = /거부|denied|in use|사용 중/i.test(reason);
    const hint = busyPort
      ? "다른 프로그램(브라우저의 X2 라벨 탭 등)이 이 포트를 쓰고 있습니다. 그쪽 연결을 끊고 다시 시도하세요."
      : "폰의 Marklife 앱을 종료하고 프린터 전원을 확인하세요.";
    const msg = `${quiet ? "자동 연결 실패" : "연결 실패"}: ${reason}. ${hint}`;
    log(msg, !quiet);
    return false;
  } finally {
    state.connecting = false;
    updatePrinterButtons();
  }
}

async function refreshInfo() {
  try {
    const i = await printer.info();
    const parts = [i.status.text];
    if (i.battery != null) parts.push(`배터리 ${i.battery}%`);
    if (i.firmware) parts.push(i.firmware);
    setStatus(parts.join(" · "), i.status.ok ? "ok" : "err");
    return i;
  } catch (e) {
    setStatus("오류", "err");
    log(e.message, true);
    return null;
  }
}

/** 데스크톱 앱: 포트 목록을 다시 읽는다. 마지막에 쓴 포트, 없으면 X2 프린터를 고른다. */
async function refreshPorts() {
  const sel = $("portSelect");
  let ports = [];
  try {
    ports = await TauriPrinter.listPorts();
  } catch (e) {
    log(`포트 목록을 읽지 못했습니다: ${e?.message ?? e}`, true);
  }
  const keep = printer.connected ? printer.portName : (sel.value || settings.portName);
  sel.replaceChildren(...ports.map((p) => new Option(TauriPrinter.portLabel(p), p.name)));
  if (!ports.length) sel.append(new Option("COM 포트 없음", ""));
  const pick =
    ports.find((p) => p.name === keep) ?? ports.find((p) => p.x2) ?? ports.find((p) => !p.incoming) ?? ports[0];
  sel.value = pick?.name ?? "";
}

function initPrinter() {
  if (DESKTOP) {
    $("btnChoose").hidden = true;
    $("portSelect").hidden = false;
    $("btnPorts").hidden = false;
    $("btnPorts").addEventListener("click", refreshPorts);
    $("portSelect").addEventListener("change", async () => {
      const name = $("portSelect").value;
      if (!name) return;
      settings.portName = name;
      saveSettings();
      // 연결 중에 다른 포트를 고르면 그 포트로 바꿔 연결한다
      if (printer.connected && printer.portName !== name) {
        await printer.disconnect();
        await connectPrinter();
      }
    });
  }
  if (!DESKTOP && !X2Printer.supported()) {
    $("unsupported").hidden = false;
    for (const id of ["btnConnect", "btnChoose", "btnPrint", "btnCalib", "btnFeed"]) $(id).disabled = true;
    return;
  }
  printer.onDisconnect = () => {
    setStatus("연결 끊김", "err");
    log("프린터 연결이 끊어졌습니다. 인쇄를 누르면 다시 연결합니다.", true);
    updatePrinterButtons();
  };
  $("btnConnect").addEventListener("click", async () => {
    if (printer.connected) {
      await printer.disconnect();
      setStatus("연결 안 됨");
      updatePrinterButtons();
    } else {
      await connectPrinter(); // 기억한 포트가 없으면 선택 창
    }
  });
  $("btnChoose").addEventListener("click", () => connectPrinter({ choose: true }));
  $("autoConnect").checked = settings.autoConnect;
  $("autoConnect").addEventListener("change", (e) => { settings.autoConnect = e.target.checked; saveSettings(); });
  $("btnInfo").addEventListener("click", refreshInfo);
  $("btnPrint").addEventListener("click", () => printLabels());
  $("btnCalib").addEventListener("click", () => printLabels({ calibrate: true }));
  $("btnFeed").addEventListener("click", () => printLabels({ feed: true }));
  $("btnCancel").addEventListener("click", () => { state.cancel = true; log("현재 장이 끝나면 멈춥니다"); });
  updatePrinterButtons();
  // 앱을 열 때 기억한 포트로 자동 연결 (선택 창은 띄우지 않음)
  const ready = DESKTOP ? refreshPorts() : Promise.resolve();
  ready.then(() => {
    // 데스크톱: 한 번도 연결한 적 없으면 X2 로 보이는 포트에만 자동 연결
    if (!settings.autoConnect) return;
    if (DESKTOP && !settings.portName && !$("portSelect").selectedOptions[0]?.text.includes("X2")) return;
    connectPrinter({ quiet: true });
  });
}

/**
 * 위치 확인용 눈금 라벨.
 * 인쇄할 때 위치 보정(오프셋)으로 이미지를 옮기므로, 가장자리 0~1 도트에 그리면 잘려 나간다.
 * 그래서 테두리는 가장자리에서 4 도트(0.5 mm) 안쪽, 2 mm 안전 영역은 점선으로 그린다.
 * 네 변에서 테두리까지의 여백이 비슷하면 보정이 맞는 것이다.
 */
function calibrationCanvas() {
  const { width, height } = labelDots(state.doc);
  const c = document.createElement("canvas");
  c.width = width; c.height = height;
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = "#000";
  const inset = 4;
  ctx.fillRect(inset, inset, width - 2 * inset, 2); ctx.fillRect(inset, height - inset - 2, width - 2 * inset, 2);
  ctx.fillRect(inset, inset, 2, height - 2 * inset); ctx.fillRect(width - inset - 2, inset, 2, height - 2 * inset);
  const safe = 2 * DOTS_PER_MM; // 2 mm 안전 영역 (점선)
  for (let x = safe; x < width - safe; x += 6) { ctx.fillRect(x, safe, 3, 1); ctx.fillRect(x, height - safe, 3, 1); }
  for (let y = safe; y < height - safe; y += 6) { ctx.fillRect(safe, y, 1, 3); ctx.fillRect(width - safe, y, 1, 3); }
  // 눈금은 모두 테두리 안쪽에서 시작한다 (테두리 밖으로 나가면 위치를 잴 수 없다).
  // 숫자는 이미지 왼쪽/위 끝에서의 mm.
  const inner = inset + 2;
  ctx.font = "bold 18px Arial";
  for (let mm = 1; mm * DOTS_PER_MM < width - inner; mm++) {
    const x = mm * DOTS_PER_MM, long = mm % 5 === 0, len = long ? 28 : 12;
    ctx.fillRect(x, inner, long ? 2 : 1, len);
    ctx.fillRect(x, height - inner - len, long ? 2 : 1, len);
    if (long && x < width - 20) ctx.fillText(String(mm), x - (mm < 10 ? 5 : 10), inner + 48);
  }
  for (let mm = 5; mm * DOTS_PER_MM < height - inner; mm += 5) {
    ctx.fillRect(inner, mm * DOTS_PER_MM, 16, 2);
    if (mm >= 10 && mm * DOTS_PER_MM < height - 36) ctx.fillText(String(mm), inner + 20, mm * DOTS_PER_MM + 7);
  }
  ctx.fillText("TOP", width / 2 - 18, inner + 74);
  return c;
}

/**
 * calibrate: 위치 확인용 눈금 라벨 한 장
 * feed: 빈 라벨 한 장 (전원 버튼을 짧게 누른 것과 같다. X2 에는 이미지 없이 이송하는 명령이 없다)
 */
async function printLabels({ calibrate = false, feed = false } = {}) {
  if (state.printing) return;
  const { width, height } = labelDots(state.doc);
  const copies = feed ? 1 : Math.min(99, Math.max(1, Number($("copies").value) || 1));
  const rows = feed ? [] : !calibrate && state.csv && $("csvAll").checked ? state.csv.records : [currentRow()];

  // 미리 모두 그려서 오류가 없는지 확인한다
  if (!feed) await preloadImages(state.doc);
  const canvases = feed ? [null] : [];
  for (const row of rows) {
    if (calibrate) { canvases.push(calibrationCanvas()); continue; }
    const r = renderDoc(state.doc, { row });
    if (r.errors.size) {
      const [id, msg] = [...r.errors][0];
      select(id);
      return log(`인쇄할 수 없습니다: ${msg}`, true);
    }
    canvases.push(r.canvas);
  }
  const labels = canvases.flatMap((c) => Array(copies).fill(c));

  // 끊겨 있으면 기억한 포트로 다시 연결 (기억한 포트가 없으면 선택 창)
  if (!printer.connected && !(await connectPrinter())) return log("프린터에 연결되어 있지 않아 인쇄하지 않습니다", true);
  let info = await refreshInfo();
  if (!info?.status.ok) {
    // 막 깨어났거나 앞 작업의 응답이 늦게 온 경우가 있어 한 번 더 물어본다
    await new Promise((r) => setTimeout(r, 500));
    info = await refreshInfo();
  }
  if (!info?.status.ok) {
    const why = info?.status.text ?? "상태 조회 실패";
    const hint = why === "응답 없음" ? " 프린터가 꺼졌거나 잠들었을 수 있습니다. 전원 버튼을 눌러 깨운 뒤 다시 인쇄하세요." : "";
    return log(`프린터 상태가 정상이 아니라 인쇄하지 않습니다: ${why}.${hint}`, true);
  }

  state.printing = true;
  state.cancel = false;
  updatePrinterButtons();
  const prog = $("progress");
  prog.hidden = false;
  prog.max = labels.length;
  prog.value = 0;
  const { x: ox, y: oy } = offsets();
  const dd = DENSITY_LEVELS[settings.density] ?? 8;
  try {
    for (let i = 0; i < labels.length; i++) {
      if (state.cancel) { log(`취소: ${i} / ${labels.length} 장 인쇄`); break; }
      const mask = labels[i] ? shiftMask(canvasToMask(labels[i]), width, height, ox, oy) : new Uint8Array(width * height);
      const raster = rasterCommand(packBits(mask, width, height), height);
      const job = buildX2Job(raster, { densityValue: dd, index: i, total: labels.length });
      const ok = await printer.printJob(job);
      prog.value = i + 1;
      if (!ok) { log(`${i + 1} 번째 장: 인쇄 완료 신호가 오지 않았습니다. 용지와 프린터를 확인하세요.`, true); break; }
      if (i === labels.length - 1) log(feed ? "빈 칸 이송 완료 (다음 라벨 앞에서 멈춤)" : `인쇄 완료: ${labels.length} 장`);
    }
  } catch (e) {
    log("인쇄 오류: " + e.message, true);
  } finally {
    state.printing = false;
    prog.hidden = true;
    updatePrinterButtons();
  }
}

// ------------------------------------------------------------------ 기타 설정
function initSettings() {
  $("zoom").value = settings.zoom;
  $("zoom").addEventListener("input", (e) => { settings.zoom = Number(e.target.value); saveSettings(); paint(); });
  $("mono").addEventListener("change", (e) => { state.mono = e.target.checked; paint(); });
  $("clamp").checked = settings.clamp;
  $("clamp").addEventListener("change", (e) => { settings.clamp = e.target.checked; saveSettings(); });
  $("density").value = settings.density;
  $("density").addEventListener("change", (e) => { settings.density = Number(e.target.value); saveSettings(); });
  const off = () => {
    settings.offsets[sizeKey()] = { x: Number($("offX").value) || 0, y: Number($("offY").value) || 0 };
    saveSettings();
  };
  $("offX").addEventListener("change", off);
  $("offY").addEventListener("change", off);
  document.querySelectorAll("[data-add]").forEach((b) => b.addEventListener("click", () => addObject(b.dataset.add)));
}

// ------------------------------------------------------------------ 시작
function checkVersion() {
  $("appVersion").textContent = `v${APP_VERSION}`;
  const htmlVersion = document.querySelector('meta[name="app-version"]')?.content;
  if (htmlVersion && htmlVersion !== APP_VERSION) {
    log(`화면(${htmlVersion})과 코드(${APP_VERSION}) 버전이 다릅니다. 예전 파일이 남아 있으니 Ctrl+Shift+R 로 새로고침하세요.`, true);
  }
}

checkVersion();
initPresets();
initSettings();
initPointer();
initProps();
initUg1();
initTemplates();
initCsv();
initPrinter();
redraw();
if (typeof qrcode === "undefined" || typeof JsBarcode === "undefined") {
  log("QR/바코드 라이브러리를 불러오지 못했습니다. 인터넷 연결을 확인하거나 README 의 오프라인 방법을 쓰세요.", true);
}
