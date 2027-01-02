import { tunnel } from "./plugin.ts";

export const messages = tunnel.messages({
	en: {
		kindTitle: "Phone network",
		toolsNote: "Agents can reach devices in the network of your phone, while you allow it in the Pi Roam app for iPhone.",
		toolsHidden: "Disabled here: agents here and below reach nothing through a phone.",
		toolStatus: "See whether a phone is there",
		toolScan: "Look for devices, each time you allow it on the phone",
		toolPing: "Ping a device",
		toolRun: "Run a command on the phone itself",
		toolConnect: "Connect to a device",
		toolProxy: "Open its web pages",
	},
});
