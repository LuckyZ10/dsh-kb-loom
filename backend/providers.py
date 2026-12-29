"""Pluggable LLM Provider Router, runtime API key connect & Per-Bot model routing (v0.1.3)."""

from __future__ import annotations

import asyncio
import time
from typing import Any

import httpx

from backend.config import (
    BOT_ROLE_META,
    KNOWN_PROVIDERS,
    PROVIDER_MAP,
    AppConfig,
    ProviderSpec,
    read_all_dsh_providers,
)


def _is_loopback(url: str) -> bool:
    low = url.lower()
    return "127.0.0.1" in low or "localhost" in low or "[::1]" in low


def _sort_models_newest_hint(ids: list[str]) -> list[str]:
    """Keep unique model IDs in a clean readable order (prioritizing flagship chat/reasoner/flash variants)."""
    seen: set[str] = set()
    uniq: list[str] = []
    for mid in ids:
        s = str(mid).strip()
        if s and s not in seen:
            seen.add(s)
            uniq.append(s)
    return sorted(uniq)[:80]


async def _fetch_models_from_endpoint(
    spec: ProviderSpec,
    base_url: str,
    api_key: str,
    timeout_s: float = 5.0,
) -> tuple[list[str], bool, str | None]:
    """Query OpenAI-compatible /models or Ollama /api/tags without leaking credentials."""
    if not base_url:
        return [], False, "缺少 Base URL"
    use_trust_env = not _is_loopback(base_url)
    try:
        async with httpx.AsyncClient(timeout=timeout_s, trust_env=use_trust_env) as client:
            if spec.kind == "local":
                resp = await client.get(f"{base_url}/api/tags")
                resp.raise_for_status()
                raw_models = resp.json().get("models", [])
                found = [str(m.get("name", "")) for m in raw_models if isinstance(m, dict) and m.get("name")]
                return _sort_models_newest_hint(found), True, None if found else "Ollama 已启动但尚未拉取模型"
            headers = {"Authorization": f"Bearer {api_key}"} if api_key else {}
            resp = await client.get(f"{base_url}{spec.models_endpoint}", headers=headers)
            resp.raise_for_status()
            payload = resp.json()
            data = payload.get("data") if isinstance(payload, dict) else None
            found = [str(item.get("id", "")) for item in (data or []) if isinstance(item, dict) and item.get("id")]
            return _sort_models_newest_hint(found), True, None
    except Exception as exc:
        # Ensure error text never accidentally echoes any key fragment
        msg = f"{type(exc).__name__}: {str(exc)[:120]}"
        if api_key and api_key in msg:
            msg = msg.replace(api_key, "[REDACTED]")
        return [], False, msg


async def connect_and_fetch_models(
    cfg: AppConfig,
    provider_id: str,
    api_key: str = "",
    base_url: str = "",
) -> dict[str, Any]:
    """Connect a provider using an in-memory API key and immediately fetch its latest model list."""
    pid = provider_id.strip().lower()
    spec = PROVIDER_MAP.get(pid)
    if spec is None:
        raise ValueError(f"Unknown provider: {provider_id}")

    effective_url = (base_url.strip() or cfg.get_base_url(spec)).rstrip("/")
    if not effective_url:
        raise ValueError(f"请填写 {spec.label} 的 Base URL")

    effective_key = api_key.strip() or cfg.get_api_key_value(pid)
    if spec.kind == "cloud" and not effective_key:
        raise ValueError("请填写 API Key")

    defaults = [m for m in dict.fromkeys([spec.default_fast, spec.default_strong, spec.default_vision]) if m]
    found, reachable, err = await _fetch_models_from_endpoint(spec, effective_url, effective_key, timeout_s=6.0)
    models = found if found else defaults

    # Save runtime key IN MEMORY ONLY (never written to disk/logs/git!)
    cfg.set_runtime_connection(pid, effective_key, base_url=effective_url, models=models)
    return {
        "ok": True,
        "provider_id": pid,
        "label": spec.label,
        "base_url": effective_url,
        "models": models,
        "models_source": "live" if found else "default",
        "reachable": reachable,
        "warning": None if found else (err or "未拉取到在线模型列表，已提供常用默认模型（可继续手动选择）"),
    }


async def _probe_single_provider(cfg: AppConfig, spec: ProviderSpec, probe_network: bool = True) -> dict[str, Any]:
    base_url = cfg.get_base_url(spec)
    key_source, key_env = cfg.get_key_source(spec)
    defaults = [m for m in dict.fromkeys([spec.default_fast, spec.default_strong, spec.default_vision]) if m]
    cached_models = cfg.runtime_models.get(spec.id)
    configured = bool(key_source is not None and (spec.kind == "local" or base_url))

    entry: dict[str, Any] = {
        "id": spec.id,
        "label": spec.label,
        "kind": spec.kind,
        "configured": configured,
        "key_source": key_source,  # "runtime" | "env" | "local" | None (never a secret value!)
        "key_env": key_env,
        "expected_key_envs": list(spec.api_key_envs),
        "base_url": base_url,
        "models": cached_models if cached_models else defaults,
        "models_source": "live" if cached_models else "default",
        "reachable": bool(cached_models),
        "error": None,
    }

    if not probe_network or not base_url:
        return entry
    if spec.kind == "cloud" and not key_source:
        return entry

    api_key = cfg.get_api_key_value(spec.id) if spec.kind == "cloud" else ""
    found, reachable, err = await _fetch_models_from_endpoint(spec, base_url, api_key, timeout_s=2.5)
    entry["reachable"] = reachable
    if found:
        entry["models"] = found
        entry["models_source"] = "live"
        cfg.runtime_models[spec.id] = found
        if spec.kind == "local":
            entry["configured"] = True
            entry["key_source"] = "local"
    elif err:
        entry["error"] = err
        if spec.kind == "local":
            entry["configured"] = False
            entry["key_source"] = None
    return entry


async def discover_providers(cfg: AppConfig, probe_network: bool = True) -> dict[str, Any]:
    """Return all providers (env + in-memory + read-only dsh profile sync), models, and per-bot routes."""
    dsh_sync = read_all_dsh_providers()
    results = list(await asyncio.gather(*(_probe_single_provider(cfg, spec, probe_network=probe_network) for spec in KNOWN_PROVIDERS)))

    # Merge read-only dsh profile models (web + desktop, routing metadata only — zero secrets!)
    if dsh_sync.get("ok") and dsh_sync.get("providers"):
        for p in dsh_sync["providers"]:
            pkey = str(p.get("key") or "")
            target_id = "kimi" if pkey == "kimi-coding" else "dsh-magpie"
            for entry in results:
                if entry["id"] != target_id:
                    continue
                if p.get("models"):
                    entry["models"] = list(dict.fromkeys([*p["models"], *entry["models"]]))
                    if entry["models_source"] == "default":
                        entry["models_source"] = "dsh-profile"
                if p.get("model_efforts"):
                    merged_eff = dict(entry.get("model_efforts") or {})
                    merged_eff.update(p["model_efforts"])
                    entry["model_efforts"] = merged_eff
                if not entry["base_url"] and p.get("base_url"):
                    entry["base_url"] = p["base_url"]
                ke = str(p.get("api_key_env") or "").strip()
                if ke and ke not in entry["expected_key_envs"]:
                    entry["expected_key_envs"].insert(0, ke)
                break

    fast_r = cfg.route_for("wiki-bot")
    strong_r = cfg.route_for("writer-bot")
    vision_r = cfg.route_for("figure-reader")
    bot_routes = [
        {
            "bot_id": bid,
            "label": label,
            "tier": tier,
            "provider_id": cfg.route_for(bid).provider_id,
            "model": cfg.route_for(bid).model,
            "reasoning_effort": cfg.route_for(bid).reasoning_effort,
        }
        for bid, label, tier in BOT_ROLE_META
    ]
    any_live = any(r.provider == "openai_compatible" for r in cfg.routes.values()) and cfg.has_live_credentials()
    return {
        "mode": "live" if any_live else "mock",
        "active_provider_id": cfg.active_provider_id,
        "active_models": {
            "fast": fast_r.model,
            "strong": strong_r.model,
            "vision": vision_r.model,
        },
        "bot_routes": bot_routes,
        "dsh_sync": {
            "ok": bool(dsh_sync.get("ok")),
            "profile": dsh_sync.get("profile", "web"),
            "providers_count": len(dsh_sync.get("providers") or []),
            "synced_models_count": int(dsh_sync.get("synced_models_count") or 0),
            "unsupported": dsh_sync.get("unsupported") or [],
        },
        "providers": results,
    }


class ProviderRouter:
    """Routes per-bot/stage requests to mock deterministic generator or live OpenAI-compatible API."""

    def __init__(self, cfg: AppConfig) -> None:
        self.cfg = cfg

    async def complete(
        self,
        bot_id: str,
        system_prompt: str,
        user_prompt: str,
        mock_response: str,
        estimated_in_tokens: int = 2400,
        cache_ratio: float = 0.72,
    ) -> dict[str, Any]:
        from backend.dsh_bridge import host
        if host is not None:
            return await host.complete(bot_id, system_prompt, user_prompt)
        route = self.cfg.route_for(bot_id)
        t0 = time.perf_counter()

        api_key = self.cfg.get_api_key_value(route.provider_id, route.api_key_env) if route.provider_id != "ollama" else ""
        if route.provider == "openai_compatible" and (route.provider_id == "ollama" or api_key):
            base_url = (route.base_url or "https://api.deepseek.com/v1").rstrip("/")
            headers = {"Authorization": f"Bearer {api_key}"} if api_key else {}
            req_body: dict[str, Any] = {
                "model": route.model,
                "messages": [
                    {"role": "system", "content": system_prompt},
                    {"role": "user", "content": user_prompt},
                ],
                "temperature": 0.2,
            }
            if route.reasoning_effort:
                req_body["reasoning_effort"] = route.reasoning_effort
            try:
                async with httpx.AsyncClient(timeout=45.0, trust_env=not _is_loopback(base_url)) as client:
                    resp = await client.post(
                        f"{base_url}/chat/completions",
                        headers=headers,
                        json=req_body,
                    )
                    resp.raise_for_status()
                    payload = resp.json()
                    content = payload["choices"][0]["message"]["content"]
                    usage = payload.get("usage", {})
                    in_tok = int(usage.get("prompt_tokens", estimated_in_tokens))
                    cached_tok = int(
                        usage.get("prompt_cache_hit_tokens")
                        or usage.get("prompt_tokens_details", {}).get("cached_tokens", 0)
                    )
                    return {
                        "content": content,
                        "provider": "live",
                        "provider_id": route.provider_id,
                        "model": route.model,
                        "tier": route.tier,
                        "metrics": {
                            "calls": 1,
                            "in_tokens": in_tok,
                            "cached_tokens": cached_tok,
                            "tool_ms": int((time.perf_counter() - t0) * 1000),
                        },
                    }
            except Exception as exc:
                err_msg = str(exc)[:200]
                if api_key and api_key in err_msg:
                    err_msg = err_msg.replace(api_key, "[REDACTED]")
                return {
                    "content": mock_response,
                    "provider": "mock_fallback",
                    "provider_id": route.provider_id,
                    "model": route.model,
                    "tier": route.tier,
                    "fallback_reason": err_msg,
                    "metrics": {
                        "calls": 1,
                        "in_tokens": estimated_in_tokens,
                        "cached_tokens": int(estimated_in_tokens * cache_ratio),
                        "tool_ms": int((time.perf_counter() - t0) * 1000),
                    },
                }

        return {
            "content": mock_response,
            "provider": "mock",
            "provider_id": "mock",
            "model": f"mock/{route.model}",
            "tier": route.tier,
            "metrics": {
                "calls": 1,
                "in_tokens": estimated_in_tokens,
                "cached_tokens": int(estimated_in_tokens * cache_ratio),
                "tool_ms": max(40, int((time.perf_counter() - t0) * 1000)),
            },
        }
