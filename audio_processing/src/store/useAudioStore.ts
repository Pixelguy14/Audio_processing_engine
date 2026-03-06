import { create } from 'zustand';
import { subscribeWithSelector } from 'zustand/middleware';

// Telemetry tracking for the processing pipeline
interface AudioMetrics {
    processTimeMs: number;
    zeroBinCount?: number;
}

// Playback source selector for Lab Controls
type PlaybackSource = 'original' | 'compressed' | 'residual';

// Define a full frame vector type for static spectrogram rendering
export interface SpectrogramFrame {
    freq: Float32Array;
    mask: Float32Array | null;
    quantNoise: Float32Array | null;
    windowType: 'long' | 'short';
}

interface AudioState {
    isPlaying: boolean;

    // === Pipeline State ===
    isProcessing: boolean;
    processingProgress: number; // 0 to 100

    // === Dual-Buffer Architecture ===
    masterBuffer: AudioBuffer | null;    // Source of truth (never mutated)
    workBuffer: Float32Array[] | null;   // Disposable copy for worker processing
    loadAudio: (buffer: AudioBuffer) => void;
    resetWorkBuffer: () => void;

    // === Frequency Domain Data ===
    fullSpectrogramData: SpectrogramFrame[]; // The entire processed sequence
    metrics: AudioMetrics | null;

    // === Reconstruction Pipeline ===
    reconstructedBuffer: Float32Array | null;    // Full PCM result of IMDCT + OLA
    reconstructedOffset: number;                  // How many samples are available (for progressive rendering)
    residualBuffer: Float32Array | null;         // Original − Reconstructed
    algoDelay: number;                           // Algorithmic latency (shift)
    delayCompensation: number;                   // User-adjustable offset (±samples)
    setReconstructedBuffer: (data: Float32Array) => void;
    setReconstructedOffset: (offset: number) => void;
    setResidualBuffer: (data: Float32Array) => void;
    setAlgoDelay: (delay: number) => void;
    setDelayCompensation: (delay: number) => void;

    // === Playback Control ===
    playbackSource: PlaybackSource;
    setPlaybackSource: (source: PlaybackSource) => void;
    bitRateTarget: number;                       // kbps (32–320)
    setBitRateTarget: (value: number) => void;
    isLossless: boolean;                         // For bit-exact verification
    setIsLossless: (value: boolean) => void;
    globalSeekPos: number;
    setGlobalSeekPos: (pos: number) => void;

    // === Audio Nodes ===
    audioCtx: AudioContext | null;
    sourceNode: AudioBufferSourceNode | null;
    sourceNodes: {
        original: AudioBufferSourceNode | null;
        compressed: AudioBufferSourceNode | null;
        residual: AudioBufferSourceNode | null;
    };
    gainNode: GainNode | null; // Master Gain
    subGains: {
        original: GainNode | null;
        compressed: GainNode | null;
        residual: GainNode | null;
    };

    // === Actions ===
    setProcessingState: (isProcessing: boolean, progress: number) => void;
    setFrequencyData: (frames: SpectrogramFrame[], metrics?: AudioMetrics) => void;
    togglePlay: () => void;
    setAudioCtx: (ctx: AudioContext) => void;
    setSourceNode: (node: AudioBufferSourceNode | null) => void;
    clearData: () => void;
    initAudioEngine: () => void;
    setGain: (value: number) => void;
}

export const useAudioStore = create<AudioState>()(
    subscribeWithSelector((set, get) => ({
        isPlaying: false, // Whether the audio is playing

        isProcessing: false,
        processingProgress: 0,

        masterBuffer: null,
        workBuffer: null,

        loadAudio: (buffer: AudioBuffer) => {
            // We store the original AudioBuffer for playback/UI
            // We extract the channel data to Float32Arrays for Worker processing
            const channelData = [];
            for (let i = 0; i < buffer.numberOfChannels; i++) {
                // We take a slice/copy here to ensure the workBuffer starts fresh
                channelData.push(new Float32Array(buffer.getChannelData(i)));
            }
            set({
                masterBuffer: buffer,
                workBuffer: channelData,
                reconstructedBuffer: null,
                residualBuffer: null,
                fullSpectrogramData: [],
            });
        },

        resetWorkBuffer: () => {
            const { masterBuffer } = get();
            if (!masterBuffer) return;
            const freshChannels = [];
            for (let i = 0; i < masterBuffer.numberOfChannels; i++) {
                freshChannels.push(new Float32Array(masterBuffer.getChannelData(i)));
            }
            set({ workBuffer: freshChannels });
        },

        fullSpectrogramData: [],
        metrics: null, // Telemetry (Performance)

        // Reconstruction
        reconstructedBuffer: null,
        reconstructedOffset: 0,
        residualBuffer: null,
        algoDelay: 0,
        delayCompensation: 0,
        setReconstructedBuffer: (data) => set({ reconstructedBuffer: data }),
        setReconstructedOffset: (offset) => set({ reconstructedOffset: offset }),
        setResidualBuffer: (data) => set({ residualBuffer: data }),
        setAlgoDelay: (delay) => set({ algoDelay: delay }),
        setDelayCompensation: (val) => set({ delayCompensation: val }),

        // Playback source control
        playbackSource: 'original',

        // Bitrate target (default 128kbps, like MP3)
        bitRateTarget: 128,
        setBitRateTarget: (value) => set({ bitRateTarget: value }),

        isLossless: false,
        setIsLossless: (value) => set({ isLossless: value }),

        globalSeekPos: 0,
        setGlobalSeekPos: (pos) => set({ globalSeekPos: pos }),

        // Actions
        setProcessingState: (isProcessing, progress) => set({ isProcessing, processingProgress: progress }),

        setFrequencyData: (frames, metrics) => set({
            fullSpectrogramData: frames,
            metrics: metrics || null
        }),

        togglePlay: async () => {
            const { audioCtx, isPlaying } = get();
            if (!audioCtx) return; // Return if the audio context is not initialized

            // Always resume context on user gesture if it's in 'suspended' state
            if (audioCtx.state === 'suspended') await audioCtx.resume();

            if (isPlaying) {
                await audioCtx.suspend(); // Suspend the audio context
                set({ isPlaying: false }); // Set the play state to false
            } else {
                await audioCtx.resume(); // Resume the audio context
                set({ isPlaying: true }); // Set the play state to true
            }
        },

        audioCtx: null, // The audio context
        sourceNode: null, // Legacy (to be removed)
        sourceNodes: { original: null, compressed: null, residual: null },
        gainNode: null,
        subGains: { original: null, compressed: null, residual: null },

        setAudioCtx: (ctx) => set({ audioCtx: ctx }),
        setSourceNode: (node) => set({ sourceNode: node }),

        clearData: () => set({
            fullSpectrogramData: [],
            metrics: null,
            isPlaying: false,
            isProcessing: false,
            processingProgress: 0
        }), // Function to clear the frequency data
        initAudioEngine: () => {
            if (get().audioCtx) return;
            const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
            const masterGain = ctx.createGain();
            masterGain.connect(ctx.destination);

            const subGains = {
                original: ctx.createGain(),
                compressed: ctx.createGain(),
                residual: ctx.createGain()
            };

            // Connect sub-gains to master
            subGains.original.connect(masterGain);
            subGains.compressed.connect(masterGain);
            subGains.residual.connect(masterGain);

            // Set initial volumes based on playbackSource
            const source = get().playbackSource;
            subGains.original.gain.value = source === 'original' ? 1 : 0;
            subGains.compressed.gain.value = source === 'compressed' ? 1 : 0;
            subGains.residual.gain.value = source === 'residual' ? 1 : 0;

            set({ audioCtx: ctx, gainNode: masterGain, subGains });
        },

        setPlaybackSource: (source) => {
            const { subGains, audioCtx } = get();
            set({ playbackSource: source });
            if (subGains?.original && subGains?.compressed && subGains?.residual && audioCtx) {
                const now = audioCtx.currentTime;
                // Ramp for smooth transition (no clicks)
                subGains.original.gain.setTargetAtTime(source === 'original' ? 1 : 0, now, 0.02);
                subGains.compressed.gain.setTargetAtTime(source === 'compressed' ? 1 : 0, now, 0.02);
                subGains.residual.gain.setTargetAtTime(source === 'residual' ? 1 : 0, now, 0.02);
            }
        },

        setGain: (val) => {
            const { gainNode, audioCtx } = get();
            if (gainNode && audioCtx) gainNode.gain.setTargetAtTime(val, audioCtx.currentTime, 0.01);
        },
    }))
);
