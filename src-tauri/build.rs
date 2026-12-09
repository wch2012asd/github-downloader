fn main() {
    // release 构建若 tauri 处于 dev 模式，前端资源不会嵌入二进制，
    // 程序运行时界面会去连 devUrl（localhost:1420）并报"拒绝连接"。
    // 这种坏包曾经被当成正常产物交付过多次，所以这里直接编译失败，
    // 而不是靠注释提醒或人工记忆。
    let release = std::env::var("PROFILE")
        .map(|p| p == "release")
        .unwrap_or(false);
    // DEP_TAURI_DEV 由 tauri 的构建脚本导出（等价于 tauri_build::is_dev()），
    // 反映 tauri 依赖本身是否处于 dev 模式——即 custom-protocol 是否启用。
    // 注意不能用本 crate 的 custom-protocol 特性判断：CLI 是在依赖层启用的。
    let tauri_dev = std::env::var("DEP_TAURI_DEV")
        .map(|v| v == "true")
        .unwrap_or(false);
    if release && tauri_dev {
        panic!(
            "\n\n[构建中止] 当前是 release 构建，但 tauri 处于 dev 模式（custom-protocol 未启用）。\n\
             这样产出的 exe 不会嵌入前端资源，运行后界面会显示「localhost 拒绝连接」。\n\n\
             请改用 Tauri CLI 构建：\n\
             \u{20}   npm run tauri build                    # 出安装包 + exe\n\
             \u{20}   npm run tauri build -- --no-bundle     # 只要 exe\n\n"
        );
    }
    tauri_build::build()
}