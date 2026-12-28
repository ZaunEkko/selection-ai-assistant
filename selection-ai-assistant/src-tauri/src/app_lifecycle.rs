use tauri::{
    menu::{MenuBuilder, MenuItemBuilder},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Emitter, Manager, WindowEvent,
};

use crate::{
    app_state::AppState,
    config::{AppConfig, CloseButtonBehavior},
    window_manager::{ensure_window, hide_window, WindowRegistry},
};

const MAIN_WINDOW_LABEL: &str = "main";
pub const AUTOSTART_ARG: &str = "--autostart";
const TRAY_SHOW_SETTINGS_ID: &str = "show-settings";
const TRAY_QUIT_ID: &str = "quit";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CloseRequestAction {
    Ignore,
    AskUser,
    MinimizeToTray,
    ExitApp,
}

pub fn is_autostart_launch<I, S>(args: I) -> bool
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    args.into_iter().any(|arg| arg.as_ref() == AUTOSTART_ARG)
}

pub fn should_show_main_window_on_startup(config: &AppConfig) -> bool {
    !config.start_minimized_to_tray
}

pub fn close_request_action_for_window(
    label: &str,
    behavior: CloseButtonBehavior,
) -> CloseRequestAction {
    if label != MAIN_WINDOW_LABEL {
        return CloseRequestAction::Ignore;
    }

    match behavior {
        CloseButtonBehavior::Ask => CloseRequestAction::AskUser,
        CloseButtonBehavior::MinimizeToTray => CloseRequestAction::MinimizeToTray,
        CloseButtonBehavior::ExitApp => CloseRequestAction::ExitApp,
    }
}

pub fn should_hide_to_background_on_close(label: &str) -> bool {
    close_request_action_for_window(label, CloseButtonBehavior::MinimizeToTray)
        == CloseRequestAction::MinimizeToTray
}

/// 显示设置窗口，必要时先创建。
///
/// 托盘、单实例等回调都在主线程上，而在主线程回调里创建 WebView 会死锁，
/// 所以统一放到独立线程执行。
pub fn show_main_window(app: &tauri::AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        let result = ensure_window(&app, MAIN_WINDOW_LABEL)
            .map_err(|err| err.message)
            .and_then(|window| {
                window
                    .unminimize()
                    .and_then(|()| window.show())
                    .and_then(|()| window.set_focus())
                    .map_err(|err| err.to_string())
            });
        if let Err(err) = result {
            eprintln!("[window] failed to show settings window: {err}");
        }
    });
}

pub fn apply_startup_visibility(app: &tauri::App) {
    let should_show = app
        .try_state::<AppState>()
        .and_then(|state| {
            state
                .config
                .lock()
                .ok()
                .map(|config| should_show_main_window_on_startup(&config))
        })
        .unwrap_or(true);

    if should_show {
        show_main_window(app.handle());
    }
}

pub fn apply_main_close_choice(
    app: &tauri::AppHandle,
    behavior: CloseButtonBehavior,
) -> tauri::Result<()> {
    match behavior {
        CloseButtonBehavior::Ask => {
            if let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) {
                window.emit("main_close_confirmation_requested", ())?;
            }
        }
        CloseButtonBehavior::MinimizeToTray => {
            if let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) {
                app.state::<WindowRegistry>().touch(MAIN_WINDOW_LABEL);
                window.hide()?;
            }
        }
        CloseButtonBehavior::ExitApp => app.exit(0),
    }

    Ok(())
}

pub fn setup_background_lifecycle(app: &tauri::App) -> tauri::Result<()> {
    let show_settings = MenuItemBuilder::with_id(TRAY_SHOW_SETTINGS_ID, "打开设置").build(app)?;
    let quit = MenuItemBuilder::with_id(TRAY_QUIT_ID, "退出").build(app)?;
    let tray_menu = MenuBuilder::new(app)
        .items(&[&show_settings, &quit])
        .build()?;

    let mut tray = TrayIconBuilder::with_id("selection-ai-assistant")
        .tooltip("Selection AI Assistant 正在后台运行")
        .menu(&tray_menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            TRAY_SHOW_SETTINGS_ID => {
                show_main_window(app);
            }
            TRAY_QUIT_ID => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main_window(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }

    tray.build(app)?;
    Ok(())
}

pub fn handle_window_event(window: &tauri::Window, event: &WindowEvent) {
    let api = match event {
        WindowEvent::CloseRequested { api, .. } => api,
        WindowEvent::Destroyed => {
            window
                .app_handle()
                .state::<WindowRegistry>()
                .forget(window.label());
            return;
        }
        #[cfg(windows)]
        WindowEvent::Focused(false) if window.label() == "replacement-preset" => {
            // 编辑自定义目标时面板不会因鼠标移开而收起，改为在失去焦点后收起。
            crate::platform::windows::close_target_controls_after_delay(
                window.app_handle().clone(),
            );
            return;
        }
        _ => return,
    };

    match configured_close_request_action(window) {
        CloseRequestAction::Ignore => {}
        CloseRequestAction::AskUser => {
            api.prevent_close();
            let _ = window.emit("main_close_confirmation_requested", ());
        }
        CloseRequestAction::MinimizeToTray => {
            api.prevent_close();
            let _ = hide_window(window.app_handle(), window.label());
        }
        CloseRequestAction::ExitApp => {
            api.prevent_close();
            window.app_handle().exit(0);
        }
    }
}

fn configured_close_request_action(window: &tauri::Window) -> CloseRequestAction {
    let behavior = window
        .try_state::<AppState>()
        .and_then(|state| {
            state
                .config
                .lock()
                .ok()
                .map(|config| config.close_button_behavior)
        })
        .unwrap_or_default();

    close_request_action_for_window(window.label(), behavior)
}
