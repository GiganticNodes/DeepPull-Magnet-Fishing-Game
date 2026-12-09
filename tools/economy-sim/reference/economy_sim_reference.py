"""Deep Pull reference economy simulation (PRD version 2.0).

Single file, standard library only.
Run: python economy_sim_reference.py [players] [--detector 1|2|3]   or   python economy_sim_reference.py --tables
The TypeScript simulator in tools/economy-sim must reproduce these medians within 5 percent while reading packages/game-data.

Baseline policy: follows the main purchase path in order, always uses the strongest tool allowed at the lake, fishes the best
reachable cell (cells have no cooldown, ADR 0015; the cable reaches by distance from the bank the player
walks for free, ADR 0016), opens containers at once, and drives back to sell when the cargo is full or
when coins plus cargo value cover the next purchase. Each cast hooks the object lying in the cell with HOOK_CHANCE, else an
object drifting through, drawn from the same zone table; the player learns which one from the result. Quarry Lake is simulated without other players. Treasure maps, missions,
the museum and the Bomb Disposal Kit are not modeled. A player's first BEGINNER_CASTS casts are beginner luck (ADR 0017): each meets
a lucky drifter from the lake's beginner table (light class 1 items and containers only), and the cell is not touched. The detector is off in the baseline; --detector N gives the player
that detector level from the first minute and scans whenever a charge is available.
"""
import random
import statistics
import sys

LAKES = ["Village Pond", "Forest Lake", "City River", "Quarry Lake"]
ZONES = ["Shore", "Mid", "Deep"]
TIERS = ["Junk", "Common", "Uncommon", "Rare", "Epic", "Legendary"]
TIER_BASE = {"Junk": 5, "Common": 15, "Uncommon": 40, "Rare": 120, "Epic": 400, "Legendary": 1500}
CLASS_MULT = {1: 1, 2: 2.5, 3: 6, 4: 14}  # price = tier base x multiplier, rounded half up
CAPACITY_KG = {1: [2, 3.5, 5], 2: [10, 17, 25], 3: [45, 70, 100], 4: [400, 900, 1500]}
HAZARD_PENALTY = {1: 50, 2: 150, 3: 400, 4: 1000}
CONTENT_VALUE = [8, 35, 100, 350, 1400, 5500]
MAP_TIER_INDEX, MAP_VARIANTS = 3, 1  # one of the four Rare contents is the Torn Treasure Map (no coin value)

ALL = LAKES
P, F, R, Q = LAKES

# code, name, class, kg, tier, home lakes
ITEMS = [
    (1, "Bottle Caps", 1, 0.05, "Junk", ALL), (2, "Rusty Nails", 1, 0.1, "Junk", ALL),
    (3, "Bent Cutlery", 1, 0.2, "Junk", [P]), (4, "Tangled Wire", 1, 0.3, "Junk", ALL),
    (5, "Steel Paint Can", 1, 0.6, "Junk", [P, R]), (6, "Broken Fence Panel", 2, 8, "Junk", [P]),
    (7, "Car Rim", 2, 10, "Junk", [R]), (8, "Shopping Cart", 2, 15, "Junk", [R]),
    (9, "Steel Drum", 3, 26, "Junk", [Q]), (10, "Old Fridge", 3, 40, "Junk", [R]),
    (11, "Scrap Metal Pile", 4, 150, "Junk", [Q]), (12, "Pocket Knife", 1, 0.15, "Common", [F]),
    (13, "Door Hinge", 1, 0.4, "Common", [R]), (14, "Bike Chain", 1, 0.5, "Common", [R]),
    (15, "Padlock", 1, 0.6, "Common", [R]), (16, "Wrench", 1, 0.8, "Common", [R, Q]),
    (17, "Steel Jerry Can", 2, 5.5, "Common", [P]), (18, "Kick Scooter", 2, 6, "Common", [R]),
    (19, "Toolbox", 2, 7, "Common", ALL), (20, "Rusty Bicycle", 2, 15, "Common", [R]),
    (21, "Outboard Motor", 3, 30, "Common", [R]), (22, "Rail Segment", 3, 60, "Common", [Q]),
    (23, "Boat Engine Block", 4, 200, "Common", [R]), (24, "Skeleton Key", 1, 0.2, "Uncommon", [P, F, R]),
    (25, "Horseshoe", 1, 0.6, "Uncommon", [P, R]), (26, "Iron Lantern", 1, 1.5, "Uncommon", [F, Q]),
    (27, "Charcoal Iron", 1, 3.5, "Uncommon", [P]), (28, "Cast Iron Camp Stove", 2, 8, "Uncommon", [F]),
    (29, "Bear Trap", 2, 9, "Uncommon", [F]), (30, "Antique Street Lamp", 2, 12, "Uncommon", [R]),
    (31, "Antique Sewing Machine", 3, 30, "Uncommon", [P]), (32, "Heavy Chain", 3, 40, "Uncommon", [Q, R]),
    (33, "Mine Engine", 4, 400, "Uncommon", [Q]), (34, "Old Dagger", 1, 0.8, "Rare", [F, R]),
    (35, "Small Cannonball", 1, 3, "Rare", [R]), (36, "Vintage Road Sign", 2, 6, "Rare", [R]),
    (37, "Cast Iron Cauldron", 2, 10, "Rare", [P]), (38, "Mine Cart", 3, 80, "Rare", [Q]),
    (39, "Sunken Motorbike", 3, 90, "Rare", [R]), (40, "Ship Anchor", 4, 300, "Rare", [R]),
    (41, "Knight Gauntlet", 1, 1.2, "Epic", ALL), (42, "Antique Typewriter", 2, 12, "Epic", [R]),
    (43, "Vintage Cash Register", 3, 35, "Epic", [R]), (44, "Sunken Car", 4, 900, "Epic", [R]),
    (45, "Meteorite Fragment", 1, 1.8, "Legendary", ALL), (46, "Armor Chestplate", 2, 14, "Legendary", [F]),
    (47, "Fort Cannon", 3, 95, "Legendary", [R]), (48, "Steam Tractor", 4, 1200, "Legendary", [Q]),
    # Second block, codes 62 to 100 (ADR 0022)
    (62, "Rusty Wheelbarrow", 2, 12, "Junk", [P]), (63, "Garden Trowel", 1, 0.3, "Common", [P]),
    (64, "Enamel Kettle", 1, 0.9, "Common", [P]), (65, "Garden Shears", 1, 0.9, "Common", [P]),
    (66, "Axe Head", 1, 1.6, "Common", [F]), (67, "Rabbit Trap", 1, 0.6, "Common", [F]),
    (68, "Stone Chisel", 1, 0.5, "Common", [Q]), (69, "Rock Drill Bit", 1, 1.5, "Common", [Q]),
    (70, "Cast Iron Dutch Oven", 2, 7, "Common", [F]), (71, "Sledgehammer", 2, 6.5, "Common", [Q]),
    (72, "Cast Iron Radiator", 3, 40, "Common", [R]), (73, "Hunting Knife", 1, 0.3, "Uncommon", [F]),
    (74, "Old Handcuffs", 1, 0.35, "Uncommon", [R]), (75, "Pickaxe Head", 1, 1.8, "Uncommon", [Q]),
    (76, "Rail Spike", 1, 0.3, "Uncommon", [Q]), (77, "Parking Meter", 2, 9, "Uncommon", [R]),
    (78, "Park Bench Frame", 3, 40, "Uncommon", [R]), (79, "Lion Door Knocker", 1, 1.2, "Rare", [P]),
    (80, "Antique Coffee Grinder", 1, 1.8, "Rare", [P]), (81, "Wrought Iron Candlestick", 1, 0.9, "Rare", [P]),
    (82, "Viking Axe Head", 1, 0.7, "Rare", [F]), (83, "Medieval Spearhead", 1, 0.4, "Rare", [F]),
    (84, "Tin Toy Car", 1, 0.3, "Rare", [R]), (85, "Prospector's Pan", 1, 0.7, "Rare", [Q]),
    (86, "Surveyor's Plumb Bob", 1, 0.5, "Rare", [Q]), (87, "Magnetite Chunk", 1, 1.5, "Rare", [Q]),
    (88, "Pitcher Pump", 2, 9, "Rare", [P]), (89, "Pedal Car", 2, 9, "Rare", [R]),
    (90, "Mechanical Coin Bank", 1, 1.4, "Epic", [P]), (91, "WW2 Steel Helmet", 1, 1.1, "Epic", [F]),
    (92, "Old Revolver", 1, 1, "Epic", [R]), (93, "Carbide Mine Lamp", 1, 0.5, "Epic", [Q]),
    (94, "Chainmail Shirt", 2, 10, "Epic", [F]), (95, "Victorian Post Box", 2, 18, "Epic", [R]),
    (96, "Steam Rock Drill", 3, 60, "Epic", [Q]), (97, "Flintlock Pistol", 1, 1.2, "Legendary", [P]),
    (98, "Medieval Sword", 1, 1.3, "Legendary", [F]), (99, "Cavalry Sabre", 1, 1.2, "Legendary", [R]),
    (100, "Roman Mason's Hammer", 1, 1.4, "Legendary", [Q]),
]
CONTAINERS = [
    (49, "Tin Coin Box", 1, 1.2, ALL, (64, 112, 56, 20, 4, 0)),
    (50, "Small Wooden Chest", 1, 4, ALL, (80, 96, 52, 22, 5, 1)),
    (51, "Wooden Chest", 2, 12, [F, R], (60, 90, 62, 32, 10, 2)),
    (52, "Ammo Crate", 2, 8, [F], (70, 80, 60, 34, 10, 2)),
    (53, "Small Safe", 2, 20, [R], (40, 80, 72, 44, 16, 4)),
    (54, "Iron Chest", 3, 45, [Q, R], (30, 70, 76, 52, 22, 6)),
    (55, "Medium Safe", 3, 80, [R], (20, 60, 80, 60, 28, 8)),
    (56, "Golden Chest", 4, 180, [Q], (10, 40, 70, 74, 44, 18)),
    (57, "Vault Safe", 4, 700, [R], (0, 30, 60, 80, 60, 26)),
]
HAZARDS = [
    (58, "Old Grenade", 1, 0.6, [F]), (59, "Mortar Shell", 1, 4, [F, Q]),
    (60, "Rusty Landmine", 2, 7, [Q]), (61, "Aerial Bomb", 4, 250, [R]),
]

CATEGORY = {"Shore": (32, 184, 28, 12), "Mid": (30, 174, 38, 14), "Deep": (26, 162, 52, 16)}  # empty, item, container, hazard
TIER_W = {"Shore": (50, 75, 60, 45, 22, 4), "Mid": (36, 66, 62, 56, 28, 8), "Deep": (24, 56, 62, 64, 36, 14)}
# class weights by lake and zone (ADR 0017): heavy things lie deeper
CLASS_W = {
    P: {"Shore": (224, 28, 4, 0), "Mid": (192, 48, 16, 0), "Deep": (152, 72, 32, 0)},
    F: {"Shore": (208, 48, 0, 0), "Mid": (144, 112, 0, 0), "Deep": (96, 160, 0, 0)},
    R: {"Shore": (160, 56, 28, 12), "Mid": (40, 104, 72, 40), "Deep": (16, 80, 96, 64)},
    Q: {"Shore": (144, 48, 40, 24), "Mid": (16, 48, 104, 88), "Deep": (8, 32, 104, 112)},
}
# weight of an item or container its class's level 1 magnet lifts, against 1 for a heavier one in the same pool
LIGHT_FAVOUR = {"Shore": 4, "Mid": 1, "Deep": 1}
BEGINNER_CASTS = 15
BEGINNER_CATEGORY = (0, 224, 32, 0)  # empty, item, container, hazard
BEGINNER_TIER_W = (32, 64, 74, 58, 23, 5)
FUEL_PRICE = 3  # coins per fuel unit
MAX_CLASS = {P: 3, F: 2, R: 4, Q: 4}  # highest tool class allowed at each lake (on chain mask)
DIST_KM = {P: 0.8, R: 1.2, F: 1.5, Q: 2.5}


def container_ev(odds):
    ev = 0.0
    for i, w in enumerate(odds):
        v = CONTENT_VALUE[i]
        if i == MAP_TIER_INDEX:
            v = v * (4 - MAP_VARIANTS) / 4
        ev += w * v
    return ev / 256


def entries():
    out = []
    for c, n, k, kg, t, lk in ITEMS:
        out.append(dict(code=c, name=n, cls=k, kg=kg, tier=t, lakes=lk, kind="item", val=int(TIER_BASE[t] * CLASS_MULT[k] + 0.5)))
    for c, n, k, kg, lk, odds in CONTAINERS:
        out.append(dict(code=c, name=n, cls=k, kg=kg, tier=None, lakes=lk, kind="cont", val=container_ev(odds), odds=odds))
    for c, n, k, kg, lk in HAZARDS:
        out.append(dict(code=c, name=n, cls=k, kg=kg, tier=None, lakes=lk, kind="haz", val=-HAZARD_PENALTY[k]))
    return out


E = entries()


def pool(kind, lake, cls, tier=None):
    f = [x for x in E if x["kind"] == kind and x["cls"] == cls and (tier is None or x["tier"] == tier)]
    home = [x for x in f if lake in x["lakes"]]
    return home or f


def shares(p, zone, kind):
    """Split of a pool. Items and containers the class level 1 magnet lifts weigh LIGHT_FAVOUR[zone]; hazards split evenly."""
    if kind == "haz":
        return [(x, 1 / len(p)) for x in p]
    w = [LIGHT_FAVOUR[zone] if x["kg"] <= CAPACITY_KG[x["cls"]][0] else 1 for x in p]
    return [(x, wi / sum(w)) for x, wi in zip(p, w)]


def valuable(x):
    """A Rare or better item or any container: what a valuable detector signal means (PRD 8.5)."""
    return x["kind"] == "cont" or (x["kind"] == "item" and TIERS.index(x["tier"]) >= TIERS.index("Rare"))


def light(x):
    return x["cls"] == 1 and x["kg"] <= CAPACITY_KG[1][0]


def beginner_distribution(lake):
    """The beginner table of a lake: light class 1 items (home first, else every light one) and light class 1 containers."""
    _, it, co, _ = BEGINNER_CATEGORY
    d = []
    for ti, t in enumerate(TIERS):
        f = [x for x in E if x["kind"] == "item" and x["tier"] == t and light(x)]
        p = [x for x in f if lake in x["lakes"]] or f
        d += [(x, it / 256 * BEGINNER_TIER_W[ti] / 256 / len(p)) for x in p]
    f = [x for x in E if x["kind"] == "cont" and light(x)]
    p = [x for x in f if lake in x["lakes"]] or f
    d += [(x, co / 256 / len(p)) for x in p]
    return d


def distribution(lake, zone):
    """Returns ([(entry, probability)], empty_probability)."""
    e, it, co, hz = CATEGORY[zone]
    d, emp = [], e / 256
    for c in range(1, 5):
        pc = CLASS_W[lake][zone][c - 1] / 256
        if pc == 0:
            continue
        for ti, t in enumerate(TIERS):
            p = pool("item", lake, c, t)
            d += [(x, it / 256 * pc * TIER_W[zone][ti] / 256 * s) for x, s in shares(p, zone, "item")]
        p = pool("cont", lake, c)
        d += [(x, co / 256 * pc * s) for x, s in shares(p, zone, "cont")]
        p = pool("haz", lake, c)
        if p:
            d += [(x, hz / 256 * pc * s) for x, s in shares(p, zone, "haz")]
        else:
            emp += hz / 256 * pc
    merged = {}
    for x, p in d:
        merged[x["code"]] = (x, merged.get(x["code"], (x, 0))[1] + p)
    return list(merged.values()), emp


CYCLE = {1: 20, 2: 20, 3: 20, 4: 20}           # seconds per cast, full loop (ADR 0020)
OPEN_SECONDS = 20
SHOP_SECONDS = 30
PURCHASE_SECONDS = 20
DRIVE_S_PER_KM = 72
HOOK_CHANCE = 128 / 256                         # a cast hooks the object lying in the cell (ADR 0015)
FUEL_PER_KM = {1: 0, 2: 10, 3: 30, 4: 80}
CARGO_KG = {1: 15, 2: 150, 3: 600, 4: 2000}
DETECTOR_LEVEL = 0                              # optional: 1 pinpointer, 2 coil detector, 3 deep seeker
SCAN_RECHARGE = {1: 1800, 2: 1800, 3: 900}     # seconds per charge, by detector level
SCAN_MAX_CHARGES = {1: 2, 2: 2, 3: 3}
SCAN_RADIUS = {1: 1, 2: 2, 3: 2}                # window is (2r + 1) squared
VALUABLE_SIGNAL_LEVEL = 1                       # lowest level that shows the Valuable signal

# Every lake is open from the start (ADR 0014): the main path is equipment only. The 3,950 coins the
# lake permits cost moved into the vehicle that makes each lake pay (pickup +450, heavy truck +700,
# crane truck +2,800). The cable reaches by distance from where the player stands (ADR 0016), so
# cable level 1 already reaches Mid and level 2 reaches Deep. The early game economy revision (ADR 0017)
# raised every price with the sale values: the first upgrade in about 5 minutes, cable level 2 in about
# 15, the pickup in about 50, the whole path in about 4.5 hours; the path totals 93,950.
MAIN_PATH = [
    ("mag", 1, 2, 250), ("mag", 1, 3, 600), ("cable", 2, None, 900), ("veh", 2, None, 4500),
    ("mag", 2, 2, 2000), ("mag", 2, 3, 3200), ("cable", 3, None, 3500), ("veh", 3, None, 8000),
    ("mag", 3, 2, 7000), ("mag", 3, 3, 8000), ("veh", 4, None, 19000), ("mag", 4, 2, 15000),
    ("mag", 4, 3, 22000),
]
STEP_NAMES = ["Class 1 magnet L2", "Class 1 magnet L3", "Cable L2", "Pickup + winch", "Class 2 magnet L2",
              "Class 2 magnet L3", "Cable L3", "Heavy truck + winch", "Class 3 magnet L2", "Class 3 magnet L3",
              "Crane truck", "Class 4 magnet L2", "Class 4 magnet L3"]

ZONE_OF = []
for i in range(144):
    x, y = i % 12, i // 12
    ring = min(x, y, 11 - x, 11 - y)
    ZONE_OF.append("Shore" if ring <= 1 else "Mid" if ring <= 3 else "Deep")
ZONE_CELLS = {z: [i for i in range(144) if ZONE_OF[i] == z] for z in ZONES}
# The cable reaches every cell whose middle lies within CABLE_REACH_CELLS of the middle of the shore
# cell (ring 0) the player casts from (ADR 0016). The player walks the bank for free here, so a zone is
# reachable at a cable level when any of its cells is in reach from any shore cell.
CABLE_REACH_CELLS = {1: 3, 2: 5, 3: 16}
SHORE_CELLS = [i for i in range(144) if min(i % 12, i // 12, 11 - i % 12, 11 - i // 12) == 0]


def in_reach(anchor, cell, level):
    dx, dy = anchor % 12 - cell % 12, anchor // 12 - cell // 12
    return dx * dx + dy * dy <= CABLE_REACH_CELLS[level] ** 2


CABLE_ZONES = {
    level: [z for z in ZONES if any(in_reach(a, i, level) for a in SHORE_CELLS for i in ZONE_CELLS[z])]
    for level in CABLE_REACH_CELLS
}

DISTS = {(l, z): distribution(l, z) for l in LAKES for z in ZONES}
CUM = {}
for key, (d, emp) in DISTS.items():
    acc, cum = emp, [(emp, None)]
    for x, p in d:
        acc += p
        cum.append((acc, x))
    CUM[key] = cum


BEGINNER_CUM = {}
for _lake in LAKES:
    _acc, BEGINNER_CUM[_lake] = 0.0, []
    for _x, _p in beginner_distribution(_lake):
        _acc += _p
        BEGINNER_CUM[_lake].append((_acc, _x))


def sample_beginner(lake, rng):
    r = rng.random()
    for acc, x in BEGINNER_CUM[lake]:
        if r < acc:
            return x
    return BEGINNER_CUM[lake][-1][1]


def sample(lake, zone, rng):
    r = rng.random()
    for acc, x in CUM[(lake, zone)]:
        if r < acc:
            return x
    return CUM[(lake, zone)][-1][1]


def zone_ev(lake, zone, cap):
    d, _ = DISTS[(lake, zone)]
    return sum(p * x["val"] for x, p in d if x["kg"] <= cap)


def zone_kg(lake, zone, cap):
    d, _ = DISTS[(lake, zone)]
    return sum(p * x["kg"] for x, p in d if x["kind"] != "haz" and x["kg"] <= cap)


_EV_CACHE = {}


def signal_ev(lake, zone, cap, level, signal):
    """Expected coin value of a cell given its detector signal (None = not scanned)."""
    key = (lake, zone, cap, level, signal)
    if key not in _EV_CACHE:
        d, emp = DISTS[(lake, zone)]
        ev = sum(p * x["val"] for x, p in d if x["kg"] <= cap)
        pv = sum(p for x, p in d if valuable(x))
        evv = sum(p * x["val"] for x, p in d if valuable(x) and x["kg"] <= cap)
        if signal is None:
            out = ev
        elif signal == 0:
            out = 0.0
        elif signal == 2:
            out = evv / pv
        elif level >= VALUABLE_SIGNAL_LEVEL:
            out = (ev - evv) / (1 - emp - pv)
        else:
            out = ev / (1 - emp)
        _EV_CACHE[key] = out
    return _EV_CACHE[key]


class Player:
    def __init__(self, rng):
        self.rng = rng
        self.t = 0.0
        self.coins = 50.0
        self.mag = {1: 1, 2: 0, 3: 0, 4: 0}
        self.cable = 1
        self.step = 0
        self.cells = {l: [dict(content="new", block=None) for _ in range(144)] for l in LAKES}
        self.reached = []
        self.casts = self.opens = self.trips = self.sales = 0
        self.fuel_spent = 0.0
        self.detector = DETECTOR_LEVEL
        self.charges = SCAN_MAX_CHARGES.get(DETECTOR_LEVEL, 0)
        self.last_recharge = 0.0
        self.scans = 0
        self.next_scan_check = 0.0
        self.signals = {l: [None] * 144 for l in LAKES}
        self.results = {"empty": 0, "stuck": 0, "hazard": 0, "caught": 0, "cargofull": 0}

    def tool(self, lake):
        c = max(k for k in range(1, MAX_CLASS[lake] + 1) if self.mag[k] > 0)
        return c, CAPACITY_KG[c][self.mag[c] - 1]

    def lake_rate(self, lake):
        c, cap = self.tool(lake)
        casts_per_min = 60 / CYCLE[c]
        left, ev, kg = casts_per_min, 0.0, 0.0
        # No cooldown: every cast goes to the zone with the best expected value.
        z = max(CABLE_ZONES[self.cable], key=lambda z: zone_ev(lake, z, cap))
        ev += left * zone_ev(lake, z, cap)
        kg += left * zone_kg(lake, z, cap)
        fill_min = CARGO_KG[c] / kg if kg > 0 else 1e9
        fill_min = min(fill_min, 25)
        trip_min = 2 * DIST_KM[lake] * DRIVE_S_PER_KM / 60 + SHOP_SECONDS / 60
        fuel = 2 * DIST_KM[lake] * FUEL_PER_KM[c] * FUEL_PRICE
        return (ev * fill_min - fuel) / (fill_min + trip_min)

    def price(self):
        return MAIN_PATH[self.step][3]

    def buy(self):
        while self.step < len(MAIN_PATH) and self.coins >= self.price():
            kind, a, b, p = MAIN_PATH[self.step]
            self.coins -= p
            self.t += PURCHASE_SECONDS
            if kind == "mag":
                self.mag[a] = b
            elif kind == "cable":
                self.cable = a
            else:
                self.mag[a] = 1
            self.reached.append(self.t)
            self.step += 1

    def pick_cell(self, lake, cap):
        cells, sig = self.cells[lake], self.signals[lake]
        best, best_ev = [], -1.0
        for z in CABLE_ZONES[self.cable]:
            for i in ZONE_CELLS[z]:
                c = cells[i]
                if c["block"] is not None and c["block"] > cap:
                    continue
                if c["block"] is not None:
                    ev = 1e9
                else:
                    ev = HOOK_CHANCE * signal_ev(lake, z, cap, self.detector, sig[i]) + (1 - HOOK_CHANCE) * zone_ev(lake, z, cap)
                if ev > best_ev:
                    best, best_ev = [i], ev
                elif ev == best_ev:
                    best.append(i)
        if not best or best_ev <= 0:
            return None
        return self.rng.choice(best)

    def try_scan(self, lake, cap):
        if not self.detector:
            return
        recharge, cap_charges = SCAN_RECHARGE[self.detector], SCAN_MAX_CHARGES[self.detector]
        gained = int((self.t - self.last_recharge) // recharge)
        if gained:
            self.charges = min(cap_charges, self.charges + gained)
            self.last_recharge += gained * recharge
        if self.charges == cap_charges:
            self.last_recharge = self.t
        if self.charges == 0 or self.t < self.next_scan_check:
            return
        self.next_scan_check = self.t + 60
        r, sig, cells = SCAN_RADIUS[self.detector], self.signals[lake], self.cells[lake]
        reach = set(CABLE_ZONES[self.cable])
        best, best_score = None, 0.0
        for center in range(144):
            cx, cy = center % 12, center // 12
            score = 0.0
            for y in range(max(0, cy - r), min(11, cy + r) + 1):
                for x in range(max(0, cx - r), min(11, cx + r) + 1):
                    i = y * 12 + x
                    if ZONE_OF[i] in reach and sig[i] is None and cells[i]["block"] is None:
                        score += zone_ev(lake, ZONE_OF[i], cap)
            if score > best_score:
                best, best_score = center, score
        full = (2 * r + 1) ** 2 * zone_ev(lake, CABLE_ZONES[self.cable][-1], cap)
        if best is None or best_score < 0.5 * full:
            return
        self.charges -= 1
        self.scans += 1
        self.t += 20
        cx, cy = best % 12, best // 12
        for y in range(max(0, cy - r), min(11, cy + r) + 1):
            for x in range(max(0, cx - r), min(11, cx + r) + 1):
                i = y * 12 + x
                if cells[i]["content"] == "new":
                    cells[i]["content"] = sample(lake, ZONE_OF[i], self.rng)
                x_ = cells[i]["content"]
                sig[i] = 0 if x_ is None else (2 if self.detector >= VALUABLE_SIGNAL_LEVEL and valuable(x_) else 1)

    def session(self):
        lake = max(LAKES, key=self.lake_rate)
        c, cap = self.tool(lake)
        self.trips += 1
        self.t += DIST_KM[lake] * DRIVE_S_PER_KM
        cargo_kg, cargo_val = 0.0, 0.0
        cap_kg = CARGO_KG[c]
        lake_cap_max = CAPACITY_KG[MAX_CLASS[lake]][2]
        while True:
            if self.step < len(MAIN_PATH) and self.coins + cargo_val >= self.price() and cargo_val > 0:
                break
            self.try_scan(lake, cap)
            i = self.pick_cell(lake, cap)
            if i is None:
                break
            cell = self.cells[lake][i]
            if self.casts < BEGINNER_CASTS:
                # beginner luck (ADR 0017): a lucky drifter from the beginner table; the cell is not touched
                hooked = False
                x = sample_beginner(lake, self.rng)
            else:
                if cell["content"] == "new":
                    cell["content"] = sample(lake, ZONE_OF[i], self.rng)
                hooked = self.rng.random() < HOOK_CHANCE
                x = cell["content"] if hooked else sample(lake, ZONE_OF[i], self.rng)
            self.t += CYCLE[c]
            self.casts += 1

            def refill():
                # the object of the cell left the lakebed: a fresh one takes its place
                if hooked:
                    cell["content"] = sample(lake, ZONE_OF[i], self.rng)
                    cell["block"] = None
                    self.signals[lake][i] = None

            if x is None:
                self.results["empty"] += 1
                refill()
                continue
            if x["kg"] > cap:
                self.results["stuck"] += 1
                if not hooked:
                    continue  # a drifter slips away
                # strain hint: almost (<= 2x), heavy (<= 8x), immovable
                if x["kg"] <= 2 * cap:
                    cell["block"] = 2 * cap
                elif x["kg"] <= 8 * cap:
                    cell["block"] = 8 * cap
                else:
                    cell["block"] = lake_cap_max
                continue
            if x["kind"] == "haz":
                self.results["hazard"] += 1
                self.coins = max(0.0, self.coins + x["val"])
                refill()
                continue
            if cargo_kg + x["kg"] > cap_kg:
                self.results["cargofull"] += 1
                if hooked:
                    cell["block"] = cap  # known liftable next time
                break
            self.results["caught"] += 1
            cargo_kg += x["kg"]
            if x["kind"] == "cont":
                self.t += OPEN_SECONDS
                self.opens += 1
                r, acc, tier = self.rng.random() * 256, 0, 0
                for ti, w in enumerate(x["odds"]):
                    acc += w
                    if r < acc:
                        tier = ti
                        break
                v = CONTENT_VALUE[tier]
                if tier == MAP_TIER_INDEX and self.rng.random() < 0.25:
                    v = 0
                cargo_val += v
            else:
                cargo_val += x["val"]
            refill()
        self.t += DIST_KM[lake] * DRIVE_S_PER_KM + SHOP_SECONDS
        self.sales += 1
        fuel = 2 * DIST_KM[lake] * FUEL_PER_KM[c] * FUEL_PRICE
        self.fuel_spent += fuel
        self.coins = max(0.0, self.coins + cargo_val - fuel)
        self.buy()

    def run(self):
        while self.step < len(MAIN_PATH) and self.t < 40 * 3600:
            self.session()
        return self


def fmt(s):
    h, m = int(s // 3600), int(s % 3600 // 60)
    return f"{h} h {m:02d} min" if h else f"{m} min"


def blended_fishing_income(lake, cap, cls, cable):
    # No cooldown: every cast goes to the zone with the best expected value.
    return 60 / CYCLE[cls] * max(zone_ev(lake, z, cap) for z in CABLE_ZONES[cable])


def print_tables():
    print("container expected coin value (map counted as 0) and map chance")
    for c in CONTAINERS:
        print(f"  {c[0]} {c[1]:20s} EV={container_ev(c[5]):7.1f}  P(map)={c[5][3] / 256 / 4:.4f}")
    print("lake zone: table entries, P(empty), P(valuable), Epic and Legendary span of 65,536")
    for lake in LAKES:
        for zone in ZONES:
            d, emp = DISTS[(lake, zone)]
            val = sum(p for x, p in d if valuable(x))
            el = sum(p for x, p in d if x["kind"] == "item" and x["tier"] in ("Epic", "Legendary"))
            print(f"  {lake:13s} {zone:5s} entries={len(d) + 1:2d} empty={emp:.3f} valuable={val:.3f} span={el * 65536:5.0f}")
    print("beginner tables (ADR 0017): entries and expected coins per cast")
    for lake in LAKES:
        d = beginner_distribution(lake)
        print(f"  {lake:13s} entries={len(d):2d} coins={sum(p * x['val'] for x, p in d):6.1f}")


if __name__ == "__main__":
    if "--tables" in sys.argv:
        print_tables()
        sys.exit(0)
    args = [a for a in sys.argv[1:]]
    if "--detector" in args:
        k = args.index("--detector")
        DETECTOR_LEVEL = int(args[k + 1])
        del args[k:k + 2]
    n = int(args[0]) if args else 500
    rng = random.Random(20261111)
    players = [Player(random.Random(rng.random())).run() for _ in range(n)]
    done = [p for p in players if p.step == len(MAIN_PATH)]
    print(f"players={n} finished={len(done)} detector level={DETECTOR_LEVEL} main path total={sum(x[3] for x in MAIN_PATH)}")
    for i, nm in enumerate(STEP_NAMES):
        ts = sorted(p.reached[i] for p in done)
        print(f"{i + 1:2d} {nm:20s} {MAIN_PATH[i][3]:6d}  median {fmt(statistics.median(ts)):>11s}  p10 {fmt(ts[len(ts) // 10]):>11s}  p90 {fmt(ts[len(ts) * 9 // 10]):>11s}")
    med = lambda f: statistics.median(f(p) for p in done)
    print("median casts", med(lambda p: p.casts), "container opens", med(lambda p: p.opens), "round trips", med(lambda p: p.trips), "fuel coins", med(lambda p: p.fuel_spent))
    print("median transactions (casts + opens + sales + travel legs + two step purchases):", med(lambda p: p.casts + p.opens + p.sales + 2 * p.trips + 2 * len(MAIN_PATH)))
    tot = {k: sum(p.results[k] for p in done) for k in done[0].results}
    print("outcome share over the whole run:", {k: round(v / sum(tot.values()), 3) for k, v in tot.items()})
    print("fishing income, coins per minute at the lake: start", round(blended_fishing_income(P, 2, 1, 1), 1), "| end", round(blended_fishing_income(Q, 1500, 4, 3), 1))
    print("net income, coins per minute including travel and selling: first three steps", round((sum(x[3] for x in MAIN_PATH[:3]) - 50) / (med(lambda p: p.reached[2]) / 60), 1),
          "| final step", round(MAIN_PATH[-1][3] / (med(lambda p: p.reached[-1] - p.reached[-2]) / 60), 1))
