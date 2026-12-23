import importlib.util
from pathlib import Path
import tempfile
import unittest

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "snore-training" / "parse_alice_rml_to_tsv.py"
SPEC = importlib.util.spec_from_file_location("parse_alice_rml_to_tsv", SCRIPT)
parser_module = importlib.util.module_from_spec(SPEC)
assert SPEC.loader is not None
SPEC.loader.exec_module(parser_module)


class AliceRmlParserTests(unittest.TestCase):
    def test_scored_events_and_sleep_stages(self):
        xml = '''<?xml version="1.0"?>
        <RML xmlns="urn:alice:test">
          <ScoredEvents>
            <ScoredEvent><EventType>Respiratory</EventType><EventConcept>Obstructive Apnea</EventConcept><Start>10</Start><Duration>12</Duration></ScoredEvent>
            <ScoredEvent><EventConcept>Snoring</EventConcept><Start>30.5</Start><Duration>4</Duration></ScoredEvent>
            <ScoredEvent><EventConcept>Hypopnea</EventConcept><Start>50</Start><Duration>8</Duration></ScoredEvent>
            <ScoredEvent><EventConcept>Sleep stage N2</EventConcept><Start>0</Start><Duration>120</Duration></ScoredEvent>
            <ScoredEvent><EventConcept>Wake</EventConcept><Start>120</Start><Duration>30</Duration></ScoredEvent>
          </ScoredEvents>
        </RML>'''
        with tempfile.TemporaryDirectory() as directory:
            rml = Path(directory) / "sample.rml"
            rml.write_text(xml, encoding="utf-8")
            events, stages = parser_module.read_rml(rml, 0)
        self.assertEqual([(e[2], e[3]) for e in events], [("apnea", "other"), ("snore", "snore"), ("hypopnea", "other")])
        self.assertEqual(stages, [(0.0, 120.0)])
        normal = parser_module.normal_windows(stages, [(e[0], e[1]) for e in events], None, 5, 60, False)
        self.assertEqual(normal, [(0.0, 5.0), (60.0, 65.0)])

    def test_ambiguous_absolute_timestamp_is_ignored_without_recording_start(self):
        xml = '''<RML><ScoredEvent><EventConcept>Snoring</EventConcept>
        <Start>2024-01-02T03:04:05Z</Start><Duration>4</Duration></ScoredEvent></RML>'''
        with tempfile.TemporaryDirectory() as directory:
            rml = Path(directory) / "sample.rml"
            rml.write_text(xml, encoding="utf-8")
            events, _ = parser_module.read_rml(rml, 0)
        self.assertEqual(events, [])


if __name__ == "__main__":
    unittest.main()
