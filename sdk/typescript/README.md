# Ionity Fusion TypeScript SDK

Zero-dependency client for a local `fusion serve` instance. Ships ESM JavaScript plus `.d.ts` types; works in Node 18+, Bun, Deno and browsers.

```ts
import { FusionClient } from "@ionity/fusion-sdk";

const fusion = new FusionClient("http://127.0.0.1:8791");
console.log(await fusion.health());
console.log((await fusion.plan("zip my docs", { nodes: [{ id: "n1", label: "docs folder" }] })).route);
console.log((await fusion.run("Summarise README", ".")).answer);

for await (const ev of fusion.stream("Summarise README", { workspace: ".", mini: true })) {
  if (ev.type === "text") process.stdout.write(ev.text);
  if (ev.type === "result") console.log(ev.result.answer);
}
```

Build from source in this repo: `npx tsc -p sdk/typescript/tsconfig.json` (or `npm run build` inside `sdk/typescript` after installing TypeScript). The compiled `dist/` is committed so no install step is needed to use the package locally.

Environment: `FUSION_ENDPOINT` and `FUSION_SERVER_TOKEN` are read automatically. `wsUrl()` returns the matching `ws://.../v1/ws` URL for WebSocket use. `FusionError` carries `.status` and `.body`.
