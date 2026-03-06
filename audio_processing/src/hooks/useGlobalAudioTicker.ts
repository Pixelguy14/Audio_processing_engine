import { useEffect, useCallback } from 'react';
import { useAudioStore } from '../store/useAudioStore';

/**
 * useGlobalAudioTicker — Centralized RAF loop for audio playback synchronization.
 *
 * Instead of each MiniPlayer spawning its own requestAnimationFrame loop,
 * this hook provides a single RAF that all audio-visual components can subscribe to.
 * This reduces CPU overhead from N parallel RAF loops to exactly 1.
 *
 * Usage:
 *   const { subscribe, unsubscribe } = useGlobalAudioTicker();
 *   subscribe('player-original', (currentTime) => { ... });
 */

type TickCallback = (currentTime: number) => void;

const listeners = new Map<string, TickCallback>();
let rafId = 0;
let isRunning = false;

function startTicker() {
    if (isRunning) return;
    isRunning = true;

    const tick = () => {
        const { audioCtx } = useAudioStore.getState();
        const currentTime = audioCtx?.currentTime ?? 0;

        listeners.forEach((cb) => {
            try { cb(currentTime); } catch { /* swallow per-listener errors */ }
        });

        if (listeners.size > 0) {
            rafId = requestAnimationFrame(tick);
        } else {
            isRunning = false;
        }
    };

    rafId = requestAnimationFrame(tick);
}

function stopTicker() {
    if (rafId) cancelAnimationFrame(rafId);
    isRunning = false;
}

export function useGlobalAudioTicker() {
    // Ensure cleanup on hook unmount (safety net)
    useEffect(() => {
        return () => {
            if (listeners.size === 0) stopTicker();
        };
    }, []);

    const subscribe = useCallback((id: string, cb: TickCallback) => {
        listeners.set(id, cb);
        startTicker();
    }, []);

    const unsubscribe = useCallback((id: string) => {
        listeners.delete(id);
        if (listeners.size === 0) stopTicker();
    }, []);

    return { subscribe, unsubscribe };
}
