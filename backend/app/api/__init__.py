"""The /api routes. Each module is a thin layer over one service: parse the request, call it, shape the response."""
from fastapi import APIRouter

from . import brain, diet, hotel, scans, whiteboard, token_counter, storewatch, workflows, aftercare, agents, coding, dataagent, genie, foundryops, guardrails, imagegen, searchlab, translate, understanding, casework, decks, documents, mcp_lab, medassist, messages, reviews, sites, status, tutor

router = APIRouter(prefix="/api")
for module in (status, messages, agents, workflows, storewatch, decks, sites, tutor, documents, mcp_lab, casework, medassist, reviews, aftercare, hotel, diet, whiteboard, brain, scans, token_counter, guardrails, understanding, imagegen, searchlab, translate, foundryops, dataagent, genie, coding):
    router.include_router(module.router)
from . import deals  # noqa: E402
router.include_router(deals.router)  # closed-deal agents
router.include_router(guardrails.images)  # generated sample pictures, fetched by <img> tags without the lab header
router.include_router(understanding.media)  # sample files for <img>, <video> and <audio> tags
router.include_router(imagegen.media)  # generated images for <img> tags
router.include_router(genie.media)  # files Genie made, for <img> tags and download links
from . import local_embeddings  # noqa: E402  (its own line, so it does not collide with edits to the list above)
router.include_router(local_embeddings.router)  # embeddings from the open model on this machine
router.include_router(coding.downloads)  # what the coding agent made, for download links
router.include_router(aftercare.phone_events)  # a real call's events, from Communication Services
router.include_router(medassist.phone_events)  # the practice line: incoming calls and their events

from . import observability  # noqa: E402  (monitoring: the model calls made, summed up and as traces)

router.include_router(observability.router)

from . import code_graph  # noqa: E402  (the code knowledge graph)

router.include_router(code_graph.router)

from . import video_translate  # noqa: E402  (video translation: subtitles and speech in another language)

router.include_router(video_translate.router)
router.include_router(video_translate.media)  # the uploaded video and its spoken translation, for <video> and <audio>

from . import tabular  # noqa: E402  (tabular foundation models: TabPFN against gradient boosting)

router.include_router(tabular.router)

from . import vectordb  # noqa: E402  (PostgreSQL with pgvector, searched by meaning, by words and both)

router.include_router(vectordb.router)

from . import semantic_cache  # noqa: E402  (a semantic cache in front of a model, on pgvector)

router.include_router(semantic_cache.router)

from . import planning_patterns  # noqa: E402  (ReAct, plan-and-execute and reflexion, side by side)

router.include_router(planning_patterns.router)
from . import cognitive_core  # noqa: E402  (a small model with tools against a big one without)
router.include_router(cognitive_core.router)
from . import cowork  # noqa: E402  (an agent on a folder on this machine, changes reviewed)
router.include_router(cowork.router)

from . import graphrag  # noqa: E402  (GraphRAG: a knowledge graph from a collection, local and global search)

router.include_router(graphrag.router)

from . import pentest  # noqa: E402  (authorised, non-destructive web assessment of a host the operator owns)
from . import sovereign_ai  # noqa: E402  (one task on several models, each beside where it was processed)
from . import honeytokens  # noqa: E402  (canary records, found wherever they surface)
from . import abstention  # noqa: E402  (when a model should say it does not know)
from . import eval_harness  # noqa: E402  (datasets graded on several variants, runs compared for regressions)
from . import buddy  # noqa: E402  (a work buddy you talk to: a team of Microsoft Foundry agents)
from . import red_team  # noqa: E402  (adversarial testing: an automated red team against an invented agent)

router.include_router(pentest.router)
router.include_router(sovereign_ai.router)
router.include_router(honeytokens.router)
router.include_router(abstention.router)
router.include_router(eval_harness.router)
router.include_router(buddy.router)
router.include_router(red_team.router)

from . import lora  # noqa: E402  (fine-tuning with LoRA on this machine, before and after)
from . import quant_bench  # noqa: E402  (4-bit formats and call shapes, measured on this machine)
from . import kernels  # noqa: E402  (GPU kernels written, checked and timed on this machine)
from . import software_eras  # noqa: E402  (Software 3.0: a prompt as the program, and the map's names)
from . import telemetry  # noqa: E402  (OpenTelemetry tables to query with KQL, and an answer API to trace)
from . import history_compression  # noqa: E402  (nine ways to shrink a conversation, and the caches beneath)
from . import helpdesk  # noqa: E402  (the IT helpdesk's call centre view)
from . import image_to_3d  # noqa: E402  (one photo to a 3D object made of Gaussian splats, with Idol)
from . import agent_memory  # noqa: E402  (an assistant that remembers people, with every memory rule shown)
from . import memory_stores  # noqa: E402  (versioned folders of lessons a coding agent reads and writes)

router.include_router(lora.router)
router.include_router(quant_bench.router)
router.include_router(kernels.router)
router.include_router(software_eras.router)
router.include_router(telemetry.router)
router.include_router(history_compression.router)
router.include_router(helpdesk.router)
router.include_router(image_to_3d.router)
router.include_router(agent_memory.router)
router.include_router(memory_stores.router)

from . import songbird  # noqa: E402  (a two-voice syrinx synth; a model composes, code checks)

router.include_router(songbird.router)

from . import fitness  # noqa: E402  (a fitness coach: pose checks in the browser, a model for the spoken reply)

router.include_router(fitness.router)

router.include_router(storewatch.media)  # evidence clips for <video> tags, which cannot send the lab header

from . import tutor_people  # noqa: E402  (the tutor's people: faces and voices, including their own)

router.include_router(tutor_people.router)
router.include_router(tutor_people.media)  # uploaded avatars, for TalkingHead's loader

from . import delivery  # noqa: E402  (Delivery and governance)

router.include_router(delivery.router)

from . import at_work  # noqa: E402  (Claude at Work)

router.include_router(at_work.router)

from . import review_passes  # noqa: E402  (Code Review Passes)

router.include_router(review_passes.router)

from . import agent_frameworks  # noqa: E402  (Agent framework examples and the designer)

router.include_router(agent_frameworks.router)

from . import research_team  # noqa: E402  (Research Team)

router.include_router(research_team.router)

from . import support_desk  # noqa: E402  (Support Desk Agent)

router.include_router(support_desk.router)

from . import extraction  # noqa: E402  (Structured Extraction)

router.include_router(extraction.router)

from . import model_failover  # noqa: E402  (Model Failover)

router.include_router(model_failover.router)

from . import voice_agent  # noqa: E402  (Voice Agent)

router.include_router(voice_agent.router)

from . import teammate  # noqa: E402  (Digital Teammate)

router.include_router(teammate.router)

from . import assistant  # noqa: E402  (the assistant: plans, works in the sandbox, makes files)

router.include_router(assistant.router)
router.include_router(assistant.media)  # made files and their previews, for <img>, <iframe> and download links

from . import software_factory  # noqa: E402  (agents deliver tickets; people approve by risk tier)

router.include_router(software_factory.router)

from . import control_layer  # noqa: E402  (usage, cost and access: policies, virtual keys and figures)

router.include_router(control_layer.router)

from . import shop  # noqa: E402  (the shopping assistant: an invented shop, per-shopper row-level security)

router.include_router(shop.router)
