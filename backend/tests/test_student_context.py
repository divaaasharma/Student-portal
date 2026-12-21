"""Unit tests for student_context (no Postgres / Redis required)."""
from __future__ import annotations

import unittest
from datetime import datetime, timedelta, timezone

from modules.student.student_context import (
    StudentContext,
    aggregate_recent_topics,
    days_until_exam,
    _decay,
)


class StudentContextTests(unittest.TestCase):
    def test_decay_halflife(self):
        now = datetime.now(timezone.utc)
        fresh = _decay(now)
        week = _decay(now - timedelta(days=7))
        self.assertAlmostEqual(fresh, 1.0, places=5)
        self.assertAlmostEqual(week, 0.5, places=5)

    def test_router_brief_includes_weak_and_docs(self):
        ctx = StudentContext(
            exam_target="NEET-PG",
            days_to_exam=12,
            weak_topics=[{"topic": "heart failure", "score": 0.4}],
            recent_topics=[{"topic": "ACE inhibitors", "weight": 1.2, "sources": ["study"]}],
            active_docs=[{"id": "1", "title": "Cardio lecture.pdf"}],
            cards_due=6,
            last_voice_turns=[{"utterance": "explain that again", "intent": "tutor"}],
        )
        brief = ctx.router_brief()
        self.assertIn("heart failure", brief)
        self.assertIn("Cardio lecture.pdf", brief)
        self.assertIn("due_cards=6", brief)
        self.assertIn("explain that again", brief)

    def test_slice_for_tutor_allowlist(self):
        ctx = StudentContext(
            weak_topics=[{"topic": "anemia"}],
            peer_chat_topics=["should not leak to tutor"],
        )
        sl = ctx.slice_for("tutor")
        self.assertIn("weak_topics", sl)
        self.assertNotIn("peer_chat_topics", sl)
        self.assertIn("style", sl)

    def test_aggregate_topics_weights_study_over_settings(self):
        now = datetime.now(timezone.utc)
        acts = [
            {"source": "study", "topic_text": "Heart failure", "ts": now, "payload": {}},
            {"source": "settings", "topic_text": "Heart failure", "ts": now, "payload": {}},
        ]
        ranked = aggregate_recent_topics(acts, now=now)
        self.assertEqual(ranked[0]["topic"], "Heart failure")
        self.assertGreater(ranked[0]["weight"], 0.9)

    def test_is_drug_flag_surfaces_in_recent_topics(self):
        now = datetime.now(timezone.utc)
        acts = [
            {
                "source": "medical_research",
                "topic_text": "lisinopril",
                "ts": now,
                "payload": {"is_drug": True},
            }
        ]
        ranked = aggregate_recent_topics(acts, now=now)
        self.assertTrue(ranked[0]["is_drug"])
        drug_slice = StudentContext(recent_topics=ranked).slice_for("drug")
        self.assertEqual(drug_slice["recent_drug_mentions"][0]["topic"], "lisinopril")

    def test_days_until_exam(self):
        today = datetime(2026, 1, 1, tzinfo=timezone.utc).date()
        self.assertEqual(days_until_exam(datetime(2026, 1, 11), anchor=today), 10)


if __name__ == "__main__":
    unittest.main()