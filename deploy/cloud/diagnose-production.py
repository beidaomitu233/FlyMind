#!/usr/bin/python3
"""Fixed local, read-only incident snapshot. No env, credentials or raw logs leave stdout."""
import datetime
import http.client
import json
import os
from pathlib import Path
import re
import socket
import subprocess
import sys
import threading
import time

SERVICES = ('flymind-application.service', 'flymind-gateway.service', 'flymind-control-plane.service')
PROPERTIES = ('ActiveState', 'SubState', 'MainPID', 'NRestarts', 'MemoryCurrent')
HOST = 'fly.hui7.fun'
COMMAND_TIMEOUT = 4
OUTPUT_LIMIT = 262144
HTTP_TIMEOUT = 3
HTTP_LIMIT = 16384
SERVICE_COMMANDS = {service: ('/usr/bin/systemctl', 'show', '--no-pager',
                    '--property=' + ','.join(PROPERTIES), service) for service in SERVICES}
LOG_COMMANDS = {
    'kernel': ('/usr/bin/journalctl', '--no-pager', '-k', '--since=-30min', '-n', '200', '-o', 'cat'),
    **{service: ('/usr/bin/journalctl', '--no-pager', '-u', service, '--since=-30min', '-n', '200', '-o', 'cat')
       for service in SERVICES},
}
ALLOWED_COMMANDS = frozenset((*SERVICE_COMMANDS.values(), *LOG_COMMANDS.values()))
ENDPOINTS = ((5192, '/healthz'), (5192, '/readyz'), (5193, '/.well-known/oauth-authorization-server'))
LOG_PATTERNS = {
    'oom': re.compile(r'out of memory|oom[-_ ]kill|killed process|memory cgroup out of memory', re.I),
    'heap': re.compile(r'heap out of memory|heap space|heap limit|GC overhead limit', re.I),
    'timeout': re.compile(r'timeout|timed out|超时', re.I),
    'sql': re.compile(r'\bSQL(?:Exception|SyntaxErrorException|TransientConnectionException|ITE_[A-Z_]+)?\b|数据库操作异常|connection pool.*(?:exhaust|timeout)', re.I),
}


def command_output(command):
    """Only fixed read commands; wall time and captured bytes are bounded."""
    if tuple(command) not in ALLOWED_COMMANDS:
        return {'status': 'refused'}, ''
    try:
        child = subprocess.Popen(command, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                 stderr=subprocess.DEVNULL, shell=False,
                                 env={'PATH': '/usr/bin:/bin', 'LANG': 'C.UTF-8'})
    except OSError:
        return {'status': 'unavailable'}, ''
    captured = []

    def read():
        try:
            value = child.stdout.read(OUTPUT_LIMIT + 1)
            captured.append(value)
            if len(value) > OUTPUT_LIMIT:
                child.kill()
        except (OSError, ValueError):
            pass

    reader = threading.Thread(target=read, daemon=True)
    reader.start()
    status = 'ok'
    try:
        child.wait(timeout=COMMAND_TIMEOUT)
    except subprocess.TimeoutExpired:
        status = 'timeout'
        child.kill()
        try:
            child.wait(timeout=1)
        except subprocess.TimeoutExpired:
            pass
    reader.join(timeout=1)
    raw = captured[0] if captured else b''
    if len(raw) > OUTPUT_LIMIT:
        status = 'output-limit'
    elif status == 'ok' and child.returncode != 0:
        status = 'failed'
    if not reader.is_alive():
        child.stdout.close()
    return {'status': status, 'sampleTruncated': len(raw) > OUTPUT_LIMIT}, raw[:OUTPUT_LIMIT].decode('utf-8', 'replace')


def service_fields(text):
    fields = {}
    for line in text.splitlines():
        key, _, value = line.partition('=')
        if key in ('ActiveState', 'SubState'):
            if re.fullmatch(r'[a-z-]{1,40}', value):
                fields[key] = value
        elif key in ('MainPID', 'NRestarts', 'MemoryCurrent') and re.fullmatch(r'\d{1,20}', value):
            fields[key] = int(value)
    return fields


def log_counts(text):
    # Sampled matching lines, not an assertion that these caused this incident.
    return {name: sum(bool(pattern.search(line)) for line in text.splitlines())
            for name, pattern in LOG_PATTERNS.items()}


def host_metrics():
    result = {}
    try:
        values = {}
        for line in Path('/proc/meminfo').read_text().splitlines():
            match = re.fullmatch(r'(MemTotal|MemAvailable|MemFree|SwapTotal|SwapFree):\s+(\d+) kB', line)
            if match:
                values[match[1] + 'KiB'] = int(match[2])
        result['memory'] = values
    except (OSError, ValueError):
        result['memory'] = {'status': 'unavailable'}
    try:
        result['uptimeSeconds'] = int(float(Path('/proc/uptime').read_text().split()[0]))
        result['loadAverage'] = list(os.getloadavg())
    except (OSError, ValueError, AttributeError):
        result['uptimeStatus'] = 'unavailable'
    result['disks'] = []
    for path in ('/', '/var/lib/flymind', '/opt/flymind'):
        try:
            value = os.statvfs(path)
            result['disks'].append({'path': path, 'totalBytes': value.f_blocks * value.f_frsize,
                                    'availableBytes': value.f_bavail * value.f_frsize})
        except (OSError, AttributeError):
            result['disks'].append({'path': path, 'status': 'unavailable'})
    return result


def readiness_fields(value):
    if not isinstance(value, dict):
        return {}
    output = {}
    if type(value.get('ready')) is bool:
        output['ready'] = value['ready']
    if value.get('state') in ('starting', 'ready', 'draining', 'stopped'):
        output['state'] = value['state']
    if isinstance(value.get('releaseId'), str) and re.fullmatch(r'[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}', value['releaseId']):
        output['releaseId'] = value['releaseId']
    if type(value.get('pendingWrites')) is int and 0 <= value['pendingWrites'] <= 1_000_000:
        output['pendingWrites'] = value['pendingWrites']
    return output


def http_status(port, path):
    if (port, path) not in ENDPOINTS:
        return {'status': 'refused'}
    started = time.monotonic()
    output = {'port': port, 'path': path}
    connection = http.client.HTTPConnection('127.0.0.1', port, timeout=HTTP_TIMEOUT)
    response = None
    sockets = []
    expired = threading.Event()

    def interrupt():
        expired.set()
        for sock in sockets:
            try:
                sock.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass

    timer = threading.Timer(HTTP_TIMEOUT, interrupt)
    timer.daemon = True
    timer.start()
    try:
        connection.connect()
        sockets.append(connection.sock)
        remaining = HTTP_TIMEOUT - (time.monotonic() - started)
        if remaining <= 0 or expired.is_set():
            raise TimeoutError()
        connection.sock.settimeout(remaining)
        connection.request('GET', path, headers={'Host': HOST, 'Connection': 'close'})
        sock = connection.sock
        response = connection.getresponse()
        output.update(status='responded', httpStatus=response.status)
        if path == '/readyz':
            raw = bytearray()
            while True:
                remaining = HTTP_TIMEOUT - (time.monotonic() - started)
                if remaining <= 0:
                    raise TimeoutError()
                sock.settimeout(remaining)
                part = response.read1(min(4096, HTTP_LIMIT + 1 - len(raw)))
                if not part:
                    break
                raw.extend(part)
                if len(raw) > HTTP_LIMIT:
                    output['bodyStatus'] = 'output-limit'
                    break
            if len(raw) <= HTTP_LIMIT:
                try:
                    output['readiness'] = readiness_fields(json.loads(raw))
                except (ValueError, UnicodeError):
                    output['bodyStatus'] = 'invalid-json'
        response.close()
    except (TimeoutError, http.client.HTTPException, OSError, ValueError):
        output['status'] = 'timeout' if expired.is_set() or time.monotonic() - started >= HTTP_TIMEOUT or isinstance(sys.exc_info()[1], TimeoutError) else 'unavailable'
    finally:
        timer.cancel()
        if response is not None:
            response.close()
        connection.close()
        output['elapsedMs'] = round((time.monotonic() - started) * 1000)
    return output


def collect(runner=command_output, probe=http_status, metrics=host_metrics):
    output = {'schemaVersion': 1, 'collectedAtUTC': datetime.datetime.now(datetime.timezone.utc).isoformat(),
              'host': metrics(), 'services': {}, 'http': [], 'logSamples': {}}
    for name, command in SERVICE_COMMANDS.items():
        state, text = runner(command)
        output['services'][name] = {**state, **service_fields(text)}
    for endpoint in ENDPOINTS:
        output['http'].append(probe(*endpoint))
    for name, command in LOG_COMMANDS.items():
        state, text = runner(command)
        output['logSamples'][name] = {**state, 'windowMinutes': 30, 'maxLines': 200, 'counts': log_counts(text)}
    return output


def main():
    if len(sys.argv) != 1 or sys.platform != 'linux':
        print(json.dumps({'status': 'requires-linux-no-arguments'}))
        return 1
    print(json.dumps(collect(), ensure_ascii=False, indent=2))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
