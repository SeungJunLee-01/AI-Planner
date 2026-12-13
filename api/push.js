// QStash가 예약 시간에 부르는 주소: /api/push
// 받은 내용을 휴대폰으로 푸시 알림 보내요.
import webpush from 'web-push';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).end();

  const { secret, subscription, title, body, tag } = req.body || {};
  if (!process.env.PUSH_SECRET || secret !== process.env.PUSH_SECRET) {
    return res.status(401).json({ error: 'unauthorized' });
  }

  webpush.setVapidDetails(
    process.env.VAPID_SUBJECT || 'mailto:you@example.com',
    process.env.VAPID_PUBLIC_KEY,
    process.env.VAPID_PRIVATE_KEY
  );

  try {
    await webpush.sendNotification(subscription, JSON.stringify({ title, body, tag }));
    res.status(200).json({ ok: true });
  } catch (e) {
    // 410/404 = 구독이 만료됨. 재시도해도 소용없으니 성공으로 처리
    if (e.statusCode === 410 || e.statusCode === 404) return res.status(200).json({ expired: true });
    res.status(500).json({ error: e.message });
  }
}
