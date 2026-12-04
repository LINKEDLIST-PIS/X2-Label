// Web Serial 로 X2 와 통신한다 (Windows: 블루투스 페어링 후 생기는 "표준 Bluetooth에서 직렬 링크" COM 포트).
import { QUERY, PRINT_DONE, parseStatus, parseBattery, parseAscii } from "./protocol.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class X2Printer {
  constructor() {
    this.port = null;
    this.writer = null;
    this.reader = null;
    this.rx = [];
    this.closing = false;
    this.onDisconnect = null;
  }

  static supported() {
    return typeof navigator !== "undefined" && "serial" in navigator;
  }

  get connected() {
    return !!this.writer;
  }

  /** 이미 권한을 준 포트 목록 (다시 열 때 선택 창 없이) */
  static async grantedPorts() {
    return X2Printer.supported() ? navigator.serial.getPorts() : [];
  }

  async connect(port) {
    this.port = port ?? (await navigator.serial.requestPort());
    await this.port.open({ baudRate: 115200, bufferSize: 16384 });
    this.closing = false;
    this.writer = this.port.writable.getWriter();
    this.port.addEventListener?.("disconnect", () => this._lost());
    this._readLoop();
    return this.port;
  }

  async _readLoop() {
    while (this.port?.readable && !this.closing) {
      this.reader = this.port.readable.getReader();
      try {
        for (;;) {
          const { value, done } = await this.reader.read();
          if (done) break;
          if (value) for (const b of value) this.rx.push(b);
        }
      } catch {
        break;
      } finally {
        this.reader.releaseLock();
      }
    }
    if (!this.closing) this._lost();
  }

  _lost() {
    this.writer = null;
    this.onDisconnect?.();
  }

  async disconnect() {
    this.closing = true;
    try { await this.reader?.cancel(); } catch {}
    try { this.writer?.releaseLock(); } catch {}
    try { await this.port?.close(); } catch {}
    this.writer = null;
  }

  async write(bytes, chunk = 512, delayMs = 20) {
    if (!this.writer) throw new Error("프린터가 연결되어 있지 않습니다");
    for (let i = 0; i < bytes.length; i += chunk) {
      await this.writer.write(bytes.subarray(i, i + chunk));
      if (delayMs) await sleep(delayMs);
    }
  }

  async query(cmd, waitMs = 700) {
    this.rx = [];
    await this.write(Uint8Array.from(cmd), 64, 0);
    await sleep(waitMs);
    return Uint8Array.from(this.rx);
  }

  async info() {
    const status = parseStatus(await this.query(QUERY.status));
    const battery = parseBattery(await this.query(QUERY.battery));
    const firmware = parseAscii(await this.query(QUERY.firmware));
    return { status, battery, firmware };
  }

  /** 작업 하나를 보내고 인쇄 완료(0xAA)를 기다린다. 시간 안에 안 오면 false. */
  async printJob(job, timeoutMs = 20000) {
    this.rx = [];
    await this.write(job);
    const t0 = Date.now();
    while (Date.now() - t0 < timeoutMs) {
      if (this.rx.includes(PRINT_DONE)) return true;
      await sleep(100);
    }
    return false;
  }
}
