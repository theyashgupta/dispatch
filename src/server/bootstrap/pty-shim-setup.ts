import fsp from "node:fs/promises";
import writeFileAtomic from "write-file-atomic";
import { run } from "../shared/exec/index.js";
import { DISPATCH_DIR, PTY_SHIM_PATH } from "../shared/config/index.js";

const PTY_SHIM_SCRIPT = String.raw`#!/usr/bin/env python3
import os, sys, pty, select, signal, fcntl, termios, tty, struct, time

MARKERS = (b'\x1b[?2026h', b'\x1b[?2026l')
PREFIX = b'\x1b[?2026'
IDLE_FLUSH_S = 0.5

pid, master = pty.fork()
if pid == 0:
    os.execvp(sys.argv[1], sys.argv[1:])

def sync_size(*_):
    try:
        w = fcntl.ioctl(0, termios.TIOCGWINSZ, b'\0' * 8)
        fcntl.ioctl(master, termios.TIOCSWINSZ, w)
    except OSError:
        pass
signal.signal(signal.SIGWINCH, sync_size)
sync_size()

def write_all(fd, data):
    while data:
        try:
            n = os.write(fd, data)
        except InterruptedError:
            continue
        except OSError:
            return
        if n <= 0:
            return
        data = data[n:]

old = None
try:
    old = termios.tcgetattr(0); tty.setraw(0)
except termios.error:
    pass

def resume(*_):
    prev = signal.signal(signal.SIGTTOU, signal.SIG_IGN)
    try:
        if os.tcgetpgrp(0) != os.getpgrp(): return
        tty.setraw(0, termios.TCSANOW)
        w = fcntl.ioctl(0, termios.TIOCGWINSZ, b'\0' * 8)
        rows, cols = struct.unpack('HHHH', w)[:2]
        fcntl.ioctl(master, termios.TIOCSWINSZ, struct.pack('HHHH', max(rows - 1, 1), cols, 0, 0))
        time.sleep(0.1)
        sync_size()
    except (OSError, termios.error):
        pass
    finally:
        signal.signal(signal.SIGTTOU, prev)
if old is not None: signal.signal(signal.SIGCONT, resume)

pending = b''
try:
    while True:
        r, _, _ = select.select([0, master], [], [], IDLE_FLUSH_S)
        if not r:
            if pending: write_all(1, pending); pending = b''
            continue
        if 0 in r:
            try: d = os.read(0, 65536)
            except OSError: d = b''
            if not d: break
            write_all(master, d)
        if master in r:
            try: d = os.read(master, 65536)
            except OSError: d = b''
            if not d:
                if pending: write_all(1, pending); pending = b''
                break
            d = pending + d
            for m in MARKERS: d = d.replace(m, b'')
            pending = b''
            for i in range(min(len(PREFIX), len(d)), 0, -1):
                if d.endswith(PREFIX[:i]):
                    pending = d[-i:]; d = d[:-i]; break
            if d: write_all(1, d)
finally:
    if old is not None: termios.tcsetattr(0, termios.TCSADRAIN, old)

try:
    _, status = os.waitpid(pid, 0)
    code = os.waitstatus_to_exitcode(status)
    sys.exit(128 - code if code < 0 else code)
except ChildProcessError:
    sys.exit(0)
`;

/** (Re)write `~/.dispatch/pty-shim.py` at boot, or remove it when python3 is broken. See docs/adr/pty-output.md. */
export async function installPtyShim(): Promise<void> {
  try {
    await run("python3", ["-c", "pass"], { timeout: 5000 });
  } catch {
    await fsp.rm(PTY_SHIM_PATH, { force: true });
    console.warn(
      "[pty-shim] python3 unavailable, claude panes spawn unwrapped and mobile scrollback degrades to the visible screen",
    );
    return;
  }
  await fsp.mkdir(DISPATCH_DIR, { recursive: true, mode: 0o700 });
  await writeFileAtomic(PTY_SHIM_PATH, PTY_SHIM_SCRIPT, { mode: 0o755 });
  await fsp.chmod(PTY_SHIM_PATH, 0o755);
}
