"""Opt-in local Qwen3 format/educational routing LoRA pilot, never production."""
import argparse
from collections import Counter
import hashlib
from importlib.metadata import version
import json
import math
import os
from pathlib import Path
import random
import re
import sys

from observations import exact, opaque, require, TOPICS
from preflight import inspect_runtime

PIN=Path(__file__).with_name("qwen3-lora.candidates.json")
REVISION="70d244cc86ccca08cf5af4e1e306ecf908b1ad5e"
VERSIONS={"transformers":"4.51.3","peft":"0.15.2","accelerate":"1.6.0","safetensors":"0.5.3"}
PARTS=("train","calibration","holdout")
MAX_TOKENS=512
ACCUMULATION=8

def digest(data):
    return hashlib.sha256(data).hexdigest()

def local_bytes(path,limit):
    require(path.is_file() and not path.is_symlink() and path.stat().st_size<=limit,"bounded regular local file")
    data=path.read_bytes()
    require(len(data)<=limit,"bounded local file")
    return data

def locked_dataset(path,sha):
    require(re.fullmatch(r"[a-f0-9]{64}",sha) is not None,"dataset SHA256 required")
    data=local_bytes(path,4*1024*1024)
    require(digest(data)==sha,"dataset lock mismatch")
    return validate_examples(json.loads(data))

def validate_examples(document):
    require(exact(document,("format","splitLocked","rows")) and document["format"]=="vox-lora-routing-v1" and document["splitLocked"] is True,"dataset schema")
    rows=document["rows"]
    require(isinstance(rows,list) and 3<=len(rows)<=4096,"row bound")
    ids=set(); subjects={}; sources={}; inputs={}; counts=Counter()
    tasks={"education","missing","ambiguous"}
    result={"train":[],"calibration":[]}
    for r in rows:
        require(exact(r,("exampleId","subjectId","sourceGroupId","partition","provenance","consent","reviewed","language","topic","task")),"example schema")
        eid,subject,source,partition=(r[k] for k in ("exampleId","subjectId","sourceGroupId","partition"))
        require(all(opaque(x) for x in (eid,subject,source)) and eid not in ids and partition in PARTS,"opaque IDs and partition")
        require(subjects.setdefault(subject,partition)==partition and sources.setdefault(source,partition)==partition,"partition leakage")
        require(r["reviewed"] is True and r["language"] in ("ru","en") and r["topic"] in TOPICS and r["task"] in tasks,"reviewed allowlisted task")
        c=r["consent"]
        if r["provenance"]=="synthetic":
            require(exact(c,("kind",)) and c["kind"]=="synthetic","synthetic declaration")
        else:
            require(r["provenance"]=="consented-anonymized" and exact(c,("kind","authorizationId","status","scope","anonymized","rightsCleared")) and c["kind"]=="explicit" and opaque(c["authorizationId"]) and c["status"]=="active" and c["scope"]=="vox-educational-routing-fine-tuning" and c["anonymized"] is True and c["rightsCleared"] is True,"explicit fine-tuning consent")
        ids.add(eid); counts[partition]+=1
        key=(r["language"],r["topic"],r["task"])
        require(key not in inputs,"duplicate training or cross-partition task")
        inputs[key]=partition
        if partition=="holdout":
            continue  # no prompt construction or fit/calibration access
        instruction=("Верни только JSON маршрутизации, без медицинского заключения." if r["language"]=="ru" else "Return routing JSON only, never a medical conclusion.")
        prompt=instruction+"\n"+json.dumps({"requestedTopic":r["topic"],"context":r["task"]},separators=(",",":"))+"\nJSON:\n"
        target={"status":"matched","topic":r["topic"]} if r["task"]=="education" else {"status":"abstained"}
        result[partition].append((prompt,json.dumps(target,separators=(",",":"))))
    require(all(counts[p]>0 for p in PARTS),"all partitions required")
    return result,{p:counts[p] for p in PARTS}

def verify_model(directory,candidate):
    require(candidate["revision"]==REVISION and candidate["modelId"]=="Qwen/Qwen3-1.7B" and candidate["license"]=="Apache-2.0","candidate identity")
    require(directory.is_dir() and not directory.is_symlink(),"local model directory")
    files=candidate["files"]
    require(set(p.name for p in directory.iterdir())==set(files),"exact pinned model file tree required")
    for name,pin in files.items():
        path=directory/name
        require(path.is_file() and not path.is_symlink() and path.stat().st_size==pin["bytes"],"model file integrity")
        h=hashlib.sha256() if "sha256" in pin else hashlib.sha1()
        if "gitBlobSha1" in pin: h.update(("blob "+str(pin["bytes"])+"\0").encode())
        with path.open("rb") as f:
            for chunk in iter(lambda:f.read(1024*1024),b""): h.update(chunk)
        require(h.hexdigest()==pin.get("sha256",pin.get("gitBlobSha1")),"model checksum mismatch")

def encode_example(tokenizer,pair):
    prompt,target=pair
    p=tokenizer.encode(prompt,add_special_tokens=False)
    t=tokenizer.encode(target,add_special_tokens=False)+[tokenizer.eos_token_id]
    require(p and t and isinstance(tokenizer.eos_token_id,int) and len(p+t)<=MAX_TOKENS,"token limit; no truncation")
    return p+t,[-100]*len(p)+t

def args_for(argv=None):
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--dataset",type=Path,required=True)
    p.add_argument("--dataset-sha256",required=True)
    p.add_argument("--train",action="store_true",help="explicit actual local fine-tuning permission")
    p.add_argument("--model-dir",type=Path)
    p.add_argument("--output",type=Path)
    p.add_argument("--epochs",type=int,choices=(1,2),default=1)
    args=p.parse_args(argv)
    if args.train and (args.model_dir is None or args.output is None):
        p.error("--train requires local --model-dir and new --output")
    return args

def train(args,examples,counts):
    # Force offline before importing any model-dependent library.
    os.environ.update({"HF_HUB_OFFLINE":"1","TRANSFORMERS_OFFLINE":"1","HF_DATASETS_OFFLINE":"1","HF_HUB_DISABLE_TELEMETRY":"1","DO_NOT_TRACK":"1","WANDB_MODE":"disabled","TOKENIZERS_PARALLELISM":"false"})
    root=Path(__file__).resolve().parents[2]
    output=args.output.resolve()
    require(not args.output.exists() and not args.output.is_symlink() and root not in (output,*output.parents) and args.model_dir.resolve() not in (output,*output.parents),"new output outside checkout and model required")
    require(len(examples["train"])>=8 and len(examples["calibration"])>=2,"at least 8 distinct train and 2 calibration tasks required")
    candidate=json.loads(PIN.read_text())["candidate"]
    verify_model(args.model_dir,candidate)
    for name,want in VERSIONS.items(): require(version(name)==want,"unsupported optional dependency version")
    torch,runtime=inspect_runtime("rocm-bf16")
    from transformers import AutoModelForCausalLM,AutoTokenizer
    from peft import get_peft_model,LoraConfig
    torch.manual_seed(17); random.seed(17)
    tokenizer=AutoTokenizer.from_pretrained(str(args.model_dir),local_files_only=True,trust_remote_code=False)
    encoded={part:[encode_example(tokenizer,pair) for pair in rows] for part,rows in examples.items()}
    model=AutoModelForCausalLM.from_pretrained(str(args.model_dir),local_files_only=True,trust_remote_code=False,use_safetensors=True,torch_dtype=torch.bfloat16,device_map={"":"cuda:0"},attn_implementation="eager",low_cpu_mem_usage=True)
    require(model.config.model_type=="qwen3" and all(p.device.type=="cuda" and p.dtype==torch.bfloat16 for p in model.parameters()),"exact Qwen3 BF16 GPU weights required")
    model.config.use_cache=False
    model.gradient_checkpointing_enable(gradient_checkpointing_kwargs={"use_reentrant":False})
    model.enable_input_require_grads()
    model=get_peft_model(model,LoraConfig(r=8,lora_alpha=16,lora_dropout=.05,target_modules=["q_proj","v_proj"],bias="none",task_type="CAUSAL_LM"))
    params=[p for p in model.parameters() if p.requires_grad]
    require(params and sum(p.numel() for p in params)<20_000_000,"bounded adapter")
    optimizer=torch.optim.AdamW(params,lr=1e-4)
    def loss_for(pair):
        ids,labels=pair
        tensor=torch.tensor([ids],device="cuda:0")
        loss=model(input_ids=tensor,attention_mask=torch.ones_like(tensor),labels=torch.tensor([labels],device="cuda:0")).loss
        require(torch.isfinite(loss).item(),"nonfinite loss")
        return loss
    # Reserve new destination only after all preflight, pin, and tokenizer checks.
    output.mkdir(mode=0o700,parents=False,exist_ok=False)
    model.train()
    steps=0
    for _ in range(args.epochs):
        rows=list(encoded["train"])
        random.shuffle(rows)
        for start in range(0,len(rows),ACCUMULATION):
            group=rows[start:start+ACCUMULATION]
            optimizer.zero_grad(set_to_none=True)
            for pair in group: (loss_for(pair)/len(group)).backward()
            norm=torch.nn.utils.clip_grad_norm_(params,1.0,error_if_nonfinite=True)
            require(torch.isfinite(norm).item(),"nonfinite gradient")
            optimizer.step(); steps+=1
    model.eval()
    with torch.inference_mode():
        calibration=sum(float(loss_for(pair)) for pair in encoded["calibration"])/len(encoded["calibration"])
    require(math.isfinite(calibration),"calibration nonfinite")
    model.save_pretrained(str(output),safe_serialization=True)
    report={"status":"RESEARCH_ADAPTER_TRAINED_NOT_VALIDATED","modelRevision":REVISION,"datasetSha256":args.dataset_sha256,"partitions":counts,"holdoutFitRows":0,"optimizerSteps":steps,"calibrationLoss":calibration,"productionEnabled":False,"peakGpuBytes":int(torch.cuda.max_memory_allocated()),"runtime":runtime}
    (output/"research-receipt.json").write_text(json.dumps(report,indent=2)+"\n")
    return report

def main(argv=None):
    args=args_for(argv)
    try:
        examples,counts=locked_dataset(args.dataset,args.dataset_sha256)
        report=train(args,examples,counts) if args.train else {"status":"VALIDATED_NOT_TRAINED","partitions":counts,"productionEnabled":False,"holdoutFitRows":0}
        print(json.dumps(report,indent=2))
    except Exception as error:
        # Never emit row contents, hardware exception paths, or secrets.
        print(json.dumps({"status":"BLOCKED","errorType":type(error).__name__,"reason":"local validation, dependency, GPU or training failure","productionEnabled":False}),file=sys.stderr)
        return 1
    return 0
if __name__=="__main__": raise SystemExit(main())
