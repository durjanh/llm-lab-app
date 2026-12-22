import { mulberry32 } from '@/lib/random';
import type { Tables } from './kql';

/* Telemetry for the page when there is no backend to trace, as on the public site: two hours of an answer API in front
   of retrieval and a model endpoint, with a burst of model failures and one slow spell. Invented, and the same on every
   visit. Run the backend and the page shows your own instead. */

const hex = (r: () => number, n: number) => Array.from({ length: n }, () => Math.floor(r() * 16).toString(16)).join('');

export function sampleTables(now: number): Tables {
  const r = mulberry32(7);
  const tables: Tables = { AppRequests: [], AppDependencies: [], AppExceptions: [], AppMetrics: [] };
  const role = 'llm-lab-backend';
  for (let i = 0; i < 360; i++) {
    const start = now - 7_200_000 + i * 20_000 + r() * 15_000;
    const minutesAgo = (now - start) / 60_000;
    const op = hex(r, 32);
    const model = r() < 0.7 ? 'stub-small' : 'stub-large';
    const burst = minutesAgo > 38 && minutesAgo < 50; // the model endpoint fails for a while
    const fails = r() < (burst ? 0.45 : 0.02);
    const slow = minutesAgo > 85 && minutesAgo < 95 && r() < 0.5;
    const retrieval = (slow ? 1500 : 20) + r() * 40;
    const call = (model === 'stub-large' ? 120 : 60) + r() * 60;
    const answer = { id: hex(r, 16), ms: retrieval + call + 10 + r() * 10 };
    const at = (offset: number) => new Date(start + offset);
    tables.AppRequests.push({
      TimeGenerated: at(0),
      Id: answer.id,
      OperationId: op,
      ParentId: '',
      Name: 'POST /telemetry/answer',
      Success: !fails,
      DurationMs: answer.ms,
      ResultCode: fails ? '502' : '200',
      AppRoleName: role,
      Properties: { 'http.route': '/telemetry/answer' },
    });
    const hop = hex(r, 16);
    tables.AppDependencies.push(
      {
        TimeGenerated: at(2),
        Id: hop,
        OperationId: op,
        ParentId: answer.id,
        Name: 'POST /api/telemetry/retrieve',
        Target: 'retrieval',
        DependencyType: 'HTTP',
        Success: true,
        DurationMs: retrieval + 4,
        ResultCode: '200',
        AppRoleName: role,
        Properties: {},
      },
      {
        TimeGenerated: at(retrieval + 8),
        Id: hex(r, 16),
        OperationId: op,
        ParentId: answer.id,
        Name: `chat ${model}`,
        Target: 'model-endpoint',
        DependencyType: 'GenAI',
        Success: !fails,
        DurationMs: call,
        ResultCode: fails ? 'error' : '',
        AppRoleName: role,
        Properties: { 'gen_ai.request.model': model },
      },
    );
    const served = hex(r, 16);
    tables.AppRequests.push({
      TimeGenerated: at(3),
      Id: served,
      OperationId: op,
      ParentId: hop,
      Name: 'POST /telemetry/retrieve',
      Success: true,
      DurationMs: retrieval,
      ResultCode: '200',
      AppRoleName: role,
      Properties: {},
    });
    tables.AppDependencies.push({
      TimeGenerated: at(4),
      Id: hex(r, 16),
      OperationId: op,
      ParentId: served,
      Name: 'retrieve',
      Target: 'retrieve',
      DependencyType: 'InProc',
      Success: true,
      DurationMs: retrieval - 2,
      ResultCode: '',
      AppRoleName: role,
      Properties: { 'app.top_k': 5 },
    });
    if (fails)
      tables.AppExceptions.push({
        TimeGenerated: at(answer.ms),
        OperationId: op,
        OperationName: 'POST /telemetry/answer',
        ExceptionType: 'ModelUnavailable',
        ProblemId: `ModelUnavailable at chat ${model}`,
        AppRoleName: role,
      });
    else
      tables.AppMetrics.push({
        TimeGenerated: at(answer.ms),
        Name: 'answers_served',
        Sum: 1,
        Properties: { model },
        AppRoleName: role,
      });
  }
  return tables;
}
