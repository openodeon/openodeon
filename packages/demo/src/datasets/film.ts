/**
 * Cannes-sur-Meuse: a ten-day French-language film festival in Liège, in French and English, in six
 * cinemas across town, that calls its activities films and its participants guests. Features,
 * documentaries and short films with their country, year, original language, content advice and
 * credits; directors, actors and a jury as guests with a role on their films; sections, genres and
 * countries as tags of the films; galas and talks as activity types that are not films; screenings
 * that repeat, an opening night with a label and guests, a short before a feature, blocks of
 * shorts (one with a title and text of its own, an ordinary activity listed first), screenings
 * with English subtitles, descriptive subtitles or audio description and a relaxed one, a Q&A with
 * a guest on one screening only, a cancelled and a postponed screening, and the evenings that are
 * only a label.
 */
import { creditsSchema } from "@openodeon/schema";
import { program as collect } from "../program.ts";
import { BRANDS } from "./film-brands.ts";
import { PICTURES } from "./film-pictures.ts";
import type {
  DActivity,
  DActivityType,
  DMapFeature,
  DParticipant,
  DPlace,
  DSession,
  DTag,
  Dataset,
  T,
} from "../types.ts";

/** A guest: where they are from (one name, or the French and the English one), and a short bio. */
const guest = (
  ref: string,
  name: string,
  rank: number,
  from: string | [string, string],
  fr: string,
  en: string,
): DParticipant => {
  const [fromFr, fromEn] = typeof from === "string" ? [from, from] : from;
  const words = name.split(" ");
  return {
    ref,
    kind: "person",
    name,
    sortName: `${words.slice(1).join(" ")}, ${words[0]}`,
    rank,
    bio: { fr, en },
    details: {
      fr: [{ label: "Origine", value: fromFr }],
      en: [{ label: "From", value: fromEn }],
    },
    links: [{ kind: "website", url: `https://${ref}.example` }],
  };
};

const participants: DParticipant[] = [
  // The guest of honour and the directors.
  guest(
    "odile-vanneste",
    "Odile Vanneste",
    1,
    "Seraing",
    "Invitée d'honneur. Fille d'un lamineur, Odile Vanneste filme depuis 1969 la vallée où elle est née : six de ses films, restaurés cette année, composent la rétrospective.",
    "Guest of honour. A steelworker's daughter, Odile Vanneste has filmed the valley she was born in since 1969. Six of her films, restored this year, make up the retrospective.",
  ),
  guest(
    "maude-kerouel",
    "Maude Kérouel",
    1,
    "Rimouski",
    "Maude Kérouel a tourné trois documentaires sur les traversiers du Saint-Laurent avant sa première fiction, *Le Long Dégel*, qui ouvre le festival.",
    "Maude Kérouel made three documentaries about the ferries of the St. Lawrence before her first fiction, *The Long Thaw*, which opens the festival.",
  ),
  guest(
    "samir-oudane",
    "Samir Oudane",
    1,
    "Marseille",
    "Samir Oudane a grandi entre Tanger et Marseille, les deux ports de *Sel et cuivre*, son deuxième long métrage.",
    "Samir Oudane grew up between Tangier and Marseille, the two ports of *Salt and Copper*, his second feature.",
  ),
  guest(
    "ines-delcourt",
    "Inès Delcourt",
    2,
    "Charleroi",
    "Ancienne assistante sociale, Inès Delcourt écrit ses films dans les trams de nuit. *Les Heures creuses* est son premier long métrage.",
    "A former social worker, Inès Delcourt writes her films on night trams. *Off-Peak Hours* is her first feature.",
  ),
  guest(
    "salma-bouraoui",
    "Salma Bouraoui",
    2,
    "Sfax",
    "Salma Bouraoui a travaillé deux étés dans l'atelier de confection où elle a tourné *La Nuit des tisserandes*, avec une partie des ouvrières dans leur propre rôle.",
    "Salma Bouraoui spent two summers working in the garment workshop where she shot *Night of the Weavers*, with some of the workers playing themselves.",
  ),
  guest(
    "mamadou-sarr",
    "Mamadou Sarr",
    1,
    ["Saint-Louis du Sénégal", "Saint-Louis, Senegal"],
    "Fils de piroguier, Mamadou Sarr a appris le cinéma à Dakar puis à Bruxelles. *Le Fleuve à l'envers* remonte le fleuve de son enfance sur 400 kilomètres.",
    "A boatman's son, Mamadou Sarr learned filmmaking in Dakar and then in Brussels. *The River Backwards* travels 400 kilometres up the river of his childhood.",
  ),
  guest(
    "rania-haddad",
    "Rania Haddad",
    2,
    ["Beyrouth", "Beirut"],
    "Rania Haddad a été journaliste judiciaire pendant dix ans. *Les Cendres bleues* part d'un dossier d'assurance qu'elle n'a jamais pu publier.",
    "Rania Haddad was a court reporter for ten years. *Blue Ashes* began with an insurance file she was never able to publish.",
  ),
  guest(
    "capucine-thevenot",
    "Capucine Thévenot",
    2,
    "Saint-Étienne",
    "Capucine Thévenot a tourné *Mauvaise herbe* en six semaines dans les jardins ouvriers de sa ville, avec des adolescents rencontrés sur place.",
    "Capucine Thévenot shot *Weeds* in six weeks in the allotment gardens of her home town, with teenagers she met there.",
  ),
  guest(
    "pol-wagener",
    "Pol Wagener",
    2,
    "Esch-sur-Alzette",
    "Pol Wagener a été veilleur de nuit dans une tour de bureaux pour payer ses études. *Le Dernier Étage* lui doit tous ses couloirs.",
    "Pol Wagener worked as a night watchman in an office tower to pay for his studies. *Top Floor* owes him every one of its corridors.",
  ),
  guest(
    "yusuf-daranne",
    "Yusuf Daranne",
    3,
    ["Anvers", "Antwerp"],
    "Documentariste. Il a passé deux hivers à la capitainerie pour *Le Port des petites choses*.",
    "Documentary filmmaker. He spent two winters in the harbour office for *Harbour of Small Things*.",
  ),
  guest(
    "awa-konate",
    "Awa Konaté",
    2,
    "Abidjan",
    "Awa Konaté a réalisé des clips et une série policière avant *Abidjan, minuit*, tourné en dix-neuf nuits dans le taxi de son oncle.",
    "Awa Konaté directed music videos and a crime series before *Abidjan, Midnight*, shot over nineteen nights in her uncle's taxi.",
  ),
  guest(
    "gaspard-neuville",
    "Gaspard Neuville",
    3,
    "Alès",
    "Gaspard Neuville écrit des comédies sur des gens qui disent non. *Madame Solange prend le maquis* est la troisième.",
    "Gaspard Neuville writes comedies about people who say no. *Madame Solange Takes to the Hills* is his third.",
  ),
  guest(
    "fabienne-rochat",
    "Fabienne Rochat",
    3,
    "Sion",
    "Guide de montagne et cinéaste, Fabienne Rochat a porté sa caméra d'une cabane à l'autre pendant quatre saisons pour *Ceux de la crête*.",
    "A mountain guide and filmmaker, Fabienne Rochat carried her camera from hut to hut for four seasons to make *The Ridge Keepers*.",
  ),
  guest(
    "issouf-zongo",
    "Issouf Zongo",
    3,
    "Bobo-Dioulasso",
    "Issouf Zongo a été technicien de radio avant de filmer la sienne. *Ondes courtes* est son deuxième documentaire.",
    "Issouf Zongo was a radio engineer before he filmed his own station. *Short Waves* is his second documentary.",
  ),
  guest(
    "lucie-archambault",
    "Lucie Archambault",
    3,
    "Saskatoon",
    "Lucie Archambault a grandi en français dans une ville qui parle anglais. *Une langue à soi* va voir ce qu'il reste des villages de ses grands-parents.",
    "Lucie Archambault grew up speaking French in an English-speaking city. *A Tongue of One's Own* goes to see what is left of her grandparents' villages.",
  ),
  guest(
    "juliette-morvan",
    "Juliette Morvan",
    3,
    "Saint-Brieuc",
    "Juliette Morvan filme l'eau : les baies, les marées et ceux qui savent les lire. Elle présente un long et un court métrage.",
    "Juliette Morvan films water: bays, tides and the people who can read them. She brings a feature and a short.",
  ),
  guest(
    "hugo-lambrecht",
    "Hugo Lambrecht",
    2,
    "Tournai",
    "Tromboniste dans une fanfare de village depuis ses douze ans, Hugo Lambrecht signe avec *Demain, la fanfare* le film de clôture.",
    "A trombone player in a village brass band since he was twelve, Hugo Lambrecht directed the closing film, *Tomorrow, the Brass Band*.",
  ),
  guest(
    "noemie-carrel",
    "Noémie Carrel",
    3,
    "Nantes",
    "Noémie Carrel enseigne l'animation dans une école de Nantes. *Cerfs-volants de papier* est son premier court en prises de vues réelles.",
    "Noémie Carrel teaches animation at a school in Nantes. *Paper Kites* is her first live-action short.",
  ),
  guest(
    "teo-varga",
    "Teo Varga",
    3,
    "Liège",
    "Teo Varga conduit un bus de nuit à Liège et a tourné *Bus de nuit 31* sur sa propre ligne.",
    "Teo Varga drives a night bus in Liège and shot *Night Bus 31* on his own route.",
  ),
  guest(
    "nadia-el-fassi",
    "Nadia El Fassi",
    3,
    "Casablanca",
    "Nadia El Fassi vient du théâtre radiophonique. Dans *Les Voix du troisième*, son premier court, on entend plus qu'on ne voit.",
    "Nadia El Fassi comes from radio drama. In *Voices from the Third Floor*, her first short, there is more to hear than to see.",
  ),
  // The actors.
  guest(
    "clemence-arbel",
    "Clémence Arbel",
    2,
    "Lyon",
    "Comédienne. Deux fois à l'écran cette année : douanière dans *Sel et cuivre* et jardinière dans *Le Verger de verre*.",
    "Actor. On screen twice this year: a customs officer in *Salt and Copper* and a gardener in *The Glass Orchard*.",
  ),
  guest(
    "bastien-lowe",
    "Bastien Lowe",
    2,
    ["Bruxelles", "Brussels"],
    "Comédien, sur scène à Bruxelles et à l'écran en capitaine du traversier dans *Le Long Dégel*.",
    "Actor, on stage in Brussels and on screen as the ferry captain of *The Long Thaw*.",
  ),
  guest(
    "marieme-faye",
    "Marième Faye",
    2,
    "Dakar",
    "Comédienne et chanteuse. Elle tient la barre dans *Le Fleuve à l'envers* et le guichet dans le court métrage *Aller simple pour Yoff*.",
    "Actor and singer. She is at the helm in *The River Backwards* and behind the ticket window in the short *One Way to Yoff*.",
  ),
  guest(
    "theodore-vasseur",
    "Théodore Vasseur",
    3,
    "Mons",
    "Comédien. Conducteur de tram dans *Les Heures creuses*, revenant maladroit dans *Fantôme en location*.",
    "Actor. A tram driver in *Off-Peak Hours*, a clumsy ghost in *Ghost for Hire*.",
  ),
  guest(
    "lina-mansour",
    "Lina Mansour",
    3,
    ["Beyrouth", "Beirut"],
    "Comédienne de théâtre, Lina Mansour tient son premier grand rôle au cinéma dans *Les Cendres bleues*.",
    "A stage actor, Lina Mansour plays her first leading film role in *Blue Ashes*.",
  ),
  guest(
    "jeanne-folliet",
    "Jeanne Folliet",
    3,
    "Grenoble",
    "Jeanne Folliet avait seize ans et aucun rôle derrière elle quand elle a été choisie pour *Mauvaise herbe*.",
    "Jeanne Folliet was sixteen and had never acted when she was cast in *Weeds*.",
  ),
  guest(
    "colette-brisebois",
    "Colette Brisebois",
    1,
    "Montpellier",
    "Soixante ans de théâtre et de cinéma. Colette Brisebois a appris à tirer à la carabine pour *Madame Solange prend le maquis*.",
    "Sixty years on stage and screen. Colette Brisebois learned to shoot a rifle for *Madame Solange Takes to the Hills*.",
  ),
  guest(
    "serge-kouame",
    "Serge Kouamé",
    3,
    "Abidjan",
    "Humoriste et comédien, Serge Kouamé conduit le taxi d'*Abidjan, minuit* sans doublure.",
    "A comedian and actor, Serge Kouamé drives the taxi of *Abidjan, Midnight* himself.",
  ),
  guest(
    "anouk-steffen",
    "Anouk Steffen",
    3,
    "Luxembourg",
    "Comédienne, elle joue en trois langues. Cette année : une femme de ménage dans *Le Dernier Étage* et une ornithologue dans *L'Été des martinets*.",
    "An actor who works in three languages. This year: a cleaner in *Top Floor* and an ornithologist in *Summer of the Swifts*.",
  ),
  // The jury of the official competition.
  guest(
    "helene-vautrin",
    "Hélène Vautrin",
    2,
    ["Genève", "Geneva"],
    "Présidente du jury. Cinéaste, Hélène Vautrin a réalisé sept longs métrages en trente ans, entre Genève et Ouagadougou.",
    "President of the jury. A filmmaker, Hélène Vautrin has directed seven features in thirty years, between Geneva and Ouagadougou.",
  ),
  guest(
    "ousmane-diabate",
    "Ousmane Diabaté",
    4,
    "Bamako",
    "Membre du jury. Chef opérateur, il a éclairé une quarantaine de films en Afrique de l'Ouest et en Europe.",
    "Jury member. A cinematographer, he has lit some forty films in West Africa and Europe.",
  ),
  guest(
    "beatrice-lemoyne",
    "Béatrice Lemoyne",
    4,
    ["Montréal", "Montreal"],
    "Membre du jury. Monteuse, Béatrice Lemoyne dit qu'un film se tourne trois fois et que la dernière se passe chez elle.",
    "Jury member. An editor, Béatrice Lemoyne says a film is shot three times and that the last time happens in her cutting room.",
  ),
  guest(
    "karim-zeroual",
    "Karim Zeroual",
    4,
    "Tunis",
    "Membre du jury. Producteur, il a monté des coproductions entre cinq pays francophones.",
    "Jury member. A producer, he has put together co-productions between five French-speaking countries.",
  ),
  guest(
    "solveig-pirotte",
    "Solveig Pirotte",
    4,
    "Namur",
    "Membre du jury. Compositrice, Solveig Pirotte écrit pour le cinéma, la danse et une fanfare de quartier.",
    "Jury member. A composer, Solveig Pirotte writes for film, for dance and for a neighbourhood brass band.",
  ),
  guest(
    "rosa-duvein",
    "Rosa Duvein",
    4,
    "Liège",
    "Critique de cinéma et animatrice de radio. Elle anime les rencontres du festival avec les cinéastes.",
    "Film critic and radio host. She hosts the festival's conversations with filmmakers.",
  ),
];

const program = collect();

/** A film's fields: where and when it was made, in what language, what to know before, who made it. */
const filmSchema = {
  type: "object",
  properties: {
    country: { type: "string", title: "Pays", "x-odeon-translatable": true },
    year: { type: "integer", title: "Année", minimum: 1890, maximum: 2100 },
    originalLanguage: {
      type: "string",
      title: "Langue originale",
      "x-odeon-translatable": true,
    },
    advice: {
      type: "array",
      title: "Avertissements",
      items: {
        type: "string",
        enum: ["Lumières stroboscopiques", "Violence", "Langage cru", "Son fort", "Deuil"],
      },
      uniqueItems: true,
    },
    credits: creditsSchema("Générique", true),
  },
  additionalProperties: false,
  "x-odeon-order": ["country", "year", "originalLanguage", "advice", "credits"],
};

const filmRoles = [
  { key: "director", label: { fr: "Réalisation", en: "Director" } },
  { key: "cast", label: { fr: "Interprétation", en: "Cast" } },
  { key: "guest", label: { fr: "Invité", en: "Guest" } },
];

const SCREENINGS: T = { fr: "Séances", en: "Screenings" };

const activityTypes: DActivityType[] = [
  {
    ref: "feature",
    name: { fr: "Long métrage", en: "Feature film" },
    namePlural: { fr: "Longs métrages", en: "Feature films" },
    sessionsName: SCREENINGS,
    jsonSchema: filmSchema,
    roles: filmRoles,
  },
  {
    ref: "documentary",
    name: { fr: "Documentaire", en: "Documentary" },
    namePlural: { fr: "Documentaires", en: "Documentaries" },
    sessionsName: SCREENINGS,
    jsonSchema: filmSchema,
    roles: filmRoles,
  },
  {
    ref: "short",
    name: { fr: "Court métrage", en: "Short film" },
    namePlural: { fr: "Courts métrages", en: "Short films" },
    sessionsName: SCREENINGS,
    jsonSchema: filmSchema,
    roles: filmRoles,
  },
  // What is on besides the films.
  {
    ref: "gala",
    name: { fr: "Soirée de gala", en: "Gala evening" },
    namePlural: { fr: "Soirées et cérémonies", en: "Galas and ceremonies" },
    sessionsName: { fr: "Dates", en: "Dates" },
    roles: [
      { key: "host", label: { fr: "Présentation", en: "Host" } },
      { key: "jury", label: { fr: "Jury", en: "Jury" } },
      { key: "guest", label: { fr: "Invité", en: "Guest" } },
    ],
  },
  {
    ref: "talk",
    name: { fr: "Rencontre", en: "Talk" },
    namePlural: { fr: "Rencontres et leçons de cinéma", en: "Talks and masterclasses" },
    sessionsName: { fr: "Rendez-vous", en: "Sessions" },
    roles: [
      { key: "speaker", label: { fr: "Avec", en: "With" } },
      { key: "host", label: { fr: "Animation", en: "Host" } },
    ],
  },
];

/** The countries of the films, as tags: `[ref, French, English]`. */
const COUNTRIES: [string, string, string][] = [
  ["be", "Belgique", "Belgium"],
  ["fr", "France", "France"],
  ["ca", "Canada", "Canada"],
  ["ch", "Suisse", "Switzerland"],
  ["lu", "Luxembourg", "Luxembourg"],
  ["sn", "Sénégal", "Senegal"],
  ["ma", "Maroc", "Morocco"],
  ["tn", "Tunisie", "Tunisia"],
  ["lb", "Liban", "Lebanon"],
  ["ci", "Côte d'Ivoire", "Côte d'Ivoire"],
  ["bf", "Burkina Faso", "Burkina Faso"],
];

type Country = "be" | "fr" | "ca" | "ch" | "lu" | "sn" | "ma" | "tn" | "lb" | "ci" | "bf";

/** The languages most films are in, as their `originalLanguage`. */
const FRENCH: T = { fr: "Français", en: "French" };
const SILENT: T = { fr: "Sans dialogue", en: "No dialogue" };
/** Another language, which the festival subtitles in French. */
const subtitled = (fr: string, en: string): T => ({
  fr: `${fr}, sous-titré en français`,
  en: `${en}, with French subtitles`,
});

interface FilmMore {
  /** The director and the cast named in the credits: those who are not guests. */
  director?: string;
  cast?: string[];
  /** The rest of the credits, `[French role, English role, names]` a line. */
  crew?: [string, string, string[]][];
  /** The guests of the festival who made the film, each with their role. */
  guests?: { ref: string; role: "director" | "cast" | "guest" }[];
  advice?: string[];
  minimumAge?: number;
}

/**
 * A film: its type, its section, its genres and its countries (tags, and the `country` field
 * written from them), its fields, its credits in both languages, its guests by role, and a poster.
 */
const addFilm = (
  type: "feature" | "documentary" | "short",
  section: string,
  genres: string[],
  countries: Country[],
  title: T,
  minutes: number,
  year: number,
  language: T,
  description: { fr: string; en: string },
  more: FilmMore = {},
) => {
  const named = countries.map((c) => COUNTRIES.find(([ref]) => ref === c)!);
  const lines: [string, string, string[]][] = [
    ...(more.director
      ? [["Réalisation", "Director", [more.director]] as [string, string, string[]]]
      : []),
    ...(more.cast ? [["Interprétation", "Cast", more.cast] as [string, string, string[]]] : []),
    ...(more.crew ?? []),
  ];
  const activity: Omit<DActivity, "ref"> = {
    type,
    title,
    minutes,
    description,
    data: {
      country: {
        fr: named.map(([, fr]) => fr).join(", "),
        en: named.map(([, , en]) => en).join(", "),
      },
      year,
      originalLanguage: language,
      ...(more.advice ? { advice: more.advice } : {}),
      ...(lines.length
        ? {
            credits: {
              fr: lines.map(([role, , names]) => ({ role, names })),
              en: lines.map(([, role, names]) => ({ role, names })),
            },
          }
        : {}),
    },
    tags: [section, ...genres, ...countries],
    ...(more.guests ? { participants: more.guests } : {}),
    ...(more.minimumAge ? { minimumAge: more.minimumAge } : {}),
  };
  return program.activity(activity);
};

const director = (ref: string) => ({ ref, role: "director" as const });
const actor = (ref: string) => ({ ref, role: "cast" as const });

// The official competition: ten first and second features of the year.

const degel = addFilm(
  "feature",
  "competition",
  ["drama"],
  ["ca", "be"],
  { fr: "Le Long Dégel", en: "The Long Thaw" },
  104,
  2026,
  FRENCH,
  {
    fr: "Le traversier de l'île s'arrête pour l'hiver, et son capitaine reste à quai avec une passagère qui a manqué le dernier départ. Un film calme sur les mois où rien ne bouge, et sur le matin où la glace se rompt.",
    en: "The island ferry stops for the winter, and its captain stays ashore with a passenger who missed the last crossing. A quiet film about the months when nothing moves, and the morning the ice breaks.",
  },
  {
    cast: ["Ariane Moisan", "Rémi Gauthier-Roy"],
    crew: [
      ["Scénario", "Screenplay", ["Maude Kérouel", "Paul Ingelbrecht"]],
      ["Image", "Cinematography", ["Sophie Haldimand"]],
    ],
    guests: [director("maude-kerouel"), actor("bastien-lowe")],
    minimumAge: 12,
  },
);

const sel = addFilm(
  "feature",
  "competition",
  ["thriller"],
  ["fr", "ma"],
  { fr: "Sel et cuivre", en: "Salt and Copper" },
  92,
  2026,
  {
    fr: "Arabe et français, sous-titré en français",
    en: "Arabic and French, with French subtitles",
  },
  {
    fr: "Une douanière marseillaise et un passeur de Tanger ont une nuit et un conteneur pour solder vingt ans de dettes. Chacun croit savoir ce que l'autre a caché dedans.",
    en: "A customs officer in Marseille and a smuggler from Tangier have one night and one container to settle twenty years of debts. Each thinks they know what the other has hidden inside.",
  },
  {
    cast: ["Yanis Bekri"],
    crew: [
      ["Scénario", "Screenplay", ["Samir Oudane", "Leïla Benhamou"]],
      ["Musique", "Music", ["Omar Ziani"]],
    ],
    guests: [director("samir-oudane"), actor("clemence-arbel")],
    advice: ["Violence", "Langage cru"],
    minimumAge: 16,
  },
);

const heures = addFilm(
  "feature",
  "competition",
  ["drama"],
  ["be"],
  { fr: "Les Heures creuses", en: "Off-Peak Hours" },
  97,
  2026,
  FRENCH,
  {
    fr: "Michel conduit le dernier tram de Charleroi. Chaque nuit, la même adolescente monte au dépôt et ne descend qu'au terminus. Il lui faut trois semaines pour oser lui demander où elle dort.",
    en: "Michel drives the last tram in Charleroi. Every night the same teenage girl gets on at the depot and stays until the terminus. It takes him three weeks to dare ask where she sleeps.",
  },
  {
    cast: ["Lou Deschamps"],
    crew: [["Image", "Cinematography", ["Katrien Vos"]]],
    guests: [director("ines-delcourt"), actor("theodore-vasseur")],
  },
);

const tisserandes = addFilm(
  "feature",
  "competition",
  ["drama", "society"],
  ["tn", "fr"],
  { fr: "La Nuit des tisserandes", en: "Night of the Weavers" },
  109,
  2026,
  subtitled("Arabe", "Arabic"),
  {
    fr: "Le patron est parti avec les machines les plus neuves et trois mois de salaires. Quarante ouvrières s'enferment dans l'atelier et décident, à main levée, de finir la commande elles-mêmes. La nuit est longue, et tout le monde ne vote pas pareil à l'aube.",
    en: "The owner has left with the newest machines and three months of wages. Forty women lock themselves inside the workshop and vote, by a show of hands, to finish the order themselves. The night is long, and by dawn not everyone votes the same way.",
  },
  {
    cast: ["Hend Trabelsi", "Amel Gharbi", "Sonia Ben Youssef"],
    crew: [["Montage", "Editing", ["Claire Aubrac"]]],
    guests: [director("salma-bouraoui")],
    advice: ["Langage cru"],
  },
);

const fleuve = addFilm(
  "feature",
  "competition",
  ["road-movie", "drama"],
  ["sn", "fr", "be"],
  { fr: "Le Fleuve à l'envers", en: "The River Backwards" },
  116,
  2026,
  subtitled("Wolof, pulaar et français", "Wolof, Pulaar and French"),
  {
    fr: "Pour enterrer son père au village, Coumba doit remonter le fleuve avec le cercueil, une pirogue de location et un frère qu'elle n'a pas vu depuis dix ans. À chaque escale, quelqu'un connaissait le défunt mieux qu'eux.",
    en: "To bury her father in his village, Coumba has to go upriver with the coffin, a rented pirogue and a brother she has not seen in ten years. At every stop, someone knew the dead man better than they did.",
  },
  {
    cast: ["Ibrahima Ndoye", "Fatou Kiné Sy"],
    crew: [
      ["Image", "Cinematography", ["Thomas Leclercq"]],
      ["Musique", "Music", ["Baba Cissokho"]],
    ],
    guests: [director("mamadou-sarr"), actor("marieme-faye")],
    advice: ["Deuil"],
  },
);

const flotte = addFilm(
  "feature",
  "competition",
  ["comedy", "drama"],
  ["ch"],
  { fr: "Tout ce qui flotte", en: "Everything That Floats" },
  88,
  2026,
  FRENCH,
  {
    fr: "Dernier été des bains municipaux avant leur démolition. Le maître-nageur, qui n'a jamais sauvé personne en vingt-six ans, se met en tête de finir sur un exploit. Les habitués ne sont pas pressés de se noyer.",
    en: "The last summer of the town's lakeside baths before they are pulled down. The lifeguard, who has not saved anyone in twenty-six years, decides to go out on a rescue. The regulars are in no hurry to drown.",
  },
  {
    director: "Lionel Baertschi",
    cast: ["Jean-Marc Favre", "Odette Crausaz", "Nils Perrenoud"],
  },
);

const cendres = addFilm(
  "feature",
  "competition",
  ["thriller"],
  ["lb", "fr"],
  { fr: "Les Cendres bleues", en: "Blue Ashes" },
  112,
  2026,
  subtitled("Arabe et français", "Arabic and French"),
  {
    fr: "Experte pour une compagnie d'assurances, Maya doit établir pourquoi un entrepôt de peinture a brûlé à Beyrouth. Le propriétaire est son ancien professeur, et la seule témoin a onze ans.",
    en: "Maya, a loss adjuster for an insurance company, has to establish why a paint warehouse burned down in Beirut. The owner is her old teacher, and the only witness is eleven years old.",
  },
  {
    cast: ["Georges Sfeir", "Nour Azar"],
    crew: [["Son", "Sound", ["Rami Chahine"]]],
    guests: [director("rania-haddad"), actor("lina-mansour")],
    advice: ["Violence", "Lumières stroboscopiques"],
    minimumAge: 12,
  },
);

const vent = addFilm(
  "feature",
  "competition",
  ["romance"],
  ["ca"],
  { fr: "La Mesure du vent", en: "The Measure of the Wind" },
  101,
  2026,
  FRENCH,
  {
    fr: "Sur une île du golfe, une météorologue relève le vent quatre fois par jour pour une station que le ministère veut fermer. Le technicien venu la démonter reste coincé par une tempête qu'elle avait annoncée.",
    en: "On an island in the gulf, a meteorologist reads the wind four times a day for a station the ministry wants to close. The technician sent to dismantle it is stranded by a storm she had forecast.",
  },
  {
    director: "Étienne Brassard",
    cast: ["Marianne Poulin", "Jérôme Thibodeau"],
    crew: [["Image", "Cinematography", ["Geneviève Arsenault"]]],
    advice: ["Son fort"],
  },
);

const herbe = addFilm(
  "feature",
  "competition",
  ["drama"],
  ["fr"],
  { fr: "Mauvaise herbe", en: "Weeds" },
  94,
  2026,
  FRENCH,
  {
    fr: "Condamnée à cent heures de travaux d'intérêt général, Maëlle, seize ans, atterrit dans des jardins ouvriers au pied d'une autoroute. Les retraités lui confient la parcelle dont personne ne veut.",
    en: "Sentenced to a hundred hours of community service, sixteen-year-old Maëlle ends up in the allotment gardens under a motorway. The pensioners hand her the plot nobody wants.",
  },
  {
    cast: ["Bernard Chazal", "Samia Lounis"],
    guests: [director("capucine-thevenot"), actor("jeanne-folliet")],
    advice: ["Langage cru"],
  },
);

const etage = addFilm(
  "feature",
  "competition",
  ["thriller"],
  ["lu", "be"],
  { fr: "Le Dernier Étage", en: "Top Floor" },
  99,
  2026,
  subtitled("Français, luxembourgeois et portugais", "French, Luxembourgish and Portuguese"),
  {
    fr: "Une équipe de nettoyage de nuit trouve, au trente-deuxième étage d'une banque, un bureau qui ne figure sur aucun plan. Elles ont jusqu'à six heures pour décider quoi faire de ce qu'il contient.",
    en: "On the thirty-second floor of a bank, a night cleaning crew finds an office that is on no floor plan. They have until six in the morning to decide what to do with what is in it.",
  },
  {
    cast: ["Fernanda Lopes", "Mireille Kieffer"],
    crew: [["Décors", "Production design", ["Inés Ballester"]]],
    guests: [director("pol-wagener"), actor("anouk-steffen")],
    advice: ["Lumières stroboscopiques"],
    minimumAge: 12,
  },
);

// Panorama: films of the year from across the French-speaking world, out of competition.

const verger = addFilm(
  "feature",
  "panorama",
  ["drama"],
  ["ma", "fr"],
  { fr: "Le Verger de verre", en: "The Glass Orchard" },
  118,
  2026,
  subtitled("Arabe, tachelhit et français", "Arabic, Tashelhit and French"),
  {
    fr: "Trois générations d'une famille maintiennent en vie une serre de citronniers pendant une sécheresse, et chacune a son idée de ce qu'il faut sauver : les arbres, le puits ou le nom sur le portail.",
    en: "Three generations of a family keep a greenhouse of lemon trees alive through a drought, and each has a different idea of what to save: the trees, the well or the name on the gate.",
  },
  {
    director: "Younès Aït Lahcen",
    cast: ["Lahoucine Amzil", "Zineb Oukacha"],
    crew: [["Décors", "Production design", ["Younès Aït Lahcen", "Martin Roussel"]]],
    guests: [actor("clemence-arbel")],
  },
);

const saison = addFilm(
  "feature",
  "panorama",
  ["comedy"],
  ["fr"],
  { fr: "La Belle Saison des autres", en: "Other People's Summer" },
  91,
  2026,
  FRENCH,
  {
    fr: "Léo garde les villas des vacanciers pendant qu'ils sont ailleurs : il arrose, il nourrit le chat, il dort dans leurs lits. L'été où deux familles rentrent en avance le même jour, il lui faut une vie à lui en vingt minutes.",
    en: "Léo looks after holiday villas while their owners are away: he waters, feeds the cat and sleeps in their beds. The summer two families come home early on the same day, he needs a life of his own within twenty minutes.",
  },
  {
    director: "Mathilde Carrère",
    cast: ["Damien Sorel", "Élodie Vasquez", "Patrick Lombard"],
  },
);

const midi = addFilm(
  "feature",
  "panorama",
  ["comedy"],
  ["be"],
  { fr: "Presque midi", en: "Almost Noon" },
  84,
  2025,
  FRENCH,
  {
    fr: "Le mariage est à onze heures. À midi moins le quart, l'échevin n'est toujours pas là, le traiteur menace de repartir et la mariée a trouvé une lettre. Une comédie en temps réel dans une maison communale.",
    en: "The wedding is at eleven. At a quarter to twelve the registrar has still not turned up, the caterer is threatening to leave and the bride has found a letter. A comedy in real time, set in a Belgian town hall.",
  },
  {
    director: "Xavier Dumont-Petit",
    cast: ["Aurélie Meunier", "Kevin Baudoux", "Josiane Lardinois"],
  },
);

const metres = addFilm(
  "feature",
  "panorama",
  ["drama", "romance"],
  ["ca"],
  { fr: "Soixante mètres", en: "Sixty Metres Up" },
  106,
  2025,
  FRENCH,
  {
    fr: "Grutière au port de Montréal, Josée passe ses journées seule à soixante mètres du sol. Par radio, elle ne connaît du nouveau contremaître que la voix, et il ne sait pas qu'elle l'entend aussi quand il oublie de couper son micro.",
    en: "Josée works a crane in the port of Montreal, alone all day sixty metres above the ground. She knows the new foreman only as a voice on the radio, and he does not know she can still hear him when he forgets to switch off his microphone.",
  },
  {
    director: "Catherine Laferrière",
    cast: ["Mélanie Tremblay-Cyr", "Alexis Bolduc"],
    advice: ["Langage cru"],
  },
);

const abidjan = addFilm(
  "feature",
  "panorama",
  ["thriller"],
  ["ci", "fr"],
  { fr: "Abidjan, minuit", en: "Abidjan, Midnight" },
  95,
  2026,
  FRENCH,
  {
    fr: "Un chauffeur de taxi trouve sur sa banquette un téléphone qui n'arrête pas de sonner. Celui qui appelle offre de plus en plus cher pour le récupérer avant l'aube, et quelqu'un d'autre le suit déjà.",
    en: "A taxi driver finds a phone on his back seat that will not stop ringing. The caller offers more and more to get it back before dawn, and someone else is already following the taxi.",
  },
  {
    cast: ["Aïcha Bamba", "Didier Yao"],
    crew: [["Musique", "Music", ["Koffi Assamoi"]]],
    guests: [director("awa-konate"), actor("serge-kouame")],
    advice: ["Violence"],
    minimumAge: 12,
  },
);

const pluies = addFilm(
  "feature",
  "panorama",
  ["road-movie"],
  ["bf", "fr"],
  { fr: "La Frontière des pluies", en: "Where the Rains Stop" },
  103,
  2025,
  subtitled("Mooré et français", "Mooré and French"),
  {
    fr: "Une institutrice mutée dans le nord prend la route avec un sourcier qui prétend savoir où la pluie s'arrête cette année. Elle n'y croit pas, mais c'est lui qui a la mobylette.",
    en: "A schoolteacher posted to the north sets off with a water diviner who claims to know where the rain will stop this year. She does not believe him, but he is the one with the moped.",
  },
  {
    director: "Adama Sawadogo",
    cast: ["Rasmata Ouédraogo", "Boukary Kaboré"],
  },
);

const solange = addFilm(
  "feature",
  "panorama",
  ["comedy"],
  ["fr"],
  { fr: "Madame Solange prend le maquis", en: "Madame Solange Takes to the Hills" },
  98,
  2026,
  FRENCH,
  {
    fr: "À quatre-vingt-deux ans, une ancienne receveuse des postes refuse la maison de retraite que ses enfants lui ont choisie et disparaît dans les Cévennes avec une carabine, un réchaud et le chien du voisin. Les gendarmes la cherchent sans conviction.",
    en: "At eighty-two, a retired postmistress turns down the care home her children have picked for her and vanishes into the Cévennes with a rifle, a camping stove and the neighbour's dog. The gendarmes are not looking very hard.",
  },
  {
    cast: ["Thierry Malaval", "Nadège Roux"],
    guests: [director("gaspard-neuville"), actor("colette-brisebois")],
  },
);

const fantome = addFilm(
  "feature",
  "panorama",
  ["fantasy", "comedy"],
  ["be", "lu"],
  { fr: "Fantôme en location", en: "Ghost for Hire" },
  89,
  2026,
  FRENCH,
  {
    fr: "Pour faire baisser le loyer, les colocataires d'une vieille maison bruxelloise inventent un fantôme. Le vrai, qui se tenait tranquille depuis 1912, trouve leur imitation très médiocre.",
    en: "To bring the rent down, the tenants of an old house in Brussels invent a ghost. The real one, who had kept to himself since 1912, thinks their impression of him is very poor.",
  },
  {
    director: "Sarah Vandenbroeck",
    cast: ["Mehdi Azzouz", "Charlotte Linden"],
    guests: [actor("theodore-vasseur")],
  },
);

const martinets = addFilm(
  "feature",
  "panorama",
  ["romance"],
  ["ch", "lu"],
  { fr: "L'Été des martinets", en: "Summer of the Swifts" },
  93,
  2025,
  FRENCH,
  {
    fr: "Une ornithologue compte les martinets sous les toits de Fribourg. Le couvreur chargé de refaire ces toits a un calendrier, elle a une période de nidification. Ils négocient tuile par tuile.",
    en: "An ornithologist is counting the swifts that nest under the roofs of Fribourg. The roofer hired to redo those roofs has a schedule, and she has a nesting season. They negotiate one tile at a time.",
  },
  {
    director: "Delphine Aebischer",
    cast: ["Bruno Clerc"],
    guests: [actor("anouk-steffen")],
  },
);

const bal = addFilm(
  "feature",
  "panorama",
  ["musical", "comedy"],
  ["fr", "be"],
  { fr: "Le Bal des apprentis", en: "The Apprentices' Ball" },
  107,
  2026,
  FRENCH,
  {
    fr: "Dans un centre de formation, les apprentis pâtissiers et les apprentis carrossiers se disputent la même salle pour leur fête de fin d'année. Le différend se règle en chansons, entre les fours et le pont élévateur.",
    en: "At a vocational school, the apprentice pastry cooks and the apprentice panel beaters both want the same hall for their end-of-year party. They settle it in song, between the ovens and the car lift.",
  },
  {
    director: "Romain Castaing",
    cast: ["Inaya Diallo", "Lucas Ferrand", "Maxence Wauters"],
    crew: [
      ["Musique", "Music", ["Élise Kervella"]],
      ["Chorégraphie", "Choreography", ["Sami Belkacem"]],
    ],
    advice: ["Son fort"],
  },
);

const fanfare = addFilm(
  "feature",
  "panorama",
  ["comedy", "musical"],
  ["be"],
  { fr: "Demain, la fanfare", en: "Tomorrow, the Brass Band" },
  102,
  2026,
  FRENCH,
  {
    fr: "La fanfare d'un village du Hainaut n'a plus que neuf musiciens et un concours à gagner pour garder son local. Elle recrute tout ce qui sait souffler : un souffleur de verre, une arbitre de football, un ancien curé. Film de clôture.",
    en: "A village brass band in Hainaut is down to nine players and has to win a contest to keep its rehearsal room. It recruits anyone who can blow: a glassblower, a football referee, a former priest. The closing film.",
  },
  {
    cast: ["Fabrice Delvaux", "Monique Hanot", "Youssef Amrani"],
    crew: [["Musique", "Music", ["Gilles Hennuy"]]],
    guests: [director("hugo-lambrecht")],
    advice: ["Son fort"],
  },
);

// Documentaries.

const port = addFilm(
  "documentary",
  "documentaries",
  ["society"],
  ["be"],
  { fr: "Le Port des petites choses", en: "Harbour of Small Things" },
  78,
  2025,
  subtitled("Néerlandais et français", "Dutch and French"),
  {
    fr: "Deux hivers à la capitainerie d'un petit port, dont le bureau des objets trouvés garde quarante ans de choses que la mer a rendues. Chaque objet a une fiche, et la fiche a parfois une suite.",
    en: "Two winters in the harbour office of a small port, where the lost property room holds forty years of things the sea gave back. Every object has an index card, and some cards have a sequel.",
  },
  {
    crew: [["Son", "Sound", ["Femke Verlinden"]]],
    guests: [director("yusuf-daranne")],
  },
);

const mains = addFilm(
  "documentary",
  "documentaries",
  ["society"],
  ["sn", "fr"],
  { fr: "Les Mains du fleuve", en: "Hands of the River" },
  72,
  2026,
  subtitled("Wolof", "Wolof"),
  {
    fr: "À Saint-Louis, une coopérative de teinturières travaille l'indigo au bord de l'eau depuis trois générations. Le film suit une saison de commandes, de la cuve au marché, et la querelle sur la recette que la doyenne refuse d'écrire.",
    en: "In Saint-Louis, a cooperative of women dyers has worked indigo by the water for three generations. The film follows one season of orders from the vat to the market, and the quarrel over the recipe the eldest refuses to write down.",
  },
  { director: "Khady Seck", crew: [["Image", "Cinematography", ["Aline Marchetti"]]] },
);

const coulee = addFilm(
  "documentary",
  "documentaries",
  ["historical", "society"],
  ["be"],
  { fr: "La Dernière Coulée", en: "The Last Pour" },
  96,
  2026,
  FRENCH,
  {
    fr: "Dix ans après l'arrêt du haut-fourneau, ceux qui y ont travaillé reviennent le visiter avant son démontage. Ils se disputent sur l'emplacement des vestiaires, puis se taisent devant le plancher de coulée.",
    en: "Ten years after the blast furnace went cold, the men and women who worked there come back to walk through it before it is taken apart. They argue about where the changing rooms were, then fall silent on the casting floor.",
  },
  {
    director: "Marc Thonnard",
    crew: [["Archives", "Archive research", ["Ginette Lhoest"]]],
    advice: ["Son fort"],
  },
);

const crete = addFilm(
  "documentary",
  "documentaries",
  ["nature"],
  ["ch"],
  { fr: "Ceux de la crête", en: "The Ridge Keepers" },
  87,
  2025,
  subtitled("Français et suisse allemand", "French and Swiss German"),
  {
    fr: "Quatre cabanes d'altitude, quatre gardiens, une année. On y monte le pain à dos d'homme, on y compte les bouquetins, et on y regarde le glacier reculer depuis la fenêtre de la cuisine.",
    en: "Four mountain huts, four wardens, one year. Bread is carried up on someone's back, ibex are counted, and the glacier is watched retreating from the kitchen window.",
  },
  { guests: [director("fabienne-rochat")] },
);

const ondes = addFilm(
  "documentary",
  "documentaries",
  ["society", "musical"],
  ["bf"],
  { fr: "Ondes courtes", en: "Short Waves" },
  69,
  2026,
  subtitled("Dioula et français", "Dyula and French"),
  {
    fr: "Une radio de village émet six heures par jour avec un panneau solaire et deux micros : les avis de décès, le cours du coton, les dédicaces et un concours de chant le vendredi. Un mois dans le studio, jusqu'à la panne.",
    en: "A village radio station broadcasts six hours a day from one solar panel and two microphones: death notices, cotton prices, song requests and a singing contest on Fridays. A month in the studio, until the transmitter fails.",
  },
  { guests: [director("issouf-zongo")] },
);

const langue = addFilm(
  "documentary",
  "documentaries",
  ["society", "road-movie"],
  ["ca"],
  { fr: "Une langue à soi", en: "A Tongue of One's Own" },
  83,
  2026,
  {
    fr: "Français et anglais, sous-titré en français",
    en: "French and English, with French subtitles",
  },
  {
    fr: "Dans les Prairies canadiennes, des villages fondés par des francophones portent encore leurs noms sur les silos à grain. La réalisatrice fait la route de l'un à l'autre et demande à chacun dans quelle langue il rêve.",
    en: "On the Canadian Prairies, villages founded by French speakers still carry their names on the grain elevators. The director drives from one to the next and asks everyone what language they dream in.",
  },
  { guests: [director("lucie-archambault")] },
);

const archives = addFilm(
  "documentary",
  "documentaries",
  ["historical"],
  ["tn", "fr"],
  { fr: "Les Archives du sel", en: "The Salt Archives" },
  74,
  2025,
  subtitled("Arabe et français", "Arabic and French"),
  {
    fr: "Dans le bureau abandonné d'une saline, on retrouve huit cents plaques photographiques des années 1920 : des ouvriers, des enfants, personne de nommé. Une archiviste et un ancien saunier essaient de rendre un nom à chaque visage.",
    en: "In the abandoned office of a salt works, eight hundred photographic plates from the 1920s turn up: workers, children, no one named. An archivist and a retired salt maker try to give each face its name back.",
  },
  { director: "Mehdi Chebbi" },
);

const equinoxe = addFilm(
  "documentary",
  "documentaries",
  ["nature"],
  ["fr"],
  { fr: "Marée d'équinoxe", en: "Equinox Tide" },
  81,
  2026,
  FRENCH,
  {
    fr: "Deux fois par an, la mer se retire assez loin pour découvrir des bancs que personne ne voit le reste de l'année. Les pêcheurs à pied ont quatre heures. Le film en dure à peine plus d'une et ne quitte pas la baie.",
    en: "Twice a year the sea goes out far enough to uncover banks nobody sees for the rest of the year. The shellfish gatherers have four hours. The film takes little more than one and never leaves the bay.",
  },
  {
    crew: [["Son", "Sound", ["Yann Le Bihan"]]],
    guests: [director("juliette-morvan")],
  },
);

// Young audiences.

const phalenes = addFilm(
  "feature",
  "young-audiences",
  ["animation"],
  ["be", "fr"],
  { fr: "La Saison des phalènes", en: "Moth Season" },
  71,
  2026,
  SILENT,
  {
    fr: "Une phalène qui a peur du noir suit un veilleur de nuit dans sa ronde. Animé, sans paroles, pour tous dès cinq ans.",
    en: "A moth who is afraid of the dark follows a night watchman on his rounds. Animated, without words, for anyone from five.",
  },
  {
    director: "Marthe Zeller",
    crew: [["Animation", "Animation", ["Studio Braise"]]],
    advice: ["Son fort"],
  },
);

const zelie = addFilm(
  "feature",
  "young-audiences",
  ["fantasy"],
  ["be"],
  { fr: "Zélie et le tramway fantôme", en: "Zélie and the Ghost Tram" },
  82,
  2026,
  FRENCH,
  {
    fr: "Zélie, neuf ans, est la seule à voir le tram 13, supprimé avant sa naissance, qui passe encore à minuit devant chez elle. Un soir, elle monte. Dès huit ans.",
    en: "Nine-year-old Zélie is the only one who can see tram 13, scrapped before she was born, which still goes past her house at midnight. One evening she gets on. For ages eight and up.",
  },
  {
    director: "Pauline Hermant",
    cast: ["Lila Renson", "Achille Dardenne-Collin"],
    minimumAge: 8,
  },
);

const geant = addFilm(
  "feature",
  "young-audiences",
  ["animation"],
  ["ch", "fr"],
  { fr: "Le Géant de la gare", en: "The Giant at the Station" },
  76,
  2025,
  FRENCH,
  {
    fr: "Un géant très timide habite sous la verrière d'une gare et remet les horloges à l'heure quand personne ne regarde. Une petite fille en retard le surprend. En papier découpé, dès six ans.",
    en: "A very shy giant lives under the glass roof of a railway station and sets the clocks right when nobody is looking. A little girl who is running late catches him at it. Cut-out animation, for ages six and up.",
  },
  {
    director: "Sylvain Jaccoud",
    crew: [["Voix", "Voices", ["Emma Rossier", "Jacques Borel"]]],
    minimumAge: 6,
  },
);

const pamplemousse = addFilm(
  "feature",
  "young-audiences",
  ["comedy"],
  ["ca"],
  { fr: "Capitaine Pamplemousse", en: "Captain Grapefruit" },
  86,
  2026,
  FRENCH,
  {
    fr: "Pour sauver le dépanneur de leur grand-mère, trois cousins montent un numéro de super-héros à la fête du quartier. Le costume est orange, les pouvoirs restent à trouver. Dès sept ans.",
    en: "To save their grandmother's corner shop, three cousins put together a superhero act for the neighbourhood fair. The costume is orange; the powers are still to be found. For ages seven and up.",
  },
  {
    director: "Marc-André Fiset",
    cast: ["Zoé Larivière", "Thomas Nguyen-Bédard", "Louise Champagne"],
    minimumAge: 7,
  },
);

const cousin = addFilm(
  "feature",
  "young-audiences",
  ["animation", "fantasy"],
  ["fr", "lu"],
  { fr: "Mon cousin des abysses", en: "My Cousin from the Deep" },
  79,
  2026,
  FRENCH,
  {
    fr: "Le cousin que Malo attendait pour les vacances arrive par la mer, et il a des branchies. Il faut le cacher à la colonie, lui apprendre le vélo et le ramener avant la grande marée. Dès six ans.",
    en: "The cousin Malo was expecting for the holidays arrives by sea, and he has gills. He has to be hidden at summer camp, taught to ride a bike and taken home before the spring tide. For ages six and up.",
  },
  {
    director: "Anne-Lise Guérin",
    crew: [["Animation", "Animation", ["Atelier Bernique"]]],
    minimumAge: 6,
  },
);

// The retrospective: six films by the guest of honour, restored.

const byVanneste = { guests: [director("odile-vanneste")] };

const dimanches = addFilm(
  "feature",
  "retrospective",
  ["drama"],
  ["be"],
  { fr: "Les Dimanches de Seraing", en: "Sundays in Seraing" },
  84,
  1969,
  FRENCH,
  {
    fr: "Six dimanches dans la vie d'un jeune lamineur qui apprend à danser pour une vendeuse de gaufres. Le premier film d'Odile Vanneste, tourné en noir et blanc avec les voisins de ses parents. Copie restaurée.",
    en: "Six Sundays in the life of a young steelworker who learns to dance for a girl who sells waffles. Odile Vanneste's first film, shot in black and white with her parents' neighbours. Restored print.",
  },
  { ...byVanneste, cast: ["Jean Schoonbroodt", "Arlette Massin"] },
);

const peniche = addFilm(
  "feature",
  "retrospective",
  ["road-movie"],
  ["be", "fr"],
  { fr: "La Péniche", en: "The Barge" },
  102,
  1974,
  FRENCH,
  {
    fr: "Un couple de mariniers descend une dernière fois de Liège à Paris avec un chargement de charbon et un fils qui veut devenir routier. Le film avance à six kilomètres à l'heure et ne s'en excuse pas.",
    en: "A bargee couple make one last run from Liège to Paris with a load of coal and a son who wants to drive lorries instead. The film moves at six kilometres an hour and does not apologise for it.",
  },
  { ...byVanneste, cast: ["Lucien Graindorge", "Yvette Colson", "Daniel Prévot"] },
);

const valses = addFilm(
  "feature",
  "retrospective",
  ["comedy", "musical"],
  ["be"],
  { fr: "Trois valses pour un boucher", en: "Three Waltzes for a Butcher" },
  95,
  1979,
  FRENCH,
  {
    fr: "Veuf depuis un an, un boucher d'Outremeuse s'inscrit en secret à un concours d'accordéon. Tout le quartier le sait avant lui. La seule comédie de la cinéaste, et son plus grand succès public.",
    en: "A year after his wife's death, a butcher in Outremeuse secretly enters an accordion contest. The whole neighbourhood knows before he does. The filmmaker's only comedy, and her biggest popular success.",
  },
  {
    ...byVanneste,
    cast: ["Fernand Lejeune", "Simone Bodson"],
    crew: [["Musique", "Music", ["Armand Pirard"]]],
  },
);

const ecoute = addFilm(
  "feature",
  "retrospective",
  ["thriller"],
  ["be", "fr"],
  { fr: "La Chambre d'écoute", en: "The Listening Room" },
  108,
  1985,
  FRENCH,
  {
    fr: "Une standardiste de nuit dans un hôtel de la gare entend, sur une ligne mal raccrochée, un homme organiser une disparition. Elle n'a que des voix, un numéro de chambre et jusqu'au train de 6 h 12.",
    en: "A night switchboard operator at a station hotel overhears, on a line left off the hook, a man arranging a disappearance. All she has is voices, a room number and the time until the 6.12 train.",
  },
  {
    ...byVanneste,
    cast: ["Nicole Verhaegen", "Henri Castagne"],
    advice: ["Violence"],
    minimumAge: 12,
  },
);

const horloge = addFilm(
  "feature",
  "retrospective",
  ["romance"],
  ["be", "ch"],
  { fr: "Un été sans horloge", en: "A Summer Without Clocks" },
  99,
  1992,
  FRENCH,
  {
    fr: "Un horloger suisse vient réparer le carillon d'une petite ville ardennaise et découvre que personne n'est pressé qu'il finisse, la bourgmestre moins que quiconque.",
    en: "A Swiss clockmaker comes to repair the carillon of a small town in the Ardennes and finds that nobody is in any hurry for him to finish, the mayor least of all.",
  },
  { ...byVanneste, cast: ["Bernadette Lhermitte", "Urs Kaufmann"] },
);

const terrils = addFilm(
  "documentary",
  "retrospective",
  ["nature", "historical"],
  ["be"],
  { fr: "Les Terrils bleus", en: "Blue Slag Heaps" },
  67,
  2003,
  FRENCH,
  {
    fr: "Trente ans après la fermeture des charbonnages, des bouleaux, des orchidées et des crapauds calamites ont pris les terrils. La cinéaste y retourne avec un botaniste et un ancien mineur, qui ne regardent pas les mêmes choses.",
    en: "Thirty years after the collieries closed, birches, orchids and natterjack toads have taken over the slag heaps. The filmmaker goes back with a botanist and a former miner, who do not look at the same things.",
  },
  { ...byVanneste, crew: [["Image", "Cinematography", ["Odile Vanneste", "René Dufays"]]] },
);

// The short films: two programmes in competition, a programme with a title of its own, and one
// for children.

const short = (
  section: string,
  genres: string[],
  countries: Country[],
  title: T,
  minutes: number,
  year: number,
  language: T,
  description: { fr: string; en: string },
  more: FilmMore = {},
) =>
  addFilm("short", section, genres, countries, title, minutes, year, language, description, more);

const kites = short(
  "shorts-competition",
  ["drama"],
  ["fr"],
  { fr: "Cerfs-volants de papier", en: "Paper Kites" },
  14,
  2026,
  FRENCH,
  {
    fr: "Deux sœurs passent le dernier après-midi de l'été à faire voler des cerfs-volants taillés dans les lettres de leur grand-mère. L'aînée les a lues, la cadette non.",
    en: "Two sisters spend the last afternoon of summer flying kites cut from their grandmother's letters. The elder has read them; the younger has not.",
  },
  { cast: ["Ada Reynaud", "Suzanne Kieffer"], guests: [director("noemie-carrel")] },
);

const bus31 = short(
  "shorts-competition",
  ["society"],
  ["be"],
  { fr: "Bus de nuit 31", en: "Night Bus 31" },
  9,
  2025,
  FRENCH,
  {
    fr: "Une nuit dans le dernier bus qui traverse la Meuse, racontée par ceux qui montent. Le chauffeur tient la caméra aux arrêts.",
    en: "One night on the last bus across the Meuse, told by the people who get on. The driver holds the camera at the stops.",
  },
  { guests: [director("teo-varga")], advice: ["Lumières stroboscopiques"] },
);

const plafond = short(
  "shorts-competition",
  ["comedy"],
  ["be"],
  { fr: "Plafond bas", en: "Low Ceiling" },
  12,
  2026,
  FRENCH,
  {
    fr: "Un homme trop grand pour son nouvel appartement, et la voisine du dessous qui l'entend chaque fois qu'il se cogne. Au bout d'une semaine, elle tient les comptes.",
    en: "A man too tall for his new flat, and the neighbour downstairs who hears every time he hits his head. After a week she is keeping score.",
  },
  { director: "Lou Deschamps", guests: [actor("bastien-lowe")], advice: ["Langage cru"] },
);

const monnaie = short(
  "shorts-competition",
  ["comedy"],
  ["ca"],
  { fr: "La Monnaie exacte", en: "Exact Change" },
  11,
  2026,
  FRENCH,
  {
    fr: "Il manque vingt-cinq cents à Fabien pour le dernier autobus, par moins trente, devant une distributrice qui ne rend rien. Trois inconnus, trois façons de ne pas l'aider.",
    en: "Fabien is twenty-five cents short for the last bus, at thirty below, next to a vending machine that gives nothing back. Three strangers, three ways of not helping.",
  },
  { director: "Josiane Pelchat", cast: ["Fabien Lussier"] },
);

const piscine = short(
  "shorts-competition",
  ["drama"],
  ["lu"],
  { fr: "Piscine municipale", en: "Public Pool" },
  15,
  2026,
  subtitled("Luxembourgeois et français", "Luxembourgish and French"),
  {
    fr: "À treize ans, Lena doit sauter du plongeoir de cinq mètres devant toute sa classe. Elle y reste dix-neuf minutes ; le film n'en garde que quinze.",
    en: "Thirteen-year-old Lena has to jump off the five-metre board in front of her whole class. She stays up there for nineteen minutes; the film keeps fifteen.",
  },
  { director: "Tessy Reuland", cast: ["Lena Schmit"] },
);

const pain = short(
  "shorts-competition",
  ["drama", "society"],
  ["tn"],
  { fr: "Le Prix du pain", en: "The Price of Bread" },
  13,
  2025,
  subtitled("Arabe", "Arabic"),
  {
    fr: "Un boulanger de quartier découvre que son apprenti vend les invendus à moitié prix à la sortie de l'école. Il hésite entre le renvoyer et l'augmenter.",
    en: "A neighbourhood baker finds out his apprentice has been selling yesterday's loaves at half price outside the school gates. He cannot decide whether to sack him or give him a raise.",
  },
  { director: "Anis Jlassi", cast: ["Lotfi Mabrouk", "Wassim Triki"] },
);

const yoff = short(
  "shorts-competition",
  ["comedy"],
  ["sn"],
  { fr: "Aller simple pour Yoff", en: "One Way to Yoff" },
  10,
  2026,
  subtitled("Wolof et français", "Wolof and French"),
  {
    fr: "À la gare routière, une guichetière vend le dernier billet du jour à deux voyageurs en même temps. Le car part dans dix minutes, et chacun a une très bonne raison.",
    en: "At the bus station, a ticket clerk sells the last seat of the day to two passengers at once. The coach leaves in ten minutes, and each of them has a very good reason.",
  },
  { director: "Cheikh Diagne", guests: [actor("marieme-faye")] },
);

const voix = short(
  "shorts-competition",
  ["fantasy"],
  ["ma", "fr"],
  { fr: "Les Voix du troisième", en: "Voices from the Third Floor" },
  16,
  2026,
  subtitled("Arabe et français", "Arabic and French"),
  {
    fr: "Dans un immeuble de Casablanca, une femme entend par le conduit d'aération les conversations d'un étage qui est vide depuis des années. Elle commence à leur répondre.",
    en: "In a block of flats in Casablanca, a woman hears through the air vent the conversations of a floor that has been empty for years. She starts answering them.",
  },
  {
    cast: ["Hafsa Bennani"],
    guests: [director("nadia-el-fassi")],
    advice: ["Son fort"],
  },
);

const marees = short(
  "shorts-competition",
  ["nature"],
  ["fr"],
  { fr: "Eaux de marée", en: "Tidewater" },
  11,
  2026,
  FRENCH,
  {
    fr: "La dernière semaine d'une gardienne de marégraphe avant que l'appareil ne soit automatisé. Elle note encore les hauteurs à la main, pour personne.",
    en: "A tide gauge keeper's last week before the gauge is automated. She still writes the levels down by hand, for no one.",
  },
  { guests: [director("juliette-morvan")] },
);

const allumeur = short(
  "shorts-competition",
  ["animation"],
  ["ch"],
  { fr: "Le Dernier Allumeur", en: "The Last Lamplighter" },
  7,
  2025,
  SILENT,
  {
    fr: "Chaque soir, un vieil homme allume les lanternes d'un port qui n'a plus de bateaux. En marionnettes, image par image.",
    en: "Every evening an old man lights the lamps of a harbour that no longer has ships. Stop-motion, with puppets.",
  },
  { director: "Rémy Calame", crew: [["Animation", "Animation", ["Rémy Calame", "Marta Seiler"]]] },
);

const choeur = short(
  "shorts-competition",
  ["musical", "society"],
  ["fr"],
  { fr: "Le Chœur des prés salés", en: "Saltmarsh Choir" },
  16,
  2026,
  FRENCH,
  {
    fr: "Une chorale de village répète dans les prés salés à marée basse, le seul endroit assez grand. Les moutons ont l'habitude.",
    en: "A village choir rehearses on the salt marsh at low tide, because it is the only place big enough. The sheep are used to it.",
  },
  { director: "Solène Hamon" },
);

const bouees = short(
  "shorts-competition",
  ["drama"],
  ["ca"],
  { fr: "Gardien de bouées", en: "The Buoy Keeper" },
  13,
  2025,
  FRENCH,
  {
    fr: "Chaque printemps, un homme remet à l'eau les bouées du chenal que la glace a déplacées. Cette année, sa petite-fille tient la gaffe et pose trop de questions.",
    en: "Every spring a man puts back the channel buoys the ice has moved. This year his granddaughter holds the boathook and asks too many questions.",
  },
  { director: "Nathalie Cormier", cast: ["Réjean Landry", "Flavie Cormier"] },
);

const chaussette = short(
  "young-audiences",
  ["animation"],
  ["be"],
  { fr: "La Chaussette orpheline", en: "The Lonely Sock" },
  6,
  2026,
  SILENT,
  {
    fr: "Une chaussette rayée sort du tambour de la machine à laver et part chercher sa jumelle dans la buanderie. Dès trois ans.",
    en: "A stripy sock climbs out of the washing machine drum and sets off across the laundry room to find its twin. For ages three and up.",
  },
  { director: "Élise Wathelet" },
);

const nuage = short(
  "young-audiences",
  ["animation"],
  ["fr"],
  { fr: "Monsieur Nuage", en: "Mister Cloud" },
  8,
  2025,
  FRENCH,
  {
    fr: "Monsieur Nuage n'arrive pas à pleuvoir. Les autres nuages lui donnent des conseils, tous mauvais. Dès trois ans.",
    en: "Mister Cloud cannot manage to rain. The other clouds give him advice, all of it bad. For ages three and up.",
  },
  { director: "Bertrand Loisel" },
);

const renard = short(
  "young-audiences",
  ["animation"],
  ["ch"],
  { fr: "Le Renard qui comptait les trains", en: "The Fox Who Counted Trains" },
  9,
  2026,
  FRENCH,
  {
    fr: "Un renard vit au bord d'une voie ferrée et compte les trains pour s'endormir. La nuit de la grève, il n'en passe aucun. Dès quatre ans.",
    en: "A fox lives beside a railway line and counts trains to get to sleep. On the night of the strike, none come by. For ages four and up.",
  },
  { director: "Corinne Monnier" },
);

const petitPois = short(
  "young-audiences",
  ["animation", "comedy"],
  ["ca"],
  { fr: "Petit Pois voit grand", en: "Little Pea Thinks Big" },
  7,
  2026,
  FRENCH,
  {
    fr: "Le plus petit pois de la cosse a décidé de devenir une citrouille. Il a jusqu'à la récolte. Dès trois ans.",
    en: "The smallest pea in the pod has decided to become a pumpkin. He has until harvest. For ages three and up.",
  },
  { director: "Maxime Daigle" },
);

/** A block with a title and text of its own: an ordinary activity, listed before its films. */
const littoraux = program.activity({
  title: { fr: "Littoraux : programme de courts", en: "Coastlines: shorts programme" },
  description: {
    fr: "Quatre courts métrages du bord de l'eau, choisis par le comité des courts et projetés ensemble. 47 minutes en tout.",
    en: "Four short films from the water's edge, chosen by the shorts committee and screened together. 47 minutes in all.",
  },
  minutes: 47,
  tags: ["shorts-competition"],
});

/** The programmes of shorts, each screened as one. */
const shortsOne = [kites, bus31, plafond, monnaie];
const shortsTwo = [piscine, pain, yoff, voix];
const coastlines = [littoraux, marees, allumeur, choeur, bouees];
const littleShorts = [chaussette, nuage, renard, petitPois];

// What is on besides the films: the galas and the talks.

const openingGala = program.activity({
  type: "gala",
  title: { fr: "Soirée d'ouverture", en: "Opening night" },
  description: {
    fr: "Le festival s'ouvre dans la Grande Salle du Rivage : présentation du jury et de l'invitée d'honneur, puis le film d'ouverture, *Le Long Dégel*, en présence de son équipe. Tenue libre, ponctualité appréciée.",
    en: "The festival opens in the Grande Salle of the Rivage: the jury and the guest of honour are introduced, then the opening film, *The Long Thaw*, is screened with its cast and crew in the room. No dress code; please be on time.",
  },
  minutes: 40,
  participants: [
    { ref: "rosa-duvein", role: "host" },
    { ref: "helene-vautrin", role: "jury" },
    { ref: "odile-vanneste", role: "guest" },
  ],
});

const awards = program.activity({
  type: "gala",
  title: { fr: "Cérémonie du palmarès", en: "Awards ceremony" },
  description: {
    fr: "Le jury remet la Gaufre d'or du meilleur film, le prix de la mise en scène, le prix d'interprétation et le prix du court métrage. Le prix du public, voté à la sortie des séances, est annoncé en dernier.",
    en: "The jury presents the Golden Waffle for best film, the directing prize, the acting prize and the short film prize. The audience award, voted for on the way out of screenings, is announced last.",
  },
  minutes: 75,
  participants: [
    { ref: "rosa-duvein", role: "host" },
    { ref: "helene-vautrin", role: "jury" },
    { ref: "ousmane-diabate", role: "jury" },
    { ref: "beatrice-lemoyne", role: "jury" },
    { ref: "karim-zeroual", role: "jury" },
    { ref: "solveig-pirotte", role: "jury" },
  ],
});

const closingGala = program.activity({
  type: "gala",
  title: { fr: "Soirée de clôture", en: "Closing night" },
  description: {
    fr: "Dernier soir : un mot de l'équipe, les lauréats sur scène, puis *Demain, la fanfare* en avant-première, présenté par son réalisateur. Une vraie fanfare attend le public à la sortie.",
    en: "The last evening: a word from the team, the winners on stage, then a preview of *Tomorrow, the Brass Band*, introduced by its director. A real brass band will be waiting outside afterwards.",
  },
  minutes: 30,
  participants: [
    { ref: "rosa-duvein", role: "host" },
    { ref: "hugo-lambrecht", role: "guest" },
  ],
});

const lessonVanneste = program.activity({
  type: "talk",
  title: { fr: "Leçon de cinéma : Odile Vanneste", en: "Masterclass: Odile Vanneste" },
  description: {
    fr: "Cinquante-sept ans de cinéma dans la même vallée. Odile Vanneste revient, extraits à l'appui, sur ses débuts avec une caméra prêtée, sur les comédiens qu'elle allait chercher à la sortie de l'usine et sur la restauration de ses films.",
    en: "Fifty-seven years of filmmaking in the same valley. With clips, Odile Vanneste looks back at her beginnings with a borrowed camera, at the actors she found at the factory gates and at the restoration of her films.",
  },
  minutes: 90,
  participants: [
    { ref: "odile-vanneste", role: "speaker" },
    { ref: "rosa-duvein", role: "host" },
  ],
});

const lessonRiver = program.activity({
  type: "talk",
  title: { fr: "Leçon de cinéma : filmer un fleuve", en: "Masterclass: filming a river" },
  description: {
    fr: "Comment tourne-t-on six semaines sur une pirogue ? Mamadou Sarr raconte la fabrication du *Fleuve à l'envers* : le son sur l'eau, la lumière de cinq heures, et ce qu'on fait quand le décor change de niveau pendant la nuit.",
    en: "How do you shoot for six weeks on a pirogue? Mamadou Sarr tells how *The River Backwards* was made: recording sound on water, the five o'clock light, and what to do when your set changes level overnight.",
  },
  minutes: 75,
  participants: [
    { ref: "mamadou-sarr", role: "speaker" },
    { ref: "ousmane-diabate", role: "host" },
  ],
});

const lessonEditing = program.activity({
  type: "talk",
  title: { fr: "Leçon de cinéma : le montage", en: "Masterclass: editing" },
  description: {
    fr: "Béatrice Lemoyne monte en direct trois versions de la même scène et explique ce que chacune raconte. Aucune connaissance technique n'est nécessaire, seulement l'envie de regarder de près.",
    en: "Béatrice Lemoyne cuts three versions of the same scene live and explains what each one tells. No technical knowledge is needed, only a wish to look closely.",
  },
  minutes: 90,
  participants: [{ ref: "beatrice-lemoyne", role: "speaker" }],
});

const proMeeting = program.activity({
  type: "talk",
  title: {
    fr: "Rencontres professionnelles : coproduire en francophonie",
    en: "Industry meeting: co-producing in French",
  },
  description: {
    fr: "Une matinée pour les producteurs, les distributeurs et les exploitants : trois études de cas de coproductions entre le Nord et le Sud, puis des rendez-vous individuels. Sur accréditation professionnelle.",
    en: "A morning for producers, distributors and cinema operators: three case studies of co-productions between North and South, then one-to-one meetings. Open to holders of an industry badge.",
  },
  minutes: 180,
  participants: [
    { ref: "karim-zeroual", role: "speaker" },
    { ref: "salma-bouraoui", role: "speaker" },
    { ref: "pol-wagener", role: "speaker" },
    { ref: "rosa-duvein", role: "host" },
  ],
});

const workshop = program.activity({
  type: "talk",
  title: {
    fr: "Atelier en famille : fabrique ton film animé",
    en: "Family workshop: make an animated film",
  },
  description: {
    fr: "Du papier, des ciseaux, une tablette : en deux heures, chaque famille tourne dix secondes de film image par image avec Noémie Carrel. Les films sont projetés avant une séance jeune public. Dès six ans, avec un adulte.",
    en: "Paper, scissors and a tablet: in two hours, each family shoots ten seconds of film frame by frame with Noémie Carrel. The films are shown before one of the young audiences screenings. From age six, with an adult.",
  },
  minutes: 120,
  minimumAge: 6,
  participants: [{ ref: "noemie-carrel", role: "speaker" }],
});

/** What a screening's label says when a guest stays for questions. */
const QA: T = { fr: "Suivie d'une rencontre", en: "Followed by a Q&A" };

// The screens, by cinema.
const GRANDE = "rivage-grande";
const RIVAGE_2 = "rivage-2";
const STUDIO = "rivage-studio";
const ROUGE = "etoile-rouge";
const BLEUE = "etoile-bleue";
const MIRADOR_1 = "mirador-1";
const MIRADOR_2 = "mirador-2";
const TERRASSES_1 = "terrasses-1";
const TERRASSES_2 = "terrasses-2";
const LANTERNE = "lanterne-salle";
const HANGAR = "hangar-salle";

const toMinutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
const toTime = (m: number) =>
  `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/**
 * One screening of a screen's day: a film, or several in the order they are shown, alone or with
 * what this screening has of its own. `at` starts it at a given time instead of after the one
 * before.
 */
type Slot = string | string[] | ({ of: string | string[]; at?: string } & Partial<DSession>);

/**
 * A screen's day: its screenings one after the other from `start`, each as long as its films and
 * ten minutes (thirty more with a Q&A), the next one on the quarter hour at least twenty minutes
 * later. A screening is priced by what it shows: €5 for young audiences, €8 for shorts, €10 else.
 */
const lay = (day: number, place: string, start: string, ...slots: Slot[]): DSession[] => {
  let next = toMinutes(start);
  return slots.map((slot) => {
    const { of, at, ...more } =
      typeof slot === "string" || Array.isArray(slot) ? { of: slot } : slot;
    const refs = [of].flat();
    const shown = refs.map((ref) => program.activities.find((a) => a.ref === ref)!);
    // A block's own activity has no type: its films are counted, not their sum again.
    const running = shown.reduce((sum, a) => sum + (a.type ? (a.minutes ?? 0) : 0), 0);
    const minutes = Math.ceil((running + 10 + (more.label === QA ? 30 : 0)) / 5) * 5;
    const main = shown.at(-1)!;
    const young = main.tags?.includes("young-audiences") ?? false;
    const from = at ? toMinutes(at) : next;
    next = Math.ceil((from + minutes + 20) / 15) * 15;
    return {
      activities: refs,
      day,
      start: toTime(from),
      minutes,
      place,
      category: young ? "young" : "screenings",
      price: [young ? 5 : main.type === "short" ? 8 : 10],
      tickets: true,
      availability: "onSale",
      ...more,
    };
  });
};

/** A gala or a talk: one activity, at a place and a time, free unless it has a price. */
const event = (
  activity: string,
  day: number,
  start: string,
  place: string,
  more: Partial<DSession> = {},
): DSession => ({
  activities: [activity],
  day,
  start,
  minutes: program.activities.find((a) => a.ref === activity)!.minutes!,
  place,
  category: "events",
  price: [0],
  ...more,
});

const sessions: DSession[] = [
  // Day one: the afternoon's first screenings, then the opening night.
  ...lay(0, RIVAGE_2, "14:00", verger, saison),
  ...lay(0, BLEUE, "15:00", port, mains),
  ...lay(0, LANTERNE, "16:30", dimanches, peniche),
  ...lay(0, TERRASSES_1, "16:00", midi, abidjan),
  ...lay(0, MIRADOR_1, "17:30", solange, fantome),
  ...lay(0, HANGAR, "14:30", geant),
  {
    label: { fr: "Apéritif d'ouverture", en: "Opening drinks" },
    day: 0,
    start: "18:00",
    minutes: 60,
    place: "foyer",
    category: "events",
    price: [0],
  },
  event(openingGala, 0, "19:00", GRANDE, { doors: "18:30", price: [14], availability: "soldOut" }),
  ...lay(0, GRANDE, "20:00", {
    of: degel,
    ref: "opening-night",
    label: { fr: "Film d'ouverture", en: "Opening film" },
    support: ["maude-kerouel", "bastien-lowe"],
    price: [14],
    availability: "soldOut",
  }),

  // Day two.
  event(lessonVanneste, 1, "11:00", "centre", {
    price: [6],
    tickets: true,
    availability: "fewLeft",
  }),
  ...lay(
    1,
    STUDIO,
    "10:30",
    // Lights half up, sound turned down, and anyone may come and go.
    { of: phalenes, tags: ["relaxed"] },
    {
      of: shortsOne,
      at: "14:00",
      ref: "shorts-one",
      label: QA,
      support: ["noemie-carrel", "teo-varga"],
    },
    littleShorts,
  ),
  ...lay(
    1,
    GRANDE,
    "13:30",
    heures,
    sel,
    { of: tisserandes, at: "19:00", label: QA, support: ["salma-bouraoui"] },
    degel,
  ),
  ...lay(
    1,
    RIVAGE_2,
    "14:00",
    martinets,
    // A short before the feature.
    { of: [marees, port], support: ["yusuf-daranne"], availability: "fewLeft" },
    metres,
  ),
  ...lay(1, ROUGE, "14:00", bal, pluies, saison),
  ...lay(1, BLEUE, "15:00", coulee, crete, ondes),
  ...lay(1, LANTERNE, "16:00", valses, ecoute),
  ...lay(1, HANGAR, "11:00", zelie, { of: pamplemousse, at: "14:30" }),
  // Its version differs from the film's: English subtitles instead of French.
  ...lay(1, MIRADOR_1, "17:00", { of: verger, tags: ["english-subtitles"] }, midi),
  ...lay(1, TERRASSES_1, "15:00", langue, archives),

  // Day three.
  event(workshop, 2, "14:00", "centre", { category: "young", price: [4], tickets: true }),
  ...lay(
    2,
    STUDIO,
    "11:00",
    littleShorts,
    { of: coastlines, at: "14:00", support: ["juliette-morvan"] },
    { of: shortsTwo, label: QA, support: ["nadia-el-fassi"] },
  ),
  ...lay(
    2,
    GRANDE,
    "14:00",
    { of: fleuve, support: ["mamadou-sarr", "marieme-faye"] },
    cendres,
    // The one screening with a guest who is on no film: the critic hosting the Q&A.
    {
      of: sel,
      at: "20:30",
      label: QA,
      support: ["samir-oudane", "rosa-duvein"],
      availability: "fewLeft",
    },
  ),
  ...lay(2, RIVAGE_2, "13:30", heures, tisserandes, vent),
  ...lay(2, ROUGE, "15:00", solange, fantome),
  ...lay(2, BLEUE, "14:30", equinoxe, mains),
  ...lay(2, LANTERNE, "15:30", horloge, terrils),
  ...lay(2, HANGAR, "10:30", cousin),

  // Day four.
  event(lessonRiver, 3, "17:00", "centre", { price: [6], tickets: true }),
  ...lay(
    3,
    GRANDE,
    "16:00",
    flotte,
    { of: herbe, support: ["capucine-thevenot", "jeanne-folliet"] },
    etage,
  ),
  ...lay(3, BLEUE, "17:30", archives, { of: crete, support: ["fabienne-rochat"] }),
  // The restored print did not arrive in time: the screening is on again three days later.
  ...lay(3, LANTERNE, "18:00", dimanches, { of: ecoute, postponed: true }),
  ...lay(3, HANGAR, "14:00", phalenes),

  // Day five.
  event(proMeeting, 4, "09:30", "centre"),
  ...lay(4, GRANDE, "16:00", vent, tisserandes),
  ...lay(4, RIVAGE_2, "17:00", flotte),
  // The cinema's projector failed: cancelled, the film's last screening stands.
  ...lay(4, ROUGE, "18:00", fantome, { of: pluies, cancelled: true }),
  ...lay(4, BLEUE, "17:30", { of: ondes, label: QA, support: ["issouf-zongo"] }, equinoxe),
  ...lay(4, LANTERNE, "18:00", peniche, valses),
  ...lay(4, MIRADOR_2, "18:00", shortsOne),
  ...lay(4, HANGAR, "14:00", geant),

  // Day six.
  event(lessonEditing, 5, "17:00", "centre", { price: [6], tickets: true }),
  ...lay(5, GRANDE, "16:00", { of: etage, support: ["pol-wagener", "anouk-steffen"] }, heures, sel),
  ...lay(5, RIVAGE_2, "17:00", {
    of: abidjan,
    label: QA,
    support: ["awa-konate", "serge-kouame"],
  }),
  ...lay(5, ROUGE, "18:00", bal, midi),
  ...lay(5, BLEUE, "17:30", port, { of: langue, support: ["lucie-archambault"] }),
  ...lay(5, LANTERNE, "18:00", horloge, terrils),
  ...lay(5, TERRASSES_2, "18:00", mains, shortsTwo),
  ...lay(5, HANGAR, "14:00", cousin),

  // Day seven.
  ...lay(6, GRANDE, "16:00", herbe, fleuve),
  ...lay(6, RIVAGE_2, "17:00", vent, { of: cendres, support: ["rania-haddad", "lina-mansour"] }),
  ...lay(6, ROUGE, "18:00", saison, {
    of: solange,
    support: ["gaspard-neuville", "colette-brisebois"],
  }),
  ...lay(6, BLEUE, "17:30", coulee, archives),
  ...lay(6, LANTERNE, "18:00", { of: ecoute, label: QA, support: ["odile-vanneste"] }),
  ...lay(6, MIRADOR_2, "18:30", metres),
  ...lay(6, TERRASSES_1, "18:00", crete, coastlines),
  ...lay(6, HANGAR, "14:00", pamplemousse),

  // Day eight.
  ...lay(7, GRANDE, "16:00", { of: degel, tags: ["audio-description"] }, etage),
  // French descriptive subtitles, for deaf and hard of hearing viewers.
  ...lay(7, RIVAGE_2, "17:00", { of: heures, tags: ["descriptive-subtitles"] }),
  ...lay(7, ROUGE, "18:00", martinets),
  ...lay(7, BLEUE, "17:30", ondes),
  ...lay(7, LANTERNE, "18:00", valses, peniche),
  ...lay(7, MIRADOR_1, "18:00", pluies),
  ...lay(7, HANGAR, "14:00", zelie),

  // Day nine: the last screenings of the competition, then the awards.
  ...lay(
    8,
    STUDIO,
    "10:30",
    { of: littleShorts, tags: ["relaxed"] },
    { of: shortsTwo, at: "14:00" },
    shortsOne,
  ),
  ...lay(8, GRANDE, "13:30", cendres, vent),
  event(awards, 8, "19:00", GRANDE, { doors: "18:15", availability: "fewLeft" }),
  ...lay(8, RIVAGE_2, "14:00", flotte, fleuve),
  ...lay(8, ROUGE, "14:00", verger, metres),
  ...lay(8, BLEUE, "15:00", langue, mains),
  ...lay(8, LANTERNE, "15:00", horloge, terrils, dimanches),
  ...lay(8, HANGAR, "10:30", phalenes, { of: geant, at: "14:00" }, pamplemousse),

  // Day ten: the winners again, which nobody knows yet, then the closing night.
  ...lay(9, STUDIO, "11:00", coastlines),
  {
    // Not public yet: a fourth screening of the first shorts programme, if the others sell out.
    activities: shortsOne,
    day: 9,
    start: "14:00",
    minutes: 60,
    place: STUDIO,
    category: "screenings",
    status: "draft",
  },
  ...lay(9, RIVAGE_2, "11:00", herbe),
  {
    label: { fr: "Reprise de la Gaufre d'or", en: "Golden Waffle winner, again" },
    day: 9,
    start: "14:00",
    minutes: 120,
    place: RIVAGE_2,
    category: "screenings",
    price: [10],
  },
  {
    label: { fr: "Film du prix du public", en: "Audience award film" },
    day: 9,
    start: "14:30",
    minutes: 120,
    place: GRANDE,
    category: "screenings",
    price: [10],
  },
  ...lay(9, ROUGE, "14:00", bal, pluies),
  ...lay(9, BLEUE, "14:30", coulee, equinoxe),
  ...lay(9, LANTERNE, "14:00", ecoute),
  ...lay(9, HANGAR, "10:30", cousin, zelie),
  ...lay(9, MIRADOR_2, "15:00", abidjan, martinets),
  // Tickets for the closing night go on sale later than the rest.
  event(closingGala, 9, "19:00", GRANDE, {
    doors: "18:30",
    price: [14],
    availability: "comingSoon",
    onSaleInDays: 2,
  }),
  ...lay(9, GRANDE, "19:45", {
    of: fanfare,
    ref: "closing-night",
    label: { fr: "Film de clôture", en: "Closing film" },
    support: ["hugo-lambrecht"],
    price: [14],
    availability: "comingSoon",
    onSaleInDays: 2,
  }),
  // Scheduled: a second screening of the closing film, announced three days from now.
  ...lay(9, TERRASSES_1, "20:30", { of: fanfare, publishInDays: 3 }),
];

const tag = (ref: string, kind: string, fr: string, en: string): DTag => ({
  ref,
  kind,
  name: { fr, en },
});

/** A cinema's screen. */
const screen = (ref: string, parent: string, fr: string, en: string, seats: T): DPlace => ({
  ref,
  kind: "room",
  parent,
  name: { fr, en },
  description: seats,
});

/** A place's point on the map of the town, written as the place is: latitude, then longitude. */
const point = (
  place: string,
  [latitude, longitude]: [number, number],
  icon: string,
): DMapFeature => ({
  shape: "point",
  points: [[longitude, latitude]],
  target: `place:${place}`,
  icon,
});

// Where everything is, in Liège: latitude and longitude.
const AT = {
  rivage: [50.6472, 5.5791],
  etoile: [50.6411, 5.5832],
  mirador: [50.6262, 5.5681],
  terrasses: [50.6384, 5.5683],
  lanterne: [50.6524, 5.5858],
  hangar: [50.6296, 5.5752],
  centre: [50.6449, 5.5762],
  hotel: [50.6431, 5.5718],
  "box-office": [50.6454, 5.5737],
  tram: [50.6466, 5.5779],
} satisfies Record<string, [number, number]>;

export const film = (): Dataset => ({
  key: "film",
  event: {
    name: "Cannes-sur-Meuse",
    slug: "cannes-sur-meuse",
    country: "BE",
    city: "Liège",
    links: ["https://cannes-sur-meuse.example", "https://social.example/@cannessurmeuse"],
    defaultLocale: "fr",
    enabledLocales: ["fr", "en"],
    activityName: { fr: "Film", en: "Film" },
    activityNamePlural: { fr: "Films", en: "Films" },
  },
  // A cinema with the lights down: black, the warm white of a screen, and the gold of the prize
  // for what is pressed and what stands out.
  look: {
    colors: {
      background: "#0c0c0d",
      surface: "#161617",
      surfaceRaised: "#212123",
      border: "#343437",
      text: "#f3efe6",
      muted: "#a9a59c",
      primary: "#d2ab55",
      onPrimary: "#0c0c0d",
      accent: "#e3c479",
      onAccent: "#0c0c0d",
    },
    radius: "small",
    fonts: { display: "playfairDisplay", body: "inter" },
    // The festival's own face for its headings, a file it uploaded: the poster's fat Didone.
    fontFiles: {
      display: {
        name: "Abril Fatface",
        file: "abril-fatface.ttf",
        licence: "abril-fatface.OFL.txt",
        source: "https://github.com/google/fonts/tree/main/ofl/abrilfatface",
      },
    },
    logo: "serif",
    fontDesign: "serif",
    // The festival's prize, the Golden Waffle, as a frame of film.
    mark: (ink, paper) =>
      `<g transform="rotate(-8 50 50)">` +
      `<rect x="11" y="11" width="78" height="78" rx="12" fill="${ink}"/>` +
      `<g fill="${paper}"><rect x="17" y="19" width="8" height="8" rx="2"/><rect x="17" y="33" width="8" height="8" rx="2"/><rect x="17" y="46" width="8" height="8" rx="2"/><rect x="17" y="59" width="8" height="8" rx="2"/><rect x="17" y="73" width="8" height="8" rx="2"/><rect x="75" y="19" width="8" height="8" rx="2"/><rect x="75" y="33" width="8" height="8" rx="2"/><rect x="75" y="46" width="8" height="8" rx="2"/><rect x="75" y="59" width="8" height="8" rx="2"/><rect x="75" y="73" width="8" height="8" rx="2"/></g>` +
      `<rect x="29" y="29" width="42" height="42" rx="8" fill="${paper}"/>` +
      `<g fill="${ink}"><rect x="33" y="33" width="9" height="9" rx="2"/><rect x="45.5" y="33" width="9" height="9" rx="2"/><rect x="58" y="33" width="9" height="9" rx="2"/><rect x="33" y="45.5" width="9" height="9" rx="2"/><rect x="45.5" y="45.5" width="9" height="9" rx="2"/><rect x="58" y="45.5" width="9" height="9" rx="2"/><rect x="33" y="58" width="9" height="9" rx="2"/><rect x="45.5" y="58" width="9" height="9" rx="2"/><rect x="58" y="58" width="9" height="9" rx="2"/></g>` +
      `</g>`,
  },
  // A home that reads as a printed programme: the poster beside the opening, a word from the
  // festival on a band with a cinema's front, then the sections, row by row.
  hero: {
    style: "poster",
    line: { fr: "Dix jours de cinéma au bord de la Meuse", en: "Ten days of film on the Meuse" },
    text: {
      fr: "Quarante longs métrages et seize courts, dans six cinémas.",
      en: "Forty features and sixteen shorts, in six cinemas.",
    },
  },
  home: [
    { part: "countdown", variant: "inline" },
    { part: "now" },
    // The tickets are sold per screening, from the schedule: the app alone has the button.
    { part: "tickets", on: "app" },
    {
      part: "text",
      heading: { fr: "Quarante longs métrages, six cinémas", en: "Forty features, six cinemas" },
      body: {
        fr: "Quarante longs métrages et seize courts, venus de onze pays. **Le Long Dégel** de Maude Kérouel ouvre le festival et **Demain, la fanfare** de Hugo Lambrecht le referme.\n\nEntre les deux, dix films en compétition, un panorama de l'année, huit documentaires et un programme pour le jeune public. La plupart des cinéastes viennent présenter leur film.",
        en: "Forty features and sixteen shorts from eleven countries. **The Long Thaw** by Maude Kérouel opens the festival and **Tomorrow, the Brass Band** by Hugo Lambrecht closes it.\n\nIn between, ten films in competition, a panorama of the year, eight documentaries and a programme for young audiences. Most of the filmmakers are coming to present their films.",
      },
      picture: "place:lanterne",
      caption: { fr: "La Lanterne", en: "La Lanterne" },
      band: "surface",
      button: { label: { fr: "Voir tous les films", en: "See every film" }, to: "activities" },
    },
    { part: "programme" },
    {
      part: "cards",
      heading: { fr: "Autour des films", en: "Around the films" },
      variant: "grid",
      items: [
        {
          ref: "guest",
          picture: "article:retrospective-odile-vanneste",
          heading: {
            fr: "Odile Vanneste, invitée d'honneur",
            en: "Odile Vanneste, guest of honour",
          },
          body: {
            fr: "Six films restaurés, dont deux en 35 mm, et une leçon de cinéma.",
            en: "Six restored films, two of them on 35 mm, and a masterclass.",
          },
          to: "article:retrospective-odile-vanneste",
          label: { fr: "Voir la rétrospective", en: "See the retrospective" },
        },
        {
          ref: "jury",
          picture: "article:le-jury",
          heading: { fr: "Le jury", en: "The jury" },
          body: {
            fr: "Cinq jurés, dix films, quatre prix. Hélène Vautrin préside.",
            en: "Five jurors, ten films, four prizes. Hélène Vautrin chairs.",
          },
          to: "article:le-jury",
          label: { fr: "Découvrir le jury", en: "Meet the jury" },
        },
        {
          ref: "young",
          picture: "article:jeune-public",
          heading: { fr: "Le festival des enfants", en: "The children's festival" },
          body: {
            fr: "Cinq longs métrages, un programme de courts et un atelier, au Hangar 9.",
            en: "Five features, a programme of shorts and a workshop, at Hangar 9.",
          },
          to: "article:jeune-public",
          label: { fr: "Voir le programme", en: "See the programme" },
        },
        {
          ref: "galas",
          picture: "activity:opening-night",
          heading: { fr: "Soirées et rencontres", en: "Galas and talks" },
          body: {
            fr: "L'ouverture, le palmarès, la clôture et les leçons de cinéma.",
            en: "The opening, the awards, the closing night and the masterclasses.",
          },
          to: "events",
          label: { fr: "Voir les événements", en: "See the events" },
        },
      ],
    },
    { part: "whatsOn" },
    {
      part: "gallery",
      heading: { fr: "Les salles", en: "The cinemas" },
      variant: "grid",
      pictures: [
        {
          key: "place:rivage-grande",
          caption: { fr: "Cinéma Rivage, Grande Salle", en: "Cinéma Rivage, Grande Salle" },
        },
        {
          key: "place:etoile",
          caption: { fr: "L'Étoile d'Outremeuse", en: "L'Étoile d'Outremeuse" },
        },
        { key: "place:mirador", caption: { fr: "Le Mirador", en: "Le Mirador" } },
        { key: "place:lanterne-salle", caption: { fr: "La Lanterne", en: "La Lanterne" } },
        { key: "place:hangar", caption: { fr: "Hangar 9", en: "Hangar 9" } },
        { key: "place:terrasses", caption: { fr: "Ciné Terrasses", en: "Ciné Terrasses" } },
        {
          key: "place:etoile-rouge",
          caption: { fr: "L'Étoile, Salle Rouge", en: "L'Étoile, Red Room" },
        },
        {
          key: "place:foyer",
          caption: { fr: "Le bar du foyer, au Rivage", en: "The foyer bar at the Rivage" },
        },
      ],
    },
    { part: "promo" },
    { part: "news", variant: "list" },
    { part: "map" },
    { part: "links" },
    { part: "partners", variant: "tiers" },
  ],
  menuGroups: [
    { label: { fr: "Programme", en: "Programme" }, pages: ["activities", "schedule", "events"] },
    { label: { fr: "Pratique", en: "Visiting" }, pages: ["places", "map", "info"] },
  ],
  tabs: { icons: { activities: "ticket" } },
  footer: {
    fr: "Cannes-sur-Meuse est un festival inventé pour la démonstration. Aucun de ces films n'existe.",
    en: "Cannes-sur-Meuse is a festival made up for the demo. None of these films exists.",
  },
  activityFilters: [
    { kind: "section", label: { fr: "Section", en: "Section" } },
    { kind: "genre", label: { fr: "Genre", en: "Genre" } },
    { kind: "country", label: { fr: "Pays", en: "Country" } },
  ],
  programme: {
    scheduleTagKind: "section",
    scheduleTagLabel: { fr: "Section", en: "Section" },
    rows: ["competition", "panorama", "documentaries", "young-audiences"],
    eventTypes: ["gala", "talk"],
  },
  extras: { tickets: "screenings" },
  edition: {
    timeZone: "Europe/Brussels",
    days: 10,
    tickets: "https://tickets.example/cannes-sur-meuse",
  },
  currency: "EUR",
  tags: [
    tag("competition", "section", "Compétition officielle", "Official competition"),
    tag("panorama", "section", "Panorama", "Panorama"),
    tag("documentaries", "section", "Documentaires", "Documentaries"),
    tag("shorts-competition", "section", "Compétition courts métrages", "Shorts competition"),
    tag("young-audiences", "section", "Jeune public", "Young audiences"),
    tag("retrospective", "section", "Rétrospective Odile Vanneste", "Odile Vanneste retrospective"),
    tag("drama", "genre", "Drame", "Drama"),
    tag("comedy", "genre", "Comédie", "Comedy"),
    tag("thriller", "genre", "Thriller", "Thriller"),
    tag("romance", "genre", "Romance", "Romance"),
    tag("fantasy", "genre", "Fantastique", "Fantasy"),
    tag("animation", "genre", "Animation", "Animation"),
    tag("musical", "genre", "Film musical", "Musical"),
    tag("road-movie", "genre", "Road movie", "Road movie"),
    tag("historical", "genre", "Histoire", "History"),
    tag("society", "genre", "Société", "Society"),
    tag("nature", "genre", "Nature", "Nature"),
    ...COUNTRIES.map(([ref, fr, en]) => tag(ref, "country", fr, en)),
    tag("english-subtitles", "version", "Sous-titres anglais", "English subtitles"),
    tag(
      "descriptive-subtitles",
      "version",
      "Sous-titres pour sourds et malentendants",
      "Descriptive subtitles (French)",
    ),
    tag("relaxed", "version", "Séance détendue", "Relaxed screening"),
    tag("audio-description", "version", "Audiodescription", "Audio description"),
    tag("tickets-faq", "faq-category", "Billetterie", "Tickets"),
    tag("screenings-faq", "faq-category", "Séances", "Screenings"),
    tag("access-faq", "faq-category", "Accessibilité", "Accessibility"),
    tag("institution", "partner-tier", "Partenaires institutionnels", "Public partners"),
    tag("main-partner", "partner-tier", "Partenaires principaux", "Main partners"),
    tag("media-partner", "partner-tier", "Partenaires médias", "Media partners"),
    tag("partner", "partner-tier", "Partenaires", "Partners"),
  ],
  categories: [
    { ref: "screenings", name: { fr: "Séances", en: "Screenings" }, color: "#d2ab55" },
    { ref: "young", name: { fr: "Jeune public", en: "Young audiences" }, color: "#e07a5f" },
    { ref: "events", name: { fr: "Événements", en: "Events" }, color: "#6fa8a0" },
  ],
  places: [
    {
      ref: "rivage",
      kind: "venue",
      name: "Cinéma Rivage",
      description: {
        fr: "Le cinéma de 1936 qui a donné son nom au festival, sur le quai, avec trois salles et un bar dans le foyer. Les soirées d'ouverture et de clôture s'y tiennent.",
        en: "The 1936 cinema the festival is named after, on the quay, with three screens and a foyer bar. The opening and closing nights are held here.",
      },
      at: AT.rivage,
    },
    screen("rivage-grande", "rivage", "Grande Salle", "Grande Salle", {
      fr: "420 fauteuils et un balcon.",
      en: "420 seats and a balcony.",
    }),
    screen("rivage-2", "rivage", "Salle 2", "Screen 2", {
      fr: "140 fauteuils, de plain-pied.",
      en: "140 seats, step-free.",
    }),
    screen("rivage-studio", "rivage", "Studio", "Studio", {
      fr: "60 fauteuils, des coussins devant pour les plus jeunes.",
      en: "60 seats, cushions at the front for the youngest.",
    }),
    { ref: "foyer", kind: "poi", parent: "rivage", name: { fr: "Bar du foyer", en: "Foyer bar" } },
    {
      ref: "etoile",
      kind: "venue",
      name: "L'Étoile d'Outremeuse",
      description: {
        fr: "Deux salles de quartier sur l'île d'Outremeuse, tenues par une coopérative de spectateurs depuis 1998.",
        en: "Two neighbourhood screens on the island of Outremeuse, run by a cooperative of filmgoers since 1998.",
      },
      at: AT.etoile,
    },
    screen("etoile-rouge", "etoile", "Salle Rouge", "Red Room", {
      fr: "210 fauteuils.",
      en: "210 seats.",
    }),
    screen("etoile-bleue", "etoile", "Salle Bleue", "Blue Room", {
      fr: "95 fauteuils, de plain-pied.",
      en: "95 seats, step-free.",
    }),
    {
      ref: "mirador",
      kind: "venue",
      name: "Le Mirador",
      description: {
        fr: "À cinq minutes à pied de la gare, un ancien dépôt de tram devenu cinéma, avec deux salles en gradins.",
        en: "Five minutes' walk from the railway station, a former tram depot turned cinema, with two raked screens.",
      },
      at: AT.mirador,
    },
    screen("mirador-1", "mirador", "Salle 1", "Screen 1", {
      fr: "180 fauteuils.",
      en: "180 seats.",
    }),
    screen("mirador-2", "mirador", "Salle 2", "Screen 2", {
      fr: "110 fauteuils.",
      en: "110 seats.",
    }),
    {
      ref: "terrasses",
      kind: "venue",
      name: "Ciné Terrasses",
      description: {
        fr: "Deux salles au-dessus d'une brasserie du centre, avec une terrasse sur le toit ouverte entre les séances.",
        en: "Two screens above a brasserie in the city centre, with a roof terrace open between screenings.",
      },
      at: AT.terrasses,
    },
    screen("terrasses-1", "terrasses", "Salle Haute", "Upper Screen", {
      fr: "160 fauteuils.",
      en: "160 seats.",
    }),
    screen("terrasses-2", "terrasses", "Salle Basse", "Lower Screen", {
      fr: "80 fauteuils, de plain-pied.",
      en: "80 seats, step-free.",
    }),
    {
      ref: "lanterne",
      kind: "venue",
      name: "La Lanterne",
      description: {
        fr: "La salle d'art et d'essai du quartier Saint-Léonard, seule de la ville à projeter encore en 35 mm. Elle accueille la rétrospective.",
        en: "The arthouse cinema of the Saint-Léonard district, the only one in town that still projects 35 mm. It hosts the retrospective.",
      },
      at: AT.lanterne,
    },
    screen("lanterne-salle", "lanterne", "La salle", "The auditorium", {
      fr: "130 fauteuils et un projecteur 35 mm.",
      en: "130 seats and a 35 mm projector.",
    }),
    {
      ref: "hangar",
      kind: "venue",
      name: "Hangar 9",
      description: {
        fr: "Un ancien entrepôt fluvial près du parc, où se tient le programme jeune public. Poussettes bienvenues, goûter en vente sur place.",
        en: "A former river warehouse near the park, home of the young audiences programme. Pushchairs welcome, snacks on sale.",
      },
      at: AT.hangar,
    },
    screen("hangar-salle", "hangar", "La salle", "The auditorium", {
      fr: "150 places sur gradins, rehausseurs à l'entrée.",
      en: "150 seats on raked benches, booster cushions at the door.",
    }),
    {
      ref: "centre",
      kind: "venue",
      name: { fr: "Maison du festival", en: "Festival centre" },
      description: {
        fr: "Accueil des invités et des accrédités, leçons de cinéma, ateliers et rencontres professionnelles. Ouverte tous les jours de 9 h à 19 h.",
        en: "The welcome desk for guests and badge holders, and the home of the masterclasses, workshops and industry meetings. Open every day from 9 am to 7 pm.",
      },
      at: AT.centre,
    },
    {
      ref: "hotel",
      kind: "poi",
      name: "Hôtel des Bateliers",
      description: {
        fr: "L'hôtel partenaire du festival, où logent les invités. Tarif festivalier sur présentation d'un billet.",
        en: "The festival's partner hotel, where the guests stay. Festival rate on showing a ticket.",
      },
      at: AT.hotel,
    },
    {
      ref: "box-office",
      kind: "poi",
      name: { fr: "Billetterie centrale", en: "Central box office" },
      description: {
        fr: "Le kiosque de la place : billets, pass et programmes papier, de 10 h à 20 h.",
        en: "The kiosk on the square: tickets, passes and printed programmes, from 10 am to 8 pm.",
      },
      at: AT["box-office"],
    },
    {
      ref: "tram",
      kind: "poi",
      name: { fr: "Arrêt de tram Quai du Rivage", en: "Quai du Rivage tram stop" },
      description: {
        fr: "Le tram relie le Mirador, le centre et le Rivage en douze minutes.",
        en: "The tram links the Mirador, the city centre and the Rivage in twelve minutes.",
      },
      at: AT.tram,
    },
  ],
  participants,
  activityTypes,
  activities: program.activities,
  sessions,
  partners: [
    {
      ref: "ville-des-quais",
      name: "Ville des Quais",
      tier: "institution",
      url: "https://villedesquais.example",
    },
    {
      ref: "fonds-meuse-image",
      name: "Fonds Meuse Image",
      tier: "institution",
      url: "https://meuse-image.example",
    },
    { ref: "maison-francophonie", name: "Maison de la Francophonie", tier: "institution" },
    { ref: "lumen-lab", name: "Lumen Lab", tier: "main-partner", url: "https://lumenlab.example" },
    {
      ref: "banque-du-confluent",
      name: "Banque du Confluent",
      tier: "main-partner",
      url: "https://confluent.example",
    },
    {
      ref: "quai-radio",
      name: "Quai Radio",
      tier: "media-partner",
      url: "https://quairadio.example",
    },
    {
      ref: "gazette-mosane",
      name: "La Gazette mosane",
      tier: "media-partner",
      url: "https://gazette-mosane.example",
    },
    {
      ref: "hotel-des-bateliers",
      name: "Hôtel des Bateliers",
      tier: "partner",
      url: "https://bateliers.example",
    },
    { ref: "brasserie-sable", name: "Brasserie Sable", tier: "partner" },
    { ref: "rail-ouest", name: "Rail Ouest", tier: "partner", url: "https://railouest.example" },
    { ref: "chocolaterie-perron", name: "Chocolaterie Perron", tier: "partner", status: "draft" },
  ],
  faqs: [
    {
      tag: "tickets-faq",
      question: { fr: "Combien coûte une place ?", en: "How much is a ticket?" },
      answer: {
        fr: "La plupart des séances coûtent 10 €, les programmes de courts 8 € et les films jeune public 5 €. Les soirées d'ouverture et de clôture sont à 14 €, les leçons de cinéma à 6 €.",
        en: "Most screenings are €10, the shorts programmes €8 and the young audiences' films €5. The opening and closing nights are €14 and the masterclasses €6.",
      },
    },
    {
      tag: "tickets-faq",
      question: { fr: "Existe-t-il des pass ?", en: "Are there passes?" },
      answer: {
        fr: "Oui : le carnet de cinq films, à partager ou non, et le pass festival, qui donne accès à toutes les séances sauf les deux soirées de gala. Avec un pass, on réserve quand même sa place pour chaque séance, en ligne ou à la caisse.",
        en: "Yes: a book of five films, to share or keep to yourself, and the festival pass, which gets you into every screening except the two gala nights. With a pass you still book a seat for each screening, online or at the box office.",
      },
    },
    {
      tag: "tickets-faq",
      question: {
        fr: "Peut-on acheter sa place sur place ?",
        en: "Can I buy a ticket at the door?",
      },
      answer: {
        fr: "Oui, à la caisse de chaque cinéma dès une demi-heure avant la première séance du jour, et à la billetterie centrale de 10 h à 20 h, dans la limite des places disponibles.",
        en: "Yes, at each cinema's box office from half an hour before its first screening of the day, and at the central box office from 10 am to 8 pm, while seats last.",
      },
    },
    {
      tag: "tickets-faq",
      question: {
        fr: "Une séance est annulée ou reportée : que devient mon billet ?",
        en: "A screening is cancelled or postponed: what happens to my ticket?",
      },
      answer: {
        fr: "Un billet pour une séance annulée est remboursé sans démarche de votre part, sous cinq jours. Pour une séance reportée, il reste valable à la nouvelle date ; si elle ne vous convient pas, la caisse l'échange ou le rembourse.",
        en: "A ticket for a cancelled screening is refunded within five days without you having to ask. For a postponed screening it remains valid on the new date; if that does not suit you, the box office will exchange or refund it.",
      },
    },
    {
      tag: "screenings-faq",
      question: { fr: "Les films sont-ils sous-titrés ?", en: "Are the films subtitled?" },
      answer: {
        fr: "Les films tournés dans une autre langue que le français sont sous-titrés en français. Quelques séances, signalées dans la grille, ont aussi des sous-titres anglais : *Le Verger de verre* en a une au Mirador.",
        en: "Films shot in a language other than French have French subtitles. A few screenings, marked in the schedule, also have English subtitles: *The Glass Orchard* has one at the Mirador.",
      },
    },
    {
      tag: "screenings-faq",
      question: {
        fr: "À partir de quel âge peut-on voir un film ?",
        en: "What are the age ratings?",
      },
      answer: {
        fr: "Quand un film a un âge minimum, il figure sur sa page, avec des avertissements sur son contenu s'il y a lieu. Les films jeune public indiquent l'âge à partir duquel nous les conseillons. À la caisse, une pièce d'identité peut être demandée pour les films interdits aux moins de 16 ans.",
        en: "When a film has a minimum age it is shown on the film's page, along with content advice where it applies. The young audiences' films give the age we recommend them from. The box office may ask for ID for films restricted to over-16s.",
      },
    },
    {
      tag: "screenings-faq",
      question: {
        fr: "Les séances commencent-elles à l'heure ?",
        en: "Do screenings start on time?",
      },
      answer: {
        fr: "Oui, sans publicité ni bandes-annonces. Les retardataires sont placés au fond quand le film le permet. Comptez vingt minutes de tram entre les deux cinémas les plus éloignés.",
        en: "Yes, with no adverts or trailers. Latecomers are seated at the back when the film allows it. Allow twenty minutes by tram between the two cinemas that are furthest apart.",
      },
    },
    {
      tag: "screenings-faq",
      question: {
        fr: "Comment voter pour le prix du public ?",
        en: "How do I vote for the audience award?",
      },
      answer: {
        fr: "Chaque billet d'un film de la compétition officielle est accompagné d'un bulletin à déchirer à la sortie, de 1 à 5. Le film lauréat est projeté à nouveau le dernier après-midi.",
        en: "Every ticket for a film in the official competition comes with a ballot to tear on your way out, from 1 to 5. The winning film is screened again on the last afternoon.",
      },
    },
    {
      tag: "access-faq",
      question: { fr: "Qu'est-ce qu'une séance détendue ?", en: "What is a relaxed screening?" },
      answer: {
        fr: "La lumière reste à moitié allumée, le son est baissé, et chacun peut parler, bouger, entrer et sortir. Pour les enfants, et pour tous ceux à qui une salle obscure pèse.",
        en: "The lights stay half up, the sound is turned down, and anyone may talk, move or come and go. For children, and for anyone who finds a dark room hard.",
      },
    },
    {
      tag: "access-faq",
      question: {
        fr: "Les salles sont-elles accessibles en fauteuil roulant ?",
        en: "Are the cinemas wheelchair accessible?",
      },
      answer: {
        fr: "Toutes le sont, de plain-pied ou par ascenseur, sauf le balcon de la Grande Salle. Les places réservées se choisissent à la réservation ; l'accompagnateur entre gratuitement.",
        en: "All of them are, step-free or by lift, apart from the balcony of the Grande Salle. Wheelchair spaces can be chosen when you book, and a companion comes in free.",
      },
    },
    {
      tag: "access-faq",
      question: {
        fr: "Y a-t-il des séances en audiodescription ?",
        en: "Are there audio-described screenings?",
      },
      answer: {
        fr: "Le film d'ouverture a une séance en audiodescription, avec des casques à retirer à la caisse du Rivage. D'autres titres suivront : ils seront annoncés ici.",
        en: "The opening film has one audio-described screening, with headsets to collect from the Rivage box office. More titles will follow and will be announced here.",
      },
      status: "draft",
    },
  ],
  articles: [
    {
      slug: { fr: "programme-annonce", en: "programme-announced" },
      title: { fr: "Le programme est en ligne", en: "The programme is out" },
      body: {
        fr: "Quarante longs métrages et seize courts, venus de onze pays, dans six cinémas pendant dix jours.\n\n**Le Long Dégel** de Maude Kérouel ouvre le festival et **Demain, la fanfare** de Hugo Lambrecht le referme. Entre les deux : dix films en compétition officielle, un panorama de l'année, huit documentaires et un programme entier pour le jeune public. La plupart des cinéastes viennent présenter leur film.",
        en: "Forty features and sixteen shorts from eleven countries, in six cinemas over ten days.\n\n**The Long Thaw** by Maude Kérouel opens the festival and **Tomorrow, the Brass Band** by Hugo Lambrecht closes it. In between: ten films in the official competition, a panorama of the year, eight documentaries and a whole programme for young audiences. Most of the filmmakers are coming to present their films.",
      },
      pinned: true,
      daysAgo: 30,
    },
    {
      slug: { fr: "retrospective-odile-vanneste", en: "odile-vanneste-retrospective" },
      title: { fr: "Odile Vanneste, invitée d'honneur", en: "Odile Vanneste, guest of honour" },
      body: {
        fr: "Six films, de *Les Dimanches de Seraing* (1969) aux *Terrils bleus* (2003), restaurés à partir des négatifs originaux et projetés à La Lanterne, dont deux en 35 mm.\n\nLa cinéaste donnera une leçon de cinéma à la Maison du festival et présentera elle-même *La Chambre d'écoute*.",
        en: "Six films, from *Sundays in Seraing* (1969) to *Blue Slag Heaps* (2003), restored from the original negatives and screened at La Lanterne, two of them on 35 mm.\n\nThe filmmaker will give a masterclass at the festival centre and will introduce *The Listening Room* herself.",
      },
      daysAgo: 21,
    },
    {
      slug: { fr: "le-jury", en: "the-jury" },
      title: { fr: "Cinq jurés pour dix films", en: "Five jurors for ten films" },
      body: {
        fr: "La cinéaste Hélène Vautrin préside le jury de la compétition officielle. À ses côtés : le chef opérateur Ousmane Diabaté, la monteuse Béatrice Lemoyne, le producteur Karim Zeroual et la compositrice Solveig Pirotte.\n\nIls remettront quatre prix lors de la cérémonie du palmarès, la veille de la clôture.",
        en: "The filmmaker Hélène Vautrin chairs the jury of the official competition. With her: cinematographer Ousmane Diabaté, editor Béatrice Lemoyne, producer Karim Zeroual and composer Solveig Pirotte.\n\nThey will present four prizes at the awards ceremony, the evening before the closing night.",
      },
      daysAgo: 14,
    },
    {
      slug: { fr: "jeune-public", en: "young-audiences" },
      title: {
        fr: "Le festival des enfants se tient au Hangar 9",
        en: "The children's festival is at Hangar 9",
      },
      body: {
        fr: "Cinq longs métrages, un programme de quatre courts pour les tout-petits et un atelier où l'on fabrique son film image par image. Les places sont à 5 €, et *La Saison des phalènes* a une séance détendue le deuxième matin.",
        en: "Five features, a programme of four shorts for the very young and a workshop where you make your own film frame by frame. Tickets are €5, and *Moth Season* has a relaxed screening on the second morning.",
      },
      daysAgo: 7,
    },
    {
      // Scheduled: it goes out three days from now.
      slug: { fr: "prix-du-public", en: "audience-award" },
      title: { fr: "Votez pour le prix du public", en: "Vote for the audience award" },
      body: {
        fr: "Chaque billet de la compétition officielle est accompagné d'un bulletin. Le film gagnant est projeté à nouveau le dernier après-midi, dans la Grande Salle.",
        en: "Every ticket of the official competition comes with a ballot. The winning film is screened again on the last afternoon, in the Grande Salle.",
      },
      daysAgo: -3,
    },
    {
      slug: { fr: "palmares", en: "awards" },
      title: { fr: "Le palmarès", en: "The awards" },
      body: {
        fr: "À compléter le soir de la cérémonie : Gaufre d'or, prix de la mise en scène, prix d'interprétation, prix du court métrage, prix du public.",
        en: "To be filled in on the night of the ceremony: Golden Waffle, directing prize, acting prize, short film prize, audience award.",
      },
      daysAgo: 0,
      status: "draft",
    },
  ],
  pages: [
    {
      slug: { fr: "accessibilite", en: "accessibility" },
      title: { fr: "Accessibilité", en: "Accessibility" },
      body: {
        fr: [
          "Les six cinémas du festival sont accessibles en fauteuil roulant, de plain-pied ou par ascenseur. Seul le balcon de la Grande Salle du Rivage ne l'est pas ; le parterre a six emplacements, près de l'ascenseur à côté de la caisse.",
          "Chaque salle a une boucle magnétique. Les films dans une autre langue que le français sont sous-titrés en français ; *Les Heures creuses* a une séance avec sous-titres pour sourds et malentendants, et le film d'ouverture une séance en audiodescription.",
          "Les séances détendues gardent la lumière à moitié allumée et le son bas, et chacun peut entrer et sortir. Les chiens d'assistance sont les bienvenus dans toutes les salles.",
          "Dites-nous ce dont vous avez besoin en réservant, ou demandez à la caisse : [acces@cannes-sur-meuse.example](mailto:acces@cannes-sur-meuse.example).",
        ].join("\n\n"),
        en: [
          "All six festival cinemas are wheelchair accessible, step-free or by lift. Only the balcony of the Grande Salle at the Rivage is not; the stalls have six wheelchair spaces, near the lift beside the box office.",
          "Every screen has a hearing loop. Films in a language other than French are subtitled in French; *Off-Peak Hours* has a screening with French descriptive subtitles, and the opening film has one with audio description.",
          "Relaxed screenings keep the lights half up and the sound low, and anyone may come and go. Assistance dogs are welcome in every cinema.",
          "Tell us what you need when you book, or ask at the box office: [acces@cannes-sur-meuse.example](mailto:acces@cannes-sur-meuse.example).",
        ].join("\n\n"),
      },
    },
    {
      slug: { fr: "confidentialite", en: "privacy" },
      title: { fr: "Confidentialité", en: "Privacy" },
      noindex: true,
      body: {
        fr: [
          "Quand vous achetez une place ou un pass, nous gardons votre nom, votre adresse e-mail et votre achat, pour vous envoyer vos billets et vous prévenir d'un changement de programme.",
          "Votre vote pour le prix du public est compté sans votre nom : le bulletin n'est pas lié à votre billet.",
          "Nos photographes travaillent dans les foyers et pendant les rencontres, jamais pendant un film. Dites-leur si vous préférez ne pas être photographié.",
          "Nous effaçons les données de billetterie un an après le festival. Pour consulter, corriger ou effacer les vôtres plus tôt, écrivez à [confidentialite@cannes-sur-meuse.example](mailto:confidentialite@cannes-sur-meuse.example).",
        ].join("\n\n"),
        en: [
          "When you buy a ticket or a pass we keep your name, your email address and what you bought, to send you your tickets and tell you about a change of programme.",
          "Your vote for the audience award is counted without your name: the ballot is not linked to your ticket.",
          "Our photographers work in the foyers and at the Q&As, never during a film. Tell them if you would rather not be in a picture.",
          "We delete ticket data a year after the festival. To see, correct or delete yours sooner, write to [confidentialite@cannes-sur-meuse.example](mailto:confidentialite@cannes-sur-meuse.example).",
        ].join("\n\n"),
      },
    },
    {
      slug: { fr: "mentions-legales", en: "legal-notice" },
      title: { fr: "Mentions légales", en: "Legal notice" },
      noindex: true,
      body: {
        fr: [
          "Le festival Cannes-sur-Meuse est organisé par l'association sans but lucratif Les Amis du Rivage, quai du Rivage 12, 4000 Liège, Belgique. Responsable de la publication : le conseil d'administration de l'association.",
          "Les textes du site sont ceux de l'équipe du festival. Les affiches, photographies et extraits de films appartiennent à leurs ayants droit et sont reproduits avec leur accord pour la promotion du festival.",
          "Ce festival est une démonstration : les films, les invités, les cinémas et les partenaires sont inventés, et aucun billet n'est réellement vendu.",
          "Pour toute question : [bonjour@cannes-sur-meuse.example](mailto:bonjour@cannes-sur-meuse.example).",
        ].join("\n\n"),
        en: [
          "Cannes-sur-Meuse is organised by the non-profit association Les Amis du Rivage, quai du Rivage 12, 4000 Liège, Belgium. The association's board is responsible for what is published here.",
          "The texts on this site are written by the festival team. Posters, photographs and film clips belong to their rights holders and are reproduced with their agreement to promote the festival.",
          "This festival is a demonstration: the films, guests, cinemas and partners are invented, and no ticket is really sold.",
          "For any question: [bonjour@cannes-sur-meuse.example](mailto:bonjour@cannes-sur-meuse.example).",
        ].join("\n\n"),
      },
    },
  ],
  collections: [],
  pictures: PICTURES,
  brands: BRANDS,
  // The town, on the street basemap: a point for each cinema and each other place.
  maps: [
    {
      ref: "town",
      name: { fr: "Plan des cinémas", en: "Map of the cinemas" },
      bounds: { west: 5.548, south: 50.618, east: 5.606, north: 50.66 },
      center: { latitude: 50.6405, longitude: 5.5765 },
      zoom: 13.4,
      basemap: "streets",
      features: [
        point("rivage", AT.rivage, "venue"),
        point("etoile", AT.etoile, "venue"),
        point("mirador", AT.mirador, "venue"),
        point("terrasses", AT.terrasses, "venue"),
        point("lanterne", AT.lanterne, "venue"),
        point("hangar", AT.hangar, "venue"),
        point("centre", AT.centre, "info"),
        point("hotel", AT.hotel, "pin"),
        point("box-office", AT["box-office"], "tickets"),
        point("tram", AT.tram, "transport"),
      ],
    },
  ],
});
