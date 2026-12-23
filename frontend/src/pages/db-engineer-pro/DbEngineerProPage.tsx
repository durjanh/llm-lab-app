import { ExamMap } from '../claude-architect/examMap';
import { databricksExam } from '../databricks-exams/exams';

/* The exam map for the Databricks Certified Data Engineer Professional, built from Databricks' exam guide (databricks-exams/). */

export default function DbEngineerProPage() {
  return (
    <main className="page-db-engineer-pro">
      <ExamMap exam={databricksExam('db-engineer-pro')} />
    </main>
  );
}
