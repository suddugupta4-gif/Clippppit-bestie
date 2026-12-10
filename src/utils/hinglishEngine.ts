import type {
  CaptionPhrase,
  LanguageMode,
  SlangRule,
  WordToken,
} from '../types/studio';

/**
 * Curated 175+ natural modern Reel-style Romanized Hinglish dictionary.
 * Prevents awkward literal scholarly transliteration (e.g. "nahin" -> "nahi", "bhai" -> "Bhai").
 */
const HINGLISH_DICTIONARY: Record<string, string> = {
  'भाई': 'bhai',
  'भाइ': 'bhai',
  'भाईजी': 'bhaiji',
  'भाईसाब': 'bhaisaab',
  'भैया': 'bhaiya',
  'समझ': 'samajh',
  'समझा': 'samjha',
  'समझे': 'samjhe',
  'समझो': 'samjho',
  'एकदम': 'ekdum',
  'मतलब': 'matlab',
  'तगड़ा': 'tagda',
  'तगडा': 'tagda',
  'बवाल': 'bawaal',
  'पकड़': 'pakad',
  'पकड़ो': 'pakdo',
  'निकल': 'nikal',
  'निकलो': 'niklo',
  'पहुँच': 'pahunch',
  'पहुंच': 'pahunch',
  'लड़का': 'ladka',
  'लड़की': 'ladki',
  'खेलना': 'khelna',
  'मारना': 'maarna',
  'बचना': 'bachna',
  'चला': 'chala',
  'बताया': 'bataya',
  'दिखा': 'dikha',
  'दिखाओ': 'dikhao',
  'आग': 'aag',
  'सीन': 'scene',
  'मस्त': 'mast',
  'बढ़िया': 'badhiya',
  'बढिया': 'badhiya',
  'फ़र्क': 'fark',
  'फर्क': 'fark',
  'सीधा': 'seedha',
  'सीधे': 'seedhe',
  'उल्टा': 'ulta',
  'आराम': 'aaram',
  'क्या': 'kya',
  'नहीं': 'nahi',
  'नही': 'nahi',
  'मैं': 'main',
  'मै': 'main',
  'हूँ': 'hoon',
  'हूं': 'hoon',
  'है': 'hai',
  'हैं': 'hain',
  'ये': 'yeh',
  'यह': 'yeh',
  'वो': 'woh',
  'वह': 'woh',
  'यार': 'yaar',
  'अबे': 'abey',
  'अरे': 'arey',
  'ओए': 'oye',
  'कैसे': 'kaise',
  'कैसा': 'kaisa',
  'कैसी': 'kaisi',
  'क्यों': 'kyun',
  'क्योंकि': 'kyunki',
  'बहुत': 'bahut',
  'बहोत': 'bahot',
  'सही': 'sahi',
  'चलो': 'chalo',
  'चल': 'chal',
  'देखो': 'dekho',
  'देख': 'dekh',
  'करो': 'karo',
  'कर': 'kar',
  'करना': 'karna',
  'करने': 'karne',
  'करते': 'karte',
  'करता': 'karta',
  'करती': 'karti',
  'किया': 'kiya',
  'रहा': 'raha',
  'रही': 'rahi',
  'रहे': 'rahe',
  'गया': 'gaya',
  'गई': 'gayi',
  'गये': 'gaye',
  'गए': 'gaye',
  'मज़ा': 'maza',
  'मजा': 'maza',
  'बंदा': 'banda',
  'बंदे': 'bande',
  'मार': 'maar',
  'मारो': 'maaro',
  'मारा': 'maara',
  'रुक': 'ruk',
  'रुको': 'ruko',
  'जाओ': 'jao',
  'आओ': 'aao',
  'आजा': 'aaja',
  'आजाओ': 'aajao',
  'आया': 'aaya',
  'आयी': 'aayi',
  'आए': 'aaye',
  'था': 'tha',
  'थी': 'thi',
  'थे': 'the',
  'थीं': 'thin',
  'हो': 'ho',
  'होगा': 'hoga',
  'होगी': 'hogi',
  'होंगे': 'honge',
  'हुआ': 'hua',
  'हुई': 'hui',
  'हुए': 'hue',
  'हम': 'hum',
  'हमारा': 'hamara',
  'तुम': 'tum',
  'तुम्हारा': 'tumhara',
  'तू': 'tu',
  'तेरा': 'tera',
  'तेरे': 'tere',
  'तेरी': 'teri',
  'मेरा': 'mera',
  'मेरे': 'mere',
  'मेरी': 'meri',
  'आप': 'aap',
  'आपका': 'aapka',
  'उनका': 'unka',
  'इसका': 'iska',
  'उसका': 'uska',
  'उसने': 'usne',
  'इसने': 'isne',
  'मैंने': 'maine',
  'तुमने': 'tumne',
  'हमने': 'humne',
  'मुझे': 'mujhe',
  'तुझे': 'tujhe',
  'उसे': 'use',
  'इसे': 'ise',
  'सब': 'sab',
  'सबको': 'sabko',
  'कुछ': 'kuch',
  'कोई': 'koi',
  'कहाँ': 'kahan',
  'कहा': 'kaha',
  'यहाँ': 'yahan',
  'वहाँ': 'wahan',
  'जहाँ': 'jahan',
  'अभी': 'abhi',
  'अब': 'ab',
  'तब': 'tab',
  'जब': 'jab',
  'कब': 'kab',
  'फिर': 'phir',
  'भी': 'bhi',
  'तो': 'toh',
  'ही': 'hi',
  'और': 'aur',
  'या': 'ya',
  'लेकिन': 'lekin',
  'मगर': 'magar',
  'पर': 'par',
  'में': 'mein',
  'से': 'se',
  'को': 'ko',
  'का': 'ka',
  'की': 'ki',
  'के': 'ke',
  'ने': 'ne',
  'तक': 'tak',
  'साथ': 'saath',
  'पास': 'paas',
  'ऊपर': 'upar',
  'नीचे': 'neeche',
  'अंदर': 'andar',
  'बाहर': 'bahar',
  'आगे': 'aage',
  'पीछे': 'peeche',
  'सामने': 'saamne',
  'इधर': 'idhar',
  'उधर': 'udhar',
  'जल्दी': 'jaldi',
  'धीरे': 'dheere',
  'ज़्यादा': 'zyada',
  'ज्यादा': 'zyada',
  'कम': 'kam',
  'ठीक': 'theek',
  'अच्छा': 'accha',
  'अच्छे': 'acche',
  'अच्छी': 'acchi',
  'बुरा': 'bura',
  'बड़ा': 'bada',
  'बड़े': 'bade',
  'छोटा': 'chhota',
  'नया': 'naya',
  'पुराना': 'purana',
  'पूरा': 'poora',
  'सारा': 'saara',
  'बिल्कुल': 'bilkul',
  'सच': 'sach',
  'सच्ची': 'sacchi',
  'झूठ': 'jhooth',
  'पता': 'pata',
  'लगता': 'lagta',
  'लग': 'lag',
  'लगा': 'laga',
  'बोल': 'bol',
  'बोलो': 'bolo',
  'बोला': 'bola',
  'सुन': 'sun',
  'सुनो': 'suno',
  'बता': 'bata',
  'बताओ': 'batao',
  'मिल': 'mil',
  'मिला': 'mila',
  'गिर': 'gir',
  'भाग': 'bhaag',
  'बच': 'bach',
  'बचा': 'bacha',
  'जीत': 'jeet',
  'जीते': 'jeete',
  'हार': 'haar',
  'खत्म': 'khatam',
  'खेल': 'khel',
  'खेलो': 'khelo',
  'दोस्त': 'dost',
  'लोग': 'log',
  'गाइज़': 'guys',
  'गाइस': 'guys',
  'गाइज': 'guys',
  'प्लीज़': 'please',
  'प्लीज': 'please',
  'थैंक': 'thank',
  'यू': 'you',
  'ओके': 'okay',
  'ब्रो': 'Bro',
  'क्लच': 'clutch',
  'हेडशॉट': 'headshot',
  'नॉक': 'knock',
  'फिनिश': 'finish',
  'स्क्वाड': 'squad',
  'ज़ोन': 'zone',
  'जोन': 'zone',
  'लूट': 'loot',
  'स्मोक': 'smoke',
  'नेड': 'nade',
  'ग्रेनेड': 'grenade',
  'पुश': 'push',
  'रश': 'rush',
  'कैम्प': 'camp',
  'लैग': 'lag',
  'पिंग': 'ping',
  'वॉच': 'watch',
  'स्ट्रीम': 'stream',
  'चैट': 'chat',
  'एक': 'ek',
  'दो': 'do',
  'तीन': 'teen',
  'चार': 'chaar',
  'पाँच': 'paanch',
  'दस': 'das',
  'सौ': 'sau',
  'बार': 'baar',
  'वक्त': 'waqt',
  'टाइम': 'time',
  'बात': 'baat',
  'काम': 'kaam',
  'नाम': 'naam',
  'दिल': 'dil',
  'दिमाग': 'dimaag',
  'हाथ': 'haath',
  'आँख': 'aankh',
  'सिर': 'sir',
  'प्यार': 'pyaar',
  'ख़तरनाक': 'khatarnak',
  'खतरनाक': 'khatarnak',
  'पागल': 'paagal',
  'कमाल': 'kamaal',
  'धमाल': 'dhamaal',
  'ज़बरदस्त': 'zabardast',
  'जबरदस्त': 'zabardast',
  'गज़ब': 'gazab',
  'गजब': 'gazab',
  'वाह': 'wah',
  'शाबाश': 'shabaash',
  'हाँ': 'haan',
  'हां': 'haan',
  'ना': 'na',
  'मत': 'mat',
  'सिर्फ': 'sirf',
  'बस': 'bas',
  'कसम': 'kasam',
  'भगवान': 'bhagwan',
};

const INDEPENDENT_VOWELS: Record<string, string> = {
  'अ': 'a',
  'आ': 'aa',
  'इ': 'i',
  'ई': 'ee',
  'उ': 'u',
  'ऊ': 'oo',
  'ऋ': 'ri',
  'ए': 'e',
  'ऐ': 'ai',
  'ओ': 'o',
  'औ': 'au',
  'ऑ': 'o',
  'ॲ': 'ae',
};

const MATRAS: Record<string, string> = {
  'ा': 'a',
  'ि': 'i',
  'ी': 'i',
  'ु': 'u',
  'ू': 'oo',
  'ृ': 'ri',
  'े': 'e',
  'ै': 'ai',
  'ो': 'o',
  'ौ': 'au',
  'ॉ': 'o',
  'ॅ': 'e',
};

const CONSONANTS: Record<string, string> = {
  'क': 'k',
  'ख': 'kh',
  'ग': 'g',
  'घ': 'gh',
  'ङ': 'ng',
  'च': 'ch',
  'छ': 'chh',
  'ज': 'j',
  'झ': 'jh',
  'ञ': 'ny',
  'ट': 't',
  'ठ': 'th',
  'ड': 'd',
  'ढ': 'dh',
  'ण': 'n',
  'त': 't',
  'थ': 'th',
  'द': 'd',
  'ध': 'dh',
  'न': 'n',
  'प': 'p',
  'फ': 'ph',
  'ब': 'b',
  'भ': 'bh',
  'म': 'm',
  'य': 'y',
  'र': 'r',
  'ल': 'l',
  'व': 'v',
  'श': 'sh',
  'ष': 'sh',
  'स': 's',
  'ह': 'h',
  'ळ': 'l',
  'क्ष': 'ksh',
  'त्र': 'tr',
  'ज्ञ': 'gy',
};

const NUKTA_CONSONANTS: Record<string, string> = {
  'क': 'q',
  'ख': 'kh',
  'ग': 'gh',
  'ज': 'z',
  'ड': 'r',
  'ढ': 'rh',
  'फ': 'f',
  'य': 'y',
};

const PRECOMPOSED_NUKTA: Record<string, string> = {
  'क़': 'q',
  'ख़': 'kh',
  'ग़': 'gh',
  'ज़': 'z',
  'ड़': 'r',
  'ढ़': 'rh',
  'फ़': 'f',
  'य़': 'y',
};

const DEVANAGARI_DIGITS: Record<string, string> = {
  '०': '0',
  '१': '1',
  '२': '2',
  '३': '3',
  '४': '4',
  '५': '5',
  '६': '6',
  '७': '7',
  '८': '8',
  '९': '9',
};

const HALANT = '्';
const NUKTA = '़';
const ANUSVARA = 'ं';
const CHANDRABINDU = 'ँ';
const VISARGA = 'ः';
const LABIAL_CONSONANTS = new Set(['प', 'फ', 'ब', 'भ', 'म']);

export function hasDevanagari(text: string): boolean {
  return /[\u0900-\u097F]/.test(text);
}

/**
 * Transliterates a single Devanagari word into natural Romanized Hinglish
 * using dictionary lookup first, then linguistic rules with Hindi final-schwa deletion.
 */
export function transliterateDevanagariWord(word: string): string {
  if (!hasDevanagari(word)) return word;

  // Separate leading/trailing punctuation so dictionary lookup works reliably
  const match = word.match(/^([^\u0900-\u097F]*?)([\u0900-\u097F]+)([^\u0900-\u097F]*)$/);
  if (!match) return word;
  const [, prefix, core, suffix] = match;

  if (HINGLISH_DICTIONARY[core]) {
    return `${prefix}${HINGLISH_DICTIONARY[core]}${suffix}`;
  }

  // Convert into structured grapheme tokens for accurate schwa handling
  interface Unit {
    kind: 'consonant' | 'vowel' | 'other';
    raw: string;
    roman: string;
    hasMatra: boolean;
    hasHalant: boolean;
    nasal: '' | 'n' | 'm';
  }

  const chars = Array.from(core);
  const units: Unit[] = [];

  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];

    if (DEVANAGARI_DIGITS[ch]) {
      units.push({
        kind: 'other',
        raw: ch,
        roman: DEVANAGARI_DIGITS[ch],
        hasMatra: false,
        hasHalant: false,
        nasal: '',
      });
      continue;
    }

    if (ch === '।' || ch === '॥') {
      units.push({
        kind: 'other',
        raw: ch,
        roman: '.',
        hasMatra: false,
        hasHalant: false,
        nasal: '',
      });
      continue;
    }

    if (INDEPENDENT_VOWELS[ch]) {
      units.push({
        kind: 'vowel',
        raw: ch,
        roman: INDEPENDENT_VOWELS[ch],
        hasMatra: false,
        hasHalant: false,
        nasal: '',
      });
      continue;
    }

    // Consonant (possibly followed by nukta)
    let consRoman: string | undefined = PRECOMPOSED_NUKTA[ch];
    if (!consRoman && CONSONANTS[ch]) {
      if (chars[i + 1] === NUKTA && NUKTA_CONSONANTS[ch]) {
        consRoman = NUKTA_CONSONANTS[ch];
        i++;
      } else {
        consRoman = CONSONANTS[ch];
      }
    }

    if (consRoman) {
      units.push({
        kind: 'consonant',
        raw: ch,
        roman: consRoman,
        hasMatra: false,
        hasHalant: false,
        nasal: '',
      });
      continue;
    }

    const prev = units[units.length - 1];
    if (ch === HALANT && prev && prev.kind === 'consonant') {
      prev.hasHalant = true;
      continue;
    }

    if (MATRAS[ch] && prev && prev.kind === 'consonant') {
      prev.roman += MATRAS[ch];
      prev.hasMatra = true;
      continue;
    }

    if ((ch === ANUSVARA || ch === CHANDRABINDU) && prev) {
      const nextChar = chars[i + 1];
      prev.nasal = nextChar && LABIAL_CONSONANTS.has(nextChar) ? 'm' : 'n';
      continue;
    }

    if (ch === VISARGA && prev) {
      prev.roman += 'h';
      continue;
    }
  }

  // Assemble with Hindi schwa deletion rules:
  // 1. Final bare consonant drops its inherent 'a' (e.g. कमल -> kamal) unless single consonant or preceded by halant cluster at word end.
  // 2. Medial bare consonant drops inherent 'a' in 3+ syllable stems when surrounded by vowel-bearing syllables (e.g. करना -> karna, चलता -> chalta).
  let out = '';
  for (let i = 0; i < units.length; i++) {
    const u = units[i];
    if (u.kind !== 'consonant') {
      out += u.roman + u.nasal;
      continue;
    }

    if (u.hasHalant || u.hasMatra) {
      out += u.roman + u.nasal;
      continue;
    }

    const isLast = i === units.length - 1;
    const prev = i > 0 ? units[i - 1] : null;
    const next = i < units.length - 1 ? units[i + 1] : null;

    let keepSchwa = true;

    if (isLast) {
      // Keep final 'a' only for single-consonant words or trailing conjuncts (e.g. प्रिय)
      const precededByConjunct = Boolean(prev && prev.hasHalant);
      keepSchwa = units.length === 1 || precededByConjunct;
    } else if (
      i > 0 &&
      prev &&
      !prev.hasHalant &&
      next &&
      next.kind === 'consonant' &&
      (next.hasMatra || (i === units.length - 2 && !next.hasMatra))
    ) {
      // Syncope in CV-C-CV patterns (e.g. करना -> kar-na, लड़का -> lad-ka)
      // and 4-consonant CVC-CVC patterns (e.g. मतलब -> mat-lab, एकदम -> ek-dam)
      if (units.length >= 3 && next.hasMatra && !prev.hasMatra && i === 1) {
        keepSchwa = false;
      } else if (
        units.length === 4 &&
        i === 1 &&
        !prev.hasMatra &&
        !next.hasMatra &&
        !units[3].hasMatra
      ) {
        keepSchwa = false;
      }
    }

    out += u.roman + (keepSchwa ? 'a' : '') + u.nasal;
  }

  return `${prefix}${out}${suffix}`;
}

/**
 * Transliterates an entire phrase or mixed Hinglish string,
 * preserving English words and punctuation verbatim.
 */
export function transliterateToHinglish(text: string): string {
  if (!hasDevanagari(text)) return text;
  return text
    .split(/(\s+)/)
    .map((segment) => {
      if (!segment.trim()) return segment;
      return transliterateDevanagariWord(segment);
    })
    .join('');
}

/** Known Whisper hallucination phrases produced during music/silence */
const HALLUCINATION_PHRASE_PATTERNS: RegExp[] = [
  /^\s*[\[(]?\s*(music|applause|laughter|silence|cheering|singing|instrumental|background music|inaudible)\s*[\])]?\s*$/i,
  /^[♪♫♬♩\s.,!?-]+$/,
  /thank(s|\s+you)\s+(so\s+much\s+)?for\s+watching/i,
  /please\s+(like|subscribe|comment|share)/i,
  /don'?t\s+forget\s+to\s+subscribe/i,
  /subscribe\s+to\s+(my|our|the)\s+channel/i,
  /subtitles\s+by/i,
  /captions\s+by/i,
  /amara\.org/i,
  /translated\s+by/i,
];

export function isHallucinationPhrase(text: string): boolean {
  const cleaned = text.trim();
  if (!cleaned) return true;
  return HALLUCINATION_PHRASE_PATTERNS.some((re) => re.test(cleaned));
}

/**
 * Filters Whisper hallucination tokens and collapses 3+ identical consecutive words
 * (a classic Whisper loop artifact over rhythmic background music).
 */
export function filterHallucinatedWords(words: WordToken[]): WordToken[] {
  const cleaned: WordToken[] = [];

  for (const w of words) {
    // Strip inline musical symbols or non-speech tags like [BLANK_AUDIO], [Music], (Music), ♪
    const stripped = w.text
      .replace(/\[BLANK_AUDIO\]|[\[(](music|applause|laughter|silence|inaudible|singing)[\])]/gi, '')
      .replace(/[♪♫♬♩]/g, '')
      .trim();

    if (!stripped) continue;
    cleaned.push({ ...w, text: stripped });
  }

  // Collapse 3+ identical consecutive words (case-insensitive)
  const deduped: WordToken[] = [];
  let repeatCount = 0;
  let lastNorm = '';

  for (const w of cleaned) {
    const norm = w.text.toLowerCase().replace(/[^a-z0-9\u0900-\u097F]/g, '');
    if (norm && norm === lastNorm) {
      repeatCount++;
      if (repeatCount >= 2) {
        // Skip 3rd+ consecutive identical token
        continue;
      }
    } else {
      lastNorm = norm;
      repeatCount = 0;
    }
    deduped.push(w);
  }

  // Also check sliding window for hallucination sentences like "Thank you for watching"
  const fullText = deduped.map((w) => w.text).join(' ');
  if (isHallucinationPhrase(fullText)) {
    return [];
  }

  return deduped;
}

export const DEFAULT_SLANG_RULES: SlangRule[] = [
  { id: 'rule-bgmi', from: 'bgmi', to: 'BGMI' },
  { id: 'rule-ff', from: 'ff', to: 'FF' },
  { id: 'rule-bye', from: 'bye', to: 'bhai' },
  { id: 'rule-bro', from: 'bro', to: 'Bro' },
  { id: 'rule-op', from: 'op', to: 'OP' },
  { id: 'rule-awm', from: 'awm', to: 'AWM' },
  { id: 'rule-mp40', from: 'mp40', to: 'MP40' },
  { id: 'rule-gg', from: 'gg', to: 'GG' },
];

const GAMING_TERM_NORMALIZATION: Record<string, string> = {
  bgmi: 'BGMI',
  ff: 'FF',
  op: 'OP',
  '1v4': '1v4',
  '1v3': '1v3',
  '1v2': '1v2',
  '1v1': '1v1',
  awm: 'AWM',
  mp40: 'MP40',
  m416: 'M416',
  akm: 'AKM',
  clutch: 'CLUTCH',
  gg: 'GG',
  mvp: 'MVP',
  hp: 'HP',
  fps: 'FPS',
};

const KNOWN_SPLIT_COMPOUND_PAIRS = new Set([
  'head|shot',
  'bhai|ya',
  'one|tap',
  'game|play',
  'face|cam',
]);

/**
 * Merges broken BPE subwords, split contractions ("don" + "'t" -> "don't"),
 * and split Hinglish/gaming compounds ("head" + "shot" -> "headshot", "bhai" + "ya" -> "bhaiya"),
 * combining their `[start, end]` spans cleanly.
 */
export function mergeBrokenSubwordsAndContractions(
  words: WordToken[],
): WordToken[] {
  if (words.length <= 1) return words.map((w) => ({ ...w }));

  const merged: WordToken[] = [];
  for (let i = 0; i < words.length; i++) {
    const cur = words[i];
    const prev = merged[merged.length - 1];

    if (prev) {
      const curTrim = cur.text.trim();
      const gap = cur.start - prev.end;
      const isContraction =
        /^['’](t|s|re|ve|ll|d|m)[.,!?]*$/i.test(curTrim) ||
        /^n['’]t[.,!?]*$/i.test(curTrim);
      const prevClean = prev.text.toLowerCase().replace(/[^a-z]/g, '');
      const curClean = curTrim.toLowerCase().replace(/[^a-z]/g, '');
      const isSplitCompound =
        gap <= 0.35 && KNOWN_SPLIT_COMPOUND_PAIRS.has(`${prevClean}|${curClean}`);

      if ((isContraction && gap <= 0.45) || isSplitCompound) {
        prev.text = `${prev.text}${curTrim}`;
        prev.end = Number(Math.max(prev.end, cur.end).toFixed(3));
        if (cur.emphasized) prev.emphasized = true;
        continue;
      }
    }

    merged.push({ ...cur });
  }

  return merged;
}

/**
 * Normalizes gaming/Hinglish terms (`bgmi -> BGMI`, `ff -> FF`, `op -> OP`,
 * `1v4 -> 1v4`, `awm -> AWM`, `mp40 -> MP40`, `clutch -> CLUTCH`) and applies
 * clean sentence-start capitalization after sentence punctuation or speech pauses.
 */
export function normalizeGamingAndHinglishWords(
  words: WordToken[],
  pauseCapitalizeGapSec = 0.5,
): WordToken[] {
  return words.map((w, idx) => {
    const raw = w.text.trim();
    if (!raw) return w;

    // Separate leading/trailing punctuation so "bgmi!" normalizes to "BGMI!"
    const m = raw.match(/^([^a-zA-Z0-9\u0900-\u097F']*)(.+?)([^a-zA-Z0-9\u0900-\u097F']*)$/);
    const lead = m ? m[1] : '';
    const core = m ? m[2] : raw;
    const trail = m ? m[3] : '';
    const lowerCore = core.toLowerCase();

    let normalizedCore = GAMING_TERM_NORMALIZATION[lowerCore] ?? core;

    // English first-person contractions
    if (/^i('m|'ve|'ll|'d)?$/i.test(normalizedCore)) {
      normalizedCore = `I${normalizedCore.slice(1).toLowerCase()}`;
    }

    // Sentence-start capitalization (first word, after . ! ?, or after >= 0.5s pause)
    const prev = idx > 0 ? words[idx - 1] : null;
    const startsSentence =
      idx === 0 ||
      Boolean(prev && /[.!?]$/.test(prev.text.trim())) ||
      Boolean(prev && w.start - prev.end >= pauseCapitalizeGapSec);

    if (
      startsSentence &&
      !GAMING_TERM_NORMALIZATION[lowerCore] &&
      /^[a-z]/.test(normalizedCore)
    ) {
      normalizedCore = normalizedCore[0].toUpperCase() + normalizedCore.slice(1);
    }

    return {
      ...w,
      text: `${lead}${normalizedCore}${trail}`,
    };
  });
}

const FILLER_WORD_RE = /^(uh+|um+|er+|erm+|ah+|hmm+|mm+)[.,!?…]*$/i;

/**
 * Quick Accuracy Polish: removes standalone verbal fillers (`uh`, `um`, `umm`, `uhh`, `er`, `hmm`).
 */
export function removeFillerWords(words: WordToken[]): WordToken[] {
  return words.filter((w) => !FILLER_WORD_RE.test(w.text.trim()));
}

/**
 * Quick Accuracy Polish: normalizes gaming/Hinglish terms and cleans sentence capitalization.
 */
export function fixWordsCapitalization(words: WordToken[]): WordToken[] {
  return normalizeGamingAndHinglishWords(
    mergeBrokenSubwordsAndContractions(words),
    0.45,
  );
}

/**
 * Quick Accuracy Polish: shifts all word timestamps by `deltaMs` (e.g. -50ms or +50ms),
 * preserving word durations and clamping safely inside `[0, maxDurationSec]`.
 */
export function nudgeAllWordsTiming(
  words: WordToken[],
  deltaMs: number,
  maxDurationSec: number,
): WordToken[] {
  if (!words.length) return [];
  const deltaSec = deltaMs / 1000;
  const safeMax = Math.max(0.2, maxDurationSec);

  return words.map((w) => {
    const dur = Math.max(0.05, w.end - w.start);
    const nextStart = Math.max(0, Math.min(safeMax - 0.05, w.start + deltaSec));
    const nextEnd = Math.max(nextStart + 0.04, Math.min(safeMax, nextStart + dur));
    return {
      ...w,
      start: Number(nextStart.toFixed(3)),
      end: Number(nextEnd.toFixed(3)),
    };
  });
}

export function applySlangRulesToText(text: string, rules: SlangRule[]): string {
  let result = text;
  for (const rule of rules) {
    const from = rule.from.trim();
    if (!from) continue;
    const escaped = from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`(^|[\\s.,!?;:'"()-])(${escaped})(?=$|[\\s.,!?;:'"()-])`, 'gi');
    result = result.replace(regex, `$1${rule.to}`);
  }
  return result;
}

export function applySlangRulesToWords(
  words: WordToken[],
  rules: SlangRule[],
): WordToken[] {
  if (!rules.length) return words;
  return words.map((w) => ({
    ...w,
    text: applySlangRulesToText(w.text, rules),
  }));
}

export function processTranscriptWords(
  rawWords: WordToken[],
  languageMode: LanguageMode,
  slangRules: SlangRule[],
  skipTransliteration = false,
): WordToken[] {
  const filtered = filterHallucinatedWords(rawWords);
  const merged = mergeBrokenSubwordsAndContractions(filtered);
  const transliterated = merged.map((w) => {
    let text = w.text;
    if (languageMode === 'hinglish' && !skipTransliteration) {
      text = transliterateToHinglish(text);
    }
    return { ...w, text };
  });
  const normalized =
    languageMode === 'hindi'
      ? transliterated
      : normalizeGamingAndHinglishWords(transliterated);
  const withSlang = normalized.map((w) => ({
    ...w,
    text: applySlangRulesToText(w.text, slangRules),
  }));
  return withSlang.filter((w) => w.text.trim().length > 0);
}

/** Auto-Hype keywords for secondary accent coloring in viral Reels */
export const HYPE_KEYWORDS = new Set([
  'CLUTCH',
  'OP',
  'INSANE',
  'HEADSHOT',
  'BHAI',
  'GOD',
  'CRAZY',
  'NOWAY',
  'WIN',
  'OMG',
  'BRO',
  'ACE',
  'GG',
  'FIRE',
  'LEGEND',
  'MAZA',
  'SAHI',
  'KHATARNAK',
  'GAZAB',
  'ZABARDAST',
  'BOOM',
  'EPIC',
  'WTF',
  'GOAT',
  'MASSIVE',
]);

export function isHypeWord(word: string, nextWord?: string): boolean {
  const norm = word.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (HYPE_KEYWORDS.has(norm)) return true;
  if (norm === 'NO' && nextWord) {
    const nextNorm = nextWord.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (nextNorm === 'WAY') return true;
  }
  return false;
}

const AUTO_EMOJI_GROUPS: Array<{ emoji: string; words: Set<string> }> = [
  {
    emoji: '🔥',
    words: new Set([
      'CLUTCH',
      'OP',
      'INSANE',
      'FIRE',
      'CRAZY',
      'KHATARNAK',
      'ZABARDAST',
      'GAZAB',
      'BAWAAL',
      'TAGDA',
      'AAG',
      'LIT',
    ]),
  },
  {
    emoji: '🎯',
    words: new Set(['HEADSHOT', 'AIM', 'SNIPE', 'ONETAP', 'LASER', 'SHOT']),
  },
  {
    emoji: '👑',
    words: new Set(['WIN', 'GOD', 'GOAT', 'KING', 'LEGEND', 'ACE', 'VICTORY', 'GG']),
  },
  {
    emoji: '😂',
    words: new Set(['LAUGH', 'HAHA', 'HAHAHA', 'LOL', 'LMAO', 'FUNNY', 'ROFL']),
  },
  {
    emoji: '💀',
    words: new Set(['DEAD', 'RIP', 'DED', 'WIPE', 'WIPED', 'KNOCKED', 'KHATAM']),
  },
  {
    emoji: '🙌',
    words: new Set(['BHAI', 'BRO', 'YAAR', 'GUYS', 'DOST', 'BHAIYA']),
  },
];

/**
 * Returns a crisp matching emoji for hype / streamer keywords when Auto-Emoji Pop is enabled.
 */
export function getAutoEmojiForWord(word: string): string | null {
  const norm = word.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!norm) return null;
  for (const group of AUTO_EMOJI_GROUPS) {
    if (group.words.has(norm)) {
      return group.emoji;
    }
  }
  return null;
}

/**
 * Smart Pause-Aware Caption Grouping:
 * Starts a fresh caption phrase whenever there is a speech pause >= 0.35s
 * OR sentence punctuation (`.`, `?`, `!`), while respecting the `wordsPerLine` max limit (1–4).
 */
export function groupWordsIntoPhrases(
  words: WordToken[],
  wordsPerLine: number,
  maxPauseGapSec = 0.35,
): CaptionPhrase[] {
  if (!words.length) return [];
  const limit = Math.max(1, Math.min(4, Math.round(wordsPerLine)));
  const phrases: CaptionPhrase[] = [];
  let bucket: WordToken[] = [];

  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const prev = bucket[bucket.length - 1];
    const hasLongGap = prev && w.start - prev.end >= maxPauseGapSec;
    const prevEndsSentence = prev && /[.!?]$/.test(prev.text.trim());

    if (
      bucket.length >= limit ||
      (bucket.length > 0 && (hasLongGap || prevEndsSentence))
    ) {
      phrases.push({
        id: `phrase-${phrases.length}-${bucket[0].id}`,
        words: bucket,
        start: bucket[0].start,
        end: bucket[bucket.length - 1].end,
      });
      bucket = [];
    }
    bucket.push(w);
  }

  if (bucket.length > 0) {
    phrases.push({
      id: `phrase-${phrases.length}-${bucket[0].id}`,
      words: bucket,
      start: bucket[0].start,
      end: bucket[bucket.length - 1].end,
    });
  }

  return phrases;
}

/** Format seconds into MM:SS.mmm (e.g., 00:02.450) */
export function formatTimecode(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const ms = Math.round((safe - Math.floor(safe)) * 1000);
  const adjustedSecs = ms === 1000 ? secs + 1 : secs;
  const adjustedMs = ms === 1000 ? 0 : ms;
  return `${String(mins).padStart(2, '0')}:${String(adjustedSecs).padStart(2, '0')}.${String(adjustedMs).padStart(3, '0')}`;
}

/** Parse MM:SS.mmm or SS.mmm back into seconds */
export function parseTimecode(input: string): number | null {
  const trimmed = input.trim();
  const mmss = trimmed.match(/^(\d{1,2}):(\d{1,2})(?:\.(\d{1,3}))?$/);
  if (mmss) {
    const mins = parseInt(mmss[1], 10);
    const secs = parseInt(mmss[2], 10);
    const msStr = (mmss[3] ?? '0').padEnd(3, '0');
    const ms = parseInt(msStr, 10);
    if (secs >= 60) return null;
    return mins * 60 + secs + ms / 1000;
  }
  const plain = Number(trimmed);
  if (Number.isFinite(plain) && plain >= 0) return plain;
  return null;
}

function formatSrtTimestamp(seconds: number): string {
  const safe = Math.max(0, seconds);
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  const ms = Math.round((safe - Math.floor(safe)) * 1000);
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(Math.min(999, ms)).padStart(3, '0')}`;
}

export const DEFAULT_SYNC_OFFSET_MS = -50;

export function formatSRT(
  words: WordToken[],
  wordsPerLine: number,
  syncOffsetMs = 0,
): string {
  const phrases = groupWordsIntoPhrases(words, wordsPerLine);
  const offsetSec = syncOffsetMs / 1000;
  return phrases
    .map((phrase, idx) => {
      const start = Math.max(0, phrase.start + offsetSec);
      const end = Math.max(start + 0.08, phrase.end + offsetSec);
      const line = phrase.words.map((w) => w.text).join(' ');
      return `${idx + 1}\n${formatSrtTimestamp(start)} --> ${formatSrtTimestamp(end)}\n${line}`;
    })
    .join('\n\n');
}

export function formatPlainTranscript(words: WordToken[]): string {
  return words.map((w) => w.text).join(' ');
}
