from __future__ import annotations

import json
from collections.abc import Iterator
from typing import Any

from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import (
    AIMessage,
    AIMessageChunk,
    HumanMessage,
    SystemMessage,
    ToolMessage,
)
from langchain_ollama import ChatOllama
from langchain_openai import AzureChatOpenAI, ChatOpenAI
from langgraph.checkpoint.memory import MemorySaver
from langgraph.graph import START, MessagesState, StateGraph
from langgraph.prebuilt import ToolNode, tools_condition

from backend.agent.tools import TOOLS
from backend.llm_config import get_active_model_name, get_llm_config, is_llm_configured
from backend.prompts.loader import load_system_prompt

_CHECKPOINTER = MemorySaver()
_COMPILED_GRAPH = None


def is_azure_openai_configured() -> bool:
    cfg = get_llm_config(mask_secrets=False)
    return cfg.get("provider") == "azure_openai" and is_llm_configured()


def _is_reasoning_model(model_name: str) -> bool:
    m = model_name.strip().lower()
    return (
        m.startswith(("gpt-5", "gpt-6", "o1", "o3", "o4"))
        or "astra" in m
        or "reasoning" in m
    )


def _create_llm() -> tuple[BaseChatModel, str, str]:
    cfg = get_llm_config(mask_secrets=False)
    provider = cfg["provider"]
    model_name = get_active_model_name(cfg)

    if provider == "openai":
        kwargs: dict[str, Any] = {
            "api_key": cfg["openaiApiKey"],
            "model": model_name,
            "timeout": 60.0,
        }
        if _is_reasoning_model(model_name):
            kwargs["use_responses_api"] = True
            kwargs["reasoning"] = {"effort": "low", "summary": "auto"}
        else:
            kwargs["temperature"] = 0.1
        llm = ChatOpenAI(**kwargs)
        return llm, provider, model_name

    if provider == "azure_openai":
        kwargs = {
            "azure_endpoint": cfg["azureEndpoint"],
            "api_key": cfg["azureApiKey"],
            "azure_deployment": cfg["azureDeployment"],
            "api_version": cfg["azureApiVersion"],
            "timeout": 60.0,
        }
        if _is_reasoning_model(model_name):
            kwargs["use_responses_api"] = True
            kwargs["reasoning"] = {"effort": "low", "summary": "auto"}
        else:
            kwargs["temperature"] = 0.1
        llm = AzureChatOpenAI(**kwargs)
        return llm, provider, model_name

    if provider == "ollama":
        llm = ChatOllama(
            base_url=cfg["ollamaBaseUrl"],
            model=model_name,
            temperature=0.1,
            num_ctx=4096,
            num_predict=1024,
            sync_client_kwargs={"timeout": 60.0},
        )
        return llm, provider, model_name

    raise RuntimeError(f"Unsupported LLM provider: {provider!r}")


class NeoAgentState(MessagesState):
    prompt_version: str | None


def _agent_node(state: NeoAgentState) -> dict[str, Any]:
    _, system_prompt = load_system_prompt(state.get("prompt_version"))
    llm, _, _ = _create_llm()
    bound_llm = llm.bind_tools(TOOLS)
    messages = [SystemMessage(content=system_prompt), *state["messages"]]
    response = bound_llm.invoke(messages)
    return {"messages": [response]}


def get_compiled_graph():
    global _COMPILED_GRAPH
    if _COMPILED_GRAPH is None:
        workflow = StateGraph(NeoAgentState)
        workflow.add_node("agent", _agent_node)
        workflow.add_node("tools", ToolNode(TOOLS))
        workflow.add_edge(START, "agent")
        workflow.add_conditional_edges("agent", tools_condition)
        workflow.add_edge("tools", "agent")
        _COMPILED_GRAPH = workflow.compile(checkpointer=_CHECKPOINTER)
    return _COMPILED_GRAPH


def invoke_neo_agent(
    message: str,
    thread_id: str = "default",
    prompt_version: str | None = None,
) -> dict[str, Any]:
    resolved_version, _ = load_system_prompt(prompt_version)
    cfg = get_llm_config(mask_secrets=False)
    provider = cfg["provider"]
    model_name = get_active_model_name(cfg)

    graph = get_compiled_graph()
    prior_snapshot = graph.get_state({"configurable": {"thread_id": thread_id}})
    prior_len = len(prior_snapshot.values.get("messages", [])) if prior_snapshot.values else 0

    result = graph.invoke(
        {
            "messages": [HumanMessage(content=message)],
            "prompt_version": resolved_version,
        },
        config={
            "configurable": {"thread_id": thread_id},
            "recursion_limit": 12,
        },
    )

    all_messages = result.get("messages", [])
    new_messages = all_messages[prior_len:]
    tools_used: list[str] = []
    tool_outputs_by_id: dict[str, str] = {}
    tool_calls_detail: list[dict[str, Any]] = []
    input_tokens = 0
    output_tokens = 0
    total_tokens = 0

    for msg in new_messages:
        if isinstance(msg, ToolMessage):
            if msg.name and msg.name not in tools_used:
                tools_used.append(msg.name)
            if getattr(msg, "tool_call_id", None):
                content_str = msg.content if isinstance(msg.content, str) else str(msg.content)
                tool_outputs_by_id[msg.tool_call_id] = content_str[:400]

    for msg in new_messages:
        if isinstance(msg, AIMessage):
            usage = getattr(msg, "usage_metadata", None) or {}
            if isinstance(usage, dict):
                input_tokens += int(usage.get("input_tokens") or 0)
                output_tokens += int(usage.get("output_tokens") or 0)
                total_tokens += int(usage.get("total_tokens") or 0)
            for tc in getattr(msg, "tool_calls", None) or []:
                tc_id = tc.get("id")
                tool_calls_detail.append(
                    {
                        "name": tc.get("name"),
                        "args": tc.get("args", {}),
                        "outputPreview": tool_outputs_by_id.get(tc_id, ""),
                    }
                )

    reply_text = ""
    for msg in reversed(new_messages):
        if isinstance(msg, AIMessage) and msg.content:
            if isinstance(msg.content, str):
                reply_text = msg.content
            elif isinstance(msg.content, list):
                reply_text = "\n".join(
                    block.get("text", "")
                    for block in msg.content
                    if isinstance(block, dict) and block.get("type") == "text"
                )
            break

    return {
        "reply": reply_text or "I was unable to generate a response from the graph.",
        "source": "neo4j",
        "engine": f"langgraph-{provider}",
        "model": model_name,
        "promptVersion": resolved_version,
        "toolsUsed": tools_used,
        "toolCalls": tool_calls_detail,
        "tokenUsage": {
            "inputTokens": input_tokens,
            "outputTokens": output_tokens,
            "totalTokens": total_tokens,
        },
    }


def _describe_tool_call(name: str, args: dict[str, Any]) -> tuple[str, str, str]:
    if name == "get_application_360":
        app_id = args.get("app_id", "unknown")
        return (
            "hop",
            f"Jumping to {app_id} neighborhood",
            f"Traversing Capabilities, Dependencies, Tech, Debt, Incidents, Cost & Team for {app_id}",
        )
    if name == "get_portfolio_modernization_matrix":
        return (
            "hop",
            "Scanning full application portfolio",
            "Aggregating Debt, EOS Tech, Incidents, Costs & Dependency degree across Neo4j",
        )
    if name == "run_read_only_cypher":
        cypher = " ".join(str(args.get("cypher", "")).split())
        preview = cypher[:110] + ("..." if len(cypher) > 110 else "")
        return ("cypher", "Querying Neo4j graph", preview)
    if name == "get_graph_schema":
        return (
            "schema",
            "Inspecting Neo4j graph schema",
            "Checking live node labels, relationships, and property keys",
        )
    if name == "list_available_skills":
        return ("skill", "Checking domain skills", "Listing available modernization playbooks")
    if name == "load_skill":
        skill = args.get("skill_name", "")
        return ("skill", f"Loading '{skill}' playbook", f"Applying structured rubric from backend/skills/{skill}.md")
    return ("hop", f"Running {name}", json.dumps(args, default=str)[:100])


def _summarize_tool_output(name: str, content: str) -> str:
    try:
        parsed = json.loads(content)
    except Exception:
        return content[:140] + ("..." if len(content) > 140 else "")

    if name == "get_application_360" and isinstance(parsed, dict):
        return (
            f"Loaded {len(parsed.get('capabilities', []))} capabilities, "
            f"{len(parsed.get('dependsOn', [])) + len(parsed.get('dependedOnBy', []))} dependency links, "
            f"{len(parsed.get('technologies', []))} technologies, "
            f"{len(parsed.get('incidents', []))} incidents"
        )
    if name == "get_portfolio_modernization_matrix" and isinstance(parsed, dict):
        return f"Evaluated {parsed.get('applicationCount', 0)} applications across Neo4j"
    if name == "run_read_only_cypher" and isinstance(parsed, dict):
        return f"Returned {parsed.get('rowCount', 0)} row(s) from Neo4j"
    if name == "get_graph_schema" and isinstance(parsed, dict):
        labels = [n.get("label") for n in parsed.get("nodes", []) if isinstance(n, dict)]
        return f"Schema has {len(labels)} node labels ({', '.join(str(l) for l in labels[:5])})"
    if name == "list_available_skills" and isinstance(parsed, list):
        return f"Found {len(parsed)} domain skill(s)"
    return "Evidence collected"


def _extract_chunk_text(content: Any) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts: list[str] = []
        for block in content:
            if isinstance(block, dict) and block.get("type") in ("text", "output_text"):
                parts.append(str(block.get("text") or ""))
            elif isinstance(block, str):
                parts.append(block)
        return "".join(parts)
    return ""


def _extract_chunk_reasoning(msg_chunk: AIMessageChunk) -> str:
    parts: list[str] = []
    if isinstance(getattr(msg_chunk, "additional_kwargs", None), dict):
        rc = msg_chunk.additional_kwargs.get("reasoning_content")
        if rc:
            parts.append(str(rc))
    if isinstance(msg_chunk.content, list):
        for block in msg_chunk.content:
            if not isinstance(block, dict):
                continue
            btype = block.get("type")
            if btype == "reasoning":
                for s in block.get("summary") or []:
                    if isinstance(s, dict) and s.get("text"):
                        parts.append(str(s["text"]))
            elif btype in ("reasoning_text", "summary_text") and block.get("text"):
                parts.append(str(block["text"]))
    return "".join(parts)


def stream_neo_agent(
    message: str,
    thread_id: str = "default",
    prompt_version: str | None = None,
) -> Iterator[dict[str, Any]]:
    resolved_version, _ = load_system_prompt(prompt_version)
    cfg = get_llm_config(mask_secrets=False)
    provider = cfg["provider"]
    model_name = get_active_model_name(cfg)

    yield {
        "type": "step",
        "kind": "thinking",
        "title": "Planning graph exploration",
        "detail": f"Using {provider} ({model_name}) with prompt {resolved_version}",
    }

    graph = get_compiled_graph()
    tools_used: list[str] = []
    tool_outputs_by_id: dict[str, str] = {}
    tool_calls_detail: list[dict[str, Any]] = []
    pending_tool_calls: list[dict[str, Any]] = []
    input_tokens = 0
    output_tokens = 0
    total_tokens = 0
    reply_text = ""
    streamed_answer_parts: list[str] = []
    in_think_block = False

    for mode, chunk in graph.stream(
        {
            "messages": [HumanMessage(content=message)],
            "prompt_version": resolved_version,
        },
        config={
            "configurable": {"thread_id": thread_id},
            "recursion_limit": 12,
        },
        stream_mode=["messages", "updates"],
    ):
        if mode == "messages":
            msg_chunk, metadata = chunk
            if not isinstance(msg_chunk, AIMessageChunk):
                continue
            if metadata.get("langgraph_node") != "agent":
                continue

            reasoning_piece = _extract_chunk_reasoning(msg_chunk)
            if reasoning_piece:
                yield {"type": "reasoning_token", "text": reasoning_piece}

            text_piece = _extract_chunk_text(msg_chunk.content)
            if text_piece:
                # Handle inline <think>...</think> blocks emitted by local reasoning models
                buf = text_piece
                while buf:
                    if in_think_block:
                        end_idx = buf.find("</think>")
                        if end_idx == -1:
                            yield {"type": "reasoning_token", "text": buf}
                            buf = ""
                        else:
                            if end_idx > 0:
                                yield {"type": "reasoning_token", "text": buf[:end_idx]}
                            in_think_block = False
                            buf = buf[end_idx + len("</think>") :]
                    else:
                        start_idx = buf.find("<think>")
                        if start_idx == -1:
                            streamed_answer_parts.append(buf)
                            yield {"type": "token", "text": buf}
                            buf = ""
                        else:
                            if start_idx > 0:
                                pre = buf[:start_idx]
                                streamed_answer_parts.append(pre)
                                yield {"type": "token", "text": pre}
                            in_think_block = True
                            buf = buf[start_idx + len("<think>") :]

        elif mode == "updates" and isinstance(chunk, dict):
            for node_name, update in chunk.items():
                msgs = update.get("messages", []) if isinstance(update, dict) else []
                if node_name == "agent":
                    for msg in msgs:
                        if not isinstance(msg, AIMessage):
                            continue
                        usage = getattr(msg, "usage_metadata", None) or {}
                        if isinstance(usage, dict):
                            input_tokens += int(usage.get("input_tokens") or 0)
                            output_tokens += int(usage.get("output_tokens") or 0)
                            total_tokens += int(usage.get("total_tokens") or 0)

                        tcs = getattr(msg, "tool_calls", None) or []
                        if tcs:
                            for tc in tcs:
                                t_name = str(tc.get("name") or "")
                                t_args = tc.get("args") or {}
                                kind, title, detail = _describe_tool_call(t_name, t_args)
                                pending_tool_calls.append(
                                    {"id": tc.get("id"), "name": t_name, "args": t_args}
                                )
                                yield {
                                    "type": "step",
                                    "kind": kind,
                                    "tool": t_name,
                                    "title": title,
                                    "detail": detail,
                                    "args": t_args,
                                }
                        elif msg.content:
                            raw_final = _extract_chunk_text(msg.content)
                            # Strip any inline <think>...</think> from final answer
                            cleaned = raw_final
                            while "<think>" in cleaned and "</think>" in cleaned:
                                s = cleaned.find("<think>")
                                e = cleaned.find("</think>", s)
                                cleaned = cleaned[:s] + cleaned[e + len("</think>") :]
                            reply_text = cleaned.strip()

                elif node_name == "tools":
                    for msg in msgs:
                        if not isinstance(msg, ToolMessage):
                            continue
                        t_name = str(msg.name or "tool")
                        if t_name not in tools_used:
                            tools_used.append(t_name)
                        content_str = (
                            msg.content if isinstance(msg.content, str) else str(msg.content)
                        )
                        if getattr(msg, "tool_call_id", None):
                            tool_outputs_by_id[msg.tool_call_id] = content_str[:400]

                        yield {
                            "type": "step",
                            "kind": "observation",
                            "tool": t_name,
                            "title": f"Observed {t_name}",
                            "detail": _summarize_tool_output(t_name, content_str),
                        }

                    yield {
                        "type": "step",
                        "kind": "thinking",
                        "title": "Synthesizing graph evidence",
                        "detail": "Evaluating cross-entity signals before next step",
                    }

    if not reply_text and streamed_answer_parts:
        reply_text = "".join(streamed_answer_parts).strip()

    for tc in pending_tool_calls:
        tool_calls_detail.append(
            {
                "name": tc["name"],
                "args": tc["args"],
                "outputPreview": tool_outputs_by_id.get(tc.get("id") or "", ""),
            }
        )

    yield {
        "type": "result",
        "reply": reply_text or "I was unable to generate a response from the graph.",
        "source": "neo4j",
        "engine": f"langgraph-{provider}",
        "model": model_name,
        "promptVersion": resolved_version,
        "toolsUsed": tools_used,
        "toolCalls": tool_calls_detail,
        "tokenUsage": {
            "inputTokens": input_tokens,
            "outputTokens": output_tokens,
            "totalTokens": total_tokens,
        },
    }
