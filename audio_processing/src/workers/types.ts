// MDCT Request is a response which is sent from the main thread to the worker
// It is used to send the audio buffer to the worker for processing
export interface MDCTRequest {
    type: 'PROCESS_FRAME';
    payload: {
        samples: Float32Array; // The audio buffer to be processed
        bitRateTarget: number; // The target bit rate kbps (32–320)for the compressed buffer
        isLossless?: boolean;  // If true, bypass masking & quantization for SNR testing
    };
}

// This is the response that is sent from the worker to the main thread
// It is used to send the frequency data and compressed buffer to the main thread
export interface MDCTResponse {
    type: 'FRAME_PROCESSED';
    payload: {
        frequencyData: Float32Array;    // For Canvas Visualization
        compressedBuffer: Float32Array;  // The "lossy" quantized result
        maskingThreshold: Float32Array;  // For audibility floor overlay
        quantizationNoise: Float32Array; // Per-bin: original_coeff - dequantized_coeff
        stepSize: number;                // The stepSize used, passed through to IMDCT
        windowType: 'long' | 'short';   // Window type used for this frame
        metrics: {
            processTimeMs: number;       // Added for visualization metrics
            zeroBinCount: number;        // Number of zeroed-out bins (for compression ratio)
        };
    };
}

// part of the Psychoacoustic brain

// IMDCT Request is a response which is sent from the main thread to the worker
// It is used to send the audio buffer to the worker for processing
export interface IMDCTRequest {
    type: 'RECONSTRUCT_FRAME';
    payload: {
        compressedBuffer: Float32Array;  // The masked/quantized frequency bins
        stepSize: number;                // Must match MDCT's stepSize for correct dequantization
    };
}

// This is the response that is sent from the worker to the main thread
// It is used to send the audio buffer to the worker for processing
export interface IMDCTResponse {
    type: 'FRAME_RECONSTRUCTED';
    payload: {
        pcmData: Float32Array; // Time-domain samples (N=1024)
        metrics: {
            processTimeMs: number;
        };
    };
}