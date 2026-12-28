import { plugin } from "@earendil-works/pi-roam/v1";

export const companion = plugin("shanhai.companion");
export const messages = companion.messages({ en: { tickWake: "Wake" } });
