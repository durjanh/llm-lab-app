import { ExamMap } from '../claude-architect/examMap';
import { databricksExam } from '../databricks-exams/exams';

/* The exam map for the Databricks Certified Context Engineer Associate, built from Databricks' exam guide (databricks-exams/). */

export default function DbContextPage() {
  return (
    <main className="page-db-context">
      <ExamMap exam={databricksExam('db-context')} />
    </main>
  );
}
