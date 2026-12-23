// First-time setup: check Node, create .env, start MongoDB and Redis, load demo data. Safe to run again.
import { execSync } from 'node:child_process';
import { copyFileSync, existsSync } from 'node:fs';

const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 22)) {
  console.error(`Node 22.22 or newer is needed. This is ${process.version}.`);
  process.exit(1);
}
if (!existsSync('.env')) {
  copyFileSync('.env.example', '.env');
  console.log('Created .env from .env.example');
}
try {
  execSync('node scripts/services.mjs', { stdio: 'inherit' });
  execSync('npm run seed', { stdio: 'inherit' });
} catch {
  console.error('Setup did not finish. Fix the problem above and run "npm run setup" again.');
  process.exit(1);
}
console.log('\nReady. Run "npm run dev", then open http://localhost:5173');
