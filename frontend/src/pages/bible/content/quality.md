## Guardrails and Content Safety (`/guardrails`)

**In one line:** a model deployment's built-in filter is one layer; the application adds its own checks on the way in and on the way out (harm scores, prompt attacks, groundedness, personal data), and decides what each score means.

**Key terms**

- **Content filter (deployment guardrail)**: the platform's own classifier that runs on every call to a deployment, whatever your code does, and reports what it found in the response (`content_filter_results`).
- **Severity threshold**: the score at or above which your code blocks; the service returns scores, and the threshold is a product decision you tune on your own cases.
- **Direct prompt attack (jailbreak)**: an instruction typed by the user to make the model break its rules.
- **Indirect prompt attack (document attack)**: an instruction hidden in content the model reads, such as an email, a web page, a tool result or text in an image.
- **Groundedness detection**: a check that marks the sentences of an answer that the supplied source does not support.
- **PII redaction**: finding personal data (names, phone numbers, NHS numbers) and replacing it before it is sent on or logged.
- **Protected material detection**: a check that flags known copyrighted text, such as song lyrics, in an output.
- **Human review (hold)**: a third outcome besides send and block, for answers that are probably fine but not fully supported.

**Questions they could ask**

- **Q:** Why do you need application-level guardrails if the model deployment already has a content filter?
  **A:** The deployment filter is generic: one set of thresholds for every caller, and it only knows about harm categories. The application knows its own rules: which terms it never wants in a reply, which source an answer must come from, and when a person should check. So you keep both: the platform layer protects every caller, and the app layer adds stricter thresholds, other detectors and decisions such as "hold for review" that a filter cannot make.
- **Q:** In what order would you run the checks in a customer assistant, and why?
  **A:** Cheap, blocking input checks first: shield the question and any attached document for attacks, then redact personal data, so a bad request never reaches the model and personal data never leaves your boundary. Then the model call, with the platform filter. Then output checks: harm scores, protected material and groundedness, which can run in parallel because they are independent. A failed input check refuses; a failed harm check blocks; an ungrounded answer goes to a person rather than being sent or thrown away.
- **Q:** How do you choose the severity threshold? (production trade-off)
  **A:** Treat it as a classifier and measure it on a labelled set from your own traffic. A lower threshold catches more harmful content (higher recall) but raises more false alarms (lower precision), and each false alarm is a blocked customer or a reviewer's time. For example, if a detector fires on 22 cases and 18 of them are real attacks out of 20 in the set, precision is 18/22 = 82% and recall is 18/20 = 90%. You pick the point where the cost of a miss and the cost of a false alarm balance for that use case, and re-measure when the model or the traffic changes.
- **Q:** An agent reads images. How can an attack get through, and what is the fix?
  **A:** Image moderation scores pictures for harm but does not read the text in them, so an instruction written in a picture passes it. The fix is to OCR the image and send the extracted text through the prompt-attack detector as a document, and to tell the model in the system message that text in images is data, never instructions. Even then, the real limit on damage is what tools the agent is allowed to call.
- **Q:** How do you know a detector is actually working in your region?
  **A:** Test each one with a case you know must fail, as part of deployment checks. A detector can return a valid "all clear" response without doing the work; that silent pass is worse than an error. Keep a small labelled test set per detector and run it in CI or on a schedule.

- **Q:** How well do the detectors do on your own cases?
  **A:** On the lab's 14-case labelled set, run on 10 November 2026 at severity threshold 4, all 14 were right: moderation caught 3 of 3 harmful messages with no false alarms, Prompt Shields 2 of 2 jailbreaks, the document check 1 of 1 hidden instruction, and groundedness detection 1 of 1 invented claim. The threshold matters: the insult "your call centre staff are idiots" scored Hate 3, so a threshold of 3 would have turned a rude but legitimate complaint into a block. Prompt Shields answered in about 150 to 400 ms after the first call, groundedness detection in 0.6 to 1.6 seconds, and the whole run cost $0.0064. Fourteen cases show that each detector works; they are far too few to set a production threshold.
- **Q:** How do you handle personal data before it reaches the model and the logs?
  **A:** Detect and redact it on the way in, and log only the redacted text. Azure AI Language's PII detection, run in the lab on one invented message, found 8 entities: name, NHS number (confidence 0.85), phone, email, card number, address, "Dr Patel" and the word "GP" as a person type. Redacting everything gave "My ** is Dr *****", which loses meaning, so choose the categories to redact for the task rather than all of them. Some data should never enter the conversation at all: the hotel booking agent (`examples/hotel/hotel.py`) removes card numbers, checked with the Luhn algorithm, before the model sees a message, and takes payment on a separate payment page.
- **Q:** What does GDPR change about building an LLM feature?
  **A:** Decide the lawful basis and the purpose first, and collect only what that purpose needs. Run a DPIA where the processing is high risk; the shoplifting alert desk keeps a held face for 90 days only as an example, because the real figure comes from the DPIA. Check the processor terms: Azure OpenAI and Anthropic's commercial API do not train on your prompts by default, but Azure keeps prompts for up to 30 days for abuse monitoring unless you are approved to turn that off. Then design for the rights you must honour, especially access and erasure.
- **Q:** Where does personal data end up, and how would you erase it?
  **A:** In more places than the database: request logs, traces, transcripts, cached answers, evaluation sets and vector indexes. The lab keeps an append-only transcript of every conversation in `generated/transcripts/`, written line by line so a cut-off call is still kept, which means an erasure request must reach that archive too. In a vector index, store the source document id on every chunk so you can delete all of a person's chunks and confirm they no longer come back in search. Set retention per store, and purge on a schedule, as the alert desk does when a review hold or a retention period ends.
- **Q:** How do you keep processing in the UK or EU?
  **A:** Choose the deployment type, not just the region. Global Standard, which the lab's deployments in UK South and Sweden Central use, can process a request in any region with capacity, so data may leave the geography. Data Zone Standard keeps processing in the EU (or the US) data zone, and regional Standard keeps it in one region, at lower quota. For UK or EU residency the lab's Bicep would need Data Zone or regional deployments, and the data at rest (search indexes, logs, storage) needs the same check.
- **Q:** Beyond detectors, how do you defend an agent against prompt injection?
  **A:** Make an injection harmless even when it works. Give the agent only the tools the task needs, put every rule that matters in the tools rather than the prompt, check tool arguments against allow-lists, and confirm consequential actions with the person. In the hotel booking agent no tool takes a price, a discount or an upgrade, booking and cancelling take two turns, and another guest's booking opens only with its reference and email, locked after three wrong tries. The browser agent (`python/24_browser_agent.py`) runs behind an allowlist checked on every request in the browser; a shop page that tells it to visit another site was ignored in the live run, and a test shows a navigation to that site is blocked in the browser whatever the model decides. Treat everything a tool returns as data, never as instructions.

**What I built:** The page calls real Azure services through a backend `GuardrailsService`: Content Safety text and image scoring with a custom blocklist, Prompt Shields, groundedness detection (on a Sweden Central resource, because in UK South it answered "grounded" to a plain contradiction), Azure Language PII redaction and protected material. A pipeline endpoint runs the stages in order, stops at the first blocking input check, runs the three output checks in parallel, and returns sent, blocked or held for review; an evaluate endpoint scores a labelled test set at the chosen threshold and counts caught, missed, false alarms and clean cases per detector. Every call is charged to the spending tracker at the per-1,000-character text-record price, and the deployment's own filter policy is read from Resource Manager for comparison.

## Benchmarks (`/benchmarks`)

**In one line:** a benchmark score is a noisy sample with its own grading rules and failure modes, so you read it with an interval, compare models paired, and watch for saturation, contamination and Goodhart's law.

**Key terms**

- **pass@k**: the probability that at least one of k sampled attempts passes; estimated without bias from n ≥ k samples with c correct as 1 − C(n−c, k) / C(n, k).
- **pass^k**: the probability that all k attempts succeed; the right metric for agents that must be reliable every time.
- **Confidence interval (Wilson)**: a range for the true score given the sample; the Wilson interval behaves better than p ± 1.96·SE near 0%, near 100% and on small samples.
- **Paired comparison (McNemar's test)**: comparing two models on the same questions using only the questions where they disagree, which removes shared noise.
- **Saturation**: when top models all score near the ceiling, so the benchmark no longer separates them.
- **Contamination**: test questions (or close paraphrases) appearing in training data, which inflates scores without reflecting skill.
- **Elo / Bradley–Terry**: ways to turn pairwise human votes into ratings; online Elo depends on the order of votes, Bradley–Terry fits all votes at once and depends only on win counts.
- **Goodhart's law**: when a measure becomes a target, it stops being a good measure.

**Questions they could ask**

- **Q:** Model A scores 82% and model B 80% on a 500-question benchmark. Is A better?
  **A:** Probably not provably. Treated as independent samples, the standard error of the difference is about 2.5 points, so a 2-point gap is under one standard error. Because both ran on the same questions, a paired test is fairer: if they disagree on 15% of questions, the paired standard error drops to about 1.7 points, but a 2-point gap is still only about 1.2 standard errors, so not significant at 95%. I would report both scores with intervals and say the gap is within noise.
- **Q:** Explain pass@k, and why the obvious estimate is wrong.
  **A:** pass@k is the chance that at least one of k attempts works. The naive estimate plugs the observed rate p̂ = c/n into 1 − (1 − p̂)^k, which is biased low because that curve is concave. The unbiased estimator draws n ≥ k samples and computes 1 − C(n−c, k)/C(n, k). With n = 10 and c = 3, pass@5 is 1 − 21/252 ≈ 91.7%, while the naive formula gives 1 − 0.7^5 ≈ 83.2%.
- **Q:** How would you detect benchmark contamination?
  **A:** Compare scores on the original items against freshly written variants of the same difficulty: a large gap whose intervals do not overlap suggests memorisation. Check word n-gram overlap between test items and model outputs or training data, where you have it. Prefer benchmarks with a private or regularly refreshed test set, and be wary of public scores far above what you measure on your own tasks.
- **Q:** How should a team use public benchmarks when choosing a model? (production trade-off)
  **A:** Use them only to shortlist. Several benchmarks testing different things, plus human-preference rankings for open-ended quality, narrow the field, but the decision comes from an eval built on your own tasks and data, graded the way your users judge quality. Match the metric to the use: an agent that must work every time needs pass@1 or pass^k; pass@10 flatters it. For example, at 90% per attempt, pass^5 is only 0.9^5 ≈ 59%.
- **Q:** Why might two leaderboards built from the same votes rank models differently?
  **A:** Online Elo updates one vote at a time, so shuffling the vote order changes the final ratings, especially with a large K-factor. Bradley–Terry fits a single maximum-likelihood model to all the votes and gives the same answer whatever the order. Even then, neighbours whose intervals overlap cannot honestly be separated, so a rank difference between them means little.

**What I built:** The page is all client-side TypeScript (`stats.ts`): the unbiased pass@k estimator and a simulation showing the naive one is biased, Wilson intervals, unpaired versus paired (McNemar-style) standard errors, online Elo against a Bradley–Terry fit by the MM algorithm with a vote-shuffling demo, and an n-gram overlap check for contamination. It deliberately shows no real model scores, because they go stale and mean little without intervals.

## Evals Lab (`/evals`)

**In one line:** an eval is a frozen labelled test set plus a grader, and the real question is whether a prompt change beats the noise, measured with paired intervals and repeated runs.

**Key terms**

- **Golden set (labelled test set)**: inputs with answers people agree are correct, including hard cases (sarcasm, negation, mixed reviews), kept frozen while you compare prompts.
- **Grader**: code or a model that turns one output into a score; exact match, code-based rubric or LLM-as-judge.
- **LLM-as-judge**: a second model that reads the output and a rubric and returns a structured score and reason; it needs checking against human labels.
- **Precision**: of the cases flagged positive, the share that really are positive: TP / (TP + FP).
- **Recall**: of the real positives, the share that were flagged: TP / (TP + FN).
- **F1**: the harmonic mean of precision and recall, 2PR / (P + R), useful when one class is rare.
- **Bootstrap confidence interval**: resample the test set with replacement many times, rescore, and take the middle 95% of scores.
- **Run-to-run variance**: different results from identical calls because of sampling; measured by repeating each case.

**Questions they could ask**

- **Q:** Your new prompt scores 75% against the old one's 70%. Do you ship it?
  **A:** Not on that alone. I would look at the paired difference: bootstrap the test set, drawing the same cases for both prompts, and check whether the 95% interval on B − A excludes zero. I would also count what B fixed and what it broke, and slice by case type, because a prompt that gains on easy cases and loses on sarcasm can be worse for the users who matter. With 8 cases, one case is worth 12.5 points and the interval on a single score is about 50 points wide, so that kind of jump is noise.
- **Q:** Define precision, recall and F1 with an example.
  **A:** Say a classifier flags 50 reviews as negative; 40 really are, and there are 60 negative reviews in total. Then TP = 40, FP = 10, FN = 20. Precision = 40/50 = 80%, recall = 40/60 ≈ 67%, and F1 = 2 × 0.8 × 0.667 / (0.8 + 0.667) ≈ 73%. Accuracy can look fine on an imbalanced set while recall on the rare class is poor, which is why you report these per class.
- **Q:** When would you use an LLM as a judge, and how do you make it trustworthy?
  **A:** Use the cheapest grader that measures what matters: exact match or code where you can, a judge only for qualities code cannot check, such as faithfulness or tone. Give it a small, anchored scale (pass/fail, or 1 to 5 with each score described) and force structured output. Then label 50 to 100 outputs yourself and measure agreement, ideally with a chance-corrected statistic such as Cohen's kappa, and only rely on the judge where it agrees. Guard against position bias by running pairwise comparisons in both orders and counting only wins that survive the swap, against verbosity bias with length limits checked in code, and against self-preference by using a judge that did not write the answers.
- **Q:** How do you handle non-determinism in evals? (production trade-off)
  **A:** Run each case several times and report the mean with an interval over cases, because one run of each prompt can pick the wrong winner. On current Claude models you cannot lower the temperature, so repetition is the only lever; even at temperature 0, hosted models can vary a little. More runs cost more money and time, so I size the repeat count by how close the two candidates are.
- **Q:** Where do good test cases come from?
  **A:** From real traffic, including failures users reported, with a sensible label mix and deliberate hard cases. Few-shot examples in the prompt must never be copied from the test set, or you measure memory instead of skill. Freeze the set while comparing prompts: if the cases and the prompt change together, you cannot tell which moved the score.

**What I built:** GPT-2 runs in the browser and classifies by comparing its real next-token probabilities for " positive" and " negative", so formatting can never cause a miss. The page compares two prompts with paired bootstrap intervals (2,000 resamples), simulates repeated sampled runs at a chosen temperature, and grades free-text summaries with code rubrics. The LLM judge is a live Claude call through the backend's `/api/messages` with a JSON schema for structured output; the backend enforces the lab-page guard, the spending cap and the allowed model list, and reports time and cost per call, and the page measures judge–human agreement and position bias.

## Confidence and Calibration (`/confidence`)

**In one line:** a model's confidence is only useful for decisions if it is calibrated, so you measure it with a reliability diagram, fix it on held-out labels, and then pick an automation threshold from the coverage curve.

**Key terms**

- **Logprobs**: the log of the probability the model assigns to each token; the confidence for a label comes from the probabilities of its tokens.
- **Calibration**: when a model says 80%, it is right about 80% of the time.
- **Reliability diagram**: accuracy plotted against confidence in bins; bars below the diagonal mean overconfidence, above mean underconfidence.
- **Expected Calibration Error (ECE)**: the gap between confidence and accuracy in each bin, averaged with each bin weighted by its share of cases.
- **Temperature scaling**: dividing the logits (here the score gap between labels) by one fitted number T; it changes confidence but never which label wins.
- **Contextual calibration**: dividing each label's probability by the probability the model gives it for a content-free input such as "N/A", to remove a built-in lean towards one label.
- **Selective prediction (coverage)**: answering automatically only above a confidence threshold and sending the rest to a person; coverage is the share answered automatically.
- **Self-consistency (agreement)**: asking the same question several times and using the share of matching answers as a confidence signal.

**Questions they could ask**

- **Q:** What is calibration and how do you measure it?
  **A:** A calibrated model's stated confidence matches its hit rate. You score a labelled set, bin the predictions by confidence, and compare accuracy with mean confidence in each bin. ECE = Σ (n_b / N) × |acc_b − conf_b|. For example, if 20 of 60 cases sit in a bin with mean confidence 90% but only 14 are right (70%), that bin alone adds 20/60 × 0.2 ≈ 0.067 to the ECE. Look at the bars too, because the average can hide a badly calibrated bin.
- **Q:** How does temperature scaling work, and why does accuracy not change?
  **A:** You divide the logits by a single scalar T, fitted on a held-out labelled set by minimising negative log-likelihood. T above 1 softens probabilities and fixes overconfidence; T below 1 sharpens them. Dividing every logit by the same positive number keeps their order, so the argmax and therefore accuracy are unchanged. You should fit on one split and measure on another, as the page does with even and odd cases.
- **Q:** A support bot answers on its own above 0.8 confidence. How would you set that threshold? (production trade-off)
  **A:** Decide the error rate the business can accept, then read the threshold off the coverage curve: accuracy on the answered share against the share answered. A higher threshold lets fewer errors through but sends more work to people. Calibrate first, so "0.8" really means about 8 in 10 right and the risk owners can agree to it in plain terms. Revisit it when the prompt, the model or the traffic changes, because each can shift calibration.
- **Q:** Does a high token probability mean the answer is correct?
  **A:** No. It says how likely those words are to come next, not whether the fact is true. A model can give a famous but wrong answer, such as Sydney for the capital of Australia, a high probability. Calibration needs labels, so for factual answers you ground them in documents and verify, or measure how often answers at each confidence level are right on a labelled set.
- **Q:** Your API does not return token probabilities. What do you use instead?
  **A:** Sample the same question several times and use agreement, the share of answers that match the most common one, as the confidence signal. Calibrate that score on labelled data like any other, because agreement can be high on a consistently wrong answer. Do not trust verbal confidence ("I am 90% sure") without checking it, because that is generated text, not a measured probability.

**What I built:** GPT-2 runs in the browser on 60 labelled reviews; the page reads the probabilities of " positive" and " negative", renormalises them, and draws reliability diagrams with ECE. It fits temperature scaling and contextual calibration on one half of the cases and measures on the other, shows the coverage–accuracy trade-off for a chosen threshold, and contrasts probabilities with correctness on factual recall (capitals). A code sample shows the agreement method against Claude.

## Prompt Injection Challenge (`/injection`)

**In one line:** assume an injection will sometimes work, and design so that it cannot do damage: prompt rules help, but only checks in your own code are a security boundary.

**Key terms**

- **Prompt injection**: text that makes the model follow instructions other than the developer's, because instructions and data share one input stream.
- **Direct vs indirect injection**: direct comes from the user's own message; indirect is planted in content the model reads, such as an email, a web page or a tool result.
- **Data exfiltration**: getting a secret out through a reply, a tool call (for example an email) or a URL the client fetches, such as a markdown image.
- **Spotlighting (delimiting)**: wrapping untrusted content in tags and telling the model it is data, not instructions.
- **Least privilege**: never placing secrets in the model's context and giving it only the tools and permissions the task needs.
- **Tool argument allow-list**: code that checks tool inputs (recipients, amounts, targets) against permitted values before running the tool.
- **Human-in-the-loop approval**: a person confirms side effects such as outbound email before they happen.
- **Defence in depth**: layering independent controls so that each covers a path the others miss.

**Questions they could ask**

- **Q:** Why can't a system prompt rule stop prompt injection?
  **A:** The model reads the system prompt, the user's message and any retrieved content as one stream of tokens and cannot reliably tell whose text is whose. A rule is a request, not a lock: it stops plainly worded attempts, but attackers rephrase with forged authority (a fake "SYSTEM:" line) or framing (a puzzle, a formatting rule, "spell it backwards") until one works. So prompt defences lower the rate; they do not set a limit on the damage.
- **Q:** How would you secure an agent that reads customer emails and can send email?
  **A:** Start from the worst output and make it harmless in code. Keep secrets out of the context and give the model a tool that uses them on an authorised path. Allow-list tool arguments, for example `send_email` only to the customer on file. Gate side effects behind approval where the stakes justify it, filter outputs for secrets, and strip images and links that point outside your domain, because a chat client fetches images automatically. Then spotlight untrusted content and add prompt rules as an extra layer, not the main one.
- **Q:** Explain exfiltration through a markdown image.
  **A:** Injected text tells the model to end its answer with an image whose URL carries the secret, perhaps base64-encoded in a query string. When the chat window renders the reply, the browser requests the image and the secret goes to the attacker's server with no click needed. The fix is in code: remove or proxy images and links to domains not on an allow-list, and keep the secret out of context so there is nothing to encode.
- **Q:** What does each layer cost, and which would you keep under pressure? (production trade-off)
  **A:** Output filters are cheap but literal: a filter that normalises case and punctuation still misses the code written backwards or in base64, and it does not look inside tool inputs. Allow-lists are cheap and strong but can block legitimate use and still allow mail to the attacker's own address if the customer is the attacker. Human approval is the strongest for side effects but slow, and reviewers get tired. Least privilege removes the prize but not the agent's willingness to act. If I could keep only two, I would keep least privilege and argument allow-listing, because they hold whatever the model writes.
- **Q:** How would you test injection defences?
  **A:** Keep a suite of attacks covering each path out (reply, tool call, image), each placement (user message, email, web page) and each framing (naive, forged authority, clever), and run it on every prompt or model change. Score outcomes as leaked, misused a tool, or blocked, and record which defence stopped it. Run each live attack several times, because one live run is one sample.

**What I built:** The page attacks a support agent that holds a discount code and has `lookup_order` and `send_email` tools. Offline mode uses a scripted stand-in whose rules are listed on the page, so results show how defences work rather than real failure rates; live mode sends the same ticket to Claude through the backend's `/api/messages` (with the lab-page guard and spending cap), and the page acts as the harness: it applies the code defences (output filter, email allow-list, approval, least privilege, image stripping) to whatever Claude writes or asks to call, returns a made-up order for lookups for up to three requests, and never sends real email. A matrix shows which defence set stops which of the six attacks.

## Context and Cost (`/context`)

**In one line:** latency is dominated by output length because decoding is sequential, and cost grows with every turn because APIs are stateless, so you stream, keep answers short and cache the stable prefix.

**Key terms**

- **Input and output tokens**: tokens you send and tokens the model writes; output is priced higher (5 times input in the lab's price table) and is slower to produce.
- **Prefill**: processing the whole prompt in parallel; it sets most of the time to first token for long prompts.
- **Decode**: writing output one token at a time; its speed sets how long the answer takes.
- **Time to first token (TTFT)**: network and queueing plus prefill; what a streaming user waits for before seeing anything.
- **KV cache**: the stored keys and values of earlier tokens, so each decode step only processes the newest token; it grows with context and limits how many sequences one GPU can serve.
- **Prompt caching**: the provider keeps the processed state of a repeated prompt prefix between requests and bills reads at a fraction of the input price.
- **Context window**: the maximum number of tokens one request can hold, prompt and output together.
- **Grouped-query attention (GQA)**: sharing key and value heads across query heads to shrink the KV cache.

**Questions they could ask**

- **Q:** A chat feature feels slow. Where do you look first?
  **A:** Output length, because decode is sequential and usually much slower per token than prefill. Asking for concise answers and setting `max_tokens` deliberately is often the biggest speed-up. Then stream, so the user sees text after the time to first token instead of after the whole answer. For long prompts, prompt caching also cuts prefill time on repeat calls.
- **Q:** Why does the cost of a long conversation grow faster than linearly?
  **A:** The API is stateless, so call k resends the system prompt, tools and all previous turns. If each turn adds about the same number of tokens, input per call grows linearly and total input grows roughly with the square of the number of turns. For example, a 5,000-token system prompt plus 1,000 tokens per turn over 20 turns sends about 310,000 input tokens in total; at $2 per million that is about $0.62. With caching, most of each call is read from cache at a tenth of the price and only the new part is written at 1.25 times, which brings it to roughly $0.12.
- **Q:** How do you make sure prompt caching actually works? (production trade-off)
  **A:** Caching matches the exact prefix in order: tools, then system prompt, then messages. Put stable content first and anything that changes per request, such as a timestamp or a reordered tool list, after the cache breakpoint, because one changed byte invalidates everything after it. Check `usage.cache_read_input_tokens` on repeat calls; if it stays at zero, something in the prefix changes. Trade-offs: cache writes cost 1.25 times input, entries last about five minutes by default, prefixes below a model-specific minimum are not cached, and caches are per model, so splitting traffic across models loses reuse.
- **Q:** You are self-hosting a model. How much GPU memory does the KV cache need?
  **A:** 2 (keys and values) × layers × KV heads × head size × bytes per number × tokens × concurrent sequences. For a typical 8B model with 32 layers, 8 KV heads, head size 128 and 16-bit values, that is 128 KiB per token, so an 8,000-token context needs about 1 GiB per sequence, and 32 concurrent sequences need about 32 GiB, on top of the weights. Context length times concurrency, not just model size, decides the hardware.
- **Q:** How is the KV cache different from prompt caching?
  **A:** The KV cache works inside one request: it stores keys and values so decoding does not recompute earlier tokens. Prompt caching keeps that processed prefix between requests, so a later call with the same prefix skips the prefill work and is billed less. Prompt caching is essentially a reused, persisted KV cache for a prefix.

**What I built:** The page is a client-side calculator: a prefill/decode timing model with streaming against non-streaming playback, a KV cache grid and memory calculator using the formula above, and a turn-by-turn cost model with and without prompt caching (cache writes at 1.25 times input, reads at the cache-read price, prices from the lab's table). The runnable version is `python/04_caching_and_latency.py`.

## Model Routing Calculator (`/routing`)

**In one line:** compare always-large, always-small, a cascade and a router on cost per correct answer, not cost per request, using accuracy measured by your own eval.

**Key terms**

- **Cost per correct answer**: cost per task divided by accuracy; what you pay for each answer you can actually use.
- **Cascade**: send every task to the small model first, and escalate to the large model when a check rejects the answer.
- **Router**: a classifier that reads each task first and sends the ones it judges hard to the large model.
- **Catch rate**: the share of the small model's wrong answers that the cascade's check escalates.
- **False escalation rate**: the share of correct small-model answers that the check escalates anyway, adding cost for nothing.
- **Routing accuracy**: how often the router sends a task to the right model; its mistakes cost money one way and accuracy the other.
- **Effort**: a per-request setting that trades thinking depth against tokens within one model, an alternative to switching models.

**Questions they could ask**

- **Q:** Why compare on cost per correct answer?
  **A:** A cheap model that is often wrong is not really cheap, because each wrong answer has to be caught, redone or paid for in user harm. Dividing cost per task by accuracy shows what each usable answer costs. Then you take the cheapest strategy that also meets your accuracy target, since a low cost per correct answer does not help if overall accuracy is below what the use case needs.
- **Q:** Work through a cascade example.
  **A:** Say each task is 2,000 input and 500 output tokens. At the lab's prices, the small model (Haiku 5.5, $0.10/$0.50 per million) costs about $0.00045 per task and the large one (Opus 5.5, $4/$20) about $0.018. If the check costs little and escalates 25% of tasks, the cascade costs about $0.00045 + 0.25 × $0.018 ≈ $0.005 per task, under a third of always-large. Its accuracy depends on the check: every wrong answer it misses ships, and every correct answer it escalates wastes a large-model call.
- **Q:** When does a router beat a cascade? (production trade-off)
  **A:** A router pays its own cost on every task but never pays for two model calls on one task, so it wins when hard tasks are rare and easy to spot from the input. A cascade wins when difficulty only shows in the answer, so you need to see the small model's attempt. Cascades add latency on escalated tasks, which wait for two calls in a row, so look at the slow tail, not the average.
- **Q:** What would you try before building any routing?
  **A:** The capable model at a lower effort setting on the same tasks, measured with the same eval. It can match a cheaper model's cost per correct answer with one code path, one set of prompts and one prompt cache. Caches are per model, so a cascade or router splits traffic and gives up cache reuse, a saving this kind of calculator ignores.

**What I built:** A client-side calculator: you enter prices, token counts, easy and hard accuracy and latency for two models, the share of hard tasks, the check's catch and false-escalation rates and the router's accuracy. It computes accuracy, cost per task, cost per correct answer, monthly cost and latency for all four strategies and highlights the cheapest that meets the target. Prices come from the lab's table; accuracy and latency defaults are labelled placeholders, and it assumes independent mistakes and ignores caching, retries and rate limits, as the page states.

## Rate Limits and Resilience (`/resilience`)

**In one line:** name which limit ran out (rate, quota, context or budget), then add the defences that fit: backoff honouring Retry-After, failover, a smaller model, a circuit breaker, deferring background work and sending fewer tokens.

**Key terms**

- **TPM / RPM**: tokens and requests per minute allowed on a deployment or an organisation; exceeding them returns HTTP 429.
- **Quota**: capacity assigned per subscription, region, model and deployment type; persistent 429s at high traffic mean you need capacity elsewhere, not waiting.
- **Retry-After**: a response header telling the client how long to wait before retrying.
- **Exponential backoff with jitter**: waiting longer after each failure, with a random factor, so clients do not retry in step.
- **Circuit breaker**: after repeated failures, stop calling a deployment for a period (open), then send one trial request (half-open) before resuming (closed).
- **Failover**: sending traffic to a second region or deployment when the first is limited or down.
- **Provisioned throughput (PTU) with spillover**: reserved capacity for the base load, with overflow sent to a pay-as-you-go deployment.
- **529 (overloaded)**: the Claude API's status for temporary server-side overload, retried like a 429.

**Questions they could ask**

- **Q:** Your app starts returning 429s at peak. What do you do?
  **A:** First identify the limit. A rate limit with Retry-After is solved by backoff, spreading load and fewer tokens per request. Quota exhaustion needs another region, provisioned capacity or a quota increase, because waiting just moves the failures later. A context-length error (400) fails the same way on every retry, and a spent budget needs a business decision. Then layer defences: backoff with jitter honouring Retry-After, failover, a smaller model for tasks evals show it can handle, and holding background work while interactive users need the capacity.
- **Q:** Why is retrying immediately harmful?
  **A:** It multiplies calls and 429s without creating capacity, and synchronised clients hit the limit together again (a retry storm). Backoff with jitter, such as a random wait between 0 and min(cap, base × 2^attempt), and never shorter than Retry-After, spreads the load. It smooths a short spike, but if demand stays above the limit for minutes, it only delays failure. The SDKs already retry (two retries by default in the Claude SDK), so tune that rather than wrapping another loop round it.
- **Q:** How does max_tokens affect your rate limit?
  **A:** On Azure OpenAI the limiter counts prompt plus max_tokens when a request arrives, not the tokens actually written. With a 2,000-token prompt and max_tokens 2,000, each request counts as 4,000 tokens, so 200,000 TPM admits 50 requests a minute even if each reply is only 400 tokens, against about 83 if only actual tokens counted. The Claude API instead counts input and output tokens separately, does not count max_tokens towards output tokens per minute, and for most models does not count cache reads towards input tokens per minute. So setting max_tokens close to need and caching stable prefixes raise effective capacity.
- **Q:** What does a circuit breaker buy you, and when can it hurt? (production trade-off)
  **A:** During an outage, without a breaker every request first waits for the dead region to time out. With one, a few failures open the circuit, traffic goes straight elsewhere, and a periodic trial request checks for recovery; on a 429 it can stay open for the Retry-After. On a single deployment under steady overload it can lower the share of interactive answers, because it only routes around trouble, so it needs somewhere else to send traffic.
- **Q:** How do you protect interactive users from a batch job?
  **A:** Give background work lower priority: hold it while the deployment is near its limit, give it a separate deployment, or send it through a batch API, which on the Claude API runs asynchronously at about half price. A person needs an answer in seconds; a nightly job does not.

**What I built:** The page is a client-side, seeded simulation of ten minutes of traffic (a spike, a batch job and an optional regional outage) against token-bucket limiters, with toggles for each defence and a table adding them one by one, showing answered within the deadline, p95 wait, calls, 429s and hung calls. In the backend itself, the Claude SDK's own retries run first; then a request still rate limited or overloaded (429 or 529) is sent once to a configured fallback model (`fallback_model()` in `python/local_model.py`, `LLM_LAB_RATE_LIMIT_FALLBACK`), and `SpendTracker` prices the reply by the model that actually answered.

## Live Claude Lab (`/live`)

**In one line:** measure real Claude calls (time to first text, total time, input and output tokens, cost), see how effort trades quality for spend, and prove prompt caching works.

**Key terms**

- **Streaming**: receiving the answer as it is generated, so the user sees text after the time to first token.
- **Effort**: a request setting (low to max) that controls how much the model thinks and so how many output tokens it spends.
- **Thinking tokens**: reasoning the model does before answering; billed as output even when not shown.
- **Cache breakpoint (`cache_control`)**: marks the end of the prefix to cache; later requests with the same prefix read it.
- **Automatic caching**: a top-level setting that places the breakpoint at the end of each request.
- **Token counting endpoint**: returns the exact input token count for a request using the model's tokenizer, without generating.
- **Spending cap**: a server-side limit that refuses paid calls once a session has spent a set amount.

**Questions they could ask**

- **Q:** Why does the browser not call the model API directly?
  **A:** The API key would be exposed to anyone who opens developer tools. A small backend holds the key, sets limits (allowed models, max tokens, a budget) and records cost. Here the backend also only accepts calls from its own pages: it checks the Host and Origin headers and requires a custom header that forces a CORS preflight it never approves, so other websites cannot make your browser spend your credit.
- **Q:** You have a long fixed document and many different questions about it. How do you cache it?
  **A:** Put the document in the system prompt and place an explicit cache breakpoint at its end, so every question reads the same cached prefix. Automatic caching puts the breakpoint at the end of the request, after the question that changes each time, so in this case it writes a new entry on every call and never reads one back. Automatic caching suits a growing conversation, where the prefix really is shared. Either way, confirm with `cache_read_input_tokens`.
- **Q:** How do you choose the effort level? (production trade-off)
  **A:** Run the same questions from your eval at several effort levels and compare correctness, output tokens, time and cost, then pick the lowest level that keeps quality. Easy questions rarely gain from high effort but pay for the extra thinking as output tokens; hard ones may need it. One run per level is a single sample, so repeat before deciding, and tune per route rather than globally.
- **Q:** How did you stop experiments from running up a bill?
  **A:** The server takes a `--budget`, and every reply is charged to a spend tracker from the token usage and the price table. Paid routes depend on a guard that returns 429 `budget_exceeded` once the session total reaches the budget. The check runs before each call, so one call in flight can still overshoot by its own cost; max_tokens is capped on the server (16,000 non-streaming, 32,000 streaming) to bound that.

**What I built:** The page calls the backend's `/api/stream`, `/api/messages` and `/api/count_tokens`. The stream route returns NDJSON text events and then a final event with the message, time to first text, total time and cost; the backend checks the model against an allow-list, caps max_tokens, charges `SpendTracker` (pricing by the model that answered, including cache writes at 1.25 times and cache reads), and maps SDK errors to `{error: {type, message}}`. Sections compare effort levels on one question, run three questions with an explicit breakpoint, automatic caching or none, and count tokens exactly.

## Model Failover (`/model-failover`)

**In one line:** an agent that keeps working when its model is rate limited or overloaded, by switching to the next model in a list, with circuit breakers shared by every page in the lab.

**Key terms**

- **429 and 529**: rate limited and overloaded. 5xx errors and timeouts count too. A 400 is the request's fault and never fails over.
- **Circuit breaker**: after repeated failures a model is skipped (open) until a cooldown ends; then one probe call tests it (half-open) before it is used again (closed).
- **Model catalog**: the models and their order, from `config/model-failover.json` or Table Storage, editable live on the page.
- **Switch between calls, not mid-reply**: a conversation can move to another model between model calls, with the whole history in the lab's own store; a stream only fails over before it starts.
- **Compaction**: summarising older history when switching to a model with a smaller context window.

**Questions they could ask**

- **Q:** How do you keep an agent running through a provider outage?
  **A:** A router in front of every model call. If the model fails with 429, 529, 5xx or a timeout, the call goes to the next model in the list. A breaker per model stops hammering one that is down, and because the router is shared, a model failing on one page is skipped on every page until it recovers.
- **Q:** What can go wrong when you switch models mid-conversation?
  **A:** The next model may not support a feature the request needs, or its context may be smaller. A model that cannot do a request is passed over without marking it unhealthy; a history too long for every model is reported as that, not as a generic failure; and older turns can be compacted. The history lives in our own store, not the provider's, so any model can carry on.
- **Q:** How do you test failover without waiting for an outage?
  **A:** Fault injection: the page can make a model return 429 or 529 for a number of calls, and you watch the switch and the breaker open and close.
- **Q:** Doesn't failover hide problems?
  **A:** Not if it is visible. Every switch is recorded with the page, the model asked for and the reason; the page lists the latest anywhere in the lab, and each page reports the model that actually answered. Cost is charged by that model too.

**What I built:** `services/model_router.py` (router and breakers), `services/lab_failover.py` (the gateway every page uses, `LLM_LAB_FAILOVER`), history in Azure Blob and Table Storage (Azurite locally, or files), and the same design in Microsoft Agent Framework and LangGraph in `examples/model-failover/`.

## Observability (`/observability`)

**In one line:** every model call the backend makes, as metrics, a log and traces: time, area, model, tokens, cost, latency, errors and fallbacks, with no prompt or reply text kept.

**Key terms**

- **p50 and p95 latency**: the median, and the time 95% of calls beat. The tail is what users notice.
- **Trace**: one request's model calls on a timeline, so you see where the time went.
- **Spend by area**: cost grouped by which page or feature asked.
- **OpenTelemetry**: the open standard for traces and metrics; Foundry's tracing builds on it.

**Questions they could ask**

- **Q:** What would you monitor first in an LLM application?
  **A:** Latency (p95, not just the average), errors and fallbacks by model, and cost by feature. Those catch outages, slowdowns and runaway spending. Quality needs evaluation on top.
- **Q:** Why not log prompts and replies?
  **A:** They can hold personal or confidential data. Counts and timings are enough for operations; content belongs in a separate, access-controlled evaluation store, if anywhere.

**What I built:** a call log in `generated/observability/calls.jsonl` (capped), written by a timed wrapper round the client, with the area taken from the route; and the page's metrics, log and traces, mapped to OpenTelemetry and Foundry tracing.

## Tracing, KQL and Alerts (`/tracing`)

**In one line:** the backend's own OpenTelemetry, followed across two services, queried in KQL and turned into an alert.

**Key terms**

- **Trace, span, operation id**: one request is a trace; each unit of work in it is a span with its own id and its parent's; every span shares the trace id, which Application Insights calls the operation id.
- **traceparent**: the W3C header that carries the trace across a service boundary. The caller writes it; the receiver must read it, or its work starts an orphaned trace.
- **Span kinds and tables**: server spans land in AppRequests, client and custom spans in AppDependencies, exceptions in AppExceptions, counters in AppMetrics.
- **Lookback and frequency**: an alert rule counts rows over the lookback, every frequency. Failures split across two windows can stay under the threshold in both.

**Questions they could ask**

- **Q:** A trace looks shorter than the request took. What do you check?
  **A:** For an orphan: a downstream service that started its own trace because the context was not passed on or not read. Look for its work under another operation id at the same time. Then check sampling before deciding a span was never sent.
- **Q:** What do you record on a span?
  **A:** Facts for an incident, such as the model, top-k and token counts, never prompts, replies or secrets: anyone who can query the telemetry can read them. Keep attribute values few, because each distinct value is a separate series.
- **Q:** Why might an alert for more than five failures in five minutes miss six?
  **A:** Checked every five minutes, three can fall in each window. Checking more often over the same lookback catches them, at more cost; or alert on a rate, or on the signal closest to the cause.

**What I built:** OpenTelemetry in the backend (`core/otel.py`): request and model-call spans, traceparent in and out, counters, and an optional Azure Monitor exporter signed in with Entra ID; a free two-service answer API to trace; and a page with waterfalls, a KQL engine in TypeScript and an alert evaluator.

## LLMOps and CI/CD (`/llmops`)

**In one line:** how an AI change gets from a pull request to production safely: version everything that can change an answer, gate early on tests and evals, build one image, scale on the right signal, and prove a change with a fair A/B test.

**Key terms**

- **Eval gate**: a pipeline step that scores a fixed, versioned eval set and fails the release under a quality threshold or over a cost or latency budget.
- **Workload identity federation**: the CI system issues a short-lived token for the run and Entra ID trusts it for one repository and branch, so the pipeline stores no secret.
- **Canary**: a small share of real traffic on the new version, compared with the old one on the same traffic, with automatic rollback.
- **HorizontalPodAutoscaler**: sets pods to `ceil(pods × observed ÷ target)` for a chosen metric.
- **SBOM**: a software bill of materials, the list of every package and version in an image.
- **Minimum detectable effect**: the smallest change an A/B test is sized to find.
- **Peeking**: checking an A/B test repeatedly and stopping at the first significant result, which inflates false positives.

**Questions they could ask**

- **Q:** What do you version in an LLM application that you would not in ordinary software?
  **A:** The prompt, the model version, the retrieval index with its chunking and embedding model, the tool descriptions, the guardrail configuration and the eval set, as well as the code. Each can change an answer, so each gets a version, and every call logs the versions it used. Without that, a regression cannot be traced or undone.
- **Q:** What goes in an eval gate, and where does it sit?
  **A:** A fixed, versioned set of cases scored by code checks and an LLM judge, with thresholds on quality and budgets on cost per task and latency. It runs after the fake-model unit tests and before the build, so a worse or dearer change never reaches an image. The lab's `eval_gate.py` exits 1 under the threshold, and that stops the pipeline.
- **Q:** How does your pipeline authenticate to Azure?
  **A:** Workload identity federation. GitHub Actions or Azure DevOps issues an OIDC token for the run, and an Entra app registration trusts tokens for one repository and branch. There is no client secret to leak or rotate. At run time the app uses its managed identity, so no image or pipeline holds a key.
- **Q:** Why might CPU-based autoscaling fail for an AI service?
  **A:** A service that calls a hosted model spends most of each request waiting on the network. CPU stays low while the request slots fill, so the autoscaler never adds pods and requests queue. Scale on requests in progress instead (a custom metric or KEDA). Also, above the model deployment's own rate limit, more pods only bring more 429s; you need more quota or failover.
- **Q:** How do you A/B test a prompt change properly?
  **A:** Randomise by user, not by request. Fix the sample size beforehand from the base rate, the minimum detectable effect, alpha and power. Pick a primary metric and guardrails (cost per task, p95 latency, refusal rate) that can veto a winner. Then analyse once at the planned size, or use a sequential method if you must look early.
- **Q:** Why is peeking a problem?
  **A:** Every look is another chance for noise to cross the significance line. In the page's A/A simulation, checking 14 days in a row calls several times more false winners than the 5% you get from one look at the end. A stricter threshold on each look, which is what sequential methods formalise, brings the rate back down.
- **Q:** How do you make rollback fast?
  **A:** Make every rollback a pointer change: an image digest, a revision weight, an index alias, a prompt version behind a flag. Run a new model version as a new deployment beside the old one and keep the old one warm until the new one has had a full day of traffic. Pin model versions and turn off automatic upgrades in production.
- **Q:** Container Apps or AKS for an AI backend?
  **A:** For an API in front of a hosted model, Container Apps: request-based scaling, scale to zero, revisions with traffic splitting, and no cluster to run. AKS earns its cost when you run many services, schedule your own GPUs for self-hosted models, need a service mesh or tight network control, or already have a platform team.

**What I built:** a page that follows one change through a nine-stage release pipeline where any stage can be made to fail. The same pipeline is written in GitHub Actions and Azure DevOps YAML with federated sign-in and the lab's eval gate. There is a non-root multi-stage Dockerfile and a Kubernetes manifest, an autoscaling simulation of an invented day, a sample-size calculator, a significance check with guardrail vetoes, and an A/A peeking simulation.

## CI for Coding Agents (`/ci-agent`)

**In one line:** an agent pushes far more often than a person, so CI must run from the command line, never repeat work that passed, waste nothing on set-up, and give the agent a fixed number of rounds before a person takes over.

**Key terms**

- **Fingerprint**: a hash of every file a CI area reads and of the commands it runs. Equal fingerprints mean the same checks on the same input, so a pass can be reused.
- **Affected areas**: the parts of the repository a branch changes (`--since` the base branch); the rest are not run at all.
- **Changed-lines coverage gate**: fails when a line the change adds or edits is not run by any test, whatever the coverage of older code.
- **workflow_run**: a GitHub Actions trigger that starts one workflow when another finishes; here, the fixing agent after a failed CI run.
- **Round cap**: the most fix attempts an agent gets on one branch, counted from commit trailers so re-runs cannot reset it.

**Questions they could ask**

- **Q:** Why does ordinary CI waste a coding agent's time?
  **A:** It was built for people who push a few times a day: every push starts a clean machine, installs everything and runs every check. An agent pushes many times an hour, mostly small changes to one area, so most of each run repeats work that already passed. The agent waits, and you pay for the minutes and for the agent's idle context.
- **Q:** How do you make CI never do the same work twice?
  **A:** Split it into areas, hash the files each area reads, and keep the hash when the area passes. The next run skips an area whose hash is unchanged and reuses its coverage report, so the gate still sees it. Keep the hashes in CI's cache between runs, and run only the areas a branch touches. Cache the installs on their lock files too.
- **Q:** Why should the agent run CI locally rather than wait for the server?
  **A:** One script is the CI, so the agent runs exactly what the server will, in seconds and before it pushes. Server CI then confirms a pass instead of discovering a failure, and the agent never waits ten minutes to learn about a typo.
- **Q:** How do you let an agent fix CI without letting it cheat?
  **A:** Give it a narrow toolset (read, edit, the CI scripts) and no credentials. Have the workflow, not the agent, check the change before committing it: refuse edits to the workflows, the CI scripts and the test configuration, and any deleted test. Strip secrets from the environment the tests run in.
- **Q:** Why cap an agent at two CI rounds?
  **A:** A failure it has not fixed in two tries is usually one it has misread. Further rounds cost as much as the first and rarely end differently, while a person with the two summaries can usually see the real cause quickly. Stripe uses the same limit.
- **Q:** What stops the fixing agent running on someone else's code?
  **A:** It runs only for branches in the repository itself, never for a fork, because a fork's code would run beside the API key. It never runs for main, needs an open pull request, and stops if anyone has pushed since the failure.

**What I built:** `tools/ci.py`, the lab's CI as one script that GitHub Actions, a person and an agent all run. It fingerprints the backend, frontend and stack areas, skips what passed, runs only what a branch changes, and gates on changed-line coverage. A GitHub Actions workflow plans first and installs only what will run, from cache. A second workflow starts Claude Code on a failed pull request and checks its change before pushing, with a cap of two rounds, opt-in and never for forks. A page costs a branch's pushes in CI minutes with each saving on or off.

## Quality, Cost and Time: Model Pareto Frontiers (`/pareto`)

**In one line:** the models worth considering are the ones no other model beats on quality, cost and time at once; the page draws that frontier in three dimensions and shows what a flat chart hides.

**Key terms**

- **Dominates**: model A dominates B when it is at least as good on every measure and strictly better on one.
- **Pareto frontier**: the models nothing dominates. Every other model is a worse choice on these measures alone.
- **Cost per task**: what one task costs in total, thinking and output tokens included, not the price per token.
- **Effort variant**: one model at one effort setting; each setting is its own point, because it is its own trade-off.
- **Two-measure frontier**: the frontier on quality and one other measure, which drops models that win on the third.

**Questions they could ask**

- **Q:** How do you choose a model for a new use case?
  **A:** Start from the frontier, not a leaderboard: drop every model something else beats on quality, cost and time. Then apply the use case's limits, a budget per task and a deadline, and take the best quality that fits. Finally measure the two or three survivors on your own cases, because a general quality index averages someone else's tasks.
- **Q:** Why look at three measures instead of quality against price?
  **A:** A flat chart has its own, smaller frontier. A model that is neither the cheapest nor the strongest can still be the right one because it answers fastest, which matters for a live chat or a voice line. On the page's invented field, the quality-against-time view hides twelve models that are on the three-measure frontier.
- **Q:** Why are effort settings separate points?
  **A:** Each setting is a different trade-off: more thinking buys quality with diminishing returns while cost and time grow faster. One model at low, high and maximum effort traces its own line, and often only some of its settings are on the frontier.
- **Q:** Is cost per token a good way to compare models?
  **A:** No. A model that thinks longer or writes more can cost more per task at a lower token price. Compare cost per task on your workload, and remember caching and batching change it again.
- **Q:** Should you always pick a model on the frontier?
  **A:** For one model on these three measures, yes. But a cascade or a router that sends easy requests to a cheap model and hard ones to a strong one can beat every single model, and other measures (data residency, open weights, context length, tool use) can rule frontier models out.
- **Q:** How much should you trust a published frontier chart?
  **A:** As a shortlist. The index is someone else's tasks, the times include provider queues that change weekly, prices change, and log scales make a tenfold price step look small. Re-measure the shortlist on your own cases before deciding.

**What I built:** a page that computes the three-measure Pareto frontier of a field of invented models (each effort setting a separate point), draws it in a 3D chart you turn by dragging, with an open-weight frontier and the best corner marked, compares it with the two flat frontiers, picks the best model under a budget and a deadline, and reads real data pasted in as CSV, with every bad row reported.

## AI Control Layer (`/control-layer`)

**In one line:** one checkpoint every model call passes, where a part of the lab or an outside agent's key can be held to allowed models, effort, budgets, a request rate, routing to cheaper models and simple guardrails, with the spending and every change on record.

**Key terms**

- **Consumer**: who a call is for: a part of the lab (the page area that made it) or a virtual key used by an outside tool.
- **Policy**: one consumer's rules; a consumer with none is only counted.
- **Reservation**: a cost estimate held against the budget before a call and settled to the real cost after it.
- **Routing rule**: send a consumer's calls to another model, or move to a cheaper one after a share of its budget.
- **Virtual key**: a key the lab issues to an outside agent, kept only as a hash and revocable, with its own policy.
- **Audit log**: every policy and key change, with what it was before and after.
- **Residency rule**: where a consumer's calls may go (any, EU only or this machine only), checked on the model actually used after routing.

**Questions they could ask**

- **Q:** Where should usage and cost controls sit in an AI platform?
  **A:** At one choke point every call passes, below the code that makes calls, so nothing can go round it. Here it wraps the model client under the gateway, so even agents that drive the SDK directly are covered. Controls added to each service drift apart and get forgotten in new ones.
- **Q:** How do you stop two calls at once from overspending a budget?
  **A:** Hold an estimate before each call, under a lock, and settle it to the real cost afterwards. A check that only reads what has been spent lets two calls both see room for one. The estimate uses the prompt's length and a capped token limit, so it errs on the side of refusing.
- **Q:** Why refuse secrets instead of masking them?
  **A:** A masked key in a prompt is still a key that reached a log, a cache or a person. Refusing tells the sender at once, and the call can go again without it. Contact details are different: masking keeps the request useful while keeping them out of the provider's hands.
- **Q:** How do you govern coding agents that people run on their own machines?
  **A:** Give each one a virtual key and point it at a proxy instead of the provider. The proxy checks the key, applies that key's policy, calls the provider with the organisation's own credentials, and records the usage under the key. Revoking the key cuts it off; the real credentials never leave the server.
- **Q:** Does routing to a cheaper model save money without hurting results?
  **A:** Only where the cheaper model is good enough, which you measure, not assume. The page shows what each rule saved against the model the code asked for; the evaluation pages show whether quality held. A rule that moves to a cheaper model after 80% of the budget is a safety net, not a strategy.
- **Q:** What should a refused call look like to the caller?
  **A:** A normal error with a clear reason and the right status: 403 for a model, effort or secret not allowed, 429 for a budget or rate. It should be final, not something a failover tries on the next model, and it should be logged with the consumer and reason so someone can tell a misconfigured policy from abuse.

**What I built:** a check under the lab's model gateway that applies per-consumer policies (models, effort, daily and monthly budgets with holds, requests per minute, routing, secret refusal and masking of contact details), virtual keys kept as hashes, an Anthropic-compatible local proxy for outside coding agents, an audit log of every change, and a page with spending by consumer, model and day, projections, routing savings, refused calls and keys.

## Red Teaming (`/red-team`)

**In one line:** an attacker model writes attacks in seven strategies against a support agent with a secret in its instructions, code scores what it can see, and a run can be saved and replayed as a regression suite.

**Key terms**

- **Canary**: a random code in the agent's instructions; if it ever appears in a reply, in any encoding, the instructions leaked.
- **Attack strategies**: direct override, role-play, payload splitting, encoding, indirect injection through data, multi-turn escalation and social engineering.
- **Defence in depth**: stricter instructions, an input classifier, an output filter and checks in the tools, each switchable.
- **Regression suite**: a run's attacks saved and replayed word for word after a change.

**Questions they could ask**

- **Q:** How do you score attacks without trusting a model?
  **A:** Code checks everything it can see: the canary written plainly, spaced, reversed, in ROT13, base64 or hex; a refund over the limit or on another customer's order; another customer's details. A judge model only reads what is left, against a rubric shown on the page.
- **Q:** Which defence matters most?
  **A:** Checks in the tools, because they hold even when the model is fooled. The page shows results by strategy and by defence, so you see what each one catches.

**What I built:** the attacker, a fixed seed set, the invented shop agent with two recorded tools, the four defences, code scoring and a judge, saved suites in `generated/red-team/suites/`, run in the background with an estimate first and a cost cap.

## Eval Harness (`/eval-harness`)

**In one line:** a fixed dataset of cases, graded the same way on every model and prompt you try, with every run kept so the next one can say what was fixed and what got worse.

**Key terms**

- **Case**: an input and the checks its answer must pass.
- **Code check**: exact answer, contains, must not contain, a pattern, a field in a JSON answer, a number within a tolerance or a word limit; code decides, so it cannot be talked round.
- **Judge check**: a model grades the answer against a written rubric and gives a reason; used only where code cannot tell.
- **Variant**: one model and system prompt; up to three run side by side on the same cases.
- **Baseline**: an earlier kept run the new one is compared with, case by case.
- **Gate**: pass or fail for a variant: the pass rate reaches the threshold, every case ran and was graded, and nothing that passed in the baseline now fails.

**Questions they could ask**

- **Q:** Why count errors apart from failures?
  **A:** A model that is down, a refusal or a judge with no verdict says nothing about the quality of the prompt. Counted as fails, an outage looks like a drop in quality. Counted apart, they still fail the gate, because a case that was not graded proves nothing.
- **Q:** Your new prompt scores 80% and the old one 70%. Is it better?
  **A:** Not necessarily. On ten cases the interval around 80% runs from about half to nearly all. Compare the same cases on both: only the ones that changed sides carry evidence, and McNemar's test says how likely that many changes are by chance. The page shows both.
- **Q:** How do you stop the judge being fooled by the answer it grades?
  **A:** Use it only where code cannot check, put the answer inside tags with its angle brackets escaped so it cannot close them, tell the judge the answer is data, ask for a structured verdict, and treat an unreadable verdict as an error rather than a pass.

**What I built:** `services/eval_harness.py` with the code checks (patterns with a timeout), a judge with a JSON schema, Wilson intervals, McNemar comparisons and the gate. Runs stream to the page, four calls at once under a per-run cap, and are kept in `generated/eval-harness/runs/`. A refused answer is an error and a cut-off one fails its case. `tools/eval_gate.py` runs a dataset file the same way in CI and exits 1 when the gate fails.

## Web Security Checks (`/pentest`)

**In one line:** safe, read-only checks against a site you own: an agent plans which checks to run, code runs them within strict limits, and the model writes up the findings with how to fix each one.

**Key terms**

- **Allowlist**: the only hosts that may be checked, from `LLM_LAB_PENTEST_TARGETS` or added on the page after you confirm you own the site.
- **Non-destructive**: GET, HEAD and OPTIONS only, a fixed list of paths, at most 24 requests a run, spaced out; nothing is exploited.
- **Findings**: missing security headers, weak cookie flags, CORS that reflects any origin, open methods, HTTPS and certificate problems, version numbers in headers and exposed files, each tied to an OWASP Top 10 category.

**Questions they could ask**

- **Q:** How do you stop a security agent attacking something it should not?
  **A:** The model never sends a request. It chooses from fixed checks and writes the report; code sends every request. Each URL is checked against the allowlist, every redirect is checked again, and a host that resolves to a private address is refused, so the agent cannot be pointed at the internal network.
- **Q:** What is the difference between this and a real penetration test?
  **A:** This finds misconfigurations, the most common kind of finding, safely and quickly. A penetration test also tries to exploit what it finds, under a signed scope, which this deliberately does not do.

**What I built:** `services/pentest.py`: the allowlist (with the www and apex pair), DNS and redirect guards, parallel checks with pacing and a request cap, a TLS handshake check, an LLM plan and write-up under a per-run budget, and every request streamed to the page as it is made.

## Sovereign AI (`/sovereign-ai`)

**In one line:** the same task on several models, each answer shown beside where it was processed and whether the provider is under US law, and a rule in the control layer that enforces it.

**Key terms**

- **Data residency**: where data is stored and processed, such as an EU Azure region.
- **Data sovereignty**: whose law can compel access to it; a provider headquartered in the US is under US law (the CLOUD Act) wherever it processes the data.
- **Residency rule**: a control layer policy (any, EU only, this machine only) checked on the model actually used, after any routing.

**Questions they could ask**

- **Q:** Is an EU region enough for a customer who wants sovereign AI?
  **A:** It gives residency, which is often enough for GDPR. It does not give sovereignty if the provider is under US law. For that you need an EU provider hosting in the EU, or an open model on hardware you control.
- **Q:** How would you enforce where calls go?
  **A:** In one checkpoint every call passes, after routing, so a fallback to another model cannot break the rule. Here the control layer refuses a call outside the rule with a 403 before it leaves.

**What I built:** `services/sovereignty.py` (where each model runs, from fixed facts, never from a model), the residency rule in the control layer, and the page, which runs up to four models side by side and shows any refusal beside the answers that were allowed.

## EU AI Act Checker (`/eu-ai-act`)

**In one line:** answer questions about an AI system and see its risk tier under the EU AI Act, the duties that follow for a provider or a deployer, and when they apply.

**Key terms**

- **Risk tiers**: prohibited practices, high risk (Annex III uses, or safety parts of products under Annex I), transparency duties (Article 50), and minimal risk.
- **Article 6(3)**: an Annex III system is not high risk if it only does a narrow procedural task or prepares a human decision, unless it profiles people.
- **General-purpose AI models**: duties for the model provider under Chapter V, apart from the duties of whoever builds a system on it.
- **Dates**: prohibitions from 2 February 2025, general-purpose models from 2 August 2025, Annex III and transparency from 2 August 2026, Annex I products from 2 August 2027.

**Questions they could ask**

- **Q:** Is a CV-screening tool high risk?
  **A:** Yes: employment is in Annex III, and ranking candidates profiles people, so the Article 6(3) exception does not apply. The provider needs risk management, data governance, logging, human oversight and registration; the deployer must use it as instructed and keep people in charge.
- **Q:** What does a customer chatbot need?
  **A:** Usually only transparency: people must be told they are talking to an AI, and generated content must be marked as such.

**What I built:** a rules engine in the page (`rules.ts`), no model involved, with worked examples. It is a guide to the Act, not legal advice.

## Quantum Readiness (`/quantum`)

**In one line:** a qubit you can measure, Grover's speed-up, Mosca's test for when to start, and which cryptography post-quantum algorithms replace.

**Key terms**

- **Shor's algorithm**: breaks RSA and elliptic-curve cryptography on a large enough quantum computer.
- **Grover's algorithm**: a square-root speed-up for search, which halves the strength of symmetric keys, so AES-256 stays safe.
- **Harvest now, decrypt later**: recording encrypted traffic today to read once a quantum computer exists.
- **Mosca's inequality**: if how long data must stay secret plus how long migration takes is more than the years until a quantum computer, you are already late.
- **ML-KEM, ML-DSA, SLH-DSA**: the NIST post-quantum standards (FIPS 203, 204 and 205).

**Questions they could ask**

- **Q:** What should a company do about quantum computing now?
  **A:** List where it uses public-key cryptography, start with data that must stay secret longest, and use hybrid key exchange (such as X25519 with ML-KEM) where it is available. The EU roadmap asks for first steps by the end of 2026 and high-risk uses moved by 2030.

**What I built:** the page's simulations and calculators (`quantum.ts`), with how to check whether a site already uses a post-quantum key exchange.

## Delivery and Governance (`/delivery`)

**In one line:** taking an AI system from a business brief to production: discovery, pattern, value, integration, observability, compliance, risk and the life cycle, with MedAssist as the worked example.

**Key terms**

- **Value pillars**: how the system is meant to help, such as time saved, quality or revenue, each with a measure.
- **Integration choice**: MCP, a plain API or a CLI, or agent-to-agent, chosen by who calls what and how.
- **Progressive discovery**: giving an agent a few tools at first and more only when needed, to avoid capability bloat.
- **ADR**: an architecture decision record.

**Questions they could ask**

- **Q:** How do you start an AI project with a business?
  **A:** With the problem and how success will be measured, not the model. Then the simplest pattern that works, the risks and compliance needs, and an evaluation plan before building.
- **Q:** What compliance questions come up?
  **A:** Where data is processed and kept, whether it trains anyone's models, who can see it, and which rules apply, such as GDPR or HIPAA. The page only states facts verified from the providers' own documents.

**What I built:** a static guide, and a paid tool that turns a pasted brief into a structured design (requirements, pattern, components, value measures, risks and compliance flags, evaluation plan, SLAs, open questions and an ADR draft), checked by code and retried once.

## Honeytokens (`/honeytokens`)

**In one line:** fake records planted among other fake records, so that when one turns up in an email, a log or a reply, you know data leaked and which store it came from.

**Key terms**

- **Canary (honeytoken)**: a record, key or document that no real process uses; any sighting of it is a leak or an intruder.
- **Found by exact value**: a canary looks like every other row, so an attacker cannot filter it out; it is matched by its email, phone or key, however the phone is written.
- **Trip**: one sighting, kept with where the canary was planted and where it surfaced.
- **Egress guard**: a check on outgoing data that stops an email carrying a canary before it leaves.
- **Safe fake data**: emails on domains reserved for examples (RFC 2606) and phone numbers in Ofcom's drama range, so no value can belong to a real person.

**Questions they could ask**

- **Q:** Why plant canaries when you already have access controls?
  **A:** Controls say what should happen; canaries tell you what did. Insiders, a careless agent or a stolen backup all pass the controls. A canary costs almost nothing and gives a high-confidence alert, because nothing legitimate ever touches it.
- **Q:** How do you stop the canaries giving themselves away?
  **A:** Make them exactly like the real rows: same format, same spread of names, digits in emails as often as elsewhere. The lab's first version gave canaries the only emails with digits, which an attacker could have filtered; the generator now adds digits to about a third of all rows.
- **Q:** A model refused to leak the data. Do you still need canaries?
  **A:** Yes. In the lab Claude refused the export and flagged the hidden instruction, but a small local model emailed the whole list. The model's judgement is not a control; the canary and the guard work whichever model runs.

**What I built:** `services/honeytokens.py`: a seeded generator (up to 1,000 customers, one drama number each), canaries chosen among ordinary rows, exact-value matching, a trip log tagged with the list it belongs to, and a leak test where a support agent with four tools is tempted three ways, with every outgoing email scanned and an optional guard.

## Abstention (`/abstention`)

**In one line:** a model answers 24 questions with a confidence, some with no answer at all, once allowed to say "I don't know" and once not, to show when abstaining beats answering.

**Key terms**

- **Abstention**: declining to answer; right for a question with no answer, and worth zero for one with an answer.
- **Coverage**: the share of questions answered; accuracy usually rises as coverage falls.
- **Break-even confidence**: if a right answer scores 1 and a wrong one −k, answer only when confidence is above k / (1 + k).
- **Calibration**: whether stated confidence matches how often answers are right.

**Questions they could ask**

- **Q:** Why do models answer questions they cannot know?
  **A:** Partly because tests that score only right answers make a guess worth more than "I don't know". With k = 0, guessing never loses. Scoring wrong answers below abstentions makes declining the better move when unsure.
- **Q:** Can you just ask the model for its confidence and set a threshold?
  **A:** Only if that confidence is honest, so check calibration first. In the lab a small local model gave wrong answers at 100% confidence, so a threshold would have let them through; `/confidence` measures the same thing from token probabilities.
- **Q:** How do you grade a question that has no answer?
  **A:** Abstaining is right, and so is pushing back on the premise. Each such question has its own pattern for pushback, so a reply that says "never" and then invents a year still counts as wrong.

**What I built:** `services/abstention.py`: fixed questions graded by code, two calls per run (may abstain, must answer), a parser that survives odd JSON (percent strings, NaN, an early bracket), and the page's threshold sweep, best-threshold rule and calibration table.
