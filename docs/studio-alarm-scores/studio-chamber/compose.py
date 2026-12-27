"""Original chamber dawn cue, 8 bars in 6/8, authored pitches and timing."""
from pathlib import Path
import sys,json
HOME=Path.home(); HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HOME/'.codex/skills/music-production/scripts'))
from musiclib.builder import Song
from musiclib import expression
config=HOME/'.music-skill/local-config.json'
association=json.loads((HERE/'association.json').read_text())
association.update(whole='A taxi stops by a mossy shack above the harbour. The tugboat turns near a fisherman sorting a gill and tentacle; olives wait on a tablecloth; someone in an apron juggles the cups, a hinge opens the shutters and a toothbrush is set down as the first sun arrives.',gives=[{'level':'rhythm','what':'gentle compound sway of a harbour boat in 6/8','where':'whole piece'}, {'level':'melody','what':'short clarinet greeting followed by an airy high answer','where':'verse and rise'}, {'level':'sounds','what':'nylon guitar, clarinet, bowed cello, harp and pizzicato strings in a small room','where':'whole piece'}, {'level':'harmony','what':'warm B-flat major with a borrowed A-flat reflecting the harbour','where':'bar 6'}])
song=Song('Утро у причала · Harbour Morning',bars=8,tempo=70,meter=(6,8),tail_seconds=3.3,config=config,style='orchestral/neoclassical',association=association)
song.project['loop']={'start_bar':0}
song.project['mix'].update(target_lufs=-18, peak_ceiling_db=-2.2,mono_below_hz=120)
song.section('shutters',2,'Nylon guitar and clarinet quietly greet the morning')
song.section('harbour',2,'Cello and pizzicato answer in the lilting metre')
song.section('sunrise',4,'Clarinets higher, harp glints, warm chamber swell, cadential return')
song.project['plan']={'identity':'An original clarinet call in lilting 6/8 with a harp glint and bowed cello answer.','high_point':{'section':'sunrise','means':'higher clarinet range and harp doubling selected answers'}, 'sections':[{'section':'shutters','leads':'clarinet','intensity':.30},{'section':'harbour','leads':'clarinet','intensity':.50},{'section':'sunrise','leads':'clarinet','intensity':.76}]}
for b,ch in [(1,'Bbmaj7'),(2,'Gm7'),(3,'Ebmaj7'),(4,'F7sus4'),(5,'Bb/D'),(6,'Abmaj7'),(7,'Cm7'),(8,'F7sus4')]: song.harmony(b,1,ch)
song.harmony(4,2.5,'F7');song.harmony(8,2.5,'F7')
lead=song.part('clarinet','melody','default 0:71',mix={'level_dbfs':-21,'pan':-.05,'highpass':160,'reverb_db':-16,'space':'room','automation':[[0,-2],[6,-1],[12,0],[18,1],[24,-1]]})
guitar=song.part('nylon','harmony','default 0:24',mix={'level_dbfs':-27,'pan':-.18,'highpass':60,'lowpass':8500,'reverb_db':-20,'space':'room'})
cello=song.part('cello','bass','default 0:42',mix={'level_dbfs':-27,'pan':.12,'highpass':36,'lowpass':6000,'reverb_db':-17,'space':'hall','automation':[[0,-8],[6,-3],[12,0],[20,1],[24,-3]]})
pizz=song.part('pizz','countermelody','default 0:45',mix={'level_dbfs':-30,'pan':.24,'highpass':105,'reverb_db':-19,'space':'room'})
harp=song.part('harp','accent','default 0:46',mix={'level_dbfs':-30,'pan':-.28,'highpass':160,'reverb_db':-17,'space':'room'})
phrases=[
[(1,'Bb4',.68,65),(1.75,'D5',.43,71),(2.25,'F5',.43,74),(2.75,'Eb5',.67,70),(3.5,'D5',.42,66)],
[(1,'D5',.67,71),(1.75,'Bb4',.44,68),(2.25,'G4',.70,66),(3,'A4',.43,67),(3.5,'Bb4',.28,70)],
[(1,'G4',.42,70),(1.5,'Bb4',.43,73),(2,'Eb5',.68,77),(2.75,'D5',.43,74),(3.25,'G5',.63,79)],
[(1,'F5',.68,75),(1.75,'C5',.43,72),(2.25,'Bb4',.20,70),(2.5,'A4',.66,74),(3.25,'C5',.58,72)],
[(1,'D5',.68,80),(1.75,'F5',.42,83),(2.25,'Bb5',.43,87),(2.75,'A5',.67,82),(3.5,'F5',.39,77)],
[(1,'G5',.67,84),(1.75,'Eb5',.43,79),(2.25,'C5',.70,76),(3,'Eb5',.43,80),(3.5,'G5',.42,84)],
[(1,'Eb5',.42,80),(1.5,'G5',.43,84),(2,'Bb5',.92,90),(3,'G5',.43,84),(3.5,'Eb5',.42,80)],
[(1,'F5',.68,79),(1.75,'C5',.43,76),(2.25,'Bb4',.20,72),(2.5,'A4',.66,76),(3.25,'C5',.58,73)],
]
for b,phrase in enumerate(phrases,1):
    for i,(beat,p,d,v) in enumerate(phrase): lead.note(b,beat,p,d,v,timing_ms=[0,-5,4,-3,6][i],phrase=f'clarinet-{(b-1)//2+1}')
# Guitar lines, idiomatic separate strings/rhythm with full open harmony, no keyboard-like block chords.
arp=[['Bb2','F3','D4','A3','F3','D4'],['G2','D3','Bb3','F3','D3','Bb3'],['Eb3','Bb3','G3','D4','Bb3','G3'],['F2','C3','Bb3','A3','Eb4','C4'],['D3','F3','Bb3','F4','D4','Bb3'],['Ab2','Eb3','C4','G3','Eb3','C4'],['C3','G3','Eb4','Bb3','G3','Eb4'],['F2','C3','Bb3','A3','Eb4','C4']]
for b,notes in enumerate(arp,1):
    for j,p in enumerate(notes):
        guitar.note(b,1+j*.5,p,.46 if j%3 else .65,57+(b>=5)*6+(5 if j in (0,3) else j%3),timing_ms=[1,8,2,-3,5,3][j],phrase=f'guitar-{b}')
low=['Bb2','G2','Eb3','F2','D3','Ab2','C3','F2']; upper=['F3','D3','Bb3','C3','F3','Eb3','G3','C3']
for b in range(2,9):
    if b==2: cello.note(b,1.5,low[b-1],2.18,49)
    else:
        cello.note(b,1,low[b-1],1.47,56+(b>=5)*7,phrase='cello-main')
        cello.note(b,2.5,upper[b-1],1.28,53+(b>=5)*6,phrase='cello-main')
# Plucked offbeats answer rather than doubling the clarinet.
answers=[('F3','Bb3'),('D3','G3'),('Bb3','G3'),('C4','Eb3'),('F3','Bb3'),('Eb3','C4'),('G3','Bb3'),('C4','Eb3')]
for b in range(3,9):
    p,q=answers[b-1]; pizz.note(b,1.5,p,[.24,.42,.3,.5,.32,.28][b-3],48+(b>=5)*8);pizz.note(b,3,q,[.34,.4,.25,.46,.54,.32][b-3],46+(b>=5)*9)
# Harp colour only where the texture opens.
for b,ns in [(5,[(1.5,'D4',.75),(2.25,'F4',.65),(3,'Bb4',.55)]),(6,[(1,'C4',.75),(2,'Eb4',.65),(3,'G4',.55)]),(7,[(1.5,'Eb4',.75),(2.25,'G4',.65),(3,'Bb4',.55)]),(8,[(2.5,'A4',.5),(3,'C5',.5),(3.5,'F4',.4)])]:
    for i,(beat,p,d) in enumerate(ns): harp.note(b,beat,p,d,51+(2 if i==0 else i*2))
song.answer('loop_seam.pitch','The F7 dominant intentionally resolves into B-flat major; D is the newly arrived tonic third at the start.')
song.answer('loop_seam.timbre','A quiet return to clarinet and guitar is intentional between cycles; the tail is folded into the loop.')
expression.apply(song.project,seed=2856606998)
song.save(HERE/'song.json')
