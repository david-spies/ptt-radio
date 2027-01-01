import { existsSync } from "node:fs";
import { configFromEnv, createSignalServer } from "./server.js";

// Docker Compose injects the environment; a bare `node src/index.js` reads server/.env itself.
const envFile = new URL("../.env", import.meta.url);
if (existsSync(envFile) && typeof process.loadEnvFile === "function") process.loadEnvFile(envFile);

const config = configFromEnv();
const server = createSignalServer(config);

const port = await server.listen();
console.log(`[signal] PTT-Radio signaling server listening on port ${port}`);
console.log(`[signal] Health: http://localhost:${port}/health`);
if (config.turnUrls.length && !config.turnSecret) {
  console.warn("[signal] TURN_URLS is set but TURN_SECRET is empty, so TURN is disabled");
}

for (const signal of ["SIGTERM", "SIGINT"]) {
  process.once(signal, async () => {
    console.log(`[signal] ${signal}, shutting down`);
    await server.close();
    process.exit(0);
  });
}
