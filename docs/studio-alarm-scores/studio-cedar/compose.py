"""Original 12-bar melodic house alarm; explicitly written score and mix."""
import json, sys
from pathlib import Path
from musiclib.builder import Song
from musiclib import expression, blocks
here=Path(__file__).parent
config=Path.home()/'.music-skill/local-config.json'
song=Song("Cedar Terrace",bars=12,tempo=120,tail_seconds=5,
          config=str(config) if config.is_file() else None,
          style="electronic/house",brief="Original warm melodic house wake-up loop",
          performance={"version":2},loop={"start_bar":0},
          mix={"chain":"bus","rules":2,"target_lufs":-15,"peak_ceiling_db":-2,"mono_below_hz":115})
association=json.loads((here/'association.json').read_text())
association.update(whole="A cedar plateau terrace at sunrise: a collage of wrist-woven garlands, sculpted sponge coasters and a trivet, the bearing of a wobbling pot allowed to sag; distant stadium lights fade.",gives=[
 {"level":"sounds","what":"warm electric piano, rounded pad, intimate first two bars","where":"opening"},
 {"level":"rhythm","what":"offbeat bass, alternating hat accents; a gentle wobble before steady groove","where":"lift and main"},
 {"level":"form","what":"open from a small terrace into the distant stadium panorama","where":"bars 1-12"}])
song.project["association"]=association
song.section("opening",2,"warm keys and a small statement")
song.section("lift",2,"add bass, hat and shortened pickup")
song.section("main",8,"full groove and higher answered hook, resolving with space")
song.project["plan"]={"identity":"dotted rising hook answered by descending step; jazzy warm suspended voicings",
 "high_point":{"section":"main","means":"offbeat bass and full groove enter with raised melodic answer"},
 "sections":[{"section":"opening","leads":"lead","intensity":.35},{"section":"lift","leads":"lead","intensity":.55},{"section":"main","leads":"lead","answers":["arp"],"intensity":.85}]}
lead=song.part("lead","melody",engine="synth",synth={"preset":"pluck"},mix={"level_dbfs":-16.5,"reverb_db":-23,"highpass":210,
 "delay":{"beats":.75,"feedback":.22,"send_db":-16,"ping_pong":True,"highpass":400,"lowpass":5800}})
keys=song.part("keys","harmony",program=4,bank=0,mix={"level_dbfs":-23,"pan":-.12,"highpass":100,"reverb_db":-23,
 "duck":{"by":"kick","keys":[36],"depth_db":3.5,"release_ms":180}})
pad=song.part("pad","texture",engine="synth",synth={"preset":"warm_pad"},mix={"level_dbfs":-29,"highpass":160,"reverb_db":-24,
 "duck":{"by":"kick","depth_db":5,"release_ms":190}})
bass=song.part("bass","bass",program=33,bank=0,mix={"level_dbfs":-21,"lowpass":1900,"highpass":45,"saturate":.15,
 "reverb_db":-40,"duck":{"by":"kick","depth_db":3,"release_ms":150}})
arp=song.part("arp","countermelody",engine="synth",synth={"preset":"fm_bell"},mix={"level_dbfs":-30,"pan":.25,"highpass":330,"reverb_db":-28,
 "delay":{"beats":.5,"feedback":.17,"send_db":-18,"ping_pong":True}})
kick=song.part("kick","drums",engine="drum_synth",drums=True,kit={"style":"909","decay":.88},mix={"level_dbfs":-16.5,"reverb_db":-40})
tops=song.part("tops","drums",engine="drum_synth",drums=True,kit={"style":"909","decay":.8},mix={"level_dbfs":-24.5,"highpass":180,"reverb_db":-26})
# Symbol, root, voiced chord pitches (MIDI). Voicing holds common tones across changes.
chords=[
 ("F#m9",42,[54,57,61,64,68]),("Dmaj9",38,[54,57,64]),
 ("Amaj9",45,[52,57,59,61,68]),("E6",40,[52,56,59,61]),
 ("F#m9",42,[54,57,61,64,68]),("Dmaj9",38,[54,57,64]),
 ("Amaj9",45,[52,57,59,61,68]),("E6",40,[52,56,59,61]),
 ("Bm7",47,[54,57,59,62]),("Dmaj9",38,[54,57,64]),
 ("Amaj9",45,[52,57,59,61,68]),("E6",40,[52,56,59,61])]
# Each tuple beat, MIDI pitch, length, velocity. Hook syncopation begins offbeat.
hooks=[
 [(1.5,73,.65,88),(2.5,76,.45,79),(3.25,78,1.1,92)],
 [(1,81,.8,88),(2,76,.55,82),(3,74,1.2,86)],
 [(1.5,76,.65,88),(2.5,73,.45,80),(3.25,83,.85,92)],
 [(1,80,.65,89),(1.75,76,.7,83),(3,73,.9,87)],
 [(1.5,73,.65,97),(2.5,76,.45,89),(3.25,78,1.1,103)],
 [(1,81,.8,99),(2,76,.55,90),(3,74,1.2,93)],
 [(1.5,76,.65,96),(2.5,73,.45,90),(3.25,83,1.25,103)],
 [(1,80,.65,96),(1.75,76,.7,91),(3,73,.95,92)],
 [(1,83,.5,101),(1.75,81,.55,94),(2.75,78,.75,96),(4,74,.65,88)],
 [(1,85,.8,106),(2,81,.6,97),(3,76,.95,94)],
 [(1.5,83,.55,99),(2.25,81,.55,97),(3.25,76,1.1,96)],
 [(1,80,.75,95),(2.25,76,.55,90),(3.25,73,.8,84)]]
for b,((sym,root,voicing),notes) in enumerate(zip(chords,hooks),1):
 song.harmony(b,1,sym)
 for j,(at,p,d,v) in enumerate(notes):
  lead.note(b,at,p,d,v,gate=.94,timing_ms=(-4,6,0,9)[j%4])
 # electric piano comping: breathing chord introduction, later syncopated stabs
 if b<=2:
  for j,p in enumerate(voicing): keys.note(b,1+j*.035,p,3.55-j*.035,66+j%2*4)
  keys.note(b,3.75,voicing[-1]+12,.6,62)
 else:
  for at,d,v in [(1.5,.75,73),(3,.55,68),(4,.55,76)]:
   for j,p in enumerate(voicing): keys.note(b,at+j*.015,p,d-j*.015,v+(j%3)*3,gate=.92)
 if b>=2:
  for j,p in enumerate(voicing[1:]): pad.note(b,1+j*.12,p,(1.05 if b==11 and p==68 else 3.82-j*.12),59 if b<5 else 68)
 if b>=3:
  for j,at in enumerate([1.5,2.5,3.5,4.5]):
   if b==12 and j==3: continue
   pitch=root+(12 if j==2 and b in (6,8) else 0)
   bass.note(b,at,pitch,.40,86+(j%2)*7,timing_ms=7,gate=.96)
  for j,at in enumerate([1,2,3,4]):
   kick.note(b,at,36,.25,82 if b<5 else 104-(j%2)*8)
  for j,at in enumerate([1.5,2.5,3.5,4.5]):
   tops.note(b,at,42 if b<5 else 46,.20,56 if b<5 else 75+(j%2)*7,timing_ms=8)
  if b>=5:
   for at in [2,4]: tops.note(b,at,39,.2,88,timing_ms=5)
   for at in [1.75,3.75]: tops.note(b,at,42,.12,52,timing_ms=-3)
   # answer in the gaps, below/around main hook; not a duplicate of it
   for at,p,d in [(2.75,voicing[1]+12,.60 if b%2==0 else .30),(4.5,voicing[-1],.32)]:
    arp.note(b,at,p,d,72 if b>=9 else 64)
 if b==4:
  for at in (3.5,4,4.5,4.75): tops.note(b,at,39,.15,55+int(at*6))
 if b==12:
  tops.note(b,4.75,42,.1,50)
song.project["decisions"]=["loop_seam.timbre: deliberate return to quiet opening on the next alarm cycle; release tails are folded by the renderer.", "restatement:main: opening hook returns verbatim in bars 5–8 before its answer in bars 9–12."]
expression.apply(song.project,{},seed=blocks.seed(song.project["title"]),drift="time")
song.save(here/"song.json")
