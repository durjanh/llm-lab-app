import { ExamMap } from '../claude-architect/examMap';
import { databricksExam } from '../databricks-exams/exams';

/* The exam map for the Databricks Certified Machine Learning Professional, built from Databricks' exam guide (databricks-exams/). */

export default function DbMlProPage() {
  return (
    <main className="page-db-ml-pro">
      <ExamMap exam={databricksExam('db-ml-pro')} />
    </main>
  );
}
