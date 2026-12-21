#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::net::TcpStream;
use std::path::PathBuf;
use std::process::{Child, Command};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{LogicalSize, Manager, PhysicalPosition, RunEvent};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

struct BackendState(Mutex<Option<Child>>);

#[tauri::command]
fn force_exit_app(app: tauri::AppHandle) {
    if let Some(state) = app.try_state::<BackendState>() {
        if let Ok(mut guard) = state.0.lock() {
            if let Some(mut proc) = guard.take() {
                let _ = proc.kill();
            }
        }
    }
    app.exit(0);
}

fn is_backend_alive() -> bool {
    TcpStream::connect_timeout(
        &"127.0.0.1:19800".parse().unwrap(),
        Duration::from_millis(220),
    )
    .is_ok()
}

fn find_backend_dir() -> Option<PathBuf> {
    let mut cands = Vec::new();
    if let Ok(cwd) = std::env::current_dir() {
        cands.push(cwd.join("backend"));
        if let Some(p1) = cwd.parent() {
            cands.push(p1.join("backend"));
            if let Some(p2) = p1.parent() {
                cands.push(p2.join("backend"));
            }
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(d) = exe.parent() {
            cands.push(d.join("backend"));
            if let Some(p1) = d.parent() {
                cands.push(p1.join("backend"));
                if let Some(p2) = p1.parent() {
                    cands.push(p2.join("backend"));
                    if let Some(p3) = p2.parent() {
                        cands.push(p3.join("backend"));
                    }
                }
            }
        }
    }
    cands.into_iter().find(|d| d.join("app").join("main.py").exists())
}

fn spawn_local_backend() -> Option<Child> {
    if is_backend_alive() {
        return None;
    }

    // 1. 优先启动 --onedir 绿色便携引擎（秒开 < 1 秒，零 Python 依赖）
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let candidates = [
                dir.join("engine").join("feio-engine.exe"),
                dir.join("feio-engine.exe"),
            ];
            for eng in candidates {
                if eng.exists() {
                    let mut cmd = Command::new(&eng);
                    cmd.current_dir(dir);
                    #[cfg(target_os = "windows")]
                    {
                        cmd.creation_flags(0x08000000);
                    }
                    return cmd.spawn().ok();
                }
            }
        }
    }

    // 2. 开发模式回退
    let backend_dir = find_backend_dir()?;
    let venv_py = backend_dir.join(".venv").join("Scripts").join("python.exe");
    let py = if venv_py.exists() { venv_py } else { PathBuf::from("python") };
    let mut cmd = Command::new(py);
    cmd.args(["-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", "19800"])
        .current_dir(&backend_dir);
    #[cfg(target_os = "windows")]
    {
        cmd.creation_flags(0x08000000);
    }
    cmd.spawn().ok()
}

fn main() {
    let child = spawn_local_backend();

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(BackendState(Mutex::new(child)))
        .invoke_handler(tauri::generate_handler![force_exit_app])
        .setup(|app| {
            // 按主屏真实工作区自动等比适配并实现物理像素级绝对居中
            if let Some(win) = app.get_webview_window("main") {
                if let Ok(Some(monitor)) = win.current_monitor() {
                    let scale = monitor.scale_factor();
                    let mon_pos = monitor.position();
                    let mon_size = monitor.size();
                    let logical_w = (mon_size.width as f64) / scale;
                    let taskbar_h = 40.0_f64;
                    let work_h = ((mon_size.height as f64) / scale - taskbar_h).max(660.0);

                    let target_w = 1260.0_f64.min(logical_w * 0.84).max(1080.0).min(logical_w);
                    let target_h = 740.0_f64.min(work_h * 0.88).max(660.0).min(work_h);
                    let _ = win.set_size(LogicalSize::new(target_w, target_h));

                    let (win_pw, win_ph) = match win.outer_size() {
                        Ok(s) => (s.width as f64, s.height as f64),
                        Err(_) => (target_w * scale, target_h * scale),
                    };
                    let work_ph = (mon_size.height as f64 - taskbar_h * scale).max(win_ph);
                    let x = mon_pos.x as f64 + ((mon_size.width as f64 - win_pw) / 2.0).max(0.0);
                    let y = mon_pos.y as f64 + ((work_ph - win_ph) / 2.0).max(0.0);
                    let _ = win.set_position(PhysicalPosition::new(x.round() as i32, y.round() as i32));
                }
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("启动 FeiOStudio 失败");

    app.run(|app_handle, event| {
        if let RunEvent::Exit = event {
            if let Some(state) = app_handle.try_state::<BackendState>() {
                if let Ok(mut guard) = state.0.lock() {
                    if let Some(mut proc) = guard.take() {
                        let _ = proc.kill();
                    }
                }
            }
        }
    });
}
