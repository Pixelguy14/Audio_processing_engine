# 🌌 Signal Processing Engine: High-Fidelity Audio Codec Lab

A professional systems engineering platform designed to demonstrate the mathematical principles of lossy audio compression. This engine implements a real-time, zero-allocation processing pipeline using **Type-IV MDCT**, **Psychoacoustic Masking**, and **Time-Domain Aliasing Cancellation (TDAC)**.

![License](https://img.shields.io/badge/license-MIT-blue.svg)
![React](https://img.shields.io/badge/React-19-blue?logo=react)
![Tailwind](https://img.shields.io/badge/Tailwind-v4-38bdf8?logo=tailwind-css)
![Vite](https://img.shields.io/badge/Vite-8_Beta-646cff?logo=vite)

---

## 🚀 The Core Objective
Standard audio files are "black boxes" of compressed data. This engine provides a "Laboratory View" of what happens inside a modern codec like MP3 or AAC. By transforming raw PCM (Pulse Code Modulation) samples into the frequency domain, applying human-hearing models (Bark Scales), and reconstructing the signal, this project proves that we can discard over 90% of data while maintaining high-fidelity audibility.

---

## 🛠️ Engineering Architecture

### 1. High-Performance Memory Management
- **Zero-Copy Pipeline:** Utilizes **Transferable Objects** (`ArrayBuffer` ownership transfer) to bridge the Main UI thread and Background Workers. This prevents the "cloning overhead" that typically bottlenecks high-frequency DSP in JavaScript.
- **Global Buffer Reuse:** Both MDCT and IMDCT workers utilize pre-allocated `Float32Array` global buffers. This eliminates garbage collection (GC) spikes during real-time 44.1kHz processing.
- **Double Buffering:** Implements a `workBuffer` vs `masterBuffer` pattern to protect source data while allowing destructive transforms in background threads.

### 2. Thread Isolation (Multi-Core Processing)
- **MDCT Worker:** Handles forward transformation, Bark Scale mapping, and psychoacoustic pruning.
- **IMDCT Worker:** Handles dequantization and the inverse transform.
- **UI Thread:** Exclusively dedicated to 60fps canvas rendering and user interaction via **Zustand** state synchronization. **Memoized SNR logic** ensures O(1) render performance even on 200MB audio buffers.

---

## 🧬 Mathematical Implementation

### The Transform (MDCT / IMDCT)
The engine utilizes the **Modified Discrete Cosine Transform**, defined by the kernel:
$$X_k = \sum_{n=0}^{2N-1} x_n \cos \left[ \frac{\pi}{N} \left( n + \frac{1}{2} + \frac{N}{2} \right) \left( k + \frac{1}{2} \right) \right]$$

To ensure **Perfect Reconstruction (PR)**, the pipeline implements:
- **Sine Windowing:** Applied to each 1024-sample frame to prevent spectral leakage.
- **Overlap-Add (OLA):** A 50% "hop" strategy where the tail of the previous frame cancels the aliasing of the current frame (TDAC).

### The Psychoacoustic Brain
- **Critical Bands:** Maps linear frequency bins to **24 Bark Scales**, approximating the human ear's non-linear filter bank.
- **Spreading Function:** Implements a triangular masking curve where loud signals suppress adjacent frequency bins.
- **Dynamic Quantization:** Maps a target bitrate (32kbps–320kbps) to a variable `stepSize`, controlling the "lossiness" of the reconstruction.

---

## 🎨 The "Cyber-Fade" Interface
Designed for **Technical Maximalism**, the dashboard provides real-time scientific feedback:
- **Spectral Domain:** Live spectrogram with **Bilinear XY Interpolation** for smooth spectral flows.
- **Temporal Domain:** Dual-waveform overlay comparing **Source PCM** against **Reconstructed Signal** with micro-alignment support.
- **Master Transport:** Sample-locked synchronized seeking and A/B switching across Original, Compressed, and Residual streams.
- **Null-Test Protocol:** Automated phase-alignment scanner to isolate quantization noise.
- **SNR Dashboard:** Real-time A-Weighted SNR metrics and live compression ratio tracking.

---

## 📦 Installation & Setup

### Requirements
- **Node.js** v22+
- **Docker** (Optional, for production deployment)

### Local Development
```bash
# Clone the repository
git clone https://github.com/your-portfolio/audio-processing-engine.git

# Install dependencies
cd audio_processing
npm install

# Start the dev server
npm run dev
```

### Production Deployment (Docker)
The project includes a multi-stage Dockerfile optimized for Nginx serving.
```bash
# Build the image
docker build -t audio-engine-app .

# Run the container
docker run -d -p 8081:80 --name audio-engine-container audio-engine-app
```

---

## 📈 Sprints & Development Notes

### Sprint 1: Infrastructure
- Established the Vite/React core.
- Configured **Tailwind v4 CSS-first** theme.
- Integrated **Zustand** for atomic state updates.

### Sprint 2: The DSP Engine
- Implemented $O(N^2)$ forward and inverse transforms.
- Verified mathematical integrity via the **440Hz Sine Wave Diagnostic**.
- Refactored all internal logic to **snake_case** for engineering consistency.

### Sprint 4: Performance & Professional Analytics
- **Bilinear Rendering:** Implemented full XY interpolation in the spectrogram for professional-grade "Smooth Lava" visuals.
- **Null-Test Engine:** Added automated phase-alignment to minimize residual energy and expose pure quantization noise.
- **Master Transport:** Centralized 3-channel synchronized playback routing.
- **Memoization:** Fixed O(N) SNR bottleneck, enabling 60fps UI on long (3min+) audio samples.

---

## 🔬 Scientific Validation
The engine's accuracy is measured via:
- **Lossless SNR:** $>140$ dB (Floating point limit).
- **Lossy SNR:** $40–80$ dB (Standard perceptual quality).
- **Residual Analysis:** Silence or faint white noise during perfect alignment.
