/**
 * Makes sure MongoDB and Redis are ready before anything else starts.
 *   node scripts/services.mjs          check, and start what is missing (Docker first, then installed programs)
 *   node scripts/services.mjs --stop   stop what this script started
 * Servers you already run are never stopped or changed. Only addresses on this machine are started.
 */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import { parseEnv } from 'node:util';
import { Redis } from 'ioredis';
import mongoose from 'mongoose';

const root = path.resolve(import.meta.dirname, '..');
const data = path.join(root, '.data');
const envFile = path.join(root, '.env');
const fromFile = existsSync(envFile) ? parseEnv(readFileSync(envFile, 'utf8')) : {};
const setting = (name, fallback) => process.env[name] || fromFile[name] || fallback;
const OWN_MONGO_PORT = 27117;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const isLocal = (host) => ['localhost', '127.0.0.1', '[::1]'].includes(host);
/** Never print a password from a connection string. */
const show = (uri) => uri.replace(/\/\/[^@/]*@/, '//').split('?')[0];

export async function checkRedis(url) {
  const client = new Redis(url, { lazyConnect: true, retryStrategy: () => null, connectTimeout: 3000 });
  client.on('error', () => {});
  try {
    await client.connect();
    await client.ping();
    return 'ready';
  } catch {
    return 'down';
  } finally {
    client.disconnect();
  }
}
/** `standalone` answers normally but cannot run transactions, which fails much later and confusingly. */
export async function checkMongo(uri) {
  let connection;
  try {
    connection = await mongoose.createConnection(uri, { serverSelectionTimeoutMS: 3000 }).asPromise();
    const admin = connection.db.admin();
    const [hello, build] = [await admin.command({ hello: 1 }), await admin.command({ buildInfo: 1 })];
    if (Number(build.version.split('.')[0]) < 7) return 'old';
    if (!hello.setName && hello.msg !== 'isdbgrid') return 'standalone';
    return hello.isWritablePrimary ? 'ready' : 'starting';
  } catch (e) {
    return /auth/i.test(e.message) ? 'auth' : 'down';
  } finally {
    await connection?.close();
  }
}
async function until(check, ok = 'ready', seconds = 40) {
  for (let i = 0; i < seconds * 2; i++) {
    if ((await check()) === ok) return true;
    await wait(500);
  }
  return false;
}
const portFree = (port) =>
  new Promise((resolve) => {
    const probe = createServer().once('error', () => resolve(false));
    probe.listen(port, '127.0.0.1', () => probe.close(() => resolve(true)));
  });
function dockerRunning() {
  try {
    execFileSync('docker', ['info'], { stdio: 'ignore', timeout: 10_000 });
    execFileSync('docker', ['compose', 'version'], { stdio: 'ignore', timeout: 10_000 });
    return true;
  } catch {
    return false;
  }
}
/** Homebrew does not link versioned formulas, so its folders are searched as well as PATH. */
function findProgram(name) {
  const folders = (process.env.PATH ?? '').split(path.delimiter);
  for (const opt of ['/opt/homebrew/opt', '/usr/local/opt'])
    if (existsSync(opt))
      for (const f of readdirSync(opt))
        if (/^(mongodb-community|redis)/.test(f)) folders.push(path.join(opt, f, 'bin'));
  return folders.map((f) => path.join(f, name)).find((f) => existsSync(f));
}
function startProgram(name, program, args) {
  mkdirSync(path.join(data, name), { recursive: true });
  const log = openSync(path.join(data, `${name}.log`), 'a');
  const child = spawn(program, args, { detached: true, stdio: ['ignore', log, log], cwd: path.join(data, name) });
  child.on('error', () => {});
  writeFileSync(path.join(data, `${name}.pid`), String(child.pid));
  child.unref();
}
const compose = (service, env = {}) =>
  execFileSync('docker', ['compose', 'up', '-d', '--wait', service], {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, ...env },
  });

async function startRedis(url, docker) {
  const port = new URL(url).port || '6379';
  if (docker) {
    try {
      compose('redis', { REDIS_PORT: port });
      return until(() => checkRedis(url));
    } catch {
      console.warn('Docker could not start Redis. Trying an installed copy.');
    }
  }
  const program = findProgram('redis-server');
  if (!program) return false;
  startProgram('redis', program, [
    '--port',
    port,
    '--bind',
    '127.0.0.1',
    '--appendonly',
    'yes',
    '--maxmemory-policy',
    'noeviction',
  ]);
  return until(() => checkRedis(url), 'ready', 15);
}
async function startMongo(uri, docker) {
  const port = new URL(uri).port || '27017';
  if (docker) {
    try {
      compose('mongo', { MONGO_PORT: port });
      return until(() => checkMongo(uri));
    } catch {
      console.warn('Docker could not start MongoDB. Trying an installed copy.');
    }
  }
  const program = findProgram('mongod');
  if (!program) return false;
  startProgram('mongo', program, [
    '--replSet',
    'rs0',
    '--port',
    port,
    '--bind_ip',
    '127.0.0.1',
    '--dbpath',
    path.join(data, 'mongo'),
  ]);
  const direct = `mongodb://127.0.0.1:${port}/?directConnection=true`;
  if (!(await until(async () => ((await checkMongo(direct)) === 'down' ? 'down' : 'up'), 'up', 20))) return false;
  const connection = await mongoose.createConnection(direct, { serverSelectionTimeoutMS: 5000 }).asPromise();
  try {
    await connection.db
      .admin()
      .command({ replSetInitiate: { _id: 'rs0', members: [{ _id: 0, host: `127.0.0.1:${port}` }] } });
  } catch (e) {
    if (e.codeName !== 'AlreadyInitialized') throw e;
  } finally {
    await connection.close();
  }
  return until(() => checkMongo(uri));
}
const withPort = (uri, port) => uri.replace(/^(mongodb:\/\/)([^/?]+)/, `$1localhost:${port}`);
function saveMongoUri(uri) {
  const line = `MONGODB_URI=${uri}`;
  const text = existsSync(envFile) ? readFileSync(envFile, 'utf8') : '';
  writeFileSync(
    envFile,
    /^MONGODB_URI=.*$/m.test(text) ? text.replace(/^MONGODB_URI=.*$/m, () => line) : `${text}\n${line}\n`,
  );
}

function help(missing) {
  const formulas = missing.map((m) => (m === 'Redis' ? 'redis' : 'mongodb-community'));
  const lines = [
    '',
    `${missing.join(' and ')} ${missing.length > 1 ? 'are' : 'is'} not running, and could not be started automatically.`,
    '',
    'Option 1, Docker: open Docker Desktop, wait until it says it is running, then run this again.',
    '',
    'Option 2, without Docker (macOS with Homebrew):',
    ...(formulas.includes('mongodb-community') ? ['  brew tap mongodb/brew'] : []),
    `  brew install ${formulas.join(' ')}`,
    '  then run this again. You do not need to start them yourself.',
    ...(existsSync(data) ? ['', 'If they are installed, the reason is in the .log files in the .data folder.'] : []),
    '',
  ];
  console.error(lines.join('\n'));
}

export async function ensureServices() {
  let mongoUri = setting('MONGODB_URI', 'mongodb://localhost:27017/talentflow?replicaSet=rs0&directConnection=true');
  const redisUrl = setting('REDIS_URL', 'redis://localhost:6379');
  const needsRedis = Boolean(redisUrl);
  const [firstLook, redis] = await Promise.all([checkMongo(mongoUri), needsRedis ? checkRedis(redisUrl) : 'ready']);
  const mongo =
    firstLook === 'starting' && (await until(() => checkMongo(mongoUri), 'ready', 15)) ? 'ready' : firstLook;
  if (mongo === 'ready' && redis === 'ready') return true;

  const mongoIsLocal = !mongoUri.startsWith('mongodb+srv:') && isLocal(new URL(mongoUri).hostname);
  if (mongo !== 'ready' && (!mongoIsLocal || mongo === 'auth')) {
    console.error(
      `\nCannot use MongoDB at ${show(mongoUri)}: ${mongo === 'auth' ? 'the user name or password was refused' : 'it did not answer'}.\nCheck MONGODB_URI in .env, and the network access list if this is Atlas.\n`,
    );
    return false;
  }
  if (redis !== 'ready' && !isLocal(new URL(redisUrl).hostname)) {
    console.error('\nRedis did not answer. Check REDIS_URL in .env.\n');
    return false;
  }

  const docker = dockerRunning();
  const missing = [];
  if (redis !== 'ready') {
    console.log('Starting Redis...');
    if (!(await startRedis(redisUrl, docker))) missing.push('Redis');
  }
  if (mongo !== 'ready') {
    if (mongo !== 'down') {
      const why = mongo === 'old' ? 'is older than version 7' : 'is not a replica set, so it cannot run transactions';
      console.log(
        `The MongoDB at ${show(mongoUri)} ${why}. It is left alone, and TalentFlow uses its own on port ${OWN_MONGO_PORT}.`,
      );
      mongoUri = withPort(mongoUri, OWN_MONGO_PORT);
      if ((await checkMongo(mongoUri)) !== 'ready' && !(await portFree(OWN_MONGO_PORT))) {
        console.error(`Port ${OWN_MONGO_PORT} is used by something else. Set MONGODB_URI in .env to a free port.`);
        return false;
      }
    }
    const ok =
      (await checkMongo(mongoUri)) === 'ready' ||
      (console.log('Starting MongoDB...'), await startMongo(mongoUri, docker));
    if (!ok) missing.push('MongoDB');
    else if (mongo !== 'down') {
      saveMongoUri(mongoUri);
      console.log('Updated MONGODB_URI in .env.');
    }
  }
  if (missing.length) {
    help(missing);
    return false;
  }
  console.log('MongoDB and Redis are ready.');
  return true;
}

function stop() {
  for (const name of ['redis', 'mongo']) {
    const file = path.join(data, `${name}.pid`);
    if (!existsSync(file)) continue;
    const pid = readFileSync(file, 'utf8').trim();
    try {
      // The number may have been reused since, so check that it is still our server.
      const command = execFileSync('ps', ['-p', pid, '-o', 'command=']).toString();
      if (/redis-server|mongod/.test(command)) process.kill(Number(pid), 'SIGTERM');
    } catch {
      // Already stopped.
    }
    rmSync(file);
    console.log(`Stopped ${name}.`);
  }
  if (dockerRunning()) execFileSync('docker', ['compose', 'down'], { cwd: root, stdio: 'inherit' });
}

if (process.argv[1] === import.meta.filename) {
  if (process.argv.includes('--stop')) stop();
  else process.exit((await ensureServices()) ? 0 : 1);
}
