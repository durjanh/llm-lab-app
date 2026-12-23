import { ExamMap } from '../claude-architect/examMap';
import { databricksExam } from '../databricks-exams/exams';

/* The exam map for the Databricks Certified Data Analyst Associate, built from Databricks' exam guide (databricks-exams/). */

export default function DbAnalystPage() {
  return (
    <main className="page-db-analyst">
      <ExamMap exam={databricksExam('db-analyst')} />
    </main>
  );
}
