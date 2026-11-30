import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';

const CHROME = process.env.CHROME_BIN ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const TIMEOUT_MS = 25_000;

/**
 * Screenshots a URL with the installed Chrome (headless, throwaway profile).
 * Renders one at a time, in call order. Without Chrome every render resolves
 * false and a single warning is logged.
 */
export class PreviewRenderer {
  private chain: Promise<unknown> = Promise.resolve();
  private warned = false;

  available(): boolean {
    if (existsSync(CHROME)) return true;
    if (!this.warned) {
      this.warned = true;
      console.warn(`[preview] Chrome not found at ${CHROME}; AI screen previews are off (set CHROME_BIN).`);
    }
    return false;
  }

  render(url: string, outFile: string): Promise<boolean> {
    const job = this.chain.then(() => this.run(url, outFile));
    this.chain = job.catch(() => {});
    return job;
  }

  private run(url: string, outFile: string): Promise<boolean> {
    if (!this.available()) return Promise.resolve(false);
    const profile = mkdtempSync(`${tmpdir()}/oura-preview-`);
    const args = [
      '--headless=new',
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--disable-background-networking',
      '--disable-sync',
      '--mute-audio',
      '--hide-scrollbars',
      '--force-device-scale-factor=1',
      '--window-size=1280,720',
      '--virtual-time-budget=2500',
      `--screenshot=${outFile}`,
      url,
    ];
    return new Promise((resolve) => {
      const child = spawn(CHROME, args, { stdio: 'ignore' });
      const timer = setTimeout(() => child.kill('SIGKILL'), TIMEOUT_MS);
      const done = () => {
        clearTimeout(timer);
        rmSync(profile, { recursive: true, force: true });
        let ok = false;
        try {
          ok = statSync(outFile).size > 0;
        } catch {}
        resolve(ok);
      };
      child.on('error', (e) => {
        console.warn('[preview] chrome failed:', e.message);
        done();
      });
      child.on('close', done);
    });
  }
}
