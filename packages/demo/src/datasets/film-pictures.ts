/**
 * The photographs of Cannes-sur-Meuse, by what they stand for: photographs published on Unsplash
 * under its licence, each credited to its photographer. They are not stills of the made-up films
 * they stand for, and the people in them are not the made-up guests.
 */
import type { DPicture } from "../types.ts";

const photo = (photo: string, page: string, by: string): DPicture => ({ photo, page, by });

export const PICTURES: Record<string, DPicture> = {
  // The event's cover: a projector's beam over the seats.
  cover: photo(
    "photo-1762541693135-fb989de961e1",
    "projector-light-beams-illuminate-an-empty-cinema-auditorium-L70rE9UChmI",
    "Rafi Mohammed",
  ),
  // The guest of honour and the directors.
  "participant:odile-vanneste": photo(
    "photo-1719037108848-685e9e599827",
    "elderly-woman-in-grey-coat-M3MZ3NRpvPk",
    "Raymond Petrik",
  ),
  "participant:maude-kerouel": photo(
    "photo-1778109303764-8e0ae0f816ab",
    "young-woman-with-red-hair-looking-to-the-side-Sa8_nJywDEs",
    "Noah Page",
  ),
  "participant:samir-oudane": photo(
    "photo-1771766691105-455a273c6ca6",
    "man-with-beard-wearing-a-denim-shirt-VmmnEQ12Koo",
    "Ahmadreza Rezaie",
  ),
  "participant:ines-delcourt": photo(
    "photo-1610823376867-1e742e97021e",
    "woman-in-white-and-black-checkered-button-up-shirt-wearing-eyeglasses-J11mwY3bSRw",
    "Hussein Sorkheveis",
  ),
  "participant:salma-bouraoui": photo(
    "photo-1680920092274-0a8e239062d8",
    "a-woman-wearing-a-black-hoodie-and-sunglasses-uNrbMaSaExc",
    "Achraf Talha",
  ),
  "participant:mamadou-sarr": photo(
    "photo-1723221906960-1c5a5febc9c3",
    "a-man-with-a-watch-on-his-left-hand-ST_4Rw_8rxA",
    "Blessing Olarewaju",
  ),
  "participant:rania-haddad": photo(
    "photo-1756119980781-eb0affefc61a",
    "a-woman-smiles-while-leaning-against-a-tree-ZSn5AoTociY",
    "Ali HSFT",
  ),
  "participant:capucine-thevenot": photo(
    "photo-1629550641991-8736c2e7d666",
    "woman-in-beige-coat-and-black-floral-shirt-qudB5uDxbUE",
    "Kamil Molendys",
  ),
  "participant:pol-wagener": photo(
    "photo-1653914900849-beb53df7f5ea",
    "a-black-and-white-photo-of-a-man-with-curly-hair-40KbYdCYuHw",
    "Hamid Tajik",
  ),
  "participant:yusuf-daranne": photo(
    "photo-1782170609022-e3ccb7ecb62a",
    "a-man-with-a-beard-and-scarf-looks-upwards-sRRaAt1HvIg",
    "Mehrpouya H",
  ),
  "participant:awa-konate": photo(
    "photo-1532076904124-d4e8fe7fbbec",
    "woman-wearing-orange-and-black-head-dress-V6iX4MiOCyY",
    "Prince Akachi",
  ),
  "participant:fabienne-rochat": photo(
    "photo-1730500983837-76e4ed2262cd",
    "a-woman-wearing-a-blue-shirt-and-sunglasses-EMVSH5-1yHE",
    "Jacob Mitani",
  ),
  "participant:issouf-zongo": photo(
    "photo-1552493450-2b5ce80ed13f",
    "man-wearing-black-rare-printed-cap-1K7yDWuamRA",
    "Joshua Oluwagbemiga",
  ),
  "participant:lucie-archambault": photo(
    "photo-1652226825940-46ad2a55d132",
    "a-woman-with-dark-hair-0NDVW4wO1Ms",
    "Davide Aracri",
  ),
  "participant:juliette-morvan": photo(
    "photo-1786517814479-df1d240a7e54",
    "woman-on-metal-bench-GhhfcTGBnZY",
    "Zulfugar Karimov",
  ),
  "participant:hugo-lambrecht": photo(
    "photo-1770096951056-c94a812e9fd4",
    "a-smiling-man-with-crossed-arms-outdoors-o5xiwSPLd8o",
    "Babak Eshaghian",
  ),
  "participant:noemie-carrel": photo(
    "photo-1490087763596-862a8bfcc16c",
    "woman-wearing-white-top-KjTNzSpcEjM",
    "Larm Rmah",
  ),
  "participant:nadia-el-fassi": photo(
    "photo-1613498382159-0972b7b4c9f1",
    "woman-in-black-leather-jacket-lVhZ0aNzCWg",
    "Good Faces",
  ),
  "participant:teo-varga": photo(
    "photo-1620853314032-629c6d5d88a5",
    "woman-in-black-and-white-long-sleeve-shirt-standing-on-gray-concrete-floor-Z874J_CxcxI",
    "Shannon VanDenHeuvel",
  ),
  // The actors.
  "participant:clemence-arbel": photo(
    "photo-1701281482118-3b82f01fc85f",
    "a-black-and-white-photo-of-a-woman-wearing-earrings-ONPmEBTmCwI",
    "Pouya Hajiebrahimi",
  ),
  "participant:bastien-lowe": photo(
    "photo-1783430018108-7415adec78a1",
    "a-bearded-man-in-a-blue-shirt-sits-looking-right-R51e_I0KMlA",
    "Victor Melo",
  ),
  "participant:marieme-faye": photo(
    "photo-1645736353780-e70a7d508088",
    "a-woman-with-dreadlocks-is-smiling-at-the-camera-eXclz2FOr0M",
    "Dellon Thomas",
  ),
  "participant:theodore-vasseur": photo(
    "photo-1661859425965-0dc4dd6fb907",
    "a-man-with-a-beard-ZSlk8APMWGw",
    "pratik prasad",
  ),
  "participant:lina-mansour": photo(
    "photo-1711290397180-29daef13670e",
    "a-woman-smiling-and-laughing-with-her-eyes-closed-JDjfnRengOo",
    "Moein Razavi",
  ),
  "participant:colette-brisebois": photo(
    "photo-1747302654028-a96a7842455e",
    "an-elderly-woman-smiles-at-the-camera-KBRytaQYDGA",
    "Age Cymru",
  ),
  "participant:serge-kouame": photo(
    "photo-1440451185281-11ff5853ce0a",
    "man-sitting-on-chair-near-wall-JuMrIE10_5c",
    "Hans Eiskonen",
  ),
  "participant:anouk-steffen": photo(
    "photo-1542632877-134fbc8daf59",
    "grayscale-photo-of-woman-AgIXEYfmOio",
    "도훈 이",
  ),
  "participant:jeanne-folliet": photo(
    "photo-1694100445131-7310260ac25e",
    "a-woman-standing-in-a-field-with-her-back-to-the-camera-ms6P9D2qfKI",
    "sajad karbalaeI",
  ),
  // The jury and the host.
  "participant:helene-vautrin": photo(
    "photo-1618951871701-f542cd0d877e",
    "woman-in-white-jacket-sitting-on-bench-during-daytime-2ooHCo-epdA",
    "Christian Buehner",
  ),
  "participant:ousmane-diabate": photo(
    "photo-1601651583954-1e1595117de1",
    "man-wearing-black-framed-eyeglasses-pjZZvprUj-w",
    "Hush Naidoo Jade Photography",
  ),
  "participant:beatrice-lemoyne": photo(
    "photo-1758600432948-5cec2a3fecb9",
    "woman-with-short-blonde-hair-smiles-against-colorful-wall-ZwNj7w0BnwA",
    "Vitaly Gariev",
  ),
  "participant:karim-zeroual": photo(
    "photo-1773432334282-200d66fc5777",
    "bald-man-in-a-white-shirt-looking-at-the-camera-0OJInk2R-iU",
    "Osama Madlom",
  ),
  "participant:solveig-pirotte": photo(
    "photo-1764173039248-78beb636931a",
    "a-woman-smiles-in-a-park-setting-vNtw0KqCLSo",
    "Centre for Ageing Better",
  ),
  "participant:rosa-duvein": photo(
    "photo-1559856553-823ca11d1518",
    "woman-in-blue-and-teal-to-by-glass-window-TxW-zxmvcDg",
    "Maria Lupan",
  ),
  // The official competition.
  "activity:the-long-thaw": photo(
    "photo-1771472124452-804535d79301",
    "person-in-hooded-jacket-looking-at-ice-fishing-shack-f58tjE2JKPA",
    "wyyz",
  ),
  "activity:salt-and-copper": photo(
    "photo-1768974522057-b276f4818aeb",
    "industrial-crane-loading-grain-into-a-train-car-at-night-cyUCWfKeq2A",
    "Chelaxy Designs",
  ),
  "activity:off-peak-hours": photo(
    "photo-1689400118539-7ab888a08d77",
    "a-train-traveling-down-a-foggy-street-at-night-MqYwjUTWouA",
    "Kylli Kittus",
  ),
  "activity:night-of-the-weavers": photo(
    "photo-1684259499086-93cb3e555803",
    "a-woman-sitting-at-a-table-with-a-sewing-machine-qX48w3XSfcw",
    "Provincial Archives of Alberta",
  ),
  "activity:the-river-backwards": photo(
    "photo-1780769028796-6e1cd433f75a",
    "blue-and-red-boat-on-sandy-shore-under-cloudy-sky-Gotql5BwF0c",
    "Baptiste Riethmann",
  ),
  "activity:everything-that-floats": photo(
    "photo-1781776590275-5fa5b554f0c5",
    "empty-outdoor-swimming-pool-with-buildings-and-green-hillside-KHnZc9N-EDA",
    "Desislava Yumerova",
  ),
  "activity:blue-ashes": photo(
    "photo-1737476822463-6abbc8e21e2e",
    "a-view-of-a-city-with-tall-buildings-d7pn1f2RA8k",
    "Christian Harb",
  ),
  "activity:the-measure-of-the-wind": photo(
    "photo-1735749108601-0b3a9222cb84",
    "a-small-island-with-a-lighthouse-in-the-distance-SXu51kXM6oI",
    "Aleksandra Boguslawska",
  ),
  "activity:weeds": photo(
    "photo-1607109792536-fbccc49c82f7",
    "woman-in-pink-hoodie-sitting-on-brown-wooden-bench-during-daytime-f6Rg82iR0nA",
    "Tim Umphreys",
  ),
  "activity:top-floor": photo(
    "photo-1772059409102-86d89782265b",
    "office-building-windows-at-night-with-workers-inside-wSxag1zUalw",
    "Bruno BD",
  ),
  // Panorama.
  "activity:the-glass-orchard": photo(
    "photo-1624720114708-0cbd6ee41f4e",
    "man-in-green-dress-shirt-and-gray-pants-standing-on-green-plants-during-daytime-siD6uufCyt8",
    "Zoe Richardson",
  ),
  "activity:other-people-s-summer": photo(
    "photo-1562407132-e23789f81bb7",
    "woman-in-infinity-pool-MAC8Ct5WqCM",
    "Doğukan Şahin",
  ),
  "activity:almost-noon": photo(
    "photo-1766322908406-31e15bb0fbb4",
    "people-walk-through-a-grand-hall-with-arched-windows-9H9PRZHgmWU",
    "Thierry Lacassin",
  ),
  "activity:sixty-metres-up": photo(
    "photo-1767439302456-dcd4467bcbc6",
    "harbor-cranes-at-dusk-with-city-lights-BD-sOzGXx38",
    "Valentino Gemelas-Krawczyk",
  ),
  "activity:abidjan-midnight": photo(
    "photo-1672538144067-e2166f9545bb",
    "a-couple-of-cars-that-are-sitting-in-the-street-iVd68m1WKSg",
    "ZSarpong",
  ),
  "activity:where-the-rains-stop": photo(
    "photo-1728892317635-daf62de5c316",
    "a-person-on-a-bike-on-a-dirt-road-aGTmKxkpd_I",
    "Zach Wear",
  ),
  "activity:madame-solange-takes-to-the-hills": photo(
    "photo-1759161517056-a3594d86184d",
    "hiker-observes-a-cow-on-a-grassy-mountain-slope-Ce9uTJNiMDY",
    "kai muro",
  ),
  "activity:ghost-for-hire": photo(
    "photo-1556971014-c739dd2a762f",
    "wooden-stairs-HbpvEVtNaCA",
    "Jon Tyson",
  ),
  "activity:summer-of-the-swifts": photo(
    "photo-1696885435740-49c8e1e0d653",
    "a-roof-with-a-lamp-on-top-of-it-XTkqKDxdS1k",
    "Tobias Arweiler",
  ),
  "activity:the-apprentices-ball": photo(
    "photo-1771351521790-8036140681bc",
    "chef-preparing-food-behind-a-glass-storefront-7kdPIX6c1TM",
    "Jerry Wei",
  ),
  "activity:tomorrow-the-brass-band": photo(
    "photo-1614442848457-36ddcbb0876d",
    "2-men-playing-trumpet-during-daytime-sYqZsnFDuzg",
    "Carl Campbell",
  ),
  // Documentaries.
  "activity:harbour-of-small-things": photo(
    "photo-1612435674694-d49d26638b13",
    "white-and-red-house-on-body-of-water-SKHcFA-n9OY",
    "Patrik Kovar",
  ),
  "activity:hands-of-the-river": photo(
    "photo-1657302699239-c350f0372260",
    "boats-on-the-beach-QuCvjY4gCng",
    "Yannaty KOUYATE",
  ),
  "activity:the-last-pour": photo(
    "photo-1646714444576-a98b7962ccb0",
    "an-old-factory-with-rusted-machinery-in-the-foreground-CM_gDiTAn7U",
    "ling hua",
  ),
  "activity:the-ridge-keepers": photo(
    "photo-1535373254831-0a72002623d2",
    "wooden-house-on-grass-field-on-hill-under-cloudy-sky-at-daytime-G0OnHccvwcA",
    "Michele Tardivo",
  ),
  "activity:short-waves": photo(
    "photo-1625860397143-465c7d64bce7",
    "silhouette-of-trees-and-tower-during-sunset-6E904J9ocR0",
    "Egor Komarov",
  ),
  "activity:a-tongue-of-one-s-own": photo(
    "photo-1635316233469-17bb8877db22",
    "a-train-traveling-down-a-dirt-road-kdrVTTtDZ_s",
    "Ric Matkowski",
  ),
  "activity:the-salt-archives": photo(
    "photo-1622100394397-f9bfe7c3f2fc",
    "white-and-blue-boat-on-water-under-gray-sky-during-daytime-i-RaduUTZQ4",
    "Gillian RD",
  ),
  "activity:equinox-tide": photo(
    "photo-1568302627345-86af56967a4b",
    "four-persons-standing-on-seashore-during-day-UUBiNOYZgok",
    "Nick Fewings",
  ),
  // Young audiences.
  "activity:moth-season": photo(
    "photo-1697852440676-a8fcf6276114",
    "a-large-blue-moth-sitting-on-top-of-a-purple-flower-YFOdgSiyOF0",
    "Alla Kemelmakher",
  ),
  "activity:zelie-and-the-ghost-tram": photo(
    "photo-1583878195448-8378fbedbe63",
    "black-train-in-the-middle-of-the-street-during-night-time-jffkb4SvQK0",
    "George Vogiatzis",
  ),
  "activity:the-giant-at-the-station": photo(
    "photo-1658246406595-1349155afca6",
    "a-clock-from-a-ceiling-C-1cu0Ppzrg",
    "Vitali Adutskevich",
  ),
  "activity:my-cousin-from-the-deep": photo(
    "photo-1503866691451-314db8f6bf3e",
    "person-swimming-in-sea-Ag7hgk0NLnE",
    "Cristian Palmer",
  ),
  // The retrospective.
  "activity:sundays-in-seraing": photo(
    "photo-1635164416977-192869952a6f",
    "a-couple-of-people-that-are-on-a-dance-floor-lcZ3R1uR52Q",
    "Preillumination SeTh",
  ),
  "activity:the-barge": photo(
    "photo-1663595047206-919397aef0bd",
    "a-boat-on-a-river-RzyoEPXZqWY",
    "Jonas Schöne",
  ),
  "activity:three-waltzes-for-a-butcher": photo(
    "photo-1570825249508-1165536981ce",
    "man-playing-musical-instrument-Un_hT4-eaws",
    "Clay Banks",
  ),
  "activity:the-listening-room": photo(
    "photo-1574707172786-47d7710d48b5",
    "turned-on-digital-device-at-1836-GtZ0xX84NHY",
    "Viktor Talashuk",
  ),
  // The short films.
  "activity:night-bus-31": photo(
    "photo-1607289648254-e6a7c6367c51",
    "person-sitting-on-brown-wooden-bench-nr_UDOTDm2s",
    "Arphy",
  ),
  "activity:public-pool": photo(
    "photo-1787944181777-62f276f9abc4",
    "swimming-pool-ladder-with-light-leak-WTMcq4269co",
    "Alex S.",
  ),
  "activity:one-way-to-yoff": photo(
    "photo-1782496053908-503d728e7fd2",
    "a-worn-yellow-taxi-drives-through-a-bustling-town-square-R19cN5J6WVE",
    "Baptiste Riethmann",
  ),
  "activity:voices-from-the-third-floor": photo(
    "photo-1761618926458-cade5623850f",
    "staircase-with-patterned-windows-and-shadows-8XVL6TC_jEU",
    "Felix Ngo",
  ),
  "activity:tidewater": photo(
    "photo-1766695995522-d10d0dde4e57",
    "calm-ocean-meets-sandy-shore-under-cloudy-sky-NSt8Q2KF5Qg",
    "Stefan Szankowski",
  ),
  "activity:the-last-lamplighter": photo(
    "photo-1609652286876-1dc3c5db6a01",
    "white-and-red-boat-on-water-during-daytime-Nd9j_D5deu0",
    "Nick Fewings",
  ),
  "activity:the-buoy-keeper": photo(
    "photo-1768640911989-9e95dbefff10",
    "a-tugboat-navigates-through-a-partially-frozen-canal-FB6Ahr8-ksY",
    "Wolfgang Weiser",
  ),
  "activity:little-pea-thinks-big": photo(
    "photo-1687878269804-63e8b50e3ddc",
    "a-green-pea-hanging-from-a-plant-with-leaves-DW-iZYLjYco",
    "Michelle Tresemer",
  ),
  "activity:coastlines-shorts-programme": photo(
    "photo-1639505752550-1640ba256643",
    "a-beach-with-rocks-and-water-under-a-cloudy-sky-v3LyAFuGOzc",
    "Karl Callwood",
  ),
  // The galas and the talks.
  "activity:opening-night": photo(
    "photo-1785458033939-47352cc0955a",
    "red-carpeted-stairs-lead-up-in-a-grand-indoor-setting-KkFta6IAxgY",
    "Remuel",
  ),
  "activity:awards-ceremony": photo(
    "photo-1698303098477-fac2428d9dfe",
    "a-group-of-people-standing-on-top-of-a-stage-CaaY8g--uC4",
    "National Asian Culture Center",
  ),
  "activity:closing-night": photo(
    "photo-1543257455-a880cca3bb40",
    "red-and-black-floral-textile-pPWbLktpWZM",
    "Alev Takil",
  ),
  "activity:masterclass-odile-vanneste": photo(
    "photo-1700323048382-f285e3c2ed8a",
    "a-group-of-people-sitting-in-a-theater-11hUcy5-Dh0",
    "Aaron Boucicault",
  ),
  "activity:masterclass-filming-a-river": photo(
    "photo-1780773485003-abd226e8dacc",
    "child-playing-near-old-boats-in-a-bustling-coastal-town-S-zu1hYCOEI",
    "Baptiste Riethmann",
  ),
  // The cinemas and their screens.
  "place:rivage": photo(
    "photo-1778961420006-081b9008c070",
    "playhouse-cinema-marquee-sign-on-building-vYZHJPSGiHg",
    "Linus Belanger",
  ),
  "place:rivage-grande": photo(
    "photo-1780147344709-e6f3a57d65e3",
    "empty-red-seats-in-a-grand-illuminated-theater-nnt3CuU7s3s",
    "Seyed Amir Mohammad Tabatabaee",
  ),
  "place:rivage-2": photo(
    "photo-1722321974528-ec8eaf725777",
    "rows-of-red-chairs-in-a-large-auditorium-KL3zuMANySs",
    "Evan Jeung",
  ),
  "place:rivage-studio": photo(
    "photo-1759230766134-e3ff1c27d20e",
    "empty-cinema-hall-with-red-lighting-and-seats-i9QI5bXDXmc",
    "Amina",
  ),
  "place:etoile": photo(
    "photo-1790941415350-9b55116d27ed",
    "neon-cinemas-sign-on-building-kqx4VBQNW6M",
    "Liam Talbot",
  ),
  "place:etoile-rouge": photo(
    "photo-1789470808845-b51eff0b4db2",
    "red-theater-seats-in-curved-rows-Z8IwMVF7Do0",
    "Shane Monarc",
  ),
  "place:etoile-bleue": photo(
    "photo-1785682237146-d1cf0311f47f",
    "empty-auditorium-with-rows-of-red-seats-and-colorful-lights-0IOJxABaZk0",
    "Valentin Lacoste",
  ),
  "place:mirador": photo(
    "photo-1794191403346-6f9b42b38205",
    "cinema-entrance-on-cobblestone-street-7gmmWANndj0",
    "Felipe Melo",
  ),
  "place:mirador-1": photo(
    "photo-1774619755413-7c31ab3aabc3",
    "empty-red-cinema-seats-with-projector-beam-eg3kfOaN3U4",
    "Andrii Solok",
  ),
  "place:mirador-2": photo(
    "photo-1688678004647-945d5aaf91c1",
    "a-large-screen-in-a-dark-room-with-people-watching-it-3OJHargMpX8",
    "Zhyar Ibrahim",
  ),
  "place:terrasses": photo(
    "photo-1778111225878-7494d9644788",
    "cinemac-sign-above-buildings-on-a-sunny-day-cVg53AWWBRk",
    "ser_vus_",
  ),
  "place:terrasses-1": photo(
    "photo-1780147344848-03761b291038",
    "empty-red-seats-in-a-dimly-lit-cinema-theater-j9QARyUq0SM",
    "Seyed Amir Mohammad Tabatabaee",
  ),
  "place:terrasses-2": photo(
    "photo-1783503502938-de922b9c467d",
    "rows-of-empty-red-velvet-theater-seats-in-an-auditorium-_AvFzZWvdtI",
    "Michael Starkie",
  ),
  "place:lanterne": photo(
    "photo-1763336332536-5210c78ac55c",
    "people-walk-past-a-brightly-lit-theater-at-night-mpbVX4cksXU",
    "Gustavo Alejandro Espinosa Reyes",
  ),
  "place:lanterne-salle": photo(
    "photo-1760170437237-a3654545ab4c",
    "empty-vintage-cinema-hall-with-a-screen-R5afJZi-NvY",
    "Peter Herrmann",
  ),
  "place:tram": photo(
    "photo-1708037227140-7630485f860d",
    "a-public-transit-bus-on-a-city-street-at-night-Nzg4Q5btcDk",
    "Jean-Luc Picard",
  ),
  // The news.
  "article:prix-du-public": photo(
    "photo-1794318440846-24fbd28dacee",
    "audience-members-in-red-theater-seats-5pys6wMmHrM",
    "Batuhan Doğan",
  ),
  "article:palmares": photo(
    "photo-1743119805124-1a0fb1973f93",
    "gold-sculptures-are-displayed-in-a-row-kw3V2ux8FFM",
    "Spencer Chow",
  ),
  "article:retrospective-odile-vanneste": photo(
    "photo-1696426482952-0b05a7b7b28e",
    "a-movie-projector-sitting-on-top-of-a-table-Cew4tTc4P3o",
    "Michael Myers",
  ),
  // The rest of the films, the talks, the news and the places.
  "participant:gaspard-neuville": photo(
    "photo-1633791434413-4cd9c5e93099",
    "a-black-and-white-photo-of-a-smiling-man-HDNXVfobUH8",
    "Ehsan ahmadnejad",
  ),
  "activity:captain-grapefruit": photo(
    "photo-1623604407444-fe08817cb454",
    "people-in-green-and-blue-jacket-walking-on-dirt-road-during-daytime-O0Pil03e6S8",
    "Vitolda Klein",
  ),
  "activity:a-summer-without-clocks": photo(
    "photo-1788125856699-aee0e94d9150",
    "watchmaker-repairing-mechanical-watch-movement-Rh9hYhFAzdk",
    "Vanishing Point Images",
  ),
  "activity:blue-slag-heaps": photo(
    "photo-1793025728194-96bdc81b1a2f",
    "mossy-birch-trunk-on-green-hillside-cqJyr4JEqKQ",
    "Jakob Lundby",
  ),
  "activity:paper-kites": photo(
    "photo-1759012036473-1906120cf423",
    "people-watch-a-kite-fly-at-sunset-ixRkHRVc85s",
    "Yuri Krupenin",
  ),
  "activity:low-ceiling": photo(
    "photo-1687767244846-768bd877a799",
    "a-man-standing-in-a-hallway-at-night-copV89zQSMs",
    "Tolu Akinyemi 🇳🇬",
  ),
  "activity:exact-change": photo(
    "photo-1642840443089-b276709683c0",
    "a-bus-stop-covered-in-snow-at-night-8GNklgLuAF8",
    "Minku Kang",
  ),
  "activity:the-price-of-bread": photo(
    "photo-1560427183-4efd29c38997",
    "man-wearing-white-polo-shirt-CceG6jpl19M",
    "DDP",
  ),
  "activity:saltmarsh-choir": photo(
    "photo-1670593061290-bce356c349ef",
    "a-group-of-people-walking-in-the-water-J2RixqJ33R4",
    "Matheus Oliveira",
  ),
  "activity:the-lonely-sock": photo(
    "photo-1597194677834-f5bc0ad9cdc8",
    "person-holding-yellow-plastic-tube-Bhsp9FJtCLI",
    "Mennie",
  ),
  "activity:mister-cloud": photo(
    "photo-1601370552761-d129028bd833",
    "white-clouds-and-blue-sky-during-daytime-A9_IsUtjHm4",
    "engin akyurt",
  ),
  "activity:the-fox-who-counted-trains": photo(
    "photo-1539072187273-7c72ef783113",
    "brown-fox-on-snow-1EVgoQ0OyOg",
    "zhan zhang",
  ),
  "activity:masterclass-editing": photo(
    "photo-1744686909710-37b9531cbb60",
    "a-man-edits-video-on-a-computer-brC_7jOF_cg",
    "TourBox",
  ),
  "activity:industry-meeting-co-producing-in-french": photo(
    "photo-1761638200912-d2bf04348c26",
    "group-of-people-performing-on-stage-with-microphones-e1UtDONlQ5Q",
    "Christian Agbede",
  ),
  "activity:family-workshop-make-an-animated-film": photo(
    "photo-1794275247407-027fa7d0fb45",
    "wooden-dog-figurine-with-pom-pom-dolls-ejwAA6lav-4",
    "ALEJANDRO POHLENZ",
  ),
  "article:programme-annonce": photo(
    "photo-1609951734391-b79a50460c6c",
    "person-holding-white-and-black-labeled-box-n-JCPSUXWfQ",
    "Khanh Tu Nguyen Huy",
  ),
  "article:le-jury": photo(
    "photo-1772582728752-5ea528c055a0",
    "people-in-black-and-red-outfits-on-stage-6U2FDLwPISs",
    "Les Taylor",
  ),
  "article:jeune-public": photo(
    "photo-1643215238607-04cb000b83d7",
    "a-group-of-children-sitting-next-to-each-other-7xM142Ffew8",
    "ochimax studio",
  ),
  "place:hangar": photo(
    "photo-1625195545721-cb7b253eae3d",
    "brown-brick-building-with-glass-windows-Eu8jFWbtMjQ",
    "tommao wang",
  ),
  "place:hangar-salle": photo(
    "photo-1739433437953-25af9fa13cf8",
    "a-couple-of-people-sitting-on-top-of-a-stage-Sff6gViBubI",
    "LexScope",
  ),
  "place:centre": photo(
    "photo-1792783221347-755fe67af824",
    "welcome-sign-at-church-gathering-LLobr9nlp7Y",
    "david jun",
  ),
  "place:hotel": photo(
    "photo-1765097832497-d8df7dd3807a",
    "building-decorated-with-bright-christmas-lights-at-night-zqWYLuBiE8Q",
    "Tita",
  ),
  "place:foyer": photo(
    "photo-1784574835030-aa3eedd11e48",
    "dark-bar-counter-with-illuminated-showtime-and-lights-on-signs-dqc80gk_iaA",
    "Raynil Kumar BS",
  ),
};
