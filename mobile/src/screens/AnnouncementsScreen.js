import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, FlatList, RefreshControl, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect } from "@react-navigation/native";
import { Megaphone } from "lucide-react-native";
import ScreenHeader from "../components/ScreenHeader";
import PostCard from "../components/PostCard";
import EmptyState from "../components/ui/EmptyState";
import ConfirmDialog from "../components/ui/ConfirmDialog";
import Toast from "../components/ui/Toast";
import { colors, radius } from "../theme";
import { useAuth } from "../context/AuthContext";
import { useDeleteAnnouncement } from "../hooks/useDeleteAnnouncement";
import { listAnnouncements, markAnnouncementRead, subscribeToAnnouncements } from "../lib/api/announcements";
import { deleteNotification, listMyNotifications, markAllNotificationsRead, markNotificationRead } from "../lib/api/userNotifications";
import { formatDate } from "../lib/dates";
import { friendlyError } from "../lib/friendlyError";

const UPDATES_TAB = "My Updates";
const TABS = ["Announcements", "Unread", UPDATES_TAB];

// type -> Ionicons name + color, matching the web bell (validated=green check,
// rejected=red x, request=inbox).
const UPDATE_ICONS = {
  approved: { name: "checkmark-circle", color: colors.primaryDark, bg: colors.primaryLight },
  validated: { name: "checkmark-circle", color: colors.primaryDark, bg: colors.primaryLight },
  rejected: { name: "close-circle", color: colors.red, bg: colors.redBg },
  request: { name: "file-tray-outline", color: colors.purple, bg: colors.purpleBg },
  distribution: { name: "cube-outline", color: colors.orangeText, bg: colors.orangeBg },
  announcement: { name: "megaphone-outline", color: colors.blue, bg: colors.blueBg },
  system: { name: "notifications-outline", color: colors.gray, bg: colors.grayBg },
};

export default function AnnouncementsScreen({ navigation }) {
  const { farmer } = useAuth();
  const farmerId = farmer?.farmerId;

  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [tab, setTab] = useState(TABS[0]);
  const [updates, setUpdates] = useState([]);
  const { deletePost, toast } = useDeleteAnnouncement(setItems, farmerId);

  const load = useCallback(async () => {
    try {
      setItems(await listAnnouncements());
      setError("");
    } catch (err) {
      setError(friendlyError(err, "Couldn't load announcements. Pull down to try again."));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  // Refetch every time the screen is focused (covers unpublish/delete, which
  // realtime can't report for rows the farmer can no longer see) and live
  // whenever a post is added or changed while the screen is open.
  useFocusEffect(
    useCallback(() => {
      load();
      listMyNotifications().then(setUpdates).catch((err) => setError(friendlyError(err, "Couldn't load your updates. Pull down to try again.")));
    }, [load])
  );

  useEffect(() => subscribeToAnnouncements(load), [load]);

  function onRefresh() {
    setRefreshing(true);
    load();
    listMyNotifications().then(setUpdates).catch((err) => setError(friendlyError(err, "Couldn't load your updates. Pull down to try again.")));
  }

  // Tapping a post (or its "See more") opens its details screen and marks
  // it read.
  function openAnnouncement(a) {
    navigation.navigate("AnnouncementDetail", { post: { ...a, read: true } });
    if (!a.read && farmerId) {
      setItems((prev) => prev.map((x) => (x.id === a.id ? { ...x, read: true } : x)));
      markAnnouncementRead(a.id, farmerId).catch(() => {
        setItems((prev) => prev.map((x) => (x.id === a.id ? { ...x, read: false } : x)));
      });
    }
  }

  const unreadCount = items.filter((a) => !a.read).length;
  const filtered = useMemo(() => (tab === "Unread" ? items.filter((a) => !a.read) : items), [items, tab]);

  const unreadUpdates = updates.filter((u) => !u.isRead).length;

  async function openUpdate(u) {
    if (!u.isRead) {
      setUpdates((prev) => prev.map((x) => (x.id === u.id ? { ...x, isRead: true } : x)));
      markNotificationRead(u.id).catch(() => {});
    }
    // Proof of planting and harvest reports open on the Validation tab, on
    // the item itself when the notification names it (/validation/harvest/12).
    const item = /\/validation\/(planting|harvest)\/(\d+)/.exec(u.link ?? "");
    if (item) navigation.navigate("MainTabs", { screen: "Validation", params: { open: { kind: item[1], id: Number(item[2]) } } });
    else if (u.type === "approved" || u.type === "validated" || u.type === "rejected" || u.type === "harvest") navigation.navigate("MainTabs", { screen: "Validation" });
    else if (u.type === "request") navigation.navigate("Requests");
    else if (u.type === "distribution") navigation.navigate("MyDistributions");
    else if (u.type === "announcement") setTab("Announcements");
  }

  // Deleting an update asks first; a message says whether it worked.
  const [pendingUpdate, setPendingUpdate] = useState(null);
  const [deletingUpdate, setDeletingUpdate] = useState(false);
  const [updateNotice, setUpdateNotice] = useState(null); // { id, message, tone }
  async function removeUpdate() {
    const u = pendingUpdate;
    setDeletingUpdate(true);
    try {
      await deleteNotification(u.id);
      setUpdates((prev) => prev.filter((x) => x.id !== u.id));
      setUpdateNotice({ id: Date.now(), message: "Update deleted.", tone: "success" });
    } catch (err) {
      setUpdateNotice({ id: Date.now(), message: friendlyError(err, "Couldn't delete the update. Please try again."), tone: "error" });
    } finally {
      setDeletingUpdate(false);
      setPendingUpdate(null);
    }
  }

  function markAllUpdatesRead() {
    const snapshot = updates;
    setUpdates((prev) => prev.map((x) => ({ ...x, isRead: true })));
    markAllNotificationsRead().catch(() => setUpdates(snapshot));
  }

  function tabLabel(t) {
    if (t === UPDATES_TAB && unreadUpdates > 0) return `${t} (${unreadUpdates > 9 ? "9+" : unreadUpdates})`;
    if (t === "Unread" && unreadCount > 0) return `${t} (${unreadCount > 9 ? "9+" : unreadCount})`;
    return t;
  }

  return (
    <View style={styles.screen}>
      <ScreenHeader title="Announcements" onBack={() => navigation.goBack()} />

      <View style={styles.tabsRow}>
        {TABS.map((t) => (
          <TouchableOpacity key={t} onPress={() => setTab(t)} style={[styles.tab, tab === t && styles.tabActive]}>
            <Text style={[styles.tabText, tab === t && styles.tabTextActive]}>{tabLabel(t)}</Text>
          </TouchableOpacity>
        ))}
      </View>

      {tab === UPDATES_TAB ? (
        <FlatList
          data={updates}
          keyExtractor={(u) => String(u.id)}
          contentContainerStyle={styles.content}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />}
          ListHeaderComponent={
            unreadUpdates > 0 ? (
              <TouchableOpacity onPress={markAllUpdatesRead} style={styles.markAllBtn}>
                <Text style={styles.markAllText}>Mark all as read</Text>
              </TouchableOpacity>
            ) : null
          }
          renderItem={({ item: u }) => {
            const icon = UPDATE_ICONS[u.type] ?? UPDATE_ICONS.system;
            return (
              <TouchableOpacity activeOpacity={0.7} onPress={() => openUpdate(u)} style={[styles.card, !u.isRead && styles.cardUnread]}>
                <View style={[styles.iconWrap, { backgroundColor: icon.bg }]}>
                  <Ionicons name={icon.name} size={18} color={icon.color} />
                </View>
                <View style={{ flex: 1 }}>
                  <View style={styles.rowBetween}>
                    <Text style={styles.date}>{formatDate(u.createdAt)}</Text>
                    {!u.isRead && <View style={styles.unreadDot} />}
                  </View>
                  <Text style={[styles.title, !u.isRead && { fontWeight: "800" }]}>{u.title}</Text>
                  <Text style={styles.body} numberOfLines={3}>{u.message}</Text>
                </View>
                <TouchableOpacity onPress={() => setPendingUpdate(u)} style={styles.archiveBtn} accessibilityLabel="Delete update">
                  <Ionicons name="trash-outline" size={15} color={colors.textMuted} />
                </TouchableOpacity>
              </TouchableOpacity>
            );
          }}
          ListEmptyComponent={<Text style={styles.empty}>You're all caught up.</Text>}
        />
      ) : loading ? (
        <ActivityIndicator style={{ marginTop: 40 }} color={colors.primary} />
      ) : (
        <FlatList
          data={filtered}
          keyExtractor={(a) => String(a.id)}
          contentContainerStyle={styles.content}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />}
          ListHeaderComponent={error ? <Text style={styles.errorText}>{error}</Text> : null}
          renderItem={({ item: a }) => <PostCard post={a} unread={!a.read} onOpen={openAnnouncement} onDelete={deletePost} />}
          ListEmptyComponent={
            error ? null : (
              <EmptyState
                icon={Megaphone}
                message={tab === "Unread" ? "You're all caught up — no unread announcements." : "No announcements yet. New posts from the Agriculture Office will show up here."}
              />
            )
          }
        />
      )}
      {toast}
      <ConfirmDialog
        visible={!!pendingUpdate}
        title={`Delete “${pendingUpdate?.title ?? "this update"}”?`}
        message="This can't be undone."
        busy={deletingUpdate}
        onConfirm={removeUpdate}
        onCancel={() => setPendingUpdate(null)}
      />
      <Toast
        key={updateNotice?.id ?? "none"}
        visible={!!updateNotice}
        message={updateNotice?.message ?? ""}
        tone={updateNotice?.tone}
        onDone={() => setUpdateNotice(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { padding: 16, paddingBottom: 32, flexGrow: 1 },
  tabsRow: { flexDirection: "row", paddingHorizontal: 16, gap: 6, marginBottom: 10 },
  tab: { paddingVertical: 7, paddingHorizontal: 12, borderRadius: radius.pill },
  tabActive: { backgroundColor: colors.primaryLight },
  tabText: { fontSize: 11.5, color: colors.textMuted, fontWeight: "600" },
  tabTextActive: { color: colors.primaryDark },
  card: {
    flexDirection: "row",
    gap: 10,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: 12,
    marginBottom: 8,
  },
  cardUnread: { backgroundColor: colors.primarySoft, borderColor: colors.primary },
  markAllBtn: { alignSelf: "flex-end", marginBottom: 8 },
  markAllText: { fontSize: 12, fontWeight: "700", color: colors.primaryDark },
  iconWrap: {
    width: 34,
    height: 34,
    borderRadius: 9,
    backgroundColor: colors.primarySoft,
    alignItems: "center",
    justifyContent: "center",
  },
  rowBetween: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  date: { fontSize: 10, color: colors.textMuted, fontWeight: "600" },
  unreadDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.primary },
  title: { fontSize: 13.5, fontWeight: "700", color: colors.text, marginTop: 6 },
  body: { fontSize: 11.5, color: colors.textMuted, marginTop: 3, lineHeight: 16 },
  archiveBtn: { padding: 4, alignSelf: "flex-start" },
  empty: { textAlign: "center", color: colors.textMuted, fontSize: 12.5, marginVertical: 20 },
  errorText: { textAlign: "center", color: colors.red, fontSize: 12, marginBottom: 10 },
});
