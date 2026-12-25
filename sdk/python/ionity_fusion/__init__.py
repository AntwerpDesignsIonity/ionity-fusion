"""Ionity Fusion Python SDK.

Talks to a local ``fusion serve`` instance (HTTP + NDJSON streaming) using
only the Python standard library.

    from ionity_fusion import FusionClient
    fusion = FusionClient("http://127.0.0.1:8791")
    print(fusion.health()["engine"])
    print(fusion.plan("build RAG over this folder")["route"])
    print(fusion.run("Summarise README", workspace=".")["answer"])

Nothing here sends telemetry. The client only contacts the endpoint you pass.
"""
from __future__ import annotations

import json
import os
import urllib.error
import urllib.request
from typing import Any, Dict, Iterable, Iterator, List, Optional

__all__ = ["FusionClient", "FusionError", "__version__"]
__version__ = "1.0.0"


class FusionError(RuntimeError):
    """Raised when the Fusion server is unreachable or returns an error."""

    def __init__(self, message: str, status: Optional[int] = None, body: Any = None) -> None:
        super().__init__(message)
        self.status = status
        self.body = body


class FusionClient:
    """Synchronous client for a local Ionity Fusion server.

    Parameters
    ----------
    endpoint:
        Base URL of ``fusion serve`` (default ``http://127.0.0.1:8791`` or
        ``FUSION_ENDPOINT``).
    token:
        Optional bearer token (default ``FUSION_SERVER_TOKEN``).
    timeout:
        Per-request timeout in seconds (run/stream can take minutes).
    """

    def __init__(
        self,
        endpoint: Optional[str] = None,
        token: Optional[str] = None,
        timeout: float = 240.0,
    ) -> None:
        self.endpoint = (endpoint or os.environ.get("FUSION_ENDPOINT") or "http://127.0.0.1:8791").rstrip("/")
        self.token = token if token is not None else os.environ.get("FUSION_SERVER_TOKEN")
        self.timeout = timeout

    # -- transport ---------------------------------------------------------
    def _headers(self, has_body: bool = False) -> Dict[str, str]:
        headers = {"accept": "application/json", "user-agent": f"ionity-fusion-python/{__version__}"}
        if has_body:
            headers["content-type"] = "application/json"
        if self.token:
            headers["authorization"] = f"Bearer {self.token}"
        return headers

    def _request(self, method: str, path: str, payload: Optional[Dict[str, Any]] = None, raw: bool = False) -> Any:
        url = f"{self.endpoint}{path}"
        data = None if payload is None else json.dumps(payload).encode("utf-8")
        req = urllib.request.Request(url, data=data, headers=self._headers(payload is not None), method=method)
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                if raw:
                    return resp
                body = resp.read().decode("utf-8")
                return json.loads(body) if body else {}
        except urllib.error.HTTPError as err:
            body_text = err.read().decode("utf-8", errors="replace")
            try:
                parsed = json.loads(body_text)
            except ValueError:
                parsed = body_text
            detail = parsed.get("error") if isinstance(parsed, dict) else str(parsed)
            raise FusionError(f"Fusion server returned HTTP {err.code}: {detail or err.reason}", err.code, parsed) from None
        except urllib.error.URLError as err:
            raise FusionError(f"Cannot reach Fusion server at {self.endpoint}: {err.reason}. Start one with: fusion serve --port 8791") from None

    # -- endpoints ---------------------------------------------------------
    def health(self) -> Dict[str, Any]:
        """Return server version, engine availability and capabilities."""
        return self._request("GET", "/health")

    def plan(
        self,
        query: str,
        nodes: Optional[List[Dict[str, Any]]] = None,
        relations: Optional[List[Dict[str, Any]]] = None,
        remote: bool = False,
    ) -> Dict[str, Any]:
        """Deterministic Neumathway plan: symbols, route, guardrails, graph attention."""
        payload: Dict[str, Any] = {"query": query, "nodes": nodes or [], "relations": relations or []}
        if remote:
            payload["remote"] = True
        return self._request("POST", "/v1/plan", payload)

    def run(
        self,
        prompt: str,
        workspace: Optional[str] = None,
        *,
        model: Optional[str] = None,
        mini: bool = False,
        auto: bool = False,
        local: bool = False,
        allow_fallback: bool = True,
        engine: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Run a prompt headlessly and return the complete result object."""
        payload: Dict[str, Any] = {"prompt": prompt, "mini": mini, "auto": auto, "local": local, "allow_fallback": allow_fallback}
        if workspace is not None:
            payload["workspace"] = workspace
        if model:
            payload["model"] = model
        if engine:
            payload["engine"] = engine
        result = self._request("POST", "/v1/run", payload)
        if isinstance(result, dict) and result.get("ok") is False:
            raise FusionError(str(result.get("error", "Run failed")), None, result)
        return result

    def stream(
        self,
        prompt: str,
        workspace: Optional[str] = None,
        *,
        model: Optional[str] = None,
        mini: bool = False,
        auto: bool = False,
        local: bool = False,
        allow_fallback: bool = True,
        engine: Optional[str] = None,
    ) -> Iterator[Dict[str, Any]]:
        """Yield NDJSON events (``start``, ``text``, ``tool``, ``result``...).

        The final event has ``type == "result"``; its ``result`` key contains
        the same fields as :meth:`run`.
        """
        payload: Dict[str, Any] = {"prompt": prompt, "mini": mini, "auto": auto, "local": local, "allow_fallback": allow_fallback}
        if workspace is not None:
            payload["workspace"] = workspace
        if model:
            payload["model"] = model
        if engine:
            payload["engine"] = engine
        url = f"{self.endpoint}/v1/run/stream"
        req = urllib.request.Request(url, data=json.dumps(payload).encode("utf-8"), headers=self._headers(True), method="POST")
        try:
            resp = urllib.request.urlopen(req, timeout=self.timeout)
        except urllib.error.HTTPError as err:
            body_text = err.read().decode("utf-8", errors="replace")
            raise FusionError(f"Fusion server returned HTTP {err.code}: {body_text[:300]}", err.code, body_text) from None
        except urllib.error.URLError as err:
            raise FusionError(f"Cannot reach Fusion server at {self.endpoint}: {err.reason}") from None
        with resp:
            for raw in resp:
                line = raw.decode("utf-8", errors="replace").strip()
                if not line:
                    continue
                try:
                    yield json.loads(line)
                except ValueError:
                    yield {"type": "raw", "text": line}

    def ws_url(self) -> str:
        """WebSocket URL for ``/v1/ws`` (use your preferred WebSocket library).

        Send ``{"id": "1", "action": "plan", "query": "..."}`` or
        ``{"id": "2", "action": "run", "prompt": "...", "workspace": "."}``.
        """
        if self.endpoint.startswith("https://"):
            return "wss://" + self.endpoint[len("https://"):] + "/v1/ws"
        if self.endpoint.startswith("http://"):
            return "ws://" + self.endpoint[len("http://"):] + "/v1/ws"
        return self.endpoint + "/v1/ws"

    def close(self) -> None:  # pragma: no cover - symmetry for context managers
        return None

    def __enter__(self) -> "FusionClient":
        return self

    def __exit__(self, *_: object) -> None:
        self.close()
