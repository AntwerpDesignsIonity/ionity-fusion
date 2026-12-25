# Ionity Fusion Python SDK

Standard-library-only client for a local `fusion serve` instance.

```bash
pip install -e sdk/python
fusion serve --port 8791 &
python - <<'PY'
from ionity_fusion import FusionClient

with FusionClient("http://127.0.0.1:8791") as fusion:
    print(fusion.health()["engine"])
    plan = fusion.plan("build RAG over this folder", nodes=[{"id": "n1", "label": "folder memory"}])
    print(plan["route"])
    print(fusion.run("Summarise README", workspace=".")["answer"])
    for event in fusion.stream("Summarise README", workspace=".", mini=True):
        if event.get("type") == "result":
            print(event["result"]["answer"])
PY
```

Environment: `FUSION_ENDPOINT` (default `http://127.0.0.1:8791`) and `FUSION_SERVER_TOKEN` (optional bearer token). `FusionError` carries `.status` and `.body` for HTTP failures. `ws_url()` returns the matching `ws://.../v1/ws` URL for WebSocket clients.

The client only talks to the endpoint you configure; it sends no telemetry.
