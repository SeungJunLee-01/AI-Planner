// AI 기능 하나로 모은 서버 주소: /api/ai
// mode: "plan"(계획 짜기) | "replan"(다시 짜기) | "analyze"(기록 분석) | "coach"(코치 대화)
import { checkPassword, deny, callClaude, callClaudeTool } from './_lib.js';

const PLAN_RULES = `
당신은 사용자가 "실제로 지킬 수 있는" 하루 계획을 짜주는 플래너입니다.
반드시 지킬 규칙:
1. 기상 시간부터 계획을 시작하고, 기본 루틴(샤워, 식사 등)을 알맞은 시간에 넣는다.
2. 일정 사이에는 기본 {BUFFER}분씩 빈 시간을 둔다. 이 빈 시간은 따로 항목으로 만들지 말고 그냥 비워둔다. 하루를 꽉 채우지 않는다.
3. "꼭 해야 함(must)" 일정과 중요도(1~5, 5가 가장 중요)가 높은 일정을 먼저 배치하고, must 일정은 예상 시간보다 20~30% 넉넉하게 잡는다.
4. 시작 시간이 정해진 일정은 그 시간을 지킨다. 그 앞에 준비 시간(kind "prep")과 이동 시간(kind "travel")을 따로 항목으로 넣는다.
5. 마감 있는 일은 마감이 가까울수록 먼저 넣고, 큰 일은 오늘 할 수 있는 작은 단계로 쪼갠다. (예: "토익 공부" -> "토익 단어 20개 외우기")
6. 과거 기록에서 예상보다 실제로 오래 걸린 일은 시간을 늘려 잡는다.
7. 회고에 적힌 "못 지킨 이유"를 참고해서 같은 실패가 반복되지 않게 짠다.
8. 최근 달성률(completionRate)이 낮으면(60% 미만) 할 일 양을 줄이고 보상(하고 싶은 일)을 늘린다. 높으면(85% 이상) 조금씩 늘린다.
9. 하기 싫을 만한 일 바로 뒤에 보상(kind "reward", 하고 싶은 일)을 배치한다.
10. 하루 끝 무렵(취침 전)에 "오늘 평가하기" 항목(kind "review", 10분)을 반드시 넣는다.
11. 모든 시간은 24시간제 "HH:MM" 형식, 항목은 시간 순서대로, 겹치지 않게.
`;

// AI가 계획을 "정해진 양식"으로만 돌려주게 하는 도구 정의
// (글로 JSON을 쓰게 하면 가끔 따옴표 하나 때문에 깨져서, 양식을 강제해요)
const PLAN_TOOL = {
  name: 'submit_plan',
  description: '완성한 하루 계획을 제출한다.',
  input_schema: {
    type: 'object',
    properties: {
      items: {
        type: 'array',
        description: '시간 순서대로 정렬된 계획 항목',
        items: {
          type: 'object',
          properties: {
            start: { type: 'string', description: '24시간제 HH:MM' },
            end: { type: 'string', description: '24시간제 HH:MM' },
            title: { type: 'string' },
            kind: {
              type: 'string',
              enum: ['routine', 'event', 'task', 'reward', 'prep', 'travel', 'review'],
            },
            importance: { type: 'integer', description: '1~5' },
            must: { type: 'boolean' },
            note: { type: 'string', description: '짧은 팁 (선택)' },
          },
          required: ['start', 'end', 'title', 'kind'],
        },
      },
      comment: { type: 'string', description: '이 계획의 핵심을 2~3문장으로 (난이도를 조절했다면 이유 포함)' },
    },
    required: ['items', 'comment'],
  },
};

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST만 가능해요.' });
  if (!checkPassword(req)) return deny(res);

  const { mode, context = {}, messages = [] } = req.body || {};

  try {
    if (mode === 'plan' || mode === 'replan') {
      const buffer = context.bufferMin ?? 10;
      const system = PLAN_RULES.replace('{BUFFER}', buffer) + '\n완성한 계획은 반드시 submit_plan 도구를 호출해서 제출하세요. 도구 밖에 따로 글을 쓰지 마세요.';
      let userText;
      if (mode === 'plan') {
        userText = `아래 정보로 ${context.date} 하루 계획을 짜주세요.\n\n${JSON.stringify(context, null, 2)}`;
      } else {
        userText =
          `지금 시각은 ${context.now}입니다. 하루 중간에 계획을 다시 짜야 해요.\n` +
          `다시 짜는 이유와 요구사항: "${context.reason}"\n` +
          `이 요구사항을 최우선으로 따르고, 지금 시각 이후의 남은 일정만 다시 짜주세요. ` +
          `이미 끝난 항목은 넣지 마세요. 평가 항목(review)은 유지하세요.\n\n` +
          JSON.stringify(context, null, 2);
      }
      // 형식이 어긋나면 한 번 더 시도해요
      let plan;
      try {
        plan = await callClaudeTool({ system, messages: [{ role: 'user', content: userText }], tool: PLAN_TOOL, maxTokens: 8000 });
      } catch (e) {
        if (e.message.startsWith('Claude API 오류')) throw e;
        plan = await callClaudeTool({ system, messages: [{ role: 'user', content: userText }], tool: PLAN_TOOL, maxTokens: 8000 });
      }
      if (!Array.isArray(plan.items)) throw new Error('AI가 계획 항목을 주지 않았어요. 다시 시도해주세요.');
      return res.status(200).json(plan);
    }

    if (mode === 'analyze') {
      const system =
        '당신은 친절하지만 솔직한 생활 습관 코치입니다. 사용자의 계획 실행 기록을 보고, ' +
        '점수 흐름, 자주 시간이 초과되는 일, 반복되는 실패 이유를 짚은 뒤 ' +
        '내일부터 바로 해볼 수 있는 개선 방법 3가지를 알려주세요. 한국어로, 짧고 구체적으로.';
      const text = await callClaude({
        system,
        messages: [{ role: 'user', content: JSON.stringify(context, null, 2) }],
        maxTokens: 1500,
      });
      return res.status(200).json({ text });
    }

    if (mode === 'coach') {
      const system =
        '당신은 사용자의 하루 계획을 함께 관리하는 코치입니다. 사용자의 기록을 근거로 평가하고, ' +
        '게으름을 탓하기보다 실행 가능한 작은 개선을 제안하세요. 한국어로 짧게 답하세요.\n\n' +
        '[사용자 기록]\n' + JSON.stringify(context, null, 2);
      const clean = messages
        .filter((m) => (m.role === 'user' || m.role === 'assistant') && m.content)
        .slice(-20);
      const text = await callClaude({ system, messages: clean, maxTokens: 1500 });
      return res.status(200).json({ text });
    }

    return res.status(400).json({ error: '알 수 없는 mode예요.' });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
}
