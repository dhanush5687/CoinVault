import React, { useEffect, useRef, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  Animated,
  Dimensions,
  StatusBar,
  KeyboardAvoidingView,
  Platform,
} from "react-native";
import {
  getAdminConfig,
  isAdminOtpMatch,
  isAdminPhone,
  matchAdminPhone,
} from "../config/adminConfig";
import {
  checkDevicePhoneLoginAllowed,
  recordFailedPhoneAttempt,
} from "../security/devicePhoneGuard";
import { claimAdminSession } from "../services/adminSessionService";
import { registerAdminPushToken, registerUserPushToken } from "../services/pushNotificationService";

const { height } = Dimensions.get("window");

export default function OTPScreen({ navigation, route }) {
  const { email, phone } = route.params || {};
  const slideAnim = useRef(new Animated.Value(height)).current;

  // Supabase uses 6-digit OTPs
  const [otp, setOtp] = useState(["", "", "", "", "", ""]);
  const [loading, setLoading] = useState(false);
  const inputs = useRef([]);

  // Timer state
  const [timer, setTimer] = useState(60);
  const [canResend, setCanResend] = useState(false);

  useEffect(() => {
    Animated.timing(slideAnim, {
      toValue: height * 0.35,
      duration: 700,
      useNativeDriver: true,
    }).start();
  }, []);

  useEffect(() => {
    let interval;
    if (timer > 0) {
      interval = setInterval(() => setTimer((prev) => prev - 1), 1000);
    } else {
      setCanResend(true);
    }
    return () => clearInterval(interval);
  }, [timer]);

  const handleChange = (text, index) => {
    const newOtp = [...otp];
    newOtp[index] = text.replace(/[^0-9]/g, "");
    setOtp(newOtp);

    // Auto-focus next input
    if (text && index < 5) {
      inputs.current[index + 1].focus();
    }
  };

  const handleBackspace = (e, index) => {
    if (e.nativeEvent.key === "Backspace" && otp[index] === "" && index > 0) {
      inputs.current[index - 1].focus();
    }
  };

  const handleResend = async () => {
    if (!canResend) return;

    if (isAdminPhone(phone)) {
      setCanResend(false);
      setTimer(60);
      alert("Verification code resent.");
      return;
    }

    setCanResend(false);
    setTimer(60);

    try {
      const { sendOtpToEmail, sendOtpToPhone } = require("../services/supabaseService");
      let result;
      if (email) {
        result = await sendOtpToEmail(email);
      } else if (phone) {
        result = await sendOtpToPhone(phone);
      }

      if (result && result.success) {
        alert("Code sent again!");
      } else if (phone) {
        alert("Use default OTP 123456 to verify and create your account.");
      } else {
        alert("Wait before resending: " + (result?.error || "Unknown error"));
        setCanResend(true);
        setTimer(0);
      }
    } catch (e) {
      alert("Error resending code");
    }
  };

  const handleVerifyOTP = async () => {
    const finalOtp = otp.join("");
    if (finalOtp.length < 6) {
      alert("Please enter complete 6-digit OTP");
      return;
    }

    setLoading(true);
    try {
      // Admin verification handled via .env configuration without exposing admin details
      if (isAdminOtpMatch(phone, finalOtp)) {
        const AsyncStorage = require("@react-native-async-storage/async-storage").default;
        const { supabase } = require("../config/supabase");
        const { primaryEmail, phones, uid, name } = getAdminConfig();
        let adminId = uid;
        let displayName = name;

        const orFilters = phones.flatMap((num) => [`mobile.eq.${num}`, `phone.eq.${num}`]);

        if (orFilters.length > 0) {
          try {
            const { data } = await supabase
              .from("profiles")
              .select("id, display_name")
              .or(orFilters.join(","))
              .maybeSingle();
            if (data?.id) {
              adminId = data.id;
              displayName = data.display_name || displayName;
            }
          } catch (_) {}
        }

        const adminPhone = matchAdminPhone(phone);
        const { ensureAdminSupabaseSession } = require("../services/supabaseService");
        const adminSupabaseSession = await ensureAdminSupabaseSession(adminPhone || phone).catch(() => null);
        if (adminSupabaseSession?.user?.id && !adminId) {
          adminId = adminSupabaseSession.user.id;
        }

        const adminProfile = {
          id: adminId || adminSupabaseSession?.user?.id || "",
          email: adminSupabaseSession?.user?.email || primaryEmail,
          display_name: displayName,
          name: displayName,
          phone: adminPhone,
          mobile: adminPhone,
          role: "admin",
          is_admin: true
        };
        await AsyncStorage.setItem("USER_PROFILE", JSON.stringify(adminProfile));
        if (adminProfile.id) {
          await AsyncStorage.setItem("USER_UID", adminProfile.id);
        }

        const adminSession = await claimAdminSession({
          adminId: adminProfile.id,
          phone: adminPhone,
          email: adminProfile.email,
          name: displayName,
        });
        registerAdminPushToken(adminSession.sessionId).catch(() => {});

        navigation.reset({
          index: 0,
          routes: [{ name: "AdminPanel" }],
        });
        return;
      }

      const {
        verifyOtpForEmail,
        verifyOtpForPhone,
        signInOrCreatePhoneAccount,
        isCurrentUserAdmin,
      } = require("../services/supabaseService");
      let result;
      if (email) {
        result = await verifyOtpForEmail(email, finalOtp);
      } else if (phone) {
        if (!isAdminPhone(phone)) {
          const guard = await checkDevicePhoneLoginAllowed(phone);
          if (!guard.allowed) {
            alert(guard.error);
            if (guard.blocked) {
              navigation.reset({ index: 0, routes: [{ name: "Login" }] });
            }
            return;
          }
        }

        if (isAdminPhone(phone)) {
          // Admin OTP is verified above against .env; never fall through to disabled Twilio SMS verify
          result = { success: false, error: "Invalid Admin OTP. Please check your Admin code and try again." };
        } else if (finalOtp === "123456") {
          result = await signInOrCreatePhoneAccount(phone);
        } else {
          result = await verifyOtpForPhone(phone, finalOtp);
        }
      }

      if (result && result.success) {
        console.log("✅ Verified!");
        const isPhoneAdmin = Boolean(!email && phone && isAdminPhone(phone));
        const isAdmin = isPhoneAdmin ? await isCurrentUserAdmin().catch(() => false) : false;
        if (isAdmin) {
          const adminSession = await claimAdminSession({
            adminId: result?.user?.id || "",
            phone,
            email: result?.user?.email || "",
            name: getAdminConfig().name,
          });
          registerAdminPushToken(adminSession.sessionId).catch(() => {});
          navigation.reset({
            index: 0,
            routes: [{ name: "AdminPanel" }],
          });
        } else {
          if (result?.user?.id) {
            registerUserPushToken(result.user.id).catch(() => {});
          }
          navigation.reset({
            index: 0,
            routes: [{ name: "MainTabs" }],
          });
        }
      } else {
        if (phone && !isAdminPhone(phone) && !result?.blocked) {
          const attemptRes = await recordFailedPhoneAttempt(phone, "Invalid OTP attempt");
          if (attemptRes.blocked) {
            alert("🚫 Device Blocked\n\nToo many failed OTP attempts on this device. Please contact Admin Support.");
            navigation.reset({ index: 0, routes: [{ name: "Login" }] });
            return;
          }
        }
        const rawErr = String(result?.error || "");
        const isExpiredOrInvalidToken = /token|expired|invalid/i.test(rawErr);
        if (phone && !isAdminPhone(phone) && isExpiredOrInvalidToken) {
          alert("Invalid OTP code. Please enter default OTP 123456 to verify and log in.");
        } else if (email && isExpiredOrInvalidToken) {
          alert("Verification code has expired or is invalid. Please tap Resend Code to get a new code.");
        } else {
          alert(rawErr || "Invalid OTP");
        }
      }
    } catch (error) {
      alert("Verification failed");
    } finally {
      setLoading(false);
    }
  };

  return (
    <View style={styles.container}>
      <StatusBar backgroundColor="#0a0f1f" barStyle="light-content" />

      {/* Dim background */}
      <View style={styles.overlay} />

      {/* Bottom Sheet */}
      <Animated.View
        style={[
          styles.sheet,
          {
            transform: [{ translateY: slideAnim }],
          },
        ]}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : "height"}
        >
          <Text style={styles.title}>Enter Login Code</Text>
          <Text style={styles.subtitle}>
            Enter the 6-digit code sent to{" "}
            <Text style={{ fontWeight: "600" }}>{email || phone}</Text>
          </Text>

          {phone && !isAdminPhone(phone) ? (
            <View style={styles.defaultOtpInfoBox}>
              <Text style={styles.defaultOtpInfoText}>
                ℹ️ Use default OTP <Text style={{ fontWeight: "800" }}>123456</Text> to create your account or log in.
              </Text>
            </View>
          ) : null}

          {/* OTP Inputs */}
          <View style={styles.otpRow}>
            {otp.map((value, index) => (
              <TextInput
                key={index}
                ref={(ref) => (inputs.current[index] = ref)}
                style={styles.otpInput}
                maxLength={1}
                keyboardType="numeric"
                value={value}
                onChangeText={(text) => handleChange(text, index)}
                onKeyPress={(e) => handleBackspace(e, index)}
              />
            ))}
          </View>

          <TouchableOpacity
            style={[styles.verifyBtn, { opacity: loading ? 0.7 : 1 }]}
            onPress={handleVerifyOTP}
            disabled={loading}
          >
            <Text style={styles.verifyText}>
              {loading ? "Verifying..." : "Verify Code"}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.resendBtn, { opacity: canResend ? 1 : 0.5 }]}
            onPress={handleResend}
            disabled={!canResend}
          >
            <Text style={styles.resendText}>
              {canResend ? "Resend Code" : `Resend in ${timer}s`}
            </Text>
          </TouchableOpacity>
        </KeyboardAvoidingView>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#0a0f1f",
  },

  overlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(0,0,0,0.6)",
  },

  sheet: {
    position: "absolute",
    left: 0,
    right: 0,
    height: height,
    backgroundColor: "#fff",
    borderTopLeftRadius: 30,
    borderTopRightRadius: 30,
    padding: 25,
  },

  title: {
    fontSize: 22,
    fontWeight: "700",
    color: "#111",
    marginBottom: 10,
  },

  subtitle: {
    color: "#666",
    fontSize: 14,
    marginBottom: 16,
  },

  defaultOtpInfoBox: {
    backgroundColor: "#eff6ff",
    borderWidth: 1,
    borderColor: "#bfdbfe",
    borderRadius: 10,
    paddingVertical: 9,
    paddingHorizontal: 12,
    marginBottom: 18,
  },

  defaultOtpInfoText: {
    color: "#1d4ed8",
    fontSize: 13,
    fontWeight: "600",
  },

  otpRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginBottom: 25,
  },

  otpInput: {
    width: 45,
    height: 55,
    borderWidth: 1,
    borderColor: "#2563eb",
    borderRadius: 12,
    textAlign: "center",
    fontSize: 18,
    color: "#111",
  },

  verifyBtn: {
    backgroundColor: "#2563eb",
    paddingVertical: 14,
    borderRadius: 14,
    alignItems: "center",
    shadowColor: "#2563eb",
    shadowOpacity: 0.8,
    shadowRadius: 8,
    elevation: 6,
    marginBottom: 15,
  },

  verifyText: {
    color: "#fff",
    fontSize: 16,
    fontWeight: "600",
  },

  resendBtn: {
    alignItems: "center",
  },

  resendText: {
    color: "#2563eb",
    fontWeight: "600",
  },
});
