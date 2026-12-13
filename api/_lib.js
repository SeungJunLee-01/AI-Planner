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

// Claude가 정해진 양식(도구)으로만 답하게 해서, 항상 올바른 데이터를 받아요
export async function callClaudeTool({ system, messages, tool, maxTokens = 8000 }) {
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
      tools: [tool],
      // 일부 모델은 도구 사용을 "강제"하는 옵션을 지원하지 않아서 auto로 두고,
      // 시스템 지시문으로 도구를 쓰라고 안내해요.
      tool_choice: { type: 'auto' },
    }),
  });

  const data = await r.json();
  if (!r.ok) {
    const msg = data?.error?.message || JSON.stringify(data);
    throw new Error('Claude API 오류: ' + msg);
  }
  if (data.stop_reason === 'max_tokens') {
    throw new Error('계획이 너무 길어서 중간에 잘렸어요. 일정을 조금 줄여서 다시 해주세요.');
  }
  const block = (data.content || []).find((b) => b.type === 'tool_use');
  if (block) return block.input;

  // 도구 대신 글로 답했다면, 글 속 JSON을 꺼내 봐요
  const text = (data.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
  try {
    return extractJson(text);
  } catch (_) {
    throw new Error('AI가 계획을 올바른 형식으로 주지 않았어요. 다시 시도해주세요.');
  }
}

// AI 답변 글에서 JSON 부분만 꺼내기
export function extractJson(text) {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end === -1) throw new Error('JSON 없음');
  return JSON.parse(text.slice(start, end + 1));
}
