"""Original 8-bar alarm cue, written note by note. No referenced tune or external MIDI."""
from pathlib import Path
import sys, json
HOME = Path.home()
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HOME / '.codex/skills/music-production/scripts'))
from musiclib.builder import Song
from musiclib import expression
config = HOME / '.music-skill/local-config.json'
association = json.loads((HERE/'association.json').read_text())
association.update(whole='Morning in a greenhouse: tinsel dew catches on dandelion and moss, an inflated cushion lets a gardener sculpt the soil, sift the char and rasp the planters; a helicopter slowly crosses the horizon and a scooter starts along the lane. The morning brightness expands from little glints to an open view.', gives=[{'level':'melody','what':'ascending five-note glints, varied higher in the return','where':'piano across 8 bars'}, {'level':'harmony','what':'bright D major extended chords and suspended dominant lifting back into dawn','where':'8 bars'}, {'level':'form','what':'thin first view, rhythm starts outside, fuller sunrise on the final four bars','where':'hush, lift, bloom'}, {'level':'sounds','what':'glasslike piano and celesta sparkle, held strings, quiet drum/bass pulse','where':'arrangement'}])
song = Song('Стеклянный рассвет · Glass Dawn', bars=8, tempo=84, tail_seconds=3.0, config=config, style={'primary':'orchestral/cinematic', 'borrow':{'rhythm':'pop/ballad','mix':'pop/ballad'}}, association=association)
song.project['loop']={'start_bar':0}
song.project['mix'].update(target_lufs=-17, peak_ceiling_db=-2, mono_below_hz=135)
song.section('hush',2,'Piano motif before the street rhythm arrives')
song.section('lift',2,'Bass and gentle drums enter; motif takes a breath')
song.section('bloom',4,'Higher piano variation, string bloom and counterglints')
song.project['plan']={'identity':'A four-beat rising and folding piano motif with a late-octave answer, not an imitation of any track.', 'high_point':{'section':'bloom','means':'upper piano answer, richer string voicings and light backbeat'}, 'sections':[{'section':'hush','leads':'piano','intensity':.28},{'section':'lift','leads':'piano','intensity':.55},{'section':'bloom','leads':'piano','intensity':.82}]}
for bar,symbol in [(1,'Dmaj9'),(2,'Bm7'),(3,'Gmaj9'),(4,'A7sus4'),(5,'Dmaj9/F#'),(6,'Em7'),(7,'Gmaj9'),(8,'A7sus4')]: song.harmony(bar,1,symbol)
song.harmony(4,3,'A7'); song.harmony(8,3,'A7')
piano = song.part('piano','melody','default 0:0',mix={'level_dbfs':-20,'pan':-.02,'highpass':110,'reverb_db':-17,'space':'room','automation':[[0,-2],[6,-1],[16,0],[24,1],[32,-1]]})
keys = song.part('piano_left','harmony','default 0:0',mix={'level_dbfs':-29,'pan':-.10,'highpass':55,'reverb_db':-19,'space':'room'})
strings = song.part('strings','texture','default 0:48',mix={'level_dbfs':-29,'pan':.14,'highpass':90,'reverb_db':-16,'space':'hall','automation':[[0,-8],[8,-3],[16,0],[26,1],[32,-5]]})
bass = song.part('bass','bass','default 0:33',mix={'level_dbfs':-27,'pan':0,'highpass':28,'lowpass':5000,'reverb_db':None})
drums = song.part('brush_kit','drums','default 128:0',mix={'level_dbfs':-31,'pan':0,'highpass':35,'lowpass':10000,'reverb_db':-23,'space':'room','automation':[[0,-5],[8,-2],[16,0],[28,0],[32,-4]]})
celesta = song.part('dew','accent','default 0:8',mix={'level_dbfs':-32,'pan':.23,'highpass':190,'reverb_db':-17,'space':'plate'})
lead = [
[(1.5,'F#4',.70,65),(2.25,'A4',.43,72),(2.75,'C#5',.70,76),(3.5,'E5',.43,75),(4,'D5',.72,69)],
[(1,'D5',.70,70),(1.75,'F#5',.42,75),(2.25,'E5',.43,69),(2.75,'D5',.95,72),(3.75,'B4',.64,66)],
[(1,'A4',.44,73),(1.5,'B4',.44,76),(2,'D5',.93,80),(3,'F#5',.70,82),(3.75,'E5',.43,75),(4.25,'D5',.64,72)],
[(1,'E5',.70,78),(1.75,'D5',.70,76),(2.5,'A4',.43,72),(3,'C#5',.91,80),(4,'A4',.48,72)],
[(1,'F#5',.70,83),(1.75,'A5',.43,87),(2.25,'C#6',.70,91),(3,'E6',.43,93),(3.5,'D6',1.15,87)],
[(1,'B5',.70,84),(1.75,'G5',.43,80),(2.25,'E5',.43,79),(2.75,'G5',.70,85),(3.5,'D5',1.14,78)],
[(1,'D5',.42,81),(1.5,'F#5',.43,84),(2,'A5',1.01,90),(3.15,'B5',.70,92),(4,'D6',.74,89)],
[(1,'E5',.70,83),(1.75,'D5',.70,79),(2.5,'A4',.43,74),(3,'C#5',.62,79),(3.75,'E5',.43,81),(4.25,'A4',.50,73)]
]
for bar,phrase in enumerate(lead,1):
    for i,(beat,pitch,dur,velocity) in enumerate(phrase):
        piano.note(bar,beat,pitch,dur,velocity, timing_ms=[0,5,-4,7,-2,4][i],phrase=f'piano-{(bar-1)//2+1}')
# Broken open chord voicings; the melodic right hand remains entirely independent.
voicings=[['D3','A3','F#3','C#4','A3','E4'],['B2','F#3','D4','A3','F#3','D4'],['G2','D3','B3','F#3','A3','D4'],['A2','E3','G3','D4','C#4','E4'],['F#2','D3','A3','C#4','E4','A3'],['E2','B2','G3','D4','B3','E4'],['G2','D3','F#3','B3','A3','D4'],['A2','E3','G3','D4','C#4','E4']]
for bar,notes in enumerate(voicings,1):
    rhythm=[1,1.5,2.25,2.75,3.5,4.0] if bar in [1,2,4,8] else [1,1.75,2.25,2.75,3.25,4.0]
    for i,(beat,pitch) in enumerate(zip(rhythm,notes)):
        keys.note(bar,beat,pitch,.40 if i%2 else .63 if beat<4 else .6,53+(bar-1)//2*3+(4 if i==0 else i%3),timing_ms=[4,-2,7,-1,5,0][i],phrase=f'keys-{bar}')
# Strings move as different voices rather than moving the whole triad in blocks.
string_voicings=[['F#3','A3','E4'],['F#3','A3','D4'],['D4','B3','F#4'],['A3','E4','G4'],['A3','C#4','F#4'],['G3','B3','D4'],['D4','B3','F#4'],['A3','E4','G4']]
for bar,vs in enumerate(string_voicings,1):
    if bar in (1,2):
        strings.note(bar,1.5,vs[1],3.08,48+bar*2,phrase='opening-string')
    else:
        strings.note(bar,1,vs[0],3.78,53+bar,phrase='strings-low')
        strings.note(bar,1.5,vs[1],3.20,52+bar,phrase='strings-mid')
        if bar in (4,8):
            strings.note(bar,1.35,'D4',1.57,53+bar); strings.note(bar,3.12,'C#4',1.66,54+bar)
        else: strings.note(bar,1.8,vs[2],2.96,53+bar,phrase='strings-top')
# Independent bass with approach tones at phrase ends, never doubling the piano note-for-note.
bass_roots=['D2','B1','G1','A1','F#2','E2','G1','A1']; fifths=['A2','F#2','D2','E2','A2','B2','D2','E2']
for b in range(2,9):
    root,fifth=bass_roots[b-1],fifths[b-1]
    if b<4: bass.note(b,1,root,2.7,62)
    else:
        bass.note(b,1,root,1.35,71 if b<7 else 76)
        bass.note(b,2.5,fifth,.68,63)
        bass.note(b,3.5,root,1.05,69)
# Soft backbeat, skin kick on the floor, quiet wood rim and hat. No sharp crash.
for b in range(3,9):
    for beat,vel in [(1,58),(3.5,47 if b<5 else 57)]: drums.note(b,beat,36,.12,vel)
    for beat,vel in [(2,42),(4,45 if b<5 else 55)]: drums.note(b,beat,37,.10,vel)
    for j in range(8): drums.note(b,1+j*.5,42,.07,24+(j%2)*7+(5 if b>=5 else 0),timing_ms=(-4 if j%2 else 2))
    if b>=5: drums.note(b,4.5,54,.10,39)
for b,beats in [(3,[(2.75,'D6',.4,47)]),(5,[(2.0,'A5',.6,51),(4.0,'F#6',.45,53)]),(6,[(2.25,'D6',.6,51)]),(7,[(3.25,'D6',.45,54),(4.25,'F#6',.45,51)]),(8,[(3.5,'C#6',.6,45)])]:
    for beat,pitch,d,v in beats: celesta.note(b,beat,pitch,d,v)
song.answer('loop_seam.timbre','The sparse opening deliberately returns after the melodic crest; folded release smooths the seam and the app applies a separate waking volume ramp.')
expression.apply(song.project,seed=561402222)
song.save(HERE/'song.json')
