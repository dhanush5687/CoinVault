import { getDatabase, ref, onValue, update } from "@react-native-firebase/database";
import { supabase } from "../config/supabase";

/**
 * Resolves the strictly authenticated chat user ID (Supabase Auth UUID).
 * Never falls back to shared Device ID or stale AsyncStorage USER_PROFILE
 * so chat messages can never leak across accounts on the same device.
 */
export const getChatUserId = async () => {
    try {
        const { data: { session } } = await supabase.auth.getSession();
        if (session?.user?.id) return session.user.id;

        const { data: { user } } = await supabase.auth.getUser();
        if (user?.id) return user.id;

        return null;
    } catch (e) {
        console.log("Error getting chat user id:", e);
        return null;
    }
};

/**
 * Subscribes to support chat metadata for unread messages from admin
 * Automatically re-evaluates when user signs in, switches account, or signs out.
 */
export const subscribeToSupportChat = (onUpdate) => {
    let currentUserId = null;
    let unsubscribeFirebase = null;
    let isDisposed = false;

    const cleanupListener = () => {
        if (unsubscribeFirebase) {
            try {
                unsubscribeFirebase();
            } catch (_) {}
            unsubscribeFirebase = null;
        }
        currentUserId = null;
    };

    const emitEmpty = () => {
        onUpdate({
            hasUnread: false,
            lastMessage: "",
            lastTimestamp: 0,
            userName: "",
            raw: null,
        });
    };

    const attachFirebaseListener = (userId) => {
        if (isDisposed) return;
        if (!userId) {
            cleanupListener();
            emitEmpty();
            return;
        }
        if (currentUserId === userId && unsubscribeFirebase) return; // already listening

        cleanupListener();
        currentUserId = userId;
        const db = getDatabase();
        const chatRef = ref(db, `/chats/${userId}/metadata`);

        unsubscribeFirebase = onValue(chatRef, (snapshot) => {
            if (isDisposed) return;
            if (snapshot.exists()) {
                const meta = snapshot.val();
                onUpdate({
                    hasUnread: Boolean(meta.unreadByUser),
                    lastMessage: meta.lastMessage || "",
                    lastTimestamp: meta.lastTimestamp || 0,
                    userName: meta.userName || "",
                    raw: meta,
                });
            } else {
                emitEmpty();
            }
        });
    };

    // 1. Initial resolution
    getChatUserId().then((id) => {
        if (!isDisposed) attachFirebaseListener(id);
    });

    // 2. React to auth state changes (login, logout, account switch)
    const { data: authSub } = supabase.auth.onAuthStateChange((event, session) => {
        if (isDisposed) return;
        if (event === "SIGNED_OUT" || !session?.user?.id) {
            cleanupListener();
            emitEmpty();
            return;
        }
        attachFirebaseListener(session.user.id);
    });

    return () => {
        isDisposed = true;
        if (authSub?.subscription) {
            authSub.subscription.unsubscribe();
        }
        cleanupListener();
    };
};

/**
 * Marks messages as read by user
 */
export const markChatAsRead = async (userId) => {
    try {
        const targetId = userId || await getChatUserId();
        if (targetId) {
            const db = getDatabase();
            const chatRef = ref(db, `/chats/${targetId}/metadata`);
            await update(chatRef, {
                unreadByUser: false,
            });
        }
    } catch (e) {
        console.log("Error marking chat as read:", e);
    }
};
