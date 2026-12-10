import { ActivityIndicator, Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { AlertTriangle } from "lucide-react-native";
import { colors, radii, sizes, typography } from "../../theme";

// The app's one confirmation window (the web portal's ConfirmDialog, not the
// phone's system alert): a warning icon, the question, a short message, and
// Cancel next to a red "Yes, delete". Nothing is deleted until the red
// button is tapped; Android's back button and tapping outside cancel.
// `busy` turns both buttons off while the request is on its way.
export default function ConfirmDialog({
  visible,
  title,
  message = "This can't be undone.",
  confirmLabel = "Yes, delete",
  cancelLabel = "Cancel",
  busy = false,
  onConfirm,
  onCancel,
}) {
  const cancel = () => {
    if (!busy) onCancel?.();
  };
  return (
    <Modal visible={!!visible} transparent animationType="fade" onRequestClose={cancel} statusBarTranslucent>
      <Pressable style={styles.backdrop} onPress={cancel} accessibilityLabel="Cancel">
        <Pressable style={styles.card} onPress={() => {}} accessibilityRole="alert" accessibilityLabel={title}>
          <View style={styles.icon}>
            <AlertTriangle size={22} color={colors.red} />
          </View>
          <Text style={styles.title}>{title}</Text>
          {!!message && <Text style={styles.message}>{message}</Text>}
          <View style={styles.row}>
            <Pressable
              onPress={cancel}
              disabled={busy}
              style={({ pressed }) => [styles.btn, styles.cancel, pressed && styles.cancelPressed, busy && styles.disabled]}
              accessibilityRole="button"
            >
              <Text style={styles.cancelText}>{cancelLabel}</Text>
            </Pressable>
            <Pressable
              onPress={onConfirm}
              disabled={busy}
              style={({ pressed }) => [styles.btn, styles.danger, pressed && styles.dangerPressed, busy && styles.disabled]}
              accessibilityRole="button"
            >
              {busy ? <ActivityIndicator color="#fff" size="small" /> : <Text style={styles.dangerText}>{confirmLabel}</Text>}
            </Pressable>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(20,40,25,0.45)",
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
  },
  card: {
    width: "100%",
    maxWidth: 380,
    backgroundColor: colors.card,
    borderRadius: radii.lg,
    padding: 22,
    alignItems: "center",
  },
  icon: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: colors.redBg,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 14,
  },
  title: { fontSize: 17, fontWeight: "800", color: colors.text, textAlign: "center", marginBottom: 6 },
  message: { fontSize: typography.label.fontSize, color: colors.textMuted, textAlign: "center", lineHeight: 20, marginBottom: 20 },
  row: { flexDirection: "row", gap: 10, alignSelf: "stretch" },
  btn: {
    flex: 1,
    height: sizes.buttonHeight,
    minHeight: sizes.minTouchTarget,
    borderRadius: radii.sm,
    borderWidth: 1.5,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 12,
  },
  cancel: { borderColor: colors.border, backgroundColor: "transparent" },
  cancelPressed: { backgroundColor: colors.primarySoft },
  cancelText: { fontSize: typography.label.fontSize, fontWeight: "700", color: colors.textSecondary },
  danger: { borderColor: colors.red, backgroundColor: colors.red },
  dangerPressed: { opacity: 0.85 },
  dangerText: { fontSize: typography.label.fontSize, fontWeight: "700", color: "#fff" },
  disabled: { opacity: 0.5 },
});
