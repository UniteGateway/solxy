// Preload runs in an isolated context with access to a limited Node API.
// Empty for now — the renderer is the unmodified Vite build and uses its
// localStorage persistence path inside Electron (Chromium stores it under
// app.getPath('userData')). When we promote desktop persistence to a real
// solix.config.json on disk, expose an IPC bridge here via contextBridge.
