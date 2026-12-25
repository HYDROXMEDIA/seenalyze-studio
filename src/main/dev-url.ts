import { app } from "electron";

/** The dev server's address. Ignored by installed builds, where it could point the app's windows at any web page. */
export const DEV_URL = app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL;
