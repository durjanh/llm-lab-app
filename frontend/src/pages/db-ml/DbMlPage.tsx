import { ExamMap } from '../claude-architect/examMap';
import { databricksExam } from '../databricks-exams/exams';

/* The exam map for the Databricks Certified Machine Learning Associate, built from Databricks' exam guide (databricks-exams/). */

export default function DbMlPage() {
  return (
    <main className="page-db-ml">
      <ExamMap exam={databricksExam('db-ml')} />
    </main>
  );
}
