"use strict";
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("studio", {
  bootstrap: () => ipcRenderer.invoke("studio:bootstrap"),
  onState(callback) {
    const handler = (_event, state) => callback(state);
    ipcRenderer.on("studio:state", handler);
    return () => ipcRenderer.removeListener("studio:state", handler);
  },
  action: (action) => ipcRenderer.invoke("studio:action", action),
  command: (request) => ipcRenderer.invoke("studio:command", request),
  voice: (request) => ipcRenderer.invoke("studio:voice", request),
  narrate: (request) => ipcRenderer.invoke("studio:narrate", request),
  cancelNarration: (requestId) => ipcRenderer.invoke("studio:narrate-cancel", requestId),
  playRivetFlight: (cue) => ipcRenderer.invoke("studio:rivet-flight", cue),
  stopRivetFlight: () => ipcRenderer.invoke("studio:rivet-flight-stop"),
  onRivetFlightVisibility(callback) {
    const handler = (_event, visible) => callback(visible);
    ipcRenderer.on("studio:rivet-flight-visible", handler);
    return () => ipcRenderer.removeListener("studio:rivet-flight-visible", handler);
  },
  cancel: () => ipcRenderer.invoke("studio:cancel"),
  openCreations: () => ipcRenderer.invoke("studio:open-creations"),
  openLessons: () => ipcRenderer.invoke("studio:open-lessons"),
  replayLessonStep: (stepId) => ipcRenderer.invoke("studio:replay-lesson-step", stepId),
  startCarDemo: () => ipcRenderer.invoke("studio:car-demo-start"),
  carDemoAction: (value) => ipcRenderer.invoke("studio:car-demo-action", value),
  transcribe: (value) => ipcRenderer.invoke("studio:transcribe", value),
  generateConcept: (value) => ipcRenderer.invoke("studio:concept-generate", value),
  cancelConcept: () => ipcRenderer.invoke("studio:concept-cancel"),
  undoConcept: (value) => ipcRenderer.invoke("studio:concept-undo", value),
  sendConcept: (value) => ipcRenderer.invoke("studio:concept-send", value),
  initializeDesign: () => ipcRenderer.invoke("studio:initialize-design"),
  chatgptSignIn: (value) => ipcRenderer.invoke("studio:chatgpt-sign-in", value),
  chatgptCancelSignIn: () => ipcRenderer.invoke("studio:chatgpt-cancel-sign-in"),
  chatgptSignOut: () => ipcRenderer.invoke("studio:chatgpt-sign-out"),
  chatgptSelectProfile: (value) => ipcRenderer.invoke("studio:chatgpt-select-profile", value),
  chatgptSelectModel: (value) => ipcRenderer.invoke("studio:chatgpt-select-model", value),
  chatgptManageUsage: () => ipcRenderer.invoke("studio:chatgpt-manage-usage"),
  realtimeConnect: (value) => ipcRenderer.invoke("studio:realtime-connect", value),
  realtimeCancel: () => ipcRenderer.invoke("studio:realtime-cancel"),
});
