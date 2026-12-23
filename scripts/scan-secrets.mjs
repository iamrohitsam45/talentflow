// Fails if a tracked file looks like it holds a credential. Run by the pre-commit hook and CI.
import { execSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';

const RULES = [
  ['AWS access key', /\b(AKIA|ASIA)[0-9A-Z]{16}\b/],
  ['Private key', /-----BEGIN (RSA |EC |OPENSSH |PGP )?PRIVATE KEY/],
  ['Clerk secret key', /\bsk_(live|test)_[A-Za-z0-9]{20,}/],
  ['Anthropic key', /\bsk-ant-[A-Za-z0-9_-]{20,}/],
  ['OpenAI key', /\bsk-(proj-)?[A-Za-z0-9_-]{32,}/],
  ['Webhook secret', /\bwhsec_[A-Za-z0-9+/=]{24,}/],
  ['GitHub token', /\bgh[pousr]_[A-Za-z0-9]{36,}/],
  ['MongoDB URL with a password', /mongodb(\+srv)?:\/\/[^\s:/<$]+:[^\s@<$]{4,}@/],
];
const files = execSync('git ls-files -z --cached --others --exclude-standard').toString().split('\0').filter(Boolean);
let found = 0;
for (const file of files) {
  if (/^\.env(\.|$)/.test(file) && file !== '.env.example') {
    console.error(`${file}: environment files must not be committed`);
    found++;
  }
  if (/package-lock\.json$|\.(png|jpg|jpeg|woff2?|ico)$/.test(file) || statSync(file).size > 2_000_000) continue;
  readFileSync(file, 'utf8')
    .split('\n')
    .forEach((line, i) => {
      for (const [name, re] of RULES)
        if (re.test(line)) {
          console.error(`${file}:${i + 1}: ${name}`);
          found++;
        }
    });
}
if (found) process.exit(1);
console.log(`No secrets found in ${files.length} files.`);
