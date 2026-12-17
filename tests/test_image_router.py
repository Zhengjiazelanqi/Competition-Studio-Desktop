from dataclasses import replace
from decimal import Decimal
import unittest

from backend.image_router import Model, Quote, Review, Settings, registry, route


class OfflineImageRouterTest(unittest.TestCase):
    def setUp(self):
        self.settings = Settings('generate', '1024x1024')
        self.flare = Model('fixture-fast', 'mock', 'verified', frozenset({self.settings}),
                           'mock:capability', 'flare')
        self.sunburst = replace(self.flare, model_id='fixture-detail', family='sunburst')

    def test_listing_preserves_exact_ids_without_inferring_capabilities(self):
        entries = registry('mock', [self.flare.model_id, 'Vendor/GPT-Image-2.6-Flare'],
                           [self.flare, self.sunburst, replace(self.flare, provider='another')])
        self.assertEqual({m.model_id: m.status for m in entries}, {
            self.flare.model_id: 'verified', self.sunburst.model_id: 'missing',
            'Vendor/GPT-Image-2.6-Flare': 'listed',
        })
        self.assertEqual(route(entries, 'hero', self.settings)['model'], self.flare.model_id)

    def test_task_preference_changes_the_plan(self):
        entries = [self.flare, self.sunburst]
        self.assertEqual(route(entries, 'concept', self.settings)['model'], self.flare.model_id)
        self.assertEqual(route(entries, 'hero', self.settings)['model'], self.sunburst.model_id)

    def test_manual_selection_does_not_fall_back(self):
        entries = [self.flare, self.sunburst]
        self.assertEqual(route(entries, 'hero', self.settings, manual_id=self.flare.model_id)['model'],
                         self.flare.model_id)
        self.assertEqual(route(entries, 'hero', self.settings, manual_id='unknown')['status'], 'blocked')
        self.assertEqual(route(entries, 'hero', self.settings, manual_id=self.sunburst.model_id,
                               allowed_ids={self.flare.model_id})['status'], 'blocked')

    def test_unavailable_model_and_unknown_capability(self):
        entries = [replace(self.sunburst, status='forbidden'), self.flare]
        self.assertEqual(route(entries, 'hero', self.settings)['model'], self.flare.model_id)
        self.assertEqual(route(registry('mock', ['fixture-only']), 'hero', self.settings)['status'],
                         'blocked')

    def test_budget_checks_currency_and_setting_and_uses_conservative_quote(self):
        small = Quote(self.settings, Decimal('0.10'), 'USD', 'mock:quote1')
        large = replace(small, amount=Decimal('0.20'), evidence='mock:quote2')
        model = replace(self.flare, quotes=(small, large))
        self.assertEqual(route([model], 'concept', self.settings, remaining=Decimal('0.15'),
                               currency='USD')['status'], 'blocked')
        self.assertEqual(route([model], 'concept', self.settings, remaining=Decimal('1'),
                               currency='CNY')['status'], 'blocked')
        plan = route([model], 'concept', self.settings, remaining=Decimal('0.20'), currency='USD')
        self.assertEqual(plan['estimated_cost'], '0.20')
        self.assertEqual(plan['quote_evidence'], 'mock:quote2')

    def test_geometry_requires_reference_and_comparable_review(self):
        settings = Settings('edit', self.settings.size)
        review = Review('geometry', settings, 'mock:review', (('geometry', 5), ('parts', 5)), 10, 'a' * 64)
        model = replace(self.flare, settings=frozenset({settings}), reviews=(review,))
        self.assertEqual(route([model], 'geometry', settings)['status'], 'blocked')
        self.assertEqual(route([replace(model, reviews=())], 'geometry', settings,
                               reference_sha256='a' * 64)['status'], 'blocked')
        self.assertEqual(route([model], 'geometry', settings, reference_sha256='a' * 64)['model'],
                         model.model_id)

    def test_measured_quality_can_override_family_preference(self):
        review = Review('hero', self.settings, 'mock:review',
                        (('cmf', 5), ('perspective', 5), ('composition', 5)), 10)
        model = replace(self.flare, reviews=(review,))
        plan = route([model, self.sunburst], 'hero', self.settings)
        self.assertEqual(plan['model'], model.model_id)
        self.assertEqual(plan['review_evidence'], ['mock:review'])

    def test_priority_and_allowlist_change_ranking_with_auditable_signals(self):
        best = Review('concept', self.settings, 'mock:visual', (('composition', 5), ('defects', 5)), 10)
        fast = Review('concept', self.settings, 'mock:fast', (('composition', 3), ('defects', 3)), 2)
        models = [replace(self.flare, reviews=(best,)), replace(self.sunburst, reviews=(fast,))]
        self.assertEqual(route(models, 'concept', self.settings)['model'], self.flare.model_id)
        speed = route(models, 'concept', self.settings, priority='speed')
        self.assertEqual(speed['model'], self.sunburst.model_id)
        self.assertIn('2.0 秒', speed['reason'])
        limited = route(models, 'concept', self.settings, priority='speed', allowed_ids={self.flare.model_id})
        self.assertEqual(limited['model'], self.flare.model_id)
        self.assertEqual(limited['excluded'][self.sunburst.model_id], '超出允许的模型范围')

    def test_agent_quality_is_advisory_and_partial_human_scores_win(self):
        agent = Review('concept', self.settings, 'mock:agent',
                       (('composition', 5), ('defects', 5)), 1)
        model = replace(self.sunburst, agent_reviews=(agent,))
        plan = route([self.flare, model], 'concept', self.settings)
        self.assertEqual(plan['model'], model.model_id)
        self.assertEqual(plan['quality_basis']['agentEvidence'], ['mock:agent'])
        self.assertIn('Agent 辅助评分', plan['reason'])
        self.assertNotIn('平均', plan['reason'])  # No duplicate/fabricated timing observation.
        human = replace(agent, evidence='mock:human', scores=(('composition', 0),))
        plan = route([replace(model, reviews=(human,))], 'concept', self.settings)
        self.assertLess(plan['quality_basis']['contribution'], 0)
        self.assertEqual(plan['quality_basis']['meanScore'], 2.5)
        self.assertEqual(plan['quality_basis']['scoreEvidence'], ['mock:agent', 'mock:human'])
        bad = replace(agent, scores=(('composition', 0), ('defects', 0)))
        plan = route([self.flare, replace(model, agent_reviews=(bad,))], 'concept', self.settings)
        self.assertEqual(plan['model'], self.flare.model_id)

    def test_agent_cannot_unlock_geometry_or_override_manual_model(self):
        settings = Settings('edit', '1024x1024')
        agent = Review('geometry', settings, 'mock:agent',
                       (('geometry', 5), ('parts', 5)), 10, 'a' * 64)
        model = replace(self.flare, settings=frozenset({settings}), agent_reviews=(agent,))
        self.assertEqual(route([model], 'geometry', settings, reference_sha256='a' * 64)['status'], 'blocked')
        good = replace(agent, task='concept', settings=self.settings,
                       scores=(('composition', 5), ('defects', 5)))
        plan = route([self.flare, replace(self.sunburst, agent_reviews=(good,))],
                     'concept', self.settings, manual_id=self.flare.model_id)
        self.assertEqual(plan['model'], self.flare.model_id)

    def test_advisory_scores_require_matching_task_settings_and_evidence(self):
        agent = Review('hero', self.settings, 'mock:agent', (('composition', 5),), 10)
        for review in (agent, replace(agent, task='concept', settings=Settings('edit', '1024x1024')),
                       replace(agent, task='concept', evidence='')):
            plan = route([self.flare, replace(self.sunburst, agent_reviews=(review,))], 'concept', self.settings)
            self.assertEqual(plan['model'], self.flare.model_id)
            self.assertEqual(plan['quality_basis']['scoreEvidence'], [])


if __name__ == '__main__':
    unittest.main()
