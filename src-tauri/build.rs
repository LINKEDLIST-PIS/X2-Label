fn main() {
    // dist/ 가 바뀌면 exe 를 다시 만든다 (웹 파일은 exe 안에 들어간다)
    println!("cargo:rerun-if-changed=../dist");
    tauri_build::build()
}
