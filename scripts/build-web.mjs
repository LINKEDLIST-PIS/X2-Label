// 데스크톱 앱(Tauri)에 넣을 웹 파일만 dist/ 로 복사한다.
// (저장소 루트를 그대로 넣으면 src-tauri/target 같은 큰 폴더까지 들어가므로)
import { cpSync, rmSync, mkdirSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dist = resolve(root, "dist");
rmSync(dist, { recursive: true, force: true });
mkdirSync(dist);
for (const item of ["index.html", "styles.css", "js", "vendor"]) {
  cpSync(resolve(root, item), resolve(dist, item), { recursive: true });
}
console.log("dist/ 준비 완료");
