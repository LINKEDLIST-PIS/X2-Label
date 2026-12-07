# X2 라벨

Marklife **X2** 감열 라벨 프린터용 웹 라벨 편집기입니다. 브라우저(Chrome, Edge)의 **Web Serial**로 PC에 블루투스로 연결된 프린터에 직접 인쇄합니다. 설치할 프로그램이 없고, 라벨 내용은 PC 밖으로 나가지 않습니다.

## 기능
- **라벨 크기:** 공식 앱의 X2 목록(20×10 ~ 50×40 mm), 직접 입력(가로 최대 50 mm)
- **객체:** 텍스트(글꼴, 굵게, 정렬, 폭에 맞춤), QR, 바코드(CODE128, EAN, UPC, CODE39, ITF), 이미지(디더링), 상자/선
- **편집:** 끌어서 이동, 손잡이로 크기 조절, 화살표 키로 1도트 이동, 복제, 앞뒤 순서
  - **이미지와 상자는 8방향 손잡이**가 있고, 반대쪽 변은 고정됩니다. 이미지 모서리는 비율을 유지하고, Shift를 누르면 자유롭게 바뀝니다.
  - 텍스트, QR, 바코드는 오른쪽 아래 손잡이 하나입니다.
- **가장자리에 막히게 (기본 켬):** 끌기, 화살표 키, 크기 조절, x/y 숫자 입력이 라벨 가장자리를 넘지 않습니다. Alt를 누르고 있으면 잠깐 해제됩니다.
- **정렬:** 선택한 객체를 라벨 기준 왼쪽, 가운데, 오른쪽 / 위, 가운데, 아래로 맞춥니다. 가장자리 정렬은 기본으로 2 mm 여백을 둡니다.
- **흑백 미리보기:** 실제로 인쇄되는 1비트 결과를 그대로 보여 줍니다.
- **인쇄:** 농도 1~5단계, 매수, 위치 보정(라벨 크기별 저장), 위치 확인용 눈금 라벨
- **빈 칸 이송:** 빈 라벨 한 장을 내보내고 다음 라벨 앞에서 멈춥니다. 전원 버튼을 짧게 누른 것과 같고, 라벨 한 장을 씁니다. X2에는 인쇄 없이 용지만 넘기는 명령이 없습니다([PROTOCOL.md](PROTOCOL.md)).
- **템플릿:** 브라우저에 저장하거나 `.x2label.json` 파일로 내보내고 가져옵니다.
- **CSV로 여러 장:** 텍스트, QR, 바코드 값에 `{{열이름}}`을 쓰면 행마다 바뀝니다.
- **우산 QR 라벨(UG1):** Umbrella Guard 기기 라벨을 자동으로 배치합니다. PIN은 화면에 표시하지 않고, 저장하거나 내보낼 때도 남기지 않습니다.

## 준비
1. **Windows 설정 → 블루투스 및 장치 → 장치 추가**에서 `X2-xxxx`를 페어링합니다.
   - "표준 Bluetooth에서 직렬 링크(COMn)" 포트가 생깁니다.
   - 장치 관리자에서 장치 ID에 프린터 주소가 들어 있는 포트가 인쇄용입니다.
2. 인쇄하기 전에 **폰의 Marklife 앱을 종료**하세요. 프린터는 한 번에 한 기기만 연결됩니다.

## 실행
Web Serial은 `localhost`나 `https`에서만 동작합니다.

```bash
node serve.mjs          # http://localhost:8000 (Node 18 이상)
```
Chrome이나 Edge로 `http://localhost:8000`을 열고 **프린터 연결**을 누른 뒤, 프린터의 COM 포트를 고릅니다.

- **처음 한 번만** 포트를 고르면 브라우저가 기억합니다. 다음부터는 앱을 열 때 **자동으로 연결**합니다(헤더의 "자동 연결" 옵션).
- 프린터가 꺼졌다 켜지는 등으로 연결이 끊기면, **인쇄를 누를 때 다시 연결**합니다.
- 다른 프린터나 포트를 쓰려면 **프린터 변경…**을 누릅니다.

GitHub Pages 같은 `https` 정적 호스팅에 올려도 그대로 동작합니다. 이때도 인쇄 데이터는 브라우저와 프린터 사이에서만 오갑니다.

## 데스크톱 앱 (Windows)
같은 편집기를 [Tauri](https://tauri.app)로 감싼 단독 실행 파일(`x2-label.exe`, 약 3.4 MB)입니다. 브라우저 선택 창 대신 **앱 안의 포트 목록**에서 프린터를 고릅니다.

**받기:** [x2-label.exe (최신)](https://github.com/LINKEDLIST-PIS/X2-Label/releases/latest/download/x2-label.exe)
- main에 push할 때마다 GitHub Actions가 다시 빌드해서 [latest 릴리스](https://github.com/LINKEDLIST-PIS/X2-Label/releases/tag/latest)의 파일을 바꿉니다.
- 서명하지 않은 exe라 처음 실행할 때 SmartScreen 경고가 나올 수 있습니다. **추가 정보 → 실행**을 누르세요.

- 목록에는 `COM6 · X2-52C8-BLE`처럼 블루투스 장치 이름이 함께 나오고, X2 프린터가 맨 위에 옵니다.
  - 인쇄에 못 쓰는 블루투스 "들어오는" 포트는 따로 표시됩니다.
- 마지막에 쓴 포트를 기억하고, 앱을 열면 자동으로 연결합니다.
- 화면을 그리는 데 Windows에 들어 있는 WebView2를 씁니다.

빌드 준비: [Rust](https://rustup.rs) (stable, MSVC), Visual Studio C++ 빌드 도구, Node 18 이상.
```bash
npm run desktop         # dist/ 준비 + cargo build --release
# 결과: src-tauri/target/release/x2-label.exe
```
커밋할 때마다 exe를 자동으로 다시 빌드하려면 한 번만 `git config core.hooksPath .githooks`를 실행합니다. 웹이나 앱 파일이 바뀐 커밋이면 뒤에서 빌드하고, 결과는 `src-tauri/build.log` 마지막 줄에 남습니다(`exit 0`이면 성공). exe가 실행 중이면 덮어쓰지 못하니 앱을 닫고 커밋하세요.

`tauri-cli` 없이 `cargo`만으로 빌드합니다. 설치 파일(NSIS)이 필요하면 `cargo install tauri-cli --version "^2"` 후 `src-tauri`에서 `cargo tauri build`를 실행합니다.

## 처음 쓸 때 위치 맞추기
1. 라벨 크기를 고르고 **눈금 라벨 인쇄**를 누릅니다.
2. **라벨 끝에서 굵은 테두리까지의 여백 네 개**를 비교합니다. 좌우가 같고 위아래가 같으면 맞는 것입니다.
3. 차이가 있으면 **차이의 절반만큼 가로/세로 보정**을 바꿉니다. 1도트 = 0.125 mm이고, +는 오른쪽과 아래입니다. 값은 라벨 크기별로 저장됩니다.
   - 예: 아래 여백이 위보다 0.5 mm 크면 세로 보정을 +2 합니다.
   - 40×30 mm 기본값은 가로 `-2`, 세로 `0`입니다(실측).

## 개발
```bash
npm test                # node --test (프로토콜, 1비트 변환, CSV, 템플릿, UG1)
```
| 파일 | 내용 |
|---|---|
| `js/protocol.js` | X2 명령, 1비트 묶기, 응답 해석 ([PROTOCOL.md](PROTOCOL.md)) |
| `js/printer.js` | Web Serial 연결, 조회, 인쇄 완료(`AA`) 대기 |
| `js/doc.js` | 라벨 문서 모델, 크기 목록, 디더링, 저장용 민감 정보 제거, UG1 배치 |
| `js/render.js` | 캔버스 그리기 (화면과 인쇄가 같은 함수) |
| `js/csv.js` | CSV 파싱, `{{열}}` 치환 |
| `js/app.js` | 편집기 화면 |

| `js/tauri-printer.js` | 데스크톱 앱의 포트 연결 (`X2Printer`와 같은 모양) |
| `src-tauri/src/main.rs` | COM 포트 목록(블루투스 이름), 열기, 쓰기, 읽기 |

외부 라이브러리는 고정 버전을 `vendor/`에 넣어 두었습니다(원본 cdnjs, 인터넷 없이 동작): [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) 1.4.4, [JsBarcode](https://github.com/lindell/JsBarcode) 3.11.6.

## 알려진 제한
- Web Serial을 지원하지 않는 Firefox와 Safari에서는 편집만 되고 인쇄는 안 됩니다.
- 연속 용지, 검은 표시 용지, 2색(빨강/검정) 인쇄는 아직 지원하지 않습니다.
- Marklife, X2는 해당 회사의 상표입니다. 이 프로젝트는 비공식이며 회사와 관계가 없습니다.

## 라이선스
[MIT](LICENSE). 외부 라이브러리 qrcode-generator와 JsBarcode도 MIT 라이선스입니다.
