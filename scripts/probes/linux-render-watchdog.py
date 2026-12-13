#!/usr/bin/env python3
"""Supervise one synthetic Linux renderer in a dedicated Docker PID namespace.

Usage: python3 linux-render-watchdog.py NODE PROBE small|complex COMPILED_ROOT RESOURCES_ROOT
Run as the non-root PID 1 of a fresh, network-none, cgroup-v2 container.  The
container must have memory.max <= 704 MiB and memory.swap.max == 0.  Never use
docker exec or add other processes while it is running.  All output is NDJSON.
No user workspace, application database, external network or image file is used.
"""
import json
import os
from pathlib import Path
import selectors
import signal
import sys
import threading
import time

MIB = 1024 * 1024
WATERMARK_MIB = os.environ.get('FLYMIND_DIAG_WATERMARK_MIB', '560')
if WATERMARK_MIB not in ('560', '600'):
    raise RuntimeError('diagnostic watermark must be 560 or 600 MiB')
WATERMARK = int(WATERMARK_MIB) * MIB
EARLY = 500 * MIB
MAX_SECONDS = 90
GRACE_SECONDS = 3
KILL_SECONDS = 5
CGROUP = Path('/sys/fs/cgroup')


def read_number(name):
    value = (CGROUP / name).read_text(encoding='ascii').strip()
    if not value.isdecimal():
        raise RuntimeError(name + ' must be a finite integer')
    return int(value)


def metrics(name):
    result = {}
    for line in (CGROUP / name).read_text(encoding='ascii').splitlines():
        parts = line.split()
        if len(parts) == 2 and parts[1].isdecimal():
            result[parts[0]] = int(parts[1])
    return result


def members():
    value = (CGROUP / 'cgroup.procs').read_text(encoding='ascii')
    pids = [int(x) for x in value.split()]
    if len(pids) > 256 or any(pid < 1 for pid in pids):
        raise RuntimeError('unexpected cgroup membership')
    return pids


def state(pid):
    try:
        raw = Path(f'/proc/{pid}/stat').read_text(encoding='utf8')
        end = raw.rfind(')')
        fields = raw[end + 2:].split()
        if end < 0 or len(fields) < 20:
            raise RuntimeError('invalid proc stat')
        status = {}
        for line in Path(f'/proc/{pid}/status').read_text(encoding='utf8').splitlines():
            key, sep, value = line.partition(':')
            if sep and key in ('VmRSS', 'RssAnon', 'RssFile', 'RssShmem'):
                parts = value.split()
                if parts and parts[0].isdecimal():
                    status[key] = int(parts[0]) * 1024
        try:
            executable = os.path.basename(os.readlink(f'/proc/{pid}/exe').removesuffix(' (deleted)'))
        except (PermissionError, FileNotFoundError, ProcessLookupError):
            executable = ''
        try:
            cmdline = Path(f'/proc/{pid}/cmdline').read_bytes()[:16384].replace(b'\0', b' ')
        except (PermissionError, FileNotFoundError, ProcessLookupError):
            cmdline = b''
        if executable == 'chrome-headless-shell':
            kind = 'chromium' if cmdline else 'unknown'
            for label in (b'renderer', b'zygote', b'gpu-process', b'utility'):
                if b'--type=' + label in cmdline:
                    kind = 'chromium-' + label.decode('ascii'); break
        elif executable in ('node', 'nodejs'):
            kind = 'node'
        elif executable.startswith('python'):
            kind = 'python'
        else:
            kind = 'unknown'
        return {'pid': pid, 'ppid': int(fields[1]), 'pgrp': int(fields[2]),
                'state': fields[0], 'startTicks': int(fields[19]), 'kind': kind, **status}
    except (FileNotFoundError, ProcessLookupError):
        return None


def emit(value):
    print(json.dumps(value, ensure_ascii=False, separators=(',', ':')), flush=True)


def preflight():
    if not sys.platform.startswith('linux') or os.geteuid() == 0 or os.getpid() != 1:
        raise RuntimeError('requires a non-root Linux PID 1 supervisor')
    if not Path('/.dockerenv').is_file() or os.environ.get('FLYMIND_DIAG_DEDICATED') != '1':
        raise RuntimeError('dedicated Docker container acknowledgement missing')
    if not hasattr(os, 'pidfd_open') or not hasattr(signal, 'pidfd_send_signal'):
        raise RuntimeError('pidfd support required for safe signalling')
    try:
        test_fd = os.pidfd_open(1)
        os.close(test_fd)
    except OSError as error:
        raise RuntimeError('pidfd is unavailable in this container') from error
    if Path('/proc/self/cgroup').read_text().strip() != '0::/' or members() != [1]:
        raise RuntimeError('requires a fresh private cgroup containing only the supervisor')
    if read_number('memory.max') > 704 * MIB or read_number('memory.swap.max') != 0:
        raise RuntimeError('cgroup must have memory.max <= 704 MiB and no swap')
    if sorted(os.listdir('/sys/class/net')) != ['lo']:
        raise RuntimeError('network namespace must contain only loopback')
    stat = metrics('memory.stat'); events = metrics('memory.events')
    if not all(k in stat for k in ('anon', 'file', 'shmem')) or not all(k in events for k in ('oom', 'oom_kill')):
        raise RuntimeError('required cgroup counters unavailable')
    if read_number('memory.current') >= WATERMARK or read_number('memory.peak') >= WATERMARK:
        raise RuntimeError('fresh cgroup already reached diagnostic watermark')


def launch(node, probe, sample, compiled, resources):
    out_r, out_w = os.pipe2(os.O_CLOEXEC); err_r, err_w = os.pipe2(os.O_CLOEXEC)
    pid = os.fork()
    if pid == 0:
        try:
            os.dup2(out_w, 1); os.dup2(err_w, 2)
            for fd in (out_r, out_w, err_r, err_w):
                os.close(fd)
            env = dict(os.environ); env['FLYMIND_DIAG_PHASES'] = '1'
            os.execve(node, [node, probe, sample, compiled, resources, 'isolated'], env)
        finally:
            os._exit(127)
    os.close(out_w); os.close(err_w)
    os.set_blocking(out_r, False); os.set_blocking(err_r, False)
    return pid, out_r, err_r


def reap(worker_pid):
    worker_status = None
    while True:
        try:
            pid, status = os.waitpid(-1, os.WNOHANG)
        except ChildProcessError:
            break
        if pid == 0:
            break
        if pid == worker_pid:
            worker_status = status
    return worker_status


def main():
    if len(sys.argv) != 6 or sys.argv[3] not in ('small', 'complex'):
        raise RuntimeError('usage: watchdog.py NODE PROBE small|complex COMPILED_ROOT RESOURCES_ROOT')
    node, probe, sample, compiled, resources = sys.argv[1:]
    if not all(os.path.isabs(p) for p in (node, probe, compiled, resources)):
        raise RuntimeError('all paths must be absolute')
    preflight()
    started = time.monotonic(); previous_events = metrics('memory.events')
    known = {}; seen_phases = []; stdout = bytearray(); stderr = bytearray()
    requested = None; requested_at = None; force_started = None; worker_status = None
    truncated = False; collect_error = None; signal_errors = []; last_details = 0
    stop_signal = [False]
    signal.signal(signal.SIGTERM, lambda *_: stop_signal.__setitem__(0, True))
    signal.signal(signal.SIGINT, lambda *_: stop_signal.__setitem__(0, True))
    worker, out_fd, err_fd = launch(node, probe, sample, compiled, resources)
    try:
        worker_fd = os.pidfd_open(worker)
    except OSError:
        # The unreaped direct child still owns its PID; no unrelated PID can
        # reuse it before waitpid. It has not been authorised to launch more.
        try:
            os.kill(worker, signal.SIGKILL)
        except ProcessLookupError:
            pass
        os.waitpid(worker, 0); os.close(out_fd); os.close(err_fd)
        raise
    worker_initial = state(worker)
    if worker_initial is not None:
        known[worker] = worker_initial['startTicks']
    selector = selectors.DefaultSelector(); selector.register(out_fd, selectors.EVENT_READ, 'stdout'); selector.register(err_fd, selectors.EVENT_READ, 'stderr')
    emit({'kind': 'start', 'sample': sample, 'watermarkBytes': WATERMARK,
          'limitBytes': read_number('memory.max'), 'swapBytes': read_number('memory.swap.max'),
          'watchdogRSSBytes': state(1).get('VmRSS'),
          'limitations': 'non-atomic samples; watchdog included in cgroup; not host/WSL total'})
    watch_stop = threading.Event(); watch_trigger = threading.Event(); trigger = {}

    def watch_watermark():
        # This thread performs no proc enumeration, so slow diagnostics do not
        # delay the watermark read or cancellation signal on the main thread.
        while not watch_stop.is_set():
            try:
                current = read_number('memory.current'); peak = read_number('memory.peak'); now = time.monotonic()
                reason = ('watermark' if current >= WATERMARK or peak >= WATERMARK else
                          'timeout' if now - started >= MAX_SECONDS else
                          'external-signal' if stop_signal[0] else None)
            except Exception as error:
                now = time.monotonic(); current = None; peak = None
                reason = 'watchdog-read-error'; trigger['error'] = type(error).__name__
            if reason:
                trigger.update({'reason': reason, 'at': now, 'current': current, 'peak': peak})
                try:
                    signal.pidfd_send_signal(worker_fd, signal.SIGTERM)
                except ProcessLookupError:
                    pass
                except OSError as error:
                    trigger['signalError'] = type(error).__name__
                watch_trigger.set(); return
            watch_stop.wait(0.02)

    watch_thread = threading.Thread(target=watch_watermark, name='memory-watermark', daemon=True)
    watch_thread.start()

    def sample_processes():
        rows = []
        for pid in members():
            row = state(pid)
            if row is not None:
                rows.append(row)
        by_pid = {row['pid']: row for row in rows}
        # Only descendant identities observed from the owned worker become
        # signal targets; preserve start time after a child is reparented.
        progress = True
        while progress:
            progress = False
            for row in rows:
                parent = by_pid.get(row['ppid'])
                if parent and known.get(parent['pid']) == parent['startTicks'] and known.get(row['pid']) != row['startTicks']:
                    known[row['pid']] = row['startTicks']; progress = True
        return rows

    def detail(kind, now, current):
        stat = metrics('memory.stat'); events = metrics('memory.events')
        rows = sample_processes()
        emit({'kind': kind, 'elapsedMs': round((now - started) * 1000), 'current': current,
              'peak': read_number('memory.peak'), 'events': events,
              'memoryStat': {k: stat.get(k) for k in ('anon', 'file', 'shmem')},
              'processes': [row for row in rows if row['pid'] == 1 or known.get(row['pid']) == row['startTicks']],
              'unknownCount': sum(1 for row in rows if row['pid'] != 1 and known.get(row['pid']) != row['startTicks'])})

    try:
        while True:
            now = time.monotonic(); current = read_number('memory.current')
            status = reap(worker)
            if status is not None:
                worker_status = status
            if requested is None and watch_trigger.is_set():
                requested = trigger['reason']; requested_at = trigger['at']
                if trigger.get('signalError'):
                    signal_errors.append(trigger['signalError'])
                detail(requested, now, current)
            interval = 0.2 if current >= EARLY else 1.0
            if now - last_details >= interval:
                detail('sample', now, current); last_details = now
            for key, _ in selector.select(0.025):
                try:
                    block = os.read(key.fd, 65536)
                except BlockingIOError:
                    continue
                if not block:
                    selector.unregister(key.fd); os.close(key.fd); continue
                buf = stdout if key.data == 'stdout' else stderr
                if len(buf) + len(block) > 1024 * 1024:
                    truncated = True
                else:
                    buf.extend(block)
            if requested and now - requested_at >= GRACE_SECONDS and force_started is None:
                force_started = now
            if force_started is not None:
                rows = sample_processes()
                for row in rows:
                    pid = row['pid']
                    if pid == 1 or known.get(pid) != row['startTicks']:
                        continue
                    try:
                        fd = os.pidfd_open(pid)
                        try:
                            current_row = state(pid)
                            if current_row and current_row['startTicks'] == row['startTicks'] and pid in members():
                                signal.pidfd_send_signal(fd, signal.SIGKILL)
                        finally:
                            os.close(fd)
                    except ProcessLookupError:
                        pass
                    except OSError as error:
                        signal_errors.append(type(error).__name__)
                if now - force_started >= KILL_SECONDS:
                    break
            if worker_status is not None and len(members()) == 1:
                break
    except Exception as error:
        collect_error = type(error).__name__ + ': ' + str(error)[:300]
        # Still attempt bounded termination of the worker and known children.
        try:
            signal.pidfd_send_signal(worker_fd, signal.SIGTERM)
        except ProcessLookupError:
            pass
    finally:
        watch_stop.set(); watch_thread.join(timeout=1)
        if requested is None and watch_trigger.is_set():
            requested = trigger['reason']; requested_at = trigger['at']
            if trigger.get('signalError'):
                signal_errors.append(trigger['signalError'])
        # Reap any adopted children. A remaining process/zombie is reported as
        # unverified; exiting PID 1 lets the container runtime tear down this
        # private PID namespace, but that is not counted as verified cleanup.
        deadline = time.monotonic() + KILL_SECONDS
        while time.monotonic() < deadline:
            status = reap(worker)
            if status is not None:
                worker_status = status
            try:
                rows = sample_processes()
            except Exception:
                rows = []
            for row in rows:
                if row['pid'] == 1 or known.get(row['pid']) != row['startTicks']:
                    continue
                try:
                    fd = os.pidfd_open(row['pid'])
                    try:
                        verify = state(row['pid'])
                        if verify and verify['startTicks'] == row['startTicks'] and row['pid'] in members():
                            signal.pidfd_send_signal(fd, signal.SIGKILL)
                    finally:
                        os.close(fd)
                except ProcessLookupError:
                    pass
                except OSError as error:
                    signal_errors.append(type(error).__name__)
            if not [p for p in members() if p != 1]:
                break
            time.sleep(0.05)
        try:
            remain = [p for p in members() if p != 1]
            adopted = []
            for name in os.listdir('/proc'):
                if name.isdecimal() and int(name) != 1:
                    row = state(int(name))
                    if row and row['ppid'] == 1:
                        adopted.append({'pid': row['pid'], 'state': row['state'], 'known': known.get(row['pid']) == row['startTicks']})
            verified = not remain and not adopted and worker_status is not None and not signal_errors
        except Exception:
            remain = None; adopted = None; verified = False
        for key in list(selector.get_map().values()):
            while True:
                try:
                    block = os.read(key.fd, 65536)
                except BlockingIOError:
                    break
                if not block:
                    break
                buf = stdout if key.data == 'stdout' else stderr
                if len(buf) + len(block) > 1024 * 1024:
                    truncated = True
                else:
                    buf.extend(block)
            selector.unregister(key.fd); os.close(key.fd)
        selector.close(); os.close(worker_fd)
        for line in stderr.decode('utf8', 'replace').splitlines():
            try:
                value = json.loads(line)
                if value.get('type') == 'phase':
                    seen_phases.append(value)
            except (ValueError, AttributeError):
                pass
        try:
            probe_report = json.loads(stdout.decode('utf8')) if stdout and not truncated else None
        except ValueError:
            probe_report = None
        try:
            final = {'current': read_number('memory.current'), 'peak': read_number('memory.peak'), 'events': metrics('memory.events')}
        except Exception:
            final = None; verified = False
        emit({'kind': 'result', 'reason': requested or ('completed' if worker_status == 0 else 'worker-failed'),
              'workerWaitStatus': worker_status, 'cleanupVerified': verified, 'remainingCgroupPids': remain,
              'adoptedChildren': adopted, 'forcedCleanup': force_started is not None,
              'signalErrors': signal_errors[:10], 'collectionError': collect_error, 'outputTruncated': truncated,
              'trigger': trigger or None, 'phases': seen_phases, 'initialEvents': previous_events, 'finalMemory': final, 'probe': probe_report})
        if not verified or requested is not None or worker_status != 0 or not probe_report or not probe_report.get('ok'):
            sys.exit(1)


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        emit({'kind': 'fatal', 'error': type(error).__name__ + ': ' + str(error)[:300], 'cleanupVerified': False})
        sys.exit(1)
