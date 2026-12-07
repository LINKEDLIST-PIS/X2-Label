// Marklife X2 인쇄 프로토콜 (공식 Marklife 앱 X2Protocol, 프로토콜 번호 9 분석 결과)
// 자세한 내용은 PROTOCOL.md. 브라우저와 Node 양쪽에서 쓴다 (DOM 의존 없음).

export const DOTS_PER_MM = 8; // 203 dpi

/** 앱의 농도 단계(1~5) -> 1F 70 02 DD 의 DD 값 */
export const DENSITY_LEVELS = { 1: 2, 2: 5, 3: 8, 4: 11, 5: 15 };

export const QUERY = {
  status: [0x10, 0xff, 0x40], // 00 = 정상, FF xx = 오류
  battery: [0x10, 0xff, 0x50, 0xf1], // 00 64 = 100%
  firmware: [0x10, 0xff, 0x20, 0xf1], // ASCII "V1.5.2"
  serial: [0x10, 0xff, 0x20, 0xf2], // ASCII + 00
};

export const STATUS_CODES = { 0x01: "용지 없음", 0x02: "덮개 열림", 0x03: "과열", 0x04: "배터리 부족", 0x05: "덮개 닫힘" };

/** 인쇄 완료 시 프린터가 보내는 바이트 */
export const PRINT_DONE = 0xaa;

const PAPER_GAP = [0x1f, 0x80, 0x02, 0x20];
const ENABLE = [0x1f, 0xc0, 0x01, 0x00];
const STOP = [0x1f, 0xc0, 0x01, 0x01];
const density = (dd) => [0x1f, 0x70, 0x02, dd & 0xff];
const adjustPosition = (n) => [0x1f, 0x11, n & 0xff];
const location = (a, b) => [0x1f, 0x12, a & 0xff, b & 0xff];

/**
 * 흑백 마스크(1 = 검정)를 1bpp 로 묶는다. MSB 먼저, 줄마다 바이트 경계로 채움.
 * @param {Uint8Array} black 길이 width*height, 0 또는 1
 */
export function packBits(black, width, height) {
  const bytesPerRow = Math.ceil(width / 8);
  const data = new Uint8Array(bytesPerRow * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (black[y * width + x]) data[y * bytesPerRow + (x >> 3)] |= 0x80 >> (x & 7);
    }
  }
  return { bytesPerRow, data };
}

/**
 * 마스크를 (dx, dy) 도트만큼 옮긴다. 음수면 왼쪽/위. 밖으로 나간 부분은 버린다.
 */
export function shiftMask(black, width, height, dx, dy) {
  if (!dx && !dy) return black;
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const sy = y - dy;
    if (sy < 0 || sy >= height) continue;
    for (let x = 0; x < width; x++) {
      const sx = x - dx;
      if (sx >= 0 && sx < width) out[y * width + x] = black[sy * width + sx];
    }
  }
  return out;
}

/** 1D 76 30 00 WL WH HL HH + 데이터 */
export function rasterCommand({ bytesPerRow, data }, height) {
  const head = [0x1d, 0x76, 0x30, 0x00, bytesPerRow & 0xff, (bytesPerRow >> 8) & 0xff, height & 0xff, (height >> 8) & 0xff];
  const out = new Uint8Array(head.length + data.length);
  out.set(head, 0);
  out.set(data, head.length);
  return out;
}

/**
 * 간격 라벨 한 장의 작업 (앱 X2Protocol.getData 순서).
 * index: 이번 장 번호(0 부터), total: 이번 작업의 전체 장 수.
 */
export function buildX2Job(raster, { densityValue = 8, index = 0, total = 1 } = {}) {
  const parts = [PAPER_GAP];
  if (index === 0) parts.push(density(densityValue));
  parts.push(ENABLE);
  if (index === 0) parts.push(adjustPosition(81));
  const pre = parts.flat();
  const post = [...location(32, 0), ...STOP, ...adjustPosition(index === total - 1 ? 80 : 96)];
  const out = new Uint8Array(pre.length + raster.length + post.length);
  out.set(pre, 0);
  out.set(raster, pre.length);
  out.set(post, pre.length + raster.length);
  return out;
}

export function parseStatus(bytes) {
  // 앞 작업의 인쇄 완료(AA)가 늦게 와서 응답 앞에 붙는 경우가 있다
  let i = 0;
  while (bytes && i < bytes.length && bytes[i] === PRINT_DONE) i++;
  bytes = bytes ? Uint8Array.from(bytes).subarray(i) : bytes;
  if (!bytes || !bytes.length) return { ok: false, text: "응답 없음" };
  if (bytes[0] === 0x00) return { ok: true, text: "정상" };
  if (bytes[0] === 0xff && bytes.length > 1) {
    return { ok: false, text: STATUS_CODES[bytes[1]] ?? `알 수 없음 0x${bytes[1].toString(16)}` };
  }
  return { ok: false, text: "응답 " + toHex(bytes) };
}

export function parseBattery(bytes) {
  return bytes && bytes.length >= 2 ? bytes[bytes.length - 1] : null;
}

export function parseAscii(bytes) {
  if (!bytes || !bytes.length) return null;
  return String.fromCharCode(...bytes.filter((b) => b >= 0x20 && b < 0x7f));
}

export function toHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join(" ");
}
