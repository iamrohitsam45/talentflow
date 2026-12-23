import { escapeRegex } from '../lib/util';

/** Canonical skill name -> other ways people write it. Extend per job through JobCriteria aliases. */
const TAXONOMY: Record<string, string[]> = {
  JavaScript: ['JS', 'ECMAScript', 'ES6', 'ES2015'],
  TypeScript: ['TS'],
  React: ['React.js', 'ReactJS'],
  'React Native': ['ReactNative'],
  'Next.js': ['NextJS', 'Next JS'],
  Redux: ['Redux Toolkit', 'RTK'],
  Angular: ['AngularJS', 'Angular.js'],
  'Vue.js': ['Vue', 'VueJS'],
  'Node.js': ['Node', 'NodeJS', 'Node JS'],
  Express: ['Express.js', 'ExpressJS'],
  NestJS: ['Nest.js', 'Nest'],
  MongoDB: ['Mongo', 'Mongo DB'],
  Mongoose: [],
  PostgreSQL: ['Postgres', 'PSQL'],
  MySQL: ['My SQL'],
  SQL: ['Structured Query Language', 'T-SQL', 'PL/SQL'],
  Redis: [],
  'REST APIs': ['REST', 'RESTful', 'REST API', 'RESTful APIs', 'RESTful services'],
  GraphQL: ['Graph QL'],
  'Socket.IO': ['WebSockets', 'WebSocket', 'SocketIO'],
  AWS: ['Amazon Web Services'],
  Azure: ['Microsoft Azure'],
  'Google Cloud': ['GCP', 'Google Cloud Platform'],
  Docker: ['Containers', 'Containerization'],
  Kubernetes: ['K8s'],
  Terraform: ['Infrastructure as Code', 'IaC'],
  'CI/CD': ['CICD', 'Continuous Integration', 'Continuous Delivery', 'Continuous Deployment'],
  'GitHub Actions': [],
  Jenkins: [],
  Git: ['GitHub', 'GitLab', 'Bitbucket'],
  Python: [],
  Django: [],
  Flask: [],
  FastAPI: ['Fast API'],
  Java: [],
  'Spring Boot': ['SpringBoot', 'Spring'],
  Kotlin: [],
  Swift: [],
  SwiftUI: ['Swift UI'],
  UIKit: [],
  'C#': ['C Sharp', 'CSharp'],
  '.NET': ['DotNet', 'ASP.NET', '.NET Core'],
  'C++': ['CPP'],
  Go: ['Golang'],
  Rust: [],
  PHP: [],
  Ruby: ['Ruby on Rails', 'Rails'],
  HTML: ['HTML5'],
  CSS: ['CSS3', 'SCSS', 'Sass'],
  'Tailwind CSS': ['Tailwind', 'TailwindCSS'],
  Figma: [],
  Jest: [],
  Vitest: [],
  Playwright: [],
  Cypress: [],
  Selenium: [],
  Kafka: ['Apache Kafka'],
  RabbitMQ: ['Rabbit MQ'],
  Spark: ['Apache Spark', 'PySpark'],
  Airflow: ['Apache Airflow'],
  Snowflake: [],
  dbt: ['data build tool'],
  Databricks: [],
  Tableau: [],
  'Power BI': ['PowerBI'],
  'Machine Learning': ['ML'],
  TensorFlow: ['Tensor Flow'],
  PyTorch: ['Torch'],
  Linux: ['Unix'],
  Agile: ['Scrum', 'Kanban'],
  Accessibility: ['a11y', 'WCAG'],
};
export const KNOWN_SKILLS = Object.keys(TAXONOMY);
const canonicalByName = new Map(
  Object.entries(TAXONOMY).flatMap(([c, aliases]) => [c, ...aliases].map((n) => [n.toLowerCase(), c] as const)),
);
export const canonicalSkill = (name: string): string => canonicalByName.get(name.trim().toLowerCase()) ?? name.trim();
export function aliasesFor(skill: string): string[] {
  const canonical = canonicalSkill(skill);
  return [canonical, ...(TAXONOMY[canonical] ?? [])].filter((a) => a.toLowerCase() !== skill.trim().toLowerCase());
}

/** Everyday words that would match too easily. These must appear exactly as written here. */
const CASE_SENSITIVE = new Set([
  'Go',
  'Express',
  'Swift',
  'Spring',
  'Rust',
  'Ruby',
  'Rails',
  'Nest',
  'Node',
  'REST',
  'Containers',
  'Torch',
  'Spark',
  'Git',
  'ML',
  'TS',
  'JS',
]);

/** Whole-term match that understands names such as C++, C#, .NET and Node.js. */
export function termPattern(term: string): RegExp {
  const flags = CASE_SENSITIVE.has(term) ? '' : 'i';
  return new RegExp(`(?<![\\w+#.])${escapeRegex(term).replace(/\\? /g, '\\s+')}(?![\\w+#]|\\.\\w)`, flags);
}
