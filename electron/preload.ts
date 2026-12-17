import { contextBridge, ipcRenderer } from "electron";
// No ipcRenderer, filesystem, shell or arbitrary subprocess API crosses this boundary.
contextBridge.exposeInMainWorld("studio", {
  request: (op: string, payload?: unknown) =>
    ipcRenderer.invoke("studio:request", op, payload),
});
