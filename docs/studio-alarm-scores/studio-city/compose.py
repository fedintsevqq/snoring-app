"""An original 8-bar bright pop-funk instrumental wake theme."""
from pathlib import Path
import sys
sys.path.insert(0,str(Path.home()/'.codex/skills/music-production/scripts'))
from musiclib.builder import Song
s=Song('City Spark',bars=8,tempo=96,tail_seconds=2,brief='Soft Rhodes first second into a bright pop-funk instrumental: syncopated alto motif, clean electric guitar stabs, electric bass and a restrained live-kit groove.')
s.section('firstlight',2,'Answering Rhodes and alto pickup; rhythm enters after the calm start')
s.section('spark',4,'Funk bass and syncopated stabs support a rising, hook-like melody with space')
s.section('return',2,'Rhythmic call and response, dominant turnaround leads back to E')
s.project['mix']['target_lufs']=-17
s.project['loop']={'start_bar':0}
lead=s.part('alto_lead','melody',program=65,bank=0,mix={'level_dbfs':-22,'pan':-.08,'highpass':150,'reverb_db':-19,'lowpass':10500})
rh=s.part('rhodes','harmony',program=4,bank=0,mix={'level_dbfs':-24,'pan':-.28,'reverb_db':-22,'highpass':105})
gt=s.part('clean_guitar','rhythm',program=27,bank=0,mix={'level_dbfs':-27,'pan':.35,'reverb_db':-23,'highpass':140})
ba=s.part('electric_bass','bass',program=33,bank=0,mix={'level_dbfs':-21,'pan':0,'reverb_db':None,'highpass':32})
dr=s.part('drum_kit','drums',program=0,bank=0,drums=True,mix={'level_dbfs':-24,'pan':0,'highpass':40,'reverb_db':-25})
chs=[('Emaj9',['G#3','B3','D#4','F#4'],'E2','B2','E3'),('C#m7',['G#3','B3','C#4','E4'],'C#2','G#2','C#3'),('F#m9',['A3','C#4','E4','G#4'],'F#2','C#3','F#3'),('B13',['A3','D#4','F#4','G#4'],'B2','F#2','B3'),('Amaj9',['G#3','B3','C#4','E4'],'A2','E2','A3'),('G#m7',['F#3','B3','D#4','G#4'],'G#2','D#3','G#3'),('F#m9',['A3','C#4','E4','G#4'],'F#2','C#3','F#3'),('B13',['A3','D#4','F#4','G#4'],'B2','F#2','B3')]
# Explicit original melody: offbeat three-note spark, displaced repeated response and variation.
mel=[[(2.75,'B4',.38,57),(3.25,'G#4',.4,61),(3.75,'F#4',.8,65)],[(1.25,'E4',.5,68),(2,'G#4',.38,73),(2.5,'B4',.5,76),(3.5,'C#5',.9,75)],[(1.5,'A4',.38,75),(2,'C#5',.38,78),(2.5,'G#5',.55,82),(3.5,'E5',.5,76),(4.25,'C#5',.5,72)],[(1.25,'D#5',.5,76),(2,'A4',.5,70),(3,'F#4',.38,68),(3.75,'B4',.7,74)],[(1,'C#5',.6,79),(1.75,'E5',.4,83),(2.5,'B4',.5,76),(3.25,'G#4',.5,72),(4,'C#5',.6,80)],[(1.25,'B4',.38,78),(1.75,'D#5',.38,81),(2.25,'F#5',.7,85),(3.5,'G#5',.7,87)],[(1,'E5',.5,84),(1.75,'C#5',.38,79),(2.5,'A4',.5,75),(3.25,'G#4',.5,72),(4.25,'C#5',.5,78)],[(1.25,'D#5',.5,79),(2,'B4',.5,74),(2.75,'A4',.5,69),(3.5,'F#4',.38,66),(4,'D#4',.6,63)]]
for i,(ch,v,root,fifth,octave) in enumerate(chs,1):
 s.harmony(i,1,ch)
 for b,p,d,vel in mel[i-1]: lead.note(i,b,p,d,velocity=vel,gate=.88,timing_ms=5)
 rh_hits=[(1,54,1.8),(3,61,.38)] if i==1 else [(1,69,.65),(2.75,63,.38),(3.75,70,.4),(4.5,57,.28)]
 for b,vel,d in rh_hits:
  for n,p in enumerate(v): rh.note(i,b,p,d,velocity=vel-n,gate=.91,timing_ms=n*3)
 if i>=2:
  for b,vel in [(1.75,57),(2.5,67),(3.25,60),(4.5,65)]:
   for n,p in enumerate(v[1:]): gt.note(i,b,p,.16,velocity=vel-n*2,gate=.75,timing_ms=n*3)
 for b,p,d,vel in ([(3,root,.55,56),(4.5,fifth,.28,53)] if i==1 else [(1,root,.55,82),(1.75,octave,.22,67),(2.5,fifth,.35,75),(3,root,.45,79),(3.75,octave,.22,70),(4.5,fifth,.28,64)]): ba.note(i,b,p,d,velocity=vel,gate=.88)
 if i>=2:
  for b,vv in [(1,77),(2.75,59),(3,73),(4.5,55)]: dr.note(i,b,36,.13,velocity=vv)
  for b,vv in [(2,69),(3.75,34),(4,73)]: dr.note(i,b,38,.12,velocity=vv,timing_ms=7)
 for j,b in enumerate([3,3.5,4,4.5] if i==1 else [1,1.25,1.5,1.75,2,2.5,2.75,3,3.25,3.5,3.75,4,4.5,4.75]): dr.note(i,b,42,.09,velocity=(31 if i==1 else 46)+(j%4==0)*10,timing_ms=j%3*3)
 if i in (4,8):
  dr.note(i,4.25,45,.11,velocity=58);dr.note(i,4.75,47,.11,velocity=61)
print(s.save(Path(__file__).with_name('song.json')))
