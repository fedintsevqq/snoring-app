"""An original 8-bar bossa alarm. No source tune, audio or external score."""
from pathlib import Path
import sys
sys.path.insert(0,str(Path.home()/'.codex/skills/music-production/scripts'))
from musiclib.builder import Song
s=Song('Sunlit Courtyard',bars=8,tempo=88,tail_seconds=2,brief='Gentle first beat, then acoustic indie bossa with a nylon-string motif, soft electric keys, plucked upright and hand percussion. Original loop.')
s.section('awakening',2,'Nylon melody enters softly; sparse comp and bass, percussion gradually joins')
s.section('sunlight',4,'Syncopated motif answers and rises; fully interlocking rhythm section')
s.section('turnaround',2,'Reach bright peak then return via A13 toward tonic')
s.project['mix']['target_lufs']=-18
s.project['loop']={'start_bar':0}
lead=s.part('nylon_melody','melody',program=24,bank=0,mix={'level_dbfs':-21,'pan':-0.09,'highpass':110,'reverb_db':-17,'lowpass':11500})
comp=s.part('guitar_comp','harmony',program=24,bank=0,mix={'level_dbfs':-25,'pan':0.31,'highpass':130,'reverb_db':-20})
keys=s.part('electric_keys','countermelody',program=4,bank=0,mix={'level_dbfs':-26,'pan':-0.34,'highpass':100,'reverb_db':-19})
bass=s.part('upright_bass','bass',program=32,bank=0,mix={'level_dbfs':-23,'pan':0,'highpass':34,'reverb_db':None})
kit=s.part('hand_percussion','drums',program=0,bank=0,drums=True,mix={'level_dbfs':-25,'pan':0,'highpass':45,'reverb_db':-24})
# Chord tones voiced by hand, roots and fifths keeping the low register spacious.
chords=[('Dmaj9',['F#3','A3','C#4','E4'],'D2','A2','C#3'),('Bm9',['F#3','A3','C#4','D4'],'B2','F#2','D3'),('Em9',['G3','B3','D4','F#4'],'E2','B2','D3'),('A13',['G3','B3','C#4','F#4'],'A2','E2','C#3'),('Dmaj9',['F#3','A3','C#4','E4'],'D2','A2','C#3'),('F#m7',['E3','A3','C#4','F#4'],'F#2','C#3','A2'),('Em9',['G3','B3','D4','F#4'],'E2','B2','D3'),('A13',['G3','B3','C#4','F#4'],'A2','E2','C#3')]
# Entire melodic score: a dotted question, two offbeat replies, then an embellished return.
melodies=[[(1.5,'F#4',.5,50),(2,'A4',.75,58),(3.25,'C#5',.5,63),(3.75,'B4',.25,52),(4,'A4',.65,60)],[(1,'F#4',.9,64),(2.25,'D5',.5,66),(2.75,'C#5',.5,60),(3.75,'A4',.8,66)],[(1.25,'G4',.5,68),(1.75,'B4',.75,72),(3,'F#5',.75,74),(4,'E5',.5,67)],[(1,'C#5',.75,69),(2.25,'B4',.5,65),(2.75,'A4',.5,63),(3.75,'G4',.75,67)],[(1,'F#4',.5,74),(1.5,'A4',.75,78),(2.75,'C#5',.5,79),(3.25,'D5',.5,76),(4,'A4',.5,68)],[(1.25,'A4',.5,77),(1.75,'C#5',.5,80),(2.5,'E5',.75,78),(3.75,'F#5',.5,82),(4.25,'E5',.5,70)],[(1,'B4',.5,77),(1.5,'D5',.5,79),(2.25,'F#5',.75,82),(3.25,'G5',.5,84),(4,'E5',.65,74)],[(1,'C#5',.75,73),(2.25,'B4',.5,67),(2.75,'G4',.5,66),(3.5,'E4',.45,62),(4,'C#4',.6,56)]]
for i,(ch,voicing,root,fifth,passing) in enumerate(chords,1):
 s.harmony(i,1,ch)
 for beat,p,d,v in melodies[i-1]: lead.note(i,beat,p,d,velocity=v,gate=.93,timing_ms=4 if beat%1 else 0)
 # Bossa bass: dotted quarters alternating fifth, root, approach; avoid bass attack until late first second.
 for beat,p,d,v in [(1.75 if i==1 else 1,root,1.15,61 if i==1 else 76),(2.5,fifth,.45,67),(3,root,1.0,72),(4.5,passing,.37,62)]: bass.note(i,beat,p,d,velocity=v,gate=.9)
 # The guitar is hand-voiced, released in short syncopations.
 for beat,v,d in ([(2.75,54,.43),(4.25,58,.42)] if i==1 else [(1,65,.4),(2.5,59,.32),(3.5,66,.42),(4.5,57,.28)]):
  for n,p in enumerate(voicing): comp.note(i,beat,p,d,velocity=v-(n%2)*3,gate=.83,timing_ms=n*4)
 # Rhodes responses fall between the melodic attacks rather than doubling the hook.
 for beat,pair,v,d in ([(1,voicing[-2:],46,.75)] if i==1 else [(2.25,voicing[:2],51,.55),(3.75,voicing[-2:],55,.52)]):
  for p in pair: keys.note(i,beat,p,d,velocity=v,gate=.95)
 # Light shaker, cross-stick, claves and low kick; accented four-bar boundary.
 if i>1:
  for b in [1,2.5,3,4.5]: kit.note(i,b,36,.12,velocity=48 if b==1 else 35)
  for b in ([2,4] if i%2 else [2.5,4]): kit.note(i,b,37,.11,velocity=56)
 for n,b in enumerate([2.5,3,3.5,4,4.5] if i==1 else [1,1.5,2,2.5,3,3.5,4,4.5]): kit.note(i,b,70,.12,velocity=(36 if i==1 else 49)+(n%2)*7,timing_ms=(n%3)*3)
 if i in (4,8): kit.note(i,4.25,75,.1,velocity=60)
print(s.save(Path(__file__).with_name('song.json')))
