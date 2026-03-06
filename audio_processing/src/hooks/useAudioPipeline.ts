import { useCallback, useRef } from 'react';
import type { SpectrogramFrame } from '../store/useAudioStore';
import { useAudioStore } from '../store/useAudioStore';
import MDCTWorker from '../workers/mdct.worker?worker';
import IMDCTWorker from '../workers/imdct.worker?worker';

// useAudioPipeline manages the full MDCT → Quantize → IMDCT → OLA loop.
// It processes the entire file statically/upfront.
export const useAudioPipeline = () => {
    const mdctWorker = useRef<Worker | null>(null);
    const imdctWorkerRef = useRef<Worker | null>(null);
    const isProcessingRef = useRef(false);

    // OLA history buffer: holds the tail (last 512 samples) of the previous IMDCT frame
    const historyBufferRef = useRef<Float32Array>(new Float32Array(512));

    // Full static processing buffers
    const reconstructedDataRef = useRef<Float32Array | null>(null);
    const spectrogramFramesRef = useRef<SpectrogramFrame[]>([]);

    const writeOffsetRef = useRef<number>(0);
    const frameCountRef = useRef<number>(0);
    const totalBinsRef = useRef<number>(0);
    const totalZeroBinsRef = useRef<number>(0);
    const pipelineStartRef = useRef<number>(0);

    const setFrequencyData = useAudioStore((state) => state.setFrequencyData);
    const setProcessingState = useAudioStore((state) => state.setProcessingState);

    const processAudio = useCallback((audioBuffer: AudioBuffer) => {
        // Kill current loop and clear old data
        isProcessingRef.current = false;
        historyBufferRef.current.fill(0);
        frameCountRef.current = 0;
        writeOffsetRef.current = 0;
        totalBinsRef.current = 0;
        totalZeroBinsRef.current = 0;

        const channelData = audioBuffer.getChannelData(0);
        const totalSamples = channelData.length;

        // Pre-allocate the full reconstructed buffer upfront
        reconstructedDataRef.current = new Float32Array(totalSamples);
        spectrogramFramesRef.current = [];

        // Update UI to show processing has started
        setProcessingState(true, 0);
        pipelineStartRef.current = performance.now();

        // Reset store for new processing
        useAudioStore.getState().setReconstructedBuffer(reconstructedDataRef.current);
        useAudioStore.getState().setReconstructedOffset(0);
        useAudioStore.getState().setResidualBuffer(null as unknown as Float32Array);

        // Re-initialize Workers (terminate any pending work)
        if (mdctWorker.current) {
            mdctWorker.current.onmessage = null;
            mdctWorker.current.terminate();
        }
        mdctWorker.current = new MDCTWorker();

        if (imdctWorkerRef.current) {
            imdctWorkerRef.current.onmessage = null;
            imdctWorkerRef.current.terminate();
        }
        imdctWorkerRef.current = new IMDCTWorker();

        const N = 1024;
        const hop = 512;
        let offset = 0;
        isProcessingRef.current = true;

        // read settings once at start
        const bitRateTarget = useAudioStore.getState().bitRateTarget;
        const isLossless = useAudioStore.getState().isLossless;

        // requestNextFrame: dispatches one MDCT frame to the worker.
        // Processes the entire file statically, not waiting for isPlaying.
        const requestNextFrame = () => {
            if (!isProcessingRef.current) return;

            if (offset + N <= channelData.length) {
                const frameSamples = channelData.slice(offset, offset + N);
                mdctWorker.current?.postMessage({
                    type: 'PROCESS_FRAME',
                    payload: {
                        samples: frameSamples,
                        bitRateTarget,
                        isLossless
                    }
                }, [frameSamples.buffer]);

                offset += hop;

                // Update processing progress randomly to avoid thrashing CPU
                if (frameCountRef.current % 100 === 0) {
                    const pct = Math.floor((offset / totalSamples) * 100);
                    setProcessingState(true, Math.min(99, pct));
                }
            } else {
                // All frames dispatched — finalize
                isProcessingRef.current = false;
                setProcessingState(true, 100);
                finalizePipeline(totalSamples);
            }
        };

        // IMDCT handler: receives 1024-sample PCM frame, applies OLA, writes to buffer.
        // Because we used a Sine Window in the worker: w[n] = sin(π/N * (n + 0.5))
        // When applied during MDCT and again during IMDCT, w²[n] satisfies the PR Property.
        // OLA pattern: output[i] = pcmData[i] + historyBuffer[i], save pcmData[i+512] for next.
        imdctWorkerRef.current.onmessage = (e: MessageEvent) => {
            if (e.data.type !== 'FRAME_RECONSTRUCTED') return;

            const { pcmData } = e.data.payload; // Length 1024
            const reconBuf = reconstructedDataRef.current;
            if (!reconBuf) return;

            const history = historyBufferRef.current;

            for (let i = 0; i < hop; i++) {
                // First 512: overlap-add with history from previous frame
                const sample = pcmData[i] + history[i];
                // Second 512: save as new history for the next frame
                history[i] = pcmData[i + hop];

                // Write into the pre-allocated output buffer
                const idx = writeOffsetRef.current + i;
                if (idx < reconBuf.length) {
                    reconBuf[idx] = sample;
                }
            }
            writeOffsetRef.current += hop;
            frameCountRef.current++;

            // We request the next MDCT frame ONLY after IMDCT confirms this one is done.
            requestNextFrame();
        };

        mdctWorker.current.onmessage = (e: MessageEvent) => {
            if (!isProcessingRef.current) return;

            if (e.data.type === 'FRAME_PROCESSED') {
                const { frequencyData, maskingThreshold, metrics, compressedBuffer, stepSize, quantizationNoise, windowType } = e.data.payload;

                // Track compression metrics
                totalBinsRef.current += frequencyData.length;
                totalZeroBinsRef.current += metrics.zeroBinCount;

                // Save locally to static buffer (including diagnostic data)
                spectrogramFramesRef.current.push({
                    freq: new Float32Array(frequencyData),
                    mask: maskingThreshold ? new Float32Array(maskingThreshold) : null,
                    quantNoise: quantizationNoise ? new Float32Array(quantizationNoise) : null,
                    windowType: windowType || 'long'
                });

                // Forward compressed data to IMDCT with matching stepSize for dequantization
                imdctWorkerRef.current?.postMessage({
                    type: 'RECONSTRUCT_FRAME',
                    payload: { compressedBuffer, stepSize }
                }, [compressedBuffer.buffer]);
            }
        };

        // Seed the pipeline with the very first frame
        requestNextFrame();
    }, [setFrequencyData]);

    // Called when all frames have been processed
    const finalizePipeline = (totalSamples: number) => {
        const reconBuf = reconstructedDataRef.current;
        if (!reconBuf) return;

        // Final offset update and completion of progress
        useAudioStore.getState().setReconstructedOffset(writeOffsetRef.current);

        const { masterBuffer } = useAudioStore.getState();
        if (masterBuffer) {
            const original = masterBuffer.getChannelData(0);
            const START_SKIP = 512; // Skip initial aliasing

            // 1. Run the Correlation Scanner (Expanded range to find absolute North)
            let bestShift = 0;
            let minDiff = Infinity;
            for (let shift = 0; shift <= 1024; shift++) {
                const diff = Math.abs(original[START_SKIP + shift] - reconBuf[START_SKIP]);
                if (diff < minDiff) {
                    minDiff = diff;
                    bestShift = shift;
                }
            }

            console.log(`>>> BEST ALIGNMENT FOUND: Shift ${bestShift} (Diff: ${minDiff})`);

            // Update the store so the UI knows where the valid data begins
            useAudioStore.getState().setAlgoDelay(bestShift);

            // 2. Calculate Residual using the DYNAMIC shift
            const len = Math.min(writeOffsetRef.current - START_SKIP, original.length - START_SKIP - bestShift);

            if (len > 0) {
                const residual = new Float32Array(len);
                let sumSqResidual = 0;
                let sumSqSignal = 0;

                for (let i = 0; i < len; i++) {
                    const rIdx = i + START_SKIP;
                    const oIdx = rIdx + bestShift;

                    residual[i] = original[oIdx] - reconBuf[rIdx];

                    // For SNR calculation
                    sumSqResidual += residual[i] * residual[i];
                    sumSqSignal += original[oIdx] * original[oIdx];
                }

                // SNR (dB) = 10 * log10(SignalPower / NoisePower)
                const snr = 10 * Math.log10(sumSqSignal / (sumSqResidual || 1e-10));

                // --- COMPRESSION METRICS ---
                const rawSizeMB = (totalSamples * 4) / (1024 * 1024);
                const sparsity = (totalZeroBinsRef.current / (totalBinsRef.current || 1)) * 100;

                // Estimating bitstream size: Non-zero bins * (approx 1.5 bytes for quantized index + sign)
                // In a real codec like MP3/AAC, this is further reduced by Huffman/Arithmetic coding
                const estCompressedMB = ((totalBinsRef.current - totalZeroBinsRef.current) * 1.5) / (1024 * 1024);
                const reduction = ((rawSizeMB - estCompressedMB) / rawSizeMB) * 100;

                console.log('>>> PIPELINE PERFORMANCE REPORT <<<');
                console.log(`- Reconstruction SNR: ${snr.toFixed(2)} dB`);
                console.log(`- Best Alignment: Shift ${bestShift}`);
                console.log(`- Data Sparsity (Zeroed Bins): ${sparsity.toFixed(1)}%`);
                console.log(`- Original Size: ${rawSizeMB.toFixed(2)} MB (PCM Float32)`);
                console.log(`- Estimated Compressed: ${estCompressedMB.toFixed(2)} MB`);
                console.log(`- Estimated Savings: ${reduction.toFixed(1)}%`);
                console.log('------------------------------------');

                useAudioStore.getState().setAlgoDelay(bestShift);
                useAudioStore.getState().setResidualBuffer(residual);
            }
        }

        // Pass accumulated static graphs to UI and close loading state
        setFrequencyData(spectrogramFramesRef.current, {
            processTimeMs: performance.now() - pipelineStartRef.current,
            zeroBinCount: totalZeroBinsRef.current
        });

        setTimeout(() => {
            setProcessingState(false, 100);
        }, 100);

        console.log(`Pipeline complete: ${frameCountRef.current} frames, ${writeOffsetRef.current}/${totalSamples} samples statically rendered.`);
    };

    return { processAudio };
};
