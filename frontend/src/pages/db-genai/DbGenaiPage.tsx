import { ExamMap } from '../claude-architect/examMap';
import { databricksExam } from '../databricks-exams/exams';

/* The exam map for the Databricks Certified Generative AI Engineer Associate, built from Databricks' exam guide (databricks-exams/). */

export default function DbGenaiPage() {
  return (
    <main className="page-db-genai">
      <ExamMap exam={databricksExam('db-genai')} />
    </main>
  );
}
