/**
 * South by Sou'wester: a five-day new-music discovery festival in the clubs, bars and halls of
 * Halifax, in English. About 120 acts play short sets in some twenty rooms each night, hours past midnight
 * on the same festival day, and a conference for musicians runs in the daytime at one hub. Several
 * acts share one bill on the showcase nights, the theatre's shows have prices and doors, one set
 * is cancelled, one postponed, one has a day but no time, one has neither, one is scheduled, and
 * one headliner is still a draft.
 */
import { program as collect, slugify } from "../program.ts";
import { BRANDS } from "./city-brands.ts";
import { PICTURES } from "./city-pictures.ts";
import type {
  DActivity,
  DActivityType,
  DMapFeature,
  DParticipant,
  DPlace,
  DSession,
  Dataset,
} from "../types.ts";

const links = (ref: string): DParticipant["links"] => [
  { kind: "website", url: `https://${ref}.example` },
  { kind: "music", url: `https://music.example/${ref}`, label: "Listen" },
];

const artist = (
  ref: string,
  kind: "person" | "group",
  name: string,
  rank: number,
  tags: string[],
  from: string,
  bio: string,
  more: Partial<DParticipant> = {},
): DParticipant => ({
  ref,
  kind,
  name,
  rank,
  tags,
  bio,
  links: links(ref),
  details: { en: [{ label: "From", value: from }] },
  ...more,
});

/** "Okoro-Leduc, Tamsin" from "Tamsin Okoro-Leduc". */
const byFamilyName = (name: string) => {
  const words = name.split(" ");
  return `${words.at(-1)}, ${words.slice(0, -1).join(" ")}`;
};

/**
 * The acts written as rows: `rank kind | name | home town | genres | one sentence`, `g` a group
 * and `p` a person, who is sorted by family name unless the name is a stage name (`DJ ...`).
 */
const roster = (rows: string): DParticipant[] =>
  rows
    .trim()
    .split("\n")
    .map((row) => {
      const [head, name, from, genres, bio] = row.split("|").map((s) => s.trim()) as [
        string,
        string,
        string,
        string,
        string,
      ];
      const person = head.endsWith("p");
      return artist(
        slugify(name),
        person ? "person" : "group",
        name,
        Number(head[0]),
        genres.split(","),
        from,
        bio,
        person && !name.startsWith("DJ ") ? { sortName: byFamilyName(name) } : {},
      );
    });

const speaker = (ref: string, name: string, bio: string): DParticipant => ({
  ref,
  kind: "person",
  name,
  sortName: byFamilyName(name),
  bio,
  links: [{ kind: "website", url: `https://${ref}.example` }],
  lineup: false,
});

const participants: DParticipant[] = [
  // Headliners
  artist(
    "marrow-season",
    "group",
    "Marrow Season",
    1,
    ["indie-rock"],
    "Halifax, NS",
    "Five friends from the North End who spent six years playing every room on this map, some of them twice in one night. Their second album, *Good Bones, Bad Wiring*, went from a basement on Agricola Street to the national album charts. They close the festival in the biggest room it has.",
  ),
  artist(
    "tamsin-okoro-leduc",
    "person",
    "Tamsin Okoro-Leduc",
    1,
    ["r-and-b", "pop"],
    "Montréal, QC",
    "Tamsin Okoro-Leduc sings in English, French and Igbo, often inside one verse. She produced her debut, *Soft Armour*, on a borrowed laptop and tours it with a seven-piece band. Her theatre show is the only seated night of her year.",
    { sortName: "Okoro-Leduc, Tamsin" },
  ),
  artist(
    "vesper-dynamo",
    "group",
    "Vesper Dynamo",
    1,
    ["electronic"],
    "Vancouver, BC",
    "Two producers and a table of hardware with no laptop in sight. Vesper Dynamo build each set from nothing, so the one you hear here will not exist anywhere else. Expect ninety minutes that start as ambient and end as a rave.",
  ),
  artist(
    "the-quiet-furnace",
    "group",
    "The Quiet Furnace",
    1,
    ["punk", "indie-rock"],
    "Winnipeg, MB",
    "Ten years, four vans and one line-up change: The Quiet Furnace are the post-punk band other bands watch from the side of the stage. Their songs are about winter, work and the people who leave. The singer still sells the shirts himself.",
  ),
  artist(
    "low-kestrel",
    "person",
    "Low Kestrel",
    1,
    ["hip-hop"],
    "Brampton, ON",
    "Low Kestrel raps in long, unhurried sentences over beats made from his mother's gospel tapes. His mixtape *Transfer Window* was recorded on night shifts at a parcel depot. He plays with a drummer and a DJ, and nothing on a backing track.",
  ),
  // Second line
  artist(
    "pony-thermostat",
    "group",
    "Pony Thermostat",
    2,
    ["pop", "indie-rock"],
    "Guelph, ON",
    "Indie pop with three singers who never agree on who takes the chorus, so all of them do. Their first record came out on Pinhole Records and sold out its pressing in a week. They have been described as a choir that found the fuzz pedal.",
  ),
  artist(
    "ines-calloway-roy",
    "person",
    "Ines Calloway-Roy",
    2,
    ["folk", "singer-songwriter"],
    "Wolfville, NS",
    "Ines Calloway-Roy writes about the Annapolis Valley the way other people write about lovers. She plays a guitar older than she is and tunes it lower every year. Bring something to dry your eyes with.",
    { sortName: "Calloway-Roy, Ines" },
  ),
  artist(
    "dredge-choir",
    "group",
    "Dredge Choir",
    2,
    ["metal"],
    "Sudbury, ON",
    "Doom metal from a mining town, with four-part harmonies where you expect a growl. Dredge Choir play slowly and very loudly. Earplugs are free at the door and they would like you to take them.",
  ),
  artist(
    "salt-marsh-parliament",
    "group",
    "Salt Marsh Parliament",
    2,
    ["folk", "country"],
    "Sackville, NB",
    "A seven-piece string band that formed in a university residence and never broke up. Banjo, pedal steel, two fiddles and a rule that every member sings lead once a night. Their shows end with the band in the middle of the floor.",
  ),
  artist(
    "thessaly-brandt-trio",
    "group",
    "Thessaly Brandt Trio",
    2,
    ["jazz"],
    "Montréal, QC",
    "Piano, double bass and drums, led by a pianist who studied organ and plays like she still has pedals. Their tunes start as hymns and end somewhere stranger. The trio's theatre show is recorded for a live album.",
  ),
  artist(
    "gutterglow",
    "group",
    "Gutterglow",
    2,
    ["punk"],
    "St. John's, NL",
    "Four-chord punk from the easternmost city on the continent, played as if the ferry leaves in ten minutes. Gutterglow have toured the island twice and the mainland never, until now.",
  ),
  artist(
    "bouee-rouge",
    "group",
    "Bouée Rouge",
    2,
    ["pop", "electronic"],
    "Moncton, NB",
    "An Acadian synth-pop duo who sing in chiac and dance like nobody translated the lyrics. Two keyboards, one drum pad and a red buoy that travels with them as a stage prop. They headline the Acadie after dark showcase.",
  ),
  artist(
    "kiosk-tropical",
    "group",
    "Kiosk Tropical",
    2,
    ["electronic", "global"],
    "Montréal, QC",
    "Three percussionists and a sampler, playing dance music built on rhythms from Port-au-Prince, Luanda and Laval. Kiosk Tropical open the festival, and they have asked that the house lights stay off.",
  ),
  artist(
    "wren-abernathy-sims",
    "person",
    "Wren Abernathy-Sims",
    2,
    ["country"],
    "Lethbridge, AB",
    "Wren Abernathy-Sims grew up on a sugar beet farm and writes country songs that sound like it. She has a voice made for a theatre and a band made for a bar. This festival gives her one of each.",
    { sortName: "Abernathy-Sims, Wren" },
  ),
  artist(
    "octave-pilgrim",
    "person",
    "Octave Pilgrim",
    2,
    ["experimental", "electronic"],
    "Halifax, NS",
    "Octave Pilgrim plays a pipe organ through a guitar amplifier, a foghorn sample through a pipe organ, and once played a whole set on a ferry ramp. No two performances share a note. Sit close.",
  ),
  // Third line
  artist(
    "sister-ohm",
    "group",
    "Sister Ohm",
    3,
    ["electronic", "r-and-b"],
    "Ottawa, ON",
    "Two sisters, one voice each and a rack of synthesisers they repair themselves. Their slow, heavy R&B is made for rooms with low ceilings.",
  ),
  artist(
    "bad-lighthouse",
    "group",
    "Bad Lighthouse",
    3,
    ["punk"],
    "Sydney, NS",
    "A Cape Breton punk trio with songs about call centres and coastal erosion. The drummer sings, the bassist heckles, and the guitarist has the only working amplifier.",
  ),
  artist(
    "the-fog-index",
    "group",
    "The Fog Index",
    3,
    ["indie-rock", "shoegaze"],
    "Saint John, NB",
    "Guitar music for a port city: loud, grey and beautiful. The Fog Index recorded their EP in a decommissioned fire hall and you can hear the room.",
  ),
  artist(
    "cassette-uncle",
    "group",
    "Cassette Uncle",
    3,
    ["pop", "indie-rock"],
    "Peterborough, ON",
    "Lo-fi pop recorded to four-track by two cousins and the uncle of the name, who plays bass. Every song is under three minutes and at least one is about a lawn mower.",
  ),
  artist(
    "rosalind-whitecap",
    "person",
    "Rosalind Whitecap",
    3,
    ["country", "singer-songwriter"],
    "Truro, NS",
    "Rosalind Whitecap sings heartbreak songs in a voice that could strip paint, backed by a pedal steel player she found through a classified ad. Her first album is called *Hub Town* and she means it kindly.",
    { sortName: "Whitecap, Rosalind" },
  ),
  artist(
    "ashgrove-hours",
    "group",
    "Ashgrove Hours",
    3,
    ["folk"],
    "Charlottetown, PE",
    "A folk duo of fiddle and guitar who trade tunes the way other people trade gossip. They learned half their set from one retired ferry captain.",
  ),
  artist(
    "nine-volt-psalm",
    "group",
    "Nine Volt Psalm",
    3,
    ["experimental", "indie-rock"],
    "Regina, SK",
    "Instrumental rock from the prairies, with songs as long and flat and patient as the highway out of town. Two guitars, a cello and a film projector.",
  ),
  artist(
    "maya-vantage",
    "person",
    "Maya Vantage",
    3,
    ["hip-hop"],
    "Halifax, NS",
    "Maya Vantage has been the fastest MC in the North End since she was sixteen. Her debut EP, *Gottingen Standard Time*, is twenty minutes long and has no choruses, because she had too much to say.",
  ),
  artist(
    "lawnchair-senate",
    "group",
    "Lawnchair Senate",
    3,
    ["indie-rock"],
    "Kingston, ON",
    "Slacker rock with tidy guitar parts and untidy opinions. Lawnchair Senate write about student houses, lake swims and landlords, in that order of affection.",
  ),
  artist(
    "phosphor-aunties",
    "group",
    "Phosphor Aunties",
    3,
    ["pop", "punk"],
    "Victoria, BC",
    "Glitter, gang vocals and a keytar: the Phosphor Aunties play pop punk for people who were told to turn it down. They crossed the whole country for this, mostly by train.",
  ),
  artist(
    "emeka-drummond",
    "person",
    "Emeka Drummond",
    3,
    ["r-and-b"],
    "Edmonton, AB",
    "A singer with a church falsetto and a taste for slow tempos. Emeka Drummond writes love songs to people, to cities and once, memorably, to a pickup truck.",
    { sortName: "Drummond, Emeka" },
  ),
  artist(
    "gull-street-brass",
    "group",
    "Gull Street Brass",
    3,
    ["jazz", "global"],
    "Halifax, NS",
    "Nine horns and two drummers who started by busking on the waterfront and now stop traffic on purpose. They play the closing night and, weather allowing, the street outside it.",
  ),
  artist(
    "hexwater",
    "group",
    "Hexwater",
    3,
    ["metal"],
    "Thunder Bay, ON",
    "Black metal from the north shore of a very cold lake. Hexwater's songs are named after shipwrecks, and the stories behind them are told between songs, at length.",
  ),
  artist(
    "soft-tariff",
    "person",
    "Soft Tariff",
    3,
    ["electronic"],
    "Calgary, AB",
    "Soft Tariff makes club music out of dial tones, hold music and the sound of a fax machine giving up. It is much more fun than it sounds, and much louder.",
  ),
  artist(
    "luce-arsenault",
    "person",
    "Luce Arsenault",
    3,
    ["folk", "singer-songwriter"],
    "Chéticamp, NS",
    "Luce Arsenault sings in the Acadian French of the Cape Breton coast, with a foot-stomping board under her chair for a rhythm section. Half her songs are a century old and the other half sound it.",
    { sortName: "Arsenault, Luce" },
  ),
  // The rest of the bill.
  ...roster(`
2 g | Violet Tackle Box | Lunenburg, NS | indie-rock,pop | Their single about a ferry that never comes was written on a ferry that was two hours late.
2 p | Oriel Batiste | Montréal, QC | r-and-b | Recorded her first EP in a stairwell for the reverb and has been looking for that stairwell in every venue since.
2 g | Sodium Lamps | Hamilton, ON | shoegaze | Three pedalboards wide and loud enough to be felt in the coat check.
2 g | The Understudies of Doom | Calgary, AB | metal | Riffs slow enough to count along with, and a singer who used to teach kindergarten.
2 p | Mireille Koffi | Gatineau, QC | global,pop | Sings in French, Ewe and English over highlife guitars and a drum machine from 1984.
2 g | Parking Lot Orchard | Fredericton, NB | folk,country | Four voices, one microphone and a pedal steel that does most of the talking.
2 p | DJ Loose Change | Winnipeg, MB | electronic | Plays house records at the wrong speed on purpose and is usually right.
2 g | Wet Cement Social | Saskatoon, SK | punk | Songs under two minutes, sets under twenty-five and opinions about everything.
2 p | Sable Etienne-Ross | Dartmouth, NS | hip-hop | Raps about the bridge toll, her grandmother's kitchen and the bus that skips her stop.
2 g | Phare Éteint | Rimouski, QC | experimental,indie-rock | A francophone post-rock quartet whose quiet parts are quieter than most rooms allow.
3 g | Mild Peril Committee | Kitchener, ON | indie-rock | Two guitarists who refuse on principle to play the same chord at the same time.
3 g | Bog Orchid | Corner Brook, NL | folk | Ballads about peat, weather and the cousins who moved to Alberta.
3 p | Tavish Onwuachi | Ottawa, ON | jazz,hip-hop | A drummer who leads from the kit and raps the bridge when the tune needs one.
3 g | Glass Bottom Boat Tour | Nanaimo, BC | pop | Soft rock for people who get seasick, with a keytar they are not embarrassed about.
3 g | Rust Belt Hymnal | Windsor, ON | country,folk | Hymns for closed factories, in three-part harmony over a baritone guitar.
3 p | Nadia Feroze | Mississauga, ON | pop,r-and-b | Writes her hooks in the family group chat and tests them on her cousins first.
3 g | Culvert | Moncton, NB | punk | A hardcore band of four line cooks who rehearse after the kitchen closes.
3 g | Thermal Underwear | Whitehorse, YT | indie-rock | Drove four days to get here and wrote half a record on the way.
3 p | Elodie Kowalczuk | Edmonton, AB | singer-songwriter | Fingerpicked songs about prairie highways, in English and Ukrainian.
3 g | Antler Economy | Prince George, BC | experimental,electronic | Contact microphones on a canoe paddle, run through a wall of delay.
3 g | The Second Mortgages | Barrie, ON | punk,pop | Pop punk about rent, by people who know to the dollar what theirs is.
3 p | Kofi Lamarre | Montréal, QC | hip-hop | Bilingual bars over beats he builds from his father's zouk records.
3 g | Slow Regatta | Mahone Bay, NS | shoegaze,pop | Dream pop at the pace of a sailboat with no wind.
3 g | Grain Elevator Disco | Brandon, MB | electronic,pop | A live disco trio with a real bass player and a cowbell budget.
3 p | Wilhelmina Sauvé | Trois-Rivières, QC | jazz | A vibraphonist who plays standards as if she had just found them in a drawer.
3 g | Tarp Season | Halifax, NS | indie-rock | Named after the months every roof in the city spends under blue plastic.
3 g | Ice Road Liturgy | Yellowknife, NT | metal | Black metal about the winter road, played by two brothers and a drum machine.
3 p | Benedetta Marchand | Sherbrooke, QC | singer-songwriter,folk | Piano songs with long titles and short endings.
3 g | Condo Fern | Burnaby, BC | pop,electronic | Bedroom pop made in a bedroom that is also the kitchen.
3 g | Shift Whistle | Glace Bay, NS | folk,punk | Mining songs played fast, with a fiddle where the lead guitar should be.
3 p | Idris Fontaine-Wells | North Preston, NS | r-and-b,hip-hop | A gospel-trained tenor who sings his own hooks and everyone else's.
3 g | Trottoir Mouillé | Québec City, QC | indie-rock,pop | Francophone garage pop that sounds like a wet pavement at closing time, as the name promises.
3 g | Pallet Jack | Oshawa, ON | punk,metal | A warehouse crew turned thrash band; the forklift is on the album cover.
3 p | Saoirse Okonkwo-Reid | St. John's, NL | folk,global | Plays a bodhrán and a talking drum in the same song and has no patience for categories.
3 g | Shelter Glass | Laval, QC | shoegaze | Four friends and a wall of chorus pedals bought with a pooled tax refund.
3 g | The Dental Plan | Moose Jaw, SK | indie-rock | Songs about benefits packages, delivered with total sincerity.
3 p | Zaynab Qureshi-Dubé | Cornwall, ON | electronic,experimental | Builds her sets from the voice memos her aunts leave her.
3 g | Brackwater Five | Shediac, NB | jazz,experimental | A free-jazz quintet with two baritone saxophones and no chairs.
3 g | Hayloft Radio | Antigonish, NS | country | Honky-tonk from a town with three fiddle teachers for every stoplight.
3 p | Lucien Obi-Gagnon | Timmins, ON | hip-hop | Northern Ontario rap about hockey billets and shift work.
3 g | Night Deposit | London, ON | r-and-b,electronic | A producer and a singer who met closing the same bank branch.
3 g | Jigging Machine | Burin, NL | punk,folk | Named after the gear on the boat all four of them worked on one summer.
3 p | Aurélie Kim-Landry | Bathurst, NB | pop,singer-songwriter | Piano pop sung in chiac, with a whistled solo in every other song.
3 g | Overpass Choir | Surrey, BC | hip-hop,r-and-b | Six voices and one beatmaker, with harmonies learned in two very different choirs.
3 g | Thaw Cycle | Iqaluit, NU | electronic,experimental | Slow techno built from recordings of sea ice breaking up in June.
4 g | Wet Mittens | Sault Ste. Marie, ON | indie-rock | Playing their first show outside Ontario, in a van borrowed from a hockey dad.
4 g | Split Peas | Yarmouth, NS | punk | Three teenagers and one very supportive mother at the merch table.
4 p | Odessa Vandermeer | Red Deer, AB | country,singer-songwriter | Writes about rodeo queens who quit.
4 g | Basement Humidifier | Halifax, NS | experimental | Tape loops, a contact microphone on a radiator and a great deal of patience.
4 g | The Tuesday Nurses | Brockville, ON | pop,indie-rock | Formed on a night shift that two of them still work.
4 p | Malachi Greaves-Paquette | Longueuil, QC | hip-hop | A battle rapper turned storyteller, with a full band behind him for the first time.
4 g | Gravel Run | Kamloops, BC | country,indie-rock | Alt-country with a drummer who learned on oil drums.
4 g | Milk Crate Altar | Sarnia, ON | punk,experimental | Queer hardcore with a saxophone and a strict policy of no encores.
4 p | Freya Lindqvist-Paul | Gimli, MB | folk | Lullabies from Iceland and the Interlake, on a tenor guitar.
4 g | Bait Shed Strings | Tignish, PE | folk,jazz | A string band that swings harder than the venue's insurance allows.
4 g | Missed Transfer | Dartmouth, NS | indie-rock,shoegaze | Wrote their whole EP at one bus stop, waiting for the number 10.
4 p | Imani Clarke-Bouchard | Halifax, NS | r-and-b,jazz | Sings neo-soul with an upright bass player she met at church.
4 g | Vinyl Siding | Amherst, NS | punk,pop | Power pop about small-town renovations and smaller-town breakups.
4 g | Aurora Parking | Fort McMurray, AB | electronic | Two shift workers who make ambient techno between rotations.
4 p | Tobias Rennick | Miramichi, NB | singer-songwriter,folk | River songs in an open tuning his grandfather taught him.
4 g | Heavy Duvet | Waterloo, ON | shoegaze,metal | Doomgaze is a real genre, they insist, and they brought the amplifiers to prove it.
4 g | Balcon Voisin | Chicoutimi, QC | pop,folk | Francophone folk-pop about the neighbours, who are in the band.
4 p | Chidera Maxwell-Aube | Ajax, ON | hip-hop,pop | Melodic rap written on the commuter train, with the station announcements left in.
4 g | Styrofoam Cathedral | Abbotsford, BC | experimental,metal | Noise rock through amplifiers they built out of church organ parts.
4 g | Sunday Flyers | Summerside, PE | indie-rock,pop | Jangle pop named after the grocery ads they deliver for gas money.
4 p | Ottoline Grey | Tofino, BC | singer-songwriter,pop | Surf-town ballads on a nylon-string guitar.
4 g | Quorum of Crows | Kenora, ON | metal | Sludge from the lake country, tuned down to A.
4 g | Tangent Line | Halifax, NS | jazz | Four graduates of the same jazz programme, finally playing what they like.
4 p | Yusra Haddad-Comeau | Clare, NS | global,folk | Oud and Acadian fiddle tunes, traded verse for verse.
4 g | Minor Hockey Parents | Estevan, SK | punk | Rink-side rage in ninety-second songs.
4 g | Soft Launch | Kelowna, BC | pop,electronic | A synth-pop duo who announce every song as their last.
4 p | Dashiell Okoye | Halifax, NS | hip-hop,jazz | A trumpet player who raps, or a rapper who plays trumpet, depending on the song.
4 g | Clothesline Telegraph | Twillingate, NL | folk,country | Kitchen-party tunes carried across three harbours.
4 g | Dial Tone Revival | St. Catharines, ON | indie-rock,punk | Garage rock recorded to an answering machine, on purpose.
4 p | Ravenna Sokolov | Winnipeg, MB | experimental,electronic | Plays a modified accordion through a modular synthesiser.
4 g | Aboiteau | Memramcook, NB | folk,experimental | Drones, fiddles and field recordings of the marsh, named for the old Acadian tide gates.
4 g | Customer Parking Only | Oakville, ON | punk,indie-rock | Suburban post-punk with a bassist who plays standing on her amplifier.
4 p | Linnea Abara | Prince Albert, SK | r-and-b,pop | Slow jams about long-distance bus rides.
4 g | Goodnight Dispatcher | New Glasgow, NS | country,folk | Trucker songs written by an actual dispatcher.
4 g | Paper Mill Sunset | Edmundston, NB | shoegaze,indie-rock | Reverb the colour of the evening sky over the mill.
4 p | Cosima Ferreira-Low | New Westminster, BC | jazz,r-and-b | A pianist who sings only when the song insists.
4 g | Flood the Ice | Trail, BC | punk,metal | Skate punk from a smelter town, with the rink's ice-maker on drums.
4 g | Bore Tide Drone | Maitland, NS | metal,experimental | Drone metal timed to the tide table; the set starts when the water turns.
4 p | Evander Whitlock-Sy | Stratford, PE | pop,r-and-b | Falsetto, finger snaps and a loop pedal he calls his band.
4 g | Stovetop Radio | Bonavista, NL | folk | Accordion singalongs learned from the kitchen wireless.
4 g | Highbeam Etiquette | Medicine Hat, AB | indie-rock,country | Twang and feedback from the sunniest town on the prairies.
4 p | Noémie Castonguay-Ali | Rouyn-Noranda, QC | electronic,pop | Produces club tracks on a laptop held together with hockey tape.
4 g | Spare Room Symphony | Halifax, NS | pop,experimental | Eleven members, one spare room and a rotating cast of borrowed horns.
4 g | Second Shift Revue | Welland, ON | r-and-b,jazz | An eight-piece soul revue made up of steelworkers' children.
4 p | Greta Nakashima-Boyle | Richmond, BC | singer-songwriter,experimental | Songs for voice, koto and a tape loop of the Fraser River.
`),
  // Conference speakers: not on the lineup.
  speaker(
    "marguerite-tolliver-ansah",
    "Marguerite Tolliver-Ansah",
    "Booking agent and founder of Longshore Booking, which has routed first tours for more than two hundred acts. She gives the opening keynote.",
  ),
  speaker(
    "callum-reyes-macisaac",
    "Callum Reyes-MacIsaac",
    "Owner of The Ballast Room, which he has kept open through two floods, one rezoning and a decade of rent increases.",
  ),
  speaker(
    "priya-sandhu-leclair",
    "Priya Sandhu-Leclair",
    "Entertainment lawyer who reads recording and publishing contracts for artists who cannot yet afford a lawyer.",
  ),
  speaker(
    "dov-abramson-kite",
    "Dov Abramson-Kite",
    "Mastering engineer at Kite Room Mastering. He has finished more than a thousand records, most of them mixed in bedrooms.",
  ),
  speaker(
    "ngozi-bellefleur",
    "Ngozi Bellefleur",
    "Director of South by Sou'wester since its third edition, and a former door person at four of its venues.",
  ),
  speaker(
    "thaddeus-whynot",
    "Thaddeus Whynot",
    "Tour manager with twenty years on the road between Victoria and St. John's, and a spreadsheet for every one of them.",
  ),
  speaker(
    "sunniva-paulsen-boyd",
    "Sunniva Paulsen-Boyd",
    "Programme officer at the Atlantic Sound Fund, where she reads about six hundred grant applications a year.",
  ),
  speaker(
    "iolanthe-chen",
    "Iolanthe Chen",
    "Music supervisor at Second Reel Sync. She places songs by independent artists in film and television.",
  ),
  speaker(
    "rafael-doucette-nkemelu",
    "Rafael Doucette-Nkemelu",
    "Programme director of Fog Radio 93.1, the community station that plays every act on this lineup at least once.",
  ),
  speaker(
    "bettina-kraus-oyelaran",
    "Bettina Kraus-Oyelaran",
    "Audiologist and former drummer. She runs a hearing clinic for working musicians.",
  ),
  speaker(
    "jasper-thibodeau-lin",
    "Jasper Thibodeau-Lin",
    "Founder of Pinhole Records, a label of three people that has released forty records from a shared office above a laundromat.",
  ),
  speaker(
    "anouk-marsolais",
    "Anouk Marsolais",
    "Publicist at Second Postcard PR and a former music editor of The Northend Dispatch.",
  ),
  // Not announced yet.
  {
    ref: "secret-headliner",
    kind: "group",
    name: "Secret headliner",
    rank: 1,
    status: "draft",
    image: false,
  },
];

const clock = (start: string, add: number) => {
  const [h = 0, m = 0] = start.split(":").map(Number);
  const total = h * 60 + m + add;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
};

const set = (
  day: number,
  start: string,
  minutes: number,
  place: string,
  who: string,
  more: Partial<DSession> = {},
): DSession => ({
  day,
  start,
  minutes,
  place,
  category: "sets",
  participants: [who],
  ...more,
});

/**
 * One room's bill for a night: the acts in the order they play, each for `minutes`, with a
 * quarter of an hour between two sets to change over.
 */
const bill = (
  day: number,
  place: string,
  start: string,
  minutes: number,
  acts: string,
  more: Partial<DSession> = {},
): DSession[] =>
  acts
    .split(" ")
    .map((who, i) => set(day, clock(start, i * (minutes + 15)), minutes, place, who, more));

/** The bars and clubs that are licensed: nobody under 19 comes in. */
const adults = { minimumAge: 19 };
/** A daytime show anyone can walk into, without a wristband. */
const free: Partial<DSession> = { category: "daytime", price: [0] };

const program = collect();
const { activity } = program;

const activityTypes: DActivityType[] = [
  {
    ref: "showcase",
    name: "Showcase",
    namePlural: "Showcases",
    sessionsName: "Nights",
    jsonSchema: {
      type: "object",
      properties: {
        presentedBy: { type: "string", title: "Presented by" },
      },
      additionalProperties: false,
    },
  },
  {
    ref: "keynote",
    name: "Keynote or interview",
    namePlural: "Keynotes and interviews",
    roles: [
      { key: "speaker", label: "Speaker" },
      { key: "interviewer", label: "Interviewer" },
    ],
  },
  {
    ref: "panel",
    name: "Panel",
    namePlural: "Panels",
    roles: [
      { key: "moderator", label: "Moderator" },
      { key: "speaker", label: "Speaker" },
    ],
  },
  {
    ref: "workshop",
    name: "Workshop",
    namePlural: "Workshops",
    jsonSchema: {
      type: "object",
      properties: {
        level: { type: "string", title: "Level", "x-odeon-translatable": true },
        bring: { type: "string", title: "Bring", "x-odeon-translatable": true },
      },
      additionalProperties: false,
    },
    roles: [{ key: "leader", label: "Led by" }],
  },
];

type Written = Omit<DActivity, "ref"> & { ref?: string };

const role = (key: string, ...refs: string[]) => refs.map((ref) => ({ ref, role: key }));
const acts = (refs: string) => refs.split(" ").map((ref) => ({ ref }));

/** A conference session at the hub: its activity, in one of the two rooms. */
const conference = (
  day: number,
  start: string,
  place: string,
  a: Written,
  more: Partial<DSession> = {},
): DSession => ({
  activities: [activity(a)],
  day,
  start,
  minutes: a.minutes ?? 60,
  place,
  category: "conference",
  ...more,
});

/** A night with several acts on one bill, presented as one show. */
const showcase = (
  day: number,
  start: string,
  place: string,
  a: Written,
  more: Partial<DSession> = {},
): DSession => ({
  activities: [activity({ type: "showcase", ...a })],
  day,
  start,
  minutes: a.minutes ?? 180,
  place,
  category: "showcases",
  ...more,
});

/** Given twice: once on the first conference day, once on the last. */
const mastering = (): Written => ({
  type: "workshop",
  title: "Mastering for people who mix in bedrooms",
  description:
    "Bring one finished mix on a USB stick. Dov Abramson-Kite plays four of them through the room's monitors and shows what he would change before mastering, and what he would leave alone. Loudness targets for streaming, explained without a single graph.",
  data: {
    level: { en: "Intermediate" },
    bring: { en: "One stereo mix, as a WAV file" },
  },
  minutes: 90,
  participants: role("leader", "dov-abramson-kite"),
  tags: ["recording"],
});

const ears = (): Written => ({
  type: "workshop",
  title: "Protect your ears",
  description:
    "A drummer turned audiologist on what a hundred shows a year does to hearing, and what stops it. Free hearing screenings after the session, and moulded earplugs at cost for anyone with an artist wristband.",
  data: { level: { en: "Everyone" } },
  minutes: 60,
  participants: role("leader", "bettina-kraus-oyelaran"),
  tags: ["wellbeing"],
});

const sessions: DSession[] = [
  // The showcase nights.
  showcase(0, "20:00", "net-loft", {
    title: "Opening night party",
    description:
      "Five acts, one warehouse and the first set of the festival. Kiosk Tropical play in the dark at midnight; before them, a live disco trio, the fastest MC in the North End and two sisters with a rack of synthesisers. DJ Loose Change plays between sets and after the last one.",
    data: { presentedBy: "Slackwater Brewing" },
    minutes: 300,
    minimumAge: 19,
    participants: acts(
      "grain-elevator-disco maya-vantage sister-ohm kiosk-tropical dj-loose-change",
    ),
    tags: ["electronic", "hip-hop"],
  }),
  showcase(0, "20:00", "pilot-light", {
    title: "Prairie wind",
    description:
      "Five acts from Manitoba and Saskatchewan in the smallest bar on the map: fingerpicked highway songs, lullabies on a tenor guitar, an accordion through a modular synthesiser and two bands who will be too loud for the room.",
    data: { presentedBy: "Longshore Booking" },
    minutes: 240,
    minimumAge: 19,
    participants: acts(
      "freya-lindqvist-paul elodie-kowalczuk ravenna-sokolov the-dental-plan wet-cement-social",
    ),
    tags: ["folk", "indie-rock"],
  }),
  showcase(1, "21:00", "brine", {
    title: "Pinhole Records night",
    description:
      "The label of three people and a spreadsheet brings four of its bands. Pony Thermostat headline; Sunday Flyers, Cassette Uncle and Lawnchair Senate play before them. The label's whole catalogue is on sale at the door, on vinyl and cassette.",
    data: { presentedBy: "Pinhole Records" },
    minutes: 240,
    minimumAge: 19,
    participants: acts("sunday-flyers cassette-uncle lawnchair-senate pony-thermostat"),
    tags: ["indie-rock", "pop"],
  }),
  showcase(2, "21:00", "rope-walk", {
    title: "Fog Radio presents: North End loud",
    description:
      "Five punk bands in a room built for sixty, broadcast live on 93.1. Three teenagers from Yarmouth open, Gutterglow close, and nobody plays for longer than half an hour.",
    data: { presentedBy: "Fog Radio 93.1" },
    minutes: 240,
    minimumAge: 19,
    participants: acts("split-peas milk-crate-altar culvert bad-lighthouse gutterglow"),
    tags: ["punk"],
  }),
  showcase(3, "20:30", "signal-hall", {
    title: "Acadie after dark",
    description:
      "An evening in French, from a century-old song with a foot-stomping board to synth-pop in chiac. Luce Arsenault opens, Bouée Rouge close, and in between an oud and a fiddle trade verses. All ages; the bar is at the back.",
    data: { presentedBy: "Atlantic Sound Fund" },
    minutes: 270,
    participants: acts(
      "luce-arsenault yusra-haddad-comeau aboiteau aurelie-kim-landry bouee-rouge",
    ),
    tags: ["folk", "pop", "global"],
  }),
  showcase(4, "14:00", "low-ceiling", {
    title: "Heavy harbour matinee",
    description:
      "Four metal bands before dinner, for everyone who cannot stay up or cannot get in at night. Doomgaze, sludge and black metal, then Dredge Choir in four-part harmony. All ages, free with or without a wristband, earplugs at the door.",
    minutes: 240,
    participants: acts("heavy-duvet quorum-of-crows hexwater dredge-choir"),
    tags: ["metal"],
  }),
  showcase(4, "20:00", "gantry", {
    title: "Closing night: last call at The Gantry",
    description:
      "The last night belongs to the city. Three Halifax and Lunenburg bands play the big room, Gull Street Brass march in from the street, and Marrow Season close the festival in the hall where they once sold coats at the door.",
    data: { presentedBy: "Longshore Credit Union" },
    minutes: 330,
    minimumAge: 19,
    participants: acts(
      "tarp-season the-fog-index violet-tackle-box gull-street-brass marrow-season",
    ),
    tags: ["indie-rock"],
  }),

  // The theatre: seated shows with a ticket of their own, a support act and doors.
  set(0, "21:00", 75, "halyard", "ines-calloway-roy", {
    ref: "ines-at-the-halyard",
    support: ["tobias-rennick"],
    doors: "20:00",
    price: [28, 42],
    availability: "onSale",
    tickets: true,
  }),
  set(1, "21:00", 80, "halyard", "thessaly-brandt-trio", {
    ref: "thessaly-at-the-halyard",
    label: "Live album recording",
    support: ["wilhelmina-sauve"],
    doors: "20:00",
    price: [32, 48],
    availability: "soldOut",
    tickets: true,
  }),
  set(2, "21:30", 90, "halyard", "tamsin-okoro-leduc", {
    ref: "tamsin-at-the-halyard",
    support: ["emeka-drummond"],
    doors: "20:30",
    price: [35, 55],
    availability: "fewLeft",
    tickets: true,
  }),
  set(3, "21:00", 80, "halyard", "salt-marsh-parliament", {
    ref: "salt-marsh-at-the-halyard",
    support: ["ashgrove-hours"],
    doors: "20:00",
    price: [28, 42],
    availability: "onSale",
    tickets: true,
  }),
  set(4, "20:30", 80, "halyard", "wren-abernathy-sims", {
    ref: "wren-at-the-halyard",
    support: ["rosalind-whitecap"],
    doors: "19:30",
    price: [30, 45],
    availability: "comingSoon",
    onSaleInDays: 5,
    tickets: true,
  }),

  // The headline sets of the big rooms, after the night's bill.
  set(1, "23:15", 60, "gantry", "marrow-season", adults),
  set(2, "23:15", 60, "gantry", "low-kestrel", adults),
  set(3, "23:15", 60, "gantry", "the-quiet-furnace", adults),
  set(3, "24:00", 90, "net-loft", "vesper-dynamo", { ...adults, label: "Live hardware set" }),
  // Two acts and no label: the session is named after both.
  {
    day: 2,
    start: "24:30",
    minutes: 90,
    place: "dory-club",
    category: "sets",
    participants: ["soft-tariff", "dj-loose-change"],
    minimumAge: 19,
  },
  // Called off the day before: it stays on the schedule, marked as cancelled.
  set(1, "19:00", 40, "chandlery", "condo-fern", { ...adults, cancelled: true }),
  // Moved to a date to be announced: it stays too, marked as postponed.
  set(0, "23:30", 45, "low-ceiling", "dredge-choir", { ...adults, postponed: true }),
  // Announced four days from now.
  set(4, "25:00", 60, "dory-club", "vesper-dynamo", {
    ...adults,
    label: "DJ set",
    publishInDays: 4,
  }),
  // The day is known, the time is not.
  { label: "Secret basement set", day: 3, place: "ballast-basement", category: "sets" },
  // Neither day nor time yet.
  { label: "Wristband holders' afterparty", place: "dory-club" },
  // Not public yet.
  set(4, "22:30", 60, "net-loft", "secret-headliner", { ...adults, status: "draft" }),

  // The first night, room by room.
  ...bill(0, "chandlery", "18:15", 40, "phosphor-aunties oriel-batiste", adults),
  ...bill(
    0,
    "ballast",
    "20:00",
    45,
    "mild-peril-committee glass-bottom-boat-tour nadia-feroze sodium-lamps",
    adults,
  ),
  ...bill(0, "lantern-hall", "20:00", 40, "bog-orchid thermal-underwear parking-lot-orchard"),
  ...bill(
    0,
    "dory-club",
    "22:00",
    45,
    "kofi-lamarre idris-fontaine-wells sable-etienne-ross",
    adults,
  ),
  ...bill(
    0,
    "brine",
    "20:30",
    40,
    "slow-regatta trottoir-mouille shelter-glass night-deposit",
    adults,
  ),
  ...bill(
    0,
    "rope-walk",
    "21:00",
    30,
    "the-second-mortgages ice-road-liturgy pallet-jack the-understudies-of-doom",
    adults,
  ),
  ...bill(
    0,
    "slackwater",
    "20:00",
    45,
    "rust-belt-hymnal shift-whistle saoirse-okonkwo-reid",
    adults,
  ),
  ...bill(0, "ferrywake", "20:00", 30, "bait-shed-strings ottoline-grey benedetta-marchand"),
  ...bill(0, "monkfish", "21:00", 45, "tavish-onwuachi brackwater-five mireille-koffi", adults),
  ...bill(0, "low-ceiling", "20:30", 40, "nine-volt-psalm octave-pilgrim phare-eteint", adults),
  // The second night, room by room.
  ...bill(1, "chandlery", "18:15", 40, "soft-launch", adults),
  ...bill(
    1,
    "gantry",
    "20:00",
    40,
    "dial-tone-revival evander-whitlock-sy highbeam-etiquette",
    adults,
  ),
  ...bill(
    1,
    "gantry-loft",
    "20:30",
    40,
    "paper-mill-sunset spare-room-symphony wet-mittens the-tuesday-nurses",
    adults,
  ),
  ...bill(
    1,
    "ballast",
    "20:00",
    45,
    "minor-hockey-parents customer-parking-only flood-the-ice jigging-machine",
    adults,
  ),
  ...bill(
    1,
    "ballast-basement",
    "21:00",
    30,
    "bore-tide-drone basement-humidifier vinyl-siding antler-economy",
    adults,
  ),
  ...bill(
    1,
    "net-loft",
    "20:00",
    45,
    "dashiell-okoye noemie-castonguay-ali zaynab-qureshi-dube lucien-obi-gagnon",
    adults,
  ),
  ...bill(
    1,
    "lantern-hall",
    "20:00",
    40,
    "clothesline-telegraph stovetop-radio greta-nakashima-boyle",
  ),
  ...bill(
    1,
    "pilot-light",
    "20:15",
    35,
    "goodnight-dispatcher odessa-vandermeer gravel-run hayloft-radio",
    adults,
  ),
  ...bill(
    1,
    "dory-club",
    "22:00",
    45,
    "linnea-abara second-shift-revue overpass-choir thaw-cycle",
    adults,
  ),
  ...bill(
    1,
    "rope-walk",
    "21:00",
    30,
    "styrofoam-cathedral bad-lighthouse hexwater gutterglow",
    adults,
  ),
  ...bill(
    1,
    "assembly",
    "20:00",
    30,
    "malachi-greaves-paquette missed-transfer chidera-maxwell-aube",
  ),
  ...bill(1, "ferrywake", "20:00", 30, "balcon-voisin aboiteau ines-calloway-roy"),
  ...bill(
    1,
    "monkfish",
    "21:00",
    45,
    "tangent-line cosima-ferreira-low imani-clarke-bouchard",
    adults,
  ),
  ...bill(1, "signal-hall", "20:30", 40, "yusra-haddad-comeau maya-vantage bouee-rouge"),
  ...bill(
    1,
    "velvet-barnacle",
    "21:30",
    35,
    "phosphor-aunties emeka-drummond gull-street-brass",
    adults,
  ),
  ...bill(
    1,
    "low-ceiling",
    "20:30",
    40,
    "ravenna-sokolov sodium-lamps the-understudies-of-doom wet-cement-social",
    adults,
  ),
  // The third night, room by room.
  ...bill(2, "chandlery", "18:15", 40, "aurora-parking thaw-cycle", adults),
  ...bill(
    2,
    "gantry",
    "20:00",
    40,
    "malachi-greaves-paquette imani-clarke-bouchard chidera-maxwell-aube",
    adults,
  ),
  ...bill(
    2,
    "ballast",
    "20:00",
    45,
    "wet-mittens the-tuesday-nurses missed-transfer vinyl-siding",
    adults,
  ),
  ...bill(
    2,
    "ballast-basement",
    "21:00",
    30,
    "styrofoam-cathedral quorum-of-crows minor-hockey-parents customer-parking-only",
    adults,
  ),
  ...bill(2, "net-loft", "20:00", 45, "balcon-voisin soft-launch evander-whitlock-sy", adults),
  ...bill(2, "lantern-hall", "20:00", 40, "freya-lindqvist-paul bait-shed-strings tobias-rennick"),
  ...bill(
    2,
    "pilot-light",
    "20:15",
    35,
    "ottoline-grey clothesline-telegraph stovetop-radio greta-nakashima-boyle",
    adults,
  ),
  ...bill(2, "dory-club", "22:00", 45, "dashiell-okoye noemie-castonguay-ali", adults),
  ...bill(
    2,
    "brine",
    "20:30",
    40,
    "heavy-duvet sunday-flyers dial-tone-revival linnea-abara",
    adults,
  ),
  ...bill(2, "assembly", "20:00", 30, "basement-humidifier flood-the-ice highbeam-etiquette"),
  ...bill(
    2,
    "slackwater",
    "20:00",
    45,
    "odessa-vandermeer gravel-run goodnight-dispatcher",
    adults,
  ),
  ...bill(
    2,
    "barrel-room",
    "21:00",
    40,
    "tangent-line cosima-ferreira-low thessaly-brandt-trio",
    adults,
  ),
  ...bill(2, "ferrywake", "20:00", 30, "ashgrove-hours luce-arsenault salt-marsh-parliament"),
  ...bill(2, "monkfish", "21:00", 45, "second-shift-revue wilhelmina-sauve oriel-batiste", adults),
  ...bill(2, "signal-hall", "20:30", 40, "spare-room-symphony cassette-uncle pony-thermostat"),
  // The fourth night, room by room.
  ...bill(3, "gantry", "20:00", 40, "tarp-season trottoir-mouille pallet-jack", adults),
  ...bill(
    3,
    "gantry-loft",
    "20:30",
    40,
    "slow-regatta condo-fern shelter-glass the-dental-plan",
    adults,
  ),
  ...bill(
    3,
    "ballast",
    "20:00",
    45,
    "split-peas milk-crate-altar paper-mill-sunset the-fog-index",
    adults,
  ),
  ...bill(3, "net-loft", "20:00", 45, "kofi-lamarre grain-elevator-disco overpass-choir", adults),
  ...bill(3, "lantern-hall", "20:00", 40, "benedetta-marchand shift-whistle saoirse-okonkwo-reid"),
  ...bill(
    3,
    "pilot-light",
    "20:15",
    35,
    "rosalind-whitecap bog-orchid wren-abernathy-sims parking-lot-orchard",
    adults,
  ),
  ...bill(
    3,
    "dory-club",
    "22:00",
    45,
    "zaynab-qureshi-dube lucien-obi-gagnon night-deposit",
    adults,
  ),
  ...bill(
    3,
    "brine",
    "20:30",
    40,
    "idris-fontaine-wells lawnchair-senate mild-peril-committee violet-tackle-box",
    adults,
  ),
  ...bill(3, "slackwater", "20:00", 45, "hayloft-radio thermal-underwear jigging-machine", adults),
  ...bill(3, "barrel-room", "21:00", 40, "brackwater-five nine-volt-psalm octave-pilgrim", adults),
  ...bill(3, "ferrywake", "20:00", 30, "freya-lindqvist-paul elodie-kowalczuk rust-belt-hymnal"),
  ...bill(3, "monkfish", "21:00", 45, "sister-ohm nadia-feroze kiosk-tropical", adults),
  ...bill(
    3,
    "velvet-barnacle",
    "21:30",
    35,
    "tavish-onwuachi glass-bottom-boat-tour mireille-koffi",
    adults,
  ),
  ...bill(
    3,
    "low-ceiling",
    "20:30",
    40,
    "bore-tide-drone ice-road-liturgy culvert antler-economy",
    adults,
  ),
  // The last night, room by room.
  ...bill(4, "chandlery", "18:15", 40, "soft-tariff aurelie-kim-landry", adults),
  ...bill(
    4,
    "ballast",
    "20:00",
    45,
    "the-second-mortgages culvert phare-eteint wet-cement-social",
    adults,
  ),
  ...bill(
    4,
    "ballast-basement",
    "21:00",
    30,
    "ice-road-liturgy pallet-jack jigging-machine the-understudies-of-doom",
    adults,
  ),
  ...bill(4, "net-loft", "20:00", 45, "aurora-parking sable-etienne-ross", adults),
  ...bill(
    4,
    "pilot-light",
    "20:15",
    35,
    "luce-arsenault rust-belt-hymnal elodie-kowalczuk benedetta-marchand",
    adults,
  ),
  ...bill(
    4,
    "dory-club",
    "22:00",
    45,
    "grain-elevator-disco oriel-batiste dj-loose-change",
    adults,
  ),
  ...bill(
    4,
    "brine",
    "20:30",
    40,
    "glass-bottom-boat-tour nadia-feroze thermal-underwear sodium-lamps",
    adults,
  ),
  ...bill(
    4,
    "rope-walk",
    "21:00",
    30,
    "split-peas milk-crate-altar vinyl-siding minor-hockey-parents",
    adults,
  ),
  ...bill(4, "assembly", "20:00", 30, "mild-peril-committee antler-economy kofi-lamarre"),
  ...bill(4, "slackwater", "20:00", 45, "bog-orchid trottoir-mouille parking-lot-orchard", adults),
  ...bill(4, "signal-hall", "20:30", 40, "condo-fern idris-fontaine-wells mireille-koffi"),
  // Free in the daytime: in-store sets at the record shop, and an afternoon at the brewery.
  ...bill(1, "tin-whistle", "13:00", 30, "soft-launch dashiell-okoye", free),
  ...bill(2, "tin-whistle", "13:00", 30, "wet-mittens the-tuesday-nurses", free),
  ...bill(3, "tin-whistle", "13:00", 30, "tarp-season shift-whistle", free),
  ...bill(4, "tin-whistle", "13:00", 30, "violet-tackle-box sable-etienne-ross", free),
  ...bill(4, "slackwater", "15:00", 40, "tavish-onwuachi wilhelmina-sauve brackwater-five", free),

  // The conference, in the daytime at the hub.
  {
    label: "Wristband pickup opens",
    day: 0,
    start: "12:00",
    minutes: 30,
    place: "wristbands",
  },
  conference(1, "10:00", "chart-room", {
    type: "keynote",
    title: "Opening keynote: Small rooms, long careers",
    description:
      "Marguerite Tolliver-Ansah has routed first tours for two hundred acts, and most of them are still playing. She makes the case for the room of a hundred and fifty people: what it teaches, what it pays, and why the bands who skip it do not last.",
    minutes: 45,
    participants: role("speaker", "marguerite-tolliver-ansah"),
    tags: ["touring", "scenes"],
  }),
  conference(1, "11:00", "chart-room", {
    type: "panel",
    title: "Who pays for a forty-minute set?",
    description:
      "A venue owner, a booking agent and a band put one night's numbers on the screen: the door, the bar, the sound engineer, the guarantee. Where the money of a club show goes, and what a fair deal looks like for an act nobody has heard of yet.",
    minutes: 60,
    participants: [
      ...role("moderator", "anouk-marsolais"),
      ...role("speaker", "callum-reyes-macisaac", "marguerite-tolliver-ansah", "gutterglow"),
    ],
    tags: ["money"],
  }),
  conference(1, "11:00", "engine-room", mastering()),
  conference(1, "14:00", "chart-room", {
    type: "panel",
    title: "Touring a country this wide",
    description:
      "It is 7,000 kilometres from Victoria to St. John's, with one ferry at each end. A tour manager and two bands who have just driven most of it talk about routing, winter, van repairs and the long empty stretch north of Lake Superior.",
    minutes: 60,
    participants: [
      ...role("moderator", "thaddeus-whynot"),
      ...role("speaker", "the-quiet-furnace", "phosphor-aunties", "marguerite-tolliver-ansah"),
    ],
    tags: ["touring"],
  }),
  conference(1, "14:00", "engine-room", {
    type: "workshop",
    title: "Read your first contract",
    description:
      "Priya Sandhu-Leclair goes through a real recording agreement, with the names removed, clause by clause. Term, territory, recoupment and the three sentences you should never sign. Bring a contract of your own if you have one; she will read as many as time allows.",
    data: { level: { en: "Beginner" }, bring: { en: "Any contract you have been sent" } },
    minutes: 90,
    participants: role("leader", "priya-sandhu-leclair"),
    tags: ["money"],
  }),
  conference(1, "15:30", "chart-room", {
    type: "panel",
    title: "Grants without tears",
    description:
      "Public funding pays for a large share of the records made in this country, and most first applications are refused for the same four reasons. A programme officer, a label founder and an artist who has been funded three times explain them.",
    minutes: 60,
    participants: [
      ...role("moderator", "ngozi-bellefleur"),
      ...role("speaker", "sunniva-paulsen-boyd", "jasper-thibodeau-lin", "ines-calloway-roy"),
    ],
    tags: ["money"],
  }),
  conference(2, "10:30", "chart-room", {
    type: "panel",
    title: "Getting a song on screen",
    description:
      "A music supervisor plays five scenes and the songs that nearly made them. What a sync licence pays, why instrumentals matter, how to label your files, and how a song by an unknown band ends up over the closing credits.",
    minutes: 60,
    participants: [
      ...role("moderator", "priya-sandhu-leclair"),
      ...role("speaker", "iolanthe-chen", "octave-pilgrim", "jasper-thibodeau-lin"),
    ],
    tags: ["money", "press"],
  }),
  conference(2, "10:30", "engine-room", {
    type: "workshop",
    title: "Advance a show: the one-page tech rider",
    description:
      "Thaddeus Whynot's method for the email that goes to a venue two weeks before the show. Stage plot, input list, load-in time and the question about parking that saves an hour. You leave with a rider for your own band.",
    data: { level: { en: "Beginner" }, bring: { en: "A laptop, or a pencil" } },
    minutes: 75,
    participants: role("leader", "thaddeus-whynot"),
    tags: ["touring"],
  }),
  conference(2, "13:00", "chart-room", {
    type: "keynote",
    title: "In conversation: Tamsin Okoro-Leduc",
    description:
      "Before her theatre show, Tamsin Okoro-Leduc talks with Rafael Doucette-Nkemelu about producing her own records, writing in three languages and turning down the first two deals she was offered.",
    minutes: 60,
    participants: [
      ...role("speaker", "tamsin-okoro-leduc"),
      ...role("interviewer", "rafael-doucette-nkemelu"),
    ],
    tags: ["recording", "scenes"],
  }),
  conference(2, "13:00", "engine-room", ears()),
  conference(2, "14:30", "chart-room", {
    type: "panel",
    title: "Radio still breaks bands",
    description:
      "Community and campus radio play more new music by local artists than any playlist does. A programme director, a publicist and an MC whose first single was a volunteer host's pick of the week explain how to get a record to the people who choose.",
    minutes: 60,
    participants: [
      ...role("moderator", "anouk-marsolais"),
      ...role("speaker", "rafael-doucette-nkemelu", "maya-vantage", "jasper-thibodeau-lin"),
    ],
    tags: ["press"],
  }),
  conference(2, "14:30", "engine-room", {
    type: "workshop",
    title: "Write the grant in ninety minutes",
    description:
      "A working session with a programme officer of the Atlantic Sound Fund. You bring a project, you leave with a budget, a timeline and the first paragraph. Twenty places, and the application deadline is three weeks after the festival.",
    data: { level: { en: "Beginner" }, bring: { en: "A laptop and one project in mind" } },
    minutes: 90,
    participants: role("leader", "sunniva-paulsen-boyd"),
    tags: ["money"],
  }),
  conference(2, "16:00", "chart-room", {
    type: "panel",
    title: "All ages or nothing",
    description:
      "Every musician on this lineup saw a first show somewhere, and for most it was a hall with no bar. Why all-ages rooms close, what a liquor licence does to a door policy, and how four venues at this festival let teenagers in.",
    minutes: 60,
    participants: [
      ...role("moderator", "ngozi-bellefleur"),
      ...role("speaker", "callum-reyes-macisaac", "split-peas", "bad-lighthouse"),
    ],
    tags: ["scenes"],
  }),
  conference(3, "10:30", "chart-room", {
    type: "panel",
    title: "Your label is three people and a spreadsheet",
    description:
      "Pressing five hundred records takes five months and costs more than the recording did. The founder of Pinhole Records and two of its bands open the spreadsheet: manufacturing, distribution, postage, and when a small label is worth more than doing it alone.",
    minutes: 60,
    participants: [
      ...role("moderator", "iolanthe-chen"),
      ...role("speaker", "jasper-thibodeau-lin", "pony-thermostat", "cassette-uncle"),
    ],
    tags: ["money", "recording"],
  }),
  conference(3, "11:00", "engine-room", mastering()),
  conference(3, "13:00", "chart-room", {
    type: "keynote",
    title: "In conversation: The Quiet Furnace on ten years in a van",
    description:
      "Four vans, eleven hundred shows and one line-up change. The Quiet Furnace talk with Anouk Marsolais about staying a band, splitting the money evenly and the tour they should have cancelled.",
    minutes: 60,
    participants: [
      ...role("speaker", "the-quiet-furnace"),
      ...role("interviewer", "anouk-marsolais"),
    ],
    tags: ["touring", "wellbeing"],
  }),
  conference(
    3,
    "15:00",
    "engine-room",
    {
      type: "workshop",
      title: "Press kit clinic",
      description:
        "Fifteen minutes each with a publicist: your biography, your photo and the first line of your email. Anouk Marsolais's colleagues at Second Postcard PR say what they would cut and what a music editor reads first. Twelve places, booked at the info desk.",
      data: { level: { en: "Everyone" }, bring: { en: "Your biography, printed" } },
      minutes: 90,
      participants: role("leader", "anouk-marsolais"),
      tags: ["press"],
    },
    { availability: "fewLeft" },
  ),
  conference(3, "14:30", "chart-room", {
    type: "panel",
    title: "Sober on tour, well on tour",
    description:
      "Paid in drink tickets, asleep at four, driving at nine. Three musicians and a tour manager on what keeps a band well on the road: sleep, food, money, saying no, and who to call when it stops being fun.",
    minutes: 60,
    participants: [
      ...role("moderator", "bettina-kraus-oyelaran"),
      ...role("speaker", "thaddeus-whynot", "wren-abernathy-sims", "low-kestrel"),
    ],
    tags: ["wellbeing", "touring"],
  }),
  conference(3, "13:00", "engine-room", ears()),
  conference(3, "16:00", "chart-room", {
    type: "keynote",
    title: "Closing keynote: What a city owes its venues",
    description:
      "The festival's director and the owner of The Ballast Room on noise by-laws, rent, the rooms the city has lost since the first edition and the two it has gained. With a proposal for the city council, which is invited.",
    minutes: 45,
    participants: role("speaker", "ngozi-bellefleur", "callum-reyes-macisaac"),
    tags: ["scenes"],
  }),
  conference(
    4,
    "11:00",
    "ferrywake",
    {
      type: "workshop",
      title: "Songwriting circle",
      description:
        "Ines Calloway-Roy and Luce Arsenault each play a song they have not finished and ask the room what is wrong with it. Then it is your turn. Bring an instrument and one verse; listeners are welcome too.",
      data: { level: { en: "Everyone" }, bring: { en: "An instrument and one unfinished song" } },
      minutes: 90,
      participants: role("leader", "ines-calloway-roy", "luce-arsenault"),
      tags: ["recording", "scenes"],
    },
    { price: [0] },
  ),
  {
    label: "Conference mixer",
    day: 1,
    start: "17:00",
    minutes: 90,
    place: "annex",
    category: "conference",
  },
];

const places: DPlace[] = [
  {
    ref: "gantry",
    kind: "venue",
    name: "The Gantry",
    description:
      "The biggest room of the festival: a former shipping hall for 900 people standing, with a balcony on three sides. 19 and over.",
    at: [44.6502, -63.5771],
  },
  {
    ref: "gantry-loft",
    kind: "room",
    parent: "gantry",
    name: "Gantry Loft",
    description:
      "Up the iron stairs from the main hall: 150 people, a low stage and the best sound of any small room in town. 19 and over.",
    at: [44.65028, -63.57722],
  },
  {
    ref: "ballast",
    kind: "venue",
    name: "The Ballast Room",
    description:
      "A rock club for 450 with a sticky floor and a stage at exactly the right height. Open since long before the festival. 19 and over.",
    at: [44.6468, -63.5741],
  },
  {
    ref: "ballast-basement",
    kind: "room",
    parent: "ballast",
    name: "Ballast Basement",
    description:
      "Under the club, down a stair of its own: 120 people, a ceiling you can touch and no stage at all. 19 and over.",
    at: [44.64672, -63.57418],
  },
  {
    ref: "net-loft",
    kind: "venue",
    name: "The Net Loft",
    description:
      "A waterfront warehouse for 700 where fishing nets were once mended. Concrete floor, a very large sound system and the opening night party. 19 and over.",
    at: [44.6449, -63.5698],
  },
  {
    ref: "halyard",
    kind: "venue",
    name: "Halyard Theatre",
    description:
      "A seated theatre of 600 red velvet seats with a balcony. Shows here have a ticket of their own, with a discount for wristband holders. All ages.",
    at: [44.6441, -63.5762],
  },
  {
    ref: "lantern-hall",
    kind: "venue",
    name: "St. Alder's Lantern Hall",
    description:
      "A church hall for 300 with a sprung wooden floor and a tea urn. No bar, all ages, and the best place to see a band before anyone else has.",
    at: [44.6425, -63.5801],
  },
  {
    ref: "pilot-light",
    kind: "venue",
    name: "Pilot Light",
    description:
      "A bar for 120 with a stage in the window, so the street can watch too. Songwriters and country bands. 19 and over.",
    at: [44.6478, -63.5752],
  },
  {
    ref: "dory-club",
    kind: "venue",
    name: "Dory Club",
    description:
      "A basement dance club for 200, open until two. Electronic music, hip-hop and a strict rule about no photographs on the dance floor. 19 and over.",
    at: [44.6459, -63.5729],
  },
  {
    ref: "brine",
    kind: "venue",
    name: "Brine Social Club",
    description:
      "A North End club for 250 with booths along one wall and a disco ball nobody remembers installing. 19 and over.",
    at: [44.6537, -63.5818],
  },
  {
    ref: "rope-walk",
    kind: "venue",
    name: "The Rope Walk",
    description:
      "A long, narrow bar for 150, named after the rope works that stood here. Punk and metal, cash and cards. 19 and over.",
    at: [44.6549, -63.5829],
  },
  {
    ref: "assembly",
    kind: "venue",
    name: "Northend Assembly",
    description:
      "A volunteer-run space for 180 in a former print shop. No alcohol, all ages, pay what you can for anyone without a wristband.",
    at: [44.6571, -63.5893],
  },
  {
    ref: "slackwater",
    kind: "venue",
    name: "Slackwater Brewing",
    description:
      "A brewery taproom for 200, with the stage between the fermentation tanks. Free afternoon shows on the last day. 19 and over after 20:00.",
    at: [44.6586, -63.5921],
  },
  {
    ref: "barrel-room",
    kind: "room",
    parent: "slackwater",
    name: "Barrel Room",
    description:
      "Behind the taproom, among the oak barrels: 80 seats for quiet and strange music. 19 and over.",
    at: [44.65868, -63.59225],
  },
  {
    ref: "tin-whistle",
    kind: "venue",
    name: "Tin Whistle Records",
    description:
      "A record shop that clears its bins away for free in-store sets every afternoon. Sixty people at most, all ages, no wristband needed.",
    at: [44.6451, -63.5936],
  },
  {
    ref: "ferrywake",
    kind: "venue",
    name: "Ferrywake Café",
    description:
      "A café of 50 chairs where the acts play without amplification and the espresso machine is switched off during songs. All ages.",
    at: [44.6436, -63.5838],
  },
  {
    ref: "monkfish",
    kind: "venue",
    name: "Monkfish Lounge",
    description:
      "A jazz bar for 110 with table service and a grand piano that is tuned every afternoon of the festival. 19 and over.",
    at: [44.6471, -63.5763],
  },
  {
    ref: "chandlery",
    kind: "venue",
    name: "The Chandlery Rooftop",
    description:
      "Six floors up, facing the harbour: sunset sets for 150 people before the clubs open. Closed in high wind or rain. 19 and over.",
    at: [44.6487, -63.5731],
  },
  {
    ref: "signal-hall",
    kind: "venue",
    name: "Old Signal Hall",
    description:
      "A community hall for 350 with a proscenium stage and a balcony. All ages, with a licensed bar at the back for those with the right wristband.",
    at: [44.6522, -63.5797],
  },
  {
    ref: "velvet-barnacle",
    kind: "venue",
    name: "The Velvet Barnacle",
    description:
      "A cocktail bar for 90 with a corner stage and very low lighting. R&B, jazz and singers who do not need a microphone. 19 and over.",
    at: [44.6446, -63.5747],
  },
  {
    ref: "low-ceiling",
    kind: "venue",
    name: "Low Ceiling",
    description:
      "A basement for 130 that is exactly what it says. The loudest room of the festival; earplugs are free at the door. 19 and over at night.",
    at: [44.6541, -63.5856],
  },
  {
    ref: "annex",
    kind: "venue",
    name: "The Customs Annex",
    description:
      "The festival's hub in the daytime: the conference, the wristband desk, a café and tables to work at. Open from 09:30 to 18:00, all ages.",
    at: [44.6492, -63.5748],
  },
  {
    ref: "chart-room",
    kind: "room",
    parent: "annex",
    name: "Chart Room",
    description: "The hub's main room, on the ground floor: 180 seats for keynotes and panels.",
    at: [44.64925, -63.57488],
  },
  {
    ref: "engine-room",
    kind: "room",
    parent: "annex",
    name: "Engine Room",
    description: "The workshop room on the first floor, by lift or stairs: tables for 40.",
    at: [44.64915, -63.57472],
  },
  // Points of interest.
  {
    ref: "wristbands",
    kind: "poi",
    parent: "annex",
    name: "Wristband pickup",
    description:
      "In the lobby of The Customs Annex, from noon on the first day, then 09:30 to 22:00. Bring your order and a piece of photo identification.",
    at: [44.6491, -63.5746],
    tags: ["services"],
  },
  {
    ref: "info-desk",
    kind: "poi",
    name: "Festival info desk",
    description:
      "A kiosk on the square, open from 12:00 to 01:00: printed schedules, lost property, earplugs and directions.",
    at: [44.6483, -63.5756],
    tags: ["services"],
  },
  {
    ref: "night-kitchen",
    kind: "poi",
    name: "Night Kitchen Lane",
    description:
      "Six food stalls in a lane between the downtown venues, open from 21:00 to 03:00 every night of the festival.",
    at: [44.6463, -63.575],
    tags: ["food"],
  },
  {
    ref: "transit",
    kind: "poi",
    name: "Ferry terminal and bus hub",
    description:
      "The harbour ferry and most bus routes stop here. During the festival the last ferry leaves at 02:30 and the night shuttle runs to the North End every 20 minutes.",
    at: [44.6494, -63.5716],
    tags: ["services"],
  },
  {
    ref: "access-gantry",
    kind: "poi",
    parent: "gantry",
    name: "Step-free entrance, The Gantry",
    description:
      "The side door on the lane, with a ramp and a lift to the balcony. Ring the bell: a volunteer answers from 19:30.",
    at: [44.65012, -63.57735],
    tags: ["access"],
  },
  {
    ref: "access-lantern",
    kind: "poi",
    parent: "lantern-hall",
    name: "Step-free entrance, Lantern Hall",
    description:
      "Through the garden gate on the south side: level access to the hall and an accessible washroom.",
    at: [44.64242, -63.58025],
    tags: ["access"],
  },
  {
    ref: "quiet-room",
    kind: "poi",
    name: "Quiet room and harm reduction",
    description:
      "A calm room with water, seats and trained volunteers, open from 20:00 to 03:00. No questions asked.",
    at: [44.653, -63.5808],
    tags: ["services"],
  },
  {
    // Not confirmed with the building yet.
    ref: "coat-check",
    kind: "poi",
    name: "Central coat check",
    tags: ["services"],
    status: "draft",
  },
];

const POI_ICONS: Record<string, NonNullable<DMapFeature["icon"]>> = {
  wristbands: "tickets",
  "info-desk": "info",
  "night-kitchen": "food",
  transit: "transport",
  "access-gantry": "accessibility",
  "access-lantern": "accessibility",
  "quiet-room": "firstAid",
};
const BIG_ROOMS = ["gantry", "net-loft", "halyard", "annex"];

/** A point for every venue and point of interest that has coordinates and is public. */
const placePoints: DMapFeature[] = places.flatMap((p): DMapFeature[] => {
  if (!p.at || p.kind === "room" || p.status === "draft") return [];
  const [latitude, longitude] = p.at;
  return [
    {
      shape: "point",
      points: [[longitude, latitude]],
      target: `place:${p.ref}`,
      icon: p.kind === "poi" ? (POI_ICONS[p.ref] ?? "pin") : "venue",
      ...(BIG_ROOMS.includes(p.ref) ? { size: "l" as const } : {}),
      ...(p.kind === "poi" && p.parent ? { size: "s" as const, minZoom: 14 } : {}),
    },
  ];
});

export const city = (): Dataset => ({
  key: "city",
  event: {
    name: "South by Sou'wester",
    slug: "south-by-souwester",
    country: "CA",
    city: "Halifax",
    links: [
      "https://southbysouwester.example",
      "https://social.example/southbysouwester",
      "https://video.example/southbysouwester",
    ],
    defaultLocale: "en",
    enabledLocales: ["en"],
  },
  edition: {
    timeZone: "America/Halifax",
    days: 5,
    dayStartsAt: "06:00",
    tickets: "https://tickets.example/south-by-souwester",
    playlist: "https://music.example/playlists/south-by-souwester",
  },
  // White paper, black ink and the yellow of an oilskin, the hat's own colours: what is pressed
  // is yellow, and a band of the accent colour is black with yellow words.
  look: {
    colors: {
      background: "#ffffff",
      surface: "#f3f2ee",
      surfaceRaised: "#ffffff",
      border: "#d8d6cf",
      text: "#101012",
      muted: "#5d5c58",
      primary: "#ffc61a",
      onPrimary: "#101012",
      accent: "#101012",
      onAccent: "#ffc61a",
    },
    radius: "none",
    fonts: { display: "archivoBlack", body: "inter" },
    logo: "wide",
    wideHeader: true,
    density: "compact",
    // A sou'wester, the oilskin hat with the long brim behind, in the rain it is made for. It
    // keeps its own colours on white and on yellow: a yellow crown, the rest in black.
    mark: () =>
      `<path d="M34 62c-3-22 8-36 23-36 14 0 23 12 22 32z" fill="#ffc61a" stroke="#101012" stroke-width="4" stroke-linejoin="round"/>` +
      `<path d="M4 90c4-18 20-30 42-33 16-2 32-6 48-2-6 10-18 12-34 14-22 3-38 8-56 21z" fill="#101012"/>` +
      `<path d="M57 28c-5 10-8 19-9 28M57 28c5 9 8 17 9 26" fill="none" stroke="#101012" stroke-width="2.5" stroke-linecap="round"/>` +
      `<path d="M24 8l-7 16M42 4l-4 9M88 10l-5 12M12 34l-4 9" stroke="#101012" stroke-width="5" stroke-linecap="round" opacity=".55"/>`,
  },
  // A home of words more than pictures, as a gig poster: footage of a club crowd behind the
  // opening, the wristband on a band of the accent colour, the prices, then names in a list.
  hero: {
    style: "video",
    picture: "place:dory-club",
    video: {
      file: "https://videos.pexels.com/video-files/2022395/2022395-hd_1920_1080_30fps.mp4",
      page: "people-having-fun-at-a-concert-2022395",
    },
    shade: "medium",
    line: "120 acts. 20 rooms. 5 nights.",
    text: "One wristband opens every door.",
  },
  home: [
    { part: "now" },
    { part: "countdown", variant: "inline" },
    {
      part: "text",
      variant: "centered",
      heading: "One wristband, every door",
      body: "About 120 acts play short sets in some twenty rooms, most of them for the first time in Halifax. Bring a hat. The queues are outdoors.",
      band: "accent",
      button: { label: "How wristbands work", to: "article:how-wristbands-work" },
    },
    {
      part: "tickets",
      heading: "Tickets",
      text: "Daytime shows are free, with or without a wristband.",
      items: [
        {
          name: "Festival wristband",
          description: "All five nights, every room.",
          price: 185,
          highlight: true,
        },
        { name: "One night", description: "Every room, from doors to last call.", price: 55 },
        {
          name: "Conference badge",
          description: "The wristband, and three days of panels and workshops.",
          price: 260,
        },
      ],
    },
    { part: "lineup", variant: "list", limit: 24 },
    {
      part: "columns",
      band: "surface",
      parts: [{ part: "whatsOn" }, { part: "news", variant: "list" }],
    },
    {
      part: "gallery",
      heading: "The rooms",
      variant: "grid",
      pictures: [
        { key: "place:halyard", caption: "Halyard Theatre" },
        { key: "place:lantern-hall", caption: "St. Alder's Lantern Hall" },
        { key: "place:rope-walk", caption: "The Rope Walk" },
        { key: "place:brine", caption: "Brine Social Club" },
        { key: "place:tin-whistle", caption: "Tin Whistle Records" },
        { key: "place:signal-hall", caption: "Old Signal Hall" },
        { key: "place:velvet-barnacle", caption: "The Velvet Barnacle" },
        { key: "place:pilot-light", caption: "Pilot Light" },
      ],
    },
    { part: "activities" },
    {
      part: "cards",
      heading: "After the last set",
      variant: "grid",
      items: [
        {
          ref: "eats",
          picture: "late-night-eats:slice-of-fog",
          heading: "Late-night eats",
          body: "Six places to eat when the last set is over.",
          to: "collection:late-night-eats",
          label: "See where to eat",
        },
        {
          ref: "home",
          picture: "article:getting-home",
          heading: "Getting home",
          body: "The night shuttle and the last ferry both run until 02:30.",
          to: "article:getting-home",
          label: "Read how",
        },
      ],
    },
    { part: "promo" },
    { part: "map" },
    { part: "links" },
    { part: "partners", variant: "tiers" },
  ],
  tabs: { places: true, icons: { lineup: "microphone", schedule: "clock" } },
  footer:
    "South by Sou'wester is run by a non-profit society and about 300 volunteers. Every act is paid.",
  lineup: { tagKind: "genre", label: "Genre", preview: ["indie-rock", "hip-hop", "electronic"] },
  activityFilters: [{ kind: "topic", label: "Topic" }],
  pastEdition: {
    lineup: [
      "marrow-season",
      "the-quiet-furnace",
      "ines-calloway-roy",
      "salt-marsh-parliament",
      "gutterglow",
      "octave-pilgrim",
      "bad-lighthouse",
      "the-fog-index",
      "maya-vantage",
      "ashgrove-hours",
      "gull-street-brass",
      "luce-arsenault",
      "violet-tackle-box",
      "sable-etienne-ross",
      "parking-lot-orchard",
      "tarp-season",
      "culvert",
      "shift-whistle",
      "idris-fontaine-wells",
      "hayloft-radio",
      "brackwater-five",
      "basement-humidifier",
      "imani-clarke-bouchard",
      "tangent-line",
      "spare-room-symphony",
    ],
  },
  currency: "CAD",
  tags: [
    { ref: "indie-rock", kind: "genre", name: "Indie rock" },
    { ref: "punk", kind: "genre", name: "Punk" },
    { ref: "hip-hop", kind: "genre", name: "Hip-hop" },
    { ref: "r-and-b", kind: "genre", name: "R&B and soul" },
    { ref: "folk", kind: "genre", name: "Folk" },
    { ref: "electronic", kind: "genre", name: "Electronic" },
    { ref: "jazz", kind: "genre", name: "Jazz" },
    { ref: "experimental", kind: "genre", name: "Experimental" },
    { ref: "pop", kind: "genre", name: "Pop" },
    { ref: "metal", kind: "genre", name: "Metal" },
    { ref: "country", kind: "genre", name: "Country" },
    { ref: "singer-songwriter", kind: "genre", name: "Singer-songwriter" },
    { ref: "shoegaze", kind: "genre", name: "Shoegaze and dream pop" },
    { ref: "global", kind: "genre", name: "Global sounds" },
    { ref: "money", kind: "topic", name: "Money and contracts" },
    { ref: "touring", kind: "topic", name: "Touring" },
    { ref: "recording", kind: "topic", name: "Writing and recording" },
    { ref: "press", kind: "topic", name: "Press and radio" },
    { ref: "wellbeing", kind: "topic", name: "Health and wellbeing" },
    { ref: "scenes", kind: "topic", name: "Scenes and venues" },
    { ref: "wristbands", kind: "faq-category", name: "Wristbands" },
    { ref: "age-limits", kind: "faq-category", name: "Age limits" },
    { ref: "getting-around", kind: "faq-category", name: "Getting around" },
    { ref: "accessibility", kind: "faq-category", name: "Accessibility" },
    { ref: "presenting-partner", kind: "partner-tier", name: "Presenting partners" },
    { ref: "festival-partner", kind: "partner-tier", name: "Festival partners" },
    { ref: "media-partner", kind: "partner-tier", name: "Media partners" },
    { ref: "services", kind: "place-type", name: "Services" },
    { ref: "food", kind: "place-type", name: "Late-night food" },
    { ref: "access", kind: "place-type", name: "Step-free entrances" },
  ],
  categories: [
    { ref: "sets", name: "Club sets", color: "#e2452c" },
    { ref: "showcases", name: "Showcases", color: "#2f6fe0" },
    { ref: "daytime", name: "Free daytime shows", color: "#ffc61a" },
    { ref: "conference", name: "Conference", color: "#17976a" },
  ],
  places,
  pictures: PICTURES,
  brands: BRANDS,
  participants,
  activityTypes,
  activities: program.activities,
  sessions,
  partners: [
    {
      ref: "slackwater-brewing",
      name: "Slackwater Brewing",
      tier: "presenting-partner",
      url: "https://slackwater.example",
    },
    {
      ref: "longshore-credit-union",
      name: "Longshore Credit Union",
      tier: "presenting-partner",
      url: "https://longshorecu.example",
    },
    {
      ref: "atlantic-sound-fund",
      name: "Atlantic Sound Fund",
      tier: "presenting-partner",
      url: "https://atlanticsoundfund.example",
    },
    {
      ref: "pinhole-records",
      name: "Pinhole Records",
      tier: "festival-partner",
      url: "https://pinholerecords.example",
    },
    {
      ref: "longshore-booking",
      name: "Longshore Booking",
      tier: "festival-partner",
      url: "https://longshorebooking.example",
    },
    {
      ref: "backline-atlantic",
      name: "Backline Atlantic",
      tier: "festival-partner",
      url: "https://backlineatlantic.example",
    },
    {
      ref: "gullwing-bikeshare",
      name: "Gullwing Bikeshare",
      tier: "festival-partner",
      url: "https://gullwing.example",
    },
    { ref: "kite-room-mastering", name: "Kite Room Mastering", tier: "festival-partner" },
    { ref: "saltbox-hostel", name: "Saltbox Hostel", tier: "festival-partner" },
    {
      ref: "fog-radio",
      name: "Fog Radio 93.1",
      tier: "media-partner",
      url: "https://fogradio.example",
    },
    {
      ref: "northend-dispatch",
      name: "The Northend Dispatch",
      tier: "media-partner",
      url: "https://northenddispatch.example",
    },
    { ref: "second-postcard", name: "Second Postcard PR", tier: "media-partner" },
    {
      ref: "feedback-quarterly",
      name: "Feedback Quarterly",
      tier: "media-partner",
      status: "draft",
    },
  ],
  faqs: [
    {
      tag: "wristbands",
      question: "What does a wristband get me into?",
      answer:
        "Every club set, showcase and conference session of the five days, as long as the room has space. The only shows with a ticket of their own are those at the **Halyard Theatre**, where a wristband gives you 25% off.",
    },
    {
      tag: "wristbands",
      question: "Where do I pick up my wristband?",
      answer:
        "In the lobby of The Customs Annex, from noon on the first day and then from 09:30 to 22:00. Bring your order confirmation and a piece of photo identification. One person can collect up to four wristbands if they have every order with them.",
    },
    {
      tag: "wristbands",
      question: "Does a wristband guarantee I get in?",
      answer:
        "No. Rooms are small and fill up: when a venue is at capacity, the door is one out, one in. The app shows which rooms are full. For a set you cannot miss, arrive one act early.",
    },
    {
      tag: "wristbands",
      question: "Can I pay at the door for one show?",
      answer:
        "Yes, at most venues, for 15 dollars a night per venue, if there is room after wristband holders. The record shop, the brewery afternoons and the metal matinee are free for everyone.",
    },
    {
      tag: "age-limits",
      question: "Which venues are all ages?",
      answer:
        "St. Alder's Lantern Hall, Northend Assembly, Old Signal Hall, Ferrywake Café, Tin Whistle Records, the Halyard Theatre and the conference hub. Every set shows its age limit in the schedule: no limit means everyone is welcome.",
    },
    {
      tag: "age-limits",
      question: "Why are most club sets 19 and over?",
      answer:
        "The legal drinking age in Nova Scotia is 19, and a licensed bar cannot admit anyone younger in the evening. Bring government photo identification: door staff check everyone, every night, whatever your age.",
    },
    {
      tag: "age-limits",
      question: "Is there a wristband for under-19s?",
      answer:
        "Yes. The all-ages wristband costs half the price and covers every all-ages room, the daytime shows and the whole conference. Children under 12 come in free with an adult.",
    },
    {
      tag: "getting-around",
      question: "How far apart are the venues?",
      answer:
        "The downtown venues are within ten minutes' walk of one another. The North End venues are 20 to 30 minutes on foot from downtown, uphill on the way there. The map shows every room, and the night shuttle links the two.",
    },
    {
      tag: "getting-around",
      question: "Is there a night shuttle?",
      answer:
        "A free shuttle for wristband holders runs every 20 minutes from 19:30 to 02:30 between the ferry terminal, The Gantry, Brine Social Club and Slackwater Brewing. The last ferry across the harbour leaves at 02:30 during the festival.",
    },
    {
      tag: "getting-around",
      question: "Can I get between venues by bike?",
      answer:
        "Yes. A wristband includes free 30-minute rides with Gullwing Bikeshare for the five days, and there is a dock within two blocks of every venue. Lights are required after dark.",
    },
    {
      tag: "accessibility",
      question: "Which venues have step-free access?",
      answer:
        "The Gantry, The Net Loft, the Halyard Theatre, Lantern Hall, Old Signal Hall, Slackwater Brewing and The Customs Annex. The basements (Ballast Basement, Dory Club, Low Ceiling) are reached by stairs only. Each venue's page says how to get in.",
    },
    {
      tag: "accessibility",
      question: "Can a companion come with me?",
      answer:
        "A companion comes in free with any wristband holder who needs one. Write to [access@southbysouwester.example](mailto:access@southbysouwester.example) before you collect your wristband and a second one will be waiting.",
    },
    {
      tag: "accessibility",
      question: "Where is the central coat check?",
      answer: "To be confirmed.",
      status: "draft",
    },
  ],
  articles: [
    {
      slug: "full-lineup",
      title: "120 acts, 20 rooms, five nights",
      body: "The full lineup is out.\n\n**Marrow Season**, **Tamsin Okoro-Leduc**, **Vesper Dynamo**, **The Quiet Furnace** and **Low Kestrel** lead a bill of 120 acts from every province and all three territories. Most of them you have not heard yet, which is the point.\n\n## New this year\n\n- *Low Ceiling*, a basement for metal and anything else too loud for upstairs\n- A free metal matinee for all ages on the last afternoon\n- Sunset sets on The Chandlery Rooftop before the clubs open\n\nOne headliner is still to be announced.",
      pinned: true,
      tags: ["indie-rock", "hip-hop", "electronic"],
      daysAgo: 38,
    },
    {
      slug: "set-times",
      title: "Set times are out",
      body: "Every set of the five nights now has a room and a time. Sets last 30 to 45 minutes and the rooms are staggered, so you can see the end of one and the start of the next two streets away.\n\nSave the acts you want in the app and it builds your night. Times can still change: the app always has the latest version.",
      daysAgo: 11,
    },
    {
      slug: "conference-programme",
      title: "The conference: three days for people who make music",
      body: "Between the nights, The Customs Annex is open to anyone with a wristband. Three days of panels, workshops and interviews about the working life of a musician: contracts, grants, touring, hearing and the price of a forty-minute set.\n\n**Marguerite Tolliver-Ansah** opens with a keynote about small rooms. **Tamsin Okoro-Leduc** and **The Quiet Furnace** are interviewed on stage. Workshops have limited places: sign up at the info desk.",
      tags: ["money", "touring"],
      daysAgo: 20,
    },
    {
      slug: "how-wristbands-work",
      title: "How wristbands work",
      body: "One wristband, every room, five nights. Collect it once at The Customs Annex and keep it on.\n\nRooms are small. When one is full, the door is one out, one in, and the app says so before you walk over. The seated shows at the Halyard Theatre have their own tickets, at 25% off with a wristband.",
      daysAgo: 52,
      edition: false,
    },
    {
      slug: "getting-home",
      title: "Getting home at two in the morning",
      body: "The last sets end at 02:00. The night shuttle runs until 02:30, the last ferry leaves at 02:30 and Night Kitchen Lane serves until 03:00.\n\nBikeshare rides are free with a wristband. If you would rather not walk alone, ask at any door: volunteers walk in pairs to the shuttle stops all night.",
      daysAgo: 6,
    },
    {
      slug: "one-more-headliner",
      title: "One more headliner",
      body: "The last name on the poster, and the room they play.",
      // Scheduled: published in three days.
      daysAgo: -3,
    },
    {
      slug: "thank-you",
      title: "Thank you, Halifax",
      body: "Draft for the morning after the closing night.",
      daysAgo: 0,
      status: "draft",
    },
  ],
  pages: [
    {
      slug: "about",
      title: "About South by Sou'wester",
      body: [
        "South by Sou'wester is five days of new music in the clubs, bars and halls of Halifax. About 120 acts play short sets in some twenty rooms, most of them for the first time in this city, and one wristband opens every door. The name is for the hat: in Halifax the rain comes sideways, and the queues are outdoors.",
        "The festival began as a single night in The Ballast Room, booked by people who worked the doors of the city's venues. It is still run by a non-profit society and about 300 volunteers, and it still books the acts its programmers would stand in a queue for.",
        "In the daytime, the conference at The Customs Annex is for the people who make the music: how to read a contract, route a tour, apply for a grant and keep your hearing.",
        "Every act is paid, every venue keeps its bar, and what is left goes into next year. To volunteer, write to [volunteers@southbysouwester.example](mailto:volunteers@southbysouwester.example).",
      ].join("\n\n"),
      seoDescription: "Five days of new music in the clubs, bars and halls of Halifax.",
    },
    {
      slug: "accessibility",
      title: "Accessibility",
      body: [
        "The festival takes place in buildings of every age, and not all of them are easy to get into. Seven venues have step-free access: The Gantry, The Net Loft, the Halyard Theatre, Lantern Hall, Old Signal Hall, Slackwater Brewing and The Customs Annex. The map marks the entrances that are not the main door.",
        "Three rooms are basements reached by stairs only: Ballast Basement, Dory Club and Low Ceiling. Acts who play there also play an accessible room during the festival wherever we could arrange it.",
        "A companion comes in free. Seats are kept at the side of the stage in every standing room for anyone who cannot stand through a set: ask at the door. Assistance dogs are welcome everywhere.",
        "The quiet room in the North End is open from 20:00 to 03:00, and earplugs are free at every door. Tell us what you need before you come: [access@southbysouwester.example](mailto:access@southbysouwester.example).",
      ].join("\n\n"),
    },
    {
      slug: "code-of-conduct",
      title: "Code of conduct",
      body: [
        "South by Sou'wester is for everyone who comes to listen. Harassment, threats, unwanted touching, and racist, sexist, homophobic or transphobic behaviour have no place in any of its rooms, on any stage or in any queue.",
        "This applies to audiences, artists, speakers, volunteers, venue staff and the festival's own team, in the venues and on the way between them.",
        "If something happens to you, or you see it happen, tell any volunteer or door person, or go to the info desk or the quiet room. You will be believed and you decide what happens next. You can also write to [safe@southbysouwester.example](mailto:safe@southbysouwester.example), at any time, and stay anonymous.",
        "Anyone who breaks this code can be asked to leave a venue or have their wristband cancelled without a refund. Artists and speakers agree to it when they accept their booking.",
      ].join("\n\n"),
    },
    {
      slug: "legal",
      title: "Legal notice",
      body: [
        "This website is published by the South by Sou'wester Music Society, a non-profit society registered in Nova Scotia that organizes the festival. Contact: [hello@southbysouwester.example](mailto:hello@southbysouwester.example).",
        "The texts, photographs and illustrations on this site belong to the society or to their authors. Artist biographies and pictures are supplied by the artists. Ask us before you reuse any of it.",
        "Set times, rooms and line-ups can change without notice. A wristband gives entry subject to the capacity of each room and to the age limit of each venue.",
      ].join("\n\n"),
      noindex: true,
    },
    {
      slug: "privacy",
      title: "Privacy",
      body: [
        "We collect as little as we can. When you buy a wristband we keep your name, your email address and your order, to send you the wristband voucher and news about this edition. We do not sell or share this information.",
        "This site sets no advertising cookies and uses no trackers from other companies. The app keeps your saved sets on your phone.",
        "Photographs and video are taken at the festival and may show the audience. If you appear in a picture you would like removed, write to us and we will take it down.",
        "To see, correct or delete what we hold about you, write to [privacy@southbysouwester.example](mailto:privacy@southbysouwester.example). We answer within thirty days.",
      ].join("\n\n"),
      noindex: true,
    },
    { slug: "press", title: "Press", status: "draft" },
  ],
  collections: [
    {
      key: "late-night-eats",
      name: "Late-night eats",
      jsonSchema: {
        $schema: "https://json-schema.org/draft/2020-12/schema",
        type: "object",
        properties: {
          name: {
            type: "string",
            title: "Name",
            minLength: 1,
            "x-odeon-role": "title",
          },
          menu: {
            type: "string",
            title: "Menu",
            "x-odeon-translatable": true,
            maxLength: 500,
            "x-odeon-role": "text",
          },
          photo: {
            type: "string",
            title: "Photo",
            "x-odeon-ref": "media",
            "x-odeon-role": "image",
          },
          placeId: { type: "string", title: "Where", "x-odeon-ref": "place" },
          openUntil: { type: "string", title: "Open until" },
          vegetarian: { type: "boolean", title: "Vegetarian options" },
          priceFrom: { type: "number", title: "Dishes from ($)", minimum: 0 },
          cuisines: {
            type: "array",
            title: "Cuisine",
            items: {
              type: "string",
              enum: ["donair", "noodles", "pizza", "seafood", "vegan", "sweets"],
            },
          },
        },
        required: ["name"],
        additionalProperties: false,
        "x-odeon-order": [
          "name",
          "menu",
          "photo",
          "cuisines",
          "placeId",
          "openUntil",
          "priceFrom",
          "vegetarian",
        ],
      },
      shown: { heading: "Open after the last set", variant: "grid" },
      items: [
        {
          ref: "third-shift-donair",
          data: {
            name: "Third Shift Donair",
            photo: "@cover:Third Shift Donair",
            menu: {
              en: "The city's own late-night dish, with sweet garlic sauce. Also as a pizza.",
            },
            placeId: "@place:night-kitchen",
            openUntil: "03:00",
            vegetarian: false,
            priceFrom: 9,
            cuisines: ["donair", "pizza"],
          },
        },
        {
          ref: "slurp-shop",
          data: {
            name: "Slurp Shop",
            photo: "@cover:Slurp Shop",
            menu: { en: "Hand-pulled noodles in broth or dry, ready in four minutes." },
            placeId: "@place:night-kitchen",
            openUntil: "03:00",
            vegetarian: true,
            priceFrom: 11,
            cuisines: ["noodles", "vegan"],
          },
        },
        {
          ref: "low-tide-fry",
          data: {
            name: "Low Tide Fry",
            photo: "@cover:Low Tide Fry",
            menu: { en: "Fish and chips, fried clams and a chowder that is a meal." },
            placeId: "@place:night-kitchen",
            openUntil: "02:30",
            vegetarian: false,
            priceFrom: 8.5,
            cuisines: ["seafood"],
          },
        },
        {
          ref: "slice-of-fog",
          data: {
            name: "Slice of Fog",
            photo: "@cover:Slice of Fog",
            menu: { en: "Pizza by the slice from a window beside Brine Social Club." },
            placeId: "@place:brine",
            openUntil: "03:00",
            vegetarian: true,
            priceFrom: 4.5,
            cuisines: ["pizza", "vegan"],
          },
        },
        {
          ref: "good-root",
          data: {
            name: "Good Root",
            photo: "@cover:Good Root",
            menu: { en: "Vegan bowls, dumplings and oat-milk soft serve in the taproom yard." },
            placeId: "@place:slackwater",
            openUntil: "01:00",
            vegetarian: true,
            priceFrom: 7,
            cuisines: ["vegan", "sweets"],
          },
        },
        {
          ref: "midnight-oatcake",
          data: {
            name: "Midnight Oatcake",
            photo: "@cover:Midnight Oatcake",
            openUntil: "02:00",
            vegetarian: true,
            priceFrom: 3,
            cuisines: ["sweets"],
          },
          status: "draft",
        },
      ],
    },
  ],
  // The city's core on the street map, from the waterfront to the North End: a point for every
  // venue and point of interest, and two of the late-night food spots.
  maps: [
    {
      ref: "city",
      name: "Festival map",
      bounds: { west: -63.6, south: 44.638, east: -63.562, north: 44.6625 },
      center: { latitude: 44.6498, longitude: -63.5805 },
      zoom: 13.8,
      basemap: "streets",
      features: [
        {
          shape: "path",
          points: [
            [-63.5716, 44.6494],
            [-63.5748, 44.6497],
            [-63.5771, 44.6502],
            [-63.5797, 44.6522],
            [-63.5818, 44.6537],
            [-63.5868, 44.6562],
            [-63.5921, 44.6586],
          ],
          name: "Night shuttle",
          color: "#e2452c",
          minZoom: 12,
        },
        ...placePoints,
        {
          shape: "point",
          points: [[-63.57508, 44.64636]],
          target: "late-night-eats:third-shift-donair",
          icon: "food",
          size: "s",
          minZoom: 15,
        },
        {
          shape: "point",
          points: [[-63.58192, 44.65365]],
          target: "late-night-eats:slice-of-fog",
          icon: "food",
          size: "s",
          minZoom: 15,
        },
      ],
    },
  ],
});
