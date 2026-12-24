const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export const parseTimestampMs = (val) => {
    if (!val) return 0;
    if (typeof val === "number") return isNaN(val) ? 0 : val;
    if (typeof val === "string" && /^\d+$/.test(val.trim())) {
        const parsedNum = parseInt(val.trim(), 10);
        return isNaN(parsedNum) ? 0 : parsedNum;
    }
    const ms = new Date(val).getTime();
    return isNaN(ms) ? 0 : ms;
};

export const formatReadableDateTime = (val) => {
    const ms = parseTimestampMs(val);
    if (!ms) return "N/A";
    const d = new Date(ms);
    const day = d.getDate();
    const month = MONTHS[d.getMonth()];
    const year = d.getFullYear();
    let hours = d.getHours();
    const mins = String(d.getMinutes()).padStart(2, "0");
    const ampm = hours >= 12 ? "PM" : "AM";
    hours = hours % 12;
    if (hours === 0) hours = 12;
    return `${day} ${month} ${year}, ${hours}:${mins} ${ampm}`;
};

export const formatRelativeTime = (val) => {
    const ms = parseTimestampMs(val);
    if (!ms) return "";
    const diff = Date.now() - ms;
    if (diff < 0) return "Just now";
    const mins = Math.floor(diff / 60000);
    if (mins < 1) return "Just now";
    if (mins < 60) return `${mins} min${mins === 1 ? "" : "s"} ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs} hr${hrs === 1 ? "" : "s"} ago`;
    const days = Math.floor(hrs / 24);
    if (days < 30) return `${days} day${days === 1 ? "" : "s"} ago`;
    return "";
};

export const formatActivityDisplay = (val) => {
    const formatted = formatReadableDateTime(val);
    if (formatted === "N/A") return "N/A";
    const rel = formatRelativeTime(val);
    return rel ? `${formatted} (${rel})` : formatted;
};

export const getUserNameColor = (item) => {
    if (item?.isDuplicate) return "#f97316"; // Orange = Duplicated user
    if ((item?.activityTier ?? 3) <= 1) return "#f472b6"; // Pink = Active user
    return "#ef4444"; // Red = Inactive user
};

export const getStatusColor = (lastActive) => {
    const ms = parseTimestampMs(lastActive);
    if (!ms) return "#ef4444"; // Red (Inactive)
    const diff = Date.now() - ms;

    if (diff < 24 * 60 * 60 * 1000) return "#f472b6"; // Pink (<24h Active)
    return "#ef4444"; // Red (>24h Inactive)
};

export const classifyAdminTxSource = (t) => {
    const type = String(t?.transaction_type || "").toLowerCase();
    const desc = String(t?.description || "").toLowerCase();
    const amt = parseInt(t?.amount, 10) || 0;

    if (type.includes("refund") || desc.includes("refund")) {
        return { key: "refund", icon: "↩️", label: "Withdrawal Refund", color: "#38bdf8" };
    }
    if (type.includes("withdraw")) {
        return { key: "withdraw", icon: "💸", label: "Withdrawal", color: "#f87171" };
    }
    if (type.includes("quiz") || desc.includes("quiz")) {
        if (amt < 0 || type.includes("penalty") || desc.includes("wrong") || desc.includes("penalty")) {
            return { key: "quiz_penalty", icon: "⚠️", label: "Quiz Penalty (-)", color: "#ef4444" };
        }
        return { key: "quiz_reward", icon: "🧠", label: "Quiz Reward (+)", color: "#22c55e" };
    }
    if (type.includes("admin") || type.includes("manual") || desc.includes("admin") || desc.includes("edit")) {
        return { key: "admin", icon: "👑", label: "Admin Added", color: "#facc15" };
    }
    if (type.includes("game") || desc.includes("game complete") || desc.includes("completed ")) {
        return { key: "game", icon: "🎮", label: "Play Games Reward", color: "#ec4899" };
    }
    if (type.includes("install") || desc.includes("app install task")) {
        return { key: "install_app", icon: "📲", label: "Install App Task", color: "#22c55e" };
    }
    if (type.includes("daily") || desc.includes("daily") || desc.includes("spin") || desc.includes("bonus")) {
        return { key: "daily", icon: "🎁", label: "Daily Spin Bonus", color: "#f59e0b" };
    }
    if (type.includes("ad reward") || type.includes("rewarded ad") || desc.includes("watched") || desc.includes("rewarded ad") || desc.includes("ad reward")) {
        return { key: "watch", icon: "📺", label: "Watch & Earn Ad", color: "#38bdf8" };
    }
    return { key: "other", icon: "🪙", label: t?.transaction_type || "Other Credit", color: "#94a3b8" };
};

export const summarizeCoinSources = (txList, fbAdminCoins, currentBalance, totalWithdrawnCoins) => {
    let watchCoins = 0;
    let watchCount = 0;
    let dailyBonusCoins = 0;
    let dailyBonusCount = 0;
    let quizRewardCoins = 0;
    let quizRewardCount = 0;
    let quizPenaltyCoins = 0;
    let quizPenaltyCount = 0;
    let loggedAdminCoins = 0;
    let loggedAdminCount = 0;
    let gameCoins = 0;
    let gameCount = 0;
    let refundCoins = 0;
    let otherCoins = 0;

    (txList || []).forEach((t) => {
        const amt = parseInt(t.amount, 10) || 0;
        const src = classifyAdminTxSource(t);
        if (src.key === "watch") {
            watchCoins += amt;
            watchCount += 1;
        } else if (src.key === "daily") {
            dailyBonusCoins += amt;
            dailyBonusCount += 1;
        } else if (src.key === "game") {
            gameCoins += amt;
            gameCount += 1;
        } else if (src.key === "quiz_reward") {
            quizRewardCoins += Math.max(0, amt);
            quizRewardCount += 1;
        } else if (src.key === "quiz_penalty") {
            quizPenaltyCoins += Math.abs(amt);
            quizPenaltyCount += 1;
        } else if (src.key === "admin") {
            loggedAdminCoins += amt;
            loggedAdminCount += 1;
        } else if (src.key === "refund") {
            refundCoins += amt;
        } else if (amt > 0) {
            otherCoins += amt;
        }
    });

    const quizCoins = quizRewardCoins - quizPenaltyCoins;
    const quizCount = quizRewardCount + quizPenaltyCount;
    const adminCoins = Math.max(loggedAdminCoins, parseInt(fbAdminCoins || 0, 10) || 0);
    const adminCount = Math.max(loggedAdminCount, adminCoins > 0 ? 1 : 0);
    const loggedTasksTotal = watchCoins + dailyBonusCoins + gameCoins + quizCoins + adminCoins + otherCoins;
    const totalEarnedCoins = Math.max(loggedTasksTotal, (parseFloat(currentBalance) || 0) + (parseFloat(totalWithdrawnCoins) || 0));

    if (totalEarnedCoins > loggedTasksTotal) {
        const diff = totalEarnedCoins - loggedTasksTotal;
        if (watchCoins === 0 && diff > 0) {
            watchCoins = diff;
            watchCount = Math.floor(diff / 10);
        } else {
            otherCoins += diff;
        }
    }

    return {
        watchCoins,
        watchCount,
        dailyBonusCoins,
        dailyBonusCount,
        gameCoins,
        gameCount,
        quizCoins,
        quizCount,
        quizRewardCoins,
        quizRewardCount,
        quizPenaltyCoins,
        quizPenaltyCount,
        adminCoins,
        adminCount,
        refundCoins,
        otherCoins,
        totalEarnedCoins,
    };
};

export const isUuidString = (valId) =>
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(valId || ""));
