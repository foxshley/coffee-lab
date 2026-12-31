import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const DEFAULT_CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const MAX_DIAGNOSTIC_CHARS = 16_384;

/** Start an isolated, sandboxed browser and retain only bounded launch diagnostics. */
export async function launchChrome({ softwareGL = false } = {}) {
  const profile = await mkdtemp(join(tmpdir(), 'coffee-lab-chrome-'));
  const executable = process.env.CHROME_BIN ?? DEFAULT_CHROME;
  const chrome = spawn(
    executable,
    [
      '--headless=new',
      '--remote-debugging-port=0',
      '--remote-debugging-address=127.0.0.1',
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--disable-extensions',
      '--disable-background-networking',
      ...(softwareGL ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : []),
      'about:blank'
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] }
  );

  let stderr = '';
  let launchError;
  let closed = false;

  chrome.stderr.setEncoding('utf8');
  chrome.stderr.on('data', (chunk) => {
    stderr = (stderr + chunk).slice(-MAX_DIAGNOSTIC_CHARS);
  });
  chrome.on('error', (error) => {
    launchError = error;
  });

  const exited = new Promise((done) => {
    chrome.once('close', () => {
      closed = true;
      done();
    });
  });

  function launchFailure(message) {
    // Remove terminal control characters before displaying browser diagnostics.
    const diagnostic = stderr.replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '').trim();
    return new Error(diagnostic ? `${message}\nChrome stderr:\n${diagnostic}` : message);
  }

  async function waitForPort(timeoutMs) {
    const deadline = performance.now() + timeoutMs;

    while (performance.now() < deadline) {
      if (launchError) throw launchFailure(`Could not start Chrome: ${launchError.message}`);

      if (closed || chrome.exitCode !== null || chrome.signalCode !== null) {
        await Promise.race([exited, sleep(200)]);
        throw launchFailure(
          `Chrome exited before startup (code ${chrome.exitCode}, signal ${chrome.signalCode})`
        );
      }

      const file = await readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch((error) => {
        if (error.code === 'ENOENT') return '';
        throw error;
      });
      const port = Number(file.split('\n')[0]);

      if (Number.isInteger(port) && port > 0 && port <= 65535) return port;
      await sleep(80);
    }

    throw launchFailure('Timed out waiting for isolated Chrome startup.');
  }

  async function close() {
    if (!closed && !launchError) {
      chrome.kill('SIGTERM');
      await Promise.race([exited, sleep(2500)]);
      if (!closed) {
        chrome.kill('SIGKILL');
        await Promise.race([exited, sleep(1000)]);
      }
    }

    await rm(profile, { recursive: true, force: true, maxRetries: 3 });
  }

  return { waitForPort, close };
}
