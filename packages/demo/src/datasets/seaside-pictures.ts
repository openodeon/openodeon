/**
 * The photographs of Chanclachella, by what they stand for: photographs published on Unsplash
 * under its licence, each credited to its photographer. The people in them are not the made-up
 * artists and guests they stand for.
 */
import type { DPicture } from "../types.ts";

const photo = (photo: string, page: string, by: string): DPicture => ({ photo, page, by });

export const PICTURES: Record<string, DPicture> = {
  "participant:los-trasnochadores": photo(
    "photo-1779378187156-dd6ab9a97f08",
    "four-men-in-hats-and-suspenders-hold-musical-instruments-NxXuPic8YA8",
    "Scott Goodwill",
  ),
  "participant:harmattan-express": photo(
    "photo-1630952588638-78ccb7d12f8e",
    "2-men-in-white-crew-neck-t-shirts-2Mht1fNGb1o",
    "Kingsley Osei-Abrah",
  ),
  "participant:la-chalupa-electrica": photo(
    "photo-1676149489395-85d11ebeb5bf",
    "a-group-of-people-standing-next-to-each-other-yW3M0dcpU3o",
    "Елизавета Крылова",
  ),
  "participant:the-windward-assembly": photo(
    "photo-1632500106745-fbbddeb8b8d5",
    "a-group-of-men-sitting-next-to-each-other-dSPZklmAs9A",
    "Rupinder Singh",
  ),
  "participant:los-hijos-del-faro": photo(
    "photo-1561554023-1d595ab7ef40",
    "four-people-standing-near-a-white-wall-during-daytime-mrhvKRSdd-w",
    "Shoeib Abolhassani",
  ),
  "participant:djeliya-nova": photo(
    "photo-1779870634429-1fef5c462c4e",
    "three-young-men-in-white-shirts-and-suspenders-against-wood-TM4tbLcmTzg",
    "Bien'arts",
  ),
  "participant:marea-baja-sound-system": photo(
    "photo-1695290513868-8475aa407408",
    "a-man-on-a-crane-working-on-a-stage-I6qiHLYZATo",
    "A Friend",
  ),
  "participant:nyah-solstice": photo(
    "photo-1793408084289-e062e067b742",
    "band-in-red-jackets-playing-music-EeLh1mmtNhQ",
    "Graig Durant",
  ),
  "participant:banda-malecon-62": photo(
    "photo-1716841670207-723e809bb00d",
    "a-group-of-people-playing-instruments-in-a-room-etrsrfe8Ww0",
    "Pierre Goiffon",
  ),
  "participant:los-arquitectos-del-eco": photo(
    "photo-1605004992659-832f10e0b374",
    "group-of-men-in-black-and-white-suit-wyuP1Q3HBbg",
    "Music HQ",
  ),
  "participant:kwabena-osafo": photo(
    "photo-1764670523467-bbe031185b71",
    "band-members-playing-trumpets-on-a-vehicle-CeMyYnRqY6I",
    "Sitraka Mamy Tantely Andriamialijaona",
  ),
  "participant:cumbia-salitre": photo(
    "photo-1558262602-be15409416b5",
    "people-in-band-uniform-riding-in-auto-rickshaw-py_FGeiVKbQ",
    "Akshat Vats",
  ),
  "participant:las-hermanas-zaguan": photo(
    "photo-1724086574467-1423fed46a05",
    "three-women-sitting-on-the-floor-with-their-arms-around-each-other-beg5KdeRo6U",
    "Alexander Mass",
  ),
  "participant:raiz-pacifica": photo(
    "photo-1617137243791-b4fd0f083cd1",
    "man-in-black-suit-jacket-standing-beside-man-in-black-suit-holding-guitar-3UznH7o4Itk",
    "Gama. Films",
  ),
  "participant:the-brixham-shufflers": photo(
    "photo-1521337581100-8ca9a73a5f79",
    "people-playing-guitars-on-the-stage-ABHgx0QXFV0",
    "Vidar Nordli-Mathisen",
  ),
  "participant:tambores-de-ultramar": photo(
    "photo-1764670085286-55cd79507a72",
    "three-men-in-colorful-outfits-playing-drums-ZvlytyUscwE",
    "Sitraka Mamy Tantely Andriamialijaona",
  ),
  "participant:la-abuela-hi-fi": photo(
    "photo-1724858103797-6d388eb1006a",
    "a-bunch-of-speakers-are-stacked-on-top-of-each-other-bv--Xf5Qsy8",
    "Tara-mae Miller",
  ),
  "participant:huerta-rockers": photo(
    "photo-1755789170736-2b16bc8586f4",
    "five-musicians-playing-instruments-in-a-grassy-forest-DQCwwVFt9gY",
    "Savio Cipollari",
  ),
  "participant:orkestar-sedam-vetrova": photo(
    "photo-1580845426571-bba39023291d",
    "man-in-black-suit-playing-brass-saxophone-WlU93-KRmL0",
    "Anna Maurer",
  ),
  "participant:los-ninos-del-garbi": photo(
    "photo-1529377355816-041199697c37",
    "four-men-standing-near-white-house-during-daytime-iJ8ooaoU_38",
    "Gabriel Benois",
  ),
  "participant:la-nyora-ska-band": photo(
    "photo-1786027298446-a26a84b96329",
    "brass-band-in-green-suits-RFnpGrePD54",
    "Diego Costa",
  ),
  "participant:los-primos-del-delta": photo(
    "photo-1667515525866-14f31dc949b5",
    "a-group-of-men-posing-for-a-photo-_z8TcHvmGvI",
    "Freddie Collins",
  ),
  "participant:tortuga-steppers": photo(
    "photo-1780564645646-ef08aa8a81ad",
    "three-men-wearing-glasses-one-holding-an-electric-guitar-faMu0HpojM0",
    "Anton K Wibowo",
  ),
  "participant:salmuera-ska-club": photo(
    "photo-1767000171517-5f0556f13735",
    "four-musicians-posing-on-stone-steps-outside-building-UNKFrhAxYbc",
    "Lolla Woodstock",
  ),
  "participant:mawu-rhythm-collective": photo(
    "photo-1722481744477-d0b0bb2bbba2",
    "a-group-of-people-standing-around-each-other-IdNVDPLtdQY",
    "Ayano Tosin",
  ),
  "participant:cumbia-del-desvio": photo(
    "photo-1770820418866-95eac8e5a497",
    "two-men-playing-saxophones-indoors-28AUUPm3Vvc",
    "Lei Hwang",
  ),
  "participant:lechuza-dub-foundation": photo(
    "photo-1620759180124-198402015b67",
    "grayscale-photo-of-stereo-component-GGoy4as1kZg",
    "John de Jong",
  ),
  "participant:brigada-chancleta": photo(
    "photo-1698961854563-ba2ad6e17dc5",
    "a-group-of-young-men-standing-next-to-each-other-RWa4_HS8a2o",
    "Dwayne joe",
  ),
  "participant:fanfarria-ultramarina": photo(
    "photo-1785493800457-3607ef1e7f7b",
    "vibrant-musicians-in-pink-costumes-playing-brass-instruments-on-stage-AY1ZLeYYGfU",
    "Pierre Goiffon",
  ),
  "participant:ceiba-sound": photo(
    "photo-1585593073513-48cd9f5da2cc",
    "man-in-brown-and-black-button-up-shirt-playing-brown-acoustic-guitar-QIuSxWlaocg",
    "Martín Valdemoros",
  ),
  "participant:gnawa-atlantica": photo(
    "photo-1767929820288-1c08f7d40fbf",
    "man-playing-a-wooden-wind-instrument-outdoors-BuOF-skeXi4",
    "Samuel Adeleke",
  ),
  "participant:vermut-rocksteady-club": photo(
    "photo-1767000295378-3aa6dece5a80",
    "four-men-in-formal-wear-posing-in-opulent-interior-6NP0HUKo_RY",
    "Lolla Woodstock",
  ),
  "participant:township-echo": photo(
    "photo-1764933513906-c91791738271",
    "a-brass-band-plays-music-outdoors-with-a-crowd-watching-netcEhD0pZ0",
    "Sitraka Mamy Tantely Andriamialijaona",
  ),
  "participant:scirocco-ska-orchestra": photo(
    "photo-1582043322834-4f32f068934e",
    "man-in-black-long-sleeve-shirt-playing-trumpet-sx2irIwt9Jw",
    "Gabe Pierce",
  ),
  "participant:addis-tezeta-band": photo(
    "photo-1774298710948-b9f1df77ccf3",
    "musicians-perform-live-on-an-outdoor-stage-UsL1Y6Si2mg",
    "blayne spires",
  ),
  "participant:sonido-jacaranda": photo(
    "photo-1617136785693-54b279bddfeb",
    "4-men-playing-musical-instruments-IbOcKJsFInE",
    "Gama. Films",
  ),
  "participant:lagos-night-shift": photo(
    "photo-1713448721174-d2ca1bcd3fdc",
    "a-group-of-young-people-posing-for-a-picture-1t2IjxZfcIw",
    "Julian Tong",
  ),
  "participant:ironbridge-dub-collective": photo(
    "photo-1645536729183-33ad0e767aef",
    "a-bunch-of-speakers-that-are-sitting-on-a-table-YlSfH5XDAto",
    "Steve Pancrate",
  ),
  "participant:dones-del-dub": photo(
    "photo-1598316560445-1fdee903232e",
    "man-in-black-and-brown-camouflage-jacket-standing-on-glass-floor-KqdH17b5n2E",
    "Obie Fernandez",
  ),
  "participant:dub-de-secano": photo(
    "photo-1769461929909-90ad81432709",
    "wall-of-speakers-with-blue-lighting-BTxrgAoebTw",
    "Zach M",
  ),
  "participant:llevant-hi-fi": photo(
    "photo-1600442715242-3e496a4d7ec8",
    "man-and-woman-singing-on-stage-DVUEGqLDAN0",
    "Karsten Winegeart",
  ),
  "participant:son-del-varadero": photo(
    "photo-1747466404371-ff0f56dca1a6",
    "a-band-poses-on-a-bridge-overlooking-the-city-X6s9Ia75UcQ",
    "Sinisa Lekovic",
  ),
  "participant:iya-ilu-ensemble": photo(
    "photo-1751708692623-44fe44b6bcff",
    "a-musician-plays-a-drum-at-an-outdoor-event-s32L5adnJ24",
    "Michael Umoh",
  ),
  "participant:los-escalabrados": photo(
    "photo-1741700262664-50a767092721",
    "three-men-strike-a-pose-for-a-photo-seGHyr66-xM",
    "HITMAN",
  ),
  "participant:limonero-sound": photo(
    "photo-1747002994414-b3b64a8c2611",
    "a-wooden-speaker-sits-near-vinyl-records-IIIXjYD4fNk",
    "Samuel Regan-Asante",
  ),
  "participant:atalaya-dub-station": photo(
    "photo-1563680401337-b77b5e0be9f7",
    "close-up-photo-of-hanging-speaker-pHSjhC6s80M",
    "Clint Patterson",
  ),
  "participant:papaya-riddim-section": photo(
    "photo-1767000305909-2a30ba6e7d4d",
    "four-men-playing-guitars-outdoors-near-ornate-columns-R7_6koGuvHU",
    "Lolla Woodstock",
  ),
  "participant:chevere-hi-power": photo(
    "photo-1577357136355-a5902e90d8a9",
    "line-of-smiling-five-men-3nz30ORA1Mg",
    "Dmitriy Frantsev",
  ),
  "participant:mar-de-leva": photo(
    "photo-1528808643989-d381fb9a856e",
    "two-men-playing-guitar-O2S_Xfdzgho",
    "Danny Feng",
  ),
  "participant:calle-zumaque": photo(
    "photo-1550924972-6d13419fb0c7",
    "four-men-playing-instruments-MtRfjqCLJaU",
    "Josephine Bevan",
  ),
  "participant:garonne-steppers": photo(
    "photo-1676148354509-f1e313388cca",
    "a-group-of-people-standing-next-to-each-other-1pcNvnbDra0",
    "Елизавета Крылова",
  ),
  "participant:sardinha-dub-club": photo(
    "photo-1645536729159-78eccc72f156",
    "a-wall-full-of-different-types-of-speakers-9rQsbwihYFQ",
    "Steve Pancrate",
  ),
  "participant:elbe-riddim-kollektiv": photo(
    "photo-1793657142160-df777d749a4e",
    "six-men-posing-against-ribbed-wall-mKTEHptkh_c",
    "Timofey Radkevich",
  ),
  "participant:naniwa-ska-parade": photo(
    "photo-1632054553195-bfd7034fee25",
    "a-woman-singing-into-a-microphone-while-playing-guitar-fnYHoNUJUNQ",
    "Abstral Official",
  ),
  "participant:el-pico-de-la-esquina": photo(
    "photo-1617136778830-e15aea8ba3f2",
    "4-men-playing-musical-instruments-vqXcDlwbItU",
    "Gama. Films",
  ),
  "participant:cerro-alegre-reggae": photo(
    "photo-1627326275129-4e8863100641",
    "4-women-standing-near-white-concrete-building-during-daytime-1ht-InpqmlA",
    "Nicolas Ladino Silva",
  ),
  "participant:kowhai-roots": photo(
    "photo-1554940097-4add3a762b8f",
    "four-men-standing-on-front-of-woods-iUoulkepQXE",
    "Arthur Debons",
  ),
  "participant:xarxa-roots": photo(
    "photo-1767000319030-523ab20cc80e",
    "four-musicians-stand-together-outdoors-near-a-gate-v3IiURNa_k4",
    "Lolla Woodstock",
  ),
  "participant:la-banda-del-cangrejo": photo(
    "photo-1785782641376-3462be9104a2",
    "three-men-playing-brass-instruments-on-a-dimly-lit-stage-oa-8h-Tk65I",
    "Pierre Goiffon",
  ),
  "participant:lady-calima": photo(
    "photo-1522863602463-afebb8886ab2",
    "woman-performing-on-stage-HAAsKeZbHAc",
    "Josh Rocklage",
  ),
  "participant:papa-zeke-montrose": photo(
    "photo-1615422079250-5d9aa901ef1b",
    "man-in-white-blue-and-red-plaid-button-up-shirt-wearing-red-knit-cap-UX0D8W5JSyg",
    "Jeremy Brady",
  ),
  "participant:empress-odalys": photo(
    "photo-1597169428801-7c1adf2623bd",
    "woman-in-black-sleeveless-dress-singing-uDAr4KFKY40",
    "Obie Fernandez",
  ),
  "participant:selector-tramuntana": photo(
    "photo-1653423954398-7a83c64049f6",
    "a-man-wearing-headphones-and-a-white-shirt-bzWm0b0llS4",
    "Nick Gosset",
  ),
  "participant:tommy-pimento": photo(
    "photo-1786041066660-657c178468eb",
    "man-in-sunglasses-and-hat-performs-with-microphone-on-stage--7oKEXQgrgA",
    "Paulo Cristovam",
  ),
  "participant:efua-lartekai": photo(
    "photo-1585619443911-c2bb23fb2a49",
    "man-in-red-blue-and-white-floral-button-up-shirt-playing-guitar-0-GoL4eh4NI",
    "Victor Eke",
  ),
  "participant:hermano-leon": photo(
    "photo-1609833545986-4ea566a4dc65",
    "man-in-black-button-up-shirt-and-brown-and-white-scarf-wearing-black-hat-35xxKIrKzNc",
    "Tim Mossholder",
  ),
  "participant:dama-ebano": photo(
    "photo-1717278920189-f69e4697dcc1",
    "a-woman-singing-into-a-microphone-on-stage-tVIr-X6zAiQ",
    "Elianna Gill",
  ),
  "participant:queen-marabu": photo(
    "photo-1771340589922-224097cb7eb9",
    "a-woman-in-a-blue-dress-sings-into-a-microphone-Jt8OP2qyX54",
    "Olek Buzunov",
  ),
  "participant:soledad-brava": photo(
    "photo-1699521377681-b3aac449a4c6",
    "a-woman-in-a-white-dress-singing-into-a-microphone-fASjJxLSLOQ",
    "Alex Cooper",
  ),
  "participant:ms-guava": photo(
    "photo-1759415519170-6f78e9784cdd",
    "woman-singing-into-a-microphone-wearing-a-beanie-9YbOSiNwZ7s",
    "Les Taylor",
  ),
  "participant:sona-drame": photo(
    "photo-1680102028080-dc36082a81f6",
    "a-close-up-of-a-person-playing-a-musical-instrument-nm7pZiAlpf0",
    "Matt Benson",
  ),
  "participant:petirrojo": photo(
    "photo-1599467556385-48b57868f038",
    "man-in-gray-v-neck-long-sleeve-shirt-playing-brown-acoustic-guitar-JNl7o-Mj2cc",
    "Luke Thornton",
  ),
  "participant:deejay-anchoa": photo(
    "photo-1549045469-68d0f4ce85c7",
    "man-on-stage-EfMqOhtst7E",
    "Brandon Erlinger-Ford",
  ),
  "participant:abril-carmesi": photo(
    "photo-1521198022873-af0f772bf653",
    "woman-singing-on-wireless-microphone-CTlRgg7Gfmw",
    "Vidar Nordli-Mathisen",
  ),
  "participant:dj-buganvilla": photo(
    "photo-1617424969039-a0a00d63f5e2",
    "woman-in-white-tank-top-wearing-blue-and-green-knit-cap-S-XlukHjSEs",
    "Muhammadh Saamy",
  ),
  "participant:selectora-ponent": photo(
    "photo-1787784318257-763d1160fe87",
    "woman-dj-performing-in-nightclub-0dqJ0a1mXVA",
    "Shiv Eshwath Aadhi",
  ),
  "participant:marisol-quintanar": photo(
    "photo-1595085610896-fb31cfd5d4b7",
    "woman-in-red-shirt-smiling-oOhTXx5mJqI",
    "Rita Malçok",
  ),
  "participant:ifeoma-aduba": photo(
    "photo-1601583844062-7487c80b56b7",
    "woman-in-white-crew-neck-shirt-bL5mIaa_-pI",
    "Lawless Capture",
  ),
  "participant:teo-balaguer": photo(
    "photo-1600486913747-55e5470d6f40",
    "man-in-cap-and-green-shirt-pUhxoSapPFA",
    "Jeffrey Keenan",
  ),
  "participant:nerea-ibarrondo": photo(
    "photo-1667053508464-eb11b394df83",
    "a-woman-with-a-straight-face-JRa8lCQQhSs",
    "Dmitry Ganin",
  ),
  "participant:aurelio-santacreu": photo(
    "photo-1507126117511-e87526de90e2",
    "grayscale-photography-of-man-FMNRnXT4ffg",
    "🇸🇮 Janko Ferlič",
  ),
  "participant:kadiatou-sylla": photo(
    "photo-1644718847160-52a922094f69",
    "a-close-up-of-a-person-with-curly-hair--ZZXtCLCq5s",
    "Levi Meir Clancy",
  ),
  "participant:chano-ferrer": photo(
    "photo-1791377793619-85af874bad46",
    "paint-splattered-drums-on-stage-T8feYrZvysc",
    "Kwami Fattah Al Sissi",
  ),
  "participant:lucia-montaner": photo(
    "photo-1724690336308-02af024b76ab",
    "a-woman-standing-in-a-field-with-her-hair-blowing-in-the-wind-yAggztEQFsA",
    "Tima Ilyasov",
  ),
  "participant:ximena-poblete": photo(
    "photo-1772989665252-7cb41ae759cc",
    "woman-with-freckles-resting-her-chin-on-her-arms-EnppVuXbcCE",
    "Alexander Aguero",
  ),
  "participant:pau-rosello": photo(
    "photo-1480455624313-e29b44bbfde1",
    "man-wearing-maroon-v-neck-t-shirt-in-forest-agGIKYs4mYs",
    "Drew",
  ),
  "participant:carmela-ortuno": photo(
    "photo-1734622536744-3ee344d5248d",
    "a-woman-wearing-a-black-hat-and-a-black-jacket-FBOsX-H9QcU",
    "Shutter Speed",
  ),
  "participant:bruno-vidal-armengol": photo(
    "photo-1600603406200-5b2a104684ac",
    "man-in-white-crew-neck-shirt-_gDoyVv5F4c",
    "Vicky Hladynets",
  ),
  "participant:amina-el-idrissi": photo(
    "photo-1762438473679-0a6a4de908b3",
    "young-woman-with-windblown-hair-in-a-field-E6GngziykS0",
    "Iryna Studenets",
  ),
  "participant:jordi-vallverdu": photo(
    "photo-1536549864496-5c5eb5125f00",
    "mens-blue-zip-up-jacket-i6GlzjjUapg",
    "Cris S.",
  ),
  cover: photo(
    "photo-1786529453033-d5ebbce3af02",
    "music-festival-crowd-on-beach-UbrW6-p6JjU",
    "snap wander",
  ),
  "place:site": photo(
    "photo-1785149882064-ff2f94b2e1eb",
    "spectators-enjoying-a-beach-volleyball-tournament-at-sunset-u_1VzrGRjGc",
    "chaim weingarten",
  ),
  "place:main": photo(
    "photo-1787169143208-455decfe5da7",
    "music-festival-crowd-at-seaside-concert-xMBpfTZ9OAs",
    "Glen Pearson",
  ),
  "place:dub": photo(
    "photo-1574672009742-218e990bec89",
    "man-standing-on-stage-with-strobe-lights-BEy1Yzfv4G4",
    "A J.",
  ),
  "place:dancehall": photo(
    "photo-1781932234212-0e8fe4e03326",
    "a-guitarist-and-singer-perform-live-on-an-outdoor-stage-O_B6914lLWk",
    "Felipe Oliveira",
  ),
  "place:showcase": photo(
    "photo-1785594934276-c26ed4454c10",
    "three-musicians-perform-outdoors-with-guitars-and-an-upright-bass-Vmye-mw4rBU",
    "SM Rodriguez",
  ),
  "place:beach": photo(
    "photo-1672658556599-fbc5e3ad2ef7",
    "a-boat-dock-with-a-gazebo-on-top-of-it-5QdmUjjYoZE",
    "engin akyurt",
  ),
  "place:forum": photo(
    "photo-1635702788066-f74adcbee7f2",
    "a-group-of-people-sitting-around-a-picnic-table-CQ6JYslwW2E",
    "Ashley Owen",
  ),
  "place:workshop": photo(
    "photo-1766932901295-d4185660341b",
    "adults-and-children-crafting-at-tables-with-plants-ukTZrFNqCXU",
    "Luba Glazunova",
  ),
  "place:kids": photo(
    "photo-1527490087278-9c75be0b8052",
    "three-children-sitting-on-grass--Ux5mdMJNEA",
    "Charlein Gracia",
  ),
  "place:calm": photo(
    "photo-1559965368-a6adb91e12fe",
    "white-textile-on-hammock-s8ebg13PGIM",
    "Steph Quernemoen",
  ),
  "place:campsite": photo(
    "photo-1520095972714-909e91b038e5",
    "a-woman-raising-her-arms-in-the-air-in-front-of-tents-DSB1MZWsGco",
    "Krists Luhaers",
  ),
  "place:market": photo(
    "photo-1660155002400-77cdf1a04e0b",
    "people-at-a-market-ZJ2Dh2_IJuk",
    "Ummano Dias",
  ),
  "place:food-court": photo(
    "photo-1638132704781-d1bdc0f43a6c",
    "a-group-of-people-standing-around-a-tent-xmvXKDRpa9M",
    "Kate Trysh",
  ),
  "place:chiringuito": photo(
    "photo-1537639622086-73570d45a9ec",
    "empty-brown-wooden-cottage-l1ZkOpQYZJQ",
    "Xavier  Coiffic",
  ),
  "place:merch": photo(
    "photo-1778186495108-d8847d2cbaef",
    "t-shirts-and-clothing-displayed-at-an-outdoor-market-stall-cURti4PghZQ",
    "billow926",
  ),
  "activity:from-sound-system-to-festival-seventy-years-of-speakers-in-the-street": photo(
    "photo-1763934385403-4ffd196bf81e",
    "large-wooden-boombox-mural-on-a-fence-BU7AgS0FKhI",
    "Richard Hedrick",
  ),
  "activity:women-at-the-controls": photo(
    "photo-1708094018385-1d974a5cd830",
    "a-woman-with-long-hair-is-djing-at-a-table-00W9qOccmB4",
    "Emily Morter",
  ),
  "activity:in-conversation-with-papa-zeke-montrose": photo(
    "photo-1641677063100-bb23e1dc4635",
    "a-group-of-people-standing-around-a-tent-TpotKbXbfpg",
    "Chananchida Nokjan",
  ),
  "activity:afro-cuban-percussion-for-new-hands": photo(
    "photo-1565103001988-2de7a0a7c7f7",
    "a-group-of-people-playing-musical-instruments-in-a-park-IXAXvNrLifc",
    "Sara Cottle",
  ),
  "activity:african-dance-to-live-drums": photo(
    "photo-1660675134044-6f1990caba94",
    "a-group-of-people-dancing-Ji7swF510oM",
    "Emmanuel Yeboah Okine",
  ),
  "activity:ital-cooking-slow-food-no-meat": photo(
    "photo-1725483990707-1584a62acd0f",
    "a-pot-filled-with-vegetables-sitting-on-top-of-a-stove-9-nzzhnSBrs",
    "fuseviews",
  ),
  "activity:snorkelling-over-the-posidonia-meadow": photo(
    "photo-1566356650976-6fae5694dc8a",
    "person-snorkling-in-the-sea-1sxp7bWFPhM",
    "Dylan Alcock",
  ),
  "activity:sea-stories-with-carmela": photo(
    "photo-1714646793149-189cc073b387",
    "a-man-reading-a-book-to-a-little-girl-44Nf2vzIhQ8",
    "Vitaly Gariev",
  ),
  "activity:kids-concert-la-banda-del-cangrejo": photo(
    "flagged/photo-1567116681178-c326fa4e2c8b",
    "children-lifting-hands-4EFeD-VTgu4",
    "Erika Giraud",
  ),
  "activity:sunrise-yoga-by-the-sea": photo(
    "photo-1760774714285-61ff516f86c5",
    "people-practicing-yoga-on-a-beach-at-sunset-ilv0SbJUVa0",
    "Tomi Saputra",
  ),
  "activity:sound-bath-with-bowls-and-gongs": photo(
    "photo-1760691313751-98262affa4f9",
    "man-playing-a-large-gong-with-singing-bowls-around-him-YW8BCGO96L8",
    "Kabita Captured",
  ),
  "activity:cuatro-bafles-y-una-furgoneta": photo(
    "photo-1776777473824-6a4d3d04af27",
    "small-storefront-with-snacks-and-posters-displayed-posters-TZpCvKamd4o",
    "Indra Projects",
  ),
  "activity:the-far-shore": photo(
    "photo-1694696693454-656e09c217d9",
    "a-foggy-beach-with-a-boat-in-the-water-c93q1AnL0pw",
    "Ekaterina Nazmeeva",
  ),
  "activity:kiko-and-the-wave": photo(
    "photo-1597097141446-c9ab2b818ea3",
    "man-in-black-wet-suit-riding-white-surfboard-during-daytime-Yt_isNQj1p0",
    "Croyde Bay",
  ),
  "activity:twenty-summers-from-the-pit": photo(
    "photo-1501281668745-f7f57925c3b4",
    "person-holding-smartphone-taking-video-of-a-concert-near-stage-with-lights-during-nighttime-JNuKyKXLh8U",
    "Noiseporn",
  ),
  "activity:how-to-build-a-town-for-30-000-people-in-twelve-days": photo(
    "photo-1759253213801-cccd10bbb3cf",
    "aerial-view-of-a-bustling-outdoor-market-with-many-stalls-y7t1xsahSaE",
    "𝕡𝕒𝕨𝕤 𝕒𝕟𝕕 𝕡𝕣𝕚𝕟𝕥𝕤",
  ),
  "activity:africa-sounds-in-spanish": photo(
    "photo-1788517638532-a883d3f93173",
    "person-in-conical-hat-with-microphone-_d4iu61Berk",
    "Dwayne joe",
  ),
  "activity:posidonia-the-forest-you-cannot-see-from-your-towel": photo(
    "photo-1627023851505-2f44e73b30eb",
    "aerial-view-of-people-on-beach-during-daytime-j5N01RXFGIA",
    "Gabriella Clare Marino",
  ),
  "activity:dubplates-the-culture-of-the-record-nobody-else-has": photo(
    "photo-1622386010273-646e12d1c02f",
    "person-playing-dj-controller-with-purple-lights-KPX_dYb4CJI",
    "Daniel Robert Dinu",
  ),
  "activity:cumbia-one-rhythm-twenty-countries": photo(
    "photo-1597235506549-5392d2b7559a",
    "brown-and-white-drum-set-2uwr5R_EkjU",
    "Manish Vyas",
  ),
  "activity:a-festival-that-leaves-no-mark-on-the-sand": photo(
    "photo-1765227552136-1777a45c4a94",
    "people-enjoy-a-sunny-day-at-a-crowded-beach-umGyjiH9nLY",
    "Lumin Osity",
  ),
  "activity:migrating-with-an-instrument-on-your-back": photo(
    "photo-1524650359799-842906ca1c06",
    "woman-carrying-brown-acoustic-guitar-Wt7XT1R6sjU",
    "Te NGuyen",
  ),
  "activity:making-a-living-from-playing-live": photo(
    "photo-1503528108408-87b0d1c2b785",
    "grayscale-photo-of-man-playing-guitar-YaYcCW1nlqc",
    "Quilia",
  ),
  "activity:open-assembly-the-festival-you-want-next-year": photo(
    "photo-1790477495200-614bc66867fc",
    "crowd-of-people-at-outdoor-event-bILhHErBTpY",
    "Olek Buzunov",
  ),
  "activity:how-a-sound-system-is-built": photo(
    "photo-1791646251241-3a174264d18b",
    "wooden-bookshelf-speakers-with-black-panels-GQi0hKAzBT8",
    "Haseeb Modi",
  ),
  "activity:your-first-vinyl-session": photo(
    "photo-1641573481523-3e0447d7ba86",
    "a-person-that-is-playing-some-kind-of-music-T9YfR-xHjBs",
    "Ivana Cajina",
  ),
  "activity:screen-printing-print-your-own-t-shirt": photo(
    "photo-1586939735437-d61392bd039b",
    "person-in-black-t-shirt-holding-brown-wooden-board-GUdUmJua9cI",
    "Valentin Lacoste",
  ),
  "activity:vocal-harmonies-with-empress-odalys": photo(
    "photo-1790348555459-f70539457017",
    "women-singing-in-white-tops-pq_dBAb9W9U",
    "Olek Buzunov",
  ),
  "activity:dancehall-steps-with-ms-guava": photo(
    "photo-1524594152303-9fd13543fe6e",
    "women-dancing-near-mirror-3ckWUnaCxzc",
    "Danielle Cerullo",
  ),
  "activity:kora-the-first-notes": photo(
    "photo-1680102062510-939d5357303c",
    "a-close-up-of-a-person-playing-a-musical-instrument-Oat1FtqHBrA",
    "Matt Benson",
  ),
  "activity:shooting-gigs-on-your-phone": photo(
    "photo-1789852184170-4754363ed1a4",
    "hands-holding-smartphones-at-music-festival-XMmujM3lUtg",
    "Ophélie Smits",
  ),
  "activity:cajon-and-compas-with-las-hermanas-zaguan": photo(
    "photo-1708121100529-83ccac87eff3",
    "a-person-sitting-on-a-chair-with-a-drum-sckZEDE9nv0",
    "Alvin David",
  ),
  "activity:from-notebook-to-mic-writing-lyrics": photo(
    "photo-1610733661495-4aa6ed9fc6f4",
    "woman-in-black-shirt-holding-microphone-0AfL1ey1h_g",
    "@felirbe",
  ),
  "activity:make-your-own-maraca": photo(
    "photo-1600719599374-e9a7c7940714",
    "red-and-silver-drum-set-uy8-USYsKiY",
    "Ivette Peña",
  ),
  "activity:giant-sandcastles": photo(
    "photo-1556656246-55b8f3b895d2",
    "sand-castle-on-shore-during-daytime-aIh-ic7kPo8",
    "Kit Suman",
  ),
  "activity:family-circus-juggling-and-balancing": photo(
    "photo-1783321015470-62f6f4508c6d",
    "a-man-with-glasses-shouts-while-holding-a-juggling-club-M7-68B25nB8",
    "atelierbyvineeth ...",
  ),
  "activity:little-sea-scientists": photo(
    "photo-1601253296176-c0521300b90a",
    "boy-in-blue-crew-neck-t-shirt-holding-pink-flower-during-daytime-HKh7aNehD7A",
    "Izzy Park",
  ),
  "activity:face-painting-and-recycled-costumes": photo(
    "photo-1628016354739-6c65f0e11c24",
    "woman-in-red-tank-top-holding-pen-zaV06xYdDGU",
    "Jonas Kakaroto",
  ),
  "activity:little-drummers-batucada": photo(
    "photo-1646002836359-ec496364f460",
    "a-group-of-people-standing-around-a-drum-h0FJpvaJDDo",
    "Mathias Reding",
  ),
  "activity:tai-chi-on-the-sand": photo(
    "photo-1636619297905-54f124aa90b2",
    "a-group-of-people-standing-on-top-of-a-beach-X-OZDHpjBwk",
    "Alexandra Smielova",
  ),
  "activity:guided-meditation-at-sunset": photo(
    "photo-1533012562945-b003ce1d3269",
    "silhouette-of-woman-sitting-by-the-seashore-during-sunset-oQ7Y1cU-Rlg",
    "Ash Edmonds",
  ),
  "activity:stretch-before-you-dance": photo(
    "photo-1732129514587-bb6099d33c05",
    "a-woman-doing-a-yoga-pose-on-the-beach-G_d02XbpVis",
    "Elle Cartier",
  ),
  "activity:acroyoga-for-couples-and-friends": photo(
    "photo-1646941785701-892dc6652a3a",
    "a-woman-doing-a-yoga-pose-in-front-of-the-sun-WaKbsctMcEY",
    "Juliana Araujo the artist",
  ),
  "activity:shorts-from-both-shores": photo(
    "photo-1762112694272-e5e31687b8af",
    "a-small-boat-rests-on-a-deserted-rocky-shore-b3pE4wLlNM0",
    "Sercan Naya",
  ),
  "activity:posters-by-hand": photo(
    "photo-1544013679-25117c6fab34",
    "black-tablet-computer-d3dhK3hNpnw",
    "Johanna Buguet",
  ),
  "article:cartel-completo": photo(
    "photo-1611244806964-91d204d4a2a7",
    "silhouette-of-people-raising-their-hands-during-sunset-kvBOc0nxNlk",
    "🐣 Luca Iaconelli 🦊",
  ),
  "article:horarios-dia-a-dia": photo(
    "photo-1565026172722-e27c9a1bff07",
    "blue-and-white-signage-BZxE7DWs6hU",
    "Lorenzo Lamonica",
  ),
  "article:venir-sin-coche": photo(
    "photo-1784386294675-508a4f11d8cc",
    "traveler-resting-on-luggage-bicycle-at-train-platform-bran2uR7Sbw",
    "T",
  ),
  "article:programa-de-dia": photo(
    "photo-1561577862-49a301dda61b",
    "people-dancing-during-sunset-KPkIpGg-GFE",
    "Philipp",
  ),
  "article:el-espigon": photo(
    "photo-1785608148366-9c6f226512c4",
    "long-pier-with-striped-pattern-extending-into-calm-blue-water-F_PC_r4lRzY",
    "Zulfugar Karimov",
  ),
  "article:vasos-que-vuelven": photo(
    "photo-1544509830-83c8094ad678",
    "person-holding-olobelet-cup-Yv94hLcRgxo",
    "Globelet Reusable",
  ),
  "article:voluntariado": photo(
    "photo-1560220604-1985ebfe28b1",
    "three-men-wearing-yellow-volunteers-shirts-qKVSEuBT5EY",
    "Rashpal Singh",
  ),
  "article:ultimo-nombre": photo(
    "photo-1559228461-4fa1e7eb677c",
    "group-of-people-enjoying-concert-V6dNU_BuH70",
    "Alexander Ward",
  ),
  "article:gracias": photo(
    "photo-1656401992374-5ce15b9a11fa",
    "a-group-of-people-raising-their-hands-Dw7e2-fFvkM",
    "Mat Napo",
  ),
  "food-stalls:olla-comun": photo(
    "photo-1608033629314-1a89ce7a1f24",
    "vegetable-salad-in-stainless-steel-cooking-pot-2Dl2WUewLKw",
    "Liza Pooor",
  ),
  "food-stalls:arroces-la-barca": photo(
    "photo-1630175914039-69ffca8a0604",
    "pizza-on-brown-ceramic-plate-JZ3uB5FMYqs",
    "Sandra Wei",
  ),
  "food-stalls:jerk-y-brasa": photo(
    "photo-1588767768269-22800153b449",
    "grilled-meat-on-gray-metal-grill-vGI_GVx02ek",
    "Ekaterina Novitskaya",
  ),
  "food-stalls:mafe-teranga": photo(
    "photo-1664992960082-0ea299a9c53e",
    "a-bowl-of-food-woC24wGXsQ8",
    "Keesha's Kitchen",
  ),
  "food-stalls:arepas-la-guajira": photo(
    "photo-1619683909099-03814b162136",
    "person-holding-bread-with-cheese-PBjdG4umOEY",
    "Frederick Medina",
  ),
  "food-stalls:horchata-y-fartons": photo(
    "photo-1563813259084-94917b6587e5",
    "selective-focus-photography-of-clear-drinking-glass-twA1qPDdNUQ",
    "Timur M",
  ),
  "food-stalls:helados-del-espigon": photo(
    "photo-1779036434169-c44c8eb00fc5",
    "people-at-an-ice-cream-stand-with-large-cone-decorations-W5PKn-iROF8",
    "Nicolas Görmer",
  ),
  "campsites:pinar": photo(
    "photo-1524494860062-9442631ee30e",
    "woman-reading-book-in-tent-YSN4xhXuPig",
    "Lê Tân",
  ),
  "campsites:duna": photo(
    "photo-1637008563695-a4061ee57a00",
    "a-row-of-beach-chairs-sitting-on-top-of-a-sandy-beach--GMeuRV3Two",
    "Frank Weichelt",
  ),
  "campsites:familiar": photo(
    "photo-1727627441693-8f3be59d1778",
    "a-group-of-young-children-standing-inside-of-a-tent-ngw7AGwQKvs",
    "‪Salah Darwish",
  ),
  "campsites:glamping": photo(
    "photo-1731082627921-77d00a9e5ab7",
    "a-large-white-tent-sitting-on-top-of-a-lush-green-field-f2MTQ9_8q3k",
    "Antonio Araujo",
  ),
};
