// A device in the network of this computer, for tests that ask one.
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { networkInterfaces } from "node:os";

/** This computer as others see it: under its own name for itself nothing may be asked. */
export const HERE = Object.values(networkInterfaces()).flat().find((one) => one !== undefined && one.family === "IPv4" && !one.internal && /^(10|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(one.address))?.address;
export async function device(answers: (asked: IncomingMessage, body: string) => { status?: number; headers?: Record<string, string>; text?: string }) {
	const server = createServer((asked, answer) => {
		let body = "";
		asked.on("data", (part) => (body += part)).on("end", () => { const { status = 200, headers = {}, text = "" } = answers(asked, body); answer.writeHead(status, headers).end(text); });
	});
	await new Promise<void>((done) => server.listen(0, "0.0.0.0", done));
	return { port: (server.address() as AddressInfo).port, close: () => new Promise((done) => { server.closeAllConnections(); server.close(done); }) };
}
