// 앱이 시작할 때 알림 기능을 쓸 수 있는지 알려주는 주소: /api/config
export default function handler(req, res) {
  const pushEnabled = Boolean(
    process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY && process.env.QSTASH_TOKEN
  );
  res.status(200).json({
    pushEnabled,
    vapidPublicKey: process.env.VAPID_PUBLIC_KEY || null,
  });
}
