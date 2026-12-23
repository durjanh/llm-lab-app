import { ExamMap } from '../claude-architect/examMap';
import { databricksExam } from '../databricks-exams/exams';

/* The exam map for the Databricks Certified Data Engineer Associate, built from Databricks' exam guide (databricks-exams/). */

export default function DbEngineerPage() {
  return (
    <main className="page-db-engineer">
      <ExamMap exam={databricksExam('db-engineer')} />
    </main>
  );
}
