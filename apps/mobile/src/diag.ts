import { AppState, Platform, Share } from 'react-native';
import { documentDirectory, readAsStringAsync, writeAsStringAsync } from 'expo-file-system/legacy';
import * as Updates from 'expo-updates';

/**
 * D294: a small diagnostic log kept on the phone (nothing is sent anywhere on its own).
 * It records what the app was doing (screens opened, pop-ups shown, pickers started and
 * finished, errors, and any time the app's code stopped responding for 3+ seconds), so when
 * something freezes there is a trail to read. Account → "Send diagnostics" shares it.
 * It never records what people typed, their location, tokens or any other personal data.
 */

const MAX_LINES = 400;
const FILE = `${documentDirectory ?? ''}jaxside-diagnostics.log`;
const BLOCK_MS = 3000;

let lines: string[] = [];
let previous = '';
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let started = false;

function save() {
  saveTimer = null;
  if (!documentDirectory) return;
  void writeAsStringAsync(FILE, lines.join('\n')).catch(() => undefined);
}

/** Adds one line (kept to a short, plain description). */
export function log(tag: string, message = '') {
  const line = `${new Date().toISOString().slice(11, 23)} ${tag} ${message}`.trim().slice(0, 300);
  lines.push(line);
  if (lines.length > MAX_LINES) lines = lines.slice(-MAX_LINES);
  if (!saveTimer) saveTimer = setTimeout(save, 800);
}

/** Start once, early: error hooks, app foreground/background, and the "code stopped" watchdog. */
export function startDiagnostics() {
  if (started) return;
  started = true;
  if (documentDirectory) {
    void readAsStringAsync(FILE)
      .then((t) => {
        previous = t;
      })
      .catch(() => undefined);
  }
  log('start', `${Platform.OS} ${String(Platform.Version)}`);

  const g = globalThis as unknown as {
    ErrorUtils?: {
      getGlobalHandler: () => (e: unknown, fatal?: boolean) => void;
      setGlobalHandler: (h: (e: unknown, fatal?: boolean) => void) => void;
    };
  };
  const old = g.ErrorUtils?.getGlobalHandler();
  g.ErrorUtils?.setGlobalHandler((e, fatal) => {
    log(fatal ? 'FATAL' : 'error', e instanceof Error ? `${e.name}: ${e.message}` : String(e));
    if (saveTimer) clearTimeout(saveTimer);
    save();
    old?.(e, fatal);
  });

  const realError = console.error;
  console.error = (...args: unknown[]) => {
    log('console.error', args.map((a) => (a instanceof Error ? a.message : String(a))).join(' '));
    realError(...args);
  };

  AppState.addEventListener('change', (s) => {
    log('app', s);
    if (s !== 'active') {
      if (saveTimer) clearTimeout(saveTimer);
      save();
    }
  });

  // If this timer fires 3+ seconds late, the app's code was stuck (a real freeze, not a lost tap).
  let last = Date.now();
  setInterval(() => {
    const now = Date.now();
    if (now - last > BLOCK_MS && AppState.currentState === 'active') {
      log('JS-BLOCKED', `${now - last} ms with no response`);
    }
    last = now;
  }, 1000);
}

export function diagnosticsText(): string {
  const head = [
    'JaxSide diagnostics',
    `${Platform.OS} ${String(Platform.Version)}`,
    `runtime ${Updates.runtimeVersion ?? '?'} · update ${Updates.updateId ?? 'built-in'} · channel ${Updates.channel ?? '?'}`,
    '',
  ];
  const before = previous ? ['--- previous run ---', previous, ''] : [];
  return [...head, ...before, '--- this run ---', ...lines].join('\n');
}

export async function shareDiagnostics() {
  if (saveTimer) clearTimeout(saveTimer);
  save();
  await Share.share({ message: diagnosticsText(), title: 'JaxSide diagnostics' });
}
