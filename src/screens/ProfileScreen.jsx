import React, { useEffect, useState, useRef } from "react";
import {
    View,
    Text,
    StyleSheet,
    TextInput,
    TouchableOpacity,
    Image,
    Alert,
    ScrollView,
    Animated,
    Dimensions,
    I18nManager,
    Linking,
    Modal,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { getDatabase, ref, onValue } from "@react-native-firebase/database";
import AsyncStorage from "@react-native-async-storage/async-storage";
import DeviceInfo from "react-native-device-info";
import { launchImageLibrary } from "react-native-image-picker";
import { supabase } from "../config/supabase";
import { deleteAccount, updateUserProfile, signOut, syncUserActivity } from "../services/supabaseService";
import { subscribeToSupportChat } from "../services/chatService";

import MaterialCommunityIcons from "react-native-vector-icons/MaterialCommunityIcons";
import { BannerAd, BannerAdSize } from "react-native-google-mobile-ads";
import { ADMOB_BANNER_ID, VERSION_NAME } from "@env";
import AdmobBannerCard from "../components/AdmobBannerCard";
import { showAppOpenAd } from "../ads/AppOpenManager";
import { useFocusEffect } from "@react-navigation/native";
import { useCallback } from "react";

const screenWidth = Dimensions.get("window").width;
const countries = ["India", "USA", "UK", "Canada", "Australia"];
const genders = ["Male", "Female", "Other"];

export default function ProfileScreen({ navigation }) {
    /* ================= PROFILE ================= */
    const [deviceId, setDeviceId] = useState("");
    const [name, setName] = useState("");
    const [mobile, setMobile] = useState("");
    const [upi, setUpi] = useState("");
    const [gender, setGender] = useState("Male");
    const [country, setCountry] = useState("India");
    const [image, setImage] = useState("");
    const [email, setEmail] = useState("");
    const [contactVisible, setContactVisible] = useState(false);
    const [hasUnreadSupport, setHasUnreadSupport] = useState(false);

    /* ================= MARQUEE ================= */
    const translateX = useRef(new Animated.Value(screenWidth)).current;
    const [messages, setMessages] = useState([]);
    const [index, setIndex] = useState(0);
    const [speed, setSpeed] = useState(12000);
    const language = I18nManager.isRTL ? "hi" : "en";

    /* ================= INIT ================= */
    useEffect(() => {
        initProfile();
        listenMarquee();

        // 💬 Realtime listener for Support unread indication
        const unsubscribeChat = subscribeToSupportChat(({ hasUnread }) => {
            setHasUnreadSupport(hasUnread);
        });

        return () => {
            unsubscribeChat();
        };
    }, []);

    // Show App Open on Focus
    useFocusEffect(
        useCallback(() => {
            showAppOpenAd();
            syncUserActivity();
        }, [])
    );

    /* ================= PROFILE ================= */
    const initProfile = async () => {
        try {
            // 1. Fetch Supabase Auth User
            const { data: { user } } = await supabase.auth.getUser();

            if (user) {
                setEmail(user.email || "");

                // 2. Fetch Profile from Supabase
                const { data, error } = await supabase
                    .from('profiles')
                    .select('*')
                    .eq('id', user.id)
                    .single();

                if (data) {
                    setName(data.display_name || "");
                    setMobile(data.mobile || data.phone || "");
                    setUpi(data.upi_id || "");
                    setGender(data.gender || "Male");
                    setCountry(data.country || "India");
                    setImage(data.avatar_data || "");
                }
            } else {
                // Fallback to local if no user session (rare)
                const saved = await AsyncStorage.getItem("USER_PROFILE");
                if (saved) {
                    let d = null;
                    try {
                        d = JSON.parse(saved);
                    } catch {
                        d = null;
                    }
                    if (d && typeof d === "object") {
                        setName(d.name || "");
                        setMobile(d.mobile || "");
                        setUpi(d.upi || "");
                        setGender(d.gender || "Male");
                        setCountry(d.country || "India");
                        setImage(d.image || "");
                    }
                }
            }
        } catch (e) {
            console.log("Profile Init Error:", e);
        }
    };

    const pickImage = () => {
        launchImageLibrary(
            { mediaType: "photo", includeBase64: true, quality: 0.6 },
            (res) => {
                if (!res.didCancel && res.assets?.length) {
                    setImage(`data:image/jpeg;base64,${res.assets[0].base64}`);
                }
            }
        );
    };

    const saveProfile = async () => {
        if (!mobile) {
            Alert.alert("Error", "Mobile number is required");
            return;
        }

        try {
            const { data: { user } } = await supabase.auth.getUser();

            if (user) {
                // 1. Save to Supabase
                const result = await updateUserProfile({
                    display_name: name,
                    mobile: mobile,
                    upi_id: upi,
                    avatar_data: image,
                    gender: gender,
                    country: country,
                });

                if (!result.success) {
                    throw new Error(result.error);
                }

                // 2. Refresh Local Profile Cache
                const profileData = {
                    name,
                    email: user.email,
                    mobile,
                    upi,
                    gender,
                    country,
                    image,
                    lastActive: new Date().toISOString()
                };
                await AsyncStorage.setItem("USER_PROFILE", JSON.stringify(profileData));

                // 3. Sync to Firebase for Admin Panel
                try {
                    const { getDatabase, ref: fbRef, update: fbUpdate } = require("@react-native-firebase/database");
                    const db = getDatabase();
                    await fbUpdate(fbRef(db, `/users/${user.id}`), {
                        name,
                        mobile,
                        upi,
                        country,
                        email: user.email
                    });
                } catch (fbErr) {
                    console.log("Firebase sync error:", fbErr);
                }

                Alert.alert(
                    "Success",
                    "Profile Updated Successfully!",
                    [{ text: "OK", onPress: () => navigation.navigate("MainTabs") }]
                );
            }
        } catch (err) {
            console.log("Save Error:", err);
            Alert.alert("Error", "Failed to save profile: " + err.message);
        }
    };

    const openFAQ = () => {
        Alert.alert("F.A.Q", "1. How to earn? \nAnswer: Complete tasks.\n\n2. When is payout? \nAnswer: Every Sunday.");
    };

    const openContact = () => {
        setContactVisible(true);
    };


    const handleDeleteAccount = () => {
        Alert.alert(
            "Delete Account?",
            "Are you sure you want to delete your account? \n\nClick 'Delete Account' to permanently remove your data or 'Cancel' to keep your account and stay logged in.",
            [
                { text: "Cancel", style: "cancel" },
                {
                    text: "Delete Account",
                    style: "destructive",
                    onPress: async () => {
                        const res = await deleteAccount();
                        if (res.success) {
                            Alert.alert(
                                "Deleted",
                                "Your account has been deleted.",
                                [{
                                    text: "OK",
                                    onPress: () => {
                                        // Navigate to Create Account (Signup)
                                        navigation.replace("Signup");
                                    }
                                }]
                            );
                        } else {
                            Alert.alert("Note", "You might not be logged in or account already deleted.");
                            // Still navigate to Signup? 
                            navigation.replace("Signup");
                        }
                    }
                }
            ]
        );
    };

    /* ================= FIREBASE MARQUEE (MODULAR) ================= */
    const listenMarquee = () => {
        const db = getDatabase();
        // speed
        const speedRef = ref(db, "/marqueeConfig/speed");
        const unsubSpeed = onValue(speedRef, (s) => {
            if (s.exists() && typeof s.val() === "number") {
                setSpeed(s.val());
            }
        });

        // messages
        const msgRef = ref(db, `/marqueeMessages/${language}`);
        const unsubMsg = onValue(msgRef, (snap) => {
            if (!snap.exists()) {
                setMessages([]);
                return;
            }

            const data = snap.val();

            const activeMessages = Object.values(data)
                .filter(
                    (item) =>
                        item &&
                        typeof item === "object" &&
                        item.active === true
                )
                .map((item) => ({
                    text: item.text || "",
                    action: item.action || null,
                }));

            setMessages(activeMessages);
            setIndex(0);
        });

        return () => {
            if (unsubSpeed) unsubSpeed();
            if (unsubMsg) unsubMsg();
        };
    };

    /* ================= MARQUEE ANIMATION ================= */
    useEffect(() => {
        if (!messages || messages.length === 0) return;

        translateX.setValue(screenWidth);

        Animated.timing(translateX, {
            toValue: -screenWidth * 1.6,
            duration: speed,
            useNativeDriver: true,
        }).start(() => {
            setIndex((prev) => (prev + 1) % messages.length);
        });
    }, [index, messages, speed]);

    const onMarqueePress = () => {
        const action = messages[index]?.action;
        if (action) navigation.navigate(action);
    };

    const logout = async () => {
        await signOut(); // Ensure Supabase signout
        await AsyncStorage.clear();
        navigation.reset({
            index: 0,
            routes: [{ name: "Login" }],
        });
    };

    /* ================= UI ================= */
    return (
        <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: "#0a0f1f" }}>
            <ScrollView style={styles.container} contentContainerStyle={{ paddingBottom: 150 }}>
                {/* Top Banner */}
                <View style={{ alignItems: "center", marginBottom: 10 }}>
                    <AdmobBannerCard asCard={false} />
                </View>

            <Text style={styles.title}>Create / Update Profile</Text>

            {/* 🔁 SAFE MARQUEE */}
            {messages.length > 0 && (
                <TouchableOpacity activeOpacity={0.8} onPress={onMarqueePress}>
                    <View style={styles.marquee}>
                        <Animated.Text
                            numberOfLines={1}
                            style={[styles.marqueeText, { transform: [{ translateX }] }]}
                        >
                            {messages[index]?.text}
                        </Animated.Text>
                    </View>
                </TouchableOpacity>
            )}

            {/* IMAGE */}
            <TouchableOpacity style={styles.imageBox} onPress={pickImage}>
                {image ? (
                    <Image source={{ uri: image }} style={styles.image} />
                ) : (
                    <View style={{ alignItems: 'center' }}>
                        <MaterialCommunityIcons name="camera-plus" size={40} color="#9ca3af" />
                        <Text style={styles.imageText}>Pick Image</Text>
                    </View>
                )}
            </TouchableOpacity>

            {/* INPUTS */}
            <TextInput
                style={[styles.input, { opacity: 0.7 }]}
                placeholder="Email Address"
                placeholderTextColor="#777"
                value={email}
                editable={false}
            />
            <TextInput style={styles.input} placeholder="Full Name" placeholderTextColor="#777" value={name} onChangeText={setName} />
            <TextInput style={styles.input} placeholder="Mobile" placeholderTextColor="#777" keyboardType="number-pad" value={mobile} onChangeText={setMobile} />
            <TextInput
                style={styles.input}
                placeholder="UPI ID / PayPal ID"
                placeholderTextColor="#777"
                value={upi}
                onChangeText={setUpi}
                autoCapitalize="none"
                autoCorrect={false}
            />
            <Text style={styles.inputHelpText}>
                💡 UPI (e.g. name@okaxis) or PayPal Email (e.g. name@paypal.com)
            </Text>

            {/* GENDER */}
            <View style={styles.row}>
                {genders.map((g) => (
                    <TouchableOpacity key={g} onPress={() => setGender(g)}
                        style={[styles.selectBtn, { backgroundColor: gender === g ? "#22c55e" : "#1f2933" }]}>
                        <Text style={{ color: "#fff" }}>{g}</Text>
                    </TouchableOpacity>
                ))}
            </View>

            {/* COUNTRY */}
            <View style={styles.row}>
                {countries.map((c) => (
                    <TouchableOpacity key={c} onPress={() => setCountry(c)}
                        style={[styles.selectBtn, { backgroundColor: country === c ? "#2563eb" : "#1f2933" }]}>
                        <Text style={{ color: "#fff" }}>{c}</Text>
                    </TouchableOpacity>
                ))}
            </View>

            <TouchableOpacity style={styles.saveBtn} onPress={saveProfile}>
                <Text style={styles.saveText}>Save Profile</Text>
            </TouchableOpacity>



            <View style={styles.row}>
                <TouchableOpacity onPress={openFAQ} style={styles.extraBtn}>
                    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                        <MaterialCommunityIcons name="help-circle" size={18} color="#fff" style={{ marginRight: 6 }} />
                        <Text style={styles.extraBtnText}>F.A.Q</Text>
                    </View>
                </TouchableOpacity>
                <TouchableOpacity
                    onPress={openContact}
                    style={[styles.extraBtn, hasUnreadSupport && styles.extraBtnUnread]}
                >
                    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                        <MaterialCommunityIcons name="phone" size={18} color="#fff" style={{ marginRight: 6 }} />
                        <Text style={styles.extraBtnText}>Contact Us</Text>
                    </View>
                    {hasUnreadSupport && (
                        <View style={styles.contactUnreadBadge}>
                            <Text style={styles.contactUnreadBadgeText}>1</Text>
                        </View>
                    )}
                </TouchableOpacity>
            </View>

            <View style={styles.footerButtons}>
                <TouchableOpacity onPress={logout} style={styles.logoutBtn}>
                    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                        <MaterialCommunityIcons name="logout" size={20} color="#38bdf8" style={{ marginRight: 8 }} />
                        <Text style={styles.logoutBtnText}>Logout</Text>
                    </View>
                </TouchableOpacity>

                <TouchableOpacity onPress={handleDeleteAccount} style={[styles.logout, { marginTop: 25 }]}>
                    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                        <MaterialCommunityIcons name="alert-circle-outline" size={16} color="#ef4444" style={{ marginRight: 6 }} />
                        <Text style={[styles.logoutText, { color: '#ef4444', fontSize: 13 }]}>Delete Account Permanently</Text>
                    </View>
                </TouchableOpacity>

                <TouchableOpacity
                    onPress={() => {
                        Alert.alert(
                            "Privacy Policy & Data Safety",
                            "CoinVault collects only the information needed to run your account and payouts:\n\n• Authentication: Phone number or email for login.\n• Payouts: UPI/PayPal ID when you request a withdrawal.\n• Device & Fraud Guard: Device identifier & approximate region for single-account anti-abuse protection.\n• Ads & Notifications: Google AdMob & Firebase Cloud Messaging tokens.\n\nYou can permanently erase your account anytime using 'Delete Account Permanently' or contact coinvault.app@gmail.com."
                        );
                    }}
                    style={[styles.logout, { marginTop: 14 }]}
                >
                    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                        <MaterialCommunityIcons name="shield-check-outline" size={16} color="#94a3b8" style={{ marginRight: 6 }} />
                        <Text style={[styles.logoutText, { color: '#94a3b8', fontSize: 13 }]}>Privacy Policy & Data Safety</Text>
                    </View>
                </TouchableOpacity>

                <Text style={styles.versionText}>App Version {VERSION_NAME}</Text>
            </View>

            {/* Bottom Banner */}
            <View style={{ alignItems: "center", marginTop: 20 }}>
                <AdmobBannerCard asCard={false} />
            </View>
            {/* Contact Us Modal */}
            <Modal
                transparent
                visible={contactVisible}
                animationType="fade"
                onRequestClose={() => setContactVisible(false)}
            >
                <View style={styles.modalOverlay}>
                    <View style={styles.modalContent}>
                        <Text style={styles.modalTitle}>Contact Us</Text>
                        <Text style={[styles.detail, { marginBottom: 20, textAlign: 'center' }]}>
                            How would you like to reach our support team?
                        </Text>

                        <TouchableOpacity
                            style={[styles.modalOption, { backgroundColor: "#2563eb", justifyContent: "space-between" }]}
                            onPress={() => {
                                setContactVisible(false);
                                navigation.navigate("Chat");
                            }}
                        >
                            <View style={{ flexDirection: "row", alignItems: "center" }}>
                                <MaterialCommunityIcons name="chat-processing" size={20} color="#fff" style={{ marginRight: 8 }} />
                                <Text style={styles.modalOptionText}>Support Chat (Admin)</Text>
                            </View>
                            {hasUnreadSupport && (
                                <View style={styles.modalUnreadBadge}>
                                    <Text style={styles.modalUnreadBadgeText}>New message</Text>
                                </View>
                            )}
                        </TouchableOpacity>

                        <TouchableOpacity
                            style={[styles.modalOption, { backgroundColor: "#1e293b", borderWidth: 1, borderColor: "#334155" }]}
                            onPress={() => {
                                setContactVisible(false);
                                Linking.openURL("mailto:coinvault.app@gmail.com").catch(() =>
                                    Alert.alert("Support Email", "Contact us at coinvault.app@gmail.com")
                                );
                            }}
                        >
                            <MaterialCommunityIcons name="email" size={20} color="#fff" />
                            <Text style={styles.modalOptionText}>Email Us</Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                            style={[styles.modalOption, { backgroundColor: "#1e293b", borderWidth: 1, borderColor: "#334155" }]}
                            onPress={() => {
                                setContactVisible(false);
                                Linking.openURL("https://t.me/Coinvault_sbot").catch(() =>
                                    Alert.alert("Telegram Support", "Open Telegram and search @Coinvault_sbot")
                                );
                            }}
                        >
                            <MaterialCommunityIcons name="telegram" size={20} color="#fff" />
                            <Text style={styles.modalOptionText}>Telegram Bot</Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                            style={styles.modalCancel}
                            onPress={() => setContactVisible(false)}
                        >
                            <Text style={styles.modalCancelText}>Cancel</Text>
                        </TouchableOpacity>
                    </View>
                </View>
            </Modal>
        </ScrollView>
        </SafeAreaView>
    );
}

/* ================= STYLES ================= */

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: "#0a0f1f", padding: 15 },
    title: { color: "#fff", fontSize: 20, fontWeight: "700", textAlign: "center" },

    marquee: {
        height: 40,
        backgroundColor: "#020617",
        borderRadius: 8,
        overflow: "hidden",
        justifyContent: "center",
        marginVertical: 12,
    },
    marqueeText: {
        position: "absolute",
        color: "#facc15",
        fontSize: 15,
        fontWeight: "600",
        paddingHorizontal: 10,
    },

    imageBox: {
        width: 130,
        height: 130,
        borderRadius: 65,
        backgroundColor: "#1f2933",
        alignSelf: "center",
        justifyContent: "center",
        alignItems: "center",
        borderWidth: 2,
        borderColor: "#22c55e",
        marginBottom: 20,
    },
    image: { width: 130, height: 130, borderRadius: 65 },
    imageText: { color: "#9ca3af" },

    // Modal Styles
    modalOverlay: {
        flex: 1,
        backgroundColor: "rgba(0,0,0,0.8)",
        justifyContent: "center",
        alignItems: "center",
        padding: 20
    },
    modalContent: {
        backgroundColor: "#1e293b",
        width: "90%",
        borderRadius: 20,
        padding: 25,
        borderWidth: 1,
        borderColor: "#334155",
        alignItems: 'center'
    },
    modalTitle: {
        color: "#fff",
        fontSize: 20,
        fontWeight: "bold",
        marginBottom: 10
    },
    modalOption: {
        width: '100%',
        flexDirection: 'row',
        alignItems: 'center',
        padding: 15,
        borderRadius: 12,
        marginBottom: 10,
        gap: 12
    },
    modalOptionText: {
        color: "#fff",
        fontSize: 16,
        fontWeight: "600"
    },
    modalCancel: {
        marginTop: 10,
        padding: 10,
        width: '100%',
        alignItems: 'center'
    },
    modalCancelText: {
        color: "#ef4444",
        fontSize: 16,
        fontWeight: "bold"
    },

    input: {
        backgroundColor: "#020617",
        color: "#fff",
        borderRadius: 10,
        padding: 12,
        marginTop: 10,
    },

    row: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", marginTop: 10 },
    selectBtn: { paddingVertical: 8, paddingHorizontal: 12, borderRadius: 8, marginBottom: 6 },

    saveBtn: {
        backgroundColor: "#22c55e",
        padding: 14,
        borderRadius: 12,
        alignItems: "center",
        marginTop: 20,
    },
    saveText: { color: "#000", fontWeight: "700" },

    extraBtn: {
        backgroundColor: "#1f2933",
        padding: 12,
        borderRadius: 10,
        flex: 0.48,
        alignItems: "center",
        marginTop: 10,
        position: "relative",
    },
    extraBtnUnread: {
        borderColor: "#38bdf8",
        borderWidth: 1.5,
    },
    extraBtnText: { color: "#fff", fontWeight: "600" },

    contactUnreadBadge: {
        position: "absolute",
        top: -6,
        right: -6,
        backgroundColor: "#ef4444",
        borderRadius: 10,
        minWidth: 20,
        height: 20,
        justifyContent: "center",
        alignItems: "center",
        paddingHorizontal: 5,
        borderWidth: 2,
        borderColor: "#0a0f1f",
    },
    contactUnreadBadgeText: {
        color: "#fff",
        fontSize: 10,
        fontWeight: "bold",
    },

    modalUnreadBadge: {
        backgroundColor: "#ef4444",
        paddingHorizontal: 8,
        paddingVertical: 3,
        borderRadius: 10,
        marginLeft: 10,
    },
    modalUnreadBadgeText: {
        color: "#fff",
        fontSize: 11,
        fontWeight: "bold",
    },

    logout: { alignItems: "center" },
    logoutText: { color: "#ef4444", fontSize: 16, fontWeight: "600" },

    footerButtons: {
        marginTop: 50,
        width: '100%',
        alignItems: 'center',
    },
    logoutBtn: {
        backgroundColor: '#1e293b',
        paddingVertical: 12,
        paddingHorizontal: 40,
        borderRadius: 25,
        borderWidth: 1,
        borderColor: '#334155',
        width: '80%',
        alignItems: 'center',
    },
    logoutBtnText: {
        color: '#38bdf8',
        fontSize: 16,
        fontWeight: '700',
    },
    versionText: {
        color: '#64748b',
        fontSize: 12,
        marginTop: 20,
    },
    detail: {
        color: "#94a3b8",
        fontSize: 14,
    },
    inputHelpText: {
        color: "#94a3b8",
        fontSize: 11,
        marginTop: 4,
        marginBottom: 8,
        paddingHorizontal: 4,
    },
});
