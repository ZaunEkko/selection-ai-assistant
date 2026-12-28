//! 流式请求的取消与空闲超时。

use std::{
    collections::HashMap,
    future::Future,
    sync::{Arc, Mutex, MutexGuard},
};

use tokio::{
    sync::oneshot,
    time::{sleep_until, Duration, Instant},
};

/// 正在进行的流式请求。丢弃或触发对应的 sender 即可让请求提前结束。
#[derive(Default)]
pub struct RunningRequests {
    senders: Mutex<HashMap<String, oneshot::Sender<()>>>,
}

impl RunningRequests {
    fn senders(&self) -> MutexGuard<'_, HashMap<String, oneshot::Sender<()>>> {
        self.senders.lock().unwrap_or_else(|err| err.into_inner())
    }

    pub fn register(&self, request_id: &str) -> oneshot::Receiver<()> {
        let (sender, receiver) = oneshot::channel();
        self.senders().insert(request_id.to_string(), sender);
        receiver
    }

    pub fn finish(&self, request_id: &str) {
        self.senders().remove(request_id);
    }

    pub fn cancel(&self, request_id: &str) -> bool {
        self.senders().remove(request_id).is_some()
    }

    pub fn cancel_with_prefix(&self, prefix: &str) {
        self.senders()
            .retain(|request_id, _| !request_id.starts_with(prefix));
    }
}

/// 记录最近一次收到内容的时间。
#[derive(Clone)]
pub struct StreamActivity(Arc<Mutex<Instant>>);

impl StreamActivity {
    pub fn record(&self) {
        *self.0.lock().unwrap_or_else(|err| err.into_inner()) = Instant::now();
    }

    fn last(&self) -> Instant {
        *self.0.lock().unwrap_or_else(|err| err.into_inner())
    }
}

/// 只有在 `idle` 时间内没有任何新内容时才判定超时；持续输出的长回答不受总时长限制。
pub async fn with_idle_timeout<T, F, Fut>(idle: Duration, start: F) -> Option<T>
where
    F: FnOnce(StreamActivity) -> Fut,
    Fut: Future<Output = T>,
{
    let activity = StreamActivity(Arc::new(Mutex::new(Instant::now())));
    let stream = start(activity.clone());
    tokio::pin!(stream);

    loop {
        let deadline = activity.last() + idle;
        tokio::select! {
            result = &mut stream => return Some(result),
            _ = sleep_until(deadline) => {
                if activity.last() + idle <= Instant::now() {
                    return None;
                }
            }
        }
    }
}
