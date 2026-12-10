use std::time::Instant;

/// Monotonic timer matching PRD Section 2.2 & 7.4.
pub struct MonotonicTimer {
    started_at: Instant,
}

impl MonotonicTimer {
    pub fn start() -> Self {
        Self {
            started_at: Instant::now(),
        }
    }

    pub fn elapsed_ms(&self) -> f64 {
        let ms = self.started_at.elapsed().as_secs_f64() * 1000.0;
        (ms * 100.0).round() / 100.0
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn monotonic_timer_is_non_negative() {
        let t = MonotonicTimer::start();
        assert!(t.elapsed_ms() >= 0.0);
    }
}
