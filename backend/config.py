"""Configuration, Provider registry, in-memory runtime keys & Per-Bot routing table (v0.1.3)."""

from __future__ import annotations

import os
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

APP_VERSION = "0.3.3"
VALID_REASONING_EFFORTS: tuple[str, ...] = ("", "none", "low", "medium", "high", "xhigh", "max")
# Support both source checkout and PyInstaller frozen builds (sys._MEIPASS)
REPO_ROOT = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parent.parent))
APP_HOME = Path(sys.executable).resolve().parent if getattr(sys, "frozen", False) else Path(__file__).resolve().parent.parent
SKILLS_DIR = REPO_ROOT / "skills"
SCRIPTS_DIR = SKILLS_DIR  # Zero-orphan-scripts: all CLI scripts live under skills/<name>/scripts/
DEFAULT_VAULT_PATH = (Path.home() / "KB-Loom") if getattr(sys, "frozen", False) else (APP_HOME / ".test-vault")

BOT_ROLE_META: tuple[tuple[str, str, str], ...] = (
    ("chief", "Chief 总管", "fast"),
    ("ingest-bot", "Ingest Bot", "fast"),
    ("figure-reader", "读图池 (Vision)", "vision"),
    ("wiki-bot", "Wiki Bot", "fast"),
    ("lint-bot", "Lint Bot", "fast"),
    ("writer-bot", "Writer Bot", "strong"),
    ("fact-check", "Fact-Check 审稿", "strong"),
)


@dataclass(frozen=True)
class ProviderSpec:
    """Declarative specification for an OpenAI-compatible or local LLM provider (no secrets stored)."""

    id: str
    label: str
    kind: str  # "cloud" | "local"
    base_url: str
    api_key_envs: tuple[str, ...]
    base_url_env: str = ""
    default_fast: str = ""
    default_strong: str = ""
    default_vision: str = ""
    models_endpoint: str = "/models"


KNOWN_PROVIDERS: tuple[ProviderSpec, ...] = (
    ProviderSpec(
        id="deepseek",
        label="DeepSeek",
        kind="cloud",
        base_url="https://api.deepseek.com/v1",
        api_key_envs=("DEEPSEEK_API_KEY", "DSH_SECRET_DEEPSEEK_KEY"),
        base_url_env="DEEPSEEK_BASE_URL",
        default_fast="deepseek-chat",
        default_strong="deepseek-reasoner",
        default_vision="deepseek-chat",
    ),
    ProviderSpec(
        id="zhipu",
        label="智谱 GLM（标准 API）",
        kind="cloud",
        base_url="https://open.bigmodel.cn/api/paas/v4",
        api_key_envs=("ZHIPU_API_KEY", "GLM_API_KEY", "DSH_SECRET_ZHIPU_KEY"),
        base_url_env="ZHIPU_BASE_URL",
        default_fast="glm-4.5-air",
        default_strong="glm-4.5",
        default_vision="glm-4v-flash",
    ),
    ProviderSpec(
        id="zhipu-coding",
        label="智谱 GLM Coding / Token Plan",
        kind="cloud",
        base_url="https://open.bigmodel.cn/api/coding/paas/v4",
        api_key_envs=("ZHIPU_API_KEY", "GLM_API_KEY", "DSH_SECRET_ZHIPU_KEY"),
        base_url_env="ZHIPU_CODING_BASE_URL",
        default_fast="glm-4.5-air",
        default_strong="glm-4.5",
        default_vision="glm-4.5",
    ),
    ProviderSpec(
        id="kimi",
        label="Moonshot Kimi（标准 / Token Plan）",
        kind="cloud",
        base_url="https://api.moonshot.cn/v1",
        api_key_envs=("MOONSHOT_API_KEY", "KIMI_API_KEY", "KIMI_CODING_API_KEY", "DSH_SECRET_KIMI_KEY"),
        base_url_env="MOONSHOT_BASE_URL",
        default_fast="moonshot-v1-32k",
        default_strong="kimi-k2-0711-preview",
        default_vision="moonshot-v1-32k-vision-preview",
    ),
    ProviderSpec(
        id="openai",
        label="OpenAI",
        kind="cloud",
        base_url="https://api.openai.com/v1",
        api_key_envs=("OPENAI_API_KEY", "DSH_SECRET_OPENAI_KEY"),
        base_url_env="OPENAI_BASE_URL",
        default_fast="gpt-4.1-mini",
        default_strong="gpt-4.1",
        default_vision="gpt-4o-mini",
    ),
    ProviderSpec(
        id="openrouter",
        label="OpenRouter",
        kind="cloud",
        base_url="https://openrouter.ai/api/v1",
        api_key_envs=("OPENROUTER_API_KEY", "DSH_SECRET_OPENROUTER_KEY"),
        base_url_env="OPENROUTER_BASE_URL",
        default_fast="deepseek/deepseek-chat",
        default_strong="deepseek/deepseek-r1",
        default_vision="openai/gpt-4o-mini",
    ),
    ProviderSpec(
        id="dashscope",
        label="阿里百炼 DashScope",
        kind="cloud",
        base_url="https://dashscope.aliyuncs.com/compatible-mode/v1",
        api_key_envs=("DASHSCOPE_API_KEY",),
        base_url_env="DASHSCOPE_BASE_URL",
        default_fast="qwen-plus",
        default_strong="qwen-max",
        default_vision="qwen-vl-plus",
    ),
    ProviderSpec(
        id="gemini",
        label="Google Gemini (OpenAI 兼容)",
        kind="cloud",
        base_url="https://generativelanguage.googleapis.com/v1beta/openai",
        api_key_envs=("GEMINI_API_KEY", "GOOGLE_API_KEY"),
        base_url_env="GEMINI_BASE_URL",
        default_fast="gemini-2.5-flash",
        default_strong="gemini-2.5-pro",
        default_vision="gemini-2.5-flash",
    ),
    ProviderSpec(
        id="dsh-magpie",
        label="本地 dsh · Magpie 网关",
        kind="cloud",
        base_url="http://127.0.0.1:3425/v1",
        api_key_envs=("MAGPIE_GATEWAY_KEY", "DSH_SECRET_LLM_API_KEY"),
        base_url_env="MAGPIE_BASE_URL",
        default_fast="kimi-code-cn/k3.2-flash",
        default_strong="deepseek/deepseek-v4-pro",
        default_vision="zhipu/glm-5.4",
    ),
    ProviderSpec(
        id="custom",
        label="自定义 OpenAI 兼容网关",
        kind="cloud",
        base_url="",
        api_key_envs=("DSH_SECRET_LLM_API_KEY", "MAGPIE_GATEWAY_KEY", "LLM_API_KEY"),
        base_url_env="KB_LLM_BASE_URL",
        default_fast="deepseek-chat",
        default_strong="deepseek-reasoner",
        default_vision="gpt-4o-mini",
    ),
    ProviderSpec(
        id="ollama",
        label="Ollama 本地模型",
        kind="local",
        base_url="http://127.0.0.1:11434",
        api_key_envs=(),
        base_url_env="OLLAMA_HOST",
        default_fast="qwen2.5:7b",
        default_strong="qwen2.5:14b",
        default_vision="llava",
        models_endpoint="/api/tags",
    ),
)

PROVIDER_MAP: dict[str, ProviderSpec] = {p.id: p for p in KNOWN_PROVIDERS}


def read_dsh_profile_providers(
    profile: str | None = None,
    dsh_home: Path | None = None,
) -> dict[str, Any]:
    """Read-only parser for ~/.dsh/profiles/<profile>/cordis.patch.yml (routing metadata ONLY, zero secrets)."""
    import re

    import yaml

    prof = (profile or os.environ.get("DSH_PROFILE", "web")).strip().lower()
    if not re.fullmatch(r"[a-z0-9\-_]{1,40}", prof):
        return {"ok": False, "profile": prof, "providers": [], "unsupported": [], "reason": "invalid profile name"}

    home = dsh_home or (Path.home() / ".dsh")
    patch_file = home / "profiles" / prof / "cordis.patch.yml"
    if not patch_file.is_file():
        return {"ok": False, "profile": prof, "providers": [], "unsupported": [], "reason": "patch file not found"}

    try:
        docs = yaml.safe_load(patch_file.read_text(encoding="utf-8", errors="replace"))
    except Exception as exc:
        return {"ok": False, "profile": prof, "providers": [], "unsupported": [], "reason": f"yaml error: {type(exc).__name__}"}

    entries = docs if isinstance(docs, list) else []
    compatible: list[dict[str, Any]] = []
    unsupported: list[dict[str, Any]] = []

    for item in entries:
        if not isinstance(item, dict) or item.get("id") != "llm-pi-ai":
            continue
        providers_block = (item.get("config") or {}).get("providers") or {}
        if not isinstance(providers_block, dict):
            continue
        for key, pdata in providers_block.items():
            if not isinstance(pdata, dict):
                continue
            api_kind = str(pdata.get("api") or "")
            base_url = str(pdata.get("baseURL") or "").strip().rstrip("/")
            key_env = str(pdata.get("apiKeyEnv") or "").strip()
            disp = str(pdata.get("displayName") or key)
            raw_models = pdata.get("models") or []
            model_ids: list[str] = []
            model_efforts: dict[str, list[str]] = {}
            for m in raw_models:
                if not isinstance(m, dict) or not m.get("id"):
                    continue
                mid = str(m.get("id")).strip()
                model_ids.append(mid)
                eff = m.get("reasoningEfforts")
                if isinstance(eff, dict) and eff:
                    mapped = ["none" if str(k).lower() == "off" else str(k).lower() for k in eff.keys()]
                    model_efforts[mid] = [e for e in mapped if e in VALID_REASONING_EFFORTS and e]
            if (api_kind == "openai-completions" and base_url) or (key == "kimi-coding" and not api_kind and model_ids):
                compatible.append(
                    {
                        "key": key,
                        "display_name": disp,
                        "base_url": base_url or ("https://api.kimi.com/coding/v1" if key == "kimi-coding" else ""),
                        "api_key_env": key_env,
                        "models": model_ids,
                        "model_efforts": model_efforts,
                    }
                )
            else:
                unsupported.append(
                    {
                        "key": key,
                        "display_name": disp,
                        "api": api_kind or "unknown",
                        "models_count": len(model_ids),
                    }
                )

    return {
        "ok": True,
        "profile": prof,
        "patch_path": str(patch_file),
        "providers": compatible,
        "unsupported": unsupported,
        "synced_models_count": sum(len(p["models"]) for p in compatible),
    }


def read_all_dsh_providers(dsh_home: Path | None = None) -> dict[str, Any]:
    """Read-only metadata merge across dsh profiles (web + desktop) — NEVER reads secrets or writes files."""
    env_profiles = os.environ.get("DSH_SYNC_PROFILES", "web,desktop")
    profiles = [p.strip().lower() for p in env_profiles.split(",") if p.strip()]
    seen_providers: set[tuple[str, str]] = set()
    merged_compatible: list[dict[str, Any]] = []
    merged_unsupported: list[dict[str, Any]] = []
    loaded_profiles: list[str] = []

    for prof in profiles:
        res = read_dsh_profile_providers(profile=prof, dsh_home=dsh_home)
        if not res.get("ok"):
            continue
        loaded_profiles.append(prof)
        for p in res.get("providers") or []:
            sig = (str(p.get("key") or ""), str(p.get("base_url") or ""))
            if sig in seen_providers:
                continue
            seen_providers.add(sig)
            merged_compatible.append({**p, "source_profile": prof})
        for u in res.get("unsupported") or []:
            merged_unsupported.append({**u, "source_profile": prof})

    return {
        "ok": bool(loaded_profiles),
        "profile": "+".join(loaded_profiles) if loaded_profiles else "none",
        "providers": merged_compatible,
        "unsupported": merged_unsupported,
        "synced_models_count": sum(len(p.get("models") or []) for p in merged_compatible),
    }


def find_api_key_env(spec: ProviderSpec) -> str | None:
    """Return the NAME (never the value) of the first populated API key env var for spec."""
    for env_name in spec.api_key_envs:
        if os.environ.get(env_name, "").strip():
            return env_name
    return None


def resolve_base_url(spec: ProviderSpec) -> str:
    if spec.base_url_env and os.environ.get(spec.base_url_env, "").strip():
        return os.environ[spec.base_url_env].strip().rstrip("/")
    return spec.base_url.rstrip("/")


@dataclass(frozen=True)
class ProviderRoute:
    """Per-bot/stage model routing entry."""

    provider: str  # "mock" | "openai_compatible"
    model: str
    tier: str  # "fast" | "strong" | "vision"
    provider_id: str = "mock"
    base_url: str = ""
    api_key_env: str = ""
    reasoning_effort: str = ""  # "" = provider default; or none|low|medium|high|xhigh|max


@dataclass(frozen=True)
class GuardrailConfig:
    """3-signal circuit breaker & Swarm concurrency limits."""

    heartbeat_timeout_s: float = 30.0
    fast_budget_s: float = 10.0
    slow_budget_s: float = 300.0
    async_threshold_s: float = 5.0
    loop_guard_max_repeats: int = 3
    swarm_max_concurrency: int = 3
    max_review_rounds: int = 2
    max_tokens_budget: int = 250_000


@dataclass
class AppConfig:
    vault_path: Path = field(
        default_factory=lambda: Path(os.environ.get("VAULT_PATH", str(DEFAULT_VAULT_PATH))).resolve()
    )
    mode: str = field(default_factory=lambda: os.environ.get("KB_PROVIDER_MODE", "auto").lower())
    active_provider_id: str = "mock"
    guardrails: GuardrailConfig = field(default_factory=GuardrailConfig)
    routes: dict[str, ProviderRoute] = field(default_factory=dict)
    # Strictly IN-MEMORY runtime credentials (NEVER persisted to repo/disk/logs/responses)
    runtime_keys: dict[str, str] = field(default_factory=dict, repr=False)
    runtime_base_urls: dict[str, str] = field(default_factory=dict)
    runtime_models: dict[str, list[str]] = field(default_factory=dict)

    def __post_init__(self) -> None:
        if not self.routes:
            self._init_routes()

    def get_base_url(self, spec: ProviderSpec) -> str:
        override = self.runtime_base_urls.get(spec.id, "").strip()
        if override:
            return override.rstrip("/")
        return resolve_base_url(spec)

    def get_key_source(self, spec: ProviderSpec) -> tuple[str | None, str | None]:
        """Return (source_kind, env_name_or_none) without exposing secret values."""
        if spec.kind == "local":
            return ("local", None) if spec.id in self.runtime_models else (None, None)
        if self.runtime_keys.get(spec.id, "").strip():
            return ("runtime", None)
        env_name = find_api_key_env(spec)
        if env_name:
            return ("env", env_name)
        return (None, None)

    def get_api_key_value(self, provider_id: str, api_key_env: str = "") -> str:
        """Internal use only when making outbound LLM HTTP calls."""
        rk = self.runtime_keys.get(provider_id, "").strip()
        if rk:
            return rk
        if api_key_env:
            return os.environ.get(api_key_env, "").strip()
        spec = PROVIDER_MAP.get(provider_id)
        if spec:
            env_name = find_api_key_env(spec)
            if env_name:
                return os.environ.get(env_name, "").strip()
        return ""

    def _pick_auto_provider(self) -> ProviderSpec | None:
        if self.mode == "mock":
            return None
        for spec in KNOWN_PROVIDERS:
            if spec.kind == "cloud":
                src, _ = self.get_key_source(spec)
                if src and self.get_base_url(spec):
                    return spec
        return None

    def _init_routes(self) -> None:
        chosen = self._pick_auto_provider()
        if chosen is not None and (self.mode == "live" or self.mode == "auto"):
            self.active_provider_id = chosen.id
            fast_model = os.environ.get("KB_MODEL_FAST", chosen.default_fast)
            strong_model = os.environ.get("KB_MODEL_STRONG", chosen.default_strong)
            vision_model = os.environ.get("KB_MODEL_VISION", chosen.default_vision)
            key_env = find_api_key_env(chosen) or ""
            base_url = self.get_base_url(chosen)
            provider_kind = "openai_compatible"
        else:
            self.active_provider_id = "mock"
            fast_model = os.environ.get("KB_MODEL_FAST", "deepseek-chat")
            strong_model = os.environ.get("KB_MODEL_STRONG", "deepseek-reasoner")
            vision_model = os.environ.get("KB_MODEL_VISION", "gpt-4o-mini")
            key_env = ""
            base_url = ""
            provider_kind = "mock"

        by_tier = {"fast": fast_model, "strong": strong_model, "vision": vision_model}
        self.routes = {
            bid: ProviderRoute(provider_kind, by_tier[tier], tier, self.active_provider_id, base_url, key_env)
            for bid, _, tier in BOT_ROLE_META
        }

    def set_runtime_connection(self, provider_id: str, api_key: str, base_url: str = "", models: list[str] | None = None) -> None:
        pid = provider_id.strip().lower()
        spec = PROVIDER_MAP.get(pid)
        if spec is None:
            raise ValueError(f"Unknown provider: {provider_id}")
        clean_url = base_url.strip().rstrip("/")
        if clean_url:
            self.runtime_base_urls[pid] = clean_url
        if spec.kind == "cloud":
            if not api_key.strip():
                raise ValueError("API Key 不能为空")
            self.runtime_keys[pid] = api_key.strip()
        if models is not None:
            self.runtime_models[pid] = list(models)

    def remove_runtime_connection(self, provider_id: str) -> None:
        pid = provider_id.strip().lower()
        self.runtime_keys.pop(pid, None)
        self.runtime_base_urls.pop(pid, None)
        self.runtime_models.pop(pid, None)
        # Revert any bot pointing to this provider back to mock (unless env key still exists)
        spec = PROVIDER_MAP.get(pid)
        still_env = bool(spec and spec.kind == "cloud" and find_api_key_env(spec))
        if not still_env:
            for bid, r in list(self.routes.items()):
                if r.provider_id == pid:
                    self.routes[bid] = ProviderRoute("mock", r.model, r.tier, "mock", "", "")
            if self.active_provider_id == pid:
                self.active_provider_id = "mock"
                self.mode = "mock"

    def _bot_routes_prefs_path(self) -> Path:
        return self.vault_path / "_meta" / "bot_routes.json"

    def save_bot_routes_prefs(self) -> None:
        """Persist NON-SECRET per-bot routing prefs (provider_id / model / reasoning_effort ONLY)."""
        import json

        path = self._bot_routes_prefs_path()
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
            payload = {
                "active_provider_id": self.active_provider_id,
                "routes": {
                    bid: {
                        "provider_id": r.provider_id,
                        "model": r.model,
                        "reasoning_effort": r.reasoning_effort,
                    }
                    for bid, r in self.routes.items()
                },
            }
            path.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        except Exception:
            pass

    def _read_saved_routes_prefs(self) -> dict[str, dict[str, str]]:
        import json

        path = self._bot_routes_prefs_path()
        if not path.is_file():
            return {}
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            routes = data.get("routes") if isinstance(data, dict) else None
            return routes if isinstance(routes, dict) else {}
        except Exception:
            return {}

    def restore_saved_routes_for(self, provider_id: str | None = None) -> int:
        """Re-apply saved non-secret routes whose providers now have credentials (env/local/runtime)."""
        saved = self._read_saved_routes_prefs()
        if not saved:
            return 0
        valid_bots = {bid: tier for bid, _, tier in BOT_ROLE_META}
        restored = 0
        for bid, item in saved.items():
            if bid not in valid_bots or not isinstance(item, dict):
                continue
            pid = str(item.get("provider_id") or "mock").strip().lower()
            if provider_id is not None and pid != provider_id.strip().lower():
                continue
            if pid == "mock":
                continue
            spec = PROVIDER_MAP.get(pid)
            if spec is None:
                continue
            key_src, key_env = self.get_key_source(spec)
            if spec.kind == "cloud" and not key_src:
                continue
            base_url = self.get_base_url(spec)
            if spec.kind == "cloud" and not base_url:
                continue
            if spec.kind == "local" and not base_url.endswith("/v1"):
                base_url = f"{base_url}/v1"
            tier = valid_bots[bid]
            model = str(item.get("model") or "").strip() or getattr(spec, f"default_{tier}") or spec.default_fast
            eff = str(item.get("reasoning_effort") or "").strip().lower()
            if eff == "off":
                eff = "none"
            if eff not in VALID_REASONING_EFFORTS:
                eff = ""
            self.routes[bid] = ProviderRoute("openai_compatible", model, tier, pid, base_url, key_env or "", eff)
            restored += 1
        if restored > 0:
            self.mode = "live"
            first_live = next((r.provider_id for r in self.routes.values() if r.provider_id != "mock"), "mock")
            self.active_provider_id = first_live
        return restored

    def apply_provider_selection(
        self,
        provider_id: str,
        fast_model: str = "",
        strong_model: str = "",
        vision_model: str = "",
    ) -> dict[str, str]:
        """Bulk-assign one provider to all bots by tier (fast / strong / vision)."""
        pid = provider_id.strip().lower()
        if pid == "mock":
            self.mode = "mock"
            self.routes = {}
            self._init_routes()
            self.save_bot_routes_prefs()
            return {"active_provider_id": "mock", "mode": "mock"}

        spec = PROVIDER_MAP.get(pid)
        if spec is None:
            raise ValueError(f"Unknown provider: {provider_id}")
        base_url = self.get_base_url(spec)
        key_src, key_env = self.get_key_source(spec)
        if spec.kind == "cloud":
            if not key_src:
                raise ValueError(f"供应商 '{pid}' 尚未填写 API Key（也未检测到环境变量 {', '.join(spec.api_key_envs)}）")
            if not base_url:
                raise ValueError(f"供应商 '{pid}' 需要填写 Base URL")
        else:
            if not base_url.endswith("/v1"):
                base_url = f"{base_url}/v1"

        self.mode = "live"
        self.active_provider_id = pid
        fm = fast_model.strip() or spec.default_fast
        sm = strong_model.strip() or spec.default_strong
        vm = vision_model.strip() or spec.default_vision
        by_tier = {"fast": fm, "strong": sm, "vision": vm}
        self.routes = {
            bid: ProviderRoute("openai_compatible", by_tier[tier], tier, pid, base_url, key_env or "")
            for bid, _, tier in BOT_ROLE_META
        }
        self.save_bot_routes_prefs()
        return {"active_provider_id": pid, "mode": "live", "fast": fm, "strong": sm, "vision": vm}

    def apply_bot_routes(self, assignments: dict[str, dict[str, str]]) -> dict[str, dict[str, str]]:
        """Assign different providers and models to individual bots (mix-and-match)."""
        valid_bots = {bid: tier for bid, _, tier in BOT_ROLE_META}
        applied: dict[str, dict[str, str]] = {}
        any_live = False

        for bid, cfg_item in assignments.items():
            if bid not in valid_bots:
                raise ValueError(f"Unknown bot_id: {bid}")
            tier = valid_bots[bid]
            pid = str(cfg_item.get("provider_id") or "mock").strip().lower()
            model = str(cfg_item.get("model") or "").strip()
            raw_eff = str(cfg_item.get("reasoning_effort") or "").strip().lower()
            if raw_eff == "off":
                raw_eff = "none"
            if raw_eff not in VALID_REASONING_EFFORTS:
                raise ValueError(f"Unsupported reasoning_effort '{raw_eff}' (allowed: {', '.join(e or 'default' for e in VALID_REASONING_EFFORTS)})")

            if pid == "mock":
                self.routes[bid] = ProviderRoute("mock", model or "deepseek-chat", tier, "mock", "", "", raw_eff)
                applied[bid] = {"provider_id": "mock", "model": self.routes[bid].model, "tier": tier, "reasoning_effort": raw_eff}
                continue

            spec = PROVIDER_MAP.get(pid)
            if spec is None:
                raise ValueError(f"Unknown provider: {pid}")
            base_url = self.get_base_url(spec)
            key_src, key_env = self.get_key_source(spec)
            if spec.kind == "cloud" and not key_src:
                raise ValueError(f"Bot '{bid}' 选择的供应商 '{pid}' 尚未连接 API Key")
            if spec.kind == "cloud" and not base_url:
                raise ValueError(f"供应商 '{pid}' 需要配置 Base URL")
            if spec.kind == "local" and not base_url.endswith("/v1"):
                base_url = f"{base_url}/v1"

            chosen_model = model or getattr(spec, f"default_{tier}") or spec.default_fast
            self.routes[bid] = ProviderRoute("openai_compatible", chosen_model, tier, pid, base_url, key_env or "", raw_eff)
            applied[bid] = {"provider_id": pid, "model": chosen_model, "tier": tier, "reasoning_effort": raw_eff}
            any_live = True

        if any_live:
            self.mode = "live"
            first_live = next((r.provider_id for r in self.routes.values() if r.provider_id != "mock"), "mock")
            self.active_provider_id = first_live
        elif all(r.provider_id == "mock" for r in self.routes.values()):
            self.mode = "mock"
            self.active_provider_id = "mock"

        self.save_bot_routes_prefs()
        return applied

    def route_for(self, bot_id: str) -> ProviderRoute:
        return self.routes.get(bot_id, self.routes["chief"])

    def has_live_credentials(self) -> bool:
        if any(r.provider == "openai_compatible" for r in self.routes.values()):
            for r in self.routes.values():
                if r.provider == "openai_compatible":
                    if r.provider_id == "ollama" or self.get_api_key_value(r.provider_id, r.api_key_env):
                        return True
        return self._pick_auto_provider() is not None


def get_config(vault_path: Path | None = None, mode: str | None = None) -> AppConfig:
    cfg = AppConfig()
    if vault_path is not None:
        cfg.vault_path = Path(vault_path).resolve()
    if mode is not None:
        cfg.mode = mode.lower()
        cfg.routes = {}
        cfg._init_routes()
    if cfg.mode != "mock":
        cfg.restore_saved_routes_for()
    return cfg
