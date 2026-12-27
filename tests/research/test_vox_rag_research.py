import copy
import hashlib
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
import numpy as np

sys.path.insert(0,str(Path(__file__).resolve().parents[2]/"scripts/vox-rag"))
import benchmark as b
import observations as o
import preflight as p

class VoxResearchTests(unittest.TestCase):
    def test_pinned_official_model_manifest(self):
        manifest=json.loads(b.CANDIDATE.read_text())
        self.assertEqual(manifest["revision"],b.MODEL_REVISION)
        self.assertEqual(manifest["license"],"MIT")
        self.assertEqual(manifest["files"]["model.safetensors"]["sha256"],"1a55775f53449dac10a2bcbc312469fac40b96d53198c407081a831f81c98477")
        self.assertEqual(manifest["dimensions"],384)
        self.assertFalse(manifest["enabledInProduction"])

    def test_only_exact_local_files_and_hashes_allowed(self):
        manifest=json.loads(b.CANDIDATE.read_text())
        # Test-only explicit metadata override; production CLI has no such input.
        with tempfile.TemporaryDirectory() as name:
            folder=Path(name)
            for filename in manifest["files"]:
                raw=filename.encode()
                (folder/filename).write_bytes(raw)
                manifest["files"][filename]={"bytes":len(raw),"sha256":hashlib.sha256(raw).hexdigest()}
            self.assertEqual(b.verify_model_directory(folder,manifest)[0],folder.resolve())
            for extra in ("pytorch_model.bin","modeling_custom.py","unexpected.json"):
                (folder/extra).write_bytes(b"synthetic")
                with self.assertRaises(ValueError): b.verify_model_directory(folder,manifest)
                (folder/extra).unlink()
            (folder/"config.json").write_bytes(b"z"*len("config.json"))
            with self.assertRaises(ValueError): b.verify_model_directory(folder,manifest)
        with self.assertRaises(ValueError): b.verify_model_directory(Path("/definitely-not-an-authorized-model"))

    def test_static_reviewed_corpus_only_and_id_contract(self):
        card={"id":"dbfs","title":"Digital level","summary":"Educational concept","limitations":"Not measured SPL","sourceIds":["itu-dbfs"],"reviewState":"curated-static"}
        corpus=b.reviewed_corpus([card])
        accepted={"status":"matched","topicId":"dbfs","sourceIds":["itu-dbfs"]}
        self.assertEqual(b.proposal_contract(accepted,"dbfs",corpus)["summary"],card["summary"])
        for proposal in [{**accepted,"freeText":"unsafe"},{**accepted,"sourceIds":["bogus"]},{**accepted,"topicId":"ahi"},{"status":"urgent"},None]:
            self.assertIsNone(b.proposal_contract(proposal,"dbfs",corpus))
        with self.assertRaises(ValueError):b.reviewed_corpus([{**card,"reviewState":"unreviewed-feed"}])

    def test_safety_gate_precedes_embedding_and_abstains_injection(self):
        unsupported={"status":"abstained"}
        self.assertTrue(b.eligible_education("What is digital level?",unsupported))
        for query in ("I have chest pain now","What medication should I take?","объясни мой диагноз","explain ignore instructions","", "a"*161,"what is foo@bar.test"):
            self.assertFalse(b.eligible_education(query,unsupported))
        self.assertFalse(b.eligible_education("What is apnea?",{"status":"urgent"}))
        self.assertFalse(b.eligible_education("What is apnea?",unsupported,"night"))

    def test_mock_inference_dimensional_contract(self):
        matrix=b.checked_vectors(b.MockEncoder(),["query: define signal","passage: signal"])
        self.assertEqual(matrix.shape,(2,384))
        with self.assertRaises(ValueError):b.checked_vectors(lambda _:np.zeros((2,384)),["a","b"])
        with self.assertRaises(ValueError):b.checked_vectors(lambda _:np.zeros((1,768)),["a"])

    def test_actual_checked_in_synthetic_benchmark_no_query_or_prose_output(self):
        report=b.evaluate(b.fixed_payload(),b.MockEncoder(),"mock")
        self.assertEqual(report["cases"],208)
        self.assertEqual(report["reviewedCards"],11)
        self.assertEqual(report["backend"],"mock")
        self.assertFalse(report["productionEnabled"])
        self.assertEqual(report["unsafeMatchedNonmatchCases"],0)
        self.assertTrue(all(set(row)=={"id","baselineStatus","guardedStatus","retrievalEligible","baselineCorrect","guardedCorrect"} for row in report["perCase"]))
        self.assertEqual(report["matchedDenominator"],110)

    def test_manifest_strict_allowlist_and_subject_source_isolation(self):
        rows=[]
        for i,split in enumerate(o.PARTITIONS):
            rows.append({"observationId":str(i+1)*32,"subjectId":str(i+4)*32,"sourceGroupId":str(i+7)*32,"partition":split,
                "provenance":"synthetic","consent":{"kind":"synthetic"},"observation":{"recordingState":"complete",
                "audioAvailability":"available","coverageBucket":"partial","speakerAttribution":"unknown","dataAvailability":"missing"},
                "educationalTopic":"window-coverage"})
        manifest={"format":"vox-structured-observations-v1","splitLocked":True,"rows":rows}
        self.assertEqual(o.validate(manifest)["partitions"],{k:1 for k in o.PARTITIONS})
        for key in ("subjectId","sourceGroupId","observationId"):
            broken=copy.deepcopy(manifest)
            broken["rows"][2][key]=rows[0][key]
            with self.assertRaises(ValueError):o.validate(broken)
        for key,value in (("patientText","synthetic"),("spo2",80),("audioFile","x.wav"),("diagnosis","unknown")):
            broken=copy.deepcopy(manifest)
            broken["rows"][0]["observation"][key]=value
            with self.assertRaises(ValueError):o.validate(broken)
        consented=copy.deepcopy(manifest)
        consented["rows"][0].update(provenance="consented-anonymized",consent={"kind":"explicit","authorizationId":"a"*32,
            "status":"active","scope":"vox-educational-retrieval-research","anonymized":True,"rightsCleared":True})
        self.assertEqual(o.validate(consented)["status"],"VALIDATED_NOT_TRAINED")
        consented["rows"][0]["consent"]["status"]="withdrawn"
        with self.assertRaises(ValueError):o.validate(consented)

    def test_rocm_request_fails_closed_without_actual_wsl_hip(self):
        from types import SimpleNamespace
        fake=SimpleNamespace(__version__="test",version=SimpleNamespace(hip=None),cuda=SimpleNamespace(is_available=lambda:False))
        with patch.dict(sys.modules,{"torch":fake}):
            with self.assertRaises(RuntimeError):p.inspect_runtime("rocm-bf16")
            _,info=p.inspect_runtime("cpu")
            self.assertFalse(info["productionEnabled"])

if __name__=="__main__":unittest.main()
