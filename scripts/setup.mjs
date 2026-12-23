// First-time setup: check Node, create .env, start MongoDB and Redis, load demo data.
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
const run = (c) => execSync(c, { stdio: 'inherit' });
try {
  run('docker compose up -d --wait mongo redis');
} catch {
  console.error(
    '\nCould not start MongoDB and Redis. Start Docker Desktop and run this again, or set MONGODB_URI and REDIS_URL in .env to your own servers.',
  );
  process.exit(1);
}
run('npm run seed');
console.log('\nReady. Run "npm run dev", then open http://localhost:5173');
