"""Offline log fixtures only; no network, Codex, CAD or rendering."""
import json,tempfile,unittest
from pathlib import Path
from backend.service import Service,atomic,network_problem

ROOT=Path(__file__).resolve().parents[1]
class NetworkActivityTests(unittest.TestCase):
 def setUp(self):
  (ROOT/'.test-data').mkdir(exist_ok=True)
  self.temp=tempfile.TemporaryDirectory(prefix='network-',dir=ROOT/'.test-data');self.addCleanup(self.temp.cleanup)
  base=Path(self.temp.name);self.s=Service(data=base/'desktop',runs=base/'runs')
  self.run=base/'runs/中文 网络';self.folder=self.run/'invocations/fixture'
  self.folder.mkdir(parents=True);atomic(self.run/'intent.json',{'workspace':str(self.run/'workspace')})
  atomic(self.run/'HEAD.json',{'revision':1});atomic(self.run/'history/000001.json',{'event':'invocation_started','directory':str(self.folder),'time':'2000-11-04T00:00:00Z'})
  self.key=str(self.run.resolve())
 def events(self,*events):
  (self.folder/'events.jsonl').write_text(''.join(json.dumps(e,ensure_ascii=False)+'\n' for e in events),encoding='utf-8')
 def activity(self):return self.s.activity({'project':self.key})
 def test_transport_timeout_dns_and_http_classification(self):
  for message in ['TimeoutError','请求超时','ECONNRESET','getaddrinfo failed','stream disconnected before completion','Reconnecting... 1/5','HTTP 429','unexpected status code: 503','SSL certificate_verify_failed']:
   with self.subTest(message=message):self.assertIsNotNone(network_problem(message))
  for message in ['SyntaxError','MCP连接未验证','connection restored','Reconnected successfully']:
   with self.subTest(message=message):self.assertIsNone(network_problem(message))
 def test_successful_command_and_agent_discussion_are_not_error_evidence(self):
  self.events({'type':'item.completed','item':{'id':'a','type':'agent_message','text':'以后连接超时应标红'}},
              {'type':'item.completed','item':{'id':'b','type':'command_execution','status':'completed','exit_code':0,'command':'test --timeout 30','aggregated_output':'Documented timeout handling'}})
  self.assertEqual(self.activity()['networkIssues'],[])
 def test_failed_command_and_mcp_error_are_reported(self):
  self.events({'type':'item.completed','item':{'id':'a','type':'command_execution','status':'completed','exit_code':1,'aggregated_output':'Connection refused'}},
              {'type':'item.completed','item':{'id':'b','type':'mcp_tool_call','status':'completed','server':'fixture','tool':'read','result':{'isError':True,'content':[{'type':'text','text':'request timed out'}]}}})
  self.assertEqual({v['category'] for v in self.activity()['networkIssues']},{'connection','timeout'})
  self.assertTrue(all(v['status']=='failed' for v in self.activity()['items']))
 def test_stderr_without_event_file_is_visible_and_redacted(self):
  (self.folder/'stderr.log').write_text('request timed out Authorization: Bearer secret-token\n',encoding='utf-8')
  result=self.activity();self.assertEqual(len(result['networkIssues']),1)
  self.assertNotIn('secret-token',json.dumps(result));self.assertEqual(result['networkIssues'][0]['source'],'Codex stderr')
 def test_later_success_keeps_historical_error_without_claiming_current_outage(self):
  self.events({'type':'error','message':'stream disconnected before completion'}, {'type':'turn.completed','usage':{'input_tokens':1}})
  r=self.activity();self.assertEqual(len(r['networkIssues']),1);self.assertEqual(r['usage']['input_tokens'],1)
  self.assertNotIn('connected',r);self.assertNotIn('connectionStatus',r)
 def test_background_catalog_timeouts_are_hidden_without_changing_logs(self):
  log=self.folder/'stderr.log'
  original=('2000-11-04T08:06:02Z ERROR codex_models_manager::manager: failed to refresh available models: request timed out\n'*55).encode()
  log.write_bytes(original)
  self.assertEqual(self.activity()['networkIssues'],[])
  self.assertEqual(log.read_bytes(),original)
 def test_task_timeouts_remain_visible_alongside_catalog_noise(self):
  (self.folder/'stderr.log').write_text('ERROR codex_models_manager::manager: failed to refresh available models: request timed out\n',encoding='utf-8')
  self.events({'type':'turn.failed','error':{'message':'Task request timed out'}},
              {'type':'item.completed','item':{'id':'tool','type':'mcp_tool_call','status':'failed','error':{'message':'Tool request timed out'}}})
  issues=self.activity()['networkIssues']
  self.assertEqual(len(issues),2)
  self.assertTrue(all(issue['category']=='timeout' and issue['source']!='Codex stderr' for issue in issues))
 def test_incomplete_json_is_not_reported_and_issue_ids_are_stable(self):
  self.events({'type':'turn.failed','error':{'message':'HTTP 503'}})
  before=self.activity()['networkIssues']
  with (self.folder/'events.jsonl').open('a',encoding='utf-8') as f:f.write('{"type":"error","message":"timeout')
  self.assertEqual(before,self.activity()['networkIssues'])
 def test_old_error_is_not_lost_when_display_items_are_capped(self):
  self.events({'type':'error','message':'ECONNRESET'},*({'type':'item.completed','item':{'id':str(i),'type':'agent_message','text':'fixture'}} for i in range(80)))
  r=self.activity();self.assertEqual(len(r['items']),60);self.assertEqual(len(r['networkIssues']),1)

if __name__=='__main__':unittest.main()
