"""
build_kb.py — Extract a comprehensive, page-cited doctrine knowledge base from
Shaw (Fighter Combat) + AT-38B (USAF TAC Air-to-Air Phase Manual) for the teaching
replay app. Topic-driven: for each maneuver/principle/situation, pull tactical
passages from both books with page citations. Output: doctrine_kb.json + .md.
"""
import os
import re, json

def load_pages(path):
    t=open(path).read()
    parts=re.split(r'===\s*PAGE\s*(\d+)\s*===', t)
    return {int(parts[i]):parts[i+1] for i in range(1,len(parts),2)}

BOOKS={'shaw':load_pages(os.path.join(os.environ.get('VFM_BOOKS', '.'), 'shaw.txt')),
       'at38':load_pages(os.path.join(os.environ.get('VFM_BOOKS', '.'), 'at38.txt'))}

# Tactical markers: STRONG doctrine-bearing cues (rules/mistakes/recs/principles).
# 'best'/'error' removed — too loose (matched history/anecdotes).
TACT=re.compile(r"\b(should|should not|shouldn't|don't|do not|never|always|must|avoid|critical|principle|mistake|recommend|prefer|instead|risk|dangerous|the key|most important|fundamental|essential|remember|the goal is|it is important|you must|you should|do not|have to|needs to)\b", re.I)
# Historical/narrative exclusion (Shaw front-matter is history, not doctrine)
HIST=re.compile(r"\b(World War|WWI|WWII|Korea|Vietnam|Boelcke|immelman|Rennulph|the First World|the second world|interwar|had evolved|developed from|the lesson of|as history)\b", re.I)
# Generic philosophy / preface exclusion (Shaw front-matter reads tactical but teaches nothing)
PREFACE=re.compile(r"\b(laws of physics|do not change very rapidly|obviously,|in general,|as long as fighter aircraft remain|fundamental nature of|in the abstract)\b", re.I)
def sentences(txt):
    txt=re.sub(r'\s+',' ',txt)
    return [s.strip() for s in re.split(r'(?<=[.!?])\s+(?=[A-Z(])', txt) if 30<len(s.strip())<400]

# Taxonomy: topic -> list of search terms (match any)
TAXONOMY={
 # --- Principles ---
 'energy_management':['specific energy','specific power','energy state','energy fight','energy advantage','trading energy','sustaining energy','Es','Ps','energy advantage','altitude-energy','speed energy'],
 'geometry_angles':['angle-off','aspect angle','geometry','angles','off-boresight','nose position','LOS rate','line-of-sight'],
 'pursuit_curves':['lead pursuit','pure pursuit','lag pursuit','pursuit curve','lead angle','point ahead'],
 'aggression':['aggression','force multiplier','initiative','offense','defend','tempo','seize'],
 'merge_tactics':['merge','head-on','tally','split','turning merge','crossover'],
 'closure':['closure','closing speed','overtake','rate closure'],
 # --- Offensive maneuvers ---
 'acceleration_maneuver':['acceleration maneuver','accelerate','zoom climb','speed maintenance'],
 'low_yoyo':['low yo-yo','yo-yo'],
 'high_yoyo':['high yo-yo','yo-yo'],
 'lag_roll':['lag roll','lag-pursuit roll','roll into lead','lag pursue'],
 'quarter_plane':['quarter plane','quarter-plane','plane change','change planes','quartering'],
 'high_angle_gun':['high angle gun','high-angle gun','deflection shot','gun shot','high aspect'],
 'lead_turn':['lead turn','lead pursuit turn'],
 # --- Defensive maneuvers ---
 'defensive_turn':['defensive turn','rotate the vulnerable','defensive BFM'],
 'extension':['extension','extend','runaway','extending'],
 'reversal':['reversal','reverse','turn back','high six','low six','six o\'clock','rebounce'],
 'roll_scissors':['roll scissors','rolling scissors','high AOA','high-angle roll'],
 'break_turn':['break turn','breaking turn','hard break'],
 'zone_defense':['zone defense','defensive spiral','zone'],
 # --- Engagements ---
 'scissors':['scissors','flat scissors','horizontal scissors','turning fight'],
 'one_circle':['one circle','one-circle','same direction','constant turn'],
 'two_circle':['two circle','two-circle','circle fight','turning merge'],
 'gunnery':['gun','gunsight','deflection shooting','lead angle','trigger time','firing','gun solution'],
 # --- Common errors ---
 'common_errors':['common error','mistake','error','don\'t','avoid','too slow','too fast','bad habit'],
}

def extract_topic(topic, terms, max_passages=14):
    """Pull tactical passages mentioning the topic's terms, from both books, cited."""
    hits=[]
    for bk,P in BOOKS.items():
        for pn in sorted(P):
            txt=P[pn]
            low=txt.lower()
            if not any(t.lower() in low for t in terms): continue
            for s in sentences(txt):
                sl=s.lower()
                if not any(re.search(r'\b'+re.escape(t)+r'\b', sl) for t in terms): continue  # whole-word: Es/Ps/gun/defend no longer match inside longer words
                if not TACT.search(s): continue   # only doctrine-bearing sentences
                if HIST.search(s): continue       # skip historical narrative
                if PREFACE.search(s): continue    # skip generic philosophy/preface (not tactics)
                hits.append({'book':bk,'page':pn,'text':s,'type':'verbatim'})
    # dedup near-identical, prefer diverse pages
    seen=set(); out=[]
    for h in hits:
        key=h['text'][:50].lower()
        if key in seen: continue
        seen.add(key); out.append(h)
        if len(out)>=max_passages: break
    return out

# Hand-written doctrine SUMMARIES (not verbatim book quotes). Tagged type='curated'
# so the teaching app never presents a paraphrase as a page-cited verbatim passage.
# Only used where verbatim extraction is thin; page refs are to the source chapter.
CURATED={
 'two_circle':[{'book':'AT-38B','page':'87-91','type':'curated','text':'TWO CIRCLE — the two aircraft are on SEPARATE turning circles (turn centres do NOT coincide), crossing each other\'s six through the merge; whoever holds the inside has the angle advantage. Sustained turn rate and G win. Do not out-turn a jet with more energy — go vertical or break. (summary; robust discriminator is turn-CENTRE separation — turn SENSE alone is ambiguous, see synthetic_circle_test)'}],
 'one_circle':[{'book':'AT-38B','page':'88','type':'curated','text':'ONE CIRCLE — the two aircraft share ONE turning circle (turn centres coincide), following nose-to-tail; the inside (slower, tighter-turning) aircraft holds the position. (summary; discriminator = coincident turn centres, not turn sense.)'}],
 'quarter_plane':[{'book':'Shaw','page':'ch2','type':'curated','text':'QUARTER PLANE — change of plane to convert turn into a zoom / trade angle for speed, or to reverse an overshoot without a full reversal. (summary)'}],
 'lag_roll':[{'book':'Shaw','page':'ch2','type':'curated','text':'LAG ROLL — roll out of lag pursuit into the target to build lead/deflection for a firing solution. (summary)'}],
}

def build():
    kb={}
    for topic,terms in TAXONOMY.items():
        kb[topic]=extract_topic(topic,terms)
        # append curated summaries (tagged) if present
        for c in CURATED.get(topic,[]):
            kb[topic].append(c)
    return kb

if __name__=='__main__':
    import os
    HERE = os.path.dirname(os.path.abspath(__file__))  # write KB beside this script,
    kb=build()                                          # so load_kb() (beside doctrine.py) finds it
    json.dump(kb,open(os.path.join(HERE,'doctrine_kb.json'),'w'),indent=1)
    # readable md
    md=['# Doctrine Knowledge Base (Shaw + AT-38B) — cited, for teaching commentary\n',
        'Page numbers are PDF page indices of the source editions.\n']
    for topic,hits in kb.items():
        md.append(f'\n## {topic} ({len(hits)} passages)\n')
        for h in hits:
            md.append(f"- [{h['book']} p{h['page']} | {h.get('type','verbatim')}] {h['text']}")
    open(os.path.join(HERE,'doctrine_kb.md'),'w').write('\n'.join(md))
    tot=sum(len(v) for v in kb.values())
    print(f"KB built: {len(kb)} topics, {tot} cited passages -> {HERE}")
    for t,h in kb.items(): print(f"  {t}: {len(h)}")