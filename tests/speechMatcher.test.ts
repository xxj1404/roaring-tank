import { describe, expect, it } from 'vitest';
import { matchSpeechTranscript } from '../src/audio/speechMatcher.ts';

describe('Multilingual Speech & Easter Egg Matcher', () => {
  it('recognizes Katon: Great Fireball Jutsu in Japanese, Romaji, Chinese, and homophones', () => {
    const phrases = [
      '火遁・豪火球の術',
      'かとん ごうかきゅうのじゅつ',
      'カトン ゴウカキュウノジュツ',
      'Katon Gokakyu no Jutsu',
      '火遁豪火球之术',
      '豪火球！',
      '卡痛豪火球',
    ];
    for (const p of phrases) {
      const m = matchSpeechTranscript(p);
      expect(m.kind, `Failed to match "${p}"`).toBe('easter_egg');
      expect(m.easterEgg, `Wrong easter egg for "${p}"`).toBe('katon');
    }
  });

  it('recognizes Kamehameha, Excalibur, and WAAAGH Easter Eggs', () => {
    expect(matchSpeechTranscript('かめはめ波')).toMatchObject({
      kind: 'easter_egg',
      easterEgg: 'kamehameha',
    });
    expect(matchSpeechTranscript('龟派气功！')).toMatchObject({
      kind: 'easter_egg',
      easterEgg: 'kamehameha',
    });
    expect(matchSpeechTranscript('エクスカリバー')).toMatchObject({
      kind: 'easter_egg',
      easterEgg: 'excalibur',
    });
    expect(matchSpeechTranscript('Excalibur!')).toMatchObject({
      kind: 'easter_egg',
      easterEgg: 'excalibur',
    });
    expect(matchSpeechTranscript('誓约胜利之剑')).toMatchObject({
      kind: 'easter_egg',
      easterEgg: 'excalibur',
    });
    expect(matchSpeechTranscript('WAAAGH!')).toMatchObject({
      kind: 'easter_egg',
      easterEgg: 'waaagh',
    });
    expect(matchSpeechTranscript('全弹发射')).toMatchObject({
      kind: 'easter_egg',
      easterEgg: 'waaagh',
    });
  });

  it('recognizes vocal weapon keywords in Chinese, English, and Japanese', () => {
    expect(matchSpeechTranscript('哒哒哒哒哒')).toMatchObject({ kind: 'weapon', weapon: 'mg' });
    expect(matchSpeechTranscript('ダダダダ')).toMatchObject({ kind: 'weapon', weapon: 'mg' });
    expect(matchSpeechTranscript('喷火烧死他们')).toMatchObject({ kind: 'weapon', weapon: 'flame' });
    expect(matchSpeechTranscript('BOOM!')).toMatchObject({ kind: 'weapon', weapon: 'he' });
    expect(matchSpeechTranscript('轰！')).toMatchObject({ kind: 'weapon', weapon: 'he' });
    expect(matchSpeechTranscript('哔——')).toMatchObject({ kind: 'weapon', weapon: 'ap' });
    expect(matchSpeechTranscript('Biu!')).toMatchObject({ kind: 'weapon', weapon: 'ap' });
    expect(matchSpeechTranscript('Xiu-Doom')).toMatchObject({ kind: 'weapon', weapon: 'ap' });
    expect(matchSpeechTranscript('咻咚')).toMatchObject({ kind: 'weapon', weapon: 'ap' });
    expect(matchSpeechTranscript('穿甲弹')).toMatchObject({ kind: 'weapon', weapon: 'ap' });
  });

  it('ignores unrelated chatter cleanly', () => {
    expect(matchSpeechTranscript('今天天气真不错')).toEqual({ kind: null });
    expect(matchSpeechTranscript('')).toEqual({ kind: null });
  });
});
