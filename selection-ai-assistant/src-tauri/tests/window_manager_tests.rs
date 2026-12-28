use std::{
    sync::Arc,
    thread,
    time::{Duration, Instant},
};

use selection_ai_assistant_lib::window_manager::{WindowRegistry, IDLE_WINDOW_TTL};

#[test]
fn hidden_windows_become_idle_only_after_the_ttl() {
    let registry = WindowRegistry::default();
    let now = Instant::now();
    registry.touch_at("ai-panel", now);

    assert!(registry
        .idle_labels(
            now + IDLE_WINDOW_TTL - Duration::from_millis(1),
            IDLE_WINDOW_TTL
        )
        .is_empty());
    assert_eq!(
        registry.idle_labels(now + IDLE_WINDOW_TTL, IDLE_WINDOW_TTL),
        vec!["ai-panel".to_string()]
    );
}

#[test]
fn using_a_window_again_restarts_its_idle_timer() {
    let registry = WindowRegistry::default();
    let now = Instant::now();
    registry.touch_at("ai-panel", now);
    registry.touch_at("ai-panel", now + Duration::from_secs(60));

    assert!(registry
        .idle_labels(now + IDLE_WINDOW_TTL, IDLE_WINDOW_TTL)
        .is_empty());
}

#[test]
fn floating_button_is_never_reclaimed() {
    let registry = WindowRegistry::default();
    let now = Instant::now();
    registry.touch_at("floating-button", now);

    assert!(registry
        .idle_labels(now + IDLE_WINDOW_TTL * 10, IDLE_WINDOW_TTL)
        .is_empty());
}

#[test]
fn waiting_for_a_window_wakes_up_when_it_reports_ready() {
    let registry = Arc::new(WindowRegistry::default());
    let reporter = Arc::clone(&registry);
    let handle = thread::spawn(move || {
        thread::sleep(Duration::from_millis(30));
        reporter.mark_ready("ai-panel");
    });

    assert!(registry.wait_until_ready("ai-panel", Duration::from_secs(5)));
    handle.join().expect("reporter thread should finish");
}

#[test]
fn a_destroyed_window_must_report_ready_again() {
    let registry = WindowRegistry::default();
    registry.mark_ready("ai-panel");
    assert!(registry.wait_until_ready("ai-panel", Duration::ZERO));

    registry.forget("ai-panel");
    assert!(!registry.wait_until_ready("ai-panel", Duration::from_millis(5)));
}

#[test]
fn only_the_floating_button_is_created_at_startup() {
    let config: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json"))
        .expect("tauri config should be valid json");
    let created_at_startup: Vec<&str> = config["app"]["windows"]
        .as_array()
        .expect("windows should be an array")
        .iter()
        .filter(|window| window["create"].as_bool().unwrap_or(true))
        .map(|window| {
            window["label"]
                .as_str()
                .expect("window should have a label")
        })
        .collect();

    assert_eq!(created_at_startup, ["floating-button"]);
}
