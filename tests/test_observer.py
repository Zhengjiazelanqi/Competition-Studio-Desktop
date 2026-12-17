"""Offline supervision recovery; never starts an Agent or native software."""
import tempfile,unittest,os
from pathlib import Path
from unittest.mock import Mock,patch
from backend.service import Service,read,atomic,exclusive,now
from backend import observer
ROOT=Path(__file__).resolve().parents[1]


class ObserverTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory(dir=ROOT/'.test-data',prefix='observer-');self.addCleanup(self.temp.cleanup)
        self.base=Path(self.temp.name);self.s=Service(data=self.base/'desktop',runs=self.base/'runs');self.id='a'*32;self.folder=self.s.data/'jobs'/self.id
        self.run=self.base/'run';self.state=dict(id=self.id,status='running',pid=1,processIdentity='worker',supervisorPid=2,supervisorIdentity='old',startedAt='OFFLINE')
        self.control=dict(id=self.id,status='running',controllerPid=3,controllerIdentity='controller',transport='app-server',threadId='thread',turnId='turn')
        atomic(self.folder/'job.json',dict(id=self.id,run=str(self.run),args=['resume','--run',str(self.run),'--timeout','60','--control-dir',str(self.folder/'control')]))
        atomic(self.folder/'state.json',self.state);atomic(self.folder/'control/status.json',self.control)
        self.path=patch.object(self.s,'project_path',return_value=('run',self.run));self.path.start();self.addCleanup(self.path.stop)
        self.status=patch.object(self.s,'official',return_value=dict(ok=True,value=dict(latest=dict(event='invocation_started',user_input=dict(reference=str(self.folder/'input.json'))))))
        self.status.start();self.addCleanup(self.status.stop)

    def presence(self,pid,stamp):return 'exited' if pid==2 else 'alive'

    def request(self,presence=None):return observer.request(self.s,dict(job=self.id),read,atomic,exclusive,presence or self.presence,lambda p:'observer-identity',now)

    def test_reconnect_starts_only_an_observer_and_does_not_change_worker(self):
        with patch.object(observer.subprocess,'Popen',return_value=Mock(pid=999)) as spawn:
            result=self.request();command=spawn.call_args.args[0]
        self.assertIn('--observe',command);self.assertNotIn('--supervise',command);self.assertNotIn('resume',command)
        self.assertFalse(result['worker_started']);self.assertEqual(read(self.folder/'state.json'),self.state)
        with self.assertRaises(ValueError):self.request()

    def test_confirmed_failed_launch_and_exited_observer_can_be_replaced(self):
        reservation=self.folder/'observer-request.json'
        with patch.object(observer.subprocess,'Popen',side_effect=[OSError('offline spawn failure'),Mock(pid=999),Mock(pid=1000)]) as spawn:
            with self.assertRaises(OSError):self.request()
            self.assertEqual(read(reservation)['status'],'spawn_failed')
            self.assertEqual(self.request()['observerPid'],999)
            with self.assertRaises(ValueError):self.request(lambda pid,stamp:'unknown' if pid==999 else self.presence(pid,stamp))
            result=self.request(lambda pid,stamp:'exited' if pid==999 else self.presence(pid,stamp))
        self.assertEqual(result['observerPid'],1000)
        self.assertEqual(spawn.call_count,3)
        self.assertEqual(read(self.folder/'state.json'),self.state)

    def test_live_unknown_or_different_identity_supervision_cannot_be_replaced(self):
        for presence in (lambda *_:'alive',lambda *_:'unknown',lambda p,s:'exited' if p in (1,2) else 'alive'):
            with self.subTest(presence=presence),patch.object(observer.subprocess,'Popen') as spawn:
                with self.assertRaises(ValueError):self.request(presence)
                spawn.assert_not_called()
        self.s.official.return_value['value']['latest']['user_input']['reference']='another-job'
        with self.assertRaises(ValueError):self.request()

    def test_observer_retains_same_worker_and_leaves_exit_for_official_reconciliation(self):
        with patch.object(observer.subprocess,'Popen',return_value=Mock(pid=os.getpid())):self.request()
        checks=0
        def presence(pid,stamp):
            nonlocal checks
            if pid==1:
                checks+=1;return 'alive' if checks==1 else 'exited'
            return self.presence(pid,stamp)
        observer.observe(self.s,self.folder,read,atomic,exclusive,presence,lambda p:'observer-identity',now)
        final=read(self.folder/'state.json');self.assertEqual(final['pid'],1);self.assertEqual(final['processIdentity'],'worker');self.assertEqual(final['status'],'UNKNOWN');self.assertIsNone(final['exitCode'])
        self.assertEqual(final['supervisorPid'],os.getpid());self.assertTrue(list(self.folder.glob('supervision-before-*.json')))

    def test_observer_cannot_claim_another_handle_or_turn(self):
        with patch.object(observer.subprocess,'Popen',return_value=Mock(pid=999)):self.request()
        with self.assertRaisesRegex(ValueError,'changed'):observer.observe(self.s,self.folder,read,atomic,exclusive,self.presence,lambda p:'observer-identity',now)
        request_file=self.folder/'observer-request.json'
        atomic(request_file,dict(read(request_file),observerPid=os.getpid()))
        atomic(self.folder/'control/status.json',dict(self.control,turnId='new-turn'))
        with self.assertRaisesRegex(ValueError,'changed'):observer.observe(self.s,self.folder,read,atomic,exclusive,self.presence,lambda p:'observer-identity',now)
        self.assertEqual(read(self.folder/'state.json'),self.state)

    def test_uncertain_worker_presence_is_not_reported_as_exit(self):
        with patch.object(observer.subprocess,'Popen',return_value=Mock(pid=os.getpid())):self.request()
        checks=iter(['alive','unknown'])
        presence=lambda pid,stamp: next(checks) if pid==1 else self.presence(pid,stamp)
        observer.observe(self.s,self.folder,read,atomic,exclusive,presence,lambda p:'observer-identity',now)
        final=read(self.folder/'state.json')
        self.assertEqual(final['status'],'UNKNOWN')
        self.assertIsNone(final['endedAt'])
        self.assertIsNone(final['exitCode'])
        self.assertIn('无法核实',final['error'])


if __name__=='__main__':unittest.main()
