// Renders the link preview image and the touch icon with a headless Chrome or Edge.
// Usage: npm run og
// Set BROWSER_PATH to point at a browser that is not in one of the usual places.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const publicDir = resolve(here, '../../public');

const SHOTS = [
  { source: 'og.html', out: 'og.png', width: 1200, height: 630 },
  { source: 'icon.html', out: 'apple-touch-icon.png', width: 180, height: 180 },
];

function candidates() {
  const env = process.env;
  const list = [env.BROWSER_PATH, env.CHROME_PATH];
  if (process.platform === 'win32') {
    const roots = [env['PROGRAMFILES(X86)'], env.PROGRAMFILES, env.LOCALAPPDATA];
    for (const root of roots) {
      if (!root) continue;
      list.push(join(root, 'Microsoft/Edge/Application/msedge.exe'));
      list.push(join(root, 'Google/Chrome/Application/chrome.exe'));
    }
  } else if (process.platform === 'darwin') {
    list.push('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
    list.push('/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge');
    list.push('/Applications/Chromium.app/Contents/MacOS/Chromium');
  } else {
    for (const dir of ['/usr/bin', '/usr/local/bin', '/snap/bin', '/opt/google/chrome']) {
      for (const name of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge', 'chrome']) {
        list.push(join(dir, name));
      }
    }
  }
  return list.filter(Boolean);
}

function findBrowser() {
  const found = candidates().find((path) => existsSync(path));
  if (found) return found;
  console.error('No Chrome, Chromium or Edge found. Install one, or set BROWSER_PATH to its executable.');
  process.exit(1);
}

const browser = findBrowser();
const profile = mkdtempSync(join(tmpdir(), 'rythmik-og-'));

try {
  for (const shot of SHOTS) {
    const out = join(publicDir, shot.out);
    execFileSync(
      browser,
      [
        '--headless=new',
        '--disable-gpu',
        '--hide-scrollbars',
        '--no-first-run',
        '--force-device-scale-factor=1',
        '--virtual-time-budget=4000',
        `--user-data-dir=${profile}`,
        `--window-size=${shot.width},${shot.height}`,
        `--screenshot=${out}`,
        pathToFileURL(join(here, shot.source)).href,
      ],
      { stdio: 'ignore', timeout: 60000 },
    );
    if (!existsSync(out) || statSync(out).size === 0) {
      throw new Error(`The browser did not write ${shot.out}.`);
    }
    console.log(`public/${shot.out} (${shot.width}x${shot.height})`);
  }
} finally {
  rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
}
