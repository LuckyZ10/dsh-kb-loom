"""Pydantic schemas for decoupled REST API, SSE LiveEvent envelope, and Graph contract (SSOT v1.5)."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field

EventType = Literal[
    "run_start",
    "step_start",
    "step_progress",
    "edge_emit",
    "step_done",
    "need_human",
    "human_decision",
    "error",
    "run_end",
]

NodeStatus = Literal["pending", "running", "done", "waiting_human", "error", "skipped"]
PipelineKind = Literal["fast_ingest", "deep_read", "lint", "ingest", "custom"]


class EdgeEventPayload(BaseModel):
    id: str
    source: str
    target: str
    label: str = ""
    order: int = 1


class EvidenceItem(BaseModel):
    kind: str = "source"
    ref: str
    excerpt: str = ""


class MetricsPayload(BaseModel):
    calls: int = 0
    in_tokens: int = 0
    cached_tokens: int = 0
    tool_ms: int = 0


class DeepDivePayload(BaseModel):
    title: str
    summary: str
    code: str = ""


class LiveEvent(BaseModel):
    run_id: str
    seq: int
    ts: str
    pipeline: PipelineKind
    type: EventType
    node_id: str | None = None
    status: NodeStatus | None = None
    edge: EdgeEventPayload | None = None
    callout: str | None = None
    evidence: list[EvidenceItem] = Field(default_factory=list)
    metrics: MetricsPayload | None = None
    deep_dive: DeepDivePayload | None = None
    extra: dict[str, Any] = Field(default_factory=dict)


class GraphNode(BaseModel):
    id: str
    title: str
    kind: str
    category: str = ""
    domain: str = "incubating"
    owner_bot: str | None = None
    status: str = "active"
    degree: int = 0
    meta: dict[str, Any] = Field(default_factory=dict)


class GraphEdge(BaseModel):
    source: str
    target: str
    rel: Literal["wikilink", "cite", "image", "owns", "review"]
    locator: str = ""


class GraphResponse(BaseModel):
    nodes: list[GraphNode]
    edges: list[GraphEdge]
    versions: list[str]
    current_version: str | None = None
    diff_added_nodes: list[str] = Field(default_factory=list)
    diff_added_edges: list[str] = Field(default_factory=list)
    domains: list[dict[str, Any]] = Field(default_factory=list)
    categories: list[dict[str, Any]] = Field(default_factory=list)
    hidden_counts: dict[str, int] = Field(default_factory=dict)
    active_domain: str = "all"


class ArbitrateRequest(BaseModel):
    decision: Literal["approve", "reject", "keep_a", "keep_b", "skip"] = "approve"
    note: str = ""
    save_lesson: bool = True


class DeepReadRequest(BaseModel):
    slug: str = Field(pattern=r"^[a-z0-9][a-z0-9_-]{0,120}$")
    extra_focus: list[str] = Field(default_factory=list)
    custom_reviewers: list[str] = Field(default_factory=list)
    max_tokens_budget: int | None = None


class ChiefChatRequest(BaseModel):
    message: str


class PinPositionsRequest(BaseModel):
    positions: dict[str, dict[str, float]]


class ProviderSelectRequest(BaseModel):
    provider_id: str
    fast_model: str = ""
    strong_model: str = ""
    vision_model: str = ""


class ProviderConnectRequest(BaseModel):
    provider_id: str
    api_key: str = ""
    base_url: str = ""


class BotRoutesRequest(BaseModel):
    routes: dict[str, dict[str, str]]


class FeedbackCreateRequest(BaseModel):
    slug: str = ""
    note_id: str = ""
    issue_type: Literal["question", "title_wrong", "domain_wrong", "figure_broken", "digest_short", "missing_point", "other"] = "question"
    quote: str = ""
    message: str


class FeedbackStatusRequest(BaseModel):
    status: Literal["open", "fixed"] = "fixed"


class CourseProgressRequest(BaseModel):
    lesson_id: str
    completed: bool = True


class VaultSwitchRequest(BaseModel):
    target_path: str
    mode: Literal["switch", "migrate"] = "switch"
