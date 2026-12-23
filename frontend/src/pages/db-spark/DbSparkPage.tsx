import { ExamMap } from '../claude-architect/examMap';
import { databricksExam } from '../databricks-exams/exams';

/* The exam map for the Databricks Certified Associate Developer for Apache Spark, built from Databricks' exam guide (databricks-exams/). */

export default function DbSparkPage() {
  return (
    <main className="page-db-spark">
      <ExamMap exam={databricksExam('db-spark')} />
    </main>
  );
}
