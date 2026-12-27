import copy
import hashlib
import json
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch
import wave

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts/snore-training"))
import extract_temporal_features as e
import prepare_temporal_research as p


class ExtractionTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.audio = self.root / "audio"
        self.audio.mkdir()
        self.output = self.root / "ast-temporal-fit"
        self.clinical = {"format":"snorvox-clinical-reference-v1", "splitLockedBeforeWindowing":True, "recordings":[]}
        self.plan = {"format": e.PLAN_FORMAT, "recordings":[]}
        for i, split in enumerate(p.PARTITIONS):
            rid = f"r{i}"
            path = self.audio / f"{rid}.wav"
            pcm = np.ones(60 * 16000, dtype="<i2") * (i+1)*100
            pcm[:80000] = 0
            with wave.open(str(path), "wb") as w:
                w.setparams((1,2,16000,0,"NONE","not compressed"))
                w.writeframes(pcm.tobytes())
            self.clinical["recordings"].append({
                "recordingId":rid,"participantId":f"p{i}","householdId":f"h{i}",
                "audioSha256":hashlib.sha256(path.read_bytes()).hexdigest(),
                "durationSeconds":60,"split":split,"kind":"reference",
                "consent":{"authorizationId":f"c{i}","status":"active","rightsCleared":True,"clinicalResearchAuthorized":True},
                "reference":{"modality":"PSG","expertReviewed":True,"physiologicSignalsVerified":True,
                    "annotationsComplete":True,"annotationSha256":"a"*64,"scoringProtocol":"synthetic",
                    "alignment":{"method":"shared-clock","completeRecordingVerified":True,"maxResidualSeconds":0,"offsetSeconds":0},
                    "scorable":[{"start":0,"end":60}],"events":[{"start":10,"end":20,"kind":"apnea"}]}})
            self.plan["recordings"].append({"recordingId":rid,"audioFile":path.name,"blockStartsSeconds":[0]})

    @staticmethod
    def infer(samples):
        assert samples.dtype == np.float32 and samples.shape == (80000,)
        return np.full((1,768), samples[-1], dtype=np.float32), np.array([0], dtype=np.float32)

    def holdout(self):
        location = self.root / "ast-temporal-holdout"
        e.extract(self.clinical,self.plan,"independent-holdout",None,self.audio,location,lambda:self.infer)
        return json.loads((location/"holdout-receipt.json").read_text())

    def test_synthetic_extraction_preparation_and_no_holdout_file_access(self):
        receipt = self.holdout()
        (self.audio/"r2.wav").unlink()
        report = e.extract(self.clinical,self.plan,"fit",receipt,self.audio,self.output,lambda:self.infer)
        self.assertEqual(report["recordings"],2)
        self.assertFalse(report["holdoutFilesOpened"])
        manifest=json.loads((self.output/"ast-temporal-features.json").read_text())
        self.assertFalse((self.output/e.filename("r2")).exists())
        prepared=p.prepare(self.clinical,manifest,self.output)
        self.assertEqual(prepared["train"]["positiveWindows"],2)
        self.assertNotIn("positiveWindows",prepared["holdout"])
        a=np.load(self.output/e.filename("r0"),allow_pickle=False)
        self.assertEqual(a.shape,(1,12,776))
        self.assertEqual(a.dtype,np.dtype("<f4"))
        np.testing.assert_array_equal(a[0,0,768:776],[0,0,0,.5,0,0,1,1])
        self.assertEqual(a[0,1,768],5)
        self.assertEqual(a[0,1,769],60)
        self.assertEqual(a[0,1,0],np.float32(100/32768))
        np.testing.assert_array_equal(a[0,1,772:776],[1,1,1,1])

    def test_fit_needs_receipt_and_rejects_stale_metadata(self):
        with self.assertRaises(ValueError):
            e.preflight(self.clinical,self.plan,"fit")
        receipt=self.holdout()
        stale=copy.deepcopy(self.plan)
        stale["recordings"][0]["audioFile"]="other.wav"
        with self.assertRaises(ValueError):
            e.preflight(self.clinical,stale,"fit",receipt)

    def test_independent_phase_refuses_other_partitions_and_fit_without_rights(self):
        (self.audio/"r0.wav").unlink()
        (self.audio/"r1.wav").unlink()
        receipt=self.holdout()
        self.assertEqual(len(receipt["recordings"]),1)
        self.clinical["recordings"][0]["consent"]["rightsCleared"]=False
        with self.assertRaises(ValueError):
            e.preflight(self.clinical,self.plan,"fit",receipt)

    def test_preflight_leakage_and_unsafe_paths(self):
        for key in ["participantId","householdId","audioSha256"]:
            clinical=copy.deepcopy(self.clinical)
            clinical["recordings"][2][key]=clinical["recordings"][0][key]
            with self.assertRaises(ValueError):
                e.preflight(clinical,self.plan,"independent-holdout")
        unsafe=copy.deepcopy(self.plan)
        unsafe["recordings"][0]["audioFile"]="../r0.wav"
        with self.assertRaises(ValueError):
            e.preflight(self.clinical,unsafe,"independent-holdout")

    def test_checksum_error_leaves_no_output(self):
        receipt=self.holdout()
        with (self.audio/"r0.wav").open("ab") as stream:
            stream.write(b"x")
        with self.assertRaises(ValueError):
            e.extract(self.clinical,self.plan,"fit",receipt,self.audio,self.output,lambda:self.infer)
        self.assertFalse(self.output.exists())

    def test_malformed_tensors_and_invalid_pcm(self):
        receipt=self.holdout()
        with self.assertRaises(ValueError):
            e.extract(self.clinical,self.plan,"fit",receipt,self.audio,self.output,lambda:lambda _: (np.zeros((768,),dtype=np.float32), np.array([0],dtype=np.float32)))
        self.assertFalse(self.output.exists())
        with (self.audio/"r0.wav").open("r+b") as stream:
            stream.seek(24)
            stream.write((8000).to_bytes(4,"little"))
        self.clinical["recordings"][0]["audioSha256"]=hashlib.sha256((self.audio/"r0.wav").read_bytes()).hexdigest()
        with self.assertRaises(ValueError):
            e.extract_recording(self.clinical["recordings"][0],self.plan["recordings"][0],self.audio,self.root/"invalid.npy",self.infer)

    def test_pins_are_checked_before_inference(self):
        path=self.root/"artifact"
        path.write_bytes(b"synthetic")
        digest=hashlib.sha256(b"synthetic").hexdigest()
        self.assertEqual(e.pinned_bytes(path,9,digest),b"synthetic")
        for size, checksum in [(8,digest),(9,"0"*64)]:
            with self.assertRaises(ValueError):
                e.pinned_bytes(path,size,checksum)
        with self.assertRaises(ValueError):
            e.FrozenAst(path,path)
        with patch.object(e,"pinned_bytes",side_effect=ValueError("pin")) as pin:
            with self.assertRaises(ValueError):
                e.FrozenAst(path,path)
            pin.assert_called_once_with(path,e.HEAD_BYTES,e.HEAD_SHA256)

    def test_frozen_runtime_contract_with_mock(self):
        head = json.dumps({"modelVersion":"v6.2-ast-finetuned","embeddingDimensions":768,
            "windowSeconds":5,"sampleRate":16000,"outputs":{"snore":{"threshold":.84}}}).encode()
        model = b"mock-model"
        class Session:
            def __init__(inner, data, sess_options, providers):
                self.assertEqual(data, model)
                self.assertEqual(providers, ["CPUExecutionProvider"])
                self.assertEqual(sess_options.intra_op_num_threads, 2)
            def get_providers(inner): return ["CPUExecutionProvider"]
            def get_inputs(inner): return [SimpleNamespace(name="waveform",type="tensor(float)",shape=[1,80000])]
            def get_outputs(inner): return [SimpleNamespace(name=k,type="tensor(float)") for k in ("embedding","logits")]
            def run(inner, names, feed):
                self.assertEqual(names, ["embedding","logits"])
                self.assertEqual(feed["waveform"].shape,(1,80000))
                self.assertEqual(feed["waveform"].dtype,np.float32)
                return self.infer(feed["waveform"][0])
        fake=SimpleNamespace(SessionOptions=SimpleNamespace,InferenceSession=Session)
        with patch.dict(sys.modules,{"onnxruntime":fake}), patch.object(e,"pinned_bytes",side_effect=[head,model]) as pin:
            ast=e.FrozenAst(Path("encoder"),Path("head"))
            result=ast(np.zeros(80000,dtype=np.float32))
            self.assertEqual(result[0].shape,(1,768))
            self.assertEqual(pin.call_args_list[1].args,(Path("encoder"),e.MODEL_BYTES,e.AST_SHA256))

    def test_existing_output_refused_before_model(self):
        receipt=self.holdout()
        self.output.mkdir()
        with self.assertRaises(ValueError):
            e.extract(self.clinical,self.plan,"fit",receipt,self.audio,self.output,lambda:self.fail("model should not be opened"))

if __name__=="__main__":
    unittest.main()
