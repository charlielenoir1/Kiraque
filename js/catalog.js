// Services reconnus. `sure` : la marque ne vend que des abonnements, un seul
// prélèvement suffit donc à la proposer.
export const CATEGORIES = ['Vidéo', 'Musique', 'Téléphone & internet', 'Logiciels & cloud', 'Presse & lecture', 'Jeux', 'Sport & bien-être', 'Énergie & eau', 'Assurances', 'Transports', 'Banque', 'Livraison & achats', 'Crédits', 'Autre'];
// Ordre des tranches du demi-cercle et des couleurs --s1 à --s14 de style.css.
// Il écarte les teintes proches (daltonisme compris) : ajouter un thème à la fin, avec sa couleur.
export const THEME_ORDER = ['Crédits', 'Énergie & eau', 'Téléphone & internet', 'Logiciels & cloud', 'Vidéo', 'Musique', 'Assurances', 'Sport & bien-être', 'Jeux', 'Transports', 'Livraison & achats', 'Banque', 'Presse & lecture', 'Autre'];
export const SPACES = { perso: 'Perso', famille: 'Famille' };

const list = (category, entries) => entries.map(([name, re, sure = false]) => ({ name, re, sure, category }));

export const CATALOG = [
  ...list('Vidéo', [
    ['Netflix', /\bNETFLIX/, true], ['Disney+', /\bDISNEY ?(PLUS|\+)/, true], ['Canal+', /\bCANAL ?(\+|PLUS)/, true],
    ['Prime Video', /\bPRIME VIDEO/], ['YouTube Premium', /\bYOUTUBE/], ['Max', /\bHBO ?MAX/, true],
    ['Paramount+', /\bPARAMOUNT ?(\+|PLUS)/, true], ['Crunchyroll', /\bCRUNCHYROLL/, true], ['ADN', /\bANIME DIGITAL NETWORK/, true],
    ['Molotov', /\bMOLOTOV/, true], ['beIN Sports', /\bBEIN\b/, true], ['DAZN', /\bDAZN\b/, true], ['UGC Illimité', /\bUGC ILLIMITE/, true],
  ]),
  ...list('Musique', [
    ['Spotify', /\bSPOTIFY/, true], ['Deezer', /\bDEEZER/, true], ['Qobuz', /\bQOBUZ/], ['Audible', /\bAUDIBLE/, true], ['Tidal', /\bTIDAL\b/, true],
  ]),
  ...list('Téléphone & internet', [
    ['Free Mobile', /\bFREE MOBILE/, true], ['Freebox', /\bFREEBOX|\bFREE (TELECOM|HAUT DEBIT)/, true], ['Sosh', /\bSOSH\b/, true],
    ['Orange', /^ORANGE\b|\bORANGE (SA|FRANCE|MOBILE|INTERNET)\b/], ['SFR', /\bSFR\b/], ['RED by SFR', /\bRED BY SFR/, true],
    ['Bouygues Telecom', /\bBOUYGUES TEL/, true], ['Prixtel', /\bPRIXTEL/, true], ['NRJ Mobile', /\bNRJ MOBILE/, true], ['La Poste Mobile', /\bLA POSTE MOBILE/, true],
  ]),
  ...list('Logiciels & cloud', [
    ['Claude', /\bANTHROPIC|\bCLAUDE\.AI/, true], ['ChatGPT', /\bOPENAI|\bCHATGPT/, true], ['Adobe', /\bADOBE/, true], ['Microsoft', /\bMICROSOFT/],
    ['Google One', /\bGOOGLE ?\*? ?ONE\b/, true], ['Google', /\bGOOGLE/], ['Apple', /\bAPPLE\.COM|\bITUNES/], ['Dropbox', /\bDROPBOX/, true],
    ['Notion', /\bNOTION\b/, true], ['Canva', /\bCANVA\b/, true], ['GitHub', /\bGITHUB/, true], ['NordVPN', /\bNORDVPN/, true],
    ['1Password', /\b1PASSWORD/, true], ['Dashlane', /\bDASHLANE/, true], ['OVHcloud', /\bOVH/],
  ]),
  ...list('Presse & lecture', [
    ['Le Monde', /\bLE MONDE\b|\bLEMONDE/], ['Le Figaro', /\bFIGARO/], ['Mediapart', /\bMEDIAPART/, true], ["L'Équipe", /\bL.?EQUIPE\b/],
    ['Libération', /\bLIBERATION\b/], ['Cafeyn', /\bCAFEYN/, true], ['Kindle Unlimited', /\bKINDLE UNL/, true],
  ]),
  ...list('Jeux', [
    ['PlayStation', /\bPLAYSTATION/], ['Xbox', /\bXBOX/], ['Nintendo', /\bNINTENDO/], ['EA Play', /\bEA PLAY/, true],
  ]),
  ...list('Sport & bien-être', [
    ['Basic-Fit', /\bBASIC.?FIT/, true], ['Fitness Park', /\bFITNESS PARK/, true], ["L'Orange Bleue", /\bL.?ORANGE BLEUE/, true], ['Keepcool', /\bKEEP ?COOL/, true],
    ['Neoness', /\bNEONESS/, true], ['ClassPass', /\bCLASSPASS/, true], ['Strava', /\bSTRAVA/, true], ['Headspace', /\bHEADSPACE/, true], ['Gymlib', /\bGYMLIB/, true],
  ]),
  ...list('Énergie & eau', [
    ['EDF', /\bEDF\b/], ['Engie', /\bENGIE\b/], ['TotalEnergies', /\bTOTAL ?ENERGIES (ELEC|GAZ)/], ['Octopus Energy', /\bOCTOPUS ENERGY/],
    ['Ekwateur', /\bEKWATEUR/], ['Veolia', /\bVEOLIA/], ['Suez', /\bSUEZ\b/],
  ]),
  ...list('Assurances', [
    ['MAIF', /\bMAIF\b/], ['MACIF', /\bMACIF\b/], ['Matmut', /\bMATMUT/], ['MMA', /\bMMA\b/], ['AXA', /\bAXA\b/], ['Allianz', /\bALLIANZ/], ['GMF', /\bGMF\b/],
    ['Groupama', /\bGROUPAMA/], ['Direct Assurance', /\bDIRECT ASSURANCE/], ['Alan', /\bALAN (SA|ASSURANCE)/], ['Luko', /\bLUKO\b/], ['MGEN', /\bMGEN\b/], ['Harmonie Mutuelle', /\bHARMONIE MUT/],
  ]),
  ...list('Transports', [
    ['Navigo', /\bNAVIGO|\bCOMUTITRES/, true], ['TGV Max', /\bTGV ?MAX|\bMAX JEUNE/, true], ['Vélib’', /\bVELIB|\bSMOVENGO/], ['Ulys', /\bULYS\b/], ['Bip&Go', /\bBIP ?(&|AND) ?GO/],
  ]),
  ...list('Livraison & achats', [
    ['Amazon Prime', /\b(AMAZON|AMZN).{0,6}PRIME/, true], ['Uber One', /\bUBER ?\*? ?ONE\b/, true], ['Deliveroo Plus', /\bDELIVEROO PLUS/, true], ['HelloFresh', /\bHELLOFRESH/],
  ]),
  ...list('Banque', [['Cotisation bancaire', /\bCOTIS(ATION)?\b.*\b(CARTE|CB|VISA|MASTERCARD|COMPTE|OFFRE|ESPRIT|BANC)|\bFRAIS TENUE/]]),
];
