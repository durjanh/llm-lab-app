import { useState } from 'react';
import { CopyButton } from '@/components/CopyButton';
import { errorText } from '@/lib/format';
import { loraService } from '@/services/loraService';

const DOCS = 'https://docs.tokenfactory.nebius.com';

/** Starting a hosted fine-tuning job, as Token Factory's how-to page shows it, with this page's task as the data. */
export const JOB = `import os
from openai import OpenAI

client = OpenAI(base_url="https://api.tokenfactory.nebius.com/v1/",
                api_key=os.environ["NEBIUS_API_KEY"])

training_file = client.files.create(file=open("lora-email-task.jsonl", "rb"), purpose="fine-tune")
job = client.fine_tuning.jobs.create(
    model="<a base model from their list>",
    training_file=training_file.id,
    suffix="email-extractor",
    seed=0,
    hyperparameters={"n_epochs": 2, "learning_rate": 5e-4, "batch_size": 8,
                     "lora": True, "lora_r": 16, "lora_alpha": 32, "lora_dropout": 0.05},
)
print(job.id, job.status)  # validating_files, queued, running, then succeeded or failed
# later: client.fine_tuning.jobs.checkpoints.list(job.id)
`;

const ROWS: [string, string, string][] = [
  ['lora', 'false (full fine-tuning)', 'LoRA always; QLoRA on an NVIDIA GPU'],
  ['lora_r, lora_alpha, lora_dropout', '8, 8, 0', 'rank, alpha and dropout in step 2'],
  ['n_epochs', '3', 'steps × batch ÷ 340 emails (80 steps of 8 is about 2 epochs)'],
  ['learning_rate', '1e-5', '5e-4 by default: LoRA trains far fewer weights and takes a higher rate'],
  ['batch_size', '8', 'batch, 8'],
  [
    'warmup_ratio, max_grad_norm, weight_decay',
    '0, 1, 0',
    'a tenth of the steps warming up, gradients clipped at 1, no decay',
  ],
  ['context_length, packing', '8192, on', 'an email, the instructions and the answer are about 200 tokens; no packing'],
];

/**
 * How a hosted platform runs the same pipeline as this page: Nebius Token Factory's fine-tuning jobs and
 * dedicated endpoints, from its documentation, set beside what this page does on one machine.
 */
export default function HostedFineTuning() {
  const [error, setError] = useState('');

  return (
    <section className="card lr-step">
      <h2>How a hosted platform does the same: Nebius Token Factory</h2>
      <p className="small">
        Hosted services run this page’s pipeline on their GPUs. Nebius Token Factory is one: it hosts open models (such
        as Moonshot AI’s Kimi) behind an OpenAI-compatible API, fine-tunes them, and serves the results. What follows
        comes from its documentation, read in December 2026. Nothing on this page sends anything to Nebius: a job there
        needs an account and is paid for.
      </p>

      <h3>Fine-tuning: a job, not a script</h3>
      <ul className="small lr-facts">
        <li>
          Supervised fine-tuning of the full weights (the default) or with LoRA, on base models from their list (Qwen,
          Llama, gpt-oss and Gemma families; some are full fine-tuning only). A job can also train a small draft model
          for speculative decoding.{' '}
          <a href={`${DOCS}/post-training/overview`} target="_blank" rel="noreferrer">
            Post-training overview
          </a>
          ,{' '}
          <a href={`${DOCS}/post-training/models`} target="_blank" rel="noreferrer">
            models
          </a>
        </li>
        <li>
          The data is a JSONL file: whole chats ending in the answer (<code>messages</code>), <code>prompt</code> and{' '}
          <code>completion</code> pairs, plain <code>text</code>, or token ids with a loss mask, as this page’s training
          script builds them.{' '}
          <a href={`${DOCS}/post-training/datasets`} target="_blank" rel="noreferrer">
            Datasets
          </a>
        </li>
        <li>
          The job is started with the same <code>openai</code> client as the endpoint above: upload the file, then
          create the job with its settings. It runs on their GPUs and saves checkpoints, often one an epoch, each with
          its training and validation loss. A LoRA checkpoint’s files are an adapter like the one this page saves.{' '}
          <a href={`${DOCS}/post-training/how-to-fine-tune`} target="_blank" rel="noreferrer">
            How to fine-tune
          </a>
        </li>
      </ul>
      <div className="lr-code">
        <pre className="lr-pre">{JOB}</pre>
        <CopyButton text={JOB} />
      </div>
      <p className="small">
        <button
          className="btn small"
          onClick={() => {
            setError('');
            loraService.saveTrainingJsonl().catch((e) => setError(errorText(e)));
          }}
        >
          Download this task’s 340 training chats as JSONL
        </button>{' '}
        <span className="muted">in the conversational shape the job takes.</span>
      </p>
      {error && <p className="lr-bad small">{error}</p>}
      <div className="table-wrap">
        <table className="t small">
          <thead>
            <tr>
              <th>Their setting</th>
              <th>Their default</th>
              <th>On this page</th>
            </tr>
          </thead>
          <tbody>
            {ROWS.map(([name, theirs, ours]) => (
              <tr key={name}>
                <td className="mono">{name}</td>
                <td className="mono">{theirs}</td>
                <td>{ours}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h3>Serving: a dedicated endpoint</h3>
      <ul className="small lr-facts">
        <li>
          Serving LoRA adapters per token, on shared models, was retired on 13 April 2026. A fine-tuned model now runs
          on a dedicated endpoint: you choose the GPU type, GPUs per replica and how many replicas, and pay per GPU-hour
          while a replica is ready, not per token.{' '}
          <a href={`${DOCS}/other-capabilities/deprecation-info`} target="_blank" rel="noreferrer">
            Deprecations
          </a>
          ,{' '}
          <a href={`${DOCS}/ai-models-inference/dedicated-endpoints/overview`} target="_blank" rel="noreferrer">
            dedicated endpoints
          </a>
        </li>
        <li>
          Applications call it as they call any model there, through <code>/v1/chat/completions</code>, with the
          endpoint’s routing key as the model name. Bringing your own weights is in beta, on request; their notes on it
          name the tokenizer, chat template, tool-call parser, precision and the vLLM and SGLang runtimes: what step 01
          pins and checks.{' '}
          <a href={`${DOCS}/ai-models-inference/dedicated-endpoints/custom-weights`} target="_blank" rel="noreferrer">
            Custom weights
          </a>
        </li>
        <li>
          A LoRA adapter for a mixture-of-experts model is merged into the base weights before it is served, as step 01
          merges this one.{' '}
          <a href={`${DOCS}/post-training/merge-moe-lora-weights`} target="_blank" rel="noreferrer">
            Merging MoE LoRA weights
          </a>
        </li>
        <li>
          Prompt caching is automatic: a prompt that starts like an earlier one reuses its KV cache, and the reply’s
          usage counts the cached tokens.{' '}
          <a href={`${DOCS}/cached-tokens`} target="_blank" rel="noreferrer">
            Cached tokens
          </a>
        </li>
        <li>
          At scale the measure is the one step 03 uses. Nebius reports Kimi K3.1 Pro on NVIDIA Vera Rubin NVL72 at about
          12.6 times the total throughput per provisioned megawatt of GB200 NVL72, at the same P90 interactivity (about
          228 tokens a second per user), on the AgentX coding workload, whose median prompt is about 142,000 tokens. It
          credits separating prefill from decode, fused kernels and 4-bit weights. These are the vendor’s own results.{' '}
          <a href="https://nebius.com/blog/posts/nebius-achieves-nvidia-vera-rubin" target="_blank" rel="noreferrer">
            Nebius on Vera Rubin
          </a>
        </li>
      </ul>
    </section>
  );
}
