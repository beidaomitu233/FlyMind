"""Local fixtures only; not a production host or root diagnostics acceptance."""
import importlib.util
from io import BytesIO
import json
from pathlib import Path
import subprocess
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from unittest import TestCase, main
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('diagnose', Path(__file__).resolve().parents[1] / 'deploy/cloud/diagnose-production.py')
diagnose = importlib.util.module_from_spec(spec)
spec.loader.exec_module(diagnose)


class DiagnosticsTests(TestCase):
    def test_fixed_read_commands_and_classified_output_never_echo_logs_or_credentials(self):
        seen = []
        secret = 'password=NEVER_PRINT_TOKEN_PRIVATE_GRAPH_TEXT'

        def runner(command):
            self.assertIn(command, diagnose.ALLOWED_COMMANDS)
            seen.append(command)
            if command[0].endswith('systemctl'):
                return {'status': 'ok'}, 'ActiveState=active\nSubState=running\nMainPID=45\nNRestarts=2\nMemoryCurrent=1234\nEnvironment=' + secret
            return {'status': 'ok'}, '\n'.join(('Killed process 12 ' + secret, 'Java heap space ' + secret, 'SQLSyntaxErrorException ' + secret, 'request timed out ' + secret))

        report = diagnose.collect(runner, lambda port, path: {'port': port, 'path': path, 'httpStatus': 200}, lambda: {'status': 'fixture'})
        text = json.dumps(report)
        self.assertNotIn(secret, text)
        self.assertNotIn('Environment', text)
        self.assertEqual(report['logSamples']['kernel']['counts'], {'oom': 1, 'heap': 1, 'timeout': 1, 'sql': 1})
        self.assertEqual(report['services']['flymind-application.service']['MainPID'], 45)
        self.assertEqual(len(seen), 7)
        self.assertTrue(all(command[1] == 'show' for command in seen if command[0].endswith('systemctl')))
        self.assertEqual(diagnose.command_output(('/usr/bin/systemctl', 'restart', 'flymind-application.service')), ({'status': 'refused'}, ''))
        self.assertEqual(diagnose.http_status(443, '/arbitrary'), {'status': 'refused'})

    def test_failure_is_local_and_does_not_hide_other_service_results(self):
        report = diagnose.collect(lambda _: ({'status': 'unavailable'}, ''), lambda port, path: {'status': 'timeout', 'port': port, 'path': path}, lambda: {'memory': {'status': 'unavailable'}})
        self.assertEqual(len(report['services']), 3)
        self.assertEqual(len(report['http']), 3)
        self.assertEqual(len(report['logSamples']), 4)
        self.assertEqual(report['logSamples']['kernel']['counts']['oom'], 0)

    def test_command_timeout_kills_only_its_own_reader_and_never_exposes_exception_text(self):
        class Child:
            stdout = BytesIO(b'password=secret')
            returncode = None

            def __init__(self):
                self.killed = False
                self.calls = 0

            def wait(self, timeout):
                self.calls += 1
                if self.calls == 1:
                    raise subprocess.TimeoutExpired('private command data', timeout)
                self.returncode = -9

            def kill(self):
                self.killed = True

        child = Child()
        with patch.object(diagnose.subprocess, 'Popen', return_value=child) as spawn:
            state, _ = diagnose.command_output(diagnose.LOG_COMMANDS['kernel'])
        self.assertEqual(state['status'], 'timeout')
        self.assertTrue(child.killed)
        self.assertFalse(spawn.call_args.kwargs['shell'])
        self.assertEqual(spawn.call_args.kwargs['stderr'], subprocess.DEVNULL)
        self.assertNotIn('private', json.dumps(state))

    def test_readiness_only_discloses_allowlisted_values(self):
        value = {'ready': True, 'state': 'ready', 'releaseId': 'run-123-1', 'pendingWrites': 2,
                 'password': 'secret', 'error': 'private SQL', 'token': 'secret', 'path': '/private'}
        self.assertEqual(diagnose.readiness_fields(value), {'ready': True, 'state': 'ready', 'releaseId': 'run-123-1', 'pendingWrites': 2})
        self.assertEqual(diagnose.readiness_fields({'ready': 'true', 'pendingWrites': True, 'releaseId': '/private'}), {})

    def test_real_local_http_status_timeout_and_body_redaction(self):
        received = []

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *_):
                pass

            def do_GET(self):
                received.append((self.command, self.path, self.headers['Host']))
                self.send_response(200)
                self.end_headers()
                try:
                    if self.path == '/readyz':
                        self.wfile.write(json.dumps({'ready': True, 'releaseId': 'run-123-1', 'token': 'DO_NOT_PRINT'}).encode())
                    else:
                        # Headers arrive but body continues too slowly: the total
                        # timeout must bound readyz parsing, not reset per byte.
                        time.sleep(.4)
                except (BrokenPipeError, ConnectionResetError):
                    pass

        server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        original = diagnose.http.client.HTTPConnection

        def local(host, port, timeout):
            self.assertEqual(host, '127.0.0.1')
            self.assertEqual(port, 5192)
            return original(host, server.server_port, timeout=timeout)

        try:
            with patch.object(diagnose.http.client, 'HTTPConnection', side_effect=local):
                report = diagnose.http_status(5192, '/readyz')
                self.assertEqual(report['httpStatus'], 200)
                self.assertTrue(report['readiness']['ready'])
                self.assertNotIn('DO_NOT_PRINT', json.dumps(report))
                # Reuse the fixed readyz endpoint with a delayed response body.
                with patch.object(Handler, 'do_GET', lambda handler: time.sleep(.4)), patch.object(diagnose, 'HTTP_TIMEOUT', .1):
                    started = time.monotonic()
                    timeout = diagnose.http_status(5192, '/readyz')
                    self.assertEqual(timeout['status'], 'timeout')
                    self.assertLess(time.monotonic() - started, .8)
            self.assertEqual(received, [('GET', '/readyz', 'fly.hui7.fun')])
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=2)


if __name__ == '__main__':
    main()
