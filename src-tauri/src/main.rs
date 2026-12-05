// X2 라벨 데스크톱 앱: 웹 편집기(dist/)를 창에 띄우고, COM 포트 입출력만 Rust 가 맡는다.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::io::{Read, Write};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter, State};

type Port = Box<dyn serialport::SerialPort>;

#[derive(Default)]
struct Shared {
    port: Mutex<Option<Port>>,
    rx: Mutex<Vec<u8>>,
    /// 현재 연결의 읽기 스레드를 멈추는 신호 (연결마다 새로 만든다)
    stop: Mutex<Option<Arc<AtomicBool>>>,
}

#[derive(Default, Clone)]
struct AppState(Arc<Shared>);

#[derive(Serialize)]
struct PortEntry {
    name: String,
    /// 블루투스 장치 이름 (예: "X2-52C8-BLE")
    device: Option<String>,
    bluetooth: bool,
    /// 블루투스 "들어오는" 포트 (인쇄에 못 쓴다)
    incoming: bool,
    /// 이름이 X2 로 시작하는 블루투스 장치
    x2: bool,
}

/// 레지스트리에서 블루투스 COM 포트 정보: (포트 이름, 장치 이름, 들어오는 포트 여부)
#[cfg(windows)]
fn bluetooth_ports() -> Vec<(String, Option<String>, bool)> {
    use winreg::enums::HKEY_LOCAL_MACHINE;
    use winreg::RegKey;

    let hklm = RegKey::predef(HKEY_LOCAL_MACHINE);
    let mut out = Vec::new();
    let Ok(bthenum) = hklm.open_subkey(r"SYSTEM\CurrentControlSet\Enum\BTHENUM") else {
        return out;
    };
    let devices = hklm
        .open_subkey(r"SYSTEM\CurrentControlSet\Services\BTHPORT\Parameters\Devices")
        .ok();
    for class in bthenum.enum_keys().flatten() {
        let Ok(class_key) = bthenum.open_subkey(&class) else { continue };
        for inst in class_key.enum_keys().flatten() {
            let Ok(params) = class_key.open_subkey(format!(r"{inst}\Device Parameters")) else {
                continue;
            };
            let Ok(port) = params.get_value::<String, _>("PortName") else { continue };
            // 인스턴스 이름 예: 7&3528DEA4&0&0629ECC052C8_C00000000  (MAC 이 0 이면 들어오는 포트)
            let tail = inst.rsplit('&').next().unwrap_or("");
            let mac = tail.split('_').next().unwrap_or("").to_ascii_lowercase();
            let incoming = mac.is_empty() || mac.chars().all(|c| c == '0');
            let name = if incoming {
                None
            } else {
                devices
                    .as_ref()
                    .and_then(|d| d.open_subkey(&mac).ok())
                    .and_then(|k| k.get_raw_value("Name").ok())
                    .map(|v| {
                        let b: &[u8] = &v.bytes;
                        let end = b.iter().position(|&c| c == 0).unwrap_or(b.len());
                        String::from_utf8_lossy(&b[..end]).trim().to_string()
                    })
                    .filter(|s| !s.is_empty())
            };
            out.push((port, name, incoming));
        }
    }
    out
}

#[cfg(not(windows))]
fn bluetooth_ports() -> Vec<(String, Option<String>, bool)> {
    Vec::new()
}

fn com_number(name: &str) -> u32 {
    name.trim_start_matches(|c: char| !c.is_ascii_digit()).parse().unwrap_or(u32::MAX)
}

#[tauri::command]
async fn list_ports() -> Result<Vec<PortEntry>, String> {
    let bt = bluetooth_ports();
    let ports = serialport::available_ports().map_err(|e| e.to_string())?;
    let mut list: Vec<PortEntry> = ports
        .into_iter()
        .map(|p| {
            let info = bt.iter().find(|(n, _, _)| n.eq_ignore_ascii_case(&p.port_name));
            let bluetooth =
                info.is_some() || matches!(p.port_type, serialport::SerialPortType::BluetoothPort);
            let device = info.and_then(|(_, d, _)| d.clone());
            let incoming = info.map(|(_, _, i)| *i).unwrap_or(false);
            let x2 = device.as_deref().map(|d| d.to_ascii_uppercase().starts_with("X2")).unwrap_or(false);
            PortEntry { name: p.port_name, device, bluetooth, incoming, x2 }
        })
        .collect();
    // X2 프린터 → 그 밖의 블루투스(나가는) → 일반 → 들어오는 포트 순
    list.sort_by_key(|p| {
        let rank = if p.x2 { 0 } else if p.incoming { 3 } else if p.bluetooth { 1 } else { 2 };
        (rank, com_number(&p.name))
    });
    Ok(list)
}

fn close_inner(state: &Shared) {
    if let Some(stop) = state.stop.lock().unwrap().take() {
        stop.store(true, Ordering::SeqCst);
    }
    state.port.lock().unwrap().take();
}

#[tauri::command]
async fn open_port(app: AppHandle, state: State<'_, AppState>, name: String) -> Result<(), String> {
    let shared = state.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        close_inner(&shared);
        // 블루투스 SPP 는 속도 설정과 관계없이 동작한다. 처음 여는 데 몇 초 걸릴 수 있다.
        let port = serialport::new(&name, 115_200)
            .timeout(Duration::from_millis(100))
            .open()
            .map_err(|e| format!("{name} 을(를) 열 수 없습니다: {e}"))?;
        let mut reader = port.try_clone().map_err(|e| e.to_string())?;
        let stop = Arc::new(AtomicBool::new(false));
        *shared.stop.lock().unwrap() = Some(stop.clone());
        shared.rx.lock().unwrap().clear();
        *shared.port.lock().unwrap() = Some(port);

        let rx_owner = shared.clone();
        thread::spawn(move || {
            let mut buf = [0u8; 1024];
            loop {
                if stop.load(Ordering::SeqCst) {
                    return;
                }
                match reader.read(&mut buf) {
                    Ok(0) => {}
                    Ok(n) => rx_owner.rx.lock().unwrap().extend_from_slice(&buf[..n]),
                    Err(e) if e.kind() == std::io::ErrorKind::TimedOut => {}
                    Err(e) => {
                        if !stop.swap(true, Ordering::SeqCst) {
                            rx_owner.port.lock().unwrap().take();
                            let _ = app.emit("port-lost", e.to_string());
                        }
                        return;
                    }
                }
            }
        });
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn close_port(state: State<'_, AppState>) -> Result<(), String> {
    close_inner(&state.0);
    Ok(())
}

/// chunk 바이트씩 나눠 쓰고 사이마다 delay_ms 쉰다 (프린터 수신 버퍼 보호)
#[tauri::command]
async fn write_port(
    app: AppHandle,
    state: State<'_, AppState>,
    data: Vec<u8>,
    chunk: Option<usize>,
    delay_ms: Option<u64>,
) -> Result<(), String> {
    let shared = state.0.clone();
    let chunk = chunk.unwrap_or(512).max(1);
    let delay = Duration::from_millis(delay_ms.unwrap_or(20));
    let res = tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        for part in data.chunks(chunk) {
            {
                let mut guard = shared.port.lock().unwrap();
                let port = guard.as_mut().ok_or("프린터가 연결되어 있지 않습니다")?;
                port.write_all(part).and_then(|_| port.flush()).map_err(|e| e.to_string())?;
            }
            if !delay.is_zero() {
                thread::sleep(delay);
            }
        }
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?;
    if let Err(e) = &res {
        if state.0.port.lock().unwrap().is_some() && !e.contains("연결되어 있지") {
            close_inner(&state.0);
            let _ = app.emit("port-lost", e.clone());
        }
    }
    res
}

/// 지금까지 받은 바이트를 꺼내고 비운다
#[tauri::command]
async fn take_rx(state: State<'_, AppState>) -> Result<Vec<u8>, String> {
    Ok(std::mem::take(&mut *state.0.rx.lock().unwrap()))
}

fn main() {
    tauri::Builder::default()
        .manage(AppState::default())
        .invoke_handler(tauri::generate_handler![list_ports, open_port, close_port, write_port, take_rx])
        .run(tauri::generate_context!())
        .expect("X2 Label 실행 실패");
}
