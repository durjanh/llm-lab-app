/**
 * The case-handling flow as an animated diagram. It follows a live run (the step running pulses, finished
 * steps turn green with their results, the revision loop lights up, the audit log fills), or plays a
 * captioned tour of the flow without calling anything.
 */

export type Stage =
  'idle' | 'intake' | 'evidence' | 'policy' | 'draft' | 'checks' | 'revise' | 'approval' | 'sent' | 'rejected';

const ORDER: Stage[] = ['intake', 'evidence', 'policy', 'draft', 'checks', 'approval', 'sent'];

export const TOUR: { stage: Stage; round?: number; caption: string }[] = [
  {
    stage: 'intake',
    caption:
      'A complaint arrives. The intake agent (Azure OpenAI, strict JSON schema) records what it is about, what the resident wants and any vulnerability.',
  },
  {
    stage: 'evidence',
    caption:
      'The evidence agent decides which systems of record to read. Code runs each read-only tool and hands the records back; the agent lists the facts, F1, F2…',
  },
  {
    stage: 'policy',
    caption:
      'The model plans search queries. Each is embedded and sent to Azure AI Search: keywords and vectors together, reranked by the semantic ranker. Out come the policy rules.',
  },
  {
    stage: 'draft',
    caption:
      'The drafting agent proposes the decision, the compensation and the letter. Every claim must cite a fact or policy id.',
  },
  {
    stage: 'checks',
    caption:
      'Two checks. A separate model call tests each claim against what it cites. Plain code recalculates the decision and compensation from the records and policy rules.',
  },
  {
    stage: 'revise',
    round: 2,
    caption: 'The checks disagree, so the findings go back to the drafter for one revision, and the checks run again.',
  },
  {
    stage: 'approval',
    round: 2,
    caption:
      'The agents stop here. A named caseworker reads, edits if needed, and approves or rejects. Approving against failed checks needs a written reason.',
  },
  {
    stage: 'sent',
    round: 2,
    caption:
      'Only now is the letter sent. Every step, tool read, model, prompt version and the human decision is in the audit log, each entry hash-chained to the one before.',
  },
];

interface Props {
  stage: Stage;
  revised: boolean;
  auditCount: number;
  results: Partial<Record<'intake' | 'evidence' | 'policy' | 'draft' | 'checks', string>>;
}

type Kind = 'input' | 'model' | 'search' | 'code' | 'person' | 'out';
interface Node {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  title: string;
  sub: string;
  kind: Kind;
}

const NODES: Node[] = [
  { id: 'complaint', x: 20, y: 70, w: 120, h: 66, title: 'Complaint', sub: 'resident, by email', kind: 'input' },
  { id: 'intake', x: 180, y: 70, w: 130, h: 66, title: '① Intake agent', sub: 'Azure OpenAI', kind: 'model' },
  { id: 'evidence', x: 350, y: 70, w: 140, h: 66, title: '② Evidence agent', sub: 'function calling', kind: 'model' },
  { id: 'policy', x: 530, y: 70, w: 140, h: 66, title: '③ Policy search', sub: 'planner + embeddings', kind: 'model' },
  { id: 'draft', x: 710, y: 70, w: 120, h: 66, title: '④ Draft', sub: 'decision · £ · letter', kind: 'model' },
  { id: 'checks', x: 860, y: 70, w: 120, h: 66, title: '⑤ Checks', sub: 'model + code', kind: 'code' },
  { id: 'tenancy', x: 330, y: 205, w: 58, h: 44, title: 'Tenancy', sub: '', kind: 'out' },
  { id: 'repairs', x: 391, y: 205, w: 58, h: 44, title: 'Repairs', sub: '', kind: 'out' },
  { id: 'contacts', x: 452, y: 205, w: 58, h: 44, title: 'Contacts', sub: '', kind: 'out' },
  { id: 'search', x: 540, y: 205, w: 120, h: 44, title: 'Azure AI Search', sub: '', kind: 'search' },
  {
    id: 'caseworker',
    x: 860,
    y: 200,
    w: 120,
    h: 60,
    title: '⑥ Caseworker',
    sub: 'approve · edit · reject',
    kind: 'person',
  },
  { id: 'sent', x: 700, y: 205, w: 120, h: 50, title: 'Letter sent', sub: '', kind: 'out' },
];

// Arrows between nodes: from the right edge of one to the left edge of the next, unless given points.
const EDGES: { id: string; d: string; to: Stage }[] = [
  { id: 'e1', d: 'M140 103 H180', to: 'intake' },
  { id: 'e2', d: 'M310 103 H350', to: 'evidence' },
  { id: 'e3', d: 'M490 103 H530', to: 'policy' },
  { id: 'e4', d: 'M670 103 H710', to: 'draft' },
  { id: 'e5', d: 'M830 103 H860', to: 'checks' },
  { id: 'eT', d: 'M400 136 V205', to: 'evidence' },
  { id: 'eS', d: 'M600 136 V205', to: 'policy' },
  { id: 'eC', d: 'M920 136 V200', to: 'approval' },
  { id: 'eO', d: 'M860 230 H820', to: 'sent' },
];

export function FlowDiagram({ stage, revised, auditCount, results }: Props) {
  const reached =
    stage === 'revise'
      ? ORDER.indexOf('checks')
      : stage === 'rejected'
        ? ORDER.indexOf('approval')
        : ORDER.indexOf(stage);
  const state = (id: string): 'done' | 'active' | '' => {
    const map: Record<string, Stage> = {
      complaint: 'intake',
      intake: 'intake',
      evidence: 'evidence',
      tenancy: 'evidence',
      repairs: 'evidence',
      contacts: 'evidence',
      policy: 'policy',
      search: 'policy',
      draft: 'draft',
      checks: 'checks',
      caseworker: 'approval',
      sent: 'sent',
    };
    if (id === 'complaint') return stage === 'idle' ? '' : 'done';
    if (id === 'draft' && stage === 'revise') return 'active';
    if (id === 'sent') return stage === 'sent' ? 'done' : '';
    const i = ORDER.indexOf(map[id]);
    if (stage === 'sent' || stage === 'rejected') return i <= ORDER.indexOf('approval') ? 'done' : '';
    if (i < reached) return 'done';
    if (i === reached) return 'active';
    return '';
  };
  const edgeState = (to: Stage) => {
    const i = ORDER.indexOf(to);
    if (stage === 'idle') return '';
    if (stage === 'rejected' && to === 'sent') return '';
    if (i === reached && stage !== 'sent') return 'flow';
    return i < reached || stage === 'sent' ? 'done' : '';
  };
  const label = (n: Node) => (n.id in results ? results[n.id as keyof typeof results] : '');

  return (
    <svg
      className="cw-flow"
      viewBox="0 0 1000 330"
      role="img"
      aria-label={`The case-handling flow; current step: ${stage}`}
    >
      <defs>
        <marker
          id="cw-arrow"
          viewBox="0 0 10 10"
          refX="9"
          refY="5"
          markerWidth="7"
          markerHeight="7"
          orient="auto-start-reverse"
        >
          <path d="M0 0 L10 5 L0 10 z" className="cw-arrowhead" />
        </marker>
      </defs>

      {/* What each colour is */}
      <g className="cw-legend">
        {(
          [
            ['model', 'Azure OpenAI call'],
            ['search', 'Azure AI Search'],
            ['code', 'plain code'],
            ['person', 'person'],
            ['out', 'system of record'],
          ] as [Kind, string][]
        ).map(([k, t], i) => (
          <g key={k} className={`cw-node ${k}`} transform={`translate(${20 + i * 130} 14)`}>
            <rect width="14" height="12" rx="3" />
            <text x="20" y="10" className="cw-node-sub">
              {t}
            </text>
          </g>
        ))}
      </g>

      {EDGES.map((e) => (
        <path key={e.id} d={e.d} className={`cw-edge ${edgeState(e.to)}`} markerEnd="url(#cw-arrow)" />
      ))}
      {/* the revision loop: from the checks back to the draft */}
      <path
        d="M920 70 C 920 42, 770 42, 770 68"
        className={`cw-edge cw-loop ${stage === 'revise' ? 'flow' : revised ? 'done' : ''}`}
        markerEnd="url(#cw-arrow)"
      />
      <text x="845" y="36" textAnchor="middle" className={`cw-loop-label ${stage === 'revise' || revised ? 'on' : ''}`}>
        problems → one revision
      </text>
      {stage === 'rejected' && (
        <text x="760" y="235" textAnchor="middle" className="cw-rejected">
          ✕ rejected, not sent
        </text>
      )}

      {NODES.map((n) => (
        <g
          key={n.id}
          className={`cw-node ${n.kind} ${state(n.id)} ${n.id === 'sent' && stage === 'rejected' ? 'hidden' : ''}`}
        >
          <rect x={n.x} y={n.y} width={n.w} height={n.h} rx={n.kind === 'person' ? 30 : 10} />
          <text
            x={n.x + n.w / 2}
            y={n.y + (n.sub ? n.h / 2 - 4 : n.h / 2 + 4)}
            textAnchor="middle"
            className="cw-node-title"
          >
            {n.title}
          </text>
          {n.sub && (
            <text x={n.x + n.w / 2} y={n.y + n.h / 2 + 13} textAnchor="middle" className="cw-node-sub">
              {n.sub}
            </text>
          )}
          {label(n) && (
            <text x={n.x + n.w / 2} y={n.y + n.h + 15} textAnchor="middle" className="cw-node-result">
              {label(n)}
            </text>
          )}
          {state(n.id) === 'done' && (
            <text x={n.x + n.w - 9} y={n.y + 15} textAnchor="middle" className="cw-tick">
              ✓
            </text>
          )}
        </g>
      ))}

      {/* the audit log, filling as entries are written */}
      <g className="cw-audit-bar">
        <rect x="20" y="284" width="960" height="34" rx="8" />
        <text x="32" y="306">
          Audit log · hash-chained · {auditCount} entr{auditCount === 1 ? 'y' : 'ies'}
        </text>
        {Array.from({ length: Math.min(auditCount, 40) }, (_, i) => (
          <rect
            key={i}
            x={300 + i * 16}
            y="294"
            width="11"
            height="14"
            rx="2"
            className="cw-audit-tick"
            style={{ animationDelay: `${i * 30}ms` }}
          />
        ))}
      </g>
    </svg>
  );
}
