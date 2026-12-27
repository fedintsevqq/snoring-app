"""CPU-only parser, provenance, split and pin tests; no model dependencies."""
import copy
import hashlib
import importlib.util
import json
from pathlib import Path
import sys
import tempfile
import unittest

DIR=Path(__file__).resolve().parents[2]/"scripts/vox-rag"
sys.path.insert(0,str(DIR))
spec=importlib.util.spec_from_file_location("vox_lora",DIR/"train-vox-lora.py")
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)

def document():
    rows=[]
    for i,(partition,topic) in enumerate((("train","snoring"),("calibration","dbfs"),("holdout","apnea")),1):
        rows.append({"exampleId":f"{i:032x}","subjectId":f"{i+3:032x}","sourceGroupId":f"{i+6:032x}","partition":partition,"provenance":"synthetic","consent":{"kind":"synthetic"},"reviewed":True,"language":"ru","topic":topic,"task":"education"})
    return {"format":"vox-lora-routing-v1","splitLocked":True,"rows":rows}

class Tests(unittest.TestCase):
    def test_holdout_absent_from_fit(self):
        fit,counts=m.validate_examples(document())
        self.assertEqual(counts,{"train":1,"calibration":1,"holdout":1})
        self.assertEqual(set(fit),{"train","calibration"})
        self.assertNotIn("apnea",str(fit))
        self.assertNotIn(document()["rows"][0]["subjectId"],str(fit))
    def test_split_both_identity_axes(self):
        for axis in ("subjectId","sourceGroupId"):
            d=document();d["rows"][2][axis]=d["rows"][0][axis]
            with self.assertRaises(ValueError): m.validate_examples(d)
    def test_duplicate_task_even_with_disjoint_identity(self):
        d=document();d["rows"][2]["topic"]="snoring"
        with self.assertRaises(ValueError): m.validate_examples(d)
    def test_free_text_consent_review_fail_closed(self):
        for key,value in (("clinicalText","private"),("reviewed",False),("topic","unknown"),("provenance","consented-anonymized")):
            d=document();d["rows"][0][key]=value
            with self.assertRaises(ValueError):m.validate_examples(d)
    def test_consent_exact_fine_tuning_scope(self):
        d=document();r=d["rows"][0];r["provenance"]="consented-anonymized"
        r["consent"]={"kind":"explicit","authorizationId":"a"*32,"status":"active","scope":"vox-educational-routing-fine-tuning","anonymized":True,"rightsCleared":True}
        m.validate_examples(d)
        r["consent"]["scope"]="vox-educational-retrieval-research"
        with self.assertRaises(ValueError):m.validate_examples(d)
    def test_lock_and_symlink(self):
        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp)/"data.json";p.write_text(json.dumps(document()))
            sha=m.digest(p.read_bytes())
            m.locked_dataset(p,sha)
            with self.assertRaises(ValueError):m.locked_dataset(p,"0"*64)
            link=Path(tmp)/"link";link.symlink_to(p)
            with self.assertRaises(ValueError):m.locked_dataset(link,sha)
    def test_model_allowlist_pin_checksum_no_model_load(self):
        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp);(p/"config.json").write_bytes(b"abc");(p/"model.safetensors").write_bytes(b"def")
            c={"revision":m.REVISION,"modelId":"Qwen/Qwen3-1.7B","license":"Apache-2.0","files":{"config.json":{"bytes":3,"gitBlobSha1":hashlib.sha1(b"blob 3\0abc").hexdigest()},"model.safetensors":{"bytes":3,"sha256":m.digest(b"def")}}}
            m.verify_model(p,c)
            (p/"model.safetensors").write_bytes(b"bad")
            with self.assertRaises(ValueError):m.verify_model(p,c)
            (p/"model.safetensors").write_bytes(b"def");(p/"remote.py").write_text("")
            with self.assertRaises(ValueError):m.verify_model(p,c)
    def test_prompt_labels_and_no_truncation(self):
        class Tokenizer:
            eos_token_id=7
            def encode(self,x,add_special_tokens):return [1]*len(x)
        ids,labels=m.encode_example(Tokenizer(),("abc","def"))
        self.assertEqual(ids,[1,1,1,1,1,1,7]);self.assertEqual(labels,[-100,-100,-100,1,1,1,7])
        with self.assertRaises(ValueError):m.encode_example(Tokenizer(),("x"*512,"z"))
    def test_cli_default_checks_only(self):
        args=m.args_for(["--dataset","x.json","--dataset-sha256","a"*64])
        self.assertFalse(args.train)
        with self.assertRaises(SystemExit):m.args_for(["--dataset","x.json","--dataset-sha256","a"*64,"--train"])
    def test_official_candidates_defer_4b(self):
        pin=json.loads(m.PIN.read_text())
        self.assertEqual(pin["candidate"]["revision"],m.REVISION)
        self.assertFalse(pin["deferred"]["trainingEnabled"])
        self.assertFalse(pin["enabledInProduction"])

if __name__=="__main__":unittest.main()
