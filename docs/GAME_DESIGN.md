# Poleis – Game Design

> Living document. All numbers are **starting values for balancing** and belong in the code under `src/data/`.

## 1. Overview

| | |
|---|---|
| Genre | Turn-based city-building strategy |
| Setting | Ancient Mediterranean world |
| Platform | Browser, mobile first (touch), desktop as well |
| Mode | Singleplayer against 1–3 AI civilizations |
| Map | Hex tiles, 2D top-down, randomly generated from a seed |
| Game length | 45–90 minutes, about 100–150 turns, can be saved |
| Focus | Economy & building; combat matters, but is secondary |

**Core idea:** You found a city, build goods chains, connect buildings with roads and let your city grow from a settlement into a metropolis. The economy *is* the progression – there is no separate tech tree.

## 2. Flow of a turn

1. **Production** (at the start of the player's turn): Every building that has workers, is connected to a storehouse/city center by road and receives its input goods produces.
2. **Consumption:** Residents eat, units cost upkeep, needs (oil, wine) are deducted.
3. **Growth/taxes:** Population grows or shrinks, drachmas are collected.
4. **Player actions** (any number, as long as goods suffice): build, lay roads, train/move/attack with units, level up the city.
5. **End turn** → the AI civilizations move one after another.

## 3. Terrain

| Terrain | Movement cost | Defense bonus | Buildable | Special |
|---|---|---|---|---|
| Ocean | ships only | – | no | – |
| Coastal water | ships only | – | no | Fishery and harbor border it |
| Plains | 1 | ×1.0 | yes | Open land: farms and every non-raw building |
| Forest | 2 | ×1.5 | only woodcutter | Source of wood (woodcutter on or next to it); cannot be cleared |
| Hills | 2 | ×1.5 | yes | Open land: every non-raw building, plus quarry, vineyard, olive grove (no farms) |
| Mountains | impassable | – | only mine/quarry | Mine on it; quarry on or next to it |

- A road on a tile: movement cost for land units is halved (rounded down, at least 0.5).
- Buildings and roads only inside **your own territory**.

### Map generation
- Default size 30 × 30 tiles, rectangular; the map edge is ocean.
- **Mainland:** about 45 % of all tiles, one connected landmass (starting areas of the civilizations).
- **Islands:** 3–6 smaller islands set apart from the mainland; **more hills and forest** than the mainland (an incentive to settle by ship).
- **Mountains** form short chains (passes, chokepoints). Guarantee: every landmass stays connected for land units – no mountain cuts off an area.
- **Coastal water** = water tiles directly next to land; all other water is ocean.
- Same seed = same map. All numbers for this are in `src/data/mapgen.ts`.

## 4. Goods (12 + currency)

| Good | Type | Source |
|---|---|---|
| Wood | Raw material | Woodcutter |
| Stone | Raw material | Quarry |
| Grain | Raw material (food) | Farm, city center |
| Fish | Raw material (food) | Fishery |
| Olives | Raw material | Olive grove |
| Grapes | Raw material | Vineyard |
| Ore | Raw material | Mine |
| Planks | Processed | Sawmill (wood) |
| Oil | Processed | Oil press (olives) |
| Wine | Processed | Winery (grapes) |
| Bronze | Processed | Smelter (ore + wood) |
| **Drachmas** | Currency | Taxes, later marketplace |

**Food** = fish or grain (both count the same; 1 food feeds 2 residents).

### Goods chains
```
Woodcutter ──Wood──► Sawmill ──Planks──► Construction, ships
Quarry ──Stone──► Construction, walls, wonder
Farm ──Grain──► Residents, upkeep, settlers, horsemen
Fishery ──Fish──► Residents, upkeep
Olive grove ──Olives──► Oil press ──Oil──► Need from Polis
Vineyard ──Grapes──► Winery ──Wine──► Need from Metropolis
Mine ──Ore──┐
Woodcutter ─Wood─┴► Smelter ──Bronze──► Units, wonder
```

## 5. Buildings

| Building | Placement | Cost | Workers | Per turn | From level |
|---|---|---|---|---|---|
| City center | Plains | (start / settler) | – | Storehouse, territory radius 2 (grows with the level: 3 as a Polis, 4 as a Metropolis), +4 housing, +2 grain (no workers) | Start |
| Storehouse | Plains or hills | 4 wood, 2 stone | 0 | additional road connection point | Settlement |
| House | Plains or hills | 3 wood | 0 | +8 housing | Settlement |
| Woodcutter | on forest, or plains/hills next to forest | 2 wood | 1 | +3 wood (one woodcutter feeds a sawmill and leaves +1) | Settlement |
| Quarry | on hills or mountains, or plains next to them | 3 wood | 1 | +2 stone | Settlement |
| Farm | Plains | 3 wood | 3 | +6 grain (feeds as well per worker as a fishery) | Settlement |
| Fishery | Plains or hills at coastal water | 3 wood | 2 | +4 fish | Settlement |
| Sawmill | Plains or hills | 4 wood, 2 stone | 1 | 2 wood → 2 planks | Settlement |
| Olive grove | Plains or hills | 4 planks | 2 | +4 olives | Settlement |
| Oil press | Plains or hills | 4 planks, 3 stone | 2 | 4 olives → 4 oil | Settlement |
| Mine | on mountains | 5 wood, 3 stone | 2 | +2 ore | Settlement |
| Smelter | Plains or hills | 2 planks, 4 stone | 1 | 2 ore + 1 wood → 1 bronze | Settlement |
| Barracks | Plains or hills | 6 planks, 4 stone | 0 | trains land units | Settlement |
| Watchtower (id `borderTower`) | Plains or hills, inside own territory | 2 wood, 4 stone | 0 | claims territory radius 2 around the tower (only unclaimed tiles); sees 3 tiles and **shoots at enemy units within 2 tiles (2 damage per turn)**; the new land belongs to the tower's city; **limit per city: 3 as a Settlement, 6 as a Polis, 9 as a Metropolis**; has 10 health and can be attacked and destroyed (section 7) | Settlement |
| Vineyard | Hills | 4 planks, 2 stone | 2 | +4 grapes | Polis |
| Winery | Plains or hills | 4 planks, 4 stone | 2 | 4 grapes → 4 wine | Polis |
| Harbor | Plains or hills at coastal water | 8 planks, 4 stone | 1 | builds ships; road connection point like a storehouse | Polis |
| Marketplace | Plains or hills | 6 planks, 6 stone | 1 | trade goods ↔ drachmas | Settlement |
| Temple | Plains or hills | 10 stone, 4 oil; **each further temple costs this once more** (2nd: 20 stone, 8 oil; 3rd: 30 stone, 12 oil – temples you own right now count) | 0 | **+15 victory points** (shown in the build menu and the temple panel); later divine favor | Polis |
| World wonder | Plains or hills, 1 per civilization | 80 stone, 60 planks, 30 bronze, 20 wine, 300 drachmas | 6 | built over 10 turns; see victory | Metropolis |

**Placement – the nature rule** (decided after v0.6.4, so land does not get stuck): raw-material buildings need their resource (farm: plains; woodcutter: forest or next to it; quarry: hills/mountains or next to them; mine: mountains; olive grove: plains or hills; vineyard: hills; fishery and harbor: at the coast). **Every other building fits on any open land – plains or hills.** Forest and mountains only take their raw-material building; there is no clearing of forest. Farms stay on plains (fields need flat land). The marketplace is available from the start (Settlement), so drachmas can buy missing goods early.
- **Why a building can't be placed** is shown under its build-menu entry: no suitable terrain in your land, no free spot (a watchtower can claim more land), or **free spots only in cities below the needed level** (e.g. "Free spots only in cities below Polis – a Temple needs Polis land"; the watchtower hint is added only if a city of that level could still build one).

**Production rules**
- A building only produces if it (a) has all its workers, (b) is connected by road to a storehouse/city center of the same civilization and (c) has its input goods in stock.
- "Connected" = there is a chain of road tiles/building tiles between the building and the storehouse (adjacency on the hex grid). Buildings directly next to a storehouse count as connected.
- All goods go into the civilization's shared stock (no carrier simulation in version 1).
- If something is missing, the building shows a status symbol and the info panel shows the reason.
- Building a road: 1 wood per tile (from Polis on, optionally paved road: 1 stone, later). Roads are built from the build menu ("Road") or the "Road from here" row of an empty tile; a building that is not connected offers "Connect with road (N wood)" in its panel (the cheapest road to the network, one tap).

**Detailed rules (decided in M2)**
- **Start:** stock of **20 wood and 10 stone**. The first city center is placed **automatically** on plains on the mainland; its territory (radius 2) is guaranteed to contain forest, hills or mountains and enough plains. The camera starts there.
- **Resource placement (balance pass after M3):** resource buildings may stand on their resource. Woodcutter: on forest, or on plains/hills next to forest. Quarry: on hills or mountains, or on plains next to them. Mine: on mountains only (a city without mountains reaches them with a border tower). Fishery: plains or hills next to coastal water.
- **Watchtower limit:** each city may have at most 3 watchtowers as a Settlement, 6 as a Polis and 9 as a Metropolis (counted on the tiles of that city). A city captured with more keeps them but cannot build new ones until it is below its limit.
- **Territory grows with border towers (watchtowers)** (moved forward from M4): a city claims radius 2; border towers claim radius 2 around themselves. **A city's land also grows when it levels up** (see section 6). Ordinary buildings do not expand territory – expanding stays a deliberate, paid choice.
- **One thing per tile:** a tile holds either one building or one road.
- **Roads** only on walkable land in the player's own territory (plains, forest, hills – not mountains, not water). A road may pass through the player's own buildings at no cost.
- **Demolishing** buildings and roads is allowed, **without refund**. The city center cannot be demolished.
- **Production order:** raw-material buildings (no inputs) produce first, then processing buildings – so freshly cut wood can become planks in the same turn. If goods run short, older buildings go first.
- **One shared workforce:** all residents of a civilization work in any connected building of that civilization, in whichever city it stands (like the shared stock). Workers go only to connected buildings, in this order: food (farm, fishery), then raw materials, then processing, then city buildings; older buildings first within a group, across all cities. A building only gets workers if its **whole crew** can be filled – otherwise it gets none and the workers go on to the next building, so no worker is wasted.
- **Pause:** the player can pause any building; a paused building gets no workers and produces nothing, so its workers go to the next building in line.
- **Steering workers in the 📊 Overview** (decided after v0.6.4, replaces the old "low priority per good" switch): the Overview lists one row per building type you own, grouped Food / Raw materials / Workshops / City – e.g. "Farm ×3 · 2 of 3 on · 4/6 workers · +8 grain" – with **[−] [+]**. − pauses the newest running building of that type (its workers go to the next buildings in line), + wakes the oldest paused one. Pausing a single building in its panel still works. A compact "Goods per turn" summary at the top shows stock and net per good ("runs out in N turns" when negative). The top bar shows the same next-turn forecast as the Overview and updates right after building or pausing; negative food is red. Saves upgrade to version 5 (the old low-priority setting is dropped).

## 6. Population & city levels

- Residents live in the city center and houses (housing) and work in any connected building of the civilization automatically (shared workforce, order: food first, then raw materials, then processing, then city buildings).
- **Consumption:** 1 food per 2 residents per turn (rounded up).
- **Growth:** If food is covered and there is free housing → **+2 residents per turn as a Settlement or Polis, +3 as a Metropolis**; **+1 more** on a Polis or Metropolis whose needs are all met (so +3 / +4). Doubled on 2026-12-25 because the game felt too slow: with +1 the growth rate, not food or housing, held cities back in the first 25 turns. Numbers: `growthPerTurn` in `src/data/population.ts`.
- **Starvation:** If food is missing → −1 resident per turn.
- **Taxes:** 1 drachma per 3 residents (lowered after the v0.6.7 playtests, money piled up); +50 % if all needs of the current level are covered.

| Level | Needs per turn | Level-up requires | Unlocks |
|---|---|---|---|
| Settlement | Food (never oil or wine) | – (start) | Basic buildings, scout, settler, spearman, archer |
| Polis | Food + 1 oil per 10 residents | 20 residents, oil production per turn covers the need (see below), 20 planks, 20 stone, 30 drachmas | Vineyard, winery, harbor, temple, hoplite, transport ship (the marketplace is open from the Settlement on) |
| Metropolis | as Polis + 1 wine per 10 residents | 50 residents, wine production per turn covers the need (see below), 40 planks, 40 stone, 10 bronze, 80 drachmas | World wonder, horseman, trireme |

Every city of a civilization has its own level; the stock is shared.

**Land grows with the level** (decided after the v0.6.9 playtests, where all land was used up by turn 8–25): advancing to Polis claims the unclaimed tiles within **radius 3** of the city center, advancing to Metropolis within **radius 4** (first claim wins; tiles of other cities or civilizations stay theirs). The new tiles belong to that city. The city panel shows the gain next to the level-up requirements ("Polis: land grows to radius 3 (+12 tiles)"). Old saves: cities that already are a Polis or Metropolis get their land when the save is loaded. Numbers: `territoryRadius` in `src/data/cityLevels.ts`.

**City names:** every city gets a Greek name from a fixed list (Argos, Delphi, Thebes, ...), chosen by the order in which cities are created in the game (no randomness). When the list runs out, names repeat with a number ("Argos II"). The name shows in the city panel, turn summary and news.

**Detailed rules (decided in M3)**
- **Start:** a new city has **4 residents** (its city center is full). Residents live in the city center and the houses in that city's territory (housing, growth and level stay per city), but work in any connected building of the civilization.
- **The city center feeds a little by itself:** it produces **2 grain per turn** without workers, which feeds its first 4 residents. A city never gets stuck – a fishery or a farm can always be staffed again.
- **Eating:** fish is eaten first, then grain (grain is kept back for settlers and horsemen). If food runs short, residents eat what is there and the city loses 1 resident; a city never drops below 1 resident.
- **Growth** needs only food and free housing; missing oil or wine never stops or reverses growth, it only removes the +1 growth bonus and the +50 % taxes.
- **Oil and wine are used only from the level that needs them:** a city uses 1 oil per 10 residents (rounded up) only once it **is** a Polis, and oil and wine once it is a Metropolis. A Settlement never touches oil. There is no supply streak.
- **Advancing needs enough production:** besides the residents and the one-time cost, the player's buildings must make enough of the next level's supply good (oil for Polis, wine for Metropolis) per turn. `made` = what all the player's buildings produce of it per turn (marketplace purchases and stock do not count); `needed` = what all OTHER own cities already need of it at their current level + what this city will need at the next level (1 per 10 residents, rounded up). The advance is possible when `made >= needed`. The city panel shows it as "Oil: makes 2 per turn, needs 3 per turn" and says that the stock does not count.
- **Needs met** (fed, and every need of the current level covered): +50 % taxes and +1 growth per turn (Polis and Metropolis only). Needs not met: only these bonuses are lost.
- **Advancing is the player's decision:** the city panel shows the requirements; the "Advance" button pays the goods and raises the level. A city never drops back a level – a Polis without oil only loses the +50 % tax bonus.
- **Taxes:** rounded down (e.g. 20 residents → 6 drachmas; with the bonus 6 × 1.5 = 9).
- **Marketplace:** sell 2 of any good for 1 drachma, or buy 1 good for 3 drachmas; each good also has "×5" buttons that trade 5 lots at once (`bulkLots` in `src/data/economy.ts`). Trading works only while the player has a connected, staffed marketplace. **Balance pass after the v0.6.15 playtests:** the list always shows grain and fish and every good that shrinks per turn, even with 0 in stock (a starving player must be able to buy food); "Show all goods" shows the rest. The food warning adds "or buy grain at the market" while a marketplace works.
- **In M3** the Polis level unlocks vineyard, winery and temple (the marketplace moved to the Settlement level after v0.6.4). Harbor (M6), units (M4) and the world wonder (M5, with the victory rules) follow later.

## 7. Units

| Unit | Attack | Defense | HP | Movement | Range | Cost | From |
|---|---|---|---|---|---|---|---|
| Scout | 1 | 1 | 5 | 3 | 1 | 2 planks, 5 drachmas | Settlement |
| Settler | 0 | 1 | 5 | 1 | – | 4 grain, 4 planks, 2 residents | Settlement |
| Spearman | 2 | 2 | 10 | 2 | 1 | 2 planks, 1 bronze | Settlement |
| Archer | 2 | 1 | 8 | 2 | 2 | 3 planks, 1 bronze | Settlement |
| Hoplite | 2 | 3 | 12 | 2 | 1 | 1 planks, 3 bronze | Polis |
| Horseman | 3 | 1 | 10 | 3 | 1 | 2 bronze, 4 grain | Metropolis |
| Transport ship | 0 | 1 | 8 | 3 | – | 6 planks | Polis (harbor) |
| Trireme | 3 | 2 | 12 | 3 | 1 | 8 planks, 2 bronze | Metropolis (harbor) |

- Training: land units in the barracks, ships in the harbor, **settlers in the city center**. The unit appears on the next turn and **can act from the turn after that** (it defends itself right away).
- **Upkeep:** every unit costs **1 food and 1 drachma (soldiers' pay)** per turn. If either is short, every unit loses 2 HP (once, even if both are short).
- Per turn: move and/or attack (an attack ends the unit's turn).
- Healing: +2 HP per turn without acting, +4 inside your own territory.
- **Settlers** found a new city on a free plains tile (at least 4 tiles from other city centers).

### Combat formula (starting value, modeled on Polytopia)
```
attackPower   = Attack_A    × (HP_A / maxHP_A)
defensePower  = Defense_D   × (HP_D / maxHP_D) × terrainBonus × (wall ? 1.5 : 1)
total         = attackPower + defensePower
damage        = round(attackPower / total × Attack_A × 4.5)
counterattack = round(defensePower / total × Defense_D × 4.5)   // only if D survives and A is within D's range
```

### City and tower fire
At the start of its owner's turn, **every city center and every watchtower shoots once** at an enemy unit within **2 tiles**. Fixed damage, no counterattack: city center 3 (Settlement), 4 (Polis), 5 (Metropolis); watchtower 2 (numbers in `src/data/military.ts`).
- **Peace time:** no city or tower fire before turn 15 (`defenseFromTurn`, the same turn as the AI peace time in section 9). The passive test-mode enemy fires from turn 1, at the start of the human's turn and before the capture, so its fire can be tried in the sandbox.
- Order: city centers first, then watchtowers, each by building id. Dead units are removed right after the shot, so the next shooter picks a new target.
- Target: the lowest HP, then the nearest, then the lowest unit id. **A city and its own watchtowers never shoot at the unit that is capturing that city** (they would hit their own center); watchtowers of another city in range still do. Passengers are never targets (their ship is, and a sunk ship takes them along). Ships near the coast can be hit.
- **Damage never cancels a capture**, neither shots nor attacks; only killing the capturing unit does. The rest of the army around the city is still under fire.
- The sequence at the start of a turn: capture, elimination, **city and tower fire**, healing/new units, move orders, production. A city captured this turn already shoots for its new owner.
- Shooting needs no extra vision (city and tower vision is 3, range 2). The turn summary reports shots on your units (naming what fired: "Corinth's watchtower shot at your scout (−2 HP)") and your shots at enemies.

### Attacking watchtowers
Enemy **watchtowers can be attacked and destroyed** like a unit (numbers in `src/data/military.ts`):
- A watchtower has **10 health** and **defense 2** (plus the terrain bonus, hills ×1.5). The combat formula above applies, but there is **no counterattack** (the tower already shoots each turn).
- It is attacked from another tile within the unit's range, like a unit (a unit standing on the tower's tile has to step off first). Tapping your own unit that stands on an enemy tower selects the unit; it never attacks.
- At 0 health the tower collapses. **The land it claimed stays** with its city, and the buildings on it keep working. The owner may build a new tower (the slot is free again).
- A damaged tower **repairs 2 health** at the start of its owner's turn, up to full.
- Only watchtowers can be attacked this way; city centers are taken by capturing.

### Capturing cities
An enemy land unit that stands on a city center until its owner's next turn takes over the city, including the buildings in its territory. The defender has **one turn to kill it**; wounding it is not enough.

These siege rules (decided after a check of 400 simulated sieges, where a city that kept training defenders almost never fell) aim at this balance: a well-defended city falls to about twice as many attackers as defenders, plus a few more for its watchtowers.

### Detailed rules (decided in M4)
- **Movement:** a unit's movement points are spent on the cost of each tile it enters (plains 1, forest/hills 2; mountains and water are impassable for land units; a road on the entered tile halves the cost, minimum 0.5). **A unit that has not moved yet this turn may always step onto one neighboring tile**, whatever it costs.
- **One unit per tile.** Your own units may walk through each other (land units through land units, ships through ships) if the movement lasts until a free tile in the same turn; two units never stop on the same tile. Every tile passed costs as usual, and the "may always take one step" rule never pays for such a crossing. Enemy units block. A unit can stand on buildings and roads – **except on enemy watchtowers**, which block movement (you attack them from a neighbouring tile). Enemy city centers stay walkable (that is how you capture).
- **Single steps only into explored land:** a unit can only step onto tiles its civilization has already explored (so the fog reveals nothing). If an unseen enemy unit stands in the way, the move is blocked ("An unseen unit blocks the way.").
- **Move orders into the fog** (decided after v0.6.4): a unit can be sent to an unexplored tile with one tap. Its route is planned as if every unknown tile were open land (ships: open water) – the real terrain of unknown tiles is never used. Units see 2 tiles, so each next step is already explored when it is taken. After every step the unit re-plans with what its civilization now knows and goes around a revealed obstacle; if no way is known (or the target turns out to be mountain/water), it stops ("… stopped: the way is blocked"). A new enemy in sight still stops it. The turn estimate through unknown land is shown as "about N turns".
- **Fire zones** (decided after the v0.6.9 playtests, where scouts and settlers walked into enemy fire and died): the range of every known enemy city center and watchtower (2 tiles, on tiles you have explored) is your **fire zone**. With a unit selected it is shown as a red area. Move orders go **around** it when they can (each zone tile counts as `militaryConfig.fireZoneStepCost` extra). An order you give **knowingly** – its destination or one of its turn stops lies in a zone you can already see – is never refused and walks on even when the unit is hit. An order that meets fire it did not know about stops: before a turn would end inside a newly known zone ("Settler stopped: enemy fire ahead"), or when the unit is shot ("Scout stopped: under enemy fire"). No fire zones in peace time (they appear from turn 14, one turn before the fire starts; the passive test-mode enemy has its zone from turn 1).
- **Groups spread out:** if the destination of a move order is taken by one of your own units, the unit goes to the nearest free tile next to it (up to 3 tiles away) instead of stopping with "the way is blocked".
- **Training:** land units are trained in a barracks, **settlers in the city center** (city panel: "Train settler"; no barracks needed to expand); the cost is paid when ordering, the unit appears at the start of the next turn on a free walkable tile next to the training building (first one inside the owner's territory, in a fixed order; only when no neighbour is free, on the building's own tile). One order per training building per turn. A settler order queued at a barracks in an old save still finishes.
- **Settlers** take 2 residents from the city whose center trains them (that city needs at least 3). A settler founds a city on a free plains tile at least 4 tiles from every city center; the settler is used up, the new city starts with **2 residents** and claims the unclaimed land in radius 2.
- **Upkeep:** units eat after the residents and are paid in drachmas (1 food + 1 drachma each; passengers aboard ships count, units still in training do not). If the food or the pay does not last for all units, every unit loses 2 HP once. A unit at 0 HP is gone. The turn summary says when soldiers were hungry or not paid; the economy overview lists the pay as drachma consumption.
- **Combat:** move and/or attack per turn; an attack ends the unit's turn. Defender bonuses multiply: forest/hills ×1.5, **a unit defending on a city center counts as walled (×1.5)**. After a win the attacker stays where it is.
- **Capturing:** a land unit (**never a settler or a scout**) that stands on an enemy city center and is still there at the start of its owner's next turn takes the city with the buildings and territory of that city. Being attacked or shot does not stop it as long as it survives; stepping off the center does.
- **New units wait a turn:** a unit appears at the start of its owner's turn without moves and without an attack and is ready on the owner's next turn. This holds for all units (settlers, scouts and ships, too). So a defender trained while the enemy already stands on the city center comes too late.
- **Capture messages:** stepping onto an enemy city center says that the capture has begun and that the unit must survive there until the next turn; the unit panel repeats it. The owner of the city sees a notice at the start of their turn that names the city, the enemy unit and how many of their units can reach it this turn, with a button that goes there.
- **Test mode** (`&sandbox`): a passive enemy civilization (one city, two spearmen) is placed nearby so combat and capturing can be tried before the AI arrives (M5). It takes no actions.

### Detailed rules (decided after M4: move orders)
- **Move orders:** a selected unit can be sent to any explored land tile it cannot reach this turn, as long as a land path over explored tiles leads there. **Tapping** the tile or **dragging** the unit onto it gives the order right away (no confirmation); the path with its turn numbers is drawn on the map and the order can be stopped with "Stop".
- **Walking:** the unit walks right away as far as its movement allows this turn. At the start of each of its owner's turns (after healing and new units, before production) it walks on along the cheapest path with its full movement – same rules as a normal move (explored tiles only, terrain costs, roads, the 1-tile rule, one unit per tile). The path is planned again every turn; enemy units the owner can see block it, unseen ones do not (the fog reveals nothing). Own units on the way are walked through (of two equally cheap ways the one over free tiles is taken): if the movement left does not reach the free tile behind them, the unit stops before them and crosses next turn. Where more of them stand in a row than a full turn's movement can pass, the route goes around them (or there is no way). If a new enemy comes into sight during such a crossing, the unit still reaches the free tile and stops there.
- **The order ends** when the unit arrives, when no path is left (the way is blocked), when an enemy unit it had not seen during this order comes into its sight (enemies already visible when the order was given do not stop it), when it is attacked, or when the player moves, attacks or founds a city with it by hand, gives it a new order or taps "Stop".
- A unit on its way moves every turn, so it does not heal.
- **Display:** every own unit with an order shows a faint line to a small flag at its destination; the selected unit's path shows a turn number (1, 2, 3 …) where it will stop at the end of each coming turn. The turn summary says when a unit arrived or stopped (and why).
- The **"Units" button** skips units with an order (they are busy); tapping such a unit still selects it.

### Armies (group orders)
- **One order for several units:** several of your land units (not aboard a ship) can get one move order and march **together**. Units with no way to the target are left out and keep their old order; if none can go, you get an error. A unit already on the target counts as arrived.
- **Pace:** each turn every unit of the army walks only as far as the slowest one that is still marching could. The first step of a turn is always allowed. To get past your own units, a unit may use its full movement.
- **Stop together:** if one unit sees a new enemy, is shot, or would end its turn in newly discovered enemy fire, the whole army stops (one message). If an enemy attacks one of them, the whole army stops too. **Exception for an attack:** an army sent at an enemy unit or watchtower you can see at that moment does not stop for further enemies, as long as that target is still in view with an enemy on it the unit that notices them is at most `armyAttackRadius` (3) tiles from it, and at least one unit that can attack is still marching (a settler left behind stops); the new enemies are only reported (under the order's message, or as one line in the turn summary). "The way is blocked" and arriving only concern that one unit.
- **Leaving:** if you move, attack, give a new order to or tap "Stop" on one unit, only that unit leaves. The whole army can also be stopped at once.
- **Arriving:** a unit that stands on the best spot it can get is done and its order ends. The army is reported once ("Your army has arrived"), when its last unit is done; blocked units are still reported (if the last unit of an army is blocked and others arrived, both messages appear). Right after an order, units without a way on are counted as blocked.
- **Stuck:** if the units only get in each other's way (nobody can take a step for a turn, or all of them repeat the same positions for the third time, pacing back and forth), the march ends where they stand.
- **Walking order:** the unit nearest to its destination walks first, so the front makes room. A unit whose way is held by a companion takes a short way around (at most `armyDetour` tiles longer, and never a step backwards from the target), or walks through the companion if that gets it nearer to the target this turn, or waits.
- **Around an enemy:** if the target holds an enemy unit you can see or an enemy watchtower, the army takes the nearest free tiles around it (the same when companions already hold the target). Against something to fight (enemy unit, watchtower or city center), ranged units take their spot at their attack range or farther (archers 2 tiles away), nearer only if there is no such tile, and leave an empty city center to melee units. On an empty enemy city center one unit steps on it and starts capturing, the others stand around it (scouts and settlers leave the center to units that can capture).
- **Out of reach:** if a unit cannot get up to a taken target even with all your own units out of its way (water, mountains), it is left out; if no unit can, the order fails ("There is no path to this tile.") and nothing changes.
- **Close up, do not wander:** a unit only takes a spot that is at most `armyFlankDetour` (1) tiles farther than its shortest way up to the target (counted as if the own units around the target were not there, so long ways around water or mountains do not count). Front and flanks are filled; instead of walking around to the far side a unit closes up behind the others, or stays where it is.
- **Fire:** if the target lies in a known fire zone, or any unit's route ends a turn in one, the whole army goes knowingly. An army does not stop for fire that was already known when the order was given (neither before it nor when a unit is shot by it and survives; a deadly shot still stops it, see below): a unit whose turn would end there stops short or waits for its full movement, and goes through only if it cannot get past in one turn. It also does not walk into fire just to get around a companion.
- **A shot that kills** a unit of the army stops the others too, even from a tower or city that was already known, unless the army went into the fire knowingly (see "Fire").
- **"Army" button:** picks the tapped unit plus a cluster of your soldiers (not scouts or settlers): each within `armyPickRadius` (2) tiles of a picked one, none farther than `armyMaxSpread` (5) tiles from the tapped unit. Units that are capturing, on guard or standing on your own city center stay. A unit of a marching army picks that army plus the soldiers without any order in the same cluster. Any own land unit can be added by hand.
- **Guard:** an own unit (not aboard a ship) can be told to stay put; the "Units" button then skips it. It costs no movement, gives no combat bonus and the unit keeps healing. The guard ends when the unit moves, attacks, gets an order, founds a city or boards, when it is attacked or shot, or at the start of your turn when an enemy it had not seen comes into its sight (the turn summary names these). A settler on guard does not count as idle.

### Detailed rules (decided in M6: seafaring)
- **Harbor = connection point:** a harbor works like a storehouse for road connections (buildings next to it or linked to it by road count as connected). There are no sea routes to draw – goods already go into one shared stock and an island city's center connects its own buildings.
- **Transport ship:** a land unit steps from the coast onto an adjacent own transport ship; a transport carries **up to 2 units**; they step off onto an adjacent land tile. If the ship sinks, the units on board are lost. This is how settlers reach the islands.
- **Trireme:** attacks ships and land units on tiles next to the water; land units with a ranged attack (archers, range 2) can shoot at ships near the coast. Ships never capture cities.
- **AI and ships:** in M6 the AI civilizations do not build harbors or ships – they stay on the mainland. Seafaring AI comes later.
- **Boarding and landing end the move:** a land unit that steps onto a transport, or off it onto an adjacent land tile, has no movement left that turn. The ship itself can still sail in the same turn (passengers travel along).
- **No attacks from on board:** passengers cannot attack; they land first and fight from the next turn on. Only the trireme fights at sea.
- **Where ships go:** both ships sail on coastal water and ocean (land units never enter water on their own). A ship trained in the harbor appears next turn on a free water tile next to the harbor; if none is free, it waits.
- **Ships and cities:** ships never capture cities and never enter land.

## 8. Territory & vision

- City center: territory radius 2 as a Settlement, 3 as a Polis, 4 as a Metropolis (section 6). Border tower: radius 2 around the tower (must border your own territory).
- Tiles belong to the civilization that claimed them first.
- **Fog of war:** unexplored tiles black; explored but currently not visible tiles darkened. Vision range: units 2, city center/border tower 3. **Your own land is always in sight** (a Metropolis' land reaches radius 4, beyond its vision).
- **Watchtowers (border towers) also shoot:** like the city center, each watchtower fires once per turn at an enemy unit within 2 tiles for 2 damage (see section 7, city and tower fire). Enemy units can destroy watchtowers (section 7, attacking watchtowers); the land stays.

## 9. AI civilizations

| Civilization | Personality | Focus |
|---|---|---|
| Athens | Merchant | Economy, harbor/market early, little military |
| Sparta | Warrior | Barracks early, hoplites, attacks neighbors |
| Corinth | Builder | Fast growth, wonder race |

- **Peace time:** no AI attacks anyone before turn 15, and no city or watchtower fires before then either (section 7). An AI civilization does defend itself against a unit that is capturing one of its cities, also in peace time.
- **Defending cities:** when one of its cities is being captured, every combat unit of the AI that can reach the capturing unit attacks it, walking there first if needed (only an attack that would kill the attacker without killing the capturer is left out). While enemy soldiers are near a city, one of its defenders moves onto the empty city center and stays there.
- **Room to grow (after the v0.6.9 playtests, where the AIs froze once their land was full):** the AI may build as many watchtowers as the player (3 / 6 / 9 per city) and builds one before a city's last free plains/hills are used up. When every one of its cities is cramped, it may found up to 2 cities more than its personality allows (from turn 40 on). It only picks city sites with room for houses (at least 5 free plains/hills around them) and walks its settlers only along routes that never end a turn in range of a known enemy city or watchtower. A rich AI (300+ drachmas, with a marketplace) buys grain when its food falls a little short. Numbers in `src/data/ai.ts`.
- **Saving for the next level** (with the doubled growth, 2026-12-25): an AI holds goods back for an advance only when nothing but goods is missing. While its oil or wine production is still too small it keeps training units and settlers – otherwise fast-growing cities saved for many turns and the armies nearly vanished. The AI also wants bronze more than before, so Sparta's army is about as big as with the old growth; Athens' is a little and Corinth's clearly smaller.
- The player chooses their own civilization (name/color free), the AI takes the rest.
- AI approach: **utility-based** – every possible action gets a score based on current needs (e.g. food scarce → farm scores high), weighted by the personality. The AI only uses regular player actions and only sees what its vision allows.
- Difficulty levels later (e.g. production bonus for the AI).

## 10. Victory conditions

Individually selectable at game start:
1. **Points** after a turn limit (default: 120 turns).
2. **World wonder:** whoever completes it first wins immediately.
3. **Conquest:** all enemy city centers captured.

| Points | Value |
|---|---|
| per resident | 1 |
| per building | 2 |
| per territory tile | 1 |
| per city at level Polis / Metropolis | 20 / 50 |
| Temple | 15 (each further temple costs more, section 5) |
| World wonder | 150 |

### Detailed rules (decided in M5)
- **AI turns:** after "End turn" every AI civilization takes its turn, one after another, **instantly** (no animation – animations follow in M7). Then the player's next turn starts. The turn summary lists what the player could see (e.g. "Sparta attacked your scout", a city lost or captured, a civilization out of the game).
- **Peace time:** no AI civilization attacks anyone before **turn 15**. After that its personality decides: Sparta attacks often, Athens rarely, Corinth only when it is clearly stronger.
- **World wonder:** the whole cost is paid when it is placed. Every turn it has its 6 workers and a road connection, its progress goes up by 1 (shown as "2 of 10"); without workers or connection it pauses. At 10 of 10 it is complete: with the wonder victory switched on, the first civilization to complete it wins at once; otherwise it is worth its points. A world wonder can never be demolished (finished or not). An AI civilization places its wonder only **from turn 76** on, so the earliest AI wonder is complete at turn 86 (like the peace time, this is AI behavior; the player may build it whenever they can). From 20 turns before that an AI with a Metropolis stops selling the goods the wonder costs, and if the land is full it tears down one house of its Metropolis to make room (only when all goods are ready).
- **Out of the game:** a civilization that loses its last city is out; its remaining units disappear. If this happens to the player, the defeat screen appears. **Conquest** = all other civilizations are out.
- **Start menu:** the number of players (1–4, default 1; see "Hot-seat multiplayer" below), then the civilization name (free text) and one of 4 colors (Tyrian purple by default) of each, the number of AI civilizations (1–3 with one player, 0 to 4 minus the players with several), the map size (small 24 × 24, normal 30 × 30, large 40 × 40), the seed (random unless typed in) and the victory types (three checkboxes, all on by default; turn limit 120). The AIs are Athens, Sparta and Corinth; with fewer than 3, the seed picks which.
- **Saving:** the game saves itself every turn ("Continue" in the start menu). In addition the player can save to **3 slots** and load them again.
- **Scores:** a "Scores" sheet lists every civilization with its points and its wonder progress – also civilizations the player has not met yet.

### Hot-seat multiplayer (decided after M7 part 2)
Hot-seat means several people play on one device and take turns.
- **Players:** 1 to 4 humans, each with a name and a color. AI civilizations may join, but humans and AIs together are at most **4** civilizations (the map has 4 fair starts). Every civilization has its own color; if two humans pick the same one, the later one gets the lowest free color.
- **Turn order:** the humans first (in the order of the setup), then the AIs. When the last human ends the turn, the AIs play instantly and the first human is up again; then the turn counter goes up. Every human has their **own fog of war** (their own explored map).
- **News:** each human sees what happened since **their own** last turn (what rivals did, a city lost). With one human this is exactly as before. Events are only forgotten once every human still in the game has seen them.
- **A human is out** when they lose their last city: their turns are skipped and the game goes on for the others. The game ends in defeat for everybody (no winner) only when **no human is left**. Conquest (the last civilization standing wins) and the points victory work as before.
- **Start menu:** a "Players" control (1–4) sits above the name and color fields. With **one player** the menu is exactly as for a single game. With **2–4** every human gets one compact row: "Player N", a name field (empty = "Player N") and the four colors. Colors stay unique: picking one another player has **swaps** the two colors. New players get the lowest free color; the map card follows Player 1's color. Rival civilizations: 1–3 with one human, with several 0 to (4 minus the humans); changing the number of players cuts the choice down to what fits and keeps it otherwise.
- **Turn summary:** the short message at the start of a turn shows only real news (no growth or taxes, the top bar shows those); a quiet turn shows none. Equal things share one line (new units, move orders, hungry cities, cities ready to advance, all attacks of one rival, your defense's successes – counted per enemy, not per shot, two rivals fighting). Bad news comes first and is marked red, then your good news, then news about rivals. At most 6 lines, then "+ 3 more". It sits below the top bar, stays 3 s plus 1 s per extra line (at most 8 s) and closes on a tap (numbers in `src/data/game.ts`).
- **Handover screen:** between two humans' turns a fully opaque night-blue screen hides the whole game (map, bars, sheets, messages), so the next person does not see the previous person's view. It shows a seal in the player's color around the temple mark, "{name}'s turn", "Turn {n} of {limit}" (or "Turn {n}" without the points victory), a line "Pass the device to {name}. The map stays hidden until you tap Start turn." and the button **Start turn**. Escape does nothing; the turn starts only on the tap. Under the cover the map is already drawn from the new player's side (their land and fog); the camera comes back where that player left it (the first time: on their first city). Only after Start turn come that player's news and turn summary. The screen also appears when a game with 2+ humans starts, continues or is loaded. Never in a one-human game, in watch mode or after the game is over.
- **Per player on the device:** the own-color art, goods, warnings and undo all belong to the human whose turn it is; ending the turn clears undo. At the end the winner is shown as "{name} wins!" when a human wins in a game with several humans; the last human losing is still "Defeat".
- **Single player** is unchanged: the same seed and settings give the same game as before.

## 11. Controls (phone)

- **Hot-seat:** with several humans a handover screen with **Start turn** covers the game between two humans' turns (see "Hot-seat multiplayer" in §10).
- **Top:** resource bar (decided after the v0.6.7 playtests, made compact after the v0.6.9 playtests): row 1 = menu, residents / housing, workers (working · free · missing) and the 📊 Overview button – this row never wraps; below it **every** good you have (wood and stone always) as a small chip with its stock and its change per turn underneath, wrapping into more lines (about 7 per line on a phone, so 15 goods fit in 2–3 short lines; nothing is hidden). A good that shrinks per turn gets a red frame. The goods area is one tap target that opens the 📊 Overview (where every good's details are). On wide screens everything shares one line when it fits. The turn number is on the End turn button.
- **Landscape on a phone:** the bar uses as few lines as possible, and every panel (build menu, tile/city/unit panel, Overview, warnings, confirm sheets) opens on the **right at full height** instead of from below; the map stays usable on the left, the bottom buttons move left of the panel, and the camera keeps the selected tile in the free area left of it.
- **Warnings:** a small ⚠ counter next to End turn shows how many things need attention; tapping it lists them (e.g. "Argos is full – build a house", "Food runs out in 3 turns", "Soldiers' pay runs out in 2 turns", "14 workers are idle", "2 buildings have no road", "Sawmill is missing wood"), and each line opens the right place: "city full" goes straight to placing a house in that city, food problems open the build menu, idle workers open the build menu (or the Overview when paused buildings could use them), "no road" centers the map on the building and opens its panel, pay and missing input open the Overview. "City full" is not shown while the idle-workers line is (more residents would not find work). **Most urgent, always first:** "Sparta is capturing Knossos!" while an enemy unit stands on your city center (tap: the map moves to the city). **"A settler is waiting for orders"** when a settler has had no order and has not moved for 2 of your turns (tap: selects it; `settlerIdleTurns` in `src/data/economy.ts`). **When you lose a city**, a notice "Sparta captured Knossos – its residents and buildings now belong to Sparta" must be confirmed with OK at the start of your turn (in addition to the summary line). Hidden after the game is over. Thresholds are in `src/data/economy.ts`. No pop-ups, no tutorial.
- **Bottom:** bar with "Build", "Undo", "Units"; large "End turn" button at the bottom right.
- **Installable app** (M7, decided with the user: hand-written, no extra library): the game can be added to the home screen (Android, iPhone/iPad, desktop Chrome/Edge) and then runs full screen and offline. A service worker keeps every game file on the device; a new version loads quietly in the background and takes effect on the next start (a running game is never swapped). Saves stay in the browser storage as before (on iPhone the installed app has its own storage).
- Tap a tile → info panel from below (terrain, building, status, actions).
- **Tap an empty tile in your territory** → the panel lists every building that fits on that tile ("Build here"); **one tap builds it** right away. Unaffordable ones are muted with what is missing, higher-level ones show "From Polis". A "Road from here" row at the end of the list starts a road on that tile.
- Building via the "Build" button: choose a building → valid tiles are highlighted → tap a tile → confirm. The build menu has **tabs** at the top (Food · Raw · Workshops · City · Roads) that stay visible and jump to that group; the tab of the group in view is highlighted. **When placing starts, the camera shows all highlighted spots** in the free part of the screen (it pans and zooms out if needed, never beyond the zoom limit; if they still don't fit, it shows the spots nearest your cities).
- Road: "Build" → "Road" (or "Road from here"): tap the start tile, tap the target tile → preview of the path with cost → confirm. There is no separate Road button.
- **Units, one tap:** tap a unit → reachable tiles highlighted, attackable enemies marked red with the expected result on them ("−3", "−3 ☠" when it kills, "−3 ↩2" when a counterattack follows, "✖" when the counterattack would kill your unit); the unit panel explains the symbols that are shown in one line ("−4 damage · ↩3 counterattack · ✖ your unit dies · ☠ enemy dies"). A tap on a reachable tile moves the unit, a tap on a far tile gives the move order, a tap on an attackable enemy attacks – all at once, without a confirmation sheet. Enemy watchtowers in range are marked the same way ("−5", "−5 ☠" when it collapses) and attacked with one tap; if an enemy unit stands on the tower, the tap attacks the unit. A damaged tower shows a health bar; its panel shows "Health 6 / 10".
- **Unit panel:** an own unit shows its strength in one line ("Attack 2 · Defense 3 · Range 1 · Moves 2 / 2", moves left / movement); an enemy unit shows the same with its movement only.
- **Friend and foe on the map:** the red fire zone, the red fill of attack targets, the white reachable tiles and the selection are drawn under the unit figures, so every figure keeps its owner's color. The result labels are on top. Enemy units have a thin dark red rim around their health bar.
- **Unit panel buttons:** one row of equally wide buttons: "Stop" (unit on a move order), "Army · n" and "Guard".
- **Army button:** shown for own land units (not aboard, not capturing) when the army would have 2 or more units (section 7, armies). It opens the army mode: every member has a gold outline, the fire zone is shown, no reachable tiles and no attack marks. A small panel shows "Army · 8 units", the unit types and "Tap the target. Tap your units to add or remove them.". A tap on an own unit adds or removes it; a tap on any other tile (also an enemy) gives the whole army the order at once, without confirmation; the army is then deselected and the camera stays. A message says how long it marches, why it stopped or how many units have no way there; at an enemy unit the player can see or an enemy watchtower: "4 of 7 units in position. Tap a unit to attack." while others still march, "Your army is in position. Tap a unit to attack." when all are done (city centers cannot be attacked, so an empty enemy city gets the normal march message); if nobody is in position, marches, is blocked or left out there: "No free spot next to the enemy. Your army waits behind the front."; at any other target where no unit moved and there is nothing else to say: "Your army is already there."; blocked units get their own line. **An army never attacks by itself** (decided with the user): each attack is chosen unit by unit. Dragging pans the map, ✕ or Escape leaves. A unit of a marching army shows "Stop army" (stops all) and "Army · n" to redirect it. The map draws one order line per army.
- **Guard button:** puts a unit on guard (section 7); it is deselected with the message "Spearman on guard. The Units button skips it.". "End guard" keeps it selected. Own units on guard show a small shield badge and "On guard" in their panel. The turn summary names guards that see a new enemy. Ending the turn closes the message of the old turn.
- **Undo:** the "Undo" button takes back the last move (move, move order or army order; not attacks, founding, boarding/landing, training or building), but only if that move revealed no new tile and no new enemy unit. Ending the turn or any other action clears it.
- After a move, move order or attack, a unit that can still do something stays selected. Otherwise it is deselected: its panel and all highlights go away. The camera does not move, and no other unit is ever selected on its own. There are no reminders about waiting units (decided after a playtest: jumping to the next unit was confusing, and the next tap moved the wrong soldier).
- Training sections show the upkeep (1 food + 1 drachma per unit per turn); while a training building already has its one order this turn, the other rows say so, and its status reads "Training: Scout". Tapping a visible enemy building shows a panel with its name and owner.
- **Camera** (decided after the v0.6.7 playtests): selecting a unit or tapping a tile only moves the map when that spot is off-screen or would be hidden under a bar or its own panel; otherwise the map stays still, so the next tap lands where you aimed.
- **Units button:** goes through the units that can still act this turn and have no order – settlers standing on a valid city spot first, then the others; units on an order, on guard or marked done are left out. Units that can attack an enemy who is capturing your city come first. Repeated taps on Units visit every waiting unit in turn; it is the only way to go to the next unit. When nothing is waiting, a tap says "All your units are done for this turn."
- **Settlers:** sending a settler on a move order to an explored tile where no city can be founded (judged only by what you know – undiscovered cities do not count) asks "No city can be founded there – go anyway?". Single steps and unexplored targets do not ask.
- **One sheet at a time:** opening a sheet or panel closes the others; every close button (✕) sits in the top-right corner. A unit standing on an own building shows an icon button with the building's picture in the panel header, left of ✕ ("Open barracks"). A unit standing on an own building is selected with the first tap; a second tap on the same tile opens the building.
- **Confirm sheet:** the "Build" button keeps its place when "Build + road" is offered.

## 12. Later (not in version 1)

- **Gods:** the temple generates favor; Zeus, Poseidon, Athena, Demeter with their own blessings/spells.
- Trade and diplomacy with AI civilizations (peace, trade treaties).
- Carrier simulation on roads (optional, for a Settlers feel).
- Multiplayer (the deterministic logic in `core/` is prepared for it).
- App store version.
