import { execFile, spawn, type ChildProcess } from 'child_process';

function run(command: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(command, args, { timeout: 1500, windowsHide: true }, (error, stdout) => {
      if (error) reject(error);
      else resolve(String(stdout));
    });
  });
}

// Persistent Windows foreground-window helper so Add-Type (csc.exe) compiles
// once per session instead of spawning PowerShell + compiling C# every 800 ms.
let winHelper: ChildProcess | null = null;
let winBuffer = '';
let winPending: { resolve: (name: string | null) => void; timer: ReturnType<typeof setTimeout> } | null = null;

function killWinHelper() {
  if (winPending) {
    clearTimeout(winPending.timer);
    winPending.resolve(null);
    winPending = null;
  }
  if (winHelper) {
    try { winHelper.kill(); } catch {}
    winHelper = null;
  }
  winBuffer = '';
}

function ensureWinHelper(): ChildProcess | null {
  if (winHelper && !winHelper.killed && winHelper.exitCode === null) return winHelper;
  const script = [
    'Add-Type -Name Win -Namespace Smoothy -MemberDefinition \'[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow(); [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);\';',
    'while (($line = [Console]::In.ReadLine()) -ne $null) {',
    '  $h = [Smoothy.Win]::GetForegroundWindow();',
    '  $p = 0; [void][Smoothy.Win]::GetWindowThreadProcessId($h, [ref]$p);',
    '  $name = "";',
    '  if ($p -gt 0) { $proc = Get-Process -Id $p -ErrorAction SilentlyContinue; if ($proc) { $name = $proc.ProcessName } }',
    '  [Console]::Out.WriteLine($name);',
    '}'
  ].join(' ');
  try {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    winHelper = child;
    winBuffer = '';
    child.stdout?.on('data', (chunk: Buffer) => {
      winBuffer += chunk.toString('utf8');
      const idx = winBuffer.indexOf('\n');
      if (idx === -1) return;
      const line = winBuffer.slice(0, idx).trim();
      winBuffer = winBuffer.slice(idx + 1);
      if (winPending) {
        const pending = winPending;
        winPending = null;
        clearTimeout(pending.timer);
        pending.resolve(line || null);
      }
    });
    child.on('exit', () => {
      if (winHelper === child) winHelper = null;
      if (winPending) {
        const pending = winPending;
        winPending = null;
        clearTimeout(pending.timer);
        pending.resolve(null);
      }
    });
    child.on('error', () => {
      if (winHelper === child) killWinHelper();
    });
    return child;
  } catch {
    return null;
  }
}

function getWinFrontmostAppName(): Promise<string | null> {
  if (winPending) return Promise.resolve(null);
  const child = ensureWinHelper();
  if (!child?.stdin || child.stdin.destroyed) return Promise.resolve(null);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      if (winPending?.resolve === resolve) winPending = null;
      resolve(null);
    }, 1500);
    winPending = { resolve, timer };
    try {
      child.stdin!.write('\n');
    } catch {
      killWinHelper();
    }
  });
}

export function disposeFrontmostWatcher(): void {
  killWinHelper();
}

/**
 * Name of the app that currently has keyboard focus, or null when it cannot be
 * determined. Supports macOS (lsappinfo) and Windows (GetForegroundWindow);
 * callers must treat null as "unknown" and fail open.
 */
export async function getFrontmostAppName(): Promise<string | null> {
  if (process.platform === 'darwin') {
    try {
      // Single-process fast path: visibleProcessList lists the frontmost app first
      // with its name inline (e.g. `ASN:0x0-0x2b02b-"Adobe_Premiere": ...`).
      const visible = await run('lsappinfo', ['visibleProcessList']);
      const visibleMatch = visible.match(/ASN:[^-\s]+-"([^"]+)"/);
      if (visibleMatch) return visibleMatch[1];

      const front = (await run('lsappinfo', ['front'])).trim();
      if (!front.startsWith('ASN:')) return null;
      const info = await run('lsappinfo', ['info', '-only', 'name', front]);
      const display = info.match(/"LSDisplayName"\s*=\s*"([^"]*)"/);
      if (display) return display[1];
      const first = info.match(/"([^"]+)"/);
      return first ? first[1] : null;
    } catch {
      return null;
    }
  }
  if (process.platform === 'win32') {
    return getWinFrontmostAppName();
  }
  return null;
}

/** True when ShortsCuts keys should be active for this frontmost app name. */
export function shortcutsAllowedFor(name: string | null): boolean {
  if (!name) return true;
  return /premiere/i.test(name) || /smoothy/i.test(name) || /^electron$/i.test(name);
}
