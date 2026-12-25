# Sources and credits

| Part | Source | Licence |
| --- | --- | --- |
| Code | Our own | GPL 3.0 or later |
| Rules guide, map, units, scenarios | Our own | CC BY-SA 4.0 |
| Costs, combat and supply tables, ratings, how many replacements each side gets and when | Values follow an older tabletop wargame, in our own format | We claim no rights in them |
| Coasts, lakes and rivers | [Natural Earth](https://www.naturalearthdata.com) | Public domain |
| Heights | [ETOPO 2022 15 Arc-Second Global Relief Model](https://www.ncei.noaa.gov/products/etopo-global-relief-model), NOAA National Centers for Environmental Information, DOI 10.25921/fd45-gt74, accessed 25 December 2026 | [Free to use and redistribute](https://coastwatch.pfeg.noaa.gov/erddap/info/ETOPO_2022_v1_15s/index.html), not for legal use, no warranty |
| Forces and dates, 1940 | I. S. O. Playfair, [The Mediterranean and Middle East, vol. I](https://www.ibiblio.org/hyperwar/UN/UK/UK-Med-I/UK-Med-I-11.html) (HMSO 1954); Wikipedia, [Italian invasion of Egypt](https://en.wikipedia.org/wiki/Italian_invasion_of_Egypt) | Facts only, no text |
| The Italian Campaign, September 1940 to February 1941 | Playfair, vol. I, chapters [XIII](https://www.ibiblio.org/hyperwar/UN/UK/UK-Med-I/UK-Med-I-13.html), [XIV](https://www.ibiblio.org/hyperwar/UN/UK/UK-Med-I/UK-Med-I-14.html), [XV](https://www.ibiblio.org/hyperwar/UN/UK/UK-Med-I/UK-Med-I-15.html), [XVI](https://www.ibiblio.org/hyperwar/UN/UK/UK-Med-I/UK-Med-I-16.html) and [XIX](https://www.ibiblio.org/hyperwar/UN/UK/UK-Med-I/UK-Med-I-19.html); Wikipedia, [Operation Compass](https://en.wikipedia.org/wiki/Operation_Compass), [Babini Group](https://en.wikipedia.org/wiki/Babini_Group), [Tenth Army (Italy)](https://en.wikipedia.org/wiki/Tenth_Army_(Italy)), [Battle of Bardia](https://en.wikipedia.org/wiki/Battle_of_Bardia) and [Battle of Beda Fomm](https://en.wikipedia.org/wiki/Battle_of_Beda_Fomm) | Facts only, no text |
| Squadrons, airfields, ships and lorries, 1940 | Playfair, vol. I, chapters [V](https://www.ibiblio.org/hyperwar/UN/UK/UK-Med-I/UK-Med-I-5.html), [VI](https://www.ibiblio.org/hyperwar/UN/UK/UK-Med-I/UK-Med-I-6.html), [X](https://www.ibiblio.org/hyperwar/UN/UK/UK-Med-I/UK-Med-I-10.html) and XI; Wikipedia, Italian invasion of Egypt and [Desert Air Force](https://en.wikipedia.org/wiki/Desert_Air_Force) | Facts only, no text |
| Sounds and music | OpenGameArt, see [CREDITS.md](../packages/client/src/audio/CREDITS.md) | CC0 |
| Packages built into the game | See `third-party-licences.md` in each build | MIT, ISC, BSD-3-Clause |

## What is estimated

The sources give no figure for these, so `tools/public/make_scenario.py` marks them "est.":

- what lies in each supply dump, and most lorries that belong to no division;
- the planes in each British squadron and in some Italian groups, and how many are fit to fly;
- the fighters on Malta, the heavy anti-aircraft guns, and which destroyers may bombard the coast;
- the wells in the open desert.

For the Italian Campaign (`make_campaign_1940.py`) also:

- the strength of the Italian garrisons at Derna, Benghazi and Jalo, and the guns of the corps artillery;
- the days on which some regiments, guns and planes reached the front, where the sources name only a month;
- the planes on Sicily, those sent as replacements, and the ratings of the monitor Terror.

Left out: the railway from Benghazi to Barce and Soluch, the raids on Taranto and Crete, and the first German
squadrons, which came to Sicily in January 1941.

Port sizes are among the values that follow the older wargame.

Every new source is entered here with its licence before it is used.
