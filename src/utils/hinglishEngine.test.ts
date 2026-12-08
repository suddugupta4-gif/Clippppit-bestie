import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applySlangRulesToText,
  DEFAULT_SLANG_RULES,
  filterHallucinatedWords,
  fixWordsCapitalization,
  formatSRT,
  formatTimecode,
  getAutoEmojiForWord,
  groupWordsIntoPhrases,
  isHypeWord,
  mergeBrokenSubwordsAndContractions,
  normalizeGamingAndHinglishWords,
  nudgeAllWordsTiming,
  parseTimecode,
  processTranscriptWords,
  removeFillerWords,
  transliterateDevanagariWord,
  transliterateToHinglish,
} from './hinglishEngine';

test('transliterates curated Hinglish dictionary words naturally without trailing schwa', () => {
  assert.equal(transliterateDevanagariWord('भाई'), 'bhai');
  assert.equal(transliterateDevanagariWord('क्या'), 'kya');
  assert.equal(transliterateDevanagariWord('नहीं'), 'nahi');
  assert.equal(transliterateDevanagariWord('देखो!'), 'dekho!');
  assert.equal(transliterateDevanagariWord('बंदा'), 'banda');
  assert.equal(transliterateDevanagariWord('समझ'), 'samajh');
  assert.equal(transliterateDevanagariWord('एकदम'), 'ekdum');
  assert.equal(transliterateDevanagariWord('मतलब'), 'matlab');
  assert.equal(transliterateToHinglish('भाई लोग अरे यार करना'), 'bhai log arey yaar karna');
});

test('applies Hindi final-schwa deletion and nukta consonants algorithmically', () => {
  assert.equal(transliterateDevanagariWord('कमल'), 'kamal');
  assert.equal(transliterateDevanagariWord('ज़ोर'), 'zor');
  assert.equal(transliterateDevanagariWord('फ़ोन'), 'fon');
});

test('preserves English words untouched during Hinglish transliteration', () => {
  const mixed = transliterateToHinglish('भाई yeh clutch बहुत insane था!');
  assert.equal(mixed, 'bhai yeh clutch bahut insane tha!');
});

test('strips Whisper music/subscribe hallucinations and collapses 3+ repeated words', () => {
  const raw = [
    { id: '1', text: '[Music]', start: 0, end: 0.4 },
    { id: '2', text: '♪', start: 0.4, end: 0.6 },
    { id: '3', text: 'bhai', start: 0.7, end: 1.0 },
    { id: '4', text: 'op', start: 1.0, end: 1.2 },
    { id: '5', text: 'op', start: 1.2, end: 1.4 },
    { id: '6', text: 'op', start: 1.4, end: 1.6 },
    { id: '7', text: 'op', start: 1.6, end: 1.8 },
    { id: '8', text: 'clutch', start: 1.8, end: 2.2 },
  ];
  const filtered = filterHallucinatedWords(raw);
  assert.deepEqual(
    filtered.map((w) => w.text),
    ['bhai', 'op', 'op', 'clutch'],
  );
});

test('applies custom slang auto-replace rules case-insensitively on word boundaries', () => {
  const replaced = applySlangRulesToText(
    'bye bgmi me op clutch bro!',
    DEFAULT_SLANG_RULES,
  );
  assert.equal(replaced, 'bhai BGMI me OP clutch Bro!');
});

test('processTranscriptWords respects language modes (hinglish vs hindi)', () => {
  const raw = [{ id: '1', text: 'भाई', start: 0.1, end: 0.5 }];
  const hinglish = processTranscriptWords(raw, 'hinglish', []);
  const hindi = processTranscriptWords(raw, 'hindi', []);
  assert.equal(hinglish[0].text, 'Bhai');
  assert.equal(hindi[0].text, 'भाई');
});

test('detects hype words and maps Auto-Emoji Pop keywords cleanly', () => {
  assert.equal(isHypeWord('CLUTCH'), true);
  assert.equal(isHypeWord('Bhai!'), true);
  assert.equal(isHypeWord('no', 'way!'), true);
  assert.equal(isHypeWord('table'), false);

  assert.equal(getAutoEmojiForWord('CLUTCH!'), '🔥');
  assert.equal(getAutoEmojiForWord('headshot'), '🎯');
  assert.equal(getAutoEmojiForWord('GOD'), '👑');
  assert.equal(getAutoEmojiForWord('haha'), '😂');
  assert.equal(getAutoEmojiForWord('RIP'), '💀');
  assert.equal(getAutoEmojiForWord('bhai'), '🙌');
  assert.equal(getAutoEmojiForWord('table'), null);
});

test('groups words into phrases and exports valid SRT timestamps', () => {
  const words = [
    { id: '1', text: 'bhai', start: 0.5, end: 0.9 },
    { id: '2', text: 'dekho', start: 0.95, end: 1.3 },
    { id: '3', text: 'clutch', start: 1.35, end: 1.9 },
  ];
  const phrases = groupWordsIntoPhrases(words, 2);
  assert.equal(phrases.length, 2);
  const srt = formatSRT(words, 2, 0);
  assert.match(srt, /00:00:00,500 --> 00:00:01,300/);
  assert.match(srt, /bhai dekho/);
});

test('formats and parses millisecond timecodes accurately', () => {
  assert.equal(formatTimecode(2.45), '00:02.450');
  assert.equal(parseTimecode('00:02.450'), 2.45);
  assert.equal(parseTimecode('01:12.05'), 72.05);
  assert.equal(parseTimecode('invalid'), null);
});

test('mergeBrokenSubwordsAndContractions merges contractions and split gaming/Hinglish compounds cleanly', () => {
  const raw = [
    { id: '1', text: 'don', start: 0.1, end: 0.3 },
    { id: '2', text: "'t", start: 0.31, end: 0.48 },
    { id: '3', text: 'miss', start: 0.55, end: 0.85 },
    { id: '4', text: 'head', start: 0.9, end: 1.1 },
    { id: '5', text: 'shot', start: 1.12, end: 1.4 },
    { id: '6', text: 'bhai', start: 1.5, end: 1.7 },
    { id: '7', text: 'ya', start: 1.72, end: 1.95 },
  ];
  const merged = mergeBrokenSubwordsAndContractions(raw);
  assert.deepEqual(
    merged.map((w) => w.text),
    ["don't", 'miss', 'headshot', 'bhaiya'],
  );
  assert.equal(merged[0].start, 0.1);
  assert.equal(merged[0].end, 0.48);
  assert.equal(merged[2].start, 0.9);
  assert.equal(merged[2].end, 1.4);
});

test('normalizeGamingAndHinglishWords normalizes BGMI/FF/OP/1v4/AWM/MP40/CLUTCH and sentence starts', () => {
  const raw = [
    { id: '1', text: 'bhai', start: 0.1, end: 0.4 },
    { id: '2', text: 'bgmi', start: 0.45, end: 0.8 },
    { id: '3', text: '1v4', start: 0.85, end: 1.1 },
    { id: '4', text: 'awm', start: 1.15, end: 1.4 },
    { id: '5', text: 'mp40', start: 1.45, end: 1.7 },
    { id: '6', text: 'ff', start: 1.75, end: 1.95 },
    { id: '7', text: 'clutch!', start: 2.0, end: 2.4 },
    { id: '8', text: 'dekho', start: 2.45, end: 2.8 },
    { id: '9', text: 'op', start: 2.85, end: 3.1 },
  ];
  const out = normalizeGamingAndHinglishWords(raw);
  assert.deepEqual(
    out.map((w) => w.text),
    ['Bhai', 'BGMI', '1v4', 'AWM', 'MP40', 'FF', 'CLUTCH!', 'Dekho', 'OP'],
  );
});

test('groupWordsIntoPhrases starts a fresh phrase on >= 0.35s pause or sentence punctuation', () => {
  const words = [
    { id: '1', text: 'Bhai', start: 0.1, end: 0.4 },
    { id: '2', text: 'dekho!', start: 0.45, end: 0.8 },
    { id: '3', text: 'Yeh', start: 0.85, end: 1.1 },
    { id: '4', text: 'clutch', start: 1.5, end: 1.9 }, // 0.40s pause >= 0.35s
    { id: '5', text: 'op', start: 1.95, end: 2.3 },
  ];
  const phrases = groupWordsIntoPhrases(words, 4);
  assert.equal(phrases.length, 3);
  assert.deepEqual(
    phrases.map((p) => p.words.map((w) => w.text)),
    [['Bhai', 'dekho!'], ['Yeh'], ['clutch', 'op']],
  );
});

test('Quick Accuracy Polish utilities remove fillers, fix capitalization, and nudge all timings cleanly', () => {
  const messy = [
    { id: '1', text: 'uh', start: 0.05, end: 0.2 },
    { id: '2', text: 'bhai', start: 0.3, end: 0.6 },
    { id: '3', text: 'umm,', start: 0.65, end: 0.8 },
    { id: '4', text: 'bgmi', start: 0.85, end: 1.2 },
    { id: '5', text: 'clutch', start: 1.25, end: 1.6 },
  ];
  const noFillers = removeFillerWords(messy);
  assert.deepEqual(
    noFillers.map((w) => w.text),
    ['bhai', 'bgmi', 'clutch'],
  );

  const polished = fixWordsCapitalization(noFillers);
  assert.deepEqual(
    polished.map((w) => w.text),
    ['Bhai', 'BGMI', 'CLUTCH'],
  );

  const nudgedMinus = nudgeAllWordsTiming(polished, -50, 10);
  assert.equal(nudgedMinus[0].start, 0.25);
  assert.equal(nudgedMinus[0].end, 0.55);

  const nudgedPlus = nudgeAllWordsTiming(polished, 50, 10);
  assert.equal(nudgedPlus[0].start, 0.35);
  assert.equal(nudgedPlus[0].end, 0.65);
});

