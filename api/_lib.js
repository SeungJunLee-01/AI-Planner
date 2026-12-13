// 서버 기능들이 같이 쓰는 도우미 함수 모음
// (파일 이름이 _ 로 시작하면 Vercel이 주소로 공개하지 않아요)

export function checkPassword(req) {
  const expected = process.env.APP_PASSWORD;
  if (!expected) return true; // 비밀번호를 안 정했으면 통과 (권장하지 않음)
  return req.headers['x-app-password'] === expected;
}

export function deny(res) {
  return res.status(401).json({ error: '비밀번호가 맞지 않아요.' });
}

// Claude API 호출
export async function callClaude({ system, messages, maxTokens = 4000 }) {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error('서버에 ANTHROPIC_API_KEY가 설정되지 않았어요.');

  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: process.env.ANTHROPIC_MODEL || 'claude-opus-5-5',
      max_tokens: maxTokens,
      system,
      messages,
    }),
  });

  const data = await r.json();
  if (!r.ok) {
    const msg = data?.error?.message || JSON.stringify(data);
    throw new Error('Claude API 오류: ' + msg);
  }
  return (data.content || [])
    .filter((b) => b.type === 'text')
    .map((b) => b.text)
    .join('');
}

// AI 답변에서 JSON 부분만 꺼내기
export function extractJson(text) {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end === -1) throw new Error('AI 답변에서 JSON을 찾지 못했어요.');
  return JSON.parse(text.slice(start, end + 1));
}
