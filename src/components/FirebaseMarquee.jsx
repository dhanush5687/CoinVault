import React, { useEffect, useRef, useState } from "react";
import {
  View,
  ScrollView,
  Animated,
  Dimensions,
  TouchableOpacity,
  StyleSheet,
  I18nManager,
  Easing,
} from "react-native";
import database from "@react-native-firebase/database";

const screenWidth = Dimensions.get("window").width;

export default function FirebaseMarquee({
  language,
  onPress,
  containerStyle,
  textStyle,
}) {
  const translateX = useRef(new Animated.Value(screenWidth)).current;
  const [messages, setMessages] = useState([]);
  const [index, setIndex] = useState(0);
  const [cycle, setCycle] = useState(0);
  const [speed, setSpeed] = useState(8000);
  const [containerWidth, setContainerWidth] = useState(Math.max(screenWidth - 20, 280));
  const [textWidth, setTextWidth] = useState(0);

  const lang = language || (I18nManager.isRTL ? "hi" : "en");

  /* ================= FIREBASE ================= */
  useEffect(() => {
    const msgRef = database().ref(`/marqueeMessages/${lang}`);
    const confRef = database().ref("/marqueeConfig/speed");

    const onMsgChange = msgRef.on("value", (snap) => {
      if (!snap.exists()) {
        setMessages([]);
        return;
      }
      const data = snap.val();
      const activeMessages = Object.keys(data)
        .map((key) => ({
          id: key,
          ...data[key],
        }))
        .filter((m) => m.active === true && m.text);

      setMessages(activeMessages);
      setIndex(0);
      setTextWidth(0);
    });

    const onConfChange = confRef.on("value", (snap) => {
      if (snap.exists() && typeof snap.val() === "number") {
        setSpeed(snap.val());
      }
    });

    return () => {
      msgRef.off("value", onMsgChange);
      confRef.off("value", onConfChange);
    };
  }, [lang]);

  const safeIndex = messages.length > 0 ? index % messages.length : 0;
  const currentMsg = messages[safeIndex] || messages[0];

  /* ================= ANIMATION ================= */
  useEffect(() => {
    if (messages.length === 0 || textWidth <= 0 || containerWidth <= 0) return;

    translateX.stopAnimation();
    translateX.setValue(containerWidth);

    // Travel the full container + full measured text width so long messages never cut off
    const totalDistance = containerWidth + textWidth + 24;
    const baseDistance = Math.max(containerWidth + 200, 1);
    const duration = Math.max(
      4000,
      Math.round((totalDistance / baseDistance) * Math.max(speed, 4000))
    );

    const anim = Animated.timing(translateX, {
      toValue: -(textWidth + 24),
      duration,
      easing: Easing.linear,
      useNativeDriver: true,
    });

    anim.start(({ finished }) => {
      if (finished) {
        if (messages.length > 1) {
          setTextWidth(0);
          setIndex((prev) => (prev + 1) % messages.length);
        } else {
          setCycle((prev) => prev + 1);
        }
      }
    });

    return () => translateX.stopAnimation();
  }, [safeIndex, cycle, messages.length, speed, containerWidth, textWidth, translateX]);

  if (messages.length === 0) return null;

  return (
    <TouchableOpacity
      activeOpacity={0.8}
      onPress={() => onPress && onPress(currentMsg)}
    >
      <View
        style={[styles.container, containerStyle]}
        onLayout={(e) => {
          const w = e.nativeEvent?.layout?.width;
          if (w > 0 && Math.abs(w - containerWidth) > 1) {
            setContainerWidth(w);
          }
        }}
      >
        <ScrollView
          horizontal
          scrollEnabled={false}
          showsHorizontalScrollIndicator={false}
          pointerEvents="none"
          contentContainerStyle={styles.scrollTrack}
        >
          <Animated.Text
            key={`${currentMsg?.id || safeIndex}`}
            numberOfLines={1}
            ellipsizeMode="clip"
            onLayout={(e) => {
              const w = e.nativeEvent?.layout?.width;
              if (w > 0 && Math.abs(w - textWidth) > 1) {
                setTextWidth(w);
              }
            }}
            style={[
              styles.text,
              textStyle,
              { transform: [{ translateX }] },
            ]}
          >
            {String(currentMsg?.text || "").trim()}
          </Animated.Text>
        </ScrollView>
      </View>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  container: {
    height: 40,
    backgroundColor: "#1e293b",
    borderRadius: 8,
    overflow: "hidden",
    justifyContent: "center",
    marginHorizontal: 10,
    marginTop: 10,
    borderWidth: 1,
    borderColor: "#334155",
  },
  scrollTrack: {
    flexGrow: 1,
    alignItems: "center",
    flexDirection: "row",
  },
  text: {
    flexShrink: 0,
    color: "#facc15",
    fontSize: 15,
    fontWeight: "bold",
  },
});
// import React, { useEffect, useRef, useState } from "react";
// import {
//   View,
//   Text,
//   Animated,
//   Dimensions,
//   StyleSheet,
//   TouchableOpacity,
//   I18nManager,
// } from "react-native";
// import database from "@react-native-firebase/database";

// const SCREEN_WIDTH = Dimensions.get("window").width;

// export default function FirebaseMarquee({
//   language,
//   onPress,
//   height = 40,
// }) {
//   const translateX = useRef(new Animated.Value(0)).current;
//   const animationRef = useRef(null);

//   const [messages, setMessages] = useState([]);
//   const [index, setIndex] = useState(0);
//   const [speed, setSpeed] = useState(10000);

//   const lang = language || (I18nManager.isRTL ? "hi" : "en");

//   /* ================= FIREBASE ================= */
//   useEffect(() => {
//     const speedRef = database().ref("/marqueeConfig/speed");
//     const msgRef = database().ref(`/marqueeMessages/${lang}`);

//     speedRef.on("value", snap => {
//       if (snap.exists() && typeof snap.val() === "number") {
//         setSpeed(snap.val());
//       }
//     });

//     msgRef.on("value", snap => {
//       if (!snap.exists()) {
//         setMessages([]);
//         return;
//       }

//       const list = Object.values(snap.val())
//         .filter(m => m && m.active === true && m.text)
//         .map(m => ({
//           text: m.text,
//           action: m.action || null,
//         }));

//       setMessages(list);
//       setIndex(0);
//     });

//     return () => {
//       speedRef.off();
//       msgRef.off();
//     };
//   }, [lang]);

//   /* ================= SCROLL LOGIC ================= */
//   useEffect(() => {
//     translateX.stopAnimation();

//     // ❌ No scrolling if 0 or 1 message
//     if (messages.length <= 1) {
//       translateX.setValue(0);
//       return;
//     }

//     // ⏱ split speed so 2–3 messages appear quickly
//     const visibleCount = Math.min(messages.length, 3);
//     const duration = Math.max(3000, Math.floor(speed / visibleCount));

//     translateX.setValue(SCREEN_WIDTH);

//     animationRef.current = Animated.loop(
//       Animated.timing(translateX, {
//         toValue: -SCREEN_WIDTH,
//         duration,
//         useNativeDriver: true,
//       })
//     );

//     animationRef.current.start();

//     return () => {
//       translateX.stopAnimation();
//     };
//   }, [messages, speed]);

//   /* ================= TEXT SWITCH ================= */
//   useEffect(() => {
//     if (messages.length <= 1) return;

//     const interval = setInterval(() => {
//       setIndex(prev => (prev + 1) % messages.length);
//       translateX.setValue(SCREEN_WIDTH);
//     }, Math.max(3000, speed / Math.min(messages.length, 3)));

//     return () => clearInterval(interval);
//   }, [messages, speed]);

//   if (messages.length === 0) return null;

//   /* ================= UI ================= */
//   return (
//     <TouchableOpacity
//       activeOpacity={0.8}
//       onPress={() => onPress?.(messages[index])}
//     >
//       <View style={[styles.container, { height }]}>
//         {messages.length === 1 ? (
//           // ✅ STATIC (1 message)
//           <Text numberOfLines={1} style={styles.staticText}>
//             {messages[0].text}
//           </Text>
//         ) : (
//           // 🔁 GUARANTEED SCROLLING
//           <Animated.Text
//             numberOfLines={1}
//             style={[
//               styles.animatedText,
//               { transform: [{ translateX }] },
//             ]}
//           >
//             {messages[index].text}
//           </Animated.Text>
//         )}
//       </View>
//     </TouchableOpacity>
//   );
// }

// /* ================= STYLES ================= */

// const styles = StyleSheet.create({
//   container: {
//     backgroundColor: "#020617",
//     borderRadius: 8,
//     overflow: "hidden",
//     justifyContent: "center",
//   },

//   staticText: {
//     color: "#facc15",
//     fontSize: 15,
//     fontWeight: "600",
//     textAlign: "center",
//     paddingHorizontal: 12,
//   },

//   animatedText: {
//     position: "absolute",
//     color: "#facc15",
//     fontSize: 15,
//     fontWeight: "600",
//     paddingHorizontal: 12,
//   },
// });
