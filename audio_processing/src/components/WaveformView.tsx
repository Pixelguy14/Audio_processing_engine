import React, { useRef, useEffect, useState, useCallback, useId, useMemo } from 'react';
import { Play, Pause, ZoomIn, ZoomOut, Info, ActivitySquare, Layers } from 'lucide-react';
import { useAudioStore } from '../store/useAudioStore';
import { useGlobalAudioTicker } from '../hooks/useGlobalAudioTicker';

// ─── Utility: Compute A-Weighted SNR in dB ───

/**
 * Applies an A-Weighting filter to a sample at a specific frequency.
 * This is an approximation of the human ear's frequency response.
 */
function getAWeighting(freq: number): number {
    const f2 = freq * freq;
    const f4 = f2 * f2;
    const f8 = f4 * f4;

    // Standard A-weighting curve formula
    const num = 1.2588966e14 * f8;
    const den = (f2 + 158.5) * Math.sqrt((f2 + 20.6) * (f2 + 12194) * (f2 + 20.6) * (f2 + 12194)) * (f2 + 107.7) * (f2 + 737.9);

    const ra = num / den;
    return ra;
}

// ─── Optimized A-Weighted SNR ───
function computeWeightedSNR(original: Float32Array, residual: Float32Array, sampleRate: number): number {
    const len = Math.min(original.length, residual.length);
    if (len === 0) return 0;

    let signalPower = 0;
    let noisePower = 0;

    const spectrum = computeErrorSpectrum(residual, 128);
    const hzPerBin = (sampleRate / 2) / 128;

    let weightingSum = 0;
    for (let b = 0; b < spectrum.length; b++) {
        const freq = b * hzPerBin;
        weightingSum += spectrum[b] * getAWeighting(freq);
    }

    const weightFactor = weightingSum / (spectrum.length || 1);

    for (let i = 0; i < len; i++) {
        signalPower += original[i] * original[i];
        noisePower += residual[i] * residual[i];
    }

    const weightedNoisePower = noisePower * weightFactor;

    if (weightedNoisePower === 0) return Infinity;
    return 10 * Math.log10(signalPower / weightedNoisePower);
}

// ─── Utility: Simple FFT magnitude for error spectrum (real-only, power-of-2) ───
function computeErrorSpectrum(residual: Float32Array, numBins: number = 64): Float32Array {
    const len = Math.min(residual.length, 8192);
    const spectrum = new Float32Array(numBins);
    const binWidth = Math.floor(len / 2 / numBins);
    if (binWidth === 0) return spectrum;

    for (let b = 0; b < numBins; b++) {
        let energy = 0;
        const startFreq = b * binWidth;
        const endFreq = startFreq + binWidth;
        for (let k = startFreq; k < endFreq && k < len / 2; k++) {
            let re = 0, im = 0;
            const step = Math.max(1, Math.floor(len / 512));
            for (let n = 0; n < len; n += step) {
                const angle = (2 * Math.PI * k * n) / len;
                re += residual[n] * Math.cos(angle);
                im -= residual[n] * Math.sin(angle);
            }
            energy += Math.sqrt(re * re + im * im);
        }
        spectrum[b] = energy / binWidth;
    }

    let max = 0;
    for (let i = 0; i < numBins; i++) if (spectrum[i] > max) max = spectrum[i];
    if (max > 0) for (let i = 0; i < numBins; i++) spectrum[i] /= max;
    return spectrum;
}

// ─── Mini Waveform Player (Optimized: Global Ticker + OffscreenCanvas + RMS) ───
interface MiniPlayerProps {
    label: string;
    color: string;
    bgColor: string;
    buffer: Float32Array | null;
    sampleRate: number;
}

const MiniPlayer: React.FC<MiniPlayerProps> = ({ label, color, bgColor, buffer, sampleRate }) => {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const waveformCacheRef = useRef<HTMLCanvasElement | null>(null);
    const tickerId = useId();
    const { subscribe, unsubscribe } = useGlobalAudioTicker();

    const isPlaying = useAudioStore(s => s.isPlaying);
    const [seekPos, setSeekPos] = useState(0);

    const CANVAS_W = 400;
    const CANVAS_H = 40;

    // ─── Memoized Waveform Render (OffscreenCanvas) ───
    // Only re-renders when buffer data changes, not on every seek update
    useEffect(() => {
        const cache = document.createElement('canvas');
        cache.width = CANVAS_W;
        cache.height = CANVAS_H;
        const ctx = cache.getContext('2d');
        if (!ctx) return;

        const amp = CANVAS_H / 2;

        ctx.fillStyle = bgColor;
        ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

        if (!buffer || buffer.length === 0) {
            ctx.fillStyle = color;
            ctx.font = '10px "JetBrains Mono", monospace';
            ctx.textAlign = 'center';
            ctx.fillText('NO DATA', CANVAS_W / 2, CANVAS_H / 2 + 4);
        } else {
            const totalLength = useAudioStore.getState().masterBuffer?.length || buffer.length;
            const step = Math.ceil(totalLength / CANVAS_W);

            // ─── RMS Envelope Rendering ───
            // Instead of min/max spikes, we render the RMS energy per pixel column.
            // This shows perceived loudness, which is what engineers expect.
            ctx.beginPath();
            ctx.strokeStyle = color;
            ctx.lineWidth = 1;

            for (let i = 0; i < CANVAS_W; i++) {
                const startIdx = i * step;
                if (startIdx >= buffer.length) break;

                let sumSq = 0;
                let count = 0;
                const maxSamplesToRead = Math.min(step, 100);
                const stride = Math.max(1, Math.floor(step / maxSamplesToRead));

                for (let j = 0; j < step; j += stride) {
                    const idx = startIdx + j;
                    if (idx >= buffer.length) break;
                    sumSq += buffer[idx] * buffer[idx];
                    count++;
                }

                const rms = Math.sqrt(sumSq / (count || 1));
                // Draw symmetric RMS envelope around center
                const yTop = amp - rms * amp;
                const yBot = amp + rms * amp;
                ctx.moveTo(i, yTop);
                ctx.lineTo(i, yBot);
            }
            ctx.stroke();
        }

        waveformCacheRef.current = cache;
    }, [buffer, color, bgColor]);

    // ─── Composite: cached waveform + seek line (cheap per-frame) ───
    const drawComposite = useCallback(() => {
        const canvas = canvasRef.current;
        const cache = waveformCacheRef.current;
        if (!canvas || !cache) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        // Blit cached waveform
        ctx.drawImage(cache, 0, 0);

        // Draw seek line (only element that changes per frame)
        const seekX = seekPos * CANVAS_W;
        ctx.strokeStyle = 'rgba(204, 255, 0, 0.8)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(seekX, 0);
        ctx.lineTo(seekX, CANVAS_H);
        ctx.stroke();
    }, [seekPos]);

    // Redraw composite when seekPos or cache changes
    useEffect(() => {
        drawComposite();
    }, [drawComposite]);

    // ─── Global Ticker Subscription (Syncs Visual Playhead) ───
    useEffect(() => {
        if (!isPlaying || !buffer) {
            if (!isPlaying) setSeekPos(0);
            return;
        }

        subscribe(tickerId, () => {
            // Use the globalSeekPos from the store for perfect sync.
            setSeekPos(useAudioStore.getState().globalSeekPos);
        });

        return () => unsubscribe(tickerId);
    }, [isPlaying, buffer, subscribe, unsubscribe, tickerId]);

    const handleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
        const canvas = canvasRef.current;
        if (!canvas || !buffer) return;
        const rect = canvas.getBoundingClientRect();
        const pos = (e.clientX - rect.left) / rect.width;

        // Broadcast seek to everyone
        useAudioStore.getState().setGlobalSeekPos(pos);
    };

    const duration = buffer ? (buffer.length / sampleRate).toFixed(1) : '0.0';

    return (
        <div className="flex items-center gap-3 p-3 bg-black/40 border border-obsidian-border shadow-inner min-h-[64px]">
            <div className={`p-3 transition-all flex-shrink-0 min-w-[44px] min-h-[44px] flex items-center justify-center ${isPlaying ? 'text-cyber-blue shadow-[0_0_8px_rgba(58,134,255,0.4)]' : 'text-slate-600'}`}>
                <ActivitySquare size={18} />
            </div>
            <div className="flex-1 flex flex-col gap-1 min-w-0">
                <div className="flex items-center justify-between">
                    <span className="text-[10px] font-bold uppercase tracking-wider font-michroma" style={{ color }}>{label}</span>
                    <span className="text-[10px] text-slate-400 font-mono">{duration}s</span>
                </div>
                <div className="relative h-10 w-full bg-black/20 rounded overflow-hidden">
                    <canvas
                        ref={canvasRef}
                        width={CANVAS_W}
                        height={CANVAS_H}
                        onClick={handleClick}
                        className="absolute inset-0 w-full h-full cursor-pointer"
                    />
                </div>
            </div>
        </div>
    );
};

// ─── Error Spectrum Waterfall View ───
const ErrorSpectrumWaterfall: React.FC<{ residual: Float32Array | null }> = ({ residual }) => {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const containerRef = useRef<HTMLDivElement>(null);

    // ─── Canvas Resize System ───
    useEffect(() => {
        const resizeCanvas = () => {
            if (containerRef.current && canvasRef.current) {
                canvasRef.current.width = containerRef.current.clientWidth;
                canvasRef.current.height = containerRef.current.clientHeight;
            }
        };

        const observer = new ResizeObserver(resizeCanvas);
        if (containerRef.current) observer.observe(containerRef.current);

        window.addEventListener('resize', resizeCanvas);
        resizeCanvas();

        return () => {
            observer.disconnect();
            window.removeEventListener('resize', resizeCanvas);
        };
    }, []);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas || !residual || residual.length === 0) return;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return;

        const { width, height } = canvas;
        if (width === 0 || height === 0) return;

        ctx.fillStyle = '#050505';
        ctx.fillRect(0, 0, width, height);

        // ─── Pre-compute spectra in chunks using requestIdleCallback ───
        const NUM_BINS = 64;
        const CHUNK_SIZE = 512;
        const numChunks = Math.min(200, Math.max(1, Math.floor(residual.length / CHUNK_SIZE)));
        const precomputed: Float32Array[] = new Array(numChunks);

        let currentChunk = 0;
        const processChunks = () => {
            const startBatch = performance.now();
            // Process as many as possible within ~10ms
            while (currentChunk < numChunks && performance.now() - startBatch < 10) {
                const start = Math.floor(currentChunk * residual.length / numChunks);
                const chunkData = new Float32Array(CHUNK_SIZE);
                chunkData.set(residual.subarray(start, Math.min(start + CHUNK_SIZE, residual.length)));
                precomputed[currentChunk] = computeErrorSpectrum(chunkData, NUM_BINS);
                currentChunk++;
            }

            if (currentChunk < numChunks) {
                if ('requestIdleCallback' in window) {
                    (window as any).requestIdleCallback(processChunks);
                } else {
                    setTimeout(processChunks, 16);
                }
            } else {
                renderWaterfall();
            }
        };

        const renderWaterfall = () => {
            const imgData = ctx.createImageData(width, height);
            const data = imgData.data;

            // High-contrast LUT (Black -> Teal -> Amber -> Red/White peak)
            const getLUTColor = (val: number) => {
                if (val < 0.1) return [5, 5, 5]; // Black/BG
                if (val < 0.4) return [0, Math.floor(val * 300), Math.floor(val * 400)]; // Teal
                if (val < 0.7) return [Math.floor(val * 350), Math.floor(val * 250), 0]; // Amber
                return [255, 100 + Math.floor(val * 155), 100 + Math.floor((val - 0.7) * 300)]; // Red/White heat
            };

            for (let x = 0; x < width; x++) {
                const chunkIdx = Math.min(Math.floor(x / width * numChunks), numChunks - 1);
                const spectrum = precomputed[chunkIdx];
                if (!spectrum) continue;

                for (let y = 0; y < height; y++) {
                    const binIdx = Math.floor((1 - y / height) * NUM_BINS);
                    const mag = spectrum[binIdx] || 0;
                    const [r, g, b] = getLUTColor(Math.min(1, mag * 2.5));
                    const pIdx = (y * width + x) * 4;
                    data[pIdx] = r;
                    data[pIdx + 1] = g;
                    data[pIdx + 2] = b;
                    data[pIdx + 3] = 255;
                }
            }
            ctx.putImageData(imgData, 0, 0);

            // draw frequency grid lines
            ctx.strokeStyle = 'rgba(255,255,255,0.05)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            for (let i = 1; i < 4; i++) {
                ctx.moveTo(0, height * (i / 4));
                ctx.lineTo(width, height * (i / 4));
            }
            ctx.stroke();
        };

        processChunks();

    }, [residual]);

    return (
        <div ref={containerRef} className="flex-1 w-full min-h-0 relative group">
            <div className="absolute top-2 left-2 z-10 flex items-center justify-between mb-1 right-2 pointer-events-none">
                <span className="text-[10px] text-cyber-blue uppercase tracking-wider font-bold font-michroma drop-shadow-[0_0_2px_rgba(58,134,255,0.8)]">Error Spectrum Waterfall</span>
                <div className="group/tooltip relative pointer-events-auto">
                    <Info size={14} className="text-slate-400 cursor-help" />
                    <div className="absolute right-0 bottom-5 w-56 p-2 bg-obsidian border border-cyber-purple text-[10px] text-slate-300 opacity-0 group-hover/tooltip:opacity-100 transition-opacity z-10 shadow-[0_0_10px_rgba(157,78,221,0.5)]">
                        Time along X-Axis, Frequency along Y-Axis. Black/Teal means minimal error. Amber/Red peaks highlight frequency-specific distortions left by the codec.
                    </div>
                </div>
            </div>
            <canvas ref={canvasRef} className="absolute inset-0 w-full h-full bg-[#050505] cursor-crosshair border border-obsidian-border block" />
            <div className="absolute left-1 bottom-1 text-[9px] text-slate-400 font-mono drop-shadow-[0_1px_1px_black] z-10">0 Hz (DC)</div>
            <div className="absolute left-1 top-6 text-[9px] text-slate-400 font-mono drop-shadow-[0_1px_1px_black] z-10">Nyquist</div>
        </div>
    );
};

// ─── Main Signal Lab Component ───
export const WaveformView: React.FC = () => {
    const workBuffer = useAudioStore((s) => s.workBuffer);
    const reconstructedBuffer = useAudioStore((s) => s.reconstructedBuffer);
    const reconstructedOffset = useAudioStore((s) => s.reconstructedOffset);
    const residualBuffer = useAudioStore((s) => s.residualBuffer);
    const masterBuffer = useAudioStore((s) => s.masterBuffer);
    const isProcessing = useAudioStore((s) => s.isProcessing);

    const overlayCanvasRef = useRef<HTMLCanvasElement>(null);
    const [zoom, setZoom] = useState(1); // 1 = full, higher = zoomed in
    const [activeTab, setActiveTab] = useState<'overlay' | 'error'>('overlay');

    const algoDelay = useAudioStore((s) => s.algoDelay);
    const delayCompensation = useAudioStore((s) => s.delayCompensation);
    const setDelayCompensation = useAudioStore((s) => s.setDelayCompensation);
    const globalSeekPos = useAudioStore((s) => s.globalSeekPos);
    const setGlobalSeekPos = useAudioStore((s) => s.setGlobalSeekPos);
    const isPlaying = useAudioStore((s) => s.isPlaying);

    const sampleRate = masterBuffer?.sampleRate ?? 44100;
    const originalFull = workBuffer?.[0] ?? null;
    const START_SKIP = 512;

    // ─── Memoized Signal Subarrays & SNR (Prevents hangs on 3min files) ───
    const original = useMemo(() => {
        if (!originalFull || originalFull.length <= (START_SKIP + algoDelay)) return null;
        return originalFull.subarray(START_SKIP + algoDelay);
    }, [originalFull, START_SKIP, algoDelay]);

    const reconstructedAligned = useMemo(() => {
        const totalDelay = START_SKIP + delayCompensation;
        if (!reconstructedBuffer || reconstructedBuffer.length <= totalDelay) return null;
        return reconstructedBuffer.subarray(Math.max(0, totalDelay), reconstructedOffset);
    }, [reconstructedBuffer, START_SKIP, delayCompensation, reconstructedOffset]);

    const snr = useMemo(() => {
        if (!original || !residualBuffer) return null;
        return computeWeightedSNR(original, residualBuffer, sampleRate);
    }, [original, residualBuffer, sampleRate]);

    // ─── Null-Test Protocol (Auto-Alignment) ───
    const [isScanning, setIsScanning] = useState(false);
    const runNullTest = useCallback(() => {
        if (!originalFull || !reconstructedBuffer) return;
        setIsScanning(true);

        // Move to requestIdleCallback to avoid blocking UI during scan
        requestIdleCallback(() => {
            let bestOffset = delayCompensation;
            let minRMS = Infinity;

            // Scan range of ±50 samples from current offset
            for (let offset = -50; offset <= 50; offset++) {
                const totalDelay = START_SKIP + offset;
                if (totalDelay < 0 || totalDelay >= reconstructedBuffer.length) continue;

                const recon = reconstructedBuffer.subarray(totalDelay);
                const orig = originalFull.subarray(START_SKIP + algoDelay);
                const len = Math.min(recon.length, orig.length, 16384); // Sample check first 16k

                let sumSq = 0;
                for (let i = 0; i < len; i++) {
                    const diff = orig[i] - recon[i];
                    sumSq += diff * diff;
                }
                const rms = Math.sqrt(sumSq / len);
                if (rms < minRMS) {
                    minRMS = rms;
                    bestOffset = offset;
                }
            }

            setDelayCompensation(bestOffset);
            setIsScanning(false);
            console.log(`>>> Null-Test Success: Phase aligned at ${bestOffset} samples`);
        });
    }, [originalFull, reconstructedBuffer, START_SKIP, algoDelay, delayCompensation, setDelayCompensation]);

    // ─── Synchronized Master Playback Engine ───
    const startTimeRef = useRef<number>(0);
    const tickerId = useId();
    const { subscribe, unsubscribe } = useGlobalAudioTicker();

    const stopMasterPlayback = useCallback(() => {
        const { sourceNodes } = useAudioStore.getState();
        if (sourceNodes) {
            Object.values(sourceNodes).forEach(s => {
                try { s?.stop(); s?.disconnect(); } catch { }
            });
        }
        useAudioStore.setState({ isPlaying: false, sourceNodes: { original: null, compressed: null, residual: null } });
    }, []);

    const startMasterPlayback = useCallback((fromPos: number) => {
        const { audioCtx, subGains, masterBuffer, reconstructedBuffer, residualBuffer } = useAudioStore.getState();
        if (!audioCtx || !subGains || !masterBuffer) return;

        // Stop existing
        stopMasterPlayback();

        const duration = masterBuffer.duration;
        const offsetSec = fromPos * duration;

        const createSource = (buf: Float32Array | null, gain: GainNode | null) => {
            if (!buf || !gain) return null;
            const b = audioCtx.createBuffer(1, buf.length, sampleRate);
            b.getChannelData(0).set(buf);
            const s = audioCtx.createBufferSource();
            s.buffer = b;
            s.connect(gain);
            return s;
        };

        const sources = {
            original: createSource(masterBuffer.getChannelData(0), subGains.original),
            compressed: createSource(reconstructedBuffer, subGains.compressed),
            residual: createSource(residualBuffer, subGains.residual)
        };

        const now = audioCtx.currentTime;
        Object.values(sources).forEach(s => s?.start(0, offsetSec));

        useAudioStore.getState().sourceNodes = sources;
        startTimeRef.current = now - offsetSec;
        useAudioStore.setState({ isPlaying: true });

        // Auto-stop at end
        if (sources.original) {
            sources.original.onended = () => {
                const currentIsPlaying = useAudioStore.getState().isPlaying;
                if (currentIsPlaying) stopMasterPlayback();
            };
        }
    }, [sampleRate, stopMasterPlayback]);

    useEffect(() => {
        if (!isPlaying) return;
        const duration = masterBuffer?.duration || 1;
        subscribe(tickerId, (now) => {
            const elapsed = now - startTimeRef.current;
            const pos = Math.min(1, elapsed / duration);
            setGlobalSeekPos(pos);
            if (pos >= 1) stopMasterPlayback();
        });
        return () => unsubscribe(tickerId);
    }, [isPlaying, masterBuffer, subscribe, unsubscribe, tickerId, setGlobalSeekPos, stopMasterPlayback]);

    const overlayContainerRef = useRef<HTMLDivElement>(null);

    // ─── Canvas Resize System ───
    useEffect(() => {
        const resizeCanvas = () => {
            if (overlayContainerRef.current && overlayCanvasRef.current) {
                overlayCanvasRef.current.width = overlayContainerRef.current.clientWidth;
                overlayCanvasRef.current.height = overlayContainerRef.current.clientHeight;
            }
        };

        const observer = new ResizeObserver(resizeCanvas);
        if (overlayContainerRef.current) observer.observe(overlayContainerRef.current);

        window.addEventListener('resize', resizeCanvas);
        resizeCanvas();

        return () => {
            observer.disconnect();
            window.removeEventListener('resize', resizeCanvas);
        };
    }, [activeTab]); // Recalculate if tab changes since container might have been hidden

    // Draw overlay canvas (original + progressive reconstructed)
    useEffect(() => {
        const canvas = overlayCanvasRef.current;
        if (!canvas || !original || activeTab !== 'overlay') return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        const { width, height } = canvas;
        const amp = height / 2;

        // Zoom window: how much of the signal to show
        const totalSamples = original.length;
        const visibleSamples = Math.max(256, Math.floor(totalSamples / zoom));
        const viewStart = 0; // Fixed start for now
        const viewEnd = Math.min(viewStart + visibleSamples, totalSamples);
        const step = Math.max(1, Math.ceil((viewEnd - viewStart) / width));

        // Decimation parameters 
        const maxSamplesToRead = Math.min(step, 80);
        const stride = Math.max(1, Math.floor(step / maxSamplesToRead));

        // Clear
        ctx.fillStyle = '#050505';
        ctx.fillRect(0, 0, width, height);

        // Center line
        ctx.strokeStyle = '#334455';
        ctx.lineWidth = 0.5;
        ctx.beginPath();
        ctx.moveTo(0, amp);
        ctx.lineTo(width, amp);
        ctx.stroke();

        // Draw original (Cyber Blue / Slate)
        ctx.beginPath();
        ctx.strokeStyle = '#3a86ff'; // Using cyber-blue for the original to match the style
        ctx.lineWidth = 1;
        ctx.globalAlpha = 0.5; // Tone it down so overlapping green "cancels" it out to teal
        for (let i = 0; i < width; i++) {
            let min = 1.0, max = -1.0;
            const startIdx = viewStart + i * step;
            if (startIdx >= viewEnd) break;

            for (let j = 0; j < step; j += stride) {
                const idx = startIdx + j;
                if (idx >= viewEnd) break;
                const v = original[idx];
                if (v < min) min = v;
                if (v > max) max = v;
            }
            ctx.lineTo(i, (1 + min) * amp);
            ctx.lineTo(i, (1 + max) * amp);
        }
        ctx.stroke();
        ctx.globalAlpha = 1.0;

        // Draw reconstructed (Cyber Lime / Emerald)
        if (reconstructedAligned) {
            ctx.beginPath();
            ctx.strokeStyle = '#ccff00'; // Cyber Lime
            ctx.lineWidth = 1;

            const reconLen = reconstructedAligned.length;
            for (let i = 0; i < width; i++) {
                let min = 1.0, max = -1.0;
                const startIdx = viewStart + i * step;
                if (startIdx >= reconLen) break;

                for (let j = 0; j < step; j += stride) {
                    const idx = startIdx + j;
                    if (idx >= reconLen) break;
                    const v = reconstructedAligned[idx];
                    if (v < min) min = v;
                    if (v > max) max = v;
                }
                ctx.lineTo(i, (1 + min) * amp);
                ctx.lineTo(i, (1 + max) * amp);
            }
            ctx.stroke();
        }

    }, [original, reconstructedAligned, zoom, isProcessing, activeTab]);

    const snrLabel = snr === null
        ? 'Pending...'
        : snr === Infinity
            ? '∞ dB (lossless)'
            : `${snr.toFixed(1)} dB`;

    const snrColor = snr === null ? 'text-slate-400'
        : snr === Infinity ? 'text-cyber-lime drop-shadow-[0_0_5px_rgba(204,255,0,0.8)]'
            : snr > 40 ? 'text-cyber-lime'
                : snr > 20 ? 'text-amber-400'
                    : 'text-red-500';

    return (
        <div className="flex flex-col h-full w-full gap-4 relative overflow-y-auto overflow-x-hidden min-h-0 scrollbar-thin pr-1">
            {/* Master Playback Controls */}
            <div className="flex items-center gap-4 bg-obsidian-bg/80 border border-cyber-blue/30 p-2 rounded-lg shadow-lg">
                <button
                    onClick={() => isPlaying ? stopMasterPlayback() : startMasterPlayback(globalSeekPos >= 1 ? 0 : globalSeekPos)}
                    disabled={!masterBuffer}
                    className={`btn-hard !rounded-full !p-4 transition-all ${isPlaying ? 'bg-cyber-blue text-white' : 'bg-white text-black'}`}
                >
                    {isPlaying ? <Pause size={20} fill="currentColor" /> : <Play size={20} fill="currentColor" />}
                </button>
                <div className="flex-1 flex flex-col gap-1">
                    <div className="flex justify-between text-[9px] font-mono text-slate-500">
                        <span>{(globalSeekPos * (masterBuffer?.duration || 0)).toFixed(2)}s</span>
                        <span className="text-cyber-blue font-michroma uppercase tracking-tighter">Master Synchronized Transport</span>
                        <span>{(masterBuffer?.duration || 0).toFixed(2)}s</span>
                    </div>
                    <div className="relative h-2 bg-black/40 rounded-full overflow-hidden cursor-pointer"
                        onClick={(e) => {
                            const rect = e.currentTarget.getBoundingClientRect();
                            const pos = (e.clientX - rect.left) / rect.width;
                            setGlobalSeekPos(pos);
                            if (isPlaying) startMasterPlayback(pos);
                        }}>
                        <div className="absolute top-0 left-0 h-full bg-cyber-blue shadow-[0_0_10px_rgba(58,134,255,0.6)]" style={{ width: `${globalSeekPos * 100}%` }} />
                    </div>
                </div>

                {/* Global SNR Indicator & Null Test */}
                <div className="xl:w-60 flex flex-col items-end justify-center px-4 border-l border-obsidian-border gap-1">
                    <div className="flex items-center gap-2">
                        <button
                            onClick={runNullTest}
                            disabled={isScanning || !original || !reconstructedAligned}
                            className={`px-2 py-0.5 text-[7px] font-michroma uppercase border rounded transition-all flex items-center gap-1 ${isScanning ? 'bg-cyber-blue/20 border-cyber-blue text-cyber-blue animate-pulse' : 'border-slate-600 text-slate-400 hover:border-cyber-blue hover:text-cyber-blue'}`}
                        >
                            <ActivitySquare size={10} />
                            {isScanning ? 'Scanning...' : 'Run Null-Test'}
                        </button>
                        <span className="text-[8px] text-slate-500 font-michroma uppercase">SNR (A-Wtd)</span>
                    </div>
                    <span className={`text-lg font-mono font-bold leading-none ${snrColor}`}>{snrLabel}</span>
                </div>
            </div>

            {/* Metrics & Players Row */}
            <div className="flex flex-col xl:flex-row gap-4 shrink-0">
                {/* Audio Players - more compact */}
                <div className="flex-1 grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <MiniPlayer label="Original" color="#3a86ff" bgColor="#0a0a0a" buffer={original} sampleRate={sampleRate} />
                    <MiniPlayer label="Compressed" color="#ccff00" bgColor="#0a0a0a" buffer={reconstructedBuffer} sampleRate={sampleRate} />
                    <MiniPlayer label="Residual" color="#9d4edd" bgColor="#0a0a0a" buffer={residualBuffer} sampleRate={sampleRate} />
                </div>
            </div>

            {/* Tabbed Analysis Area */}
            <div className="border border-obsidian-border flex-1 flex flex-col min-h-0 bg-black/20 overflow-hidden">
                {/* Tabs Header */}
                <div className="flex items-center border-b border-obsidian-border bg-obsidian/40 shrink-0">
                    <button
                        onClick={() => setActiveTab('overlay')}
                        className={`flex items-center gap-2 px-6 py-3 text-[10px] font-michroma uppercase font-bold transition-all min-h-[44px] ${activeTab === 'overlay'
                            ? 'bg-cyber-blue/10 text-cyber-blue border-b-2 border-cyber-blue'
                            : 'text-slate-400 hover:text-slate-300'
                            }`}
                    >
                        <Layers size={14} /> Overlay
                    </button>
                    <button
                        onClick={() => setActiveTab('error')}
                        className={`flex items-center gap-2 px-6 py-3 text-[10px] font-michroma uppercase font-bold transition-all min-h-[44px] ${activeTab === 'error'
                            ? 'bg-cyber-purple/10 text-cyber-purple border-b-2 border-cyber-purple'
                            : 'text-slate-400 hover:text-slate-300'
                            }`}
                    >
                        <ActivitySquare size={14} /> Error Spectrum
                    </button>

                    {activeTab === 'overlay' && (
                        <div className="flex-1 flex justify-end px-4 gap-6 items-center">
                            {/* Delay Compensation Slider */}
                            <div className="flex items-center gap-3 border-l border-obsidian-border pl-4">
                                <span className="text-[8px] text-slate-500 uppercase font-michroma">Phase_Adj</span>
                                <input
                                    type="range" min="-100" max="100" step="1"
                                    value={delayCompensation}
                                    onChange={(e) => setDelayCompensation(parseInt(e.target.value))}
                                    className="w-24 h-1 accent-cyber-purple cursor-pointer"
                                />
                                <span className="text-[9px] text-cyber-purple font-mono w-8">{delayCompensation > 0 ? '+' : ''}{delayCompensation}</span>
                            </div>

                            <div className="flex items-center gap-3">
                                <button onClick={() => setZoom(Math.max(1, zoom / 2))} className="p-3 text-slate-400 hover:text-cyber-blue transition-colors cursor-pointer min-w-[44px] min-h-[44px] flex items-center justify-center">
                                    <ZoomOut size={16} />
                                </button>
                                <span className="text-[10px] text-cyber-blue font-mono w-8 text-center">{zoom}x</span>
                                <button onClick={() => setZoom(Math.min(64, zoom * 2))} className="p-3 text-slate-400 hover:text-cyber-blue transition-colors cursor-pointer min-w-[44px] min-h-[44px] flex items-center justify-center">
                                    <ZoomIn size={16} />
                                </button>
                            </div>
                        </div>
                    )}
                </div>

                {/* Tab Content Area */}
                <div className="flex-1 relative min-h-0 overflow-y-auto scrollbar-thin">
                    {activeTab === 'overlay' ? (
                        <div className="p-2 flex flex-col h-full min-h-[300px]">
                            <div ref={overlayContainerRef} className="flex-1 w-full relative min-h-0 border border-obsidian-border bg-black">
                                <canvas ref={overlayCanvasRef} className="absolute inset-0 w-full h-full block cursor-crosshair" />

                                {/* Legends Overlay */}
                                <div className="absolute top-2 left-2 flex flex-col gap-1 pointer-events-none">
                                    <div className="flex items-center gap-2 text-[8px] font-mono">
                                        <span className="w-2 h-2 bg-cyber-blue shadow-[0_0_5px_rgba(58,134,255,0.5)]"></span>
                                        <span className="text-cyber-blue uppercase font-bold">Original</span>
                                    </div>
                                    <div className="flex items-center gap-2 text-[8px] font-mono">
                                        <span className="w-2 h-2 bg-cyber-lime shadow-[0_0_5px_rgba(204,255,0,0.5)]"></span>
                                        <span className="text-cyber-lime uppercase font-bold">Recon</span>
                                    </div>
                                </div>
                            </div>
                        </div>
                    ) : (
                        <div className="p-2 flex flex-col h-full min-h-[300px]">
                            <ErrorSpectrumWaterfall residual={residualBuffer} />
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
};
