// This is a reducer for the upload state to manage the state of the upload.

// Define the state shape
export type UploadState = {
    status: 'idle' | 'recording' | 'playing' | 'processing';
    activeBlob: Blob | null;
    sourceType: 'upload' | 'recording' | null;
    isAnimating: boolean;
};

// Define the action types
export type Action =
    | { type: 'START_RECORDING' }
    | { type: 'STOP_RECORDING'; payload: Blob }
    | { type: 'SET_UPLOAD'; payload: Blob }
    | { type: 'START_PLAYBACK' }
    | { type: 'STOP_PLAYBACK' }
    | { type: 'START_PROCESSING' }
    | { type: 'FINISH_PROCESSING' }
    | { type: 'RESET' }
    | { type: 'TRIGGER_ANIMATION' }
    | { type: 'END_ANIMATION' };

// Define the initial state
export const initialState: UploadState = {
    status: 'idle',
    activeBlob: null,
    sourceType: null,
    isAnimating: false,
};

// Define the reducer function
export function uploadReducer(state: UploadState, action: Action): UploadState {
    switch (action.type) {
        case 'START_RECORDING':
            return { ...state, status: 'recording', activeBlob: null };
        case 'STOP_RECORDING':
            return { ...state, status: 'idle', activeBlob: action.payload, sourceType: 'recording' };
        case 'SET_UPLOAD':
            return { ...state, activeBlob: action.payload, sourceType: 'upload' };
        case 'START_PLAYBACK':
            return { ...state, status: 'playing' };
        case 'STOP_PLAYBACK':
            return { ...state, status: 'idle' };
        case 'START_PROCESSING':
            return { ...state, status: 'processing' };
        case 'FINISH_PROCESSING':
            return { ...state, status: 'idle' };
        case 'TRIGGER_ANIMATION':
            return { ...state, isAnimating: true };
        case 'END_ANIMATION':
            return { ...state, isAnimating: false };
        case 'RESET':
            return { status: 'idle', activeBlob: null, sourceType: null, isAnimating: false };
        default:
            return state;
    }
}
