import { LucideMicrowave, Zap, Info } from 'lucide-react';
import { UploadView } from './components/UploadView';
import { SpectrogramView } from './components/SpectrogramView';
import { WaveformView } from './components/WaveformView';
import { useAudioStore } from './store/useAudioStore';

function App() {
  const { isPlaying, bitRateTarget, isLossless } = useAudioStore();

  return (
    <div className="min-h-dvh w-full flex flex-col p-4 md:p-6 gap-6 relative overflow-y-auto scroll-smooth scrollbar-thin">
      {/* Optimized Background Layer */}
      <div className="bg-parallax">
        <div className="bg-orb top-10 left-10 w-96 h-96 bg-cyber-purple" />
        <div className="bg-orb bottom-10 right-10 w-[500px] h-[500px] bg-cyber-blue" />
      </div>

      {/* Header System Identity */}
      <header className="flex flex-col md:flex-row justify-between items-start md:items-end border-b-2 border-obsidian-border pb-4 z-10 gap-4 shrink-0">
        <div>
          <div className="text-[8px] text-cyber-blue font-bold tracking-[0.2em] mb-1">
            VER: 1.0.4 // LOC: 40.7128° N
          </div>
          <h1 className="font-michroma text-[18px] sm:text-[20px] md:text-[24px] font-bold uppercase leading-none flex items-center gap-3">
            <LucideMicrowave className="size-5 sm:size-6 md:size-8 text-white" />
            Signal Processing Engine
          </h1>
        </div>

        <div className="flex flex-row gap-6 md:gap-8 items-end w-full md:w-auto justify-between md:justify-end">
          <div className="flex flex-col items-start md:items-end">
            <span className="text-[10px] text-slate-400 uppercase font-bold tracking-widest">System Status</span>
            <div className="flex items-center gap-2">
              <span className={`size-2 ${isPlaying ? 'bg-cyber-lime animate-pulse' : 'bg-red-500'}`} />
              <span className="font-mono text-[11px] sm:text-[12px] md:text-[14px] uppercase tracking-tighter">
                {isPlaying ? 'Live_Active' : 'Engine_Standby'}
              </span>
            </div>
          </div>

          <div className="flex flex-col items-end">
            <span className="text-[10px] text-slate-400 uppercase font-bold tracking-widest">Codec Mode</span>
            <span className="font-mono text-[11px] sm:text-[12px] md:text-[14px] uppercase tracking-tighter text-white">
              {isLossless ? 'Pure_FLAC' : `${bitRateTarget}K_Quant`}
            </span>
          </div>
        </div>
      </header>

      {/* Dashboard Grid - Responsive */}
      <main className="flex-1 grid grid-cols-1 md:grid-cols-12 gap-6 z-10 min-h-0">
        {/* Left Column: Controls & Micro-Data */}
        <div className="col-span-1 md:col-span-3 flex flex-col gap-6 min-h-0">
          <section className="glass-panel p-4 md:p-6 flex flex-col h-full min-h-[450px] md:min-h-0">
            <div className="flex items-center justify-between mb-6 shrink-0">
              <h2 className="font-michroma text-[14px] uppercase font-bold">Data Input</h2>
              <Zap className="size-4 text-cyber-lime" />
            </div>

            <div className="flex-1 flex flex-col min-h-0">
              <UploadView />
            </div>

            <div className="mt-6 pt-6 border-t border-obsidian-border shrink-0 hidden md:block">
              <div className="text-[8px] text-slate-400 font-mono uppercase leading-relaxed">
                MDCT Window: 1024 Samples<br />
                Overlap: 50% (TDAC)<br />
                Psychoacoustic Spreading: Active
              </div>
            </div>
          </section>
        </div>

        {/* Center/Right: Visualizers */}
        <div className="col-span-1 md:col-span-9 flex flex-col gap-6 flex-1 min-h-0">
          {/* Top: Waveform (Macro View) */}
          <section className="glass-panel flex-[2] p-4 md:p-6 flex flex-col min-h-[400px] md:min-h-0">
            <div className="flex items-center justify-between mb-4 shrink-0">
              <h2 className="font-michroma text-[14px] uppercase font-bold">Temporal // waveform</h2>
              <div className="flex items-center gap-2">
                <div className="text-[10px] font-mono text-cyber-blue px-2 py-0.5 border border-cyber-blue hidden sm:block">
                  REAL_TIME_OLA
                </div>
                <div className="group relative">
                  <div className="p-2 -m-2 cursor-help">
                    <Info size={16} className="text-slate-400" />
                  </div>
                  <div className="absolute right-0 top-8 w-52 p-2 glass-panel text-[10px] text-slate-300 opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none z-50 shadow-xl border border-cyber-blue/30">
                    Visualize the time-domain reconstruction. Green line shows the 50% Overlap-Add boundary where aliasing is cancelled.
                  </div>
                </div>
              </div>
            </div>
            <div className="flex-1 w-full min-h-0 relative">
              <WaveformView />
            </div>
          </section>

          {/* Bottom: Spectrogram (Technical Specification) */}
          <section className="glass-panel flex-[3] p-4 md:p-6 flex flex-col min-h-[500px] md:min-h-0">
            <div className="flex items-center justify-between mb-4 shrink-0">
              <h2 className="font-michroma text-[14px] uppercase font-bold">Spectral // spectrogram</h2>
              <div className="flex items-center gap-4">
                <div className="flex items-center gap-2 hidden sm:flex">
                  <span className="text-[10px] text-slate-400 uppercase font-bold">Heatmap</span>
                  <div className="w-20 h-2 bg-gradient-to-r from-black via-cyber-purple to-cyber-lime border border-obsidian-border" />
                </div>
                <div className="group relative">
                  <div className="p-2 -m-2 cursor-help">
                    <Info size={16} className="text-slate-400" />
                  </div>
                  <div className="absolute right-0 top-8 w-52 p-2 glass-panel text-[10px] text-slate-300 opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none z-50 shadow-xl border border-cyber-lime/30">
                    Modified Discrete Cosine Transform (MDCT) output. The white overlay represents the calculated audibility floor based on Bark scales.
                  </div>
                </div>
              </div>
            </div>
            <div className="flex-1 w-full min-h-0 relative">
              <SpectrogramView />
            </div>
          </section>
        </div>
      </main>

      {/* Micro-Labels Footer */}
      <footer className="flex flex-col sm:flex-row justify-between items-center text-[8px] font-mono text-slate-500 z-10 gap-4 shrink-0 py-2 border-t md:border-t-0 border-obsidian-border">
        <div className="flex gap-4">
          <span>STP: 0.051</span>
          <span>LATENCY: &lt;10MS</span>
          <span>TRANSF: ZERO_COPY</span>
        </div>
        <div className="uppercase tracking-[0.2em] hidden lg:block">
          Laboratory Precision // High-Performance Audio Engine
        </div>
        <div className="flex gap-4">
          <span>TS: {new Date().toISOString().split('T')[0]}</span>
          <span>REF: MDCT_V1_TDAC</span>
        </div>
      </footer>
    </div>
  );
}

export default App;
