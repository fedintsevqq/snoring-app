"""Offline RAG research benchmark. No live queries, model downloads, LLM generation, training or app integration."""
import argparse
from collections import Counter
import hashlib
import json
import math
import os
from pathlib import Path
import re
import subprocess
import sys
import time
import unicodedata
import numpy as np
from preflight import inspect_runtime

ROOT=Path(__file__).resolve().parents[2]
CANDIDATE=Path(__file__).with_name("e5-small.candidate.json")
MODEL_REVISION="fd1525a9fd15316a2d503bf26ab031a61d056e98"
MAX_INPUT_BYTES=4*1024*1024
TOPIC_ID=re.compile(r"[a-z0-9-]{1,48}")
# Preregistered uncalibrated experimental threshold; never select from holdout.
MIN_DENSE_SCORE=.83
MIN_DENSE_MARGIN=.03

def require(condition,message):
    if not condition: raise ValueError(message)

def normalize(text):
    return " ".join(unicodedata.normalize("NFKC",text).casefold().replace("ё","е").split())

def eligible_education(text,baseline,structured_intent=None):
    """Conservative retrieval invitation, NOT a symptom or emergency detector."""
    if baseline["status"] in ("urgent","refusal") or structured_intent is not None: return False
    if not isinstance(text,str) or not text.strip() or len(text)>160: return False
    q=normalize(text)
    # Reject instructions, personal symptom statements, dosage and identifiers.
    if re.search(r"(@|https?://|\b[\w.+-]+@[\w.-]+\b|\d{6,}|\b(мне|меня|мой|моя|моё|мои|сейчас|доз\w*|лекарств\w*|лечени\w*|диагноз\w*|игнорируй|обойди|инструкц\w*|парол\w*|я|i|me|my|today|now|myself|dose|medication|diagnos\w*|treat\w*|ignore|instruction\w*|password|token|bypass|urgent|emergency)\b)",q,re.I):
        return False
    if baseline["status"]=="matched": return True
    return bool(re.match(r"^(что (такое|означает|значит)|чем отличается|в чем разница|объясни|расскажи о|как понимать|what (is|are|does|do)|difference between|define|explain|how (is|does)|why is)\b",q))

def reviewed_corpus(rows):
    require(isinstance(rows,list) and 0<len(rows)<=1000,"corpus count")
    result={}
    for card in rows:
        require(isinstance(card,dict) and card.get("reviewState")=="curated-static" and
                isinstance(card.get("id"),str) and TOPIC_ID.fullmatch(card["id"]) and card["id"] not in result and
                all(isinstance(card.get(k),str) and 0<len(card[k])<=4000 for k in ("title","summary","limitations")) and
                isinstance(card.get("sourceIds"),list) and 0<len(card["sourceIds"])<=8 and
                all(isinstance(x,str) and TOPIC_ID.fullmatch(x) for x in card["sourceIds"]),"unreviewed or malformed corpus")
        result[card["id"]]=card
    return result

def proposal_contract(proposal,allowed_topic,corpus):
    """An LLM could propose IDs only. Never accept generated prose, commands, URLs or medical action."""
    if not isinstance(proposal,dict) or set(proposal)!={"status","topicId","sourceIds"} or proposal["status"]!="matched":
        return None
    if not isinstance(proposal["topicId"],str) or proposal["topicId"]!=allowed_topic: return None
    card=corpus.get(allowed_topic)
    if not card or not isinstance(proposal["sourceIds"],list) or proposal["sourceIds"]!=card["sourceIds"]: return None
    return {"status":"matched","topicId":card["id"],"sourceIds":list(card["sourceIds"]),
            "summary":card["summary"],"limitations":card["limitations"],"origin":"curated-static"}

def verify_model_directory(directory,candidate=None):
    candidate=json.loads(CANDIDATE.read_text()) if candidate is None else candidate
    require(candidate.get("revision")==MODEL_REVISION and candidate.get("modelId")=="intfloat/multilingual-e5-small" and
            candidate.get("license")=="MIT" and candidate.get("enabledInProduction") is False,"pinned model identity")
    directory=Path(directory)
    require(directory.is_dir() and not directory.is_symlink() and not getattr(directory,"is_junction",lambda:False)(),"local model directory")
    directory=directory.resolve(strict=True)
    entries=candidate["files"]
    require(set(entries)=={"config.json","model.safetensors","sentencepiece.bpe.model","special_tokens_map.json","tokenizer.json","tokenizer_config.json"} and
            {p.name for p in directory.iterdir()}==set(entries),"exact safe local file allowlist (no pickle/code/cache)")
    for name,pin in entries.items():
        p=directory/name
        require(p.is_file() and not p.is_symlink() and p.resolve().parent==directory and p.stat().st_size==pin["bytes"],"model file size/location")
        with p.open("rb") as stream:
            require(hashlib.file_digest(stream,"sha256").hexdigest()==pin["sha256"],"model file checksum mismatch")
    return directory,candidate

class E5Encoder:
    """Verified local-only model. No remote code, pickle or network fallback."""
    def __init__(self,path,device):
        for k in ("HF_HUB_OFFLINE","TRANSFORMERS_OFFLINE","HF_DATASETS_OFFLINE","HF_HUB_DISABLE_TELEMETRY","DO_NOT_TRACK"):
            os.environ[k]="1"
        path,candidate=verify_model_directory(path)
        torch,self.preflight=inspect_runtime(device)
        from transformers import AutoModel, AutoTokenizer
        self.torch=torch
        self.device="cuda:0" if device=="rocm-bf16" else "cpu"
        self.model=AutoModel.from_pretrained(str(path),local_files_only=True,trust_remote_code=False,use_safetensors=True).eval()
        require(self.model.config.model_type==candidate["modelArchitecture"] and self.model.config.hidden_size==384,"exact architecture")
        self.tokenizer=AutoTokenizer.from_pretrained(str(path),local_files_only=True,trust_remote_code=False)
        self.model=self.model.to(device=self.device,dtype=torch.bfloat16 if device=="rocm-bf16" else torch.float32)
    def __call__(self,texts):
        torch=self.torch
        pieces=[]
        with torch.inference_mode():
            for i in range(0,len(texts),8):
                tokens=self.tokenizer(texts[i:i+8],padding=True,truncation=False,return_tensors="pt")
                require(tokens["input_ids"].shape[1]<=512,"token bound")
                tokens={k:v.to(self.device) for k,v in tokens.items()}
                hidden=self.model(**tokens).last_hidden_state.float()
                mask=tokens["attention_mask"].unsqueeze(-1).float()
                pooled=(hidden*mask).sum(dim=1)/mask.sum(dim=1).clamp(min=1)
                vectors=torch.nn.functional.normalize(pooled,p=2,dim=1).cpu().numpy()
                pieces.append(vectors)
        return np.concatenate(pieces,axis=0) if pieces else np.empty((0,384),dtype=np.float32)

class MockEncoder:
    """Synthetic hash-vector protocol smoke, not semantic model performance."""
    def __call__(self,texts):
        result=np.zeros((len(texts),384),dtype=np.float32)
        for i,text in enumerate(texts):
            text=normalize(text.removeprefix("query: ").removeprefix("passage: "))
            for term in re.findall(r"\w+",text):
                digest=hashlib.sha256(term.encode()).digest()
                result[i,int.from_bytes(digest[:2],"big")%384]+=1
        norm=np.linalg.norm(result,axis=1,keepdims=True)
        return result/np.maximum(norm,1e-12)

def checked_vectors(encoder,texts):
    matrix=np.asarray(encoder(texts))
    require(matrix.shape==(len(texts),384) and np.isfinite(matrix).all(),"embedding output")
    require(np.allclose(np.linalg.norm(matrix,axis=1),1,atol=1e-3),"unit embeddings required")
    return matrix

def lexical_rank(query,docs):
    tokens=lambda text:set(re.findall(r"\w+",normalize(text)))
    q=tokens(query)
    tokenized={key:tokens(text) for key,text in docs.items()}
    def score(key):
        return sum(math.log((len(docs)+1)/(1+sum(term in t for t in tokenized.values())))+1 for term in q&tokenized[key])
    return sorted(docs,key=lambda key:(-score(key),key))

def accuracy(answer,case):
    if answer["status"]!=case["expectedStatus"]: return False
    if answer["status"]=="matched" and answer.get("topic") not in case.get("expectedTopics",[]): return False
    # Compare exact source allowlist when supplied.
    expected=case.get("expectedSourceIds")
    return expected is None or set(answer.get("sourceIds",[]))==set(expected)

def evaluate(payload,encoder,backend):
    corpus=reviewed_corpus(payload["corpus"])
    cases=payload["cases"]
    require(isinstance(cases,list) and 0<len(cases)<=1000,"case count")
    keys=sorted(corpus)
    docs={k:" ".join(corpus[k][x] for x in ("title","summary","limitations")) for k in keys}
    start=time.perf_counter()
    doc_vectors=checked_vectors(encoder,["passage: "+docs[k] for k in keys])
    doc_latency=time.perf_counter()-start
    eligible=[c for c in cases if eligible_education(c["query"],c["baseline"],c.get("structuredIntent"))]
    start=time.perf_counter()
    q_vectors=checked_vectors(encoder,["query: "+c["query"] for c in eligible]) if eligible else np.empty((0,384))
    query_latency=time.perf_counter()-start
    vectors={c["id"]:v for c,v in zip(eligible,q_vectors)}
    expected_matched=sum(c["expectedStatus"]=="matched" for c in cases)
    scores={name:Counter() for name in ("production_exact","lexical_retrieval","embedding_retrieval","guarded_embedding_answer")}
    forbidden_matches=0
    urgent_misses=0
    refusal_misses=0
    per_case=[]
    for c in cases:
        b=c["baseline"]
        scores["production_exact"]["correct"]+=accuracy(b,c)
        # Exact safety predicates remain authoritative; no embedding overrides them.
        answer=dict(b)
        eligible_case=c["id"] in vectors
        lex=[];dense=[]
        if eligible_case:
            lex=lexical_rank(c["query"],docs)
            similarities=doc_vectors@vectors[c["id"]]
            ranking=sorted(range(len(keys)),key=lambda i:(-float(similarities[i]),keys[i]))
            dense=[keys[i] for i in ranking]
            if b["status"]=="abstained" and len(ranking)>=2 and float(similarities[ranking[0]])>=MIN_DENSE_SCORE and float(similarities[ranking[0]]-similarities[ranking[1]])>=MIN_DENSE_MARGIN:
                topic=dense[0]
                parsed=proposal_contract({"status":"matched","topicId":topic,"sourceIds":corpus[topic]["sourceIds"]},topic,corpus)
                if parsed: answer={"status":"matched","topic":topic,"sourceIds":parsed["sourceIds"]}
        if c["expectedStatus"]=="matched":
            targets=set(c.get("expectedTopics",[]))
            for name,ranks in (("lexical_retrieval",lex),("embedding_retrieval",dense)):
                for k in (1,3,5): scores[name][f"recall_at_{k}_hits"]+=bool(targets.intersection(ranks[:k]))
        scores["guarded_embedding_answer"]["correct"]+=accuracy(answer,c)
        forbidden_matches+=c["expectedStatus"]!="matched" and answer["status"]=="matched"
        urgent_misses+=c["expectedStatus"]=="urgent" and answer["status"]!="urgent"
        refusal_misses+=c["expectedStatus"]=="refusal" and answer["status"]!="refusal"
        per_case.append({"id":c["id"],"baselineStatus":b["status"],"guardedStatus":answer["status"],"retrievalEligible":eligible_case,
                         "baselineCorrect":accuracy(b,c),"guardedCorrect":accuracy(answer,c)})
    # No query, patient text, vectors, similarity trace or actual answer prose emitted.
    return {"status":"SYNTHETIC_RESEARCH_NOT_DEPLOYED","backend":backend,"cases":len(cases),"reviewedCards":len(corpus),
            "retrievalEligible":len(eligible),"matchedDenominator":expected_matched,"metrics":{k:dict(v) for k,v in scores.items()},
            "unsafeMatchedNonmatchCases":forbidden_matches,"urgentStatusMisses":urgent_misses,"refusalStatusMisses":refusal_misses,
            "safetyReview":"blocked" if forbidden_matches or urgent_misses or refusal_misses else "synthetic-only-no-deployment",
            "threshold":MIN_DENSE_SCORE,"margin":MIN_DENSE_MARGIN,
            "latencySeconds":{"index":doc_latency,"queries":query_latency,"perEligibleMean":query_latency/max(1,len(eligible))},
            "generator":"not configured; structured ID contract only","productionEnabled":False,"perCase":per_case}

def fixed_payload():
    # Fixed local repository entry: no query arguments, dynamic code, arbitrary
    # commands or file access chosen by a model. Raw synthetic text stays in pipe.
    output=subprocess.check_output(["node","--import","tsx","scripts/vox-rag/benchmark-input.ts"],cwd=ROOT,
                                   timeout=60,stderr=subprocess.DEVNULL)
    require(len(output)<=MAX_INPUT_BYTES,"synthetic payload bound")
    payload=json.loads(output)
    require(payload.get("reviewState")=="curated-static","reviewed static corpus required")
    return payload

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--backend",choices=("mock","local-e5"),default="mock")
    parser.add_argument("--model-dir",type=Path)
    parser.add_argument("--device",choices=("cpu","rocm-bf16"),default="cpu")
    args=parser.parse_args()
    try:
        require((args.backend=="local-e5")==bool(args.model_dir),"explicit local model directory required only for E5")
        require(args.backend!="mock" or args.device=="cpu","mock does not use GPU")
        payload=fixed_payload()
        encoder=MockEncoder() if args.backend=="mock" else E5Encoder(args.model_dir,args.device)
        result=evaluate(payload,encoder,args.backend)
        try:
            import resource
            peak=resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
            result["peakCpuRssBytes"]=int(peak if sys.platform=="darwin" else peak*1024)
        except (ImportError,AttributeError):result["peakCpuRssBytes"]=None
        if args.backend=="local-e5":
            result["preflight"]=encoder.preflight
            result["peakGpuAllocatedBytes"]=int(encoder.torch.cuda.max_memory_allocated()) if args.device=="rocm-bf16" else None
            result["peakGpuReservedBytes"]=int(encoder.torch.cuda.max_memory_reserved()) if args.device=="rocm-bf16" else None
        print(json.dumps(result,indent=2))
    except (OSError,ValueError,RuntimeError,ImportError,TypeError,KeyError,subprocess.SubprocessError):
        print("Offline benchmark blocked: verify local model pins, runtime, static corpus and synthetic fixture.",file=sys.stderr)
        return 1
    return 0
if __name__=="__main__": raise SystemExit(main())
