use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};
use tokio::time::{sleep, Duration};

use crate::{
    ai::{
        openai_compatible::{AiClientError, OpenAiCompatibleClient},
        request_control::with_idle_timeout,
    },
    app_state::AppState,
    commands::access::require_webview_label,
    config::{AiProviderConfig, AiProviderKind},
    floating_window::positioning::{ScreenBounds, WindowSize},
    types::{Point, PublicError, Rect},
    window_manager::{ensure_window, hide_window},
};

const SCREENSHOT_OVERLAY_LABEL: &str = "screenshot-overlay";
const TRANSLATE_RESULT_LABEL: &str = "translate-result";
/// 截图请求的 id 前缀，关闭译文浮窗时据此取消。
pub(crate) const SCREENSHOT_REQUEST_PREFIX: &str = "screenshot-";
/// 多久没有收到新内容就视为超时。
const SCREENSHOT_TRANSLATE_IDLE_TIMEOUT: Duration = Duration::from_secs(90);
const SCREENSHOT_CAPTURE_SETTLE_DELAY: Duration = Duration::from_millis(160);
const MIN_SCREENSHOT_SELECTION_SIZE: f64 = 8.0;
const SCREENSHOT_TRANSLATE_RESULT_SIZE: WindowSize = WindowSize {
    width: 320.0,
    height: 180.0,
};

#[derive(Debug, Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunScreenshotTranslateRequest {
    pub request_id: String,
    pub rect: Rect,
    #[serde(default)]
    pub viewport_size: Option<ScreenshotViewportSize>,
    pub target_language: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenshotViewportSize {
    pub width: f64,
    pub height: f64,
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunScreenshotTranslateResponse {
    pub request_id: String,
}

#[tauri::command(async)]
pub fn show_screenshot_overlay(app: AppHandle, position: Point) -> Result<(), PublicError> {
    show_screenshot_overlay_for_point(&app, position)
}

pub fn show_screenshot_overlay_for_point(
    app: &AppHandle,
    position: Point,
) -> Result<(), PublicError> {
    let window = ensure_window(app, SCREENSHOT_OVERLAY_LABEL)?;
    let screen = screen_bounds_for_anchor(app, position)?;

    window
        .set_position(tauri::Position::Physical(tauri::PhysicalPosition {
            x: screen.x.round() as i32,
            y: screen.y.round() as i32,
        }))
        .map_err(|err| command_error("set_position_failed", err))?;
    window
        .set_size(tauri::Size::Physical(tauri::PhysicalSize {
            width: screen.width.round().max(1.0) as u32,
            height: screen.height.round().max(1.0) as u32,
        }))
        .map_err(|err| command_error("set_size_failed", err))?;
    window
        .show()
        .map_err(|err| command_error("show_failed", err))?;
    window
        .set_focus()
        .map_err(|err| command_error("focus_failed", err))?;
    window
        .emit("screenshot_overlay_shown", ())
        .map_err(|err| command_error("emit_failed", err))?;
    Ok(())
}

#[tauri::command]
pub fn cancel_screenshot_translate(
    webview: WebviewWindow,
    app: AppHandle,
) -> Result<(), PublicError> {
    require_webview_label(&webview, &[SCREENSHOT_OVERLAY_LABEL])?;
    hide_screenshot_overlay(&app)
}

#[tauri::command]
pub async fn run_screenshot_translate(
    webview: WebviewWindow,
    app: AppHandle,
    state: State<'_, AppState>,
    request: RunScreenshotTranslateRequest,
) -> Result<RunScreenshotTranslateResponse, PublicError> {
    require_webview_label(&webview, &[SCREENSHOT_OVERLAY_LABEL])?;
    let rect = normalized_rect(request.rect).ok_or_else(|| {
        command_error(
            "screenshot_rect_too_small",
            "截图区域太小，请拖出更大的识别范围。",
        )
    })?;
    let request_id = match request.request_id.trim() {
        id if id.starts_with(SCREENSHOT_REQUEST_PREFIX) => id.to_string(),
        _ => format!("{SCREENSHOT_REQUEST_PREFIX}{}", uuid::Uuid::new_v4()),
    };

    let target_language = request
        .target_language
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string);

    let (provider, api_key) = default_provider_with_api_key(&state)?;
    if provider.provider_kind != AiProviderKind::OpenAiCompatible {
        return Err(command_error(
            "provider_vision_unsupported",
            "截图翻译当前先支持 OpenAI-compatible 视觉模型；请使用 OpenRouter/OpenAI-compatible 并选择支持图片输入的模型。",
        ));
    }

    let overlay = app
        .get_webview_window(SCREENSHOT_OVERLAY_LABEL)
        .ok_or_else(|| command_error("screenshot_overlay_missing", "截图取景窗口未配置。"))?;
    let screen_rect = physical_screen_rect_from_overlay(&overlay, rect, request.viewport_size)?;
    hide_screenshot_overlay(&app)?;
    crate::commands::panel::hide_translate_result_for_app(&app)?;
    sleep(SCREENSHOT_CAPTURE_SETTLE_DELAY).await;

    let image_data_url = capture_screen_region_png_data_url(screen_rect)?;
    show_screenshot_translate_result(&app, screen_rect, &request_id)?;

    let response = RunScreenshotTranslateResponse {
        request_id: request_id.clone(),
    };
    let app_for_stream = app.clone();
    let cancelled = state.running_requests.register(&request_id);
    tauri::async_runtime::spawn(async move {
        let stream = stream_screenshot_translate(
            app_for_stream.clone(),
            provider,
            api_key,
            request_id.clone(),
            image_data_url,
            target_language,
        );
        tokio::select! {
            _ = stream => {
                app_for_stream
                    .state::<AppState>()
                    .running_requests
                    .finish(&request_id);
            }
            _ = cancelled => {}
        }
    });

    Ok(response)
}

async fn stream_screenshot_translate(
    app: AppHandle,
    provider: AiProviderConfig,
    api_key: String,
    request_id: String,
    image_data_url: String,
    target_language: Option<String>,
) {
    let system_prompt = "你是一个 Windows 桌面截图翻译助手。只根据用户提供的截图内容进行 OCR、翻译或转换，不联网，不编造来源。";
    let user_prompt = build_screenshot_translate_prompt(target_language.as_deref());
    let client = OpenAiCompatibleClient::new();
    let stream_result = with_idle_timeout(SCREENSHOT_TRANSLATE_IDLE_TIMEOUT, |activity| {
        let app = &app;
        let request_id = &request_id;
        client.stream_vision_chat(
            &provider,
            &api_key,
            system_prompt,
            &user_prompt,
            image_data_url,
            move |delta| {
                activity.record();
                let _ = app.emit(
                    "translate_result_delta",
                    serde_json::json!({
                        "requestId": request_id,
                        "delta": delta,
                    }),
                );
            },
        )
    })
    .await;

    let error = match stream_result {
        Some(Ok(())) => None,
        Some(Err(err)) => Some(format!("截图翻译失败：{}", provider_error_message(err))),
        None => Some("截图翻译超时，请稍后重试或缩小截图区域。".to_string()),
    };

    let _ = app.emit(
        "translate_result_done",
        serde_json::json!({
            "requestId": request_id,
            "error": error,
        }),
    );
}

pub fn build_screenshot_translate_prompt(target_language: Option<&str>) -> String {
    let target = target_language
        .map(str::trim)
        .filter(|value| !value.is_empty());
    let Some(target) = target else {
        return "请识别截图中的可见文字，并翻译成自然中文。要求：\n- 如果截图里没有可读文字，只回答“未识别到可翻译文字”。\n- 先输出译文，不要添加标题。\n- 对很短的 UI 文案保持简洁。\n- 不要解释截图以外的信息。".to_string();
    };

    let normalized = target.to_ascii_lowercase();
    let is_morse = target.contains('摩') || normalized.contains("morse");
    let is_ancient_or_pictograph = target.contains("甲骨")
        || target.contains("象形")
        || target.contains("古文字")
        || normalized.contains("pictograph");
    let is_style_rewrite = target.contains("文言")
        || target.contains("白话")
        || target.contains("风格")
        || target.contains("口吻")
        || target.contains("语气")
        || target.contains("敬语")
        || normalized.contains("style");

    if is_morse {
        return format!(
            "请先识别截图中的可见文字，再把识别到的文字转换成{target}，并且只输出转换结果。要求：\n- 如果截图里没有可读文字，只回答“未识别到可翻译文字”。\n- 使用标准摩斯密码表示可转换的字母和数字。\n- 单词或语义间隔可用 / 分隔。\n- 不要解释，不要添加标题，不要使用 Markdown。\n- 不要描述截图画面，不要扩展截图以外的信息。"
        );
    }

    if is_ancient_or_pictograph {
        return format!(
            "请先识别截图中的可见文字，再把识别到的文字转换成{target}，并且只输出转换结果。要求：\n- 如果截图里没有可读文字，只回答“未识别到可翻译文字”。\n- 这是近似转写，不要求真实考古字形一一对应。\n- 优先保留原意，用接近甲骨文、象形文字或古文字气质的表达。\n- 不要解释，不要添加标题，不要使用 Markdown。\n- 不要描述截图画面，不要扩展截图以外的信息。"
        );
    }

    if is_style_rewrite {
        return format!(
            "请先识别截图中的可见文字，再把识别到的文字改写成{target}，并且只输出改写结果。要求：\n- 如果截图里没有可读文字，只回答“未识别到可翻译文字”。\n- 严格遵循目标风格或语体：{target}。\n- 保留识别文字的原意、称谓、换行和标点风格。\n- 不要解释，不要添加标题，不要使用 Markdown。\n- 不要描述截图画面，不要扩展截图以外的信息。"
        );
    }

    format!(
        "请先识别截图中的可见文字，再把识别到的文字翻译成{target}，并且只输出译文。要求：\n- 如果截图里没有可读文字，只回答“未识别到可翻译文字”。\n- 严格使用目标语言：{target}。\n- 不要根据截图文字语言自动切换到其他目标语言。\n- 不要解释，不要添加标题，不要使用 Markdown。\n- 对很短的 UI 文案保持简洁。\n- 不要描述截图画面，不要扩展截图以外的信息。"
    )
}

fn show_screenshot_translate_result(
    app: &AppHandle,
    screen_rect: Rect,
    request_id: &str,
) -> Result<(), PublicError> {
    let window = ensure_window(app, TRANSLATE_RESULT_LABEL)?;
    let position = translate_result_position(app, screen_rect, &window)?;

    window
        .set_position(tauri::Position::Physical(tauri::PhysicalPosition {
            x: position.x.round() as i32,
            y: position.y.round() as i32,
        }))
        .map_err(|err| command_error("set_position_failed", err))?;
    window
        .show()
        .map_err(|err| command_error("show_failed", err))?;
    window
        .emit(
            "translate_result",
            crate::commands::panel::TranslateResultPayload {
                request_id: Some(request_id.to_string()),
                original_text: "截图区域".to_string(),
                translated_text: String::new(),
            },
        )
        .map_err(|err| command_error("emit_failed", err))?;
    Ok(())
}

fn translate_result_position(
    app: &AppHandle,
    screen_rect: Rect,
    window: &tauri::WebviewWindow,
) -> Result<Point, PublicError> {
    let screen = screen_bounds_for_anchor(app, screen_rect.center())?;
    let size = window
        .outer_size()
        .map(|size| WindowSize {
            width: size.width as f64,
            height: size.height as f64,
        })
        .unwrap_or(SCREENSHOT_TRANSLATE_RESULT_SIZE);
    Ok(
        crate::floating_window::positioning::place_translate_result_near_selection(
            screen_rect.center(),
            &[screen_rect],
            size,
            screen,
        ),
    )
}

fn physical_screen_rect_from_overlay(
    overlay: &tauri::WebviewWindow,
    css_rect: Rect,
    viewport_size: Option<ScreenshotViewportSize>,
) -> Result<Rect, PublicError> {
    let overlay_position = overlay
        .outer_position()
        .map_err(|err| command_error("overlay_position_unavailable", err))?;
    let overlay_size = overlay
        .outer_size()
        .map_err(|err| command_error("overlay_size_unavailable", err))?;
    let scale_x = viewport_size
        .filter(|size| size.width > 0.0 && size.height > 0.0)
        .map(|size| overlay_size.width as f64 / size.width)
        .unwrap_or(1.0);
    let scale_y = viewport_size
        .filter(|size| size.width > 0.0 && size.height > 0.0)
        .map(|size| overlay_size.height as f64 / size.height)
        .unwrap_or(1.0);

    Ok(Rect {
        x: overlay_position.x as f64 + css_rect.x * scale_x,
        y: overlay_position.y as f64 + css_rect.y * scale_y,
        width: css_rect.width * scale_x,
        height: css_rect.height * scale_y,
    })
}

fn hide_screenshot_overlay(app: &AppHandle) -> Result<(), PublicError> {
    hide_window(app, SCREENSHOT_OVERLAY_LABEL)
}

fn default_provider_with_api_key(
    state: &AppState,
) -> Result<(crate::config::AiProviderConfig, String), PublicError> {
    let config = state
        .config
        .lock()
        .map_err(|err| command_error("config_lock_failed", err))?
        .clone();

    let provider_id = config
        .default_provider_id
        .as_deref()
        .ok_or_else(|| command_error("provider_missing", "截图翻译前需要先配置默认 AI 服务商。"))?;

    let provider = config
        .providers
        .iter()
        .find(|item| item.id == provider_id)
        .cloned()
        .ok_or_else(|| command_error("provider_missing", "未找到默认服务商配置。"))?;
    let saved_key = provider.api_key.trim();
    let api_key = if saved_key.is_empty() {
        std::env::var("SELECTION_AI_API_KEY").map_err(|_| {
            command_error(
                "api_key_missing",
                "请在设置中填写 API 密钥，或配置 SELECTION_AI_API_KEY 环境变量。",
            )
        })?
    } else {
        saved_key.to_string()
    };

    Ok((provider, api_key))
}

fn normalized_rect(rect: Rect) -> Option<Rect> {
    let left = rect.x.min(rect.x + rect.width);
    let top = rect.y.min(rect.y + rect.height);
    let width = rect.width.abs();
    let height = rect.height.abs();

    if width < MIN_SCREENSHOT_SELECTION_SIZE || height < MIN_SCREENSHOT_SELECTION_SIZE {
        return None;
    }

    Some(Rect {
        x: left,
        y: top,
        width,
        height,
    })
}

fn screen_bounds_for_anchor(app: &AppHandle, anchor: Point) -> Result<ScreenBounds, PublicError> {
    let monitors = app
        .available_monitors()
        .map_err(|err| command_error("monitor_unavailable", err))?;
    let monitor = monitors
        .iter()
        .find(|monitor| {
            let position = monitor.position();
            let size = monitor.size();
            let x = position.x as f64;
            let y = position.y as f64;
            anchor.x >= x
                && anchor.x <= x + size.width as f64
                && anchor.y >= y
                && anchor.y <= y + size.height as f64
        })
        .or_else(|| monitors.first())
        .ok_or_else(|| {
            command_error(
                "monitor_unavailable",
                "No monitor is available for screenshot overlay.",
            )
        })?;

    let position = monitor.position();
    let size = monitor.size();
    Ok(ScreenBounds {
        x: position.x as f64,
        y: position.y as f64,
        width: size.width as f64,
        height: size.height as f64,
    })
}

fn capture_screen_region_png_data_url(rect: Rect) -> Result<String, PublicError> {
    #[cfg(windows)]
    {
        crate::platform::windows::capture_screen_region_png_data_url(rect)
    }

    #[cfg(not(windows))]
    {
        let _ = rect;
        Err(command_error(
            "screenshot_unavailable",
            "当前平台暂未实现截图翻译。",
        ))
    }
}

fn provider_error_message(err: AiClientError) -> String {
    err.to_string()
}

fn command_error(code: &str, err: impl ToString) -> PublicError {
    PublicError {
        code: code.to_string(),
        message: err.to_string(),
    }
}
