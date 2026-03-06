import React, { useRef, useEffect, useState } from 'react';
import { Play, Pause, Trash2, LucideRefreshCcw } from 'lucide-react';
import { useAudioStore } from '../store/useAudioStore';
import { useAudioPipeline } from '../hooks/useAudioPipeline';

// Frequency axis labels (Hz)
const FREQ_LABELS = [0, 1000, 2000, 5000, 10000, 15000, 20000];

type DisplayMode = 'spectrum' | 'msr' | 'quantNoise';

export const SpectrogramView: React.FC = () => {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const containerRef = useRef<HTMLDivElement>(null);
    const [displayMode, setDisplayMode] = useState<DisplayMode>('msr');

    // Global Store
    const {
        fullSpectrogramData,
        metrics,
        isProcessing,
        processingProgress
    } = useAudioStore();
    const isPlaying = useAudioStore((s) => s.isPlaying);
    const togglePlay = useAudioStore((s) => s.togglePlay);
    const clearData = useAudioStore((s) => s.clearData);
    const masterBuffer = useAudioStore((s) => s.masterBuffer);

    const { processAudio } = useAudioPipeline();

    const sampleRate = masterBuffer?.sampleRate ?? 44100;
    const nyquist = sampleRate / 2;
    const duration = masterBuffer?.duration ?? 0;

    // Clear canvas, buffers and reset UI
    const handleClear = () => {
        clearData();
        const canvas = canvasRef.current;
        const ctx = canvas?.getContext('2d');
        if (ctx && canvas) {
            ctx.fillStyle = '#000000';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
        }
    };

    // Restart the pipeline from scratch
    const handleReset = async () => {
        const { masterBuffer } = useAudioStore.getState();
        if (!masterBuffer) {
            console.error("No master audio data found. Please upload a file.");
            return;
        }

        useAudioStore.getState().resetWorkBuffer();
        const { workBuffer, audioCtx, gainNode, sourceNode } = useAudioStore.getState();

        if (!workBuffer || !audioCtx || !gainNode) return;

        if (sourceNode) {
            try { sourceNode.stop(); } catch { /* already stopped */ }
            sourceNode.disconnect();
        }

        handleClear();

        if (audioCtx.state === 'suspended') await audioCtx.resume();

        const newSource = audioCtx.createBufferSource();
        newSource.buffer = masterBuffer;
        newSource.connect(gainNode);
        newSource.start(0);

        useAudioStore.setState({ sourceNode: newSource, isPlaying: true });
        processAudio(masterBuffer);
    };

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

    // ─── Layout Constants ───
    const AXIS_LEFT = 52;   // Space for frequency axis labels
    const AXIS_BOTTOM = 20; // Space for time axis labels

    // Main Render Loop (Static Drawing with mode-dependent coloring)
    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return;

        performance.mark('spectrogram-render-start');

        const fullWidth = canvas.width;
        const fullHeight = canvas.height;

        // Drawing area (excluding axis gutters)
        const plotWidth = fullWidth - AXIS_LEFT;
        const plotHeight = fullHeight - AXIS_BOTTOM;

        // Clear entire canvas
        ctx.fillStyle = '#050505';
        ctx.fillRect(0, 0, fullWidth, fullHeight);

        // ─── Draw Axis Gutters ───
        ctx.fillStyle = '#0a0a0a';
        ctx.fillRect(0, 0, AXIS_LEFT, fullHeight);
        ctx.fillRect(0, fullHeight - AXIS_BOTTOM, fullWidth, AXIS_BOTTOM);

        // ─── Frequency Axis Labels (Y) ───
        ctx.fillStyle = '#667788';
        ctx.font = '9px "JetBrains Mono", monospace';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';

        for (const freq of FREQ_LABELS) {
            if (freq > nyquist) continue;
            // Low freq at bottom → y = plotHeight when freq=0, y=0 when freq=nyquist
            const yNorm = 1 - freq / nyquist;
            const y = yNorm * plotHeight;

            const label = freq >= 1000 ? `${(freq / 1000).toFixed(freq % 1000 === 0 ? 0 : 1)}k` : `${freq}`;
            ctx.fillText(label, AXIS_LEFT - 4, y);

            // Grid line
            ctx.strokeStyle = '#1a2233';
            ctx.lineWidth = 0.5;
            ctx.beginPath();
            ctx.moveTo(AXIS_LEFT, y);
            ctx.lineTo(fullWidth, y);
            ctx.stroke();
        }

        // ─── Time Axis Labels (X) ───
        if (duration > 0) {
            ctx.textAlign = 'center';
            ctx.textBaseline = 'top';
            const numTimeMarks = Math.min(8, Math.max(3, Math.floor(plotWidth / 80)));
            for (let i = 0; i <= numTimeMarks; i++) {
                const t = (i / numTimeMarks) * duration;
                const x = AXIS_LEFT + (i / numTimeMarks) * plotWidth;

                const label = t < 1 ? `${(t * 1000).toFixed(0)}ms` : `${t.toFixed(1)}s`;
                ctx.fillStyle = '#667788';
                ctx.fillText(label, x, fullHeight - AXIS_BOTTOM + 4);

                // Grid line
                ctx.strokeStyle = '#1a2233';
                ctx.lineWidth = 0.5;
                ctx.beginPath();
                ctx.moveTo(x, 0);
                ctx.lineTo(x, plotHeight);
                ctx.stroke();
            }
        }

        // Only draw spectrogram when we have the complete data
        if (!fullSpectrogramData || fullSpectrogramData.length === 0 || isProcessing) return;
        if (plotWidth <= 0 || plotHeight <= 0) return;

        const totalFrames = fullSpectrogramData.length;
        const framesPerPixel = totalFrames / plotWidth;

        const imgData = ctx.createImageData(plotWidth, plotHeight);
        const data = imgData.data;

        // Heatmap base colors
        const getHeatmapColor = (intensity: number): [number, number, number] => {
            if (intensity < 0.1) return [5, 5, 5];
            if (intensity < 0.4) return [58, 134, 255];    // cyber-blue
            if (intensity < 0.7) return [157, 78, 221];    // cyber-purple
            return [204, 255, 0];                           // cyber-lime
        };

        const maxMag = 100; // dB normalization range
        const WINDOW_TICK_H = 6; // Height of window-type indicator row

        for (let x = 0; x < plotWidth; x++) {
            // ─── Time-Axis (X) Fractional Position ───
            const exactFrame = x * framesPerPixel;
            const f0 = Math.min(Math.floor(exactFrame), totalFrames - 1);
            const f1 = Math.min(f0 + 1, totalFrames - 1);
            const tx = exactFrame - f0; // lerp factor for time

            const frameA = fullSpectrogramData[f0];
            const frameB = fullSpectrogramData[f1];
            if (!frameA || !frameA.freq || !frameB || !frameB.freq) continue;

            const halfBins = frameA.freq.length / 2;

            // ─── Window Type Tick Row ───
            const isLong = frameA.windowType === 'long';
            const winR = isLong ? 58 : 255;
            const winG = isLong ? 134 : 165;
            const winB = isLong ? 255 : 0;
            for (let wy = 0; wy < WINDOW_TICK_H; wy++) {
                const pIdx = (wy * plotWidth + x) * 4;
                data[pIdx] = winR;
                data[pIdx + 1] = winG;
                data[pIdx + 2] = winB;
                data[pIdx + 3] = 180;
            }

            // ─── Bilinear Render Loop ───
            for (let y = WINDOW_TICK_H; y < plotHeight; y++) {
                // ─── Frequency-Axis (Y) Fractional Position ───
                const exactBin = (1 - (y - WINDOW_TICK_H) / (plotHeight - WINDOW_TICK_H)) * (halfBins - 1);
                const b0 = Math.floor(exactBin);
                const b1 = Math.min(b0 + 1, halfBins - 1);
                const ty = exactBin - b0; // lerp factor for frequency

                // Sample 4 points for Bilinear Interpolation
                // f0,f1 = frames; b0,b1 = bins
                const v00 = frameA.freq[b0] || 0;
                const v10 = frameB.freq[b0] || 0;
                const v01 = frameA.freq[b1] || 0;
                const v11 = frameB.freq[b1] || 0;

                // Bilinear interpolation formula:
                // v = (1-tx)(1-ty)v00 + tx(1-ty)v10 + (1-tx)tyv01 + tx*ty*v11
                const magnitude = (1 - tx) * (1 - ty) * v00 +
                    tx * (1 - ty) * v10 +
                    (1 - tx) * ty * v01 +
                    tx * ty * v11;

                const db = 20 * Math.log10(Math.max(magnitude, 1e-6));
                const intensity = Math.max(0, Math.min(1, (db + maxMag) / maxMag));

                const pIdx = (y * plotWidth + x) * 4;

                if (displayMode === 'quantNoise') {
                    // Bilinear sample for quantization noise
                    const q00 = frameA.quantNoise ? Math.abs(frameA.quantNoise[b0] || 0) : 0;
                    const q10 = frameB.quantNoise ? Math.abs(frameB.quantNoise[b0] || 0) : q00;
                    const q01 = frameA.quantNoise ? Math.abs(frameA.quantNoise[b1] || 0) : q00;
                    const q11 = frameB.quantNoise ? Math.abs(frameB.quantNoise[b1] || 0) : q00;

                    const noise = (1 - tx) * (1 - ty) * q00 +
                        tx * (1 - ty) * q10 +
                        (1 - tx) * ty * q01 +
                        tx * ty * q11;

                    const noiseDb = 20 * Math.log10(Math.max(noise, 1e-6));
                    const noiseIntensity = Math.max(0, Math.min(1, (noiseDb + maxMag) / maxMag));

                    data[pIdx] = Math.min(255, Math.floor(noiseIntensity * 510));
                    data[pIdx + 1] = Math.min(255, Math.max(0, Math.floor((noiseIntensity - 0.5) * 510)));
                    data[pIdx + 2] = data[pIdx + 1];
                    data[pIdx + 3] = 255;

                } else if (displayMode === 'msr') {
                    // Bilinear sample for masking threshold
                    const m00 = (frameA.mask && frameA.mask[b0] !== undefined) ? frameA.mask[b0] : 0;
                    const m10 = (frameB.mask && frameB.mask[b0] !== undefined) ? frameB.mask[b0] : m00;
                    const m01 = (frameA.mask && frameA.mask[b1] !== undefined) ? frameA.mask[b1] : m00;
                    const m11 = (frameB.mask && frameB.mask[b1] !== undefined) ? frameB.mask[b1] : m00;

                    const maskVal = (1 - tx) * (1 - ty) * m00 +
                        tx * (1 - ty) * m10 +
                        (1 - tx) * ty * m01 +
                        tx * ty * m11;

                    const maskDb = 20 * Math.log10(Math.max(maskVal, 1e-6));
                    const isMasked = db < maskDb;

                    if (isMasked) {
                        const grey = Math.floor(intensity * 40);
                        data[pIdx] = grey;
                        data[pIdx + 1] = grey;
                        data[pIdx + 2] = grey + 5;
                        data[pIdx + 3] = 255;
                    } else {
                        const [r, g, b] = getHeatmapColor(intensity);
                        data[pIdx] = r;
                        data[pIdx + 1] = Math.min(255, g + Math.floor(intensity * 30));
                        data[pIdx + 2] = b;
                        data[pIdx + 3] = 255;
                    }

                } else {
                    const [r, g, b] = getHeatmapColor(intensity);
                    data[pIdx] = r;
                    data[pIdx + 1] = g;
                    data[pIdx + 2] = b;
                    data[pIdx + 3] = 255;
                }
            }
        }

        // Blast pixel buffer to the plot area (offset by axis gutter)
        ctx.putImageData(imgData, AXIS_LEFT, 0);

        // ─── Nyquist Label ───
        ctx.fillStyle = '#3a86ff';
        ctx.font = 'bold 8px "JetBrains Mono", monospace';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'top';
        ctx.fillText(`Nyq: ${(nyquist / 1000).toFixed(1)}kHz`, AXIS_LEFT - 4, 2);

        performance.mark('spectrogram-render-end');
        performance.measure('spectrogram-render', 'spectrogram-render-start', 'spectrogram-render-end');

    }, [fullSpectrogramData, isProcessing, nyquist, duration, displayMode]);

    return (
        <div className="flex flex-col h-full w-full gap-3 overflow-hidden relative min-h-0">
            {/* Processing Overlay */}
            {isProcessing && (
                <div className="absolute inset-0 bg-black/80 z-20 flex flex-col items-center justify-center border border-cyber-lime/50 backdrop-blur-sm">
                    <div className="animate-spin size-6 border-2 border-cyber-lime border-t-transparent rounded-full mb-3"></div>
                    <div className="text-cyber-lime font-michroma font-bold text-sm tracking-[0.2em] animate-pulse">
                        PROCESSING... {processingProgress}%
                    </div>
                    <div className="w-48 h-1 bg-obsidian border border-obsidian-border mt-3 overflow-hidden">
                        <div
                            className="h-full bg-cyber-lime transition-all duration-100"
                            style={{ width: `${processingProgress}%` }}
                        />
                    </div>
                </div>
            )}

            {/* Metrics Row */}
            <div className="flex flex-wrap gap-2 shrink-0">
                <div className="bg-black/40 border border-obsidian-border px-2 py-1 flex items-center gap-3">
                    <div className="flex items-center gap-1.5">
                        <span className="text-[8px] text-slate-400 uppercase font-michroma">Latency</span>
                        <span className="text-[10px] font-mono text-cyber-lime">{metrics?.processTimeMs?.toFixed(2) ?? "0.00"}ms</span>
                    </div>
                    <div className="w-px h-3 bg-obsidian-border" />
                    <div className="flex items-center gap-1.5">
                        <span className="text-[8px] text-slate-400 uppercase font-michroma">Bins</span>
                        <span className="text-[10px] font-mono text-cyber-blue">512</span>
                    </div>
                    {metrics?.zeroBinCount !== undefined && (
                        <>
                            <div className="w-px h-3 bg-obsidian-border" />
                            <div className="flex items-center gap-1.5">
                                <span className="text-[8px] text-slate-400 uppercase font-michroma">Masked</span>
                                <span className="text-[10px] font-mono text-white">{((metrics.zeroBinCount / 512) * 100).toFixed(0)}%</span>
                            </div>
                        </>
                    )}
                </div>

                <div className="flex-1" />

                {/* Display Mode Toggle */}
                <div className="flex items-center gap-0.5 bg-black/50 border border-obsidian-border overflow-hidden">
                    {(['spectrum', 'msr', 'quantNoise'] as DisplayMode[]).map((mode) => (
                        <button
                            key={mode}
                            onClick={() => setDisplayMode(mode)}
                            className={`px-2.5 py-1 text-[8px] font-michroma uppercase transition-all min-h-[28px] ${displayMode === mode
                                ? 'bg-cyber-blue/20 text-cyber-blue border-b border-cyber-blue'
                                : 'text-slate-500 hover:text-slate-300'
                                }`}
                        >
                            {mode === 'quantNoise' ? 'Q.Noise' : mode === 'msr' ? 'MSR' : 'Spectrum'}
                        </button>
                    ))}
                </div>

                {/* Legend (context-dependent) */}
                <div className="flex items-center gap-3 px-2 text-[8px] font-mono">
                    {displayMode === 'msr' && (
                        <>
                            <span className="flex items-center gap-1">
                                <span className="inline-block w-3 h-2 bg-gradient-to-r from-[#3a86ff] to-[#ccff00] border border-obsidian-border"></span>
                                <span className="text-slate-400 uppercase">Audible</span>
                            </span>
                            <span className="flex items-center gap-1">
                                <span className="inline-block w-3 h-2 bg-[#282828] border border-obsidian-border"></span>
                                <span className="text-slate-400 uppercase">Masked</span>
                            </span>
                        </>
                    )}
                    {displayMode === 'quantNoise' && (
                        <span className="flex items-center gap-1">
                            <span className="inline-block w-3 h-2 bg-gradient-to-r from-black to-red-500 border border-obsidian-border"></span>
                            <span className="text-slate-400 uppercase">Error</span>
                        </span>
                    )}
                    <span className="flex items-center gap-1">
                        <span className="inline-block w-3 h-1 bg-[#3a86ff] border border-obsidian-border"></span>
                        <span className="text-slate-400 uppercase">Long</span>
                    </span>
                    <span className="flex items-center gap-1">
                        <span className="inline-block w-3 h-1 bg-[#ffa500] border border-obsidian-border"></span>
                        <span className="text-slate-400 uppercase">Short</span>
                    </span>
                    <span className="text-slate-500">{fullSpectrogramData?.length || 0}F</span>
                </div>
            </div>

            {/* Main Canvas Area */}
            <div
                ref={containerRef}
                className="flex-1 w-full min-h-0 border border-obsidian-border bg-black relative overflow-hidden group"
            >
                <canvas
                    ref={canvasRef}
                    className="absolute inset-0 w-full h-full block cursor-crosshair"
                />

                {/* Transport Controls Overlay */}
                <div className="absolute bottom-6 right-3 z-10 flex items-center gap-1 bg-obsidian/80 backdrop-blur-md p-1 border border-obsidian-border opacity-0 group-hover:opacity-100 transition-opacity">
                    <button
                        onClick={togglePlay}
                        className="p-3 text-white hover:text-cyber-lime transition-colors cursor-pointer min-w-[44px] min-h-[44px] flex items-center justify-center"
                        title={isPlaying ? "Pause" : "Play"}
                    >
                        {isPlaying ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}
                    </button>

                    <div className="w-px h-6 bg-obsidian-border mx-1" />

                    <button
                        onClick={handleClear}
                        className="p-3 text-slate-400 hover:text-red-500 transition-colors cursor-pointer min-w-[44px] min-h-[44px] flex items-center justify-center"
                        title="Clear"
                    >
                        <Trash2 size={18} />
                    </button>

                    <button
                        onClick={handleReset}
                        className="p-3 text-slate-400 hover:text-cyber-blue transition-colors cursor-pointer min-w-[44px] min-h-[44px] flex items-center justify-center"
                        title="Reset"
                    >
                        <LucideRefreshCcw size={18} />
                    </button>
                </div>
            </div>
        </div>
    );
};
