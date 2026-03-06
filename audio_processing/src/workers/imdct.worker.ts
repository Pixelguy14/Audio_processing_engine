import type { IMDCTRequest, IMDCTResponse } from './types';

const ctx = self as unknown as DedicatedWorkerGlobalScope;

const N = 1024;
const M = N / 2;

// Global buffers to prevent Garbage Collection
const timeOutput = new Float32Array(N);

// dequantization is used to convert quantized integers back to floating point estimates.
// In a real codec, the 'stepSize' is controlled by the bitrate target.
function dequantize(data: Float32Array, stepSize: number = 0.05): Float32Array {
    if (stepSize === 1) return data; // Lossless bypass

    for (let i = 0; i < data.length; i++) {
        // Uniform Scalar Reconstruction: Value = QuantizedIndex * StepSize
        // Note: data[i] should already be 'rounded' by the MDCT worker
        data[i] = data[i] * stepSize;
    }
    return data;
}

// pcmData back from the IMDCT worker, it is a 1024-sample window that has been "Sine Windowed" twice (once in MDCT, once in IMDCT). 
// Because of the Principle of Time-Domain Aliasing Cancellation (TDAC), you cannot simply play these frames back-to-back.
// perform_imdct uses the standard O(N^2) formulation to guarantee mathematical perfect reconstruction
function perform_imdct(freqs: Float32Array): Float32Array {
    for (let n = 0; n < N; n++) {
        let sum = 0;
        for (let k = 0; k < M; k++) {
            const angle = (Math.PI / M) * (n + 0.5 + M / 2) * (k + 0.5);
            sum += freqs[k] * Math.cos(angle);
        }
        timeOutput[n] = sum * (2 / M); // Scaled for unity gain
    }

    // Windowing (Symmetry with MDCT)
    for (let n = 0; n < N; n++) {
        timeOutput[n] *= Math.sin((Math.PI / N) * (n + 0.5));
    }
    return timeOutput;
}

// Main entry: reconstructs audio from compressed frequency bins.
// Called by the main thread after receiving quantized data from MDCT.
ctx.onmessage = (event: MessageEvent<IMDCTRequest>) => {
    const { type, payload } = event.data;
    if (type !== 'RECONSTRUCT_FRAME') return;

    const start = performance.now();

    // De-quantize using the same stepSize that MDCT used for quantization
    const restoredFreqs = dequantize(payload.compressedBuffer, payload.stepSize);

    // Transform back to Time-Domain
    const pcmData = perform_imdct(restoredFreqs);

    // Transfer back to UI
    const output = new Float32Array(pcmData);
    const response: IMDCTResponse = {
        type: 'FRAME_RECONSTRUCTED',
        payload: {
            pcmData: output,
            metrics: { processTimeMs: performance.now() - start }
        }
    };

    ctx.postMessage(response, [output.buffer]);
};