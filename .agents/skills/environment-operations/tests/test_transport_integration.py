"""Loopback SSH/SFTP and real MCP stdio; no deployment host is contacted."""
from __future__ import annotations
import asyncio
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
import importlib.util
import json
import os
from pathlib import Path
import socket
import sys
import tempfile
import threading
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'scripts'))
import artifact_transfer as transfer

AVAILABLE = importlib.util.find_spec('paramiko') and importlib.util.find_spec('mcp')
if os.getenv('REQUIRE_TRANSPORT_TESTS') == '1' and not AVAILABLE:
    raise RuntimeError('Real transport dependencies are required in CI')


@contextmanager
def loopback(root: Path):
    import paramiko
    key=paramiko.RSAKey.generate(2048)
    client_key=paramiko.RSAKey.generate(2048)
    keyfile=root/'client-key'
    client_key.write_private_key_file(str(keyfile))
    keyfile.chmod(0o600)
    remote=root/'remote'
    remote.mkdir()
    transports=[]
    workers=[]
    stopping=threading.Event()

    class Server(paramiko.ServerInterface):
        def check_auth_publickey(self, username, public_key):
            return paramiko.AUTH_SUCCESSFUL if username=='operator' and public_key==client_key else paramiko.AUTH_FAILED
        def get_allowed_auths(self, username):
            return 'publickey'
        def check_channel_request(self, kind, chanid):
            return paramiko.OPEN_SUCCEEDED if kind=='session' else paramiko.OPEN_FAILED_ADMINISTRATIVELY_PROHIBITED

    class FS(paramiko.SFTPServerInterface):
        def path(self, path):
            p=(remote/path.lstrip('/')).resolve()
            if not p.is_relative_to(remote.resolve()):
                raise PermissionError(path)
            return p
        def stat(self, path):
            try:
                return paramiko.SFTPAttributes.from_stat(self.path(path).stat())
            except OSError as exc:
                return paramiko.SFTPServer.convert_errno(exc.errno)
        lstat=stat
        def open(self, path, flags, attr):
            try:
                fd=os.open(self.path(path),flags,0o600)
                mode='r+b' if flags & os.O_RDWR else ('wb' if flags & os.O_WRONLY else 'rb')
                f=os.fdopen(fd,mode)
                handle=paramiko.SFTPHandle(flags)
                handle.readfile=f
                handle.writefile=f
                return handle
            except OSError as exc:
                return paramiko.SFTPServer.convert_errno(exc.errno)
        def mkdir(self, path, attr):
            try:
                self.path(path).mkdir(mode=attr.st_mode or 0o700)
                return paramiko.SFTP_OK
            except OSError as exc:
                return paramiko.SFTPServer.convert_errno(exc.errno)
        def rmdir(self,path):
            try:
                self.path(path).rmdir()
                return paramiko.SFTP_OK
            except OSError as exc:
                return paramiko.SFTPServer.convert_errno(exc.errno)
        def rename(self, oldpath, newpath):
            try:
                if self.path(newpath).exists():
                    return paramiko.SFTP_FAILURE
                self.path(oldpath).rename(self.path(newpath))
                return paramiko.SFTP_OK
            except OSError as exc:
                return paramiko.SFTPServer.convert_errno(exc.errno)
        def chattr(self,path,attr):
            try:
                paramiko.SFTPServer.set_file_attr(str(self.path(path)),attr)
                return paramiko.SFTP_OK
            except OSError as exc:
                return paramiko.SFTPServer.convert_errno(exc.errno)

    listener=socket.socket()
    listener.bind(('127.0.0.1',0))
    listener.listen()
    listener.settimeout(0.2)
    port=listener.getsockname()[1]
    known=root/'known_hosts'
    known.write_text(f'[127.0.0.1]:{port} {key.get_name()} {key.get_base64()}\n')
    def serve_connection(conn):
        transport=paramiko.Transport(conn)
        transports.append(transport)
        transport.add_server_key(key)
        transport.set_subsystem_handler('sftp',paramiko.SFTPServer,FS)
        try:
            transport.start_server(server=Server())
            while transport.is_active() and not stopping.wait(0.05):
                pass
        except (EOFError, OSError, paramiko.SSHException):
            pass
        finally:
            transport.close()
    def accept():
        while not stopping.is_set():
            try:
                conn,_=listener.accept()
            except socket.timeout:
                continue
            except OSError:
                break
            worker=threading.Thread(target=serve_connection,args=(conn,),daemon=True)
            workers.append(worker)
            worker.start()
    thread=threading.Thread(target=accept,daemon=True)
    thread.start()
    try:
        yield dict(host='127.0.0.1',port=port,user='operator',known_hosts_file=str(known),
                   key_file=str(keyfile),remote_root='/releases'),remote
    finally:
        stopping.set()
        listener.close()
        for transport in transports:
            transport.close()
        thread.join(3)
        for worker in workers:
            worker.join(3)


@unittest.skipUnless(AVAILABLE, 'Install the pinned MCP and SSH requirements for real transport tests')
class RealTransportTests(unittest.TestCase):
    def setup_repo(self, root, target):
        repo=root/'repo'
        source=repo/'.runtime/deployments/bundle.bin'
        source.parent.mkdir(parents=True)
        source.write_bytes(bytes(range(251))*350)
        transfer.atomic_json(repo/'.runtime/environment-operations/targets.json', {'targets':{'target':target}})
        args=dict(target_id='target',source_path='.runtime/deployments/bundle.bin',
                  release_ref='release-1',chunk_bytes=32768)
        plan=transfer.execute(repo,action='plan',**args)
        transfer.atomic_json(repo/'.runtime/environment-operations/approvals.json',{'approvals':{'approved':{
            'approved':True,'transfer_id':plan['transfer_id'],'max_bandwidth_limit_kbps':8000,
            'expires_at':(datetime.now(timezone.utc)+timedelta(hours=1)).isoformat()}}})
        return repo,source,args
    def test_real_sftp_roundtrip_and_host_key_rejection(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            with loopback(root) as (target,remote):
                repo,source,args=self.setup_repo(root,target)
                result=transfer.execute(repo,action='upload',approval_ref='approved',**args)
                self.assertEqual(result['status'],'verified',result)
                self.assertEqual((remote/'releases/release-1/incoming/bundle.bin').read_bytes(),source.read_bytes())
                Path(target['known_hosts_file']).write_text('')
                rejected=transfer.execute(repo,action='upload',approval_ref='approved',**args)
                self.assertEqual(rejected['status'],'failed')
                self.assertNotIn(target['key_file'],json.dumps(rejected))
    def test_real_mcp_single_tool_plan_authorized_upload_and_block(self):
        from mcp import ClientSession, StdioServerParameters
        from mcp.client.stdio import stdio_client
        async def scenario(repo, args):
            params=StdioServerParameters(command=sys.executable,args=[
                str(Path(__file__).resolve().parents[1]/'scripts/transfer_server.py'), '--repo-root',str(repo)])
            async with stdio_client(params) as (read,write):
                async with ClientSession(read,write) as session:
                    await session.initialize()
                    tools=await session.list_tools()
                    self.assertEqual([tool.name for tool in tools.tools],['deployment_transfer'])
                    self.assertNotIn('ctx', tools.tools[0].inputSchema['properties'])
                    def payload(response):
                        self.assertFalse(response.isError,response)
                        return json.loads(next(c.text for c in response.content if c.type=='text'))
                    plan=payload(await session.call_tool('deployment_transfer', {'action':'plan',**args}))
                    self.assertEqual(plan['status'],'planned')
                    blocked=payload(await session.call_tool('deployment_transfer', {'action':'upload',**args}))
                    self.assertEqual(blocked['status'],'blocked')
                    progress_events=[]
                    async def on_progress(done,total,message):
                        progress_events.append((done,total))
                    uploaded=payload(await session.call_tool('deployment_transfer', {
                        'action':'upload','approval_ref':'approved',**args}, progress_callback=on_progress))
                    self.assertEqual(uploaded['status'],'verified',uploaded)
                    self.assertTrue(progress_events)
                    self.assertEqual(progress_events[-1],(4.0,4.0))
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            with loopback(root) as (target,remote):
                repo,source,args=self.setup_repo(root,target)
                asyncio.run(asyncio.wait_for(scenario(repo,args),30))
                self.assertEqual((remote/'releases/release-1/incoming/bundle.bin').read_bytes(),source.read_bytes())
