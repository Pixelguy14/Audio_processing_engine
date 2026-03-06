import type { MDCTRequest, MDCTResponse } from './types';
// A dedicated web worker runs scripts in a separate, background operating system thread, within a unique global context called the DedicatedWorkerGlobalScope. 
// This allows performance-intensive tasks to run without blocking the main browser thread, keeping the user interface responsive. 

// Aiming for production-grade DSP (Digital Signal Processing) engine
const ctx = self as unknown as DedicatedWorkerGlobalScope;

// Pre-calculate tables to save CPU cycles
const N = 1024; // M (output bins) is 512
const M = N / 2;
const SAMPLE_RATE = 44100;

// Reusable calculation buffers (zero allocation during loop)
const freqOutput = new Float32Array(M);
const barkEnergies = new Float32Array(25); // 24 Bark bands + padding
const thresholdBuffer = new Float32Array(M);

// Pre-calculate the Bark Map to avoid Math.atan in the hot loop
const barkMap = new Uint8Array(M);
const hzPerBin = (SAMPLE_RATE / 2) / M;
for (let i = 0; i < M; i++) {
    const f = i * hzPerBin;
    barkMap[i] = Math.min(24, Math.floor(13 * Math.atan(0.00076 * f) + 3.5 * Math.atan((f / 7500) ** 2))); // this is the bark scale equation
}

// Helper: Apply Sine Window (Standard for MDCT)
// applies the sine window to the audio buffer
const apply_sine_window = (data: Float32Array) => {
    const N = data.length;
    for (let n = 0; n < N; n++) {
        data[n] *= Math.sin((Math.PI / N) * (n + 0.5)); // this is the sine window equation
    }
};

// Map bitrate (kbps) to quantization step size
// Lower bitrate = larger step = more aggressive quantization = more zeroed bins
function bit_rate_to_step_size(bitRateTarget: number): number {
    // Clamp to valid range
    const clamped = Math.max(32, Math.min(320, bitRateTarget));
    // Inverse mapping: 320kbps → 0.01 (near-lossless), 32kbps → 0.5 (heavy compression)
    return 0.01 + (1 - (clamped - 32) / (320 - 32)) * 0.49;
}

// This is the main entry point for the worker
// It is used to send the audio buffer to the worker for processing
// The worker then processes the audio buffer and sends the result back to the main thread
self.onmessage = (event: MessageEvent<MDCTRequest>) => {
    const { type, payload } = event.data;
    if (type !== 'PROCESS_FRAME') return;

    const start = performance.now();
    const samples = payload.samples;
    const stepSize = bit_rate_to_step_size(payload.bitRateTarget);

    apply_sine_window(samples);

    // Transform of the audio buffer
    const frequencyData = perform_mdct(samples);

    // Psychoacoustics masking
    const thresholds = calculate_masking(frequencyData);

    // Pruning with dynamic stepSize from bitrate target
    // If isLossless is true, we bypass masking and quantization
    let compressed;
    if (payload.isLossless) {
        compressed = new Float32Array(frequencyData);
    } else {
        compressed = apply_masking(frequencyData, thresholds, stepSize);
    }

    // Count zeroed bins for compression ratio metric
    let zeroBinCount = 0;
    for (let i = 0; i < compressed.length; i++) {
        if (compressed[i] === 0) zeroBinCount++;
    }

    // ─── Quantization Noise: original_coeff - dequantized_coeff ───
    const quantNoise = new Float32Array(M);
    const effectiveStep = payload.isLossless ? 1 : stepSize;
    for (let i = 0; i < M; i++) {
        const dequantized = compressed[i] * effectiveStep;
        quantNoise[i] = frequencyData[i] - dequantized;
    }

    const response: MDCTResponse = {
        type: 'FRAME_PROCESSED',
        payload: {
            frequencyData: new Float32Array(frequencyData),
            compressedBuffer: compressed,
            maskingThreshold: new Float32Array(thresholds),
            quantizationNoise: quantNoise,
            stepSize: payload.isLossless ? 1 : stepSize,
            windowType: 'long', // Fixed N=1024 — future: detect transients for 'short'
            metrics: {
                processTimeMs: performance.now() - start,
                zeroBinCount
            }
        }
    };

    // Zero-copy transfer via Transferable Objects
    ctx.postMessage(response, [
        response.payload.frequencyData.buffer,
        response.payload.compressedBuffer.buffer,
        response.payload.maskingThreshold.buffer,
        response.payload.quantizationNoise.buffer
    ]);
};

// perform_mdct is a function that is used to perform the MDCT on the audio buffer
// MDCT stands for Modified Discrete Cosine Transform
// It is used to convert the audio buffer from the time domain to the frequency domain
// This is a fast implementation of the MDCT using the FFT to reach O(N log N) complexity
// perform_mdct uses the standard O(N^2) formulation to guarantee mathematical perfect reconstruction
// Once the pipeline is validated, this can be swapped back for an optimized version.
function perform_mdct(x: Float32Array): Float32Array {
    for (let k = 0; k < M; k++) {
        let sum = 0;
        for (let n = 0; n < N; n++) {
            const angle = (Math.PI / M) * (n + 0.5 + M / 2) * (k + 0.5);
            sum += x[n] * Math.cos(angle);
        }
        freqOutput[k] = sum;
    }
    return freqOutput;
}


// calculate_masking is a function that is used to calculate the masking threshold
// It is used to reduce the artifacts caused by the MDCT and psychoacoustics
function calculate_masking(freqs: Float32Array): Float32Array {
    barkEnergies.fill(0);
    thresholdBuffer.fill(0);

    // Aggregate (O(M))
    for (let i = 0; i < M; i++) {
        barkEnergies[barkMap[i]] += Math.abs(freqs[i]);
    }

    // Pre-calculate Bark Energies with the bark scale equation
    for (let i = 0; i < M; i++) {
        const b = barkMap[i];
        // Check energy of current, previous, and next bark band
        const e = barkEnergies[b]; // this is the energy of the current bark band
        const ePrev = b > 0 ? barkEnergies[b - 1] : 0; // this is the energy of the previous bark band
        const eNext = b < 24 ? barkEnergies[b + 1] : 0; // this is the energy of the next bark band

        // Psychoacoustic Spreading Function (Simplified)
        // A sound in one Bark band masks lower-energy sounds in the same and adjacent bands.
        // We use a much smaller factor (0.01) to ensure the fundamental survives.
        thresholdBuffer[i] = Math.max(e * 0.01, ePrev * 0.005, eNext * 0.005);
    }
    return thresholdBuffer;
}

// apply_masking zeroes out sub-threshold bins and quantizes the rest
function apply_masking(freqs: Float32Array, thresholds: Float32Array, stepSize: number): Float32Array {
    const masked = new Float32Array(freqs.length);
    for (let i = 0; i < freqs.length; i++) {
        const val = Math.abs(freqs[i]);
        // If a bin is part of a strong energy band (threshold), it must be significant to survive.
        // We also ensure that very quiet bins are pruned regardless of masking.
        if (val < thresholds[i] || val < 0.001) {
            masked[i] = 0;
        } else {
            masked[i] = Math.round(freqs[i] / stepSize);
        }
    }
    return masked;
}
