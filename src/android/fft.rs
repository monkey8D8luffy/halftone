use super::BANDS;
use rustfft::{num_complex::Complex, FftPlanner};
use std::f32::consts::TAU;

/// 48-band spectrum smoother matching Halftone's Windows audio.rs output range [0.0, 1.0].
pub struct SpectrumEngine {
    smoothed: [f32; BANDS],
    peak: f32,
}

impl SpectrumEngine {
    pub fn new() -> Self {
        Self {
            smoothed: [0.0; BANDS],
            peak: 0.25,
        }
    }

    /// Ingests pre-binned 48-band magnitudes from Android's Visualizer API and applies
    /// fast-attack / musical-decay smoothing + automatic gain leveling.
    pub fn ingest_bands(&mut self, incoming: &[f32]) {
        let mut frame_max: f32 = 0.0;
        for &v in incoming.iter().take(BANDS) {
            if v.is_finite() && v > frame_max {
                frame_max = v;
            }
        }

        // Slow AGC so quiet tracks still animate without clipping loud tracks
        self.peak = (self.peak * 0.985).max(frame_max).max(0.18);
        let gain = 1.0 / self.peak;

        for i in 0..BANDS {
            let raw = incoming.get(i).copied().unwrap_or(0.0);
            let norm = if raw.is_finite() {
                (raw * gain).clamp(0.0, 1.0)
            } else {
                0.0
            };
            let prev = self.smoothed[i];
            let alpha = if norm > prev { 0.58 } else { 0.22 };
            self.smoothed[i] = prev + (norm - prev) * alpha;
        }
    }

    /// Optional pure-Rust FFT path for raw PCM frames (2048 samples) if PCM capture is enabled.
    #[allow(dead_code)]
    pub fn ingest_pcm(&mut self, samples: &[f32]) {
        let n = samples.len().min(2048);
        if n < 64 {
            return;
        }
        let mut planner = FftPlanner::<f32>::new();
        let fft = planner.plan_fft_forward(n);
        let mut buffer: Vec<Complex<f32>> = samples
            .iter()
            .take(n)
            .enumerate()
            .map(|(i, &s)| {
                let win = 0.5 * (1.0 - (TAU * i as f32 / (n as f32 - 1.0)).cos());
                Complex::new(s * win, 0.0)
            })
            .collect();
        fft.process(&mut buffer);

        let half = n / 2;
        let mut bands = [0.0f32; BANDS];
        for (b, slot) in bands.iter_mut().enumerate() {
            let t0 = b as f32 / BANDS as f32;
            let t1 = (b + 1) as f32 / BANDS as f32;
            let lo = ((half as f32).powf(t0) as usize).clamp(1, half - 1);
            let hi = ((half as f32).powf(t1) as usize).clamp(lo + 1, half);
            let mut acc = 0.0f32;
            for c in &buffer[lo..hi] {
                acc += c.norm();
            }
            *slot = (acc / ((hi - lo) as f32 * (n as f32).sqrt())).clamp(0.0, 1.0);
        }
        self.ingest_bands(&bands);
    }

    pub fn current_smoothed(&self) -> Vec<f32> {
        self.smoothed.to_vec()
    }

    /// Smooth organic motion fallback used only when an app blocks Android Visualizer capture
    /// or before RECORD_AUDIO is granted, so dot-matrix lyrics stay alive while music plays.
    pub fn fallback_groove(&mut self, t: f32) -> Vec<f32> {
        let beat = ((t * 2.05 * TAU).sin() * 0.5 + 0.5).powf(2.4);
        let sway = (t * 0.65 * TAU).sin() * 0.5 + 0.5;
        for i in 0..BANDS {
            let x = i as f32 / (BANDS as f32 - 1.0);
            let bass = (1.0 - x * 2.2).max(0.0) * (0.28 + 0.42 * beat);
            let mids = (-(x - 0.38).powi(2) * 16.0).exp()
                * (0.18 + 0.24 * ((t * 3.1 + x * 9.0).sin() * 0.5 + 0.5));
            let highs = (-(x - 0.78).powi(2) * 20.0).exp()
                * (0.08 + 0.14 * sway * ((t * 5.3 + x * 17.0).cos() * 0.5 + 0.5));
            let target = (bass + mids + highs).clamp(0.0, 0.85);
            self.smoothed[i] = self.smoothed[i] * 0.72 + target * 0.28;
        }
        self.smoothed.to_vec()
    }

    pub fn decay_to_zero(&mut self) -> Vec<f32> {
        for v in &mut self.smoothed {
            *v *= 0.72;
            if *v < 0.002 {
                *v = 0.0;
            }
        }
        self.smoothed.to_vec()
    }
}
