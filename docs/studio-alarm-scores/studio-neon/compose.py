"""Original futuristic electro alarm, 12 bars, explicit melody/counterline."""
import json
from pathlib import Path
from musiclib.builder import Song
from musiclib import expression, blocks
here=Path(__file__).parent
config=Path.home()/'.music-skill/local-config.json'
song=Song("Neon Raft",bars=12,tempo=108,tail_seconds=5,config=str(config) if config.is_file() else None,
 style="electronic/synthwave",brief="Original uplifting futuristic synthwave wake-up loop",
 performance={"version":2},loop={"start_bar":0},
 mix={"chain":"bus","rules":2,"target_lufs":-15,"peak_ceiling_db":-2,"mono_below_hz":115})
association=json.loads((here/'association.json').read_text())
association.update(whole="Headlights cross an hourglass-shaped quarry; a raft follows a seesaw road past a pothole bulldozer. A nest in a vase shelters a croissant and sundae from the windscreen wipe, a strange nighttime journey toward daylight.",gives=[
 {"level":"rhythm","what":"road pulse in alternating octave eighths, like headlight flashes","where":"bars 3-12"},
 {"level":"harmony","what":"minor night gives way to bright major vistas, returning with dominant tension","where":"bars 1-12"},
 {"level":"sounds","what":"wide analog-style pad and lead, glassy sampled keys and electric guitar","where":"all sections"}])
song.project["association"]=association
song.section("night",2,"glassy keys and low lead")
song.section("drive",2,"octave bass and restrained snare")
song.section("dawn",8,"full groove, higher answer and turnaround")
song.project["plan"]={"identity":"an ascending long-short figure, syncopated return and octave bass",
 "high_point":{"section":"dawn","means":"opening register expands, electric guitar answers the lead at bar 9"},
 "sections":[{"section":"night","leads":"lead","intensity":.3},{"section":"drive","leads":"lead","intensity":.65},{"section":"dawn","leads":"lead","answers":["guitar"],"intensity":.85}]}
lead=song.part("lead","melody",engine="synth",synth={"preset":"supersaw_lead"},mix={"level_dbfs":-18,"highpass":180,"lowpass":5800,"reverb_db":-21,
 "delay":{"beats":.75,"feedback":.20,"send_db":-17,"ping_pong":True,"highpass":450,"lowpass":4300}})
pad=song.part("pad","harmony",engine="synth",synth={"preset":"pwm_strings"},mix={"level_dbfs":-27,"highpass":165,"reverb_db":-24,
 "duck":{"by":"kick","depth_db":4,"release_ms":175}})
keys=song.part("keys","rhythm",program=4,bank=0,mix={"level_dbfs":-25,"pan":-.24,"highpass":160,"reverb_db":-24})
guitar=song.part("guitar","countermelody",program=27,bank=0,mix={"level_dbfs":-29,"pan":.26,"highpass":210,"reverb_db":-24,
 "delay":{"beats":.5,"feedback":.18,"send_db":-17,"ping_pong":True}})
bass=song.part("bass","bass",engine="synth",synth={"preset":"synthwave_bass"},mix={"level_dbfs":-21,"highpass":38,"lowpass":1900,"reverb_db":-40,
 "duck":{"by":"kick","depth_db":3.5,"release_ms":165}})
kick=song.part("kick","drums",engine="drum_synth",drums=True,kit={"style":"808","decay":.8},mix={"level_dbfs":-18,"reverb_db":-40})
drums=song.part("drums","drums",engine="drum_synth",drums=True,kit={"style":"808","gated_ms":280,"gated_db":-10,"decay":.78},mix={"level_dbfs":-24,"highpass":145,"reverb_db":-24})
chords=[
 ("Am9",45,[57,60,64,67]),("Fmaj7",41,[53,57,60,64]),
 ("Dm9",38,[53,57,60,62]),("Em7",40,[52,55,59,62]),
 ("Am9",45,[57,60,64,67]),("Fmaj7",41,[53,57,60,64]),
 ("Cmaj9",36,[55,59,62,64]),("Gsus4",43,[55,60,62,67]),
 ("Dm9",38,[53,57,60,62]),("Fmaj7",41,[53,57,60,64]),
 ("Cmaj9",36,[55,59,62,64]),("E7",40,[52,56,59,62])]
hooks=[
 [(1,72,1.15,78),(2.5,76,.55,83),(3.25,79,1.2,88)],
 [(1,81,.7,86),(2,76,.65,80),(3.25,72,1.15,83)],
 [(1.25,74,.7,86),(2.25,77,.55,89),(3,81,1.35,92)],
 [(1,79,.75,92),(2,76,.5,86),(2.75,83,1.15,93)],
 [(1,76,1.15,94),(2.5,79,.55,99),(3.25,81,1.2,105)],
 [(1,84,.7,102),(2,81,.65,96),(3.25,76,1.15,94)],
 [(1.25,79,.7,99),(2.25,83,.55,102),(3,86,1.35,108)],
 [(1,84,.75,103),(2,79,.5,95),(2.75,72,1.15,90)],
 [(1,77,.6,99),(1.75,81,.5,100),(2.5,84,.85,105),(3.75,86,.65,106)],
 [(1,84,.8,104),(2,81,.55,97),(3,76,1.1,94)],
 [(1.25,79,.65,99),(2.25,83,.6,103),(3,88,1.3,112)],
 [(1,83,.75,100),(2.25,80,.7,98),(3.25,76,.8,93)]]
for b,((sym,root,chord),melody) in enumerate(zip(chords,hooks),1):
 song.harmony(b,1,sym)
 for j,(at,p,d,v) in enumerate(melody): lead.note(b,at,p,d,v,gate=.92,timing_ms=(0,-6,4,7)[j%4])
 for j,p in enumerate(chord):
  pad.note(b,1+j*.018,p,3.85-j*.018,60 if b<5 else 71)
 # A distinct sampled keyboard arpeggio with irregular rhythmic grouping.
 seq=[0,2,1,3,2,1,3,0]
 for j,at in enumerate([1,1.5,2,2.5,3,3.5,4,4.5]):
  if b<=2 and j%2: continue
  keys.note(b,at,chord[seq[j]%len(chord)]+12,.35,65+(j%3)*6,timing_ms=(j%3-1)*5)
 if b>=3:
  for j,at in enumerate([1,1.5,2,2.5,3,3.5,4,4.5]):
   if b==12 and j==7: continue
   pitch=root+(12 if j in (1,3,6) else 0)
   bass.note(b,at,pitch,.42,92+(j%2)*8,timing_ms=3)
  for at in [1,2.75,3,4.5]: kick.note(b,at,36,.2,98 if b>=5 else 76)
  for at in [2,4]: drums.note(b,at,38,.22,90 if b>=5 else 70,timing_ms=8)
  for j,at in enumerate([1.5,2.5,3.5,4.5]): drums.note(b,at,42,.17,62+(j%2)*10)
 if b>=5:
  for j,at in enumerate([1.75,2.75,3.75]):
   guitar.note(b,at,chord[(j+1)%len(chord)]+12,(.35,.48,.60)[j],70+(b>=9)*8,timing_ms=10)
  for at in [1.25,3.25]: drums.note(b,at,42,.1,54)
 if b in (4,8,12):
  for j,at in enumerate([4.25,4.5,4.75]): drums.note(b,at,45+j*2,.13,55+j*6)
song.project["decisions"]=["parallels: bass and keys octave doublings are deliberate synthwave layering, not independent contrapuntal voices.", "loop_seam.timbre: deliberate return to the subdued two-bar opening on the next alarm cycle; renderer folds release tails."]
expression.apply(song.project,{},seed=blocks.seed(song.project["title"]),drift="time")
song.save(here/"song.json")
