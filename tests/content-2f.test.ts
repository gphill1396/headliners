import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CARDS, getCard, step, type EngineState } from '../src/engine';
import { pickPool } from '../src/content/cards';
import { ENEMIES } from '../src/content/enemies';
import { cardText } from '../src/content/text';
import { addEnemy, giveCard, nextBeat, noWaves, playOnBeat, testState, toBeatEdge } from './helpers';

/** Content pass 2f (SPEC): 20 cards built from the parts already in the engine. */

const NEW = [
  'round-of-ale', 'tinkers-cart', 'bodkin-point', 'tall-tale', 'second-wind', 'trebuchet', 'smoke-bomb',
  'flam', 'press-roll', 'bell-harp', 'descant', 'mess-hall', 'hue-and-cry', 'fermata', 'three-part-harmony',
  'pitchforks', 'dare', 'proclamation', 'coronation-march', 'flourish',
] as const;

function quiet(seed: string): EngineState {
  const s = testState(seed);
  noWaves(s);
  return s;
}

function holdChain(s: EngineState, links: number) {
  s.chain.links = links;
  s.chain.lastLinkBeat = s.clock.beat;
  s.chain.holdUntilBeat = s.clock.beat + 100;
}

/** Walk to the edge of a beat that is (or isn't) beat 1 of the bar. */
function toBeat(s: EngineState, downbeat: boolean) {
  for (;;) {
    toBeatEdge(s);
    if (((s.clock.beat + 1) % 4 === 0) === downbeat) break;
    step(s);
  }
}

const slowed = (s: EngineState, e: { slowUntilBeat?: number }) => (e.slowUntilBeat ?? -1) > s.clock.beat;

test('2f: 20 new cards, none of them a unit, every one with text and a place in a pick pool', () => {
  assert.equal(CARDS.filter((c) => c.rarity !== 'token').length, 110);
  for (const id of NEW) {
    const c = getCard(id);
    assert.ok(c, id);
    assert.notEqual(c.type, 'unit', `${id}: units need sprites, and this pass draws none`);
    assert.ok(cardText(c).length > 10 && c.short.length > 2 && c.flavor.length > 2, id);
    assert.ok(c.short.length <= 30, `${id}: the line in hand stays short (${c.short.length})`);
    assert.ok(pickPool(c.headliner ?? 'thrum').includes(id), id);
  }
  assert.equal(NEW.filter((id) => !getCard(id).headliner).length, 7);
  assert.equal(NEW.filter((id) => getCard(id).headliner === 'fanfare').length, 3);
});

test('2f: every answer listed for a monster is a real card', () => {
  for (const [kind, def] of Object.entries(ENEMIES)) for (const id of def.answers ?? []) assert.ok(getCard(id), `${kind}: ${id}`);
  assert.ok(ENEMIES.boggart.answers!.includes('flam') && ENEMIES.golem.answers!.includes('trebuchet'));
});

test('Round of Ale wins back 1 crowd and draws; Dare is free, gives 2 energy and costs 1 crowd', () => {
  const s = quiet('ale');
  s.crowd = 10;
  const hand = s.hand.length;
  playOnBeat(s, 'round-of-ale', 0);
  assert.equal(s.crowd, 11);
  assert.equal(s.hand.length, hand + 1);

  const t = quiet('dare');
  t.energy = 2;
  const crowd = t.crowd;
  playOnBeat(t, 'dare', 0);
  assert.equal(t.crowd, crowd - 1);
  assert.ok(t.energy >= 4, `energy ${t.energy}`);
  assert.equal(getCard('dare').cost, 0);
});

test("Tinker's Cart mends every gate by 2 on beat 1; Bodkin Point and Bell Harp are pierce and splash gates", () => {
  const s = quiet('cart');
  playOnBeat(s, 'double-stop', 0);
  playOnBeat(s, 'double-stop', 2);
  playOnBeat(s, 'tinkers-cart', 1);
  for (const g of s.gates) g.durability -= 10;
  // Amounts grow with the chain, so let it lapse first: a bare beat 1 mends exactly 2.
  for (let b = 0; b < 8; b++) nextBeat(s);
  assert.equal(s.chain.links, 0);
  const before = s.gates.map((g) => g.durability);
  for (let b = 0; b < 4; b++) nextBeat(s);
  s.gates.forEach((g, i) => assert.equal(g.durability, before[i]! + 2));

  assert.deepEqual(getCard('bodkin-point').gate, { kind: 'pierce', amount: 1, durability: 24 });
  assert.deepEqual(getCard('bell-harp').gate, { kind: 'splash', amount: 1, durability: 24 });
  assert.equal(getCard('bell-harp').headliner, 'lyra');
});

test('Tall Tale draws 2; Smoke Bomb slows every lane; Trebuchet flattens and slows one lane', () => {
  const s = quiet('tale');
  const hand = s.hand.length;
  playOnBeat(s, 'tall-tale', 1);
  assert.equal(s.hand.length, hand + 2);

  const t = quiet('smoke');
  const es = [0, 1, 2].map((lane) => addEnemy(t, { lane, depth: 20_000, speed: 100 }));
  playOnBeat(t, 'smoke-bomb', 1);
  for (const e of es) assert.ok(slowed(t, e), `lane ${e.lane}`);

  const u = quiet('trebuchet');
  const a = addEnemy(u, { lane: 1, depth: 20_000, hp: 200, maxHp: 200 });
  const b = addEnemy(u, { lane: 1, depth: 60_000, hp: 200, maxHp: 200 });
  const other = addEnemy(u, { lane: 0, depth: 20_000, hp: 200, maxHp: 200 });
  playOnBeat(u, 'trebuchet', 1);
  assert.ok(a.hp <= 174 && b.hp <= 174, `${a.hp}, ${b.hp}`);
  assert.ok(slowed(u, a) && slowed(u, b));
  assert.equal(other.hp, 200);
  assert.ok(!slowed(u, other));
});

test('Second Wind gives 1 energy, or 3 on a chain of 5 or more', () => {
  const gain = (links: number) => {
    const s = quiet(`wind-${links}`);
    s.energy = 4;
    holdChain(s, links);
    const iid = giveCard(s, 'second-wind');
    toBeatEdge(s);
    const before = s.energy;
    const ev = step(s, [{ type: 'commit', iid, lane: 0, permille: 0 }]);
    // Net of the card's cost of 2 and the energy a beat may hand out on the same tick.
    return s.energy - before + 2 - (ev.some((e) => e.type === 'beat') ? 1 : 0);
  };
  const low = gain(0);
  const high = gain(5);
  assert.equal(high - low, 2, `chain 0 gave ${low}, chain 5 gave ${high}`);
});

test('Flam hits the front enemy in three lanes, and twice as hard on beat 1', () => {
  const hit = (downbeat: boolean) => {
    const s = quiet(`flam-${downbeat}`);
    const es = [0, 1, 2].map((lane) => addEnemy(s, { lane, depth: 30_000, hp: 1_000, maxHp: 1_000 }));
    const behind = addEnemy(s, { lane: 1, depth: 10_000, hp: 1_000, maxHp: 1_000 });
    toBeat(s, downbeat);
    const iid = giveCard(s, 'flam');
    step(s, [{ type: 'commit', iid, lane: 1, permille: 0 }]);
    assert.equal(behind.hp, 1_000, 'only the front enemy of a lane');
    const lost = es.map((e) => 1_000 - e.hp);
    assert.ok(lost.every((d) => d > 0 && d === lost[0]), `${lost}`);
    return lost[0]!;
  };
  const on = hit(true);
  const off = hit(false);
  assert.ok(Math.abs(on - off * 2) < 1e-6, `on ${on}, off ${off}`);
});

test('Press Roll fires the lanes beside it too, and again a beat later', () => {
  const s = quiet('press');
  playOnBeat(s, 'stagehand', 0);
  playOnBeat(s, 'stagehand', 2);
  const far = [0, 2].map((lane) => addEnemy(s, { lane, depth: 30_000, hp: 5_000, maxHp: 5_000 }));
  // What the two Pages do alone over four beats...
  const plain = quiet('press');
  playOnBeat(plain, 'stagehand', 0);
  playOnBeat(plain, 'stagehand', 2);
  const farPlain = [0, 2].map((lane) => addEnemy(plain, { lane, depth: 30_000, hp: 5_000, maxHp: 5_000 }));
  for (let b = 0; b < 4; b++) nextBeat(plain);
  // ...and with a Press Roll played in the empty middle lane.
  playOnBeat(s, 'press-roll', 1);
  for (let b = 0; b < 3; b++) nextBeat(s);
  far.forEach((e, i) => assert.ok(5_000 - e.hp > 5_000 - farPlain[i]!.hp, `lane ${e.lane}: ${5_000 - e.hp} vs ${5_000 - farPlain[i]!.hp}`));
});

test('Descant hits three lanes and mends every gate', () => {
  const s = quiet('descant');
  playOnBeat(s, 'double-stop', 2);
  s.gates[0]!.durability -= 10;
  const worn = s.gates[0]!.durability;
  const es = [0, 1].map((lane) => addEnemy(s, { lane, depth: 30_000 }));
  const far = addEnemy(s, { lane: 2, depth: 30_000 });
  playOnBeat(s, 'descant', 0);
  for (const e of es) assert.ok(e.hp < 100, `lane ${e.lane}`);
  assert.equal(far.hp, 100, 'lane 2 is not beside lane 0');
  // 4 before the Tight and chain bonuses.
  assert.ok(s.gates[0]!.durability >= worn + 4, `${s.gates[0]!.durability} from ${worn}`);
});

test('Mess Hall: on beat 1 with a chain of 4 or more, a Squire in every lane; nothing without the chain', () => {
  const squires = (links: number) => {
    const s = quiet(`mess-${links}`);
    playOnBeat(s, 'mess-hall', 0);
    assert.equal(s.amps.length, 1);
    holdChain(s, links);
    for (let b = 0; b < 4; b++) nextBeat(s);
    return [...new Set(s.units.filter((u) => u.token).map((u) => u.lane))].sort();
  };
  assert.deepEqual(squires(4), [0, 1, 2]);
  assert.deepEqual(squires(1), []);
});

test('Hue and Cry puts a Squire in the lane and goes for a Troll next door before a nearer Ghoul', () => {
  const s = quiet('hue');
  const front = addEnemy(s, { lane: 2, depth: 70_000, hp: 500, maxHp: 500 });
  const troll = addEnemy(s, { kind: 'breaker', lane: 2, depth: 20_000, hp: 500, maxHp: 500, armor: 0 });
  playOnBeat(s, 'hue-and-cry', 1);
  assert.equal(front.hp, 500);
  assert.ok(troll.hp < 500);
  assert.equal(s.units.filter((u) => u.token && u.lane === 1).length, 1);
});

test('Fermata slows three lanes and draws; Proclamation hits and slows them', () => {
  const s = quiet('fermata');
  const es = [0, 1, 2].map((lane) => addEnemy(s, { lane, depth: 20_000, speed: 100 }));
  const hand = s.hand.length;
  playOnBeat(s, 'fermata', 1);
  for (const e of es) assert.ok(slowed(s, e), `lane ${e.lane}`);
  assert.equal(s.hand.length, hand + 1);

  const t = quiet('proclamation');
  const near = [1, 2].map((lane) => addEnemy(t, { lane, depth: 20_000, speed: 100 }));
  const far = addEnemy(t, { lane: 0, depth: 20_000, speed: 100 });
  playOnBeat(t, 'proclamation', 2);
  for (const e of near) assert.ok(e.hp < 100 && slowed(t, e), `lane ${e.lane}`);
  assert.equal(far.hp, 100);
  assert.ok(!slowed(t, far));
});

test('Three-Part Harmony hits the front of three lanes, double on a slowed one', () => {
  const s = quiet('harmony');
  const plain = addEnemy(s, { lane: 0, depth: 30_000, hp: 1_000, maxHp: 1_000 });
  const held = addEnemy(s, { lane: 1, depth: 30_000, hp: 1_000, maxHp: 1_000, speed: 100 });
  playOnBeat(s, 'caltrops', 1);
  assert.ok(slowed(s, held));
  playOnBeat(s, 'three-part-harmony', 1);
  assert.ok(Math.abs(1_000 - held.hp - (1_000 - plain.hp) * 2) < 1e-6, `${1_000 - held.hp} vs ${1_000 - plain.hp}`);
});

test('Pitchforks: a huge hit on a leader for 1 crowd', () => {
  const s = quiet('pitchforks');
  const front = addEnemy(s, { lane: 0, depth: 70_000, hp: 500, maxHp: 500 });
  const hag = addEnemy(s, { kind: 'hexer', lane: 0, depth: 20_000, hp: 500, maxHp: 500 });
  const crowd = s.crowd;
  playOnBeat(s, 'pitchforks', 0);
  assert.equal(front.hp, 500);
  assert.ok(500 - hag.hp >= 30, `${500 - hag.hp}`);
  assert.equal(s.crowd, crowd - 1);
});

test('Coronation March: every unit fires into the lane beside it, two shots each on beat 1', () => {
  const dealt = (downbeat: boolean) => {
    const s = quiet(`march-${downbeat}`);
    playOnBeat(s, 'stagehand', 0);
    s.projectiles = [];
    const beside = addEnemy(s, { lane: 1, depth: 30_000, hp: 1_000, maxHp: 1_000 });
    toBeat(s, downbeat);
    const iid = giveCard(s, 'coronation-march');
    step(s, [{ type: 'commit', iid, lane: 2, permille: 0 }]);
    for (let b = 0; b < 3; b++) nextBeat(s);
    return 1_000 - beside.hp;
  };
  const on = dealt(true);
  const off = dealt(false);
  assert.ok(off > 0, 'a Page in lane 0 never reaches lane 1 on its own');
  // Two shots a unit, not one. (Shot damage also carries the beat's own bonuses, so not exactly double.)
  assert.ok(on > off * 1.5, `on ${on}, off ${off}`);
});

test('Flourish draws, and on a chain of 3 or more the lane fires sideways', () => {
  const dealt = (links: number) => {
    const s = quiet(`flourish-${links}`);
    playOnBeat(s, 'stagehand', 0);
    s.projectiles = [];
    const beside = addEnemy(s, { lane: 1, depth: 30_000, hp: 1_000, maxHp: 1_000 });
    holdChain(s, links);
    const hand = s.hand.length;
    playOnBeat(s, 'flourish', 0);
    assert.equal(s.hand.length, hand + 1);
    for (let b = 0; b < 3; b++) nextBeat(s);
    return 1_000 - beside.hp;
  };
  assert.equal(dealt(0), 0);
  assert.ok(dealt(3) > 0);
});
