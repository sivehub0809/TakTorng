"use client";

import { useRouter } from "next/navigation";
import { useCallback, useRef, useState } from "react";

import { PostDetail } from "@/components/feed/post-detail";
import { RepostSheet } from "@/components/feed/repost-sheet";
import { ShareSheet } from "@/components/feed/share-sheet";
import { Toast } from "@/components/ui/toast";
import type { FeedComment, FeedPost, FeedUser } from "@/lib/feed/types";
import { usePostActions } from "@/lib/feed/use-post-actions";
import { canGoBackInApp } from "@/lib/history-depth";

interface PostDeepLinkProps {
  initialPost: FeedPost;
  initialComments: FeedComment[];
  me: FeedUser;
}

interface ToastState {
  id: number;
  message: string;
}

/**
 * /p/[id] deep-link screen: the server-loaded post + comments rendered in
 * place (no portal, so the first paint already has the content). Back slides
 * out like the overlay post screen, then returns in-app or replaces to "/" on
 * a cold link.
 */
export function PostDeepLink({ initialPost, initialComments, me }: PostDeepLinkProps) {
  const router = useRouter();
  const [posts, setPosts] = useState<FeedPost[]>([initialPost]);
  const [open, setOpen] = useState(true);
  const [toast, setToast] = useState<ToastState | null>(null);
  const leavingRef = useRef(false);

  const dismissToast = useCallback(() => setToast(null), []);
  const showToast = useCallback((message: string) => {
    setToast({ id: Date.now(), message });
  }, []);

  const {
    pendingLikes,
    toggleLike,
    pendingReposts,
    handleRepostClick,
    repostingPost,
    closeRepost,
    submitRepost,
    adjustCommentCount,
    sharingPost,
    openShare,
    closeShare,
  } = usePostActions({ me, posts, setPosts, onError: showToast });

  const current = posts[0] ?? initialPost;

  const handleClose = useCallback(() => {
    if (leavingRef.current) return;
    leavingRef.current = true;
    setOpen(false);
  }, []);

  const handleClosed = useCallback(() => {
    if (canGoBackInApp()) router.back();
    else router.replace("/");
  }, [router]);

  return (
    <>
      <PostDetail
        post={open ? current : null}
        me={me}
        likePending={pendingLikes.has(current.id)}
        repostPending={pendingReposts.has(current.id)}
        onToggleLike={toggleLike}
        onToggleRepost={handleRepostClick}
        onShare={openShare}
        onClose={handleClose}
        onClosed={handleClosed}
        onAdjustCommentCount={adjustCommentCount}
        initialComments={initialComments}
        shareOpen={Boolean(sharingPost)}
        inline
      />
      <RepostSheet post={repostingPost} onClose={closeRepost} onSubmit={submitRepost} />
      <ShareSheet post={sharingPost} onClose={closeShare} onToast={showToast} />
      {toast ? <Toast key={toast.id} message={toast.message} onDismiss={dismissToast} /> : null}
    </>
  );
}
