import type { EasterEggId, WeaponId } from '../game/types.ts';

export interface SpeechMatchResult {
  kind: 'easter_egg' | 'weapon' | null;
  easterEgg?: EasterEggId;
  weapon?: WeaponId;
  matchedPhrase?: string;
}

interface PatternRule<T> {
  id: T;
  patterns: RegExp[];
}

/**
 * Easter egg matching supports:
 * - Japanese Kanji, Hiragana, Katakana, Romaji
 * - Chinese Mandarin & phonetic transliterations (so even zh-CN speech mode catches Japanese shouts!)
 * - English spellings
 */
const EASTER_EGG_RULES: PatternRule<EasterEggId>[] = [
  {
    id: 'katon',
    patterns: [
      /火遁/,
      /豪火球/,
      /ごうかきゅう/,
      /ゴウカキュウ/,
      /かとん/,
      /カトン/,
      /katon/i,
      /g[ou]+kakyu+/i,
      /gou?kakyu/i,
      /火球之术/,
      /大火球/,
      /卡痛.*豪|卡痛.*球|卡顿.*火球|卡痛.*卡丘/,
      /fire\s*style.*fireball/i,
    ],
  },
  {
    id: 'kamehameha',
    patterns: [
      /龟派气功/,
      /龜派氣功/,
      /かめはめ/,
      /カメハメ/,
      /kame\s*hame/i,
      /卡美哈美/,
      /卡梅哈梅/,
    ],
  },
  {
    id: 'excalibur',
    patterns: [
      /excalibur/i,
      /エクスカリバー/,
      /えくすかりば/,
      /誓约胜利之剑/,
      /咖喱棒/,
      /埃克斯卡利巴/,
      /亚瑟王.*剑/,
    ],
  },
  {
    id: 'waaagh',
    patterns: [
      /wa+gh/i,
      /哇+格/,
      /全弹发射/,
      /火力全开/,
      /咆哮过载/,
      /乌拉+/,
      /うらー|ウラー/,
      /overdrive/i,
    ],
  },
];

const WEAPON_RULES: PatternRule<WeaponId>[] = [
  {
    id: 'ap',
    patterns: [
      /哔+|毕+|吡+|滋+/,
      /biu+|pew+|beep+|zing+/i,
      /咻+|xiu+/i,
      /xiu[\s\-~]*d[ou]+m/i,
      /穿甲弹|穿甲|破甲|激光/,
      /ピ[ーイ]+|ビ[ーイ]+|シュ[ーウ]+/,
      /railgun|sabot|armor\s*pierc/i,
    ],
  },
  {
    id: 'mg',
    patterns: [
      /(哒|达|打|嗒){2,}/,
      /(突|秃|吐){2,}/,
      /(da|ta|tu|ra){2,}/i,
      /ダダダ|タタタ|だだだ|たたた/,
      /机枪|高射机枪|扫射|防空/,
      /rat[\s-]*a[\s-]*tat|machine\s*gun|gatling/i,
    ],
  },
  {
    id: 'flame',
    patterns: [
      /喷火|烈焰|火焰喷射|烧死|火烧/,
      /呼{2,}|嘶{2,}|嘘{2,}|哗{2,}/,
      /flame|fire\s*throw|burn|f{3,}|sh{3,}/i,
      /ぼ[ーお]+|ボ[ーオ]+|火炎放射/,
    ],
  },
  {
    id: 'he',
    patterns: [
      /b[ou]{2,}m/i,
      /轰+|砰+|崩+|爆+|咚+/,
      /高爆|榴弹|开炮|放炮|炮击/,
      /ド[ーオ]*ン|ボ[ーオ]*ン|ど[ーお]*ん|ば[ーあ]*ん/,
      /bang|kaboom|blast|cannon/i,
    ],
  },
];

export function normalizeSpeechText(raw: string): string {
  return raw
    .trim()
    .replace(/[，。！？、,.!?·・\u3000]/g, ' ')
    .replace(/\s+/g, ' ');
}

/**
 * Matches recognized speech text against Easter Eggs first (higher priority),
 * then weapon voice keywords.
 */
export function matchSpeechTranscript(rawTranscript: string): SpeechMatchResult {
  const text = normalizeSpeechText(rawTranscript);
  if (!text) return { kind: null };

  for (const rule of EASTER_EGG_RULES) {
    for (const pattern of rule.patterns) {
      const m = text.match(pattern);
      if (m) {
        return {
          kind: 'easter_egg',
          easterEgg: rule.id,
          matchedPhrase: m[0],
        };
      }
    }
  }

  for (const rule of WEAPON_RULES) {
    for (const pattern of rule.patterns) {
      const m = text.match(pattern);
      if (m) {
        return {
          kind: 'weapon',
          weapon: rule.id,
          matchedPhrase: m[0],
        };
      }
    }
  }

  return { kind: null };
}
