import copy
import hashlib
import json
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch, Mock

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts/snore-training"))
import infer_temporal_holdout as holdout
from extract_temporal_features import manifest_header, metadata_digest

def digest(n):
    return hashlib.sha256(str(n).encode()).hexdigest()

def fixture():
    clinical = {"format":"snorvox-clinical-reference-v1", "splitLockedBeforeWindowing":True, "recordings":[]}
    fit = manifest_header()
    for i, split in enumerate(("train","calibration","holdout"),1):
        clinical["recordings"].append({
            "kind":"reference", "participantId":f"person-{i}", "householdId":f"home-{i}", "recordingId":f"night-{i}",
            "audioSha256":digest(i), "durationSeconds":180, "split":split,
            "consent":{"authorizationId":f"permit-{i}","status":"active","rightsCleared":True,"clinicalResearchAuthorized":True},
            "reference":{"modality":"PSG","annotationSha256":digest(i+10),"scoringProtocol":"synthetic",
                         "expertReviewed":True,"physiologicSignalsVerified":True,"annotationsComplete":True,
                         "alignment":{"method":"shared-clock","offsetSeconds":0,"maxResidualSeconds":0,"completeRecordingVerified":True},
                         "scorable":[{"start":0,"end":60},{"start":120,"end":180}],
                         "events":[{"kind":"apnea","start":10,"end":20}], "measuredSleep":None}
        })
        fit["recordings"].append({"recordingId":f"night-{i}","file":f"rec-{i}.npy","sha256":digest(i+20),"blockStartsSeconds":[0,120]})
    fit.update(phase="fit", clinicalMetadataSha256=metadata_digest(clinical), planMetadataSha256=digest(100))
    receipt = {**fit,"phase":"independent-holdout","recordings":[copy.deepcopy(fit["recordings"][2])]}
    research = {
        "format":"snorvox-temporal-head-research-v1","status":"CALIBRATION_PROXY_PASSED_NOT_RELEASED",
        "astSha256":fit["astSha256"],"clinicalManifestSha256":digest(101),"featureManifestSha256":digest(102),
        "weightsSha256":digest(103),"seed":20261227,
        "architecture":{"inputWidth":776,"hidden":64,"layers":2,"heads":4,"windowSeconds":5,"windowsPerBlock":12},
        "physicalFields":fit["physicalFields"],
        "physicalNormalization":{"counts":[1,1,1,1],"mean":[0,0,0,0],"scale":[1,1,1,1]},
        "calibrationConstraints":{"minPrecision":0.9,"maxFalseEventsPerHour":1},
        "calibrationProxy":{"threshold":0.8,"precision":0.95,"recall":0.7,"falseEventsPerHour":0.5},
        "holdoutFilesOpened":False,"clinicalValidated":False,
    }
    return clinical,fit,receipt,research

class HoldoutAdapterTests(unittest.TestCase):
    def gate(self, clinical, fit, receipt, research):
        return holdout.validate_bundle(clinical,digest(101),fit,digest(102),receipt,research)

    def test_receipt_must_match_exact_frozen_fit_rows_and_holdout_not_train(self):
        clinical,fit,receipt,research=fixture()
        rows=self.gate(clinical,fit,receipt,research)
        self.assertEqual(list(rows),["night-3"])
        self.assertNotIn("events",rows["night-3"])
        for bad in [
            {**receipt,"phase":"fit"},
            {**receipt,"planMetadataSha256":digest(500)},
            {**receipt,"recordings":[fit["recordings"][0]]},
            {**receipt,"recordings":[{**receipt["recordings"][0],"sha256":digest(500)}]},
        ]:
            with self.assertRaises(ValueError): self.gate(clinical,fit,bad,research)

    def test_candidate_metadata_and_calibration_constraints_fail_closed(self):
        clinical,fit,receipt,research=fixture()
        for bad in [
            {**research,"weightsSha256":"invalid"},
            {**research,"clinicalManifestSha256":digest(900)},
            {**research,"featureManifestSha256":digest(900)},
            {**research,"holdoutFilesOpened":True},
            {**research,"calibrationProxy":{**research["calibrationProxy"],"threshold":0.3,"precision":0.7}},
            {**research,"physicalNormalization":{"counts":[1]*4,"mean":[0]*4,"scale":[0]*4}},
            {**research,"architecture":{**research["architecture"],"inputWidth":768}},
        ]:
            with self.assertRaises(ValueError): self.gate(clinical,fit,receipt,bad)

    def test_missing_full_scorable_rejected_not_silently_excluded(self):
        clinical,fit,receipt,research=fixture()
        clinical["recordings"][2]["reference"]["scorable"]=[{"start":0,"end":180}]
        val=metadata_digest(clinical)
        fit["clinicalMetadataSha256"]=val
        receipt["clinicalMetadataSha256"]=val
        with self.assertRaisesRegex(ValueError,"coverage"): self.gate(clinical,fit,receipt,research)

    def test_inference_uses_frozen_threshold_only_holdout_features_and_pooled_runs_without_bridging_gap(self):
        clinical,fit,receipt,research=fixture()
        rows=self.gate(clinical,fit,receipt,research)
        x=np.zeros((2,12,776),dtype=np.float32)
        values=iter([[.1]*10+[.8,.9],[.9,.8]+[.1]*10])
        with patch.object(holdout.prep,"open_features",return_value=x) as opened, patch.object(holdout,"verify_feature_after"):
            result=holdout.predict_recordings(rows, Path("."),research,lambda _:next(values))
        self.assertEqual([call.args[1]["recordingId"] for call in opened.call_args_list],["night-3"])
        self.assertEqual(result,[{"recordingId":"night-3","analyzed":[{"start":0,"end":60},{"start":120,"end":180}],"events":[{"start":50,"end":60,"kind":"respiratory"},{"start":120,"end":130,"kind":"respiratory"}]}])

    def test_real_npy_checksum_and_holdout_only_file_access(self):
        clinical,fit,receipt,research=fixture()
        with tempfile.TemporaryDirectory() as d:
            root=Path(d).resolve()
            file=root/"rec-3.npy"
            np.save(file,np.zeros((2,12,776),dtype="<f4"),allow_pickle=False)
            sha=hashlib.sha256(file.read_bytes()).hexdigest()
            fit["recordings"][2]["sha256"]=sha
            receipt["recordings"][0]["sha256"]=sha
            rows=self.gate(clinical,fit,receipt,research)
            # No train/calibration feature files exist in this isolated directory.
            pred=holdout.predict_recordings(rows,root,research,lambda _: [.1]*12)
            self.assertEqual(pred[0]["events"],[])
            with file.open("ab") as stream: stream.write(b"x")
            with self.assertRaises(ValueError):
                holdout.predict_recordings(rows,root,research,lambda _: [.1]*12)

    def test_bad_probs_cannot_produce_a_partial_report(self):
        clinical,fit,receipt,research=fixture()
        rows=self.gate(clinical,fit,receipt,research)
        x=np.zeros((2,12,776),dtype=np.float32)
        for bad in [[.1]*11,[float("nan")]*12,[1.1]*12]:
            with patch.object(holdout.prep,"open_features",return_value=x), self.assertRaises(ValueError):
                holdout.predict_recordings(rows,Path("."),research,lambda _:bad)

    def test_checkpoint_loader_never_falls_back_to_untrusted_pickle(self):
        fake=SimpleNamespace(load=Mock(side_effect=RuntimeError("unsupported weights_only")))
        with self.assertRaises(RuntimeError): holdout.load_state_bytes(fake,b"not a checkpoint")
        self.assertEqual(fake.load.call_count,1)
        self.assertEqual(fake.load.call_args.kwargs,{"map_location":"cpu","weights_only":True})

    def test_verified_candidate_bytes_bound_to_external_pins_and_sidecar(self):
        raw=b"synthetic-checkpoint-not-loaded"
        report={"weightsSha256":hashlib.sha256(raw).hexdigest()}
        meta=json.dumps(report).encode()
        rs=hashlib.sha256(meta).hexdigest(); ws=report["weightsSha256"]
        with tempfile.TemporaryDirectory() as d:
            root=Path(d).resolve()
            (root/"head.pt").write_bytes(raw)
            (root/"research.json").write_bytes(meta)
            (root/"SHA256SUMS").write_text(f"{ws}  head.pt\n{rs}  research.json\n",encoding="ascii")
            self.assertEqual(holdout.verified_candidate(root,rs,ws),(report,raw))
            with self.assertRaises(ValueError): holdout.verified_candidate(root,digest(900),ws)
            (root/"head.pt").write_bytes(b"tampered")
            with self.assertRaises(ValueError): holdout.verified_candidate(root,rs,ws)

    @unittest.skipUnless(__import__("importlib").util.find_spec("torch"), "PyTorch absent: run on authorized CPU host")
    def test_real_cpu_checkpoint_roundtrip_when_torch_available(self):
        import io
        import torch
        import train_temporal_research as trainer
        _,_,_,research=fixture()
        torch.manual_seed(20261227)
        model=trainer.build_head(torch,776).cpu().float().eval()
        buffer=io.BytesIO()
        torch.save({k:v.detach().cpu().contiguous() for k,v in model.state_dict().items()},buffer)
        infer=holdout.cpu_predictor(torch,buffer.getvalue(),research)
        x=np.zeros((12,776),dtype=np.float32)
        with torch.inference_mode():
            expected=torch.sigmoid(model(torch.from_numpy(x).unsqueeze(0)))[0].tolist()
        np.testing.assert_allclose(infer(x),expected,rtol=0,atol=1e-6)

if __name__=="__main__": unittest.main()
