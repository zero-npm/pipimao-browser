import { contextBridge, ipcRenderer } from "electron";
import { installRecorder } from "../core/browser/recorder.ts";
import { installWindowNavigation } from "../core/browser/window-navigation.ts";

contextBridge.executeInMainWorld({func: installWindowNavigation});
installRecorder(ipcRenderer);
