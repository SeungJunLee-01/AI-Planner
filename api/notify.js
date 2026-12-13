// 알림 예약 주소: /api/notify
// 정해진 시간에 Upstash QStash가 /api/push 를 불러서 휴대폰으로 알림을 보내요.
import { checkPassword, deny } from './_lib.js';

const QSTASH = () => (process.env.QSTASH_URL || 'https://qstash.upstash.io').replace(/\/$/, '');

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST만 가능해요.' });
  if (!checkPassword(req)) return deny(res);
  if (!process.env.QSTASH_TOKEN) return res.status(400).json({ error: '알림 서버 설정이 없어요.' });

  const { subscription, notifications = [], cancelIds = [] } = req.body || {};
  const auth = { Authorization: `Bearer ${process.env.QSTASH_TOKEN}` };

  // 1) 예전에 예약한 알림 취소 (다시 짜기 했을 때)
  for (const id of cancelIds) {
    try {
      await fetch(`${QSTASH()}/v2/messages/${id}`, { method: 'DELETE', headers: auth });
    } catch (_) {
      /* 이미 보내졌거나 없는 알림은 무시 */
    }
  }

  // 2) 새 알림 예약
  const proto = req.headers['x-forwarded-proto'] || 'https';
  const target = `${proto}://${req.headers.host}/api/push`;
  const ids = [];
  const now = Date.now();

  for (const n of notifications) {
    if (!n.at || n.at < now + 30 * 1000) continue; // 지난 시간은 건너뛰기
    try {
      const r = await fetch(`${QSTASH()}/v2/publish/${target}`, {
        method: 'POST',
        headers: {
          ...auth,
          'Content-Type': 'application/json',
          'Upstash-Not-Before': String(Math.floor(n.at / 1000)),
          'Upstash-Retries': '1',
        },
        body: JSON.stringify({
          secret: process.env.PUSH_SECRET || '',
          subscription,
          title: n.title,
          body: n.body,
          tag: n.tag,
        }),
      });
      const data = await r.json();
      if (data.messageId) ids.push(data.messageId);
    } catch (_) {
      /* 하나 실패해도 나머지는 계속 */
    }
  }

  res.status(200).json({ ids });
}
