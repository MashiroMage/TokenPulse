'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');

async function occupyPort(port, servers) {
  const server = net.createServer(socket => socket.destroy());
  const ready = once(server, 'listening');
  server.listen(port, '127.0.0.1');
  try {
    await ready;
    servers.push(server);
  } catch (error) {
    if (error.code !== 'EADDRINUSE' && error.code !== 'EACCES') throw error;
  }
}

function launch(directory, children) {
  const child = spawn(process.execPath, ['dashboard.cjs'], { cwd: directory, windowsHide: true, env: {
    ...process.env, CODEX_HOME: path.join(directory, 'codex'), CLAUDE_CONFIG_DIR: path.join(directory, 'claude'),
    ANTIGRAVITY_HOME: path.join(directory, 'antigravity'),
  } });
  children.push(child);
  return child;
}

function readAddress(child) {
  return new Promise((resolve, reject) => {
    let output = '', errors = '';
    const timeout = setTimeout(() => reject(new Error('Dashboard startup timed out')), 12000);
    child.stderr.on('data', chunk => { errors += chunk; });
    child.stdout.on('data', chunk => {
      output += chunk;
      const match = output.match(/^Token Pulse: (http:\/\/127\.0\.0\.1:\d+)\r?\n/m);
      if (match) {
        clearTimeout(timeout);
        resolve(match[1]);
      }
    });
    child.once('error', error => {
      clearTimeout(timeout);
      reject(error);
    });
    child.once('close', code => {
      clearTimeout(timeout);
      reject(new Error(`Dashboard ${child.pid} exited before announcing its address (${code})\n${output}${errors}`));
    });
  });
}

test('keeps an OS-assigned port across restarts until it becomes unavailable', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tokenpulse-start-'));
  const servers = [], children = [];
  t.after(async () => {
    for (const child of children) {
      if (child.exitCode !== null || child.signalCode !== null || !child.pid) continue;
      const exited = once(child, 'exit');
      child.kill();
      await exited;
    }
    for (const server of servers) server.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });
  for (const file of fs.readdirSync(__dirname)) {
    if (/\.(?:c?js|html)$/.test(file) && !file.endsWith('.test.cjs')) {
      fs.copyFileSync(path.join(__dirname, file), path.join(directory, file));
    }
  }
  for (let port = 43265; port <= 43275; port++) await occupyPort(port, servers);

  const first = launch(directory, children);
  const address = await readAddress(first);
  const assignedPort = Number(new URL(address).port);
  assert.ok(assignedPort < 43265 || assignedPort > 43275);
  const instance = JSON.parse(fs.readFileSync(path.join(directory, 'data', 'server-instance.json'), 'utf8'));
  assert.equal(instance.port, assignedPort);
  assert.equal(instance.preferredPort, 43265);
  const response = await fetch(`${address}/api/health`);
  assert.equal(response.status, 200);
  const health = await response.json();
  assert.equal(health.app, 'codex-local-usage-v1');
  assert.equal(health.pid, first.pid);
  assert.equal(health.instanceId, instance.instanceId);

  const second = launch(directory, children);
  const exited = once(second, 'exit');
  assert.equal(await readAddress(second), address);
  assert.deepEqual(await exited, [0, null]);

  const stopped = once(first, 'exit');
  assert.equal((await fetch(`${address}/api/shutdown`, { method: 'POST' })).status, 200);
  assert.deepEqual(await stopped, [0, null]);
  const restarted = launch(directory, children);
  const newAddress = await readAddress(restarted);
  assert.equal(newAddress, address);
  const newHealth = await (await fetch(`${newAddress}/api/health`)).json();
  assert.equal(newHealth.pid, restarted.pid);
  assert.notEqual(newHealth.instanceId, instance.instanceId);

  const stoppedAgain = once(restarted, 'exit');
  assert.equal((await fetch(`${newAddress}/api/shutdown`, { method: 'POST' })).status, 200);
  assert.deepEqual(await stoppedAgain, [0, null]);
  await occupyPort(assignedPort, servers);
  const fallback = launch(directory, children);
  const fallbackAddress = await readAddress(fallback);
  assert.notEqual(fallbackAddress, address);
  const nextInstance = JSON.parse(fs.readFileSync(path.join(directory, 'data', 'server-instance.json'), 'utf8'));
  assert.equal(nextInstance.port, Number(new URL(fallbackAddress).port));
});
