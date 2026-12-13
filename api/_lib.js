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

// 어떤 AI를 쓸지 고르기
// AI_PROVIDER 환경변수가 있으면 그걸 따르고,
// 없으면 GEMINI_API_KEY가 있을 때 Gemini, 아니면 Claude를 써요.
function provider() {
  const p = (process.env.AI_PROVIDER || '').toLowerCase();
  if (p === 'gemini' || p === 'claude') return p;
  return process.env.GEMINI_API_KEY ? 'gemini' : 'claude';
}

// AI 호출 (Gemini 또는 Claude)
// messages: [{ role: 'user' | 'assistant', content: '...' }]
export async function callAI({ system, messages, maxTokens = 4000, json = false }) {
  return provider() === 'gemini'
    ? callGemini({ system, messages, maxTokens, json })
    : callClaude({ system, messages, maxTokens });
}

// ---------- Gemini (무료 등급 있음) ----------
async function callGemini({ system, messages, maxTokens, json }) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error('서버에 GEMINI_API_KEY가 설정되지 않았어요.');
  const model = process.env.GEMINI_MODEL || 'gemini-flash-latest';

  const generationConfig = {
    // Gemini는 "생각하는 데" 쓰는 글자 수도 여기에 포함돼서 넉넉하게 잡아요
    maxOutputTokens: Math.max(maxTokens * 2, 8192),
  };
  if (json) generationConfig.responseMimeType = 'application/json';

  const r = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: messages.map((m) => ({
          role: m.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: m.content }],
        })),
        generationConfig,
      }),
    }
  );

  const data = await r.json();
  if (!r.ok) {
    const msg = data?.error?.message || JSON.stringify(data);
    if (r.status === 429) throw new Error('Gemini 무료 사용량을 다 썼어요. 잠시 후(또는 내일) 다시 해주세요.');
    throw new Error('Gemini API 오류: ' + msg);
  }
  const cand = data.candidates?.[0];
  const text = (cand?.content?.parts || []).map((p) => p.text || '').join('');
  if (!text) throw new Error('Gemini가 빈 답을 보냈어요. (' + (cand?.finishReason || '이유 모름') + ')');
  return text;
}

// ---------- Claude (유료 크레딧 필요) ----------
async function callClaude({ system, messages, maxTokens }) {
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
