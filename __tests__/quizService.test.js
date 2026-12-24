import AsyncStorage from '@react-native-async-storage/async-storage';
import axios from 'axios';
import {
  balanceCorrectAnswerIndices,
  fetchOpenTdbQuestions,
  formatLockCountdown,
  getQuizLockState,
  markQuestionsAsSeen,
  QUIZ_AD_INTERVAL,
  QUIZ_LOCK_DURATION_MS,
  QUIZ_MAX_QUESTIONS_BEFORE_LOCK,
  recordQuizQuestionAttempt,
  shouldTriggerQuizAd,
} from '../src/services/quizService';

const mockStore = {};
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(async (k) => (Object.prototype.hasOwnProperty.call(mockStore, k) ? mockStore[k] : null)),
  setItem: jest.fn(async (k, v) => { mockStore[k] = String(v); }),
  removeItem: jest.fn(async (k) => { delete mockStore[k]; }),
  clear: jest.fn(async () => {
    Object.keys(mockStore).forEach((k) => delete mockStore[k]);
  }),
}));

jest.mock('axios', () => ({
  get: jest.fn(),
}));

const makeOpenTdbPayload = (startId, count) => ({
  data: {
    response_code: 0,
    results: Array.from({ length: count }, (_, idx) => {
      const n = startId + idx;
      return {
        category: 'Science & Nature',
        difficulty: 'medium',
        question: `Sample Question #${n}?`,
        correct_answer: `RightAnswer_${n}`,
        incorrect_answers: [`WrongA_${n}`, `WrongB_${n}`, `WrongC_${n}`],
      };
    }),
  },
});

describe('quizService answer distribution and non-repeating questions', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    await AsyncStorage.clear();
  });

  test('balanceCorrectAnswerIndices prevents D bias and consecutive D answers even when all inputs start at D', () => {
    const allAtD = Array.from({ length: 20 }, (_, i) => ({
      id: `q_${i}`,
      question: `Question ${i}?`,
      options: [`Wrong1_${i}`, `Wrong2_${i}`, `Wrong3_${i}`, `Correct_${i}`],
      correctIndex: 3, // all start on D
    }));

    const balanced = balanceCorrectAnswerIndices(allAtD);
    const counts = [0, 0, 0, 0];
    let consecutiveD = false;

    balanced.forEach((q, idx) => {
      expect(q.options[q.correctIndex]).toBe(`Correct_${idx}`);
      counts[q.correctIndex] += 1;
      if (idx > 0 && q.correctIndex === 3 && balanced[idx - 1].correctIndex === 3) {
        consecutiveD = true;
      }
    });

    // Option D (index 3) is strictly balanced (at most 5 out of 20) and never back-to-back
    expect(counts[3]).toBeLessThanOrEqual(5);
    expect(counts[0] + counts[1] + counts[2]).toBeGreaterThanOrEqual(15);
    expect(consecutiveD).toBe(false);
  });

  test('fetchOpenTdbQuestions serves fresh unseen questions across successive opens even when API repeats or rate-limits', async () => {
    // First open fetches 40 questions from OpenTDB -> picks 20, stores 20 surplus unseen in pool
    axios.get.mockResolvedValueOnce(makeOpenTdbPayload(1, 40));

    const firstOpen = await fetchOpenTdbQuestions('genetics', 20);
    expect(firstOpen).toHaveLength(20);
    await markQuestionsAsSeen(firstOpen);

    // Second open (e.g. OpenTDB returns rate-limit / null) must pull the remaining 20 unseen questions with zero overlap
    axios.get.mockRejectedValueOnce(new Error('HTTP 429 Rate Limit'));

    const secondOpen = await fetchOpenTdbQuestions('genetics', 20);
    expect(secondOpen).toHaveLength(20);

    const firstSet = new Set(firstOpen.map((q) => q.question));
    const overlap = secondOpen.filter((q) => firstSet.has(q.question));
    expect(overlap).toHaveLength(0);

    // Option D count on both sessions must stay balanced (<= 5 of 20)
    const dCount1 = firstOpen.filter((q) => q.correctIndex === 3).length;
    const dCount2 = secondOpen.filter((q) => q.correctIndex === 3).length;
    expect(dCount1).toBeLessThanOrEqual(5);
    expect(dCount2).toBeLessThanOrEqual(5);
  });

  test('shouldTriggerQuizAd triggers rewarded ad strictly every 2 quiz attempts without repeating', () => {
    expect(QUIZ_AD_INTERVAL).toBe(2);
    expect(shouldTriggerQuizAd(0, 0)).toBe(false);
    expect(shouldTriggerQuizAd(1, 0)).toBe(false);
    expect(shouldTriggerQuizAd(2, 0)).toBe(true);
    expect(shouldTriggerQuizAd(2, 2)).toBe(false);
    expect(shouldTriggerQuizAd(3, 2)).toBe(false);
    expect(shouldTriggerQuizAd(4, 2)).toBe(true);
    expect(shouldTriggerQuizAd(5, 4)).toBe(false);
    expect(shouldTriggerQuizAd(6, 4)).toBe(true);
  });

  test('locks quiz for 10 minutes after 50 questions and unlocks cleanly after 10 minutes expire', async () => {
    await AsyncStorage.clear();
    expect(QUIZ_MAX_QUESTIONS_BEFORE_LOCK).toBe(50);
    expect(QUIZ_LOCK_DURATION_MS).toBe(10 * 60 * 1000);

    const startMs = 1700000000000;
    for (let i = 1; i <= 49; i += 1) {
      const res = await recordQuizQuestionAttempt(startMs + i * 1000);
      expect(res.isLocked).toBe(false);
      expect(res.answeredCount).toBe(i);
    }

    // 50th question locks for 10 minutes
    const fiftieth = await recordQuizQuestionAttempt(startMs + 50000);
    expect(fiftieth.isLocked).toBe(true);
    expect(fiftieth.justLocked).toBe(true);
    expect(fiftieth.answeredCount).toBe(50);
    expect(fiftieth.remainingMs).toBe(10 * 60 * 1000);
    expect(formatLockCountdown(fiftieth.remainingMs)).toBe('10:00');

    // Midway check (~4m elapsed -> ~6m remaining) stays locked
    const midway = await getQuizLockState(startMs + 50000 + 4 * 60 * 1000);
    expect(midway.isLocked).toBe(true);
    expect(formatLockCountdown(midway.remainingMs)).toBe('06:00');

    // Attempting 51st while locked does not bypass lock
    const blockedAttempt = await recordQuizQuestionAttempt(startMs + 50000 + 5 * 60 * 1000);
    expect(blockedAttempt.isLocked).toBe(true);
    expect(blockedAttempt.justLocked).toBe(false);

    // After full 10 minutes, lock expires and counter resets to 0
    const unlocked = await getQuizLockState(startMs + 50000 + 10 * 60 * 1000 + 100);
    expect(unlocked.isLocked).toBe(false);
    expect(unlocked.justUnlocked).toBe(true);
    expect(unlocked.answeredCount).toBe(0);
    expect(formatLockCountdown(0)).toBe('00:00');
  });
});
