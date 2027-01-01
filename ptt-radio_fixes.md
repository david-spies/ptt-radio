PTT-Radio was deployed to production via Docker on two separate machines. Several issues were resolved along the way. Port 80 was already in use on the host, so the client port mapping was changed from 80:80 to 8080:80 in docker-compose.yml, and the obsolete version: "3.9" key was removed. The Nginx client container was crash-looping due to a multi-line gzip_types block shifting the line count and breaking the CSP add_header directive at line 37 — collapsing gzip_types to a single line resolved it. The Permissions-Policy header value was also corrected from microphone=self to microphone=(self).

On the frontend build side, npm audit fix was run to clear initial vulnerabilities, but a subsequent manual upgrade to Vite 8 broke the build in two ways: manualChunks is required to be a function under Rolldown, and esbuild is no longer bundled. Since @vitejs/plugin-react@4.x doesn't support Vite 8, the solution was to pin back to vite@^7.0.0, wipe node_modules, and do a clean reinstall — producing a clean build with zero vulnerabilities. The default signaling URL in usePTTEngine.js was updated from blank to ws://localhost:3001 so fresh sessions connect automatically without manual CFG entry. Both machines confirmed fully operational with "rooms":1,"peers":2 on the health endpoint.


README - 

Updated existing sections:

Vite badge — bumped from 5 to 7 to reflect the actual pinned version
Docker QuickStart — client port corrected from 80 to 8080 throughout, added note explaining why port 8080 is used and how to change it
CFG panel Signal Server default — changed from *(blank — demo mode)* to ws://localhost:3001 to match the actual default now baked into usePTTEngine.js
Local dev Step 3 — reworded to clarify the URL is pre-filled, not manual; added LCD LOCAL vs ONLINE distinction
Directory structure — added docs/ folder with banner.svg and README-header.md

New sections added:

Verifying Peer Connectivity — full 5-step verification sequence: CFG check → connect both tabs → health endpoint → signal logs → PTT audio test. Includes the exact curl output to look for at each stage and what "rooms":1,"peers":2 means vs "rooms":0,"peers":0
Troubleshooting — six entries covering every issue hit during the deployment session:
Peers not appearing / Demo mode (LOCAL vs ONLINE)
Docker client crash-loop with table of error → cause → fix
Port 80 conflict with exact docker-compose.yml diff
npm audit vulnerabilities — why not to --force to Vite 8
Build fails after Vite 8 upgrade — full recovery steps
docker compose version warning — one-line fix
buildx warning — non-fatal explanation + install command
