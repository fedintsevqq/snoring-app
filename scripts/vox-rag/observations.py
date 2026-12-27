"""Allowlisted coarse, non-clinical structured research manifest; validation only."""
import argparse
from collections import Counter
import json
from pathlib import Path
import re
import sys

PARTITIONS=("train","validation","holdout")
TOPICS={"snoring","apnea","ahi","psg-hsat","spo2","hrv-prv","dbfs","window-coverage","baseline","missingness","ai-limits"}

def require(condition,message):
    if not condition: raise ValueError(message)

def opaque(value):
    return isinstance(value,str) and re.fullmatch(r"[a-f0-9]{32,64}",value) is not None

def exact(value,keys):
    return isinstance(value,dict) and set(value)==set(keys)

def validate(document):
    require(exact(document,("format","splitLocked","rows")) and document["format"]=="vox-structured-observations-v1" and document["splitLocked"] is True,"manifest schema")
    rows=document["rows"]
    require(isinstance(rows,list) and 3<=len(rows)<=10000,"bounded row count")
    ids=set(); subjects={}; sources={}; counts=Counter()
    for row in rows:
        require(exact(row,("observationId","subjectId","sourceGroupId","partition","provenance","consent","observation","educationalTopic")),"row schema")
        rid,subject,source,partition=(row[k] for k in ("observationId","subjectId","sourceGroupId","partition"))
        require(all(opaque(x) for x in (rid,subject,source)) and rid not in ids and partition in PARTITIONS,"opaque identity and partition")
        require(subjects.setdefault(subject,partition)==partition and sources.setdefault(source,partition)==partition,"split leakage")
        ids.add(rid)
        consent=row["consent"]
        if row["provenance"]=="synthetic":
            require(exact(consent,("kind",)) and consent["kind"]=="synthetic","synthetic declaration")
        else:
            require(row["provenance"]=="consented-anonymized" and exact(consent,("kind","authorizationId","status","scope","anonymized","rightsCleared")) and
                    consent["kind"]=="explicit" and opaque(consent["authorizationId"]) and consent["status"]=="active" and
                    consent["scope"]=="vox-educational-retrieval-research" and consent["anonymized"] is True and consent["rightsCleared"] is True,"explicit research consent")
        ob=row["observation"]
        # No exact vital measurements, dates, free text, diagnosis, device/IMEI,
        # audio, embeddings, notes, profile fields, file paths or URLs.
        require(exact(ob,("recordingState","audioAvailability","coverageBucket","speakerAttribution","dataAvailability")) and
                ob["recordingState"] in ("complete","interrupted","unknown") and
                ob["audioAvailability"] in ("available","unavailable","unknown") and
                ob["coverageBucket"] in ("none","partial","full","unknown") and
                ob["speakerAttribution"] in ("single","ambiguous","unknown") and
                ob["dataAvailability"] in ("observed","missing","unknown") and
                row["educationalTopic"] in TOPICS,"allowlisted technical observations only")
        counts[partition]+=1
    require(all(counts[p]>0 for p in PARTITIONS),"all partitions required")
    # No row IDs, texts or values in report. Holdout content never used for fit.
    return {"status":"VALIDATED_NOT_TRAINED","partitions":{p:counts[p] for p in PARTITIONS},"productionEnabled":False}

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--observations",type=Path,required=True)
    args=parser.parse_args()
    try:
        p=args.observations
        require(p.is_file() and not p.is_symlink() and p.stat().st_size<=8*1024*1024,"bounded local manifest")
        print(json.dumps(validate(json.loads(p.read_bytes())),indent=2))
    except (OSError,ValueError,TypeError,KeyError):
        print("Structured manifest rejected; no rows imported or emitted.",file=sys.stderr)
        return 1
    return 0
if __name__=="__main__": raise SystemExit(main())
