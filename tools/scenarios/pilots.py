"""When new fighter pilots came, from September 1940 on: our own schedule.

  [OH]  Playfair, The Mediterranean and Middle East, vol. I, ch. X: in August 1940 the Middle East had no reserve of pilots at all
  [HM]  Wikipedia, Hans-Joachim Marseille and Jagdgeschwader 27: the first German fighters reached Gazala in mid-April 1941
The rest is est.: a few pilots in the second week of each month, the Germans the more practised. A Game-Turn is a week, four to a month;
turn 1 is the third week of September 1940.
"""
APRIL_1941 = 27  # its first week
A, C = "axis", "commonwealth"
# By two dice, 2 to 12: how many pilots of each rating from 1 to 4.
PILOTS = [[0, 0, 0, 0], [1, 0, 0, 0], [0, 1, 0, 0], [1, 1, 0, 0], [2, 0, 0, 0], [1, 1, 0, 0], [2, 1, 0, 0], [1, 0, 1, 0], [1, 2, 0, 0], [0, 1, 1, 0], [1, 1, 0, 1]]
GERMANS = [[0, 0, 0, 0], [0, 1, 0, 0], [1, 1, 0, 0], [0, 2, 0, 0], [1, 0, 1, 0], [1, 1, 0, 0], [0, 1, 1, 0], [1, 1, 1, 0], [0, 2, 0, 1], [1, 0, 1, 1], [0, 1, 1, 1]]


def arrivals(first, last):
    """For a scenario from turn `first` to `last`."""
    turns = lambda start: [t for t in range(4, last + 1, 4) if t > first and t >= start]
    out = [{"side": C, "nation": "commonwealth", "turns": turns(1), "table": PILOTS}, {"side": A, "nation": "italian", "turns": turns(1), "table": PILOTS}]
    if last >= APRIL_1941:
        # Marseille caught up with his squadron on 21 April 1941 and claimed his first victory in Africa on the 23rd [HM]; his rating est. Later scenarios start with him.
        marseille = {"fixed": [{"turn": APRIL_1941 + 3, "rating": 5}]} if first <= APRIL_1941 + 3 else {}
        out.append({"side": A, "nation": "german", "turns": turns(APRIL_1941 + 4), **marseille, "table": GERMANS})
    return out
