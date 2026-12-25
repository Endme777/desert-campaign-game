---
id: cohesion
term: Cohesion
aliases: [Cohesion Level, Disorganization, Disorganization Points, DP, Reorganization Points, RP]
short: A running score of how fresh or worn out a unit is. Zero is normal; overspending CP or heavy losses push it down, rest and victories push it up. It shifts the unit's Morale in combat.
rules: []
related: [cpa, morale, surrender, closeAssault]
---
Cohesion tracks the state of a unit's organisation. A level of 0 is a unit in
its normal condition. Negative values mean the unit is tired, scattered and
losing its grip; positive values mean it is riding high after success.

**What lowers it (Disorganization Points)**
- Every CP spent beyond the unit's [allowance](cpa) in a Stage lowers
  Cohesion by one.
- A unit (or formation) that loses a large share of its strength in a single
  [Close Assault](closeAssault), roughly a third or more, takes an extra
  drop of three.
- Losses are applied at once, not at the end of the Stage. If an assault
  pushes a unit over its allowance, the lower Cohesion already counts in
  that same assault.

**What raises it (Reorganization Points)**
- *Rest:* a unit that spends no CP at all for a whole Stage recovers five
  points, but rest alone can only bring it back up to 0.
- *Victory:* a unit that takes part in a Close Assault which drives the
  defender completely out of its hex gains three points. This can lift it
  above 0.
- Cohesion can never rise above +10.

**Effects**
- Cohesion modifies [Morale](morale) whenever the unit fights, for better
  or worse.
- At -26 or lower the unit has collapsed: it cannot move, attack or defend,
  and it [surrenders](surrender) if any enemy combat unit comes next to it.
  It still eats, drinks and can be refuelled.

**Several units in one fight.** When more than one unit takes part, the
Cohesion of the largest unit present is used; if several are equally large,
their levels are averaged. Each unit still keeps its own level afterwards.

**Why it exists.** It is the brake on [continual movement](continualMovement).
You *can* keep a division moving and attacking around the clock, but it will
arrive exhausted and fight badly.

*Example (invented):* a tank battalion at -2 Cohesion with an allowance of 25
spends 29 CP in a Stage. It ends at -6. If it then sits still for a full
Stage it climbs back to -1; a second quiet Stage returns it to 0, but not
higher.
