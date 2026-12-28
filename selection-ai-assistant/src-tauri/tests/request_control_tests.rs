use selection_ai_assistant_lib::ai::request_control::{with_idle_timeout, RunningRequests};
use tokio::time::{sleep, timeout, Duration};

const IDLE: Duration = Duration::from_millis(80);

#[tokio::test]
async fn steady_streams_may_run_longer_than_the_idle_limit() {
    let result = with_idle_timeout(IDLE, |activity| async move {
        for _ in 0..8 {
            sleep(Duration::from_millis(25)).await;
            activity.record();
        }
        "done"
    })
    .await;

    assert_eq!(result, Some("done"));
}

#[tokio::test]
async fn silent_streams_time_out() {
    let result = with_idle_timeout(IDLE, |activity| async move {
        activity.record();
        sleep(Duration::from_secs(5)).await;
    })
    .await;

    assert_eq!(result, None);
}

#[tokio::test]
async fn cancelling_a_request_wakes_only_its_receiver() {
    let requests = RunningRequests::default();
    let cancelled = requests.register("first");
    let mut untouched = requests.register("second");

    assert!(requests.cancel("first"));
    assert!(!requests.cancel("first"));
    assert!(timeout(IDLE, cancelled).await.is_ok());
    assert!(untouched.try_recv().is_err());
    assert!(requests.cancel("second"));
}

#[tokio::test]
async fn screenshot_requests_can_be_cancelled_by_prefix() {
    let requests = RunningRequests::default();
    let screenshot = requests.register("screenshot-1");
    let _translate = requests.register("translate-1");

    requests.cancel_with_prefix("screenshot-");

    assert!(timeout(IDLE, screenshot).await.is_ok());
    assert!(requests.cancel("translate-1"));
}
