"""Offline readiness and dispatch fixtures. Popen is mocked; no real worker."""
import subprocess,copy,hashlib,json,tempfile,unittest
from pathlib import Path
from unittest.mock import patch
from backend.service import Service,atomic,read,exclusive
from backend.parallel_tasks import parallel_blocker,parallel_message

ROOT=Path(__file__).resolve().parents[1]
class ParallelTests(unittest.TestCase):
 def setUp(self):
  (ROOT/'.test-data').mkdir(exist_ok=True)
  self.temp=tempfile.TemporaryDirectory(prefix='parallel-',dir=ROOT/'.test-data');self.addCleanup(self.temp.cleanup)
  self.base=Path(self.temp.name);self.s=Service(data=self.base/'desktop',runs=self.base/'runs')
  self.detail={'kind':'run','canStart':True,'blockers':[],'state':{'current_stage':'research','approvals':{}},'conversation':[], 'nextAction':'resume','draft':{}}
 def payload(self,name='one'):
  return {'project':str(self.base/name),'message':parallel_message('research','只核对来源，不操作软件'),'mode':'text_parallel','batchId':'b'*32,'workType':'research','note':'只核对来源，不操作软件','scopeConfirmed':True}
 def test_phase_approval_questions_and_unknown_states(self):
  self.assertIsNone(parallel_blocker(self.detail))
  for stage in ['concept_approval','parametric_modeling','detail_design','shape_validation','cmf_presentation','presentation','final_approval']:
   d=copy.deepcopy(self.detail);d['state']['current_stage']=stage
   with self.subTest(stage=stage):self.assertIsNotNone(parallel_blocker(d))
  for change in [{'kind':'launcher'},{'canStart':False,'blockers':['进程未知']},{'state':{'current_stage':'research','approvals':{'a':{'status':'pending'}}}},{'conversation':[{'questions':['真正的待答问题']}]}]:
   d=dict(self.detail,**change);self.assertIsNotNone(parallel_blocker(d))
 def test_two_projects_get_distinct_jobs_and_same_batch_with_exact_messages(self):
  with patch.object(self.s,'detail',return_value=self.detail),patch('backend.service.subprocess.run',return_value=subprocess.CompletedProcess([],0,'--control-dir --model --reasoning-effort','')),patch('backend.service.subprocess.Popen') as popen:
   results=[self.s.start(self.payload(name)) for name in ['one','two']]
   self.assertEqual(popen.call_count,2)
  self.assertNotEqual(results[0]['job'],results[1]['job'])
  for result in results:
   folder=self.s.data/'jobs'/result['job'];job=read(folder/'job.json');entry=read(folder/'input.json')
   self.assertEqual(job['batchId'],'b'*32);self.assertEqual(job['workType'],'research');self.assertEqual(job['mode'],'text_parallel')
   self.assertEqual(entry['message'],__import__('backend.production_guidance',fromlist=['with_guidance']).with_guidance(self.payload()['message']));self.assertEqual(entry['source'],'desktop_local_user')
   self.assertEqual(job['args'][0],'resume');self.assertNotIn('codex',job['args'])
 def test_repeated_project_still_rejected_without_extra_process(self):
  with patch.object(self.s,'detail',return_value=self.detail),patch('backend.service.subprocess.run',return_value=subprocess.CompletedProcess([],0,'--control-dir --model --reasoning-effort','')),patch('backend.service.subprocess.Popen') as popen:
   self.s.start(self.payload())
   with self.assertRaises(ValueError):self.s.start(self.payload())
   self.assertEqual(popen.call_count,1)
 def test_fresh_stage_guard_is_enforced_before_process_and_reservation(self):
  d=copy.deepcopy(self.detail);d['state']['current_stage']='parametric_modeling'
  with patch.object(self.s,'detail',return_value=d),patch('backend.service.subprocess.run',return_value=subprocess.CompletedProcess([],0,'--control-dir --model --reasoning-effort','')),patch('backend.service.subprocess.Popen') as popen:
   with self.assertRaisesRegex(ValueError,'单项目'):self.s.start(self.payload())
   popen.assert_not_called()
  self.assertFalse((self.s.data/'jobs').exists())
 def test_tampered_scope_unknown_task_or_unconfirmed_payload_is_rejected(self):
  for update in [{'message':'直接启动Rhino'},{'scopeConfirmed':False},{'workType':'render'},{'batchId':'../escape'},{'mode':'arbitrary'},{'workType':[]}]:
   with self.subTest(update=update),patch.object(self.s,'detail',return_value=self.detail),patch('backend.service.subprocess.run',return_value=subprocess.CompletedProcess([],0,'--control-dir --model --reasoning-effort','')),patch('backend.service.subprocess.Popen') as popen:
    with self.assertRaises(ValueError):self.s.start(dict(self.payload(),**update))
    popen.assert_not_called()
 def test_unrelated_run_locks_do_not_block_each_other(self):
  first=self.s.data/'locks'/hashlib.sha256(b'one').hexdigest();second=self.s.data/'locks'/hashlib.sha256(b'two').hexdigest()
  with exclusive(first):
   with exclusive(second):pass
   with self.assertRaises((OSError,ValueError)):
    with exclusive(first):pass
 def test_backend_preference_persists_only_known_agent_views(self):
  self.s.preferences({'agentView':'parallel'});self.assertEqual(self.s.settings()['preferences']['agentView'],'parallel')
  with self.assertRaises(ValueError):self.s.preferences({'agentView':'unknown'})
 def test_text_templates_do_not_contain_an_approval_or_software_authorization(self):
  message=parallel_message('concepts','希望比较两种装配方式')
  self.assertIn('不作为概念',message);self.assertIn('不得连接或操作 Rhino',message);self.assertTrue(message.endswith('待答问题。'))

if __name__=='__main__':unittest.main()
