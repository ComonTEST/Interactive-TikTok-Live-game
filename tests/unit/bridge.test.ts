import { describe, expect, it } from 'vitest';
// @ts-expect-error — JS-модуль моста без типов
import { normChat, normGift, normLike, normFollow, isAllowedAvatarUrl } from '../../bridge/normalize.mjs';
import { isValidEvent } from '../../src/net/bridge';

const user = {
  id: '7001', displayId: 'kot228', nickname: 'Котик',
  avatarThumb: { urlList: ['https://p16-sign.tiktokcdn.com/a.heic', 'https://p16-sign.tiktokcdn.com/a.webp'] },
};

describe('нормализация событий TikTok (v2)', () => {
  it('комментарий', () => {
    const e = normChat({ user, content: 'го красные' });
    expect(e).toEqual({ type: 'comment', user: { id: '7001', nick: 'Котик', avatar: 'https://p16-sign.tiktokcdn.com/a.webp' }, text: 'го красные' });
    expect(isValidEvent(e)).toBe(true);
  });

  it('комментарий в формате v1', () => {
    const e = normChat({ uniqueId: 'old', nickname: 'Old', comment: '2', profilePictureUrl: 'https://x.tiktokcdn.com/p.jpg' });
    expect(e.user.id).toBe('old');
    expect(e.text).toBe('2');
    expect(e.user.avatar).toBe('https://x.tiktokcdn.com/p.jpg');
  });

  it('лайки и подписка', () => {
    expect(normLike({ user, count: 15 })).toMatchObject({ type: 'like', count: 15 });
    expect(normLike({ user, count: 0 })).toBeNull();
    expect(normFollow({ user })).toMatchObject({ type: 'follow' });
  });

  it('серия подарков засчитывается один раз — в конце', () => {
    const seen = new Set();
    const base = { user, giftId: '5655', groupId: 'g1', gift: { type: 1, combo: true, diamondCount: 1, name: 'Rose' } };
    expect(normGift({ ...base, repeatCount: 3, repeatEnd: 0 }, seen)).toBeNull();
    expect(normGift({ ...base, repeatCount: 7, repeatEnd: 0 }, seen)).toBeNull();
    const fin = normGift({ ...base, repeatCount: 10, repeatEnd: 1 }, seen);
    expect(fin).toMatchObject({ type: 'gift', giftId: '5655', giftName: 'Rose', diamonds: 1, count: 10 });
    // дубликат того же события
    expect(normGift({ ...base, repeatCount: 10, repeatEnd: 1 }, seen)).toBeNull();
  });

  it('подарок без комбо засчитывается сразу', () => {
    const e = normGift({ user, giftId: '6369', repeatCount: 1, repeatEnd: 0, gift: { type: 2, diamondCount: 29999, name: 'Lion' } }, new Set());
    expect(e).toMatchObject({ giftName: 'Lion', diamonds: 29999, count: 1 });
  });

  it('мусор отбрасывается', () => {
    expect(normChat({})).toBeNull();
    expect(isValidEvent({ type: 'comment', user: { id: 1 }, text: 'x' })).toBe(false);
    expect(isValidEvent({ type: 'hack', user: { id: 'a' } })).toBe(false);
  });

  it('прокси аватарок — только CDN TikTok', () => {
    expect(isAllowedAvatarUrl('https://p16-sign-va.tiktokcdn.com/x.webp')).toBe(true);
    expect(isAllowedAvatarUrl('https://p77.tiktokcdn-us.com/x.jpeg')).toBe(true);
    expect(isAllowedAvatarUrl('https://evil.com/x.png')).toBe(false);
    expect(isAllowedAvatarUrl('https://tiktokcdn.com.evil.com/x.png')).toBe(false);
    expect(isAllowedAvatarUrl('file:///etc/passwd')).toBe(false);
  });
});
