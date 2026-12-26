/**
 * The computer's air planner for the Land Support Air Phase. Players can
 * use it too, to hand the air war over to the computer.
 *
 * Bombers go for the enemy hex in reach with the most units next to the
 * side's own troops, else an enemy dump, convoy or airfield. Half the
 * fighters escort the strongest bombing raid; the rest stand by to
 * scramble (if they can) or fly offensive CAP over the front. Planes able
 * to scout look at an enemy hex at the front the side knows nothing fresh
 * about. Every mission is checked against the rules before it is kept.
 */
import type { AirMission, AirTargetKind, Command, Supplies, GameContent, GameState, HexId, Side, StrategicMission } from "@desert/engine";
import { portCapacity, aircraft, airDistance, airMissionError, availableAt, KINDS, isMapHex, readyCapacity, canStrikeConvoy, silencesConvoy, constructionError, canSend, hexDistance, laneDistance, mapIndex, moveSquadronError, otherSide, strategicError, weatherAt } from "@desert/engine";

type Order = Omit<AirMission, "side">;

export function planAirMissions(content: GameContent, state: GameState, side: Side): Order[] {
  if (!state.air || !content.rules.air) return [];
  const enemy = otherSide(side);
  const own = Object.values(state.units).filter((u) => u.side === side);
  const foes = Object.values(state.units).filter((u) => u.side === enemy && !u.raider);
  const reach = (from: HexId, to: HexId) => airDistance(content, from, to) ?? Infinity;
  const stormy = (h: HexId) => {
    const w = weatherAt(content, state.weather, h);
    return w === "sandstorm" || w === "rainstorm";
  };
  // Enemy hexes worth bombing: next to our troops, most units first.
  const count = new Map<HexId, number>();
  for (const u of foes) count.set(u.hex, (count.get(u.hex) ?? 0) + 1);
  const front = [...count.keys()]
    .filter((h) => own.some((u) => hexDistance(u.hex, h) <= 2) && !stormy(h))
    .sort((a, b) => count.get(b)! - count.get(a)! || a.localeCompare(b));
  const enemyDumps = [...new Set((state.logistics?.dumps ?? []).filter((x) => x.side === enemy).map((x) => x.hex))].filter((h) => !stormy(h));
  const enemyFields = [...new Set(state.air.squadrons.filter((s) => s.side === enemy).map((s) => s.hex))].filter((h) => !stormy(h));
  const raids: { target: HexId; planes: number }[] = [];
  const orders: Order[] = [];
  const keep = (o: Order) => {
    if (airMissionError(content, state, side, [...orders, o]) === null) {
      orders.push(o);
      return true;
    }
    return false;
  };
  const squadrons = state.air.squadrons.filter((s) => s.side === side);
  // Bombers that can fly at night do so when the enemy's fighters outnumber ours: no escort then, but few interceptors.
  const fighters = (sd: Side) =>
    state.air!.squadrons.filter((s) => s.side === sd).reduce((n, s) => n + s.planes.reduce((m, p) => m + (aircraft(content, p.type).fighter ? p.ready : 0), 0), 0);
  const byNight = fighters(enemy) > fighters(side);
  const transports = planTransports(content, state, side);
  // Bombers first, so the fighters know where to escort.
  for (const sq of squadrons) {
    for (const [type, n] of canSend(content, state, sq)) {
      const t = aircraft(content, type);
      if (t.fighter && !t.dual) continue;
      if (t.transport && !((t.bombing || t.dual) && t.bomb > 0)) {
        for (const o of transports(sq.id, type, n, t.transport.tons)) if (keep(o)) break;
        continue;
      }
      if ((t.bombing || t.dual) && t.bomb > 0) {
        const night = (byNight || t.nightOnly === true) && (t.night ?? []).includes("bomb");
        const inReach = (h: HexId) => reach(sq.hex, h) <= t.range;
        const picks: [HexId, AirTargetKind][] = [
          ...front.filter(inReach).map((h) => [h, "units"] as [HexId, AirTargetKind]),
          ...enemyDumps.filter(inReach).map((h) => [h, "dump"] as [HexId, AirTargetKind]),
          ...enemyFields.filter(inReach).map((h) => [h, "facility"] as [HexId, AirTargetKind]),
        ];
        // At night only cities, ports and lines of road and rail can be hit (41.4).
        const dark: [HexId, AirTargetKind][] = !night
          ? []
          : (content.map.places ?? [])
              .filter((x) => state.control[x.hex] === enemy && inReach(x.hex) && !stormy(x.hex) && (x.port || x.majorCity))
              .map((x) => [x.hex, x.port && !!state.logistics && portCapacity(content, state, x.hex) > 0 ? "port" : "fortification"] as [HexId, AirTargetKind]);
        const raid = dark.find(([target, targetKind]) => keep({ squadronId: sq.id, type, planes: n, kind: "bomb", target, targetKind, night: true }));
        if (raid) continue;
        for (const [target, targetKind] of picks) {
          if (night && keep({ squadronId: sq.id, type, planes: n, kind: "bomb", target, targetKind, night: true })) break;
          if (keep({ squadronId: sq.id, type, planes: n, kind: "bomb", target, targetKind })) {
            const r = raids.find((x) => x.target === target);
            if (r) r.planes += n;
            else raids.push({ target, planes: n });
            break;
          }
        }
        continue;
      }
      if (t.recon) {
        const known = state.intel[side] ?? {};
        const unknown = front.filter((h) => reach(sq.hex, h) <= t.range && !mapIndex(content).places.get(h)?.majorCity && !foes.some((u) => u.hex === h && known[u.id]?.turn === state.clock.turn));
        if (unknown[0]) keep({ squadronId: sq.id, type, planes: Math.min(n, 4), kind: "recon", target: unknown[0] });
      }
    }
  }
  raids.sort((a, b) => b.planes - a.planes);
  for (const sq of squadrons) {
    for (const [type, n] of canSend(content, state, sq)) {
      const t = aircraft(content, type);
      if (!t.fighter || !t.cap) continue;
      // Fighters off the map stay home to meet raids there (Malta).
      if (!isMapHex(sq.hex) && !state.air.facilities.some((f) => f.hex === sq.hex && f.room !== undefined)) continue;
      const escort = Math.ceil(n / 2);
      const raid = raids.find((r) => reach(sq.hex, r.target) <= t.range);
      let left = n;
      if (raid && keep({ squadronId: sq.id, type, planes: escort, kind: "cap", target: raid.target })) left -= escort;
      if (left <= 0) continue;
      // Night fighters that scramble only at night wait for the night raiders (41.46).
      if (t.scramble && keep({ squadronId: sq.id, type, planes: left, kind: "scramble", target: sq.hex, ...(t.scrambleNightOnly ? { night: true } : {}) })) continue;
      const over = front.find((h) => reach(sq.hex, h) <= t.range);
      if (over) keep({ squadronId: sq.id, type, planes: left, kind: "capOffensive", target: over });
    }
  }
  return orders;
}

/** Our troops this short of stores or ammunition get supplies dropped to them. */
const DROP_AMMO_SHARE = 0.25;

/**
 * Air transport and drops (42.3, 42.4): transports first drop ammunition and stores to troops that are going hungry or
 * have almost no ammunition; otherwise they fly fuel and ammunition from their base to the friendly air facility
 * nearest the enemy, where it is wanted more. What they carry must be at the base.
 */
function planTransports(content: GameContent, state: GameState, side: Side) {
  const enemy = otherSide(side);
  const foes = Object.values(state.units).filter((u) => u.side === enemy && !u.raider).map((u) => u.hex);
  const near = (h: HexId) => foes.reduce((n, f) => Math.min(n, hexDistance(h, f)), Infinity);
  const tons = content.rules.logistics?.tons;
  const short = [
    ...new Set(
      Object.values(state.units)
        .filter((u) => u.side === side && u.log && (u.log.hungryTurns > 0 || u.log.ammo < DROP_AMMO_SHARE * u.elements.length))
        .map((u) => u.hex),
    ),
  ].sort((a, b) => near(a) - near(b) || a.localeCompare(b));
  const fields = [...new Set((state.air?.facilities ?? []).filter((f) => f.level > 0 && (f.side === side || state.control[f.hex] === side)).map((f) => f.hex))].sort(
    (a, b) => near(a) - near(b) || a.localeCompare(b),
  );
  return (squadronId: string, type: string, planes: number, perPlane: number): Order[] => {
    if (!tons || !state.logistics) return [];
    const sq = state.air!.squadrons.find((s) => s.id === squadronId)!;
    const t = aircraft(content, type);
    const inReach = (h: HexId) => isMapHex(sq.hex) && (airDistance(content, sq.hex, h) ?? Infinity) <= t.range && h !== sq.hex;
    const load = (kinds: readonly (keyof Supplies)[]): Supplies | null => {
      const cargo: { -readonly [K in keyof Supplies]: number } = { ammo: 0, fuel: 0, stores: 0, water: 0 };
      let room = planes * perPlane;
      for (const k of kinds) {
        const share = room / kinds.length;
        const have = availableAt(content, state, side, sq.hex, k);
        const n = Math.floor(Math.min(have, share / tons[k]) * 10) / 10;
        if (n > 0) cargo[k] = n;
      }
      room -= KINDS.reduce((x, k) => x + cargo[k] * tons[k], 0);
      return KINDS.some((k) => cargo[k] > 0) ? cargo : null;
    };
    const out: Order[] = [];
    const drop = load(["ammo", "stores"]);
    if (drop) for (const h of short.filter(inReach)) out.push({ squadronId, type, planes, kind: "drop", target: h, cargo: drop });
    const carry = load(["fuel", "ammo"]);
    if (carry) for (const h of fields.filter((f) => inReach(f) && near(f) < near(sq.hex))) out.push({ squadronId, type, planes, kind: "transport", target: h, cargo: carry });
    return out;
  };
}

/**
 * Strategic Air for the Commonwealth: planes able to scout go to the convoy
 * lanes nearest the front, and bombers in reach follow them there; the rest
 * of the bombers stay for land support.
 */
export function planStrategicAir(content: GameContent, state: GameState, side: Side, squadrons: readonly string[], lanes: readonly number[]): StrategicMission[] {
  const out: StrategicMission[] = [];
  const air = state.air;
  if (!air) return out;
  if (side === "axis") {
    // Cover for the convoys sailing this Game-Turn: each squadron's ready fighters over the busiest lane in reach.
    const plan = state.logistics?.navalPlans?.find((n) => n.turn === state.clock.turn);
    const tons = (l: number) => {
      const c = plan?.lanes?.find((x) => x.lane === l)?.cargo;
      return c ? c.ammo + c.fuel + c.stores + c.water : 0;
    };
    const busy = [...lanes].filter((l) => tons(l) > 0).sort((a, b) => tons(b) - tons(a) || a - b);
    for (const id of squadrons) {
      const sq = air.squadrons.find((s) => s.id === id)!;
      let room = readyCapacity(content, sq.nation, state.clock.turn);
      for (const p of sq.planes) {
        const t = aircraft(content, p.type);
        const lane = busy.find((l) => laneDistance(content, sq.hex, l) <= t.range);
        const n = Math.min(p.ready, room);
        if (!t.fighter || !t.cap || lane === undefined || n <= 0) continue;
        out.push({ squadronId: id, type: p.type, planes: n, lane, role: "cap" });
        room -= n;
      }
    }
    return strategicError(content, state, side, out) === null ? out : [];
  }
  return planConvoyHunt(content, state, side, squadrons, lanes);
}

/**
 * The Commonwealth hunts the Axis convoys (42.53, 41.66) without knowing which lanes they sail: every lane in reach is
 * searched, with as many planes as the search table rewards, first the lanes where the most bombs can follow to the
 * biggest ports, since a convoy found where no bomber can follow sails on unharmed; the long-ranged
 * bombers are shared out by how likely each lane is to be found and how much its port can take, less what is already
 * sent there, since bombers fly only once a convoy is found and more bomb points than the table's top column add nothing.
 */
function planConvoyHunt(content: GameContent, state: GameState, side: Side, squadrons: readonly string[], lanes: readonly number[]): StrategicMission[] {
  const air = state.air!;
  const out: StrategicMission[] = [];
  const cs = content.rules.air?.convoyStrike;
  const search = cs?.recon ?? [];
  const most = Math.max(1, search.length);
  const ports = content.scenario.logistics?.ports ?? [];
  const biggest = Math.max(1, ...ports.map((p) => p.tons ?? 0));
  const setup = content.scenario.logistics?.lanes ?? [];
  // A port off the map is the enemy's base: as big as the biggest on it.
  const size = (l: number) => {
    const port = setup.find((x) => x.id === l)?.port;
    const p = ports.find((x) => x.hex === port);
    return p ? p.tons ?? 0 : biggest;
  };
  const order = [...lanes].sort((a, b) => size(b) - size(a) || a - b);
  // Only the longer-ranged bombers go to sea; the rest support the troops.
  const strikes = (p: { readonly type: string; readonly ready: number }) => {
    const t = aircraft(content, p.type);
    return canStrikeConvoy(t) && p.ready > 0 && t.range >= 120;
  };
  const top = Math.max(1, ...(cs?.bombing.columns ?? [1]));
  const load = (t: ReturnType<typeof aircraft>) => Math.max(t.bomb, t.torpedo ?? 0);
  // What could follow to a lane: the bomb points in reach of it, from squadrons that do not scout themselves.
  const follow = new Map<number, number>();
  for (const l of lanes) {
    let n = 0;
    for (const sq of air.squadrons) {
      if (!squadrons.includes(sq.id) || sq.planes.some((p) => p.ready > 0 && aircraft(content, p.type).recon)) continue;
      for (const p of sq.planes) if (strikes(p) && laneDistance(content, sq.hex, l) <= aircraft(content, p.type).range) n += p.ready * load(aircraft(content, p.type));
    }
    follow.set(l, Math.min(n, top) * size(l));
  }
  const barren = (l: number) => Number(follow.get(l) === 0);
  const scouts = new Map<number, number>();
  for (const id of squadrons) {
    const sq = air.squadrons.find((s) => s.id === id)!;
    // More than this may not leave at once, however many are ready (35.23).
    let room = readyCapacity(content, sq.nation, state.clock.turn);
    for (const p of sq.planes) {
      const t = aircraft(content, p.type);
      let left = Math.min(p.ready, room);
      if (!t.recon || left <= 0) continue;
      // The lane in reach with the fewest planes searching it, those bombers can reach and then the most promising first.
      for (;;) {
        const lane = order.filter((l) => laneDistance(content, sq.hex, l) <= t.range && (scouts.get(l) ?? 0) < most).sort((a, b) => barren(a) - barren(b) || (scouts.get(a) ?? 0) - (scouts.get(b) ?? 0) || follow.get(b)! - follow.get(a)!)[0];
        if (lane === undefined || left <= 0) break;
        const n = Math.min(left, most - (scouts.get(lane) ?? 0));
        out.push({ squadronId: id, type: p.type, planes: n, lane, role: "recon" });
        scouts.set(lane, (scouts.get(lane) ?? 0) + n);
        left -= n;
        room -= n;
      }
    }
  }
  const found = (l: number) => (search[Math.min(scouts.get(l) ?? 0, most) - 1] ?? 0) / 100;
  const points = new Map<number, number>();
  for (const id of squadrons) {
    const sq = air.squadrons.find((s) => s.id === id)!;
    if (out.some((m) => m.squadronId === id)) continue;
    let room = readyCapacity(content, sq.nation, state.clock.turn);
    for (const p of sq.planes) {
      const t = aircraft(content, p.type);
      const n = Math.min(p.ready, room);
      if (!strikes(p) || n <= 0) continue;
      const worth = (l: number) => found(l) * size(l) * Math.max(0, 1 - (points.get(l) ?? 0) / top);
      const lane = [...scouts.keys()].filter((l) => laneDistance(content, sq.hex, l) <= t.range && worth(l) > 0).sort((a, b) => worth(b) - worth(a) || a - b)[0];
      if (lane === undefined) continue;
      out.push({ squadronId: id, type: p.type, planes: n, lane, role: "bomb" });
      room -= n;
      points.set(lane, (points.get(lane) ?? 0) + n * load(t));
    }
  }
  const plain = strategicError(content, state, side, out) === null ? [...out] : [];
  // A few fighters go along to keep the convoy's flak busy over each lane that is bombed (40.74); the rest stay over the troops.
  const per = content.rules.air?.flak.suppressPer ?? 3;
  const bombed = [...new Set(out.filter((m) => m.role === "bomb").map((m) => m.lane))];
  const escorted = new Map<number, number>();
  for (const id of squadrons) {
    const sq = air.squadrons.find((s) => s.id === id)!;
    if (out.some((m) => m.squadronId === id)) continue;
    let room = readyCapacity(content, sq.nation, state.clock.turn);
    for (const p of sq.planes) {
      const t = aircraft(content, p.type);
      if (!silencesConvoy(t) || p.ready <= 0 || room <= 0) continue;
      const lane = bombed.find((l) => laneDistance(content, sq.hex, l) <= t.range && (escorted.get(l) ?? 0) < SUPPRESS_POINTS * per);
      if (lane === undefined) continue;
      const n = Math.min(p.ready, room, SUPPRESS_POINTS * per - (escorted.get(lane) ?? 0));
      out.push({ squadronId: id, type: p.type, planes: n, lane, role: "suppress" });
      escorted.set(lane, (escorted.get(lane) ?? 0) + n);
      room -= n;
    }
  }
  return strategicError(content, state, side, out) === null ? out : plain;
}

/** Flak points of a convoy the fighters going along with the bombers try to keep busy. */
const SUPPRESS_POINTS = 2;

/** Hexes from enemy combat units within which a base is given up. */
const DANGER = 8;

/** Squadrons whose base has enemy combat units close by move to the nearest safer facility they can reach. */
export function planSquadronMoves(content: GameContent, state: GameState, side: Side): { squadronId: string; to: HexId }[] {
  if (!state.air) return [];
  const enemies = Object.values(state.units).filter((u) => u.side !== side && !u.raider && u.elements.some((e) => e.toe > 0)).map((u) => u.hex);
  const near = (h: HexId) => Math.min(Infinity, ...enemies.map((e) => hexDistance(e, h)));
  const out: { squadronId: string; to: HexId }[] = [];
  for (const sq of state.air.squadrons) {
    if (sq.side !== side || near(sq.hex) > DANGER) continue;
    const used = (h: HexId) => state.air!.squadrons.filter((s) => s.hex === h).length + out.filter((o) => o.to === h).length;
    // Well back from the front, so the planes are not moved again soon (each move leaves them unready):
    // a facility with room first, a full one keeps the planes safe though they cannot fly from it (36.14);
    // failing that, the one farthest from the enemy.
    const safe = (f: { hex: HexId }) => near(f.hex) > DANGER * 2;
    const options = state.air.facilities
      .filter((f) => near(f.hex) > near(sq.hex) + 2)
      .sort(
        (a, b) =>
          Number(!safe(a)) - Number(!safe(b)) ||
          Number(used(a.hex) >= a.level) - Number(used(b.hex) >= b.level) ||
          (safe(a) ? hexDistance(sq.hex, a.hex) - hexDistance(sq.hex, b.hex) : near(b.hex) - near(a.hex)) ||
          a.hex.localeCompare(b.hex),
      );
    const to = options.find((f) => moveSquadronError(content, state, side, sq.id, f.hex) === null);
    if (to) out.push({ squadronId: sq.id, to: to.hex });
  }
  // New planes wait at the bases in the rear off the map: with no enemy in their reach there, they fly to the free field
  // nearest the front that is out of danger.
  const rear = new Set((content.scenario.air?.facilities ?? []).filter((f) => f.rear && !isMapHex(f.hex) && f.hex !== content.scenario.air?.malta?.malta && (f.aa !== undefined || side === "commonwealth")).map((f) => f.hex));
  if (out.length === 0) {
    const used = (h: HexId) => state.air!.squadrons.filter((s) => s.hex === h).length;
    for (const sq of state.air.squadrons) {
      const planes = sq.planes.filter((p) => p.ready + p.unready > 0);
      if (sq.side !== side || !rear.has(sq.hex) || planes.length === 0) continue;
      const reach = Math.max(...planes.map((p) => aircraft(content, p.type).range));
      if (enemies.some((e) => (airDistance(content, sq.hex, e) ?? Infinity) <= reach)) continue;
      const field = state.air.facilities
        .filter((f) => isMapHex(f.hex) && f.level > used(f.hex) && near(f.hex) > DANGER && near(f.hex) < Infinity && (state.control[f.hex] === side || state.air!.squadrons.some((s) => s.side === side && s.hex === f.hex)))
        .sort((a, b) => near(a.hex) - near(b.hex) || a.hex.localeCompare(b.hex))
        .find((f) => moveSquadronError(content, state, side, sq.id, f.hex) === null);
      if (field) {
        out.push({ squadronId: sq.id, to: field.hex });
        break;
      }
    }
  }
  if (side === "axis" && out.length === 0) {
    const cover = planConvoyCover(content, state, enemies);
    if (cover) out.push(cover);
  }
  return out;
}

/** The Axis keeps convoy cover off the map once it has at least this many fighter squadrons. */
const COVER_FROM = 3;

/**
 * Fighter cover for the convoys (40.24): once the Axis has a few fighter squadrons and none at a base off the map that
 * the convoy lanes list, the fighter squadron farthest from the front moves to the base nearest the lanes.
 */
function planConvoyCover(content: GameContent, state: GameState, enemies: readonly HexId[]): { squadronId: string; to: HexId } | null {
  const air = state.air!;
  const lanes = content.scenario.logistics?.lanes ?? [];
  const bases = new Map<string, number>();
  for (const l of lanes) for (const [b, d] of Object.entries(l.bases ?? {})) bases.set(b, (bases.get(b) ?? 0) + d);
  if (bases.size === 0) return null;
  const fighters = (sq: (typeof air.squadrons)[number]) => sq.planes.some((p) => p.ready + p.unready > 0 && aircraft(content, p.type).fighter && aircraft(content, p.type).cap);
  const own = air.squadrons.filter((sq) => sq.side === "axis" && fighters(sq));
  if (own.some((sq) => bases.has(sq.hex))) return null;
  const onMap = own.filter((sq) => isMapHex(sq.hex));
  if (onMap.length < COVER_FROM) return null;
  const front = (h: HexId) => Math.min(Infinity, ...enemies.map((e) => hexDistance(e, h)));
  const order = [...onMap].sort((a, b) => front(b.hex) - front(a.hex) || a.id.localeCompare(b.id));
  const targets = [...bases].sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0])).map(([b]) => b);
  for (const sq of order) for (const to of targets) if (moveSquadronError(content, state, "axis", sq.id, to) === null) return { squadronId: sq.id, to };
  return null;
}

/** In the Construction Segment, a squadron at a bombed base rebuilds a level of it, if the supplies are there (24.76). */
export function planAirRepair(content: GameContent, state: GameState, side: Side): Command | null {
  if (!state.air || state.clock.segment > 1 || Object.values(state.units).some((u) => u.side === side && u.movedThisSegment)) return null;
  for (const sq of state.air.squadrons) {
    if (sq.side !== side) continue;
    const f = state.air.facilities.find((x) => x.hex === sq.hex);
    if (!f || f.level >= f.max) continue;
    if (!constructionError(content, state, side, "airRepair", [], sq.id)) return { type: "StartConstruction", side, kind: "airRepair", units: [], squadronId: sq.id };
  }
  return null;
}
