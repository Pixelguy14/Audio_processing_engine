import React, { createContext, useContext } from 'react';

// AudioEngineContext exists as an extensibility point.
// Worker lifecycle is managed by useAudioPipeline — this context
// can be used for future shared state (e.g., global config, feature flags).

const AudioEngineContext = createContext<null>(null);

export const AudioProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    return (
        <AudioEngineContext.Provider value={null}>
            {children}
        </AudioEngineContext.Provider>
    );
};

export const useAudioEngine = () => useContext(AudioEngineContext);
