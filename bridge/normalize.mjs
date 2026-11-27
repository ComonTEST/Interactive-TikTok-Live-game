// Приведение «сырых» событий tiktok-live-connector к формату игры.
// Работает с полями v2 (protobuf v3: content, user.displayId, avatarThumb.urlList)
// и, на всякий случай, со старыми v1 (comment, uniqueId, profilePictureUrl).

function pickAvatar(u) {
  const lists = [u?.avatarThumb?.urlList, u?.avatarMedium?.urlList, u?.profilePicture?.url, u?.profilePicture?.urls];
  for (const l of lists) {
    if (Array.isArray(l) && l.length) {
      const good = l.find((x) => typeof x === 'string' && !/\.heic/i.test(x)) || l[0];
      if (typeof good === 'string') return good;
    }
  }
  if (typeof u?.profilePictureUrl === 'string') return u.profilePictureUrl;
  return undefined;
}

export function normUser(data) {
  const u = data?.user ?? data ?? {};
  const unique = u.uniqueId ?? u.displayId ?? data?.uniqueId;
  const id = String(u.userId ?? u.id ?? unique ?? data?.userId ?? '');
  if (!id) return null;
  const nick = String(u.nickname || unique || data?.nickname || 'зритель').slice(0, 40);
  return { id, nick, avatar: pickAvatar(u) ?? pickAvatar(data) };
}

export function normChat(data) {
  const user = normUser(data);
  const text = data?.content ?? data?.comment;
  if (!user || typeof text !== 'string') return null;
  return { type: 'comment', user, text: text.slice(0, 200) };
}

export function normLike(data) {
  const user = normUser(data);
  const count = Number(data?.count ?? data?.likeCount ?? 0);
  if (!user || !(count > 0)) return null;
  return { type: 'like', user, count: Math.min(count, 10000) };
}

export function normFollow(data) {
  const user = normUser(data);
  return user ? { type: 'follow', user } : null;
}

/**
 * Подарки-«серии» (роза ×10) приходят много раз по ходу комбо.
 * Засчитываем только завершённую серию (repeatEnd) или подарок без комбо.
 */
export function normGift(data, seen) {
  const user = normUser(data);
  if (!user) return null;
  const g = data?.gift ?? data?.giftDetails ?? data?.extendedGiftInfo ?? {};
  const giftType = Number(g.type ?? data?.giftType ?? 0);
  const combo = Boolean(g.combo) || giftType === 1;
  const repeatEnd = Boolean(Number(data?.repeatEnd ?? 0));
  if (combo && !repeatEnd) return null;
  const count = Math.max(1, Number(data?.repeatCount ?? data?.comboCount ?? 1) || 1);
  const giftId = String(data?.giftId ?? g.id ?? '');
  const key = `${user.id}:${data?.groupId ?? ''}:${giftId}:${count}:${data?.logId ?? data?.common?.msgId ?? ''}`;
  if (seen) {
    if (seen.has(key)) return null;
    seen.add(key);
    if (seen.size > 2000) seen.delete(seen.values().next().value);
  }
  const diamonds = Number(g.diamondCount ?? g.diamond_count ?? data?.diamondCount ?? 0) || 0;
  const giftName = String(g.name ?? g.giftName ?? data?.giftName ?? '');
  return { type: 'gift', user, giftId, giftName, diamonds, count };
}

const ALLOWED_AVATAR_HOSTS = [/\.tiktokcdn\.com$/i, /\.tiktokcdn-us\.com$/i, /\.tiktokcdn-eu\.com$/i, /\.ibyteimg\.com$/i, /\.byteimg\.com$/i, /\.muscdn\.com$/i];

/** Прокси аватарок открыт только для CDN TikTok — чтобы не быть открытым прокси. */
export function isAllowedAvatarUrl(raw) {
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
    return ALLOWED_AVATAR_HOSTS.some((re) => re.test(u.hostname));
  } catch {
    return false;
  }
}
