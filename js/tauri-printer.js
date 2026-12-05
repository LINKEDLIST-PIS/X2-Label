// 데스크톱 앱(Tauri)용 프린터 연결. X2Printer(Web Serial)와 같은 모양으로 쓴다.
// COM 포트 입출력은 Rust 쪽 명령(list_ports, open_port, close_port, write_port, take_rx)이 맡는다.
import { QUERY, PRINT_DONE, parseStatus, parseBattery, parseAscii } from "./protocol.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tauri = () => globalThis.__TAURI__;
const invoke = (cmd, args) => tauri().core.invoke(cmd, args);

export class TauriPrinter {
  constructor() {
    this.portName = null;
    this._connected = false;
    this.onDisconnect = null;
    tauri()?.event.listen("port-lost", () => this._lost());
  }

  static supported() {
    return !!tauri()?.core;
  }

  get connected() {
    return this._connected;
  }

  /** [{name, device, bluetooth, incoming, x2}] X2 프린터가 앞에 온다 */
  static listPorts() {
    return invoke("list_ports");
  }

  /** 포트 표시 이름: "COM6 · X2-52C8-BLE" */
  static portLabel(p) {
    if (p.device) return `${p.name} · ${p.device}`;
    if (p.incoming) return `${p.name} · 블루투스 (들어오는 포트, 인쇄 불가)`;
    if (p.bluetooth) return `${p.name} · 블루투스`;
    return p.name;
  }

  async connect(portName) {
    if (!portName) throw new Error("포트를 고르세요");
    await invoke("open_port", { name: portName });
    this.portName = portName;
    this._connected = true;
    return portName;
  }

  _lost() {
    if (!this._connected) return;
    this._connected = false;
    this.onDisconnect?.();
  }

  async disconnect() {
    this._connected = false;
    await invoke("close_port");
  }

  async write(bytes, chunk = 512, delayMs = 20) {
    if (!this._connected) throw new Error("프린터가 연결되어 있지 않습니다");
    // Vec<u8> 로 넘기려면 일반 배열이어야 한다
    await invoke("write_port", { data: Array.from(bytes), chunk, delayMs });
  }

  async query(cmd, waitMs = 700) {
    await invoke("take_rx");
    await this.write(Uint8Array.from(cmd), 64, 0);
    await sleep(waitMs);
    return Uint8Array.from(await invoke("take_rx"));
  }

  async info() {
    const status = parseStatus(await this.query(QUERY.status));
    const battery = parseBattery(await this.query(QUERY.battery));
    const firmware = parseAscii(await this.query(QUERY.firmware));
    return { status, battery, firmware };
  }

  /** 작업 하나를 보내고 인쇄 완료(0xAA)를 기다린다. 시간 안에 안 오면 false. */
  async printJob(job, timeoutMs = 20000) {
    await invoke("take_rx");
    await this.write(job);
    const t0 = Date.now();
    while (Date.now() - t0 < timeoutMs) {
      const got = await invoke("take_rx");
      if (got.includes(PRINT_DONE)) return true;
      await sleep(100);
    }
    return false;
  }
}
