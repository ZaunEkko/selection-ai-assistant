//! 窗口按需创建与闲置回收。
//!
//! 每个 WebView 都对应一个独立的渲染进程，隐藏并不会释放它。除了需要即时响应的
//! 迷你操作条，其余窗口都在第一次用到时才创建，隐藏一段时间后销毁。

use std::{
    collections::{HashMap, HashSet},
    sync::{Condvar, Mutex, MutexGuard},
    thread,
    time::{Duration, Instant},
};

use tauri::{
    webview::NewWindowResponse, AppHandle, Manager, PhysicalPosition, PhysicalSize, State,
    WebviewWindow, WebviewWindowBuilder,
};

use crate::types::PublicError;

/// 隐藏超过这个时间的窗口会被销毁。连续使用时不必反复重建，又不会长期占用内存。
pub const IDLE_WINDOW_TTL: Duration = Duration::from_secs(120);
const IDLE_SWEEP_INTERVAL: Duration = Duration::from_secs(15);
/// 等待页面注册好事件监听的上限；超时后照常继续，不让用户的操作无响应。
const WINDOW_READY_TIMEOUT: Duration = Duration::from_secs(5);
const WINDOW_DESTROY_TIMEOUT: Duration = Duration::from_secs(2);

/// 销毁后需要还原几何信息的窗口：用户可以手动调整它们的大小。
const RESIZABLE_WINDOWS: [&str; 4] = ["main", "ai-panel", "source-text", "translate-result"];
/// 其余窗口每次显示都会按选区重新定位，只有设置窗口需要还原位置。
const MAIN_WINDOW: &str = "main";
/// 迷你操作条在选中文本后要立刻出现，始终保留。
const PERSISTENT_WINDOW: &str = "floating-button";

#[derive(Debug, Clone, Copy)]
struct WindowGeometry {
    size: PhysicalSize<u32>,
    position: PhysicalPosition<i32>,
    maximized: bool,
}

#[derive(Default)]
struct RegistryState {
    ready: HashSet<String>,
    last_used: HashMap<String, Instant>,
    geometry: HashMap<String, WindowGeometry>,
}

#[derive(Default)]
pub struct WindowRegistry {
    /// 串行化创建与销毁。持锁期间会等待主线程，因此**主线程上绝不能获取它**。
    lifecycle: Mutex<()>,
    state: Mutex<RegistryState>,
    ready_changed: Condvar,
}

impl WindowRegistry {
    fn state(&self) -> MutexGuard<'_, RegistryState> {
        self.state.lock().unwrap_or_else(|err| err.into_inner())
    }

    fn lifecycle(&self) -> MutexGuard<'_, ()> {
        self.lifecycle.lock().unwrap_or_else(|err| err.into_inner())
    }

    pub fn touch(&self, label: &str) {
        self.touch_at(label, Instant::now());
    }

    pub fn touch_at(&self, label: &str, now: Instant) {
        if label == PERSISTENT_WINDOW {
            return;
        }
        self.state().last_used.insert(label.to_string(), now);
    }

    pub fn mark_ready(&self, label: &str) {
        self.state().ready.insert(label.to_string());
        self.ready_changed.notify_all();
    }

    /// 返回是否在超时前就绪。
    pub fn wait_until_ready(&self, label: &str, timeout: Duration) -> bool {
        let state = self.state();
        let (state, _) = self
            .ready_changed
            .wait_timeout_while(state, timeout, |state| !state.ready.contains(label))
            .unwrap_or_else(|err| err.into_inner());
        state.ready.contains(label)
    }

    /// 窗口已销毁：清掉存活状态，但保留几何信息供下次创建时还原。
    pub fn forget(&self, label: &str) {
        let mut state = self.state();
        state.ready.remove(label);
        state.last_used.remove(label);
    }

    pub fn idle_labels(&self, now: Instant, ttl: Duration) -> Vec<String> {
        self.state()
            .last_used
            .iter()
            .filter(|(_, last_used)| now.saturating_duration_since(**last_used) >= ttl)
            .map(|(label, _)| label.clone())
            .collect()
    }
}

fn window_error(code: &str, err: impl ToString) -> PublicError {
    PublicError {
        code: code.to_string(),
        message: err.to_string(),
    }
}

/// 取得窗口，不存在时按 `tauri.conf.json` 中的配置创建，并等页面可以接收事件后返回。
///
/// WebView2 在主线程的回调里创建窗口会死锁，因此同步命令、菜单和窗口事件回调中
/// 都不能直接调用；命令要标注 `#[tauri::command(async)]`。
pub fn ensure_window(app: &AppHandle, label: &str) -> Result<WebviewWindow, PublicError> {
    let registry = app.state::<WindowRegistry>();
    let _lifecycle = registry.lifecycle();
    registry.touch(label);

    if let Some(window) = app.get_webview_window(label) {
        return Ok(window);
    }

    let config = app
        .config()
        .app
        .windows
        .iter()
        .find(|window| window.label == label)
        .ok_or_else(|| window_error("window_missing", format!("窗口 `{label}` 未配置。")))?;

    let window = WebviewWindowBuilder::from_config(app, config)
        .map_err(|err| window_error("window_create_failed", err))?
        .on_new_window(|url, _features| {
            open_in_default_browser(url);
            NewWindowResponse::Deny
        })
        .build()
        .map_err(|err| window_error("window_create_failed", err))?;

    restore_geometry(&registry, &window);
    registry.wait_until_ready(label, WINDOW_READY_TIMEOUT);
    // 创建本身要花时间，从就绪时刻重新计时。
    registry.touch(label);
    Ok(window)
}

/// 隐藏窗口并开始闲置计时。只做隐藏，可以在主线程上调用。
pub fn hide_window(app: &AppHandle, label: &str) -> Result<(), PublicError> {
    let Some(window) = app.get_webview_window(label) else {
        return Ok(());
    };
    app.state::<WindowRegistry>().touch(label);
    window
        .hide()
        .map_err(|err| window_error("hide_failed", err))
}

/// 回答里的链接交给系统浏览器，而不是在应用内弹出一个没有地址栏的 WebView 窗口。
fn open_in_default_browser(url: tauri::Url) {
    if !matches!(url.scheme(), "http" | "https") {
        return;
    }
    thread::spawn(move || {
        if let Err(err) = tauri_plugin_opener::open_url(url.as_str(), None::<&str>) {
            eprintln!("[window] failed to open link: {err}");
        }
    });
}

fn restore_geometry(registry: &WindowRegistry, window: &WebviewWindow) {
    let Some(geometry) = registry.state().geometry.get(window.label()).copied() else {
        return;
    };
    let _ = window.set_size(geometry.size);
    if window.label() == MAIN_WINDOW {
        let _ = window.set_position(geometry.position);
        if geometry.maximized {
            let _ = window.maximize();
        }
    }
}

fn remember_geometry(registry: &WindowRegistry, window: &WebviewWindow) {
    if !RESIZABLE_WINDOWS.contains(&window.label()) || window.is_minimized().unwrap_or(true) {
        return;
    }
    let (Ok(size), Ok(position)) = (window.inner_size(), window.outer_position()) else {
        return;
    };
    registry.state().geometry.insert(
        window.label().to_string(),
        WindowGeometry {
            size,
            position,
            maximized: window.is_maximized().unwrap_or(false),
        },
    );
}

pub fn start_idle_sweeper(app: AppHandle) {
    thread::spawn(move || loop {
        thread::sleep(IDLE_SWEEP_INTERVAL);
        let labels = app
            .state::<WindowRegistry>()
            .idle_labels(Instant::now(), IDLE_WINDOW_TTL);
        for label in labels {
            destroy_if_idle(&app, &label);
        }
    });
}

fn destroy_if_idle(app: &AppHandle, label: &str) {
    let registry = app.state::<WindowRegistry>();
    let _lifecycle = registry.lifecycle();
    // 等锁期间窗口可能又被用到了，拿到锁后必须重新确认。
    if !registry
        .idle_labels(Instant::now(), IDLE_WINDOW_TTL)
        .iter()
        .any(|idle| idle == label)
    {
        return;
    }

    let Some(window) = app.get_webview_window(label) else {
        registry.forget(label);
        return;
    };
    if window.is_visible().unwrap_or(true) {
        registry.touch(label);
        return;
    }

    remember_geometry(&registry, &window);
    if let Err(err) = window.destroy() {
        eprintln!("[window] failed to destroy idle window {label}: {err}");
        registry.touch(label);
        return;
    }

    // 销毁是异步的；等它真正消失再放锁，避免下一次创建拿到正在关闭的窗口。
    let deadline = Instant::now() + WINDOW_DESTROY_TIMEOUT;
    while app.get_webview_window(label).is_some() && Instant::now() < deadline {
        thread::sleep(Duration::from_millis(10));
    }
    registry.forget(label);
}

#[tauri::command]
pub fn window_ready(webview: WebviewWindow, registry: State<'_, WindowRegistry>) {
    registry.mark_ready(webview.label());
}
