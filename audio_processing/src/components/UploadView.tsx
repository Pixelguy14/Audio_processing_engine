import React, { useRef, useReducer } from 'react';
import { Trash2, FileAudio, Settings, Cpu } from 'lucide-react';
import { useAudioStore } from '../store/useAudioStore';
import { useAudioPipeline } from '../hooks/useAudioPipeline';
import { uploadReducer, initialState } from '../reducers/uploadReducer';

export const UploadView: React.FC = () => {
    const {
        initAudioEngine,
        bitRateTarget,
        isLossless,
        setBitRateTarget,
        setIsLossless,
        setGain,
        playbackSource,
        setPlaybackSource
    } = useAudioStore();
    const { processAudio } = useAudioPipeline();

    const sourceLabels = [
        { key: 'original' as const, label: 'Original', color: 'text-slate-300' },
        { key: 'compressed' as const, label: 'Compressed', color: 'text-emerald-400' },
        { key: 'residual' as const, label: 'Residual', color: 'text-amber-400' },
    ];

    const masterBuffer = useAudioStore((s) => s.masterBuffer);
    const metrics = useAudioStore((s) => s.metrics);

    const fileInputRef = useRef<HTMLInputElement>(null);
    const mediaRecorderRef = useRef<MediaRecorder | null>(null);
    const audioChunksRef = useRef<Blob[]>([]);
    const previewAudioRef = useRef<HTMLAudioElement | null>(null);

    const [state, dispatch] = useReducer(uploadReducer, initialState);

    const handleFileUpload = (event: React.ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        if (file) dispatch({ type: 'SET_UPLOAD', payload: file });
    };

    const startRecording = async () => {
        try {
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            mediaRecorderRef.current = new MediaRecorder(stream);
            audioChunksRef.current = [];
            mediaRecorderRef.current.ondataavailable = (event) => audioChunksRef.current.push(event.data);
            mediaRecorderRef.current.onstop = () => {
                const blob = new Blob(audioChunksRef.current, { type: 'audio/wav' });
                dispatch({ type: 'STOP_RECORDING', payload: blob });
            };
            mediaRecorderRef.current.start();
            dispatch({ type: 'START_RECORDING' });
        } catch (err) {
            console.error("Mic access denied", err);
        }
    };

    const stopRecording = () => mediaRecorderRef.current?.stop();

    const togglePlayback = () => {
        if (!state.activeBlob) return;
        if (state.status === 'playing') {
            previewAudioRef.current?.pause();
            dispatch({ type: 'STOP_PLAYBACK' });
        } else {
            const url = URL.createObjectURL(state.activeBlob);
            previewAudioRef.current = new Audio(url);
            previewAudioRef.current.play();
            dispatch({ type: 'START_PLAYBACK' });
            previewAudioRef.current.onended = () => dispatch({ type: 'STOP_PLAYBACK' });
        }
    };

    const handleAnalyze = async () => {
        if (!state.activeBlob) return;
        dispatch({ type: 'START_PROCESSING' });
        initAudioEngine();
        const currentStore = useAudioStore.getState();
        if (!currentStore.audioCtx || !currentStore.gainNode) return;

        try {
            const arrayBuffer = await state.activeBlob.arrayBuffer();
            const decodedBuffer = await currentStore.audioCtx.decodeAudioData(arrayBuffer);
            currentStore.loadAudio(decodedBuffer);
            processAudio(decodedBuffer);
            dispatch({ type: 'FINISH_PROCESSING' });
        } catch (error) {
            console.error("Linkage Error:", error);
            dispatch({ type: 'FINISH_PROCESSING' });
        }
    };

    const resetSource = () => {
        if (state.status === 'playing') togglePlayback();
        dispatch({ type: 'RESET' });
    };

    const switchPlaybackSource = (source: 'original' | 'compressed' | 'residual') => {
        setPlaybackSource(source);
        // The store now handles the sub-gain ramping automatically in setPlaybackSource.
        // We don't need to manually stop/start sources here anymore if using the MasterPlayer.
    };

    const testWorkerPath = () => {
        dispatch({ type: 'TRIGGER_ANIMATION' });
        initAudioEngine();
        const currentStore = useAudioStore.getState();
        const { audioCtx } = currentStore;
        if (!audioCtx) return;

        const sampleRate = 44100;
        const duration = 0.1;
        const frameCount = Math.floor(sampleRate * duration);
        const realBuffer = audioCtx.createBuffer(1, frameCount, sampleRate);
        const channelData = realBuffer.getChannelData(0);
        for (let i = 0; i < frameCount; i++) {
            channelData[i] = Math.sin(2 * Math.PI * 440 * (i / sampleRate));
        }

        currentStore.loadAudio(realBuffer);
        processAudio(realBuffer);
        setTimeout(() => dispatch({ type: 'END_ANIMATION' }), 200);
    };

    return (
        <div className="flex flex-col h-full w-full relative gap-4 overflow-y-auto overflow-x-hidden min-h-0 pr-1 scrollbar-thin">
            {/* Input Section */}
            <div className="space-y-3 shrink-0">
                <div className="flex items-center gap-2 mb-1">
                    <Settings className="size-3 text-slate-400" />
                    <span className="text-[10px] font-bold uppercase tracking-widest text-slate-400">Source Selection</span>
                </div>

                <input ref={fileInputRef} type="file" accept="audio/*" onChange={handleFileUpload} className="hidden" />

                {!state.activeBlob ? (
                    <div className="flex flex-col gap-2">
                        <button onClick={() => fileInputRef.current?.click()} className="btn-hard w-full !py-3 text-[12px] min-h-[44px]">
                            Load_File
                        </button>
                        <button
                            onClick={state.status === 'recording' ? stopRecording : startRecording}
                            className={`btn-hard w-full !py-3 text-[12px] min-h-[44px] ${state.status === 'recording' ? 'bg-red-500 text-white' : ''}`}
                        >
                            {state.status === 'recording' ? 'Stop_Rec' : 'Capture_Mic'}
                        </button>
                    </div>
                ) : (
                    <div className="p-3 border border-cyber-blue bg-cyber-blue/5 space-y-3">
                        <div className="flex items-center justify-between">
                            <div className="flex items-center gap-2 text-cyber-blue text-[10px] font-bold uppercase">
                                <FileAudio className="size-3" />
                                {state.sourceType === 'upload' ? 'Buffer_Loaded' : 'Stream_Captured'}
                            </div>
                            <button onClick={resetSource} className="text-slate-400 hover:text-red-500 transition-colors">
                                <Trash2 className="size-3.5" />
                            </button>
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                            <button onClick={togglePlayback} className="btn-hard !py-2.5 text-[10px] min-h-[44px]">
                                {state.status === 'playing' ? 'Stop' : 'Pre'}
                            </button>
                            <button onClick={handleAnalyze} className="btn-hard !py-2.5 text-[10px] min-h-[44px] bg-cyber-lime border-cyber-lime">
                                Proc
                            </button>
                        </div>
                    </div>
                )}
            </div>

            {/* Config Section */}
            <div className="space-y-4 pt-4 border-t border-obsidian-border shrink-0">
                <div className="flex items-center gap-2 mb-1">
                    <Cpu className="size-3 text-slate-400" />
                    <span className="text-[10px] font-bold uppercase tracking-widest text-slate-400">Engine Config</span>
                </div>

                {/* Bitrate Slider */}
                <div className="flex flex-col gap-1.5">
                    <div className="flex justify-between items-center">
                        <label className="text-[9px] font-bold uppercase text-slate-400 tracking-wider">Target_Bitrate</label>
                        <span className="text-[12px] font-mono font-bold text-cyber-blue">{bitRateTarget} KBPS</span>
                    </div>
                    <input
                        type="range"
                        min="32"
                        max="320"
                        step="8"
                        value={bitRateTarget}
                        onChange={(e) => setBitRateTarget(Number(e.target.value))}
                        className="w-full h-2 accent-cyber-blue cursor-pointer"
                    />
                    <div className="flex justify-between text-[8px] text-slate-500 font-mono">
                        <span>32</span><span>128</span><span>320</span>
                    </div>
                </div>

                {/* Lossless Toggle */}
                <div className="flex items-center justify-between">
                    <label className="text-[9px] font-bold uppercase text-slate-400 tracking-tighter">Bypass_Masking (Lossless)</label>
                    <div
                        onClick={() => setIsLossless(!isLossless)}
                        className={`dr11-toggle size-11 !text-[12px] ${isLossless ? 'active' : ''}`}
                    >
                        {isLossless ? '01' : '00'}
                    </div>
                </div>

                {/* Playback Controls */}
                <div className="pt-3 border-t border-obsidian-border/50 flex flex-col gap-3">
                    <div className="flex items-center justify-between">
                        <label className="text-[9px] font-bold uppercase text-slate-400 tracking-tighter">Monitor_Volume</label>
                        <div className="flex items-center h-11">
                            <input
                                type="range" min="0" max="2" step="0.1" defaultValue="1.0"
                                onChange={(e) => setGain(parseFloat(e.target.value))}
                                className="w-20 h-2 accent-cyber-blue cursor-pointer"
                            />
                        </div>
                    </div>

                    <div className="flex flex-col gap-1.5">
                        <label className="text-[9px] font-bold uppercase text-slate-400 tracking-tighter">Playback_Routing</label>
                        <div className="flex bg-black/50 border border-obsidian-border rounded overflow-hidden min-h-[44px]">
                            {sourceLabels.map((src) => (
                                <button
                                    key={src.key}
                                    onClick={() => switchPlaybackSource(src.key)}
                                    className={`flex-1 py-1 text-[8px] font-michroma uppercase transition-all ${playbackSource === src.key
                                        ? 'bg-cyber-blue text-white shadow-[inset_0_0_8px_rgba(255,255,255,0.2)]'
                                        : 'text-slate-400 hover:bg-slate-800'
                                        }`}
                                >
                                    {src.label}
                                </button>
                            ))}
                        </div>
                    </div>
                </div>
            </div>

            {/* Metrics Dashboard */}
            {masterBuffer && (
                <div className="mt-2 space-y-2 pt-4 border-t border-obsidian-border shrink-0">
                    <div className="flex justify-between items-center text-[9px] font-bold text-slate-400">
                        <span>METRICS_LOG</span>
                        <span>{masterBuffer.sampleRate}HZ</span>
                    </div>
                    <div className="space-y-1 font-mono text-[11px]">
                        <div className="flex justify-between">
                            <span className="text-slate-400 uppercase">Dur:</span>
                            <span className="text-white">{masterBuffer.duration.toFixed(2)}S</span>
                        </div>
                        <div className="flex justify-between">
                            <span className="text-slate-400 uppercase">Ch:</span>
                            <span className="text-white">{masterBuffer.numberOfChannels === 1 ? 'MONO' : 'STEREO'}</span>
                        </div>
                        <div className="flex justify-between">
                            <span className="text-slate-400 uppercase">Lat:</span>
                            <span className="text-cyber-lime">{metrics?.processTimeMs.toFixed(2)}MS</span>
                        </div>
                    </div>
                </div>
            )}

            {/* Diagnostic Section */}
            <div className="mt-auto pt-4 border-t border-obsidian-border flex flex-col justify-end pb-1 shrink-0">
                <button
                    onClick={testWorkerPath}
                    className="w-full py-3 border border-dashed border-obsidian-border text-slate-400 text-[9px] uppercase font-bold hover:border-cyber-blue hover:text-cyber-blue transition-all min-h-[44px]"
                >
                    Run Sine Diagnostic (440Hz)
                </button>
            </div>
        </div>
    );
};
