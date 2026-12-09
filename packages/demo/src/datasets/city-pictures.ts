/**
 * The photographs of South by Sou'wester, by what they stand for: photographs published on
 * Unsplash under its licence, each credited to its photographer. The people in them are not the
 * made-up artists and speakers they stand for.
 */
import type { DPicture } from "../types.ts";

const photo = (photo: string, page: string, by: string): DPicture => ({ photo, page, by });

export const PICTURES: Record<string, DPicture> = {
  "participant:marrow-season": photo(
    "photo-1597080180157-9e66aa70ff0c",
    "3-women-standing-beside-gray-concrete-wall-AZjVGDhq5E8",
    "Lucie Colonna",
  ),
  "participant:tamsin-okoro-leduc": photo(
    "photo-1772581385089-df7983445ec2",
    "two-singers-performing-on-stage-with-microphones-16lXOyeETNY",
    "Les Taylor",
  ),
  "participant:vesper-dynamo": photo(
    "photo-1760092190445-62036d89b23a",
    "musician-playing-keyboard-on-a-dimly-lit-stage-KH6kjnxKKXU",
    "Vitalii Onyshchuk",
  ),
  "participant:the-quiet-furnace": photo(
    "photo-1604514288114-3851479df2f2",
    "grayscale-photo-of-band-performing-on-stage-eiY4KJ62P5Q",
    "Tim Toomey",
  ),
  "participant:low-kestrel": photo(
    "photo-1778501138220-a5c66f77814e",
    "man-with-dreadlocks-wearing-a-light-colored-jacket-mPuoUhJPOG8",
    "Dwayne joe",
  ),
  "participant:pony-thermostat": photo(
    "photo-1598387181032-a3103a2db5b3",
    "man-and-woman-playing-guitars-0wFVLpANoYc",
    "Sam Moghadam",
  ),
  "participant:ines-calloway-roy": photo(
    "photo-1696394774377-c27ec1abb159",
    "a-woman-sitting-on-the-ground-holding-a-guitar-_wc001Dh8AU",
    "Behrooz",
  ),
  "participant:dredge-choir": photo(
    "photo-1612029740857-008d18486219",
    "group-of-men-standing-on-stage-yki9Zg-ndKc",
    "Kajetan Sumila",
  ),
  "participant:salt-marsh-parliament": photo(
    "photo-1544191674-3d2c0f2342f8",
    "grayscale-photography-of-band-tymnoQQIPMA",
    "Courtney Kenady",
  ),
  "participant:thessaly-brandt-trio": photo(
    "photo-1710951403281-93d866a223cd",
    "a-group-of-men-playing-musical-instruments-on-stage-n8LSgAIzZ3Q",
    "Richard Wang",
  ),
  "participant:gutterglow": photo(
    "photo-1605958611031-c91316261ab0",
    "man-playing-guitar-beside-woman-in-black-t-shirt-SVfsQ97UJvA",
    "iam_os",
  ),
  "participant:bouee-rouge": photo(
    "photo-1555090035-6b1ee13aec5b",
    "man-and-woman-next-to-each-other-jN57dcAI3JQ",
    "Wesley Tingey",
  ),
  "participant:kiosk-tropical": photo(
    "photo-1730724621598-cbc8d3e7fb3a",
    "a-group-of-people-standing-next-to-a-building-GAtwvWVsdJ8",
    "Cord Allman",
  ),
  "participant:wren-abernathy-sims": photo(
    "photo-1602939468384-0436f389c63c",
    "woman-in-black-and-white-stripe-shirt-singing-SAOun8UXuE4",
    "Shawn Sim",
  ),
  "participant:octave-pilgrim": photo(
    "photo-1761144799388-eee92f0b5dcf",
    "silhouette-of-a-person-singing-on-stage-with-spotlights-0dbnmJO1uyI",
    "maks_d",
  ),
  "participant:sister-ohm": photo(
    "photo-1650693104274-e54fbfbb158b",
    "a-group-of-women-sitting-on-a-stage-with-microphones-Z3LajtoN1YM",
    "Aritra Roy",
  ),
  "participant:bad-lighthouse": photo(
    "photo-1584397953335-24ca29641a07",
    "man-in-black-crew-neck-t-shirt-playing-drum-OjWNwULqFek",
    "Niclas Moser",
  ),
  "participant:the-fog-index": photo(
    "photo-1506026667107-3350a4c8eca6",
    "man-playing-acoustic-guitar-while-singing-on-stage-bG-DowcuLVM",
    "Keagan Henman",
  ),
  "participant:cassette-uncle": photo(
    "photo-1780564645665-47ada9704804",
    "black-and-white-portrait-of-three-men-with-a-guitar-8SSAwRpWpdQ",
    "Anton K Wibowo",
  ),
  "participant:rosalind-whitecap": photo(
    "photo-1619361369140-33c01702f9cc",
    "woman-in-black-t-shirt-singing-on-stage-xHUYvTBjfwo",
    "Harry Shelton",
  ),
  "participant:ashgrove-hours": photo(
    "photo-1546019138-099a5afb6d64",
    "man-playing-violin-YodUTF-m38Q",
    "Quino Al",
  ),
  "participant:nine-volt-psalm": photo(
    "photo-1759415527646-a6e8a6726f7a",
    "musicians-performing-live-on-stage-with-purple-lighting-KtzSO_CuF7Y",
    "Les Taylor",
  ),
  "participant:maya-vantage": photo(
    "photo-1560297035-0ed84c4175f6",
    "woman-holding-microphone-r2kxuoOFtHY",
    "Forja2 Mx",
  ),
  "participant:lawnchair-senate": photo(
    "photo-1563902681-1f80e304913d",
    "people-near-white-wall-5p95ffii9Gs",
    "Parker Coffman",
  ),
  "participant:phosphor-aunties": photo(
    "photo-1676149486839-8d883f97d558",
    "a-group-of-people-posing-for-a-picture-widfaK-eTMI",
    "Елизавета Крылова",
  ),
  "participant:emeka-drummond": photo(
    "photo-1651747424587-3f96a9afd6f7",
    "a-man-with-a-beard-per_hJ8qhFk",
    "Clout Africa",
  ),
  "participant:gull-street-brass": photo(
    "photo-1596731622533-40a37e5e4a51",
    "man-singing-on-the-stage-Ab6nlmqcTYo",
    "Uwe Conrad",
  ),
  "participant:hexwater": photo(
    "photo-1699138669577-026c723de0a0",
    "a-group-of-people-standing-next-to-each-other-yx6zHX3h8Cc",
    "Vitaliy Shevchenko",
  ),
  "participant:soft-tariff": photo(
    "photo-1654134155454-0ac29533f52d",
    "dj-performing-at-a-nightclub-with-red-lighting-_EqMc2wquRY",
    "Heli Ruiz",
  ),
  "participant:luce-arsenault": photo(
    "photo-1763480708373-c9bbf4bed93b",
    "young-woman-playing-guitar-on-stage-15RNkGzPNHE",
    "Jametlene Reskp",
  ),
  "participant:violet-tackle-box": photo(
    "photo-1629756048557-9d773cba3bcb",
    "woman-in-white-long-sleeve-shirt-and-red-pants-singing-on-stage-vxo57Y8fo9o",
    "Chris",
  ),
  "participant:oriel-batiste": photo(
    "photo-1746688384436-5de8ea663966",
    "a-rocker-plays-a-bass-guitar-in-a-dark-venue--Zo1K5OTLjw",
    "İsmail Efe Top",
  ),
  "participant:sodium-lamps": photo(
    "photo-1519326773765-3ae3b02c44cc",
    "man-playing-guitar-QO0hJHVUVso",
    "Flavio",
  ),
  "participant:the-understudies-of-doom": photo(
    "photo-1613160780608-9d5c8bfa239f",
    "grayscale-photo-of-woman-playing-electric-guitar-uV07XhI2m7o",
    "Aleksandr Surnin",
  ),
  "participant:mireille-koffi": photo(
    "photo-1785829413522-6bdc6ddc5da1",
    "man-and-woman-singing-together-on-stage-with-a-microphone-R3QfmL6KB9I",
    "Dwayne joe",
  ),
  "participant:parking-lot-orchard": photo(
    "photo-1542749777-399a1d3e59de",
    "men-playing-guitar-and-singing-Jw2f-zIiQ9s",
    "Lindsey Bahia",
  ),
  "participant:dj-loose-change": photo(
    "photo-1686242586493-c77dd071e1e8",
    "a-woman-sitting-at-a-table-with-a-dj-controller-oQruAR_Jdpw",
    "Zakariae Lahkim",
  ),
  "participant:wet-cement-social": photo(
    "photo-1521417170173-29cd2de82858",
    "shallow-focus-photography-of-man-shouting-using-microphone-HyEF6_hXBL0",
    "Vidar Nordli-Mathisen",
  ),
  "participant:sable-etienne-ross": photo(
    "photo-1779561257432-dd85620754cb",
    "woman-with-dreadlocks-jewelry-and-tassels-looking-forward-JmaVI5MwRhE",
    "IRIS AVI",
  ),
  "participant:phare-eteint": photo(
    "photo-1598387994710-5a7e32088b49",
    "man-playing-guitar-on-stage-T9OjDl5SbcM",
    "Sam Moghadam",
  ),
  "participant:mild-peril-committee": photo(
    "photo-1676149487116-3386e56341f7",
    "a-group-of-people-standing-next-to-each-other-holding-guitars-WuPdO6vb27s",
    "Елизавета Крылова",
  ),
  "participant:bog-orchid": photo(
    "photo-1701463210269-89ab6560ff05",
    "a-couple-of-people-standing-next-to-each-other-dVv6m-vr7YY",
    "Godz1",
  ),
  "participant:tavish-onwuachi": photo(
    "photo-1523450953970-3a645b5484f7",
    "man-playing-drums-on-stage-JAIwTWU4lVU",
    "Jo Jo",
  ),
  "participant:glass-bottom-boat-tour": photo(
    "photo-1759900154580-71207da04b6d",
    "two-musicians-with-keyboard-and-guitar-in-field-t7BjlGg1FuM",
    "mostafa meraji",
  ),
  "participant:rust-belt-hymnal": photo(
    "photo-1542705078877-e6c20f1cc300",
    "group-of-band-playing-during-night-Y_paTwmA7sc",
    "Dan Burton",
  ),
  "participant:nadia-feroze": photo(
    "photo-1608319917470-9d9179430f8d",
    "woman-in-white-and-black-plaid-shirt-holding-microphone-Ol0wJhWu3-s",
    "Claudia Raya",
  ),
  "participant:culvert": photo(
    "photo-1582491612924-823805b0bbf2",
    "grayscale-photo-of-man-in-t-shirt-PvIn-TWJWOI",
    "Rebeca Calavera",
  ),
  "participant:thermal-underwear": photo(
    "photo-1567361602632-df5ed33183b9",
    "men-and-woman-playing-instruments-A_px2RLTDnQ",
    "Kyle Loftus",
  ),
  "participant:elodie-kowalczuk": photo(
    "photo-1768369109932-c59be01e2460",
    "a-person-playing-an-acoustic-guitar-and-singing-xIDYHLOzLgw",
    "Galih Jelih",
  ),
  "participant:antler-economy": photo(
    "photo-1792607851482-8f7874e269b7",
    "band-playing-instruments-in-recording-studio-FKf0FU7OuPM",
    "Baruk Granda",
  ),
  "participant:the-second-mortgages": photo(
    "photo-1632054553871-c2817a775d18",
    "a-woman-singing-into-a-microphone-while-holding-a-guitar-bdlMO9z5yco",
    "Abstral Official",
  ),
  "participant:kofi-lamarre": photo(
    "photo-1547661198-888c249734e7",
    "man-performing-on-stage-Mj9_COpq8xY",
    "Beer Drinker",
  ),
  "participant:slow-regatta": photo(
    "photo-1749222200222-93399b2b65dd",
    "three-men-stand-in-a-field-FAiX_FVxZ2U",
    "Joel Timothy",
  ),
  "participant:grain-elevator-disco": photo(
    "photo-1655881598957-0ecd1a84b67a",
    "a-group-of-people-playing-a-video-game-y7oUZ1Y_dDw",
    "Cunyu 7",
  ),
  "participant:wilhelmina-sauve": photo(
    "photo-1646442079759-ba97f9d46006",
    "a-black-and-white-photo-of-a-row-of-metal-shelves-0srsAgzAepc",
    "Megs Harrison",
  ),
  "participant:tarp-season": photo(
    "photo-1793315556171-a0bfbef12ec2",
    "four-young-adults-on-brick-wall-fIGQC_wjx2A",
    "Emilijus Stelnionis",
  ),
  "participant:ice-road-liturgy": photo(
    "photo-1641669756248-6d9d17f3cc17",
    "two-men-standing-next-to-each-other-in-a-forest-tFWAqNB9a_8",
    "HLS 44",
  ),
  "participant:benedetta-marchand": photo(
    "photo-1521337706264-a414f153a5ed",
    "woman-playing-piano-while-laughing-StAl7MQIioY",
    "Vidar Nordli-Mathisen",
  ),
  "participant:condo-fern": photo(
    "photo-1779796529204-4465e3a12584",
    "two-individuals-sitting-against-a-graffiti-covered-metal-shutter-csqwP8y29bw",
    "Liosha Shyp",
  ),
  "participant:shift-whistle": photo(
    "photo-1785720123744-1622174f93b9",
    "two-men-in-black-clothes-sitting-on-a-wooden-ledge-GoaxGE9veoU",
    "Ryan Hall",
  ),
  "participant:idris-fontaine-wells": photo(
    "photo-1527735095040-147bffb4cede",
    "man-singing-on-stage-white-wearing-brown-crew-neck-shirt-zndslHAXhAw",
    "Obafemi Moyosade",
  ),
  "participant:trottoir-mouille": photo(
    "photo-1622484166375-09b737857159",
    "man-in-white-dress-shirt-singing-3ekFQeMRHbU",
    "Remy Gieling",
  ),
  "participant:pallet-jack": photo(
    "photo-1715058010511-f3f9df841d4e",
    "a-man-with-a-beard-playing-a-guitar-UiXyGPdrRik",
    "Evgeniy Smersh",
  ),
  "participant:saoirse-okonkwo-reid": photo(
    "photo-1771358342578-0bca14d58ada",
    "woman-with-blue-body-paint-and-elaborate-jewelry-KD4WJdTtNdQ",
    "IRIS AVI",
  ),
  "participant:shelter-glass": photo(
    "photo-1526478806334-5fd488fcaabc",
    "three-people-playing-assorted-instruments-on-stage-_uDj_lyPVpA",
    "Rocco Dipoppa",
  ),
  "participant:the-dental-plan": photo(
    "photo-1761956325204-aafe354b2898",
    "a-group-of-five-people-posing-for-a-photo-13SNmap7BD0",
    "Les Taylor",
  ),
  "participant:zaynab-qureshi-dube": photo(
    "photo-1615748562188-07be820cff5b",
    "woman-in-black-tank-top-singing-htAFDfkECDk",
    "Harry Shelton",
  ),
  "participant:brackwater-five": photo(
    "photo-1614741174040-569dc1197092",
    "man-in-white-crew-neck-t-shirt-playing-saxophone-_ek88jVAT8Q",
    "Safar Safarov",
  ),
  "participant:hayloft-radio": photo(
    "photo-1544013231-143f705e952d",
    "three-men-with-yellow-background-j7uklJmOL-o",
    "Johanna Buguet",
  ),
  "participant:lucien-obi-gagnon": photo(
    "photo-1415886541506-6efc5e4b1786",
    "man-holding-microphone-low-light-photography-Udu9NgiNFk8",
    "aiden marples",
  ),
  "participant:night-deposit": photo(
    "photo-1520032159157-81da31c087f5",
    "grayscale-photo-of-man-and-woman-sitting-on-sofa-chairs-469gZZU5MpY",
    "Nathan Dumlao",
  ),
  "participant:jigging-machine": photo(
    "photo-1542492688-75a823ab9f76",
    "band-group-perform-on-stage-qhL4EYyAOHM",
    "Willis Stout",
  ),
  "participant:aurelie-kim-landry": photo(
    "photo-1656417670988-ab4afa85e127",
    "a-woman-with-long-hair-mLV3_5yk_YM",
    "Umit",
  ),
  "participant:overpass-choir": photo(
    "photo-1760726433695-5304eca6806a",
    "a-diverse-group-of-people-posing-together-indoors-iOOusI-viT4",
    "kam myers",
  ),
  "participant:thaw-cycle": photo(
    "photo-1561447920-ee278fe828a2",
    "man-playing-electronic-keyboard-h5DPNz9kMZA",
    "dreokt",
  ),
  "participant:wet-mittens": photo(
    "photo-1777906083633-eb21f20a1c7e",
    "young-man-playing-electric-guitar-on-stage-zxgn1W8J6KE",
    "Myles Grim",
  ),
  "participant:split-peas": photo(
    "photo-1743503142120-607641289f48",
    "two-guitarists-play-on-a-stage-KNQRGY6GDxs",
    "Galih Jelih",
  ),
  "participant:odessa-vandermeer": photo(
    "photo-1652949817458-e70d4f30d207",
    "a-woman-wearing-a-hat-standing-in-front-of-a-group-of-men--3yNKu3CN9o",
    "Vitaliy Shevchenko",
  ),
  "participant:basement-humidifier": photo(
    "photo-1495609109719-4b656ae83fcb",
    "gray-scale-photography-of-band-zMp8AEXbPTU",
    "Quilia",
  ),
  "participant:the-tuesday-nurses": photo(
    "photo-1704919262190-e7eb4e3f8b20",
    "a-group-of-people-that-are-playing-guitars-6p3tB7zYCuI",
    "Cord Allman",
  ),
  "participant:malachi-greaves-paquette": photo(
    "photo-1729156574338-d39065184b0c",
    "a-man-standing-in-front-of-a-cloudy-sky-8cSxz-PUnCg",
    "soonita omar",
  ),
  "participant:gravel-run": photo(
    "photo-1550219363-d0adfaa43d0f",
    "group-of-men-playing-guitars-_TJ22WxXJ8U",
    "Noah Carter",
  ),
  "participant:milk-crate-altar": photo(
    "flagged/photo-1570114611862-a11355a7f80b",
    "close-up-photography-of-singing-woman-y9VImr7a1SM",
    "Keagan Henman",
  ),
  "participant:freya-lindqvist-paul": photo(
    "photo-1612976023590-be5b6a14051d",
    "woman-in-white-t-shirt-singing-PHYgBreyeYc",
    "Kevin Britos",
  ),
  "participant:bait-shed-strings": photo(
    "photo-1596999806321-32b4d6f0151d",
    "man-in-white-shirt-playing-electric-guitar-GyECwe29AM4",
    "Sinitta Leunen",
  ),
  "participant:missed-transfer": photo(
    "photo-1648592085122-bf850c3ce52f",
    "a-group-of-men-outside-OkkSsPUKhJQ",
    "Nick",
  ),
  "participant:imani-clarke-bouchard": photo(
    "photo-1764120965960-cb8748fe0675",
    "man-singing-intensely-into-microphone-on-stage-R6TXMzK8q50",
    "Walmir Guerra",
  ),
  "participant:vinyl-siding": photo(
    "photo-1616534697178-563aedee5e52",
    "man-in-black-and-white-striped-shirt-playing-electric-guitar-kGClYSA3FBQ",
    "Egor Ivlev",
  ),
  "participant:aurora-parking": photo(
    "photo-1763630054843-c737c7a2b914",
    "two-djs-performing-on-stage-with-red-spotlight--R5h2riXrys",
    "Laszlo Barta",
  ),
  "participant:tobias-rennick": photo(
    "photo-1504063038433-1137dec5462a",
    "grayscale-photo-of-man-playing-guitar-yYNjd8vQ7EU",
    "Jeremiah Diaz",
  ),
  "participant:heavy-duvet": photo(
    "photo-1566150951155-4a59643d8a9f",
    "person-playing-electric-guitar-FMZxjmeZ95o",
    "Julian Lozano",
  ),
  "participant:balcon-voisin": photo(
    "photo-1563881060723-67d4c915c407",
    "two-women-singing-near-microphone-gw_Fiik-Znc",
    "Joël Vogt",
  ),
  "participant:chidera-maxwell-aube": photo(
    "photo-1577648735394-9c41449a1f6f",
    "man-raising-his-left-hand-with-microphone-bl1_IhZL6Pc",
    "A J.",
  ),
  "participant:styrofoam-cathedral": photo(
    "photo-1731428820375-cab6f9898a36",
    "a-man-playing-a-guitar-on-a-stage-rxEhK7mB5_g",
    "Evgeniy Smersh",
  ),
  "participant:sunday-flyers": photo(
    "photo-1464666495445-5a33228a808e",
    "photography-of-group-of-people-sitting-on-bench-0t7PNNZlTC0",
    "俊逸 余",
  ),
  "participant:ottoline-grey": photo(
    "photo-1762793193641-cfcd178596f4",
    "woman-with-blue-guitar-by-the-ocean-GXivEAFwNKQ",
    "sammy swae",
  ),
  "participant:quorum-of-crows": photo(
    "photo-1611898979774-e202e8e9ffbe",
    "man-playing-guitar-on-stage-HvWWo_dyFJQ",
    "Max Brinton",
  ),
  "participant:tangent-line": photo(
    "photo-1541804627596-3b5b9ef58c93",
    "band-playing-musical-instruments-FU1KddSIIR4",
    "Alex Zamora",
  ),
  "participant:yusra-haddad-comeau": photo(
    "photo-1785150418891-cf5709c9ddb1",
    "young-woman-playing-violin-outdoors-on-a-wooden-bridge-B4iG0n9ZHcA",
    "Chidera Faustina Okeke",
  ),
  "participant:minor-hockey-parents": photo(
    "photo-1759415535838-33b2835316d2",
    "man-singing-and-playing-guitar-on-stage-RPwbRZQSCWE",
    "Les Taylor",
  ),
  "participant:soft-launch": photo(
    "photo-1669138965913-f1e435778078",
    "two-men-looking-at-camera-rGdvyrAeOHE",
    "lucas clarysse",
  ),
  "participant:dashiell-okoye": photo(
    "photo-1666500430839-bf86a6476ecb",
    "a-man-playing-a-violin-peqhxuFswfs",
    "Kevin Loesch",
  ),
  "participant:clothesline-telegraph": photo(
    "photo-1634027593002-f0b652051278",
    "a-group-of-men-standing-next-to-each-other-on-a-sidewalk-mUOdZXcEHIw",
    "Maksim Zhashkevych",
  ),
  "participant:dial-tone-revival": photo(
    "photo-1504637929313-c8eebe7c27af",
    "man-singing-with-band-mates-on-gray-concrete-room-hxqFzAN-5dw",
    "Hernan Carlos",
  ),
  "participant:ravenna-sokolov": photo(
    "photo-1549209486-09dafa74f944",
    "woman-playing-accordion-T63MMPZrqsE",
    "OB OA",
  ),
  "participant:aboiteau": photo(
    "photo-1792160385528-32581ce9045a",
    "woman-playing-violin-in-dim-room-jJ028iZdHvI",
    "Bruno da Costa",
  ),
  "participant:customer-parking-only": photo(
    "photo-1569529787187-de9dc5347a91",
    "man-playing-electric-bass-guitar-in-grayscale-photography-wTKU2Zbp8Jo",
    "Hans Eiskonen",
  ),
  "participant:linnea-abara": photo(
    "photo-1648134891225-1778502b7d34",
    "a-woman-kneeling-down-on-the-ground-in-front-of-a-wall-dp7CjOilqO8",
    "Diyar Shahbaz",
  ),
  "participant:goodnight-dispatcher": photo(
    "photo-1760160741839-c272378f0bc9",
    "musicians-performing-on-stage-with-guitars-C_3IJGV3G1c",
    "Brooke Balentine",
  ),
  "participant:paper-mill-sunset": photo(
    "photo-1768966462232-3e620319f45f",
    "musician-performing-on-stage-with-drums-and-keyboards-fdIO3Kv1a5A",
    "Harrisun S",
  ),
  "participant:cosima-ferreira-low": photo(
    "photo-1551759861-683c693471e2",
    "woman-playing-piano-inside-house-to5wNMSt6QQ",
    "Levi Williams",
  ),
  "participant:flood-the-ice": photo(
    "photo-1575672913784-11a7cd4f25f4",
    "people-with-musical-instruments-performing-fPKqpUbTL4Y",
    "Natalie Parham",
  ),
  "participant:bore-tide-drone": photo(
    "photo-1559625582-9339b608fb1d",
    "man-playing-electric-guitar-7c-sMgpYfe4",
    "Kate Darmody",
  ),
  "participant:evander-whitlock-sy": photo(
    "photo-1778847545813-019462f8ece5",
    "a-man-singing-into-a-microphone-on-stage-B-JKf0bs5sU",
    "Bemnet Mesfin",
  ),
  "participant:stovetop-radio": photo(
    "photo-1758839448253-77452723ccc1",
    "two-musicians-play-guitar-and-accordion-on-street-4lHXOix-X9I",
    "Melanie Chan",
  ),
  "participant:highbeam-etiquette": photo(
    "photo-1731337149604-6b41bb6fa42e",
    "a-group-of-people-that-are-standing-in-front-of-a-microphone-eVh6LUKaaMQ",
    "Umanoide",
  ),
  "participant:noemie-castonguay-ali": photo(
    "photo-1648090326914-fcf7ad3f5aa1",
    "a-woman-with-long-hair-and-headphones-on-a-stage-QfrpVcwmCM8",
    "Abstral Official",
  ),
  "participant:spare-room-symphony": photo(
    "photo-1556298183-a7ba6248bc58",
    "person-playing-gold-trumpet-HeWRZ5-5Kt0",
    "Bruno Justo Pego",
  ),
  "participant:second-shift-revue": photo(
    "photo-1606403444347-fdd6b74492d1",
    "man-in-black-suit-standing-near-drum-set-Cknyec2RnrE",
    "Music HQ",
  ),
  "participant:greta-nakashima-boyle": photo(
    "photo-1667361354275-9cf7a063f849",
    "a-woman-holding-a-guitar-a5kPBmndbg8",
    "Rafi Ashraf",
  ),
  "participant:marguerite-tolliver-ansah": photo(
    "photo-1658498613819-6f3ab24df253",
    "a-woman-in-a-blue-dress-q8VnY7esGFE",
    "Jabari Timothy",
  ),
  "participant:callum-reyes-macisaac": photo(
    "photo-1681855178578-4535aba9b305",
    "a-man-with-a-beard-playing-a-guitar-VKHwG0LdyPQ",
    "Vitalii Khodzinskyi",
  ),
  "participant:priya-sandhu-leclair": photo(
    "photo-1640557152546-56ec95185f45",
    "a-woman-sitting-on-a-couch-with-a-drum-ZfgQjHlXX2Y",
    "Sajad Nori",
  ),
  "participant:dov-abramson-kite": photo(
    "photo-1672445537316-3da6628a1096",
    "a-man-talking-on-a-cell-phone-while-wearing-headphones-fxuhp8Ep33I",
    "OMID",
  ),
  "participant:ngozi-bellefleur": photo(
    "photo-1531123897727-8f129e1688ce",
    "women-holding-her-collar-standing-near-wall-J1OScm_uHUQ",
    "Prince Akachi",
  ),
  "participant:thaddeus-whynot": photo(
    "photo-1785776286219-027294563097",
    "a-bearded-man-with-clasped-hands-looking-down-pensively-ervh-I031O8",
    "Vitaliy Shevchenko",
  ),
  "participant:sunniva-paulsen-boyd": photo(
    "photo-1524550158212-33f2ff985344",
    "woman-wearing-white-crew-neck-shirt-behind-trees-during-daytime-mRelDTGo3HY",
    "Vladislav Nikonov",
  ),
  "participant:iolanthe-chen": photo(
    "photo-1691495257420-bc31c53097f2",
    "a-woman-standing-in-front-of-a-tree-bYPKdhZimic",
    "Cunyu 7",
  ),
  "participant:rafael-doucette-nkemelu": photo(
    "photo-1515190962763-c7cd8b16b25c",
    "bokeh-photography-of-man-wearing-blue-top-RqdkfHl0L3A",
    "Dani",
  ),
  "participant:bettina-kraus-oyelaran": photo(
    "photo-1506863530036-1efeddceb993",
    "grayscale-photo-of-woman-wearing-necklace-and-top-0fN7Fxv1eWA",
    "Rachel McDermott",
  ),
  "participant:jasper-thibodeau-lin": photo(
    "photo-1518725522904-4b3939358342",
    "shallow-focus-photography-of-man-in-yellow-crew-neck-shirt-TBUA5KHJn6k",
    "Arjunsyah",
  ),
  "participant:anouk-marsolais": photo(
    "photo-1517462964-21fdcec3f25b",
    "portrait-photograph-of-woman-in-gray-and-brown-coat-NTjSR3zYpsY",
    "Ethan Haddox",
  ),
  "activity:opening-night-party": photo(
    "photo-1687511844598-165c1fc387cc",
    "a-crowd-of-people-at-a-concert-with-their-hands-in-the-air-ZFs2mOpjeQ8",
    "Ophélie Bonavita",
  ),
  "activity:prairie-wind": photo(
    "photo-1789397287026-1175d26c41d9",
    "man-playing-bass-guitar-on-stage-76tO9VEcZXw",
    "Myles Grim",
  ),
  "activity:pinhole-records-night": photo(
    "photo-1590026821754-7075cf10626e",
    "man-in-black-t-shirt-playing-electric-guitar-on-stage-KyBy78c1lww",
    "Ryan Ancill",
  ),
  "activity:fog-radio-presents-north-end-loud": photo(
    "photo-1731427531090-40147cc39246",
    "a-crowd-of-people-at-a-concert-with-their-hands-in-the-air--0YdaDiUlz0",
    "Evgeniy Smersh",
  ),
  "activity:acadie-after-dark": photo(
    "photo-1553819282-f334e59ec713",
    "man-playing-guitar-mn9zAs9gYXQ",
    "Wesley Tingey",
  ),
  "activity:heavy-harbour-matinee": photo(
    "photo-1546708770-589dab7b22c7",
    "rock-band-on-stage-uCZVEo8iT9Q",
    "Sebastian Ervi",
  ),
  "activity:closing-night-last-call-at-the-gantry": photo(
    "photo-1533174072545-7a4b6ad7a6c3",
    "people-gathering-on-concert-field-bn-D2bCvpik",
    "Danny Howe",
  ),
  "activity:opening-keynote-small-rooms-long-careers": photo(
    "photo-1600779547877-be592ef5aad3",
    "musical-instruments-on-hazy-stage-LHR6tUw8N34",
    "Magnus Lunay",
  ),
  "activity:who-pays-for-a-forty-minute-set": photo(
    "photo-1677699132092-1833273ab6c6",
    "a-person-holding-a-knife-in-a-wooden-box-BSHbAPFOrho",
    "Amr Taha™",
  ),
  "activity:mastering-for-people-who-mix-in-bedrooms": photo(
    "photo-1601814924207-dc1ee8e9e979",
    "woman-in-white-shirt-sitting-on-chair-AbHLKzAT1Sw",
    "Sincerely Media",
  ),
  "activity:touring-a-country-this-wide": photo(
    "photo-1467779009031-53938b78ca38",
    "grayscale-photo-of-three-men-sitting-on-vehicle-seats-rg1Z9NtEa80",
    "Luke Porter",
  ),
  "activity:read-your-first-contract": photo(
    "photo-1627518788331-b3b7fdaa382f",
    "person-writing-on-white-paper-wB9iWZKwljw",
    "Signature Pro",
  ),
  "activity:grants-without-tears": photo(
    "photo-1772690445981-78b22eacda4b",
    "panel-discussion-with-speakers-and-audience-at-a-table-3BwoM8zNYwo",
    "Riccardi Media",
  ),
  "activity:getting-a-song-on-screen": photo(
    "photo-1771574203200-0ec88f162fe0",
    "empty-cinema-hall-with-red-seats-and-large-screen-GvJBboqOebI",
    "Adhitya Sibikumar",
  ),
  "activity:advance-a-show-the-one-page-tech-rider": photo(
    "photo-1573339886430-32442b7ab985",
    "pile-of-black-train-cases-dK7OE1bPLu8",
    "Ben Tofan",
  ),
  "activity:in-conversation-tamsin-okoro-leduc": photo(
    "photo-1609906634385-33e4233c6d61",
    "black-chairs-on-brown-wooden-floor-PYD-A_40D8E",
    "Amila Weerasinghe",
  ),
  "activity:protect-your-ears": photo(
    "photo-1645536729479-83c35cb5411d",
    "a-bunch-of-speakers-that-are-sitting-on-a-table-k4OGWhNqBsI",
    "Steve Pancrate",
  ),
  "activity:radio-still-breaks-bands": photo(
    "photo-1688039763592-19d77744322e",
    "a-microphone-with-a-laptop-in-the-background-kVEjALqUqPk",
    "Koen Sweers",
  ),
  "activity:write-the-grant-in-ninety-minutes": photo(
    "photo-1522202176988-66273c2fd55f",
    "three-people-sitting-in-front-of-table-laughing-together-g1Kr4Ozfoac",
    "Brooke Cagle",
  ),
  "activity:all-ages-or-nothing": photo(
    "photo-1770155374365-1b7d15906ac9",
    "empty-chairs-and-music-stands-on-stage-dIGYalC67v4",
    "Sebastian Schuster",
  ),
  "activity:your-label-is-three-people-and-a-spreadsheet": photo(
    "photo-1542208998-f6dbbb27a72f",
    "assorted-title-books-on-display-fDW-BoHRMKE",
    "Mick Haupt",
  ),
  "activity:in-conversation-the-quiet-furnace-on-ten-years-in-a-van": photo(
    "photo-1703764888226-aea5fb3d946b",
    "a-group-of-men-standing-on-top-of-a-stage-m-AHjzVVvtA",
    "Mad Knoxx Deluxe",
  ),
  "activity:press-kit-clinic": photo(
    "photo-1723180046558-99325d43d732",
    "a-man-taking-a-picture-of-a-crowd-of-people-PIPa3JQJ6i8",
    "Evgeniy Smersh",
  ),
  "activity:sober-on-tour-well-on-tour": photo(
    "photo-1574285013280-e4559d202ef6",
    "person-sitting-on-black-chair-playing-guitar-S_jj9KZclo4",
    "Aqqib Maula",
  ),
  "activity:closing-keynote-what-a-city-owes-its-venues": photo(
    "photo-1774915065726-b78961464f43",
    "couple-walks-past-a-brightly-lit-cafe-at-night-xcPhazGutBM",
    "Aida Sam",
  ),
  "activity:songwriting-circle": photo(
    "photo-1765294660989-7c139927a612",
    "three-men-playing-guitars-and-singing-9i2yHWBO7LM",
    "BaljkanN4 📸",
  ),
  "place:gantry": photo(
    "photo-1566808907623-51b8fc382454",
    "band-performing-on-stage-_5MoVxUZxEw",
    "Rahul Kukreja",
  ),
  "place:gantry-loft": photo(
    "photo-1514320291840-2e0a9bf2a9ae",
    "music-room-with-lights-turned-on-gUK3lA3K7Yo",
    "John Matychuk",
  ),
  "place:ballast": photo(
    "photo-1622743941533-cde694bff56a",
    "people-watching-concert-during-night-time-3dVHPcXXJ8A",
    "Daniel Robert Dinu",
  ),
  "place:ballast-basement": photo(
    "photo-1709131407822-84a466b130c2",
    "a-blurry-photo-of-a-man-dancing-in-a-club-z0JA_ArZFKE",
    "Roberto Rendon",
  ),
  "place:net-loft": photo(
    "photo-1761163924901-2ed45af2c8c6",
    "musicians-performing-with-keyboards-on-a-stage--WsWcSHw8bU",
    "Sander Hallaste",
  ),
  "place:halyard": photo(
    "photo-1574267432309-3c7d5ed31b9e",
    "schouwburg-ogterop-meppel-theater-dPeMksg59lA",
    "Denise Jans",
  ),
  "place:lantern-hall": photo(
    "photo-1759306725469-ce04b6600540",
    "grand-hall-with-two-pianos-and-empty-chairs-blUxNOhXzk0",
    "Roman Kravtsov",
  ),
  "place:pilot-light": photo(
    "photo-1779551244390-800538b30e23",
    "two-musicians-play-guitar-and-wind-instrument-in-a-pub-NlE1B05GdS0",
    "Jonathan Borba",
  ),
  "place:dory-club": photo(
    "photo-1630395822970-acd6a691d97e",
    "people-watching-concert-during-night-time-UV3GmG_HEqI",
    "Kajetan Sumila",
  ),
  "place:brine": photo(
    "photo-1764649841578-b8235a698e89",
    "disco-ball-and-illuminated-record-shelf-at-night-MjvPFhoAAtM",
    "Angel Maldonado",
  ),
  "place:rope-walk": photo(
    "photo-1572299448190-d7a84f6e6bc9",
    "lighted-pendant-lamps-rjFSuf6fEc8",
    "Jason Leung",
  ),
  "place:assembly": photo(
    "photo-1646241650728-4f9b9557251f",
    "a-dining-room-with-a-long-table-and-chairs-JlP-3f5wge4",
    "Growth + Co.",
  ),
  "place:slackwater": photo(
    "photo-1778034951254-63452b7b77cd",
    "beer-taps-and-bottles-behind-a-bar-_l3w8HwJCL4",
    "Declan Sun",
  ),
  "place:barrel-room": photo(
    "photo-1781460838023-3edf0dda85a8",
    "music-stage-with-instruments-chair-and-drums-in-yellow-light-KcnZbFV3YLc",
    "Barney Goodman",
  ),
  "place:tin-whistle": photo(
    "photo-1615621734603-04c156e22380",
    "people-sitting-on-chair-inside-restaurant-3D16OnkFv4I",
    "Sean Benesh",
  ),
  "place:ferrywake": photo(
    "photo-1760084459386-f389fc684921",
    "cozy-cafe-interior-with-tables-chairs-and-staircase-hyNY0JIxnm0",
    "Nguyen Mazic",
  ),
  "place:monkfish": photo(
    "photo-1795255692090-4508ba60ca46",
    "jazz-band-performing-on-stage-CHFqaiNuSJU",
    "Jose Antonio Gallego Vázquez",
  ),
  "place:chandlery": photo(
    "photo-1796417757792-db39126de789",
    "people-climbing-rooftop-stairs-in-lisbon-3vlQnJsXvB4",
    "Josip Ivanković",
  ),
  "place:signal-hall": photo(
    "photo-1785061382359-e0d1fc91a893",
    "empty-music-venue-stage-with-a-person-setting-up-equipment-4uWnpsl5SiE",
    "Cord Allman",
  ),
  "place:velvet-barnacle": photo(
    "photo-1543007630-9710e4a00a20",
    "turned-on-filament-bulb-lights-at-bar-counter-Zrp9b3PMIy8",
    "qui nguyen",
  ),
  "place:low-ceiling": photo(
    "photo-1672841284521-902007897fe8",
    "a-person-on-a-stage-with-red-lights-J_jdWPyaNDo",
    "Baptiste MEREL",
  ),
  "place:annex": photo(
    "photo-1773020607433-7bdd3bf3fdee",
    "a-wooden-building-with-lights-on-at-dusk--lCwhGMm_xs",
    "Mason",
  ),
  "place:chart-room": photo(
    "photo-1777326587610-1ddcce610a5c",
    "empty-conference-room-with-chairs-arranged-in-a-circle-Bx7nJG0x6xo",
    "Kin Shing Lai",
  ),
  "place:engine-room": photo(
    "photo-1770816307817-2fa6131e3a9b",
    "modern-dining-area-with-long-tables-and-chairs-BrlIqTYR190",
    "Tim Schmidbauer",
  ),
  "place:night-kitchen": photo(
    "photo-1607947500315-dc88678fca88",
    "people-walking-on-street-during-night-time-a3dhUC7EhYg",
    "Cesar Bretana Gonzalez",
  ),
  "article:full-lineup": photo(
    "photo-1584762017375-9125b7918bdc",
    "grayscale-photo-of-man-playing-guitar-kJ3l27qxBfI",
    "Steven Aguilar",
  ),
  "article:set-times": photo(
    "photo-1733272568673-740affa51c5a",
    "a-pair-of-shoes-sitting-on-top-of-a-table-7bDztUSSIEA",
    "Liz Berry",
  ),
  "article:conference-programme": photo(
    "photo-1515168985652-8454bcc8fcaf",
    "people-watching-at-a-room-FDV1BaKNKEo",
    "Antenna",
  ),
  "article:how-wristbands-work": photo(
    "photo-1587517942200-a1e562dc8d7d",
    "woman-in-white-long-sleeve-shirt-holding-starbucks-cup-SZ_K7wC54cs",
    "Globelet Reusable",
  ),
  "article:getting-home": photo(
    "photo-1759751048623-2a4824e87ccc",
    "train-station-platform-at-night-with-lights-on-rRAxwFUl7E8",
    "Benoit Roy",
  ),
  "article:one-more-headliner": photo(
    "photo-1678656037828-371b7029cf10",
    "a-person-standing-in-a-dark-room-with-smoke-coming-out-of-the-ceiling-ZfcfV7fhLvE",
    "Matt Benson",
  ),
  "article:thank-you": photo(
    "photo-1524368535928-5b5e00ddc76b",
    "band-performing-on-stage-in-front-of-people-m1WZS5ye404",
    "Vishnu R Nair",
  ),
  "late-night-eats:third-shift-donair": photo(
    "photo-1699728088614-7d1d4277414b",
    "a-person-holding-a-sandwich-with-meat-and-vegetables-sPmF7MNzdnU",
    "Yoad Shejtman",
  ),
  "late-night-eats:slurp-shop": photo(
    "photo-1526318896980-cf78c088247c",
    "ramen-dish-qom5MPOER-I",
    "Bon Vivant",
  ),
  "late-night-eats:low-tide-fry": photo(
    "photo-1697748836791-9ddf7e616ece",
    "a-white-plate-topped-with-fried-fish-and-fries-DyGo_AGOQwI",
    "Winston Tjia",
  ),
  "late-night-eats:slice-of-fog": photo(
    "photo-1544982503-9f984c14501a",
    "pepperoni-pizza-OklpRh8-Sns",
    "Peter Bravo de los Rios",
  ),
  "late-night-eats:good-root": photo(
    "photo-1547496502-affa22d38842",
    "vegetable-salad-in-gray-bowl-AiHJiRCwB3w",
    "Yoav Aziz",
  ),
  "late-night-eats:midnight-oatcake": photo(
    "photo-1520903366097-883405842889",
    "pile-of-cookies-on-plate-M3dNCIPzdtg",
    "Nathan Dumlao",
  ),
  cover: photo(
    "photo-1545128485-c400e7702796",
    "people-partying-inside-room-m41k1lTzjVM",
    "Pim Myten",
  ),
};
