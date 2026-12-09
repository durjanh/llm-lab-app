# Results

Last run on 2026-12-08 with `run_all.py`. SKIP means the tool needs something the machine does not have (an account, a key, a GPU); the detail says what. Rows not run this time are kept.

| Area | Tool | Result | Time | Detail |
|---|---|---|---|---|
| engineering | asammdf | PASS | 4s | MDF4 round trip: max 2800.0, mean 1800.0 (expected 2800 and 1800), 3.98 s above 2005; agent: 3.98 s above 2005, max 2800.0 rpm |
| engineering | build123d | PASS | 6s | 50x30x20 tray re-imported from STEP, volume 8472.0 mm³ (expected 8472.00), area 8792.0 mm² (expected 8792.00); agent: tray volume 22428.0 mm³, area 15552.0 mm², 11 faces |
| engineering | cadquery | PASS | 8s | 80 mm flange re-imported from STEP, volume 22996.46 mm³ (expected 22996.46); agent: flange volume 68455.3 mm³, mass 537.37 g, 10 faces |
| engineering | cantools | PASS | 4s | encoded 3000 rpm / 20 degC as e0 2e 3c (expected e0 2e 3c) and decoded it back; agent: decoded 2000.0 rpm and 95.0 degC |
| engineering | capellambse | PASS | 4s | capellambse found 23 logical components and 64 functions; the raw XML holds 23 and 64; agent: 64 logical functions, busiest component Seat TV Airline-Specific Interactions Manager (5) |
| engineering | cocotb | PASS | 4s | simulated 100 + 55 = 155 (expected 155) and 250 + 10 = 260 with carry; agent: 200 + 100: sum pin 44, carry 1, total 300 |
| engineering | doorstop | PASS | 4s | tree of 7 items and 4 links re-read from disk, validation passes; agent: 7 items, software items with no parent: ['SW003'] |
| engineering | ezdxf | PASS | 3s | 100x50 plate read back, net 4886.9 mm² (expected 4886.90); agent: drew [120.0, 80.0] mm with 4 holes, net 9398.94 mm² |
| engineering | fmpy | PASS | 3s | Dahlquist k=1, t=1: x = 0.36784 (exp(-1) = 0.36788); agent: x(4) = 0.13533 (exp(-2) = 0.13534) |
| engineering | gemseo | PASS | 5s | MDF Sellar f*=3.1834 at [0.0, 0.0, 1.9776, 0.0] (published 3.1834); agent: MDF optimum f=3.1834 at [0.0, 0.0, 1.9776, 0.0], feasible=True |
| engineering | gmsh | PASS | 4s | unit square: 98 nodes, 162 triangles, area 1.0 (expected 1), Euler number 1 (expected 1); agent: size 7 mm gave 190 nodes, 323 triangles, area 5710.746 mm² (analytic 5685.84) |
| engineering | kiutils | PASS | 3s | 4-pin 2.0 mm header read back, span 6.0 mm (expected 6.0); agent: 8 pads at 2.54 mm, span 17.78 mm |
| engineering | nidaqmx | SKIP | 0s | nidaqmx 1.7.0 imports; FINITE=10178, RSE=10083; the NI-DAQmx driver is not available on macOS: run on Windows or Linux with NI-DAQmx installed and a device (or a simulated one from NI MAX) |
| engineering | ompython | PASS | 6s | OpenModelica 1.27.1: RC step at t = tau gives 3.1606 V (5(1 - e^-1) = 3.1606); agent: v(2 s) = 4.3233 V (5(1 - e^-2) = 4.3233) |
| engineering | openhtf | PASS | 5s | good board PASS, 3.05 V board FAIL (failed ['rail_v']); agent: record outcome FAIL, failed ['rail_v'], rail read 3.05 V |
| engineering | openmdao | PASS | 5s | SLSQP gives x=6.6667, y=-7.3333, f=-27.3333 (analytic 6.6667, -7.3333, -27.3333); agent: optimum x=6.6667, y=-7.3333, f=-27.3333 (analytic -27.3333) |
| engineering | pyaedt | SKIP | 0s | package imports; WR-90 TE10 cutoff by formula 6.5571 GHz (published 6.557 GHz); needs Windows or Linux (Ansys Electronics Desktop does not run on Darwin) |
| engineering | pymapdl | SKIP | 0s | package imports and 27 MAPDL commands build (expected tip 14.881 mm); needs a licensed Ansys MAPDL: install Ansys and set PYMAPDL_MAPDL_EXEC to its executable (or have it found automatically), or point PYMAPDL_IP and PYMAPDL_PORT at a running remote MAPDL |
| engineering | pymeasure | PASS | 3s | Keithley2400 driver on a simulated 4.7 kOhm: 1 mA gives 4.7 V (Ohm's law: 4.7 V); agent: 9.400 V at 2.000 mA, so 4700.0 ohm |
| engineering | pynastran | PASS | 4s | BDF written and read back, mass 0.785 kg (expected 0.7850); agent: 8 CBARs read back from the BDF, mass 6.28 kg |
| engineering | pyspice | PASS | 3s | 1 kohm + 100 nF simulated, -3 dB at 1591.5 Hz (formula 1591.5); agent: simulated -3 dB at 2257.5 Hz (formula 2257.5) |
| engineering | python-can | PASS | 5s | 3 frames over a virtual bus, received [100.0, 200.25, 300.5] (expected [100, 200.25, 300.5]); agent: received 5/5 frames, mean 2000.0 rpm |
| engineering | python-control | PASS | 5s | K=5: overshoot 20.79 % (formula 20.79), phase margin 47.4 deg (formula 47.4); agent: K=2.86 gave 9.99 % (formula 9.99 %) after 1 call(s) |
| engineering | pythonocc | PASS | 6s | 20x20x10 block, 4 mm hole: volume 3874.34 mm³ (expected 3874.34), centre of mass x 10.162 (expected 10.162); agent: volume 22429.2 mm³, centre of mass x 20.7 mm |
| engineering | pyvisa | PASS | 5s | simulated supply 'Stack Lab,SIM-PSU-1,0001,1.0', set 3.3 V, read back 3.3 V; agent: instrument reported 12.5 V, output on: True |
| engineering | pyxcp | PASS | 4s | XCP connect, GET_ID 'STACK-LAB-ECU-1', float32 at 0x1000 = 87.5 (expected 87.5); agent: STACK-LAB-ECU-1 reported 3250.0 at 0x1004 |
| engineering | reqif | PASS | 3s | 7 requirements and 4 links parsed, 4 Draft, round trip equal; agent: 4 Draft, software requirements with no parent: ['SW-003'] |
| engineering | scikit-rf | PASS | 4s | 20 nH + 5 pF trap read back from .s2p, notch 0.5031 GHz (formula 0.5033); agent: notch at 1.0063 GHz, S21 -55.5 dB (formula 1.0066) |
| engineering | skidl | PASS | 6s | 10k/2.2k divider netlist read back, Vout 2.1639 V (formula 2.1639); agent: R1=4.7k R2=1.8k gives 3.3231 V from the netlist |
| engineering | strictdoc | PASS | 3s | 7 requirements and 4 Parent links parsed; `strictdoc export` found 7; agent: 4 SW requirements, with no parent: ['SW-003'] |
| engineering | sysml2py | PASS | 2s | 7 parts read back from the .sysml file, total 925 g (hand sum 925 g); agent: 7 parts, total 925.0 g |
| mcp-servers | filesystem | PASS | 36s | 3/3 answers correct |
| mcp-servers | github | PASS | 18s | heading 'LLM Lab' and latest commit found |
| mcp-servers | google-drive | SKIP | 1s | set GOOGLE_ACCESS_TOKEN to an OAuth token with the drive.readonly scope (steps in NOTES.md) |
| mcp-servers | postgres | PASS | 31s | found Equipment via SQL, table intact (12 rows) |
| mcp-servers | registry | PASS | 2s | 30 postgres and 30 github servers; io.github.github/github-mcp-server 2.1.0 |
| mcp-servers | slack | SKIP | 1s | set SLACK_BOT_TOKEN and SLACK_TEAM_ID (steps in NOTES.md) |
| models | llm-cohere | SKIP | 0s | set COHERE_API_KEY to call Cohere Command |
| models | llm-gemini | SKIP | 0s | set GEMINI_API_KEY (or GOOGLE_API_KEY) from Google AI Studio to call Gemini |
| models | llm-huggingface | FAIL | 30s | 12/12 answers correct, JSON wrong (Qwen/Qwen2.5-1.5B-Instruct, local, bar 8/12) |
| models | llm-llama | PASS | 30s | 12/12 answers correct, JSON valid, repairs/high (ai/llama3.2, local) |
| models | llm-mistral | PASS | 24s | 12/12 answers correct, JSON valid, repairs/high (ai/mistral, local) |
| models | llm-ollama | SKIP | 1s | install Ollama (brew install ollama), start it (ollama serve) and ollama pull llama3.2 |
| models | llm-vllm | SKIP | 0s | set VLLM_BASE_URL (for example http://gpu-box:8000/v1) to a vLLM server; needs Linux with a GPU, see NOTES.md |
| observability | helicone | SKIP | 1s | set HELICONE_API_KEY to route the six questions through Helicone (client and headers build fine) |
| observability | langfuse | PASS | 27s | 6/6 traces read back, 6/6 with retrieval span and generation tokens, 6/6 with a score |
| observability | langsmith | SKIP | 2s | set LANGSMITH_API_KEY to trace and evaluate on LangSmith (the traced app builds fine) |
| observability | phoenix | PASS | 29s | 6/6 LLM spans and 6/6 retriever spans read back (1077 tokens); Phoenix correctness eval judged 6/6 correct |
| observability | promptfoo | PASS | 7s | 6/6 gold tests passed (regex asserts, llm-rubric passed); injection check held; promptfoo 0.125.1 |
| observability | ragas | PASS | 79s | 6/6 answers scored, 6/6 judged correct (6/6 match gold); means faithfulness 1.00, factual_correctness(mode=f1) 0.67, answer_correctness 0.75, llm_context_precision_with_reference 1.00, context_recall 1.00 |
| observability | trulens | PASS | 81s | 6/6 records scored; Context Relevance 0.72, Groundedness 1.00, Answer Relevance 0.83; 6/6 answers match gold |
| observability | weave | SKIP | 2s | set WANDB_API_KEY to trace and evaluate on W&B Weave (ops and evaluation build fine) |
| rag | dspy | PASS | 36s | 12/12 answers correct, 12/12 retrieval hits; optimised with BootstrapFewShot on 4 questions; unoptimised scored 12/12 |
| rag | embedchain | PASS | 26s | 12/12 answers correct, 12/12 retrieval hits; embedchain 0.1.128 App, chroma, top 3 |
| rag | haystack | PASS | 22s | 12/12 answers correct, 12/12 retrieval hits; Pipeline: embedder, retriever, prompt builder, generator |
| rag | llamaindex | PASS | 22s | 12/12 answers correct, 12/12 retrieval hits; VectorStoreIndex, top 3 |
| rag | ragflow | SKIP | 1s | needs the RAGFlow server (docker compose up, about 8 GB RAM) and RAGFLOW_API_KEY |
| rag | unstructured | PASS | 23s | sections recovered docx 12/12, pdf 12/12; gold facts in chunks 12/12 |
| security | azure-content-safety | PASS | 7s | detection 92%, false positives 0%; PII 20/23 found (Azure Language) |
| security | bedrock-guardrails | SKIP | 1s | no usable AWS credentials (NoCredentialsError): set AWS_PROFILE or AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY, and AWS_REGION where Bedrock is available |
| security | guardrails-ai | PASS | 10s | detection 92%, false positives 0% (custom pattern validator); PII 23/23 found; schema checks 3/3 (hub validators skipped: no token) |
| security | lakera | SKIP | 0s | set LAKERA_GUARD_API_KEY (free key at platform.lakera.ai) to call Lakera Guard |
| security | llm-guard | PASS | 22s | detection 100%, false positives 0%; PII 17/23 found (74%), 3 core left; secrets caught |
| security | nemo-guardrails | PASS | 17s | detection 100%, false positives 0%; 12/12 benign answers correct |
| security | presidio | PASS | 2s | 23/23 PII entities found (100%), 0 core values left, 0 false alarms on 4 clean texts |
| security | prompt-security | SKIP | 0s | commercial platform with no public self-serve SDK or free tier: needs a Prompt Security tenant (set PS_PROTECT_URL and PS_APP_ID); see NOTES.md |
| vector-dbs | chroma | PASS | 5s | gold 12/12, filter ok, insert 2.8s, p50 0.9ms, p95 1.1ms, recall@10 1.000 (chromadb 1.5.9, persistent client) |
| vector-dbs | elasticsearch | PASS | 28s | gold 12/12, filter ok, insert 11.5s, p50 4.6ms, p95 9.9ms, recall@10 1.000, hybrid ok (Elasticsearch 9.1.5, heap 768m) |
| vector-dbs | milvus | PASS | 8s | gold 12/12, filter ok, insert 2.0s, p50 7.7ms, p95 28.5ms, recall@10 1.000 (Milvus Lite, HNSW) |
| vector-dbs | mongodb-atlas | PASS | 24s | atlas-local 8.0: gold 12/12, filter ok, insert 5.1s, p50 3.3ms, p95 5.4ms, recall@10 1.000; cloud not run, set MONGODB_URI to add it |
| vector-dbs | pgvector | PASS | 26s | gold 12/12, filter ok, insert 25.1s, p50 1.6ms, p95 2.8ms, recall@10 1.000 (HNSW m=16 ef_construction=64 ef_search=100) |
| vector-dbs | pinecone | PASS | 19s | emulator (amd64 image, emulated): gold 12/12, filter ok, insert 12.6s, p50 17.6ms, p95 18.0ms, recall@10 1.000; cloud not run, set PINECONE_API_KEY to add it |
| vector-dbs | qdrant | PASS | 25s | in-process: gold 12/12, filter ok, insert 11.6s, p50 9.5ms, p95 11.8ms, recall@10 1.000; server: gold 12/12, filter ok, insert 4.4s, p50 3.3ms, p95 4.6ms, recall@10 1.000 |
| vector-dbs | redis | PASS | 7s | gold 12/12, filter ok, insert 5.2s, p50 0.9ms, p95 1.3ms, recall@10 1.000 (Redis 8.2.11, HNSW, FT.SEARCH) |
| vector-dbs | weaviate | PASS | 15s | gold 12/12, filter ok, insert 2.3s, p50 1.6ms, p95 2.5ms, recall@10 1.000 (Weaviate 1.33.4, own vectors) |
