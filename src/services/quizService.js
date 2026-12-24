import AsyncStorage from "@react-native-async-storage/async-storage";
import database from "@react-native-firebase/database";
import axios from "axios";

const QUIZ_SEEN_KEY = "QUIZ_SEEN_QUESTIONS_V1";
const QUIZ_POOL_KEY = "QUIZ_OPENTDB_POOL_V1";
const MAX_SEEN_HISTORY = 300;
const MAX_POOL_PER_BUCKET = 80;

/**
 * Unbiased Fisher-Yates shuffle returning a new array copy.
 */
export function shuffleArray(items) {
    const copy = Array.isArray(items) ? [...items] : [];
    for (let i = copy.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
}

export function normalizeQuestionKey(questionText) {
    return String(questionText || "")
        .trim()
        .toLowerCase()
        .replace(/\s+/g, " ");
}

/**
 * Shuffles a question's options uniformly via Fisher-Yates and updates correctIndex accurately.
 */
export function shuffleQuestionOptions(question) {
    const options = Array.isArray(question?.options) ? [...question.options] : [];
    if (options.length <= 1) {
        return { ...question, options, correctIndex: 0 };
    }
    const safeCorrectIdx =
        typeof question?.correctIndex === "number" &&
        question.correctIndex >= 0 &&
        question.correctIndex < options.length
            ? question.correctIndex
            : 0;

    const indexed = options.map((opt, idx) => ({
        opt,
        isCorrect: idx === safeCorrectIdx,
    }));
    const shuffled = shuffleArray(indexed);
    const nextCorrectIndex = shuffled.findIndex((entry) => entry.isCorrect);

    return {
        ...question,
        options: shuffled.map((entry) => entry.opt),
        correctIndex: nextCorrectIndex >= 0 ? nextCorrectIndex : 0,
    };
}

/**
 * Shuffles every question's options and balances correct answer slots across A/B/C/D
 * so option D (index 3) never gets disproportionately frequent or back-to-back correct answers.
 */
export function balanceCorrectAnswerIndices(questions) {
    const list = Array.isArray(questions) ? questions.map(shuffleQuestionOptions) : [];
    const fourOptionCount = list.filter((q) => Array.isArray(q.options) && q.options.length === 4).length;
    if (fourOptionCount === 0) return list;

    const slotCounts = [0, 0, 0, 0];
    const maxNonD = Math.max(1, Math.ceil(fourOptionCount / 4));
    const maxD = fourOptionCount >= 4 ? Math.floor(fourOptionCount / 4) : Math.max(0, fourOptionCount - 1);
    let prevSlot = -1;

    return list.map((q) => {
        if (!Array.isArray(q.options) || q.options.length !== 4) {
            return q;
        }
        let targetSlot = q.correctIndex;
        const limitForCurrent = targetSlot === 3 ? maxD : maxNonD;
        const currentOverLimit = slotCounts[targetSlot] >= limitForCurrent;
        const repeatsPrev = targetSlot === prevSlot;

        if (currentOverLimit || repeatsPrev) {
            const candidates = [0, 1, 2, 3].filter((idx) => {
                const limit = idx === 3 ? maxD : maxNonD;
                return slotCounts[idx] < limit;
            });
            const pool = candidates.length > 0 ? candidates : [0, 1, 2];
            const nonRepeating = pool.filter((idx) => idx !== prevSlot);
            const activePool = nonRepeating.length > 0 ? nonRepeating : pool;

            // Prefer the least-used slots (breaking ties with A/B/C slightly favored if D is already equal)
            let minCount = Infinity;
            for (const idx of activePool) {
                if (slotCounts[idx] < minCount) minCount = slotCounts[idx];
            }
            const minSlots = activePool.filter((idx) => slotCounts[idx] === minCount);
            const preferred = minSlots.filter((idx) => idx !== 3);
            const pickFrom = preferred.length > 0 ? preferred : minSlots;
            targetSlot = pickFrom[Math.floor(Math.random() * pickFrom.length)];
        }

        const nextOptions = [...q.options];
        if (targetSlot !== q.correctIndex) {
            [nextOptions[q.correctIndex], nextOptions[targetSlot]] = [
                nextOptions[targetSlot],
                nextOptions[q.correctIndex],
            ];
        }

        slotCounts[targetSlot] += 1;
        prevSlot = targetSlot;

        return {
            ...q,
            options: nextOptions,
            correctIndex: targetSlot,
        };
    });
}

export async function loadSeenQuestionKeys() {
    try {
        const raw = await AsyncStorage.getItem(QUIZ_SEEN_KEY);
        const parsed = raw ? JSON.parse(raw) : [];
        if (Array.isArray(parsed)) {
            return new Set(parsed.filter((k) => typeof k === "string" && k.length > 0));
        }
    } catch {}
    return new Set();
}

export async function markQuestionsAsSeen(questions) {
    try {
        const list = Array.isArray(questions) ? questions : [];
        if (list.length === 0) return;
        const existing = await loadSeenQuestionKeys();
        for (const q of list) {
            const key = normalizeQuestionKey(q?.question);
            if (key) {
                existing.delete(key); // refresh recency
                existing.add(key);
            }
        }
        const trimmed = Array.from(existing).slice(-MAX_SEEN_HISTORY);
        await AsyncStorage.setItem(QUIZ_SEEN_KEY, JSON.stringify(trimmed));
    } catch {}
}

/**
 * Picks up to `count` unique questions prioritizing unseen ones first (shuffled),
 * and returns { selected, surplusUnseen }.
 */
export function selectUnseenQuestions(questions, seenSet, count = 20) {
    const safeSeen = seenSet instanceof Set ? seenSet : new Set();
    const deduped = [];
    const localSeen = new Set();

    for (const q of Array.isArray(questions) ? questions : []) {
        const key = normalizeQuestionKey(q?.question);
        if (!key || localSeen.has(key)) continue;
        localSeen.add(key);
        deduped.push(q);
    }

    const unseen = shuffleArray(deduped.filter((q) => !safeSeen.has(normalizeQuestionKey(q.question))));
    const alreadySeen = shuffleArray(deduped.filter((q) => safeSeen.has(normalizeQuestionKey(q.question))));

    const selected = unseen.slice(0, count);
    const surplusUnseen = unseen.slice(count);

    if (selected.length < count) {
        for (const q of alreadySeen) {
            if (selected.length >= count) break;
            selected.push(q);
        }
    }

    return { selected, surplusUnseen };
}

/**
 * Decode HTML entities commonly returned by quiz APIs like OpenTDB
 */
export function decodeHtmlEntities(str) {
    if (!str || typeof str !== "string") return str || "";
    return str
        .replace(/&quot;/g, '"')
        .replace(/&#039;/g, "'")
        .replace(/&apos;/g, "'")
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&eacute;/g, "é")
        .replace(/&deg;/g, "°")
        .replace(/&shy;/g, "")
        .replace(/&#(\d+);/g, (match, dec) => String.fromCharCode(dec));
}

/**
 * Validates that a remote quiz API URL uses HTTPS and targets a public domain
 * (blocking cleartext HTTP, localhost, and private/link-local IPs).
 */
export function isValidQuizApiUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== "string") return false;
    try {
        const parsed = new URL(rawUrl.trim());
        if (parsed.protocol !== "https:") return false;
        const host = parsed.hostname.toLowerCase();
        if (
            !host ||
            host === "localhost" ||
            host.endsWith(".local") ||
            host.startsWith("127.") ||
            host.startsWith("10.") ||
            host.startsWith("192.168.") ||
            host.startsWith("169.254.") ||
            /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
            host === "0.0.0.0" ||
            host === "::1"
        ) {
            return false;
        }
        return true;
    } catch {
        return false;
    }
}

/**
 * Fetch and parse questions from any external quiz API
 * Supports Open Trivia DB ({ results: [...] }) and generic JSON formats
 */
export async function fetchQuestionsFromApi(apiUrl) {
    if (!isValidQuizApiUrl(apiUrl)) {
        return null;
    }

    try {
        const cleanUrl = apiUrl.trim();
        const response = await axios.get(cleanUrl, { timeout: 8000 });
        const data = response.data;

        if (!data) return null;

        // Format 1: OpenTDB format { response_code: 0, results: [...] }
        if (Array.isArray(data.results) && data.results.length > 0) {
            return data.results.map((item, idx) => {
                const correctAnswer = decodeHtmlEntities(item.correct_answer || "");
                const incorrectAnswers = Array.isArray(item.incorrect_answers)
                    ? item.incorrect_answers.map(decodeHtmlEntities)
                    : [];

                // Combine and shuffle options uniformly via Fisher-Yates (prevents option D bias)
                const shuffled = shuffleQuestionOptions({
                    options: [...incorrectAnswers, correctAnswer],
                    correctIndex: incorrectAnswers.length,
                });

                return {
                    id: `api_opentdb_${idx}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                    question: decodeHtmlEntities(item.question || ""),
                    options: shuffled.options,
                    correctIndex: shuffled.correctIndex,
                    fact: `Category: ${decodeHtmlEntities(item.category || "General")} • Difficulty: ${item.difficulty || "Standard"}`,
                    source: "api",
                };
            });
        }

        // Format 2: Array format [ { question, options, correctIndex, fact } ]
        const list = Array.isArray(data) ? data : data.questions;
        if (Array.isArray(list) && list.length > 0) {
            return list.map((item, idx) => {
                let options = item.options || item.answers || [];
                let correctIndex = typeof item.correctIndex === "number" ? item.correctIndex : 0;

                // If options is object or string
                if (!Array.isArray(options) && typeof options === "object") {
                    options = Object.values(options);
                }

                return shuffleQuestionOptions({
                    id: item.id || `api_custom_${idx}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                    question: decodeHtmlEntities(item.question || item.title || "Question"),
                    options: options.map((opt) => decodeHtmlEntities(String(opt))),
                    correctIndex: Math.min(Math.max(0, correctIndex), Math.max(0, options.length - 1)),
                    fact: decodeHtmlEntities(item.fact || item.explanation || "Scientific Trivia Fact"),
                    source: "api",
                });
            });
        }

        return null;
    } catch (error) {
        console.warn("Quiz API fetch error:", error?.message || error);
        return null;
    }
}

/**
 * Open Trivia DB Category Mapping
 * Maps in-app categories to OpenTDB category IDs (https://opentdb.com/api_config.php)
 */
export const OPENTDB_CATEGORY_MAP = {
    genetics: 17, // Science & Nature
    anatomy: 17,  // Science & Nature
    cellbio: 17,  // Science & Nature
    botany: 17,   // Science & Nature
    zoology: 27,  // Animals
    ecology: 17,  // Science & Nature
    general: 9,   // General Knowledge
    computers: 18,// Science: Computers
    all: null,    // Any Category
};

/**
 * Directly fetch live questions from Open Trivia DB API
 */
export async function fetchOpenTdbQuestions(categoryId = "all", amount = 20) {
    const openTdbCat = OPENTDB_CATEGORY_MAP[categoryId];
    const poolKey = openTdbCat ? `cat_${openTdbCat}` : "all";
    // Request up to 50 in one HTTP call so surplus unseen questions get cached locally (avoids repeats & 429 rate-limits)
    const fetchAmount = Math.min(50, Math.max(amount * 2, 40));
    let url = `https://opentdb.com/api.php?amount=${fetchAmount}&type=multiple`;
    if (openTdbCat) {
        url += `&category=${openTdbCat}`;
    }

    let seenSet = new Set();
    let poolObj = {};
    try {
        seenSet = await loadSeenQuestionKeys();
        const rawPool = await AsyncStorage.getItem(QUIZ_POOL_KEY);
        const parsedPool = rawPool ? JSON.parse(rawPool) : {};
        if (parsedPool && typeof parsedPool === "object" && !Array.isArray(parsedPool)) {
            poolObj = parsedPool;
        }
    } catch {}

    const cachedBucket = Array.isArray(poolObj[poolKey]) ? poolObj[poolKey] : [];
    const cachedAll = poolKey !== "all" && Array.isArray(poolObj.all) ? poolObj.all : [];
    const useAllBecauseExhausted = poolKey !== "all" && poolObj[`exhausted_${poolKey}`] === true;
    const requestUrl = useAllBecauseExhausted
        ? `https://opentdb.com/api.php?amount=${fetchAmount}&type=multiple`
        : url;

    let apiFetched = null;
    try {
        apiFetched = await fetchQuestionsFromApi(requestUrl);
    } catch (e) {
        console.warn("fetchOpenTdbQuestions error:", e);
    }

    const combinedCandidates = [
        ...(Array.isArray(apiFetched) ? apiFetched : []),
        ...cachedBucket,
    ];

    if (combinedCandidates.length === 0 && cachedAll.length === 0) {
        return null;
    }

    // Prioritize unseen questions from this category, then top up with unseen cached general questions
    const { selected: catSelected, surplusUnseen } = selectUnseenQuestions(
        combinedCandidates,
        seenSet,
        amount
    );

    const catUnseenOnly = catSelected.filter((q) => !seenSet.has(normalizeQuestionKey(q.question)));
    let finalSelected = catUnseenOnly;
    let remainingAllPool = cachedAll;

    if (finalSelected.length < amount && cachedAll.length > 0) {
        const pickedKeys = new Set(finalSelected.map((q) => normalizeQuestionKey(q.question)));
        const extraPoolCandidates = cachedAll.filter(
            (q) => !pickedKeys.has(normalizeQuestionKey(q.question))
        );
        const extraRes = selectUnseenQuestions(extraPoolCandidates, seenSet, amount - finalSelected.length);
        finalSelected = [...finalSelected, ...extraRes.selected];
        remainingAllPool = extraRes.surplusUnseen;
    }

    // If still short (only happens if user exhausted almost everything), include alreadySeen fallback from catSelected
    if (finalSelected.length < amount) {
        const pickedKeys = new Set(finalSelected.map((q) => normalizeQuestionKey(q.question)));
        for (const q of catSelected) {
            if (finalSelected.length >= amount) break;
            const k = normalizeQuestionKey(q.question);
            if (!pickedKeys.has(k)) {
                pickedKeys.add(k);
                finalSelected.push(q);
            }
        }
    }

    // Persist surplus unseen questions for instant fresh quizzes on subsequent opens
    try {
        const activePoolKey = useAllBecauseExhausted ? "all" : poolKey;
        poolObj[activePoolKey] = surplusUnseen.slice(0, MAX_POOL_PER_BUCKET);
        if (poolKey !== "all") {
            if (!useAllBecauseExhausted) {
                poolObj.all = remainingAllPool.slice(0, MAX_POOL_PER_BUCKET);
                if (Array.isArray(apiFetched) && apiFetched.length > 0 && catUnseenOnly.length < amount) {
                    poolObj[`exhausted_${poolKey}`] = true;
                }
            }
        }
        await AsyncStorage.setItem(QUIZ_POOL_KEY, JSON.stringify(poolObj));
    } catch {}

    if (finalSelected.length === 0) {
        return null;
    }

    return balanceCorrectAnswerIndices(finalSelected.slice(0, amount));
}

/**
 * Fetch Quiz Configuration from Firebase Realtime Database
 */
export async function getQuizConfig() {
    try {
        const snap = await database().ref("/quizConfig").once("value");
        if (snap.exists()) {
            const val = snap.val();
            return {
                apiUrl: val.apiUrl || "",
                useApi: !!val.useApi,
                rewardPoints: typeof val.rewardPoints === "number" ? val.rewardPoints : 2,
                penaltyPoints: typeof val.penaltyPoints === "number" ? val.penaltyPoints : 1,
            };
        }
    } catch (e) {
        console.warn("getQuizConfig error:", e.message);
    }

    return {
        apiUrl: "",
        useApi: false,
        rewardPoints: 2,
        penaltyPoints: 1,
    };
}

/**
 * Save Quiz Configuration to Firebase Realtime Database (Admin Control)
 */
export async function saveQuizConfig(config) {
    try {
        await database().ref("/quizConfig").update({
            apiUrl: config.apiUrl || "",
            useApi: !!config.useApi,
            rewardPoints: parseInt(config.rewardPoints, 10) || 2,
            penaltyPoints: parseInt(config.penaltyPoints, 10) || 1,
            lastUpdated: Date.now(),
        });
        return { success: true };
    } catch (e) {
        console.warn("saveQuizConfig note:", e?.message || e);
        return { success: false, error: e.message };
    }
}

export const QUIZ_AD_INTERVAL = 2;
export const QUIZ_MAX_QUESTIONS_BEFORE_LOCK = 50;
export const QUIZ_LOCK_DURATION_MS = 10 * 60 * 1000;
const QUIZ_LOCK_STORAGE_KEY = "QUIZ_50Q_LOCK_STATE_V1";

export const shouldTriggerQuizAd = (attemptCount, lastAdAttempt, interval = QUIZ_AD_INTERVAL) =>
    attemptCount > 0 && attemptCount % interval === 0 && lastAdAttempt !== attemptCount;

export function formatLockCountdown(remainingMs) {
    const totalSec = Math.max(0, Math.ceil((Number(remainingMs) || 0) / 1000));
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export async function getQuizLockState(nowMs = Date.now()) {
    try {
        const raw = await AsyncStorage.getItem(QUIZ_LOCK_STORAGE_KEY);
        if (!raw) {
            return { answeredCount: 0, lockedUntilMs: 0, isLocked: false, remainingMs: 0, justUnlocked: false };
        }
        const parsed = JSON.parse(raw);
        const answeredCount = Math.max(0, parseInt(parsed?.answeredCount || 0, 10) || 0);
        const lockedUntilMs = Math.max(0, parseInt(parsed?.lockedUntilMs || 0, 10) || 0);

        if (lockedUntilMs > nowMs) {
            return {
                answeredCount: QUIZ_MAX_QUESTIONS_BEFORE_LOCK,
                lockedUntilMs,
                isLocked: true,
                remainingMs: lockedUntilMs - nowMs,
                justUnlocked: false,
            };
        }

        if (lockedUntilMs > 0 && lockedUntilMs <= nowMs) {
            await AsyncStorage.setItem(
                QUIZ_LOCK_STORAGE_KEY,
                JSON.stringify({ answeredCount: 0, lockedUntilMs: 0 })
            );
            return { answeredCount: 0, lockedUntilMs: 0, isLocked: false, remainingMs: 0, justUnlocked: true };
        }

        return {
            answeredCount: Math.min(QUIZ_MAX_QUESTIONS_BEFORE_LOCK - 1, answeredCount),
            lockedUntilMs: 0,
            isLocked: false,
            remainingMs: 0,
            justUnlocked: false,
        };
    } catch {
        return { answeredCount: 0, lockedUntilMs: 0, isLocked: false, remainingMs: 0, justUnlocked: false };
    }
}

export async function recordQuizQuestionAttempt(nowMs = Date.now()) {
    const current = await getQuizLockState(nowMs);
    if (current.isLocked) {
        return { ...current, justLocked: false };
    }

    const nextCount = current.answeredCount + 1;
    if (nextCount >= QUIZ_MAX_QUESTIONS_BEFORE_LOCK) {
        const lockedUntilMs = nowMs + QUIZ_LOCK_DURATION_MS;
        const payload = {
            answeredCount: QUIZ_MAX_QUESTIONS_BEFORE_LOCK,
            lockedUntilMs,
        };
        try {
            await AsyncStorage.setItem(QUIZ_LOCK_STORAGE_KEY, JSON.stringify(payload));
        } catch {}
        return {
            answeredCount: QUIZ_MAX_QUESTIONS_BEFORE_LOCK,
            lockedUntilMs,
            isLocked: true,
            justLocked: true,
            remainingMs: QUIZ_LOCK_DURATION_MS,
        };
    }

    try {
        await AsyncStorage.setItem(
            QUIZ_LOCK_STORAGE_KEY,
            JSON.stringify({ answeredCount: nextCount, lockedUntilMs: 0 })
        );
    } catch {}
    return {
        answeredCount: nextCount,
        lockedUntilMs: 0,
        isLocked: false,
        justLocked: false,
        remainingMs: 0,
    };
}

