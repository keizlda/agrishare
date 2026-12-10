import { useState } from "react";
import ConfirmDialog from "../components/ui/ConfirmDialog";
import Toast from "../components/ui/Toast";
import { hideAnnouncement } from "../lib/api/announcements";

// "Delete" on an announcement: it asks first ("Delete …? This can't be
// undone."); after Yes, delete the post leaves this farmer's list (it stays
// for everyone else) and a message says whether it worked. setPosts is the
// screen's list setter; `toast` is what the screen renders (the question
// and the message; bottom: lift the message above the tab bar).
export function useDeleteAnnouncement(setPosts, farmerId, { bottom } = {}) {
  const [pending, setPending] = useState(null); // the post being asked about
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null); // { id, message, tone }

  function deletePost(post) {
    if (!farmerId) return;
    setPending(post);
  }

  async function confirm() {
    const post = pending;
    setBusy(true);
    try {
      await hideAnnouncement(post.id, farmerId);
      setPosts((prev) => (prev ? prev.filter((x) => x.id !== post.id) : prev));
      setNotice({ id: Date.now(), message: "Announcement deleted.", tone: "success" });
    } catch {
      setNotice({ id: Date.now(), message: "Couldn't delete the announcement. Please try again.", tone: "error" });
    } finally {
      setBusy(false);
      setPending(null);
    }
  }

  const title = String(pending?.title ?? "").split("\n")[0].trim() || "this announcement";
  const toast = (
    <>
      <ConfirmDialog
        visible={!!pending}
        title={`Delete “${title.length > 60 ? `${title.slice(0, 57).trimEnd()}…` : title}”?`}
        message="This can't be undone. It's removed from your app only."
        busy={busy}
        onConfirm={confirm}
        onCancel={() => setPending(null)}
      />
      <Toast
        key={notice?.id ?? "none"}
        visible={!!notice}
        message={notice?.message ?? ""}
        tone={notice?.tone}
        onDone={() => setNotice(null)}
        bottom={bottom}
      />
    </>
  );
  return { deletePost, toast };
}
