"""Local revision, hand-off and delivery checks without starting a worker."""
import json
from pathlib import Path
import os
import tempfile
import unittest
from unittest.mock import patch
import zipfile

from backend import creation_history, creative_context, creative_store as store
from backend.service import Service, atomic, digest


class CreativeStoreTests(unittest.TestCase):
    def setUp(self):
        base = Path(__file__).resolve().parents[1] / '.test-data'
        base.mkdir(exist_ok=True)
        tmp = tempfile.TemporaryDirectory(dir=base, prefix='revs-')
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.project = self.root / 'one'
        self.workspace = self.project / 'workspace'
        self.other = self.root / 'two'
        self.key = str(self.project)
        self.s = Service(data=self.root / 'desk', studio=self.root / 'studio',
                         runs=self.root / 'runs', imports_only=True)
        guard = patch('subprocess.Popen', side_effect=AssertionError('must stay offline'))
        guard.start()
        self.addCleanup(guard.stop)
        for project in (self.project, self.other):
            atomic(project / 'intent.json', {})
            (project / 'workspace').mkdir()
        atomic(self.s.data / 'index.json', dict(imports=[self.key, str(self.other)], drafts={}, notes={}))
        self.original = self.file('作品/主图.png')

    def file(self, name, content=b'offline fixture'):
        p = self.workspace / name
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(content)
        return p

    def edit(self, op='branch', **payload):
        return store.edit(self.s, dict(payload, project=self.key, op=op))

    def create(self, *paths, **payload):
        return self.edit(paths=list(map(str, paths)), **payload)['versions'][-1]

    def deliver(self, row):
        return store.deliver(self.s, dict(project=self.key, id=row['id']))

    def test_local_decisions_branch_and_reopen_without_rewriting_originals(self):
        self.assertEqual(store.get_state(self.s, self.key), dict(versions=[], current=''))
        first = self.create(self.original, self.original, label='原版', text='保留手柄')
        self.assertEqual(len(first['files']), 1)
        self.assertEqual(first['reason'], '保留手柄')
        self.edit('favorite', id=first['id'])
        for status in ('preserve', 'revise', 'adopted'):
            self.edit('feedback', id=first['id'], status=status, text='决策记录')
        second = self.edit(id=first['id'])['versions'][1]
        self.assertEqual(second['files'], first['files'])
        self.assertEqual(second['feedback'], [])
        self.edit('select', id=first['id'])
        state = store.get_state(Service(data=self.s.data, imports_only=True), self.key)
        self.assertEqual(state['current'], first['id'])
        self.assertTrue(state['versions'][0]['favorite'])
        self.assertEqual([r['status'] for r in state['versions'][0]['feedback']], ['preserve','revise','adopted'])
        self.assertEqual(self.original.read_bytes(), b'offline fixture')
        self.assertEqual(store.get_state(self.s, str(self.other))['versions'], [])

    def test_captured_output_binds_expected_bytes_and_original_branch(self):
        first = self.create(self.original)
        second = self.create(id=first['id'])
        output = self.file('evidence/abc/设计.pdf')
        refs = [{'path':str(self.original), 'sha256':digest(self.original),
                 'region':dict(x=0, y=0, w=.5, h=.5)}]
        args = dict(id=first['id'], activateIfCurrent=first['id'], references=refs)
        with self.assertRaisesRegex(ValueError, '核验记录'):
            self.create(output, expected={str(output):'0'*64}, **args)
        result = self.create(output, expected={str(output):digest(output)}, **args)
        self.assertEqual(result['parent'], first['id'])
        self.assertEqual(result['references'][0]['region'], refs[0]['region'])
        state = store.get_state(self.s, self.key)
        self.assertEqual(len(state['versions']), 3)
        self.assertEqual(state['current'], second['id'])
        with self.assertRaisesRegex(ValueError, '引用文件已变化'):
            self.create(output, references=[dict(refs[0], sha256='1'*64)])

    def test_archive_hash_is_checked_even_if_size_is_unchanged(self):
        base = creation_history.location(self.s.data, self.key)
        p = base / 'v3/图.png'
        p.parent.mkdir(parents=True)
        p.write_bytes(b'abc')
        atomic(base / '.studio-index.json', dict(schema=1, files={
            'v3/图.png':dict(bytes=3, sha256=digest(p), phase='模型', collection='v3', modified='2000-01-01')}))
        with patch.object(self.s, 'files', side_effect=AssertionError('no workspace scan for history')):
            row = self.create(p)
        self.assertEqual(row['files'][0]['sha256'], digest(p))
        p.write_bytes(b'xyz')
        with self.assertRaisesRegex(ValueError, 'SHA-256'):
            self.create(p)
        partial = self.deliver(row)
        self.assertEqual(partial['files'], 0)
        self.assertFalse(partial['verified'])
        self.assertEqual(partial['missing'], ['视觉素材/图.png'])
        with zipfile.ZipFile(partial['path']) as archive:
            self.assertNotIn('视觉素材/图.png', archive.namelist())
            self.assertEqual(json.loads(archive.read('检查记录/manifest.json'))['missing'], partial['missing'])

    def test_creative_import_rejects_unregistered_or_replaced_assets(self):
        source = self.root / '部件.step'
        source.write_bytes(b'abc')
        record = creative_context.import_sources(self.s, dict(project=self.key, paths=[str(source)]))[0]
        p = Path(record['path'])
        self.assertEqual(self.create(p)['files'][0]['category'], '制作资料')
        p.write_bytes(b'xyz')
        with self.assertRaises(ValueError):
            self.create(p)
        with self.assertRaises(ValueError):
            store.resolve_files(self.s, str(self.other), [str(p)])

    def test_previews_are_separated_from_submission_files(self):
        for name in ('00_两张展板预览.jpg','检查_PDF渲染.png','board-preview.pdf','展板缩略图.png'):
            self.assertEqual(store._category(Path(name)), '检查记录')
        self.assertEqual(store._category(Path('展板_终稿.jpg')), '投稿文件')

    def test_snapshot_restores_selected_bytes_and_detects_corruption(self):
        original = self.create(self.original)
        f = original['files'][0]
        snap = Path(f['snapshot'])
        self.original.write_bytes(b'designer revision')
        latest = self.create(self.original, id=original['id'])
        self.assertNotEqual(latest['files'][0]['sha256'], f['sha256'])
        self.assertEqual(self.s.allowed_file(self.key, str(snap)), snap)
        self.assertEqual(store.resolve_files(self.s, self.key, [str(snap)])[0]['sha256'], f['sha256'])
        self.assertIsNone(store.snapshot_file(self.s, str(self.other), str(snap)))
        with self.assertRaises(ValueError):
            store.resolve_files(self.s, str(self.other), [str(snap)])
        package = self.deliver(original)
        self.assertTrue(package['verified'])
        self.assertEqual(package['recovered'], ['视觉素材/主图.png'])
        with zipfile.ZipFile(package['path']) as archive:
            self.assertEqual(archive.read(package['recovered'][0]), b'offline fixture')
        self.original.unlink()
        snap.write_bytes(b'changed on disk')
        with self.assertRaises(ValueError):
            self.s.allowed_file(self.key, str(snap))
        self.assertFalse(self.deliver(original)['verified'])

    def test_delivery_verification_grouping_duplicate_names_and_no_private_paths(self):
        sources = [self.original, self.file('另版/主图.png', b'variant'), self.file('交稿.pdf'),
                   self.file('设计.3dm'), self.file('演示.pptx'), self.file('生产.step'), self.file('核对.txt')]
        row = self.create(*sources, text='private feedback')
        package = self.deliver(row)
        self.assertEqual(package['files'], len(sources))
        self.assertEqual(package['missing'], [])
        self.assertTrue(all(package['categories'].values()))
        target = Path(package['path'])
        self.assertEqual(package['sha256'], digest(target))
        self.assertEqual(store.delivery_file(self.s, self.key, str(target)), target)
        self.assertIsNone(store.delivery_file(self.s, str(self.other), str(target)))
        self.assertNotEqual(self.deliver(row)['path'], str(target))
        with zipfile.ZipFile(target) as archive:
            self.assertEqual(archive.read('视觉素材/主图 (2).png'), b'variant')
            raw = archive.read('检查记录/manifest.json')
            self.assertNotIn(b'private feedback', raw)
            self.assertNotIn(self.root.name.encode(), raw)
            self.assertEqual([r['sha256'] for r in json.loads(raw)['files']], list(map(digest, sources)))
        target.write_bytes(b'changed package')
        with self.assertRaises(ValueError):
            store.delivery_file(self.s, self.key, str(target))

    def test_disallow_unrelated_internal_sensitive_and_linked_files(self):
        out = self.other / 'workspace/file.png'
        out.write_bytes(b'foreign')
        link = self.workspace / 'hard.png'
        os.link(out, link)
        entries = [out, link, self.file('secret.png'), self.file('证据.log'), self.file('资料.zip'),
                   self.file('AGENTS.md'), self.file('status.md'), self.file('.hidden/a.png'),
                   self.file('history/internal.png'), self.file('笔记.txt', b'api_key: SAMPLE_NOT_A_KEY'),
                   self.workspace / '文件/../作品/主图.png', self.file('empty.png', b'')]
        for path in entries:
            with self.subTest(path=path.name), self.assertRaises(ValueError):
                self.create(path)
        self.assertEqual(store.get_state(self.s, self.key)['versions'], [])

    def test_project_ownership_input_limits_and_rollback(self):
        first = self.create()
        with self.assertRaises(ValueError):
            self.deliver(first)
        with self.assertRaises(ValueError):
            self.edit(id='unknown')
        with self.assertRaises(ValueError):
            self.edit(label='x'*129)
        with self.assertRaises(ValueError):
            self.edit('feedback', id=first['id'], status='approved')
        with self.assertRaises(ValueError):
            self.edit('feedback', id=first['id'], text='x'*4001)
        with self.assertRaises(ValueError):
            self.edit(paths=[str(self.original)]*(store.MAX_FILES+1))
        with patch.object(store.shutil, 'copyfileobj', side_effect=OSError('disk full')), self.assertRaises(OSError):
            self.create(self.original)
        self.assertEqual(len(store.get_state(self.s, self.key)['versions']), 1)
        self.assertFalse(list((self.s.data / 'creative').rglob('*.tmp')))
        atomic(self.s.data / 'index.json', dict(imports=[self.key], deletedProjects=[self.key]))
        with self.assertRaises(ValueError):
            store.get_state(self.s, self.key)


if __name__ == '__main__':
    unittest.main()
