// リリースビルド時に Windows 用のコンソール画面を非表示にする
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    if let Some(exit_code) = aviutl2_catalog::maybe_run_internal_cli() {
        std::process::exit(exit_code);
    }
    // メイン処理をライブラリ側の run 関数に委譲する
    aviutl2_catalog::run();
}
